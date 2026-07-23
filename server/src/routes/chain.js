import { Router } from 'express';
import { getWallet, newTxBuilder, getProvider } from '../utils/cardano.js';
import { getUnsyncedEvents, getEventById, markSynced } from '../utils/eventLedger.js';
import {
  deserializeTxUnspentOutput,
  fromTxUnspentOutput,
  addVKeyWitnessSetToTransaction,
} from '@meshsdk/core-cst';
import { bech32 } from 'bech32';
import base32 from 'base32-encoding';

const router = Router();

// @meshsdk/core-cst exports its own hexToBech32, but it calls bech32's
// encode() without a limit override -- bech32 defaults to a 90-char
// cap, and a real Cardano base address (payment credential + staking
// credential, which is what wallets like Eternl return from
// getChangeAddress()) encodes to ~92+ chars. That default-limited
// helper throws "Exceeds length limit" on exactly the address shape
// we need to handle here, so we call the same underlying encoder
// ourselves with a limit generous enough for any real address.
function hexToBech32(prefix, hex) {
  const buf = Buffer.from(hex, 'hex');
  const words = base32.encode(buf);
  return bech32.encode(prefix, words, 1000);
}

// Arbitrary metadata label for BlockchainDrive file events. Cardano
// metadata is namespaced by integer label -- this just needs to be a
// number we consistently use, not a registered standard.
const METADATA_LABEL = 8434;

// Minimum-safe self-payment amount (in lovelace) to attach metadata to.
// Cardano requires every output to meet a minimum ADA value; 1.5 ADA
// comfortably clears that floor. This is a pure transaction -- ADA
// simply moves from the wallet back to itself, with the file event
// riding along as metadata. No datum, no script.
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

// Converts the hex-encoded address CIP-30 wallets hand back (e.g. from
// Eternl's getChangeAddress()) into the bech32 form the rest of this
// app -- and Blockfrost -- expects.
router.post('/resolve-address', (req, res) => {
  const { addressHex } = req.body;
  if (!addressHex) return res.status(400).json({ error: 'addressHex is required' });
  try {
    res.json({ address: hexToBech32(ADDRESS_PREFIX, addressHex) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Step 1 of the wallet-signed flow: the client (having connected its
// own wallet, e.g. Eternl) sends its address and UTXOs -- both raw
// CIP-30 hex, straight from the wallet -- and gets back an *unsigned*
// transaction built the same way submitFileEventTx below builds one
// for the server's own mnemonic wallet: a plain self-payment with the
// file event as metadata, no datum, no script. The server never sees
// the user's private key at any point in this flow.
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

// Step 2 of the wallet-signed flow: the client has had its wallet sign
// the unsigned tx from step 1 (which returns just a witness set per
// CIP-30, not a full signed tx), and sends both back here. The server
// combines them into a complete signed transaction, submits it via
// Blockfrost, and marks the ledger row synced -- same end result as
// the server-signed /sync path, just signed by the user's own key.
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

// Cardano transaction metadata has practical size limits, so we cap how
// many events go into one batched transaction -- comfortably under any
// real-world limit for typical file-event metadata (filename, action,
// hash, timestamp), while still turning a backlog of dozens of events
// into just a couple of signatures instead of dozens.
const MAX_BATCH_SIZE = 20;

// Batched version of build-unsigned/:eventId: bundles several pending
// events into ONE self-payment transaction, with metadata as an array
// of event entries instead of a single one. One transaction = one
// signature, instead of one per event -- and as a side effect this
// also sidesteps the UTXO-conflict issue multi-transaction sequential
// signing runs into, since there's only ever one transaction in flight
// per batch.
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

// Batched version of submit-signed/:eventId: one signature covers the
// whole batch, so one txHash gets applied to every event id in it.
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

async function submitFileEventTx(event) {
  const wallet = await getWallet();
  const changeAddress = await wallet.getChangeAddressBech32();
  const utxos = await wallet.getUtxosMesh();

  const metadata = {
    filename: event.filename,
    action: event.action,
    hash: event.hash,
    ts: event.timestamp,
  };

  const txBuilder = newTxBuilder();
  const unsignedTx = await txBuilder
    .txOut(changeAddress, [{ unit: 'lovelace', quantity: SELF_PAYMENT_LOVELACE }])
    .metadataValue(METADATA_LABEL, metadata)
    .changeAddress(changeAddress)
    .selectUtxosFrom(utxos)
    .complete();

  const signedTx = await wallet.signTx(unsignedTx, false);
  const txHash = await wallet.submitTx(signedTx);
  return txHash;
}

// Sync ALL unsynced ledger events to the chain, one transaction each.
// NOTE: transactions are submitted sequentially and awaited, but Cardano
// blocks land roughly every ~20s on preprod. If you have many unsynced
// events queued up, later ones may briefly fail with a UTXO conflict
// because the previous transaction hasn't confirmed yet. For a class
// project's file volume this is rarely an issue -- if it happens, just
// re-run sync after a short wait; markSynced already prevents
// re-submitting anything that succeeded.
router.post('/sync', async (req, res) => {
  try {
    const events = await getUnsyncedEvents();
    const results = [];

    for (const event of events) {
      try {
        const txHash = await submitFileEventTx(event);
        await markSynced(event.id, txHash);
        results.push({ id: event.id, filename: event.filename, txHash, status: 'synced' });
      } catch (err) {
        results.push({ id: event.id, filename: event.filename, status: 'failed', error: err.message });
      }
    }

    res.json({ synced: results.filter((r) => r.status === 'synced').length, results });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Sync a single event by id (useful for retrying just one failure).
router.post('/sync/:id', async (req, res) => {
  try {
    const event = await getEventById(req.params.id);
    if (event.synced) {
      return res.json({ id: event.id, status: 'already synced', txHash: event.txHash });
    }
    const txHash = await submitFileEventTx(event);
    await markSynced(event.id, txHash);
    res.json({ id: event.id, filename: event.filename, txHash, status: 'synced' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Read back on-chain history directly from Blockfrost for the wallet's
// own address -- this powers the "blockchain history viewer" feature.
router.get('/history', async (req, res) => {
  try {
    // Optional ?address= lets the client ask for history of the
    // connected user wallet's address instead of the server's own
    // mnemonic wallet -- so wallet-signed events show up here too.
    const address = req.query.address || (await (await getWallet()).getChangeAddressBech32());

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

// Quick balance check -- handy for confirming the wallet actually has
// funds before trying to sync.
router.get('/balance', async (req, res) => {
  try {
    const wallet = await getWallet();
    const balance = await wallet.getBalanceMesh();
    const address = await wallet.getChangeAddressBech32();
    res.json({ address, balance });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

export default router;