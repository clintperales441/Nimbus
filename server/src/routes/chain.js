import { Router } from 'express';
import { newTxBuilder, getProvider } from '../utils/cardano.js';
import { getEventById, markSynced } from '../utils/eventLedger.js';
import {
  deserializeTxUnspentOutput,
  fromTxUnspentOutput,
  addVKeyWitnessSetToTransaction,
} from '@meshsdk/core-cst';
import { bech32 } from 'bech32';
import base32 from 'base32-encoding';

const router = Router();
function hexToBech32(prefix, hex) {
  const buf = Buffer.from(hex, 'hex');
  const words = base32.encode(buf);
  return bech32.encode(prefix, words, 1000);
}

const METADATA_LABEL = 8434;

const SELF_PAYMENT_LOVELACE = '1500000';

const ADDRESS_PREFIX = (process.env.CARDANO_NETWORK || 'preprod') === 'mainnet' ? 'addr' : 'addr_test';

function eventMetadata(event) {
  return {
    filename: event.filename,
    action: event.action,
    hash: event.hash,
    ts: event.timestamp,
  };
}

router.post('/resolve-address', (req, res) => {
  const { addressHex } = req.body;
  if (!addressHex) return res.status(400).json({ error: 'addressHex is required' });
  try {
    res.json({ address: hexToBech32(ADDRESS_PREFIX, addressHex) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/build-unsigned/:eventId', async (req, res) => {
  const { changeAddressHex, utxosHex } = req.body;
  if (!changeAddressHex || !Array.isArray(utxosHex)) {
    return res.status(400).json({ error: 'changeAddressHex and utxosHex[] are required' });
  }

  try {
    const event = await getEventById(req.params.eventId);
    const changeAddress = hexToBech32(ADDRESS_PREFIX, changeAddressHex);
    const utxos = utxosHex.map((hex) => fromTxUnspentOutput(deserializeTxUnspentOutput(hex)));

    const txBuilder = newTxBuilder();
    const unsignedTxHex = await txBuilder
      .txOut(changeAddress, [{ unit: 'lovelace', quantity: SELF_PAYMENT_LOVELACE }])
      .metadataValue(METADATA_LABEL, eventMetadata(event))
      .changeAddress(changeAddress)
      .selectUtxosFrom(utxos)
      .complete();

    res.json({ unsignedTxHex });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/submit-signed/:eventId', async (req, res) => {
  const { unsignedTxHex, witnessSetHex } = req.body;
  if (!unsignedTxHex || !witnessSetHex) {
    return res.status(400).json({ error: 'unsignedTxHex and witnessSetHex are required' });
  }

  try {
    const signedTxHex = addVKeyWitnessSetToTransaction(unsignedTxHex, witnessSetHex);
    const txHash = await getProvider().submitTx(signedTxHex);
    const event = await markSynced(req.params.eventId, txHash);
    res.json({ id: event.id, filename: event.filename, txHash, status: 'synced' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

const MAX_BATCH_SIZE = 20;

router.post('/build-unsigned-batch', async (req, res) => {
  const { changeAddressHex, utxosHex, eventIds } = req.body;
  if (!changeAddressHex || !Array.isArray(utxosHex) || !Array.isArray(eventIds) || !eventIds.length) {
    return res.status(400).json({ error: 'changeAddressHex, utxosHex[], and eventIds[] are required' });
  }
  if (eventIds.length > MAX_BATCH_SIZE) {
    return res.status(400).json({ error: `Batch too large -- max ${MAX_BATCH_SIZE} events per transaction` });
  }

  try {
    const events = await Promise.all(eventIds.map((id) => getEventById(id)));
    const changeAddress = hexToBech32(ADDRESS_PREFIX, changeAddressHex);
    const utxos = utxosHex.map((hex) => fromTxUnspentOutput(deserializeTxUnspentOutput(hex)));

    const batchMetadata = { events: events.map((e) => ({ id: e.id, ...eventMetadata(e) })) };

    const txBuilder = newTxBuilder();
    const unsignedTxHex = await txBuilder
      .txOut(changeAddress, [{ unit: 'lovelace', quantity: SELF_PAYMENT_LOVELACE }])
      .metadataValue(METADATA_LABEL, batchMetadata)
      .changeAddress(changeAddress)
      .selectUtxosFrom(utxos)
      .complete();

    res.json({ unsignedTxHex, eventIds });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/submit-signed-batch', async (req, res) => {
  const { unsignedTxHex, witnessSetHex, eventIds } = req.body;
  if (!unsignedTxHex || !witnessSetHex || !Array.isArray(eventIds) || !eventIds.length) {
    return res.status(400).json({ error: 'unsignedTxHex, witnessSetHex, and eventIds[] are required' });
  }

  try {
    const signedTxHex = addVKeyWitnessSetToTransaction(unsignedTxHex, witnessSetHex);
    const txHash = await getProvider().submitTx(signedTxHex);
    await Promise.all(eventIds.map((id) => markSynced(id, txHash)));
    res.json({ txHash, syncedIds: eventIds, status: 'synced' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/history', async (req, res) => {
  const address = req.query.address;
  if (!address) {
    return res.json({ address: null, history: [] });
  }

  try {
    const txListRes = await fetch(
      `https://cardano-${process.env.CARDANO_NETWORK || 'preprod'}.blockfrost.io/api/v0/addresses/${address}/transactions?order=desc&count=50`,
      { headers: { project_id: process.env.BLOCKFROST_PROJECT_ID } }
    );

    if (!txListRes.ok) {
      const errBody = await txListRes.json().catch(() => ({}));
      return res.status(txListRes.status).json({ error: errBody.message || 'Failed to fetch transactions' });
    }

    const txList = await txListRes.json();

    const history = await Promise.all(
      txList.map(async (tx) => {
        const metaRes = await fetch(
          `https://cardano-${process.env.CARDANO_NETWORK || 'preprod'}.blockfrost.io/api/v0/txs/${tx.tx_hash}/metadata`,
          { headers: { project_id: process.env.BLOCKFROST_PROJECT_ID } }
        );
        const metaList = metaRes.ok ? await metaRes.json() : [];
        const entry = metaList.find((m) => String(m.label) === String(METADATA_LABEL));
        return {
          txHash: tx.tx_hash,
          blockHeight: tx.block_height,
          blockTime: tx.block_time,
          metadata: entry ? entry.json_metadata : null,
        };
      })
    );

    res.json({ address, history: history.filter((h) => h.metadata) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

export default router;