import { Router } from 'express';
import { getWallet, newTxBuilder } from '../utils/cardano.js';
import { getUnsyncedEvents, getEventById, markSynced } from '../utils/eventLedger.js';

const router = Router();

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
    const wallet = await getWallet();
    const address = await wallet.getChangeAddressBech32();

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