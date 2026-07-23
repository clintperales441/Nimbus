const API_BASE = '/api';

let eternlApi = null; // raw CIP-30 API object, from window.cardano.eternl.enable()
let connectedAddressHex = null; // raw hex address, straight from the wallet
let connectedAddressBech32 = null; // resolved server-side, used for history lookups

function shortHash(hash) {
  return hash ? `${hash.slice(0, 10)}…` : '—';
}

async function loadFiles() {
  const res = await fetch(`${API_BASE}/workspace/files`);
  const data = await res.json();
  const list = document.getElementById('file-list');
  list.innerHTML = '';

  (data.files || []).forEach((f) => {
    const li = document.createElement('li');
    li.className = 'file-row';
    li.innerHTML = `
      <span class="file-name">${f.filename}</span>
      <span class="file-hash muted">${shortHash(f.hash)}</span>
      <button data-action="download" data-filename="${f.filename}">Download</button>
      <button data-action="delete" data-filename="${f.filename}">Delete</button>
    `;
    list.appendChild(li);
  });

  list.querySelectorAll('[data-action="download"]').forEach((btn) => {
    btn.addEventListener('click', () => downloadFile(btn.dataset.filename));
  });
  list.querySelectorAll('[data-action="delete"]').forEach((btn) => {
    btn.addEventListener('click', () => deleteFile(btn.dataset.filename));
  });
}

// There's no /download route on the server -- GET /files/:filename
// returns { filename, content } as JSON, not raw file bytes. Linking
// an <a href> straight at that URL would just open/show the JSON in a
// new tab instead of downloading the original file. So we fetch the
// content ourselves and build a real download client-side.
async function downloadFile(filename) {
  const res = await fetch(`${API_BASE}/workspace/files/${encodeURIComponent(filename)}`);
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    return alert(`Download failed: ${err.error || res.statusText}`);
  }
  const data = await res.json();
  const blob = new Blob([data.content], { type: 'text/plain' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

// Connects directly to the CIP-30 API Eternl injects into the page --
// window.cardano.eternl -- with no external library involved. This is
// plain browser-native JS, so there's nothing to load from a CDN and
// nothing that can fail to bundle.
async function connectWallet() {
  const statusEl = document.getElementById('user-wallet-status');
  const btn = document.getElementById('connect-wallet-btn');

  try {
    btn.disabled = true;
    btn.textContent = 'Connecting...';

    if (!window.cardano || !window.cardano.eternl) {
      statusEl.textContent = 'Eternl extension not found';
      btn.disabled = false;
      btn.textContent = 'Connect Eternl';
      return alert('Eternl wallet extension not detected in this browser. Make sure it is installed and enabled.');
    }

    eternlApi = await window.cardano.eternl.enable();
    connectedAddressHex = await eternlApi.getChangeAddress();

    // Resolve to bech32 server-side (that's what Blockfrost/history
    // queries expect) -- see utils/core-cst helpers on the server.
    const resolveRes = await fetch(`${API_BASE}/chain/resolve-address`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ addressHex: connectedAddressHex }),
    });
    const resolveData = await resolveRes.json();
    if (!resolveRes.ok) throw new Error(resolveData.error || 'Could not resolve address');
    connectedAddressBech32 = resolveData.address;

    statusEl.textContent = `Connected: ${connectedAddressBech32.slice(0, 14)}...${connectedAddressBech32.slice(-6)}`;
    document.getElementById('wallet-sync-btn').disabled = false;
    btn.textContent = 'Connected';

    await loadHistory(); // re-pull history for the now-connected address
  } catch (err) {
    console.error('[wallet] connect failed:', err);
    statusEl.textContent = 'Connection failed';
    alert(`Wallet connection failed: ${err.message || err}`);
    btn.disabled = false;
    btn.textContent = 'Connect Eternl';
  }
}

// Builds and submits ONE transaction covering multiple pending events
// at once -- metadata becomes an array of event entries instead of a
// single one. This means ONE Eternl signature covers the whole batch,
// instead of one popup per file event. Chunked only if the backlog is
// larger than the server's per-transaction cap (MAX_BATCH_SIZE in
// chain.js) -- for a typical class-project file volume this is
// usually just one chunk, i.e. one signature total.
const MAX_BATCH_SIZE = 20;

async function submitEventBatchWithWallet(events) {
  const utxosHex = (await eternlApi.getUtxos()) || [];
  const eventIds = events.map((e) => e.id);

  const buildRes = await fetch(`${API_BASE}/chain/build-unsigned-batch`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ changeAddressHex: connectedAddressHex, utxosHex, eventIds }),
  });
  const buildData = await buildRes.json();
  if (!buildRes.ok) throw new Error(buildData.error || 'Failed to build batch transaction');

  const witnessSetHex = await eternlApi.signTx(buildData.unsignedTxHex, true);

  const submitRes = await fetch(`${API_BASE}/chain/submit-signed-batch`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ unsignedTxHex: buildData.unsignedTxHex, witnessSetHex, eventIds }),
  });
  const submitData = await submitRes.json();
  if (!submitRes.ok) throw new Error(submitData.error || 'Failed to submit batch transaction');

  return submitData.txHash;
}

async function syncWithWallet() {
  if (!eternlApi) return alert('Connect your wallet first');

  const btn = document.getElementById('wallet-sync-btn');
  btn.disabled = true;

  try {
    const res = await fetch(`${API_BASE}/workspace/events`);
    const { events } = await res.json();
    const unsynced = events.filter((e) => !e.synced);

    if (!unsynced.length) {
      alert('Nothing to sync.');
      return;
    }

    // Split into chunks of MAX_BATCH_SIZE -- each chunk is one
    // transaction, one signature. Chunks (if more than one) still need
    // a gap between them for the same UTXO-confirmation reason as
    // before, but within a chunk there's only ever one transaction, so
    // no delay is needed there.
    const chunks = [];
    for (let i = 0; i < unsynced.length; i += MAX_BATCH_SIZE) {
      chunks.push(unsynced.slice(i, i + MAX_BATCH_SIZE));
    }

    const CONFIRMATION_WAIT_MS = 25000;
    let synced = 0;
    const failures = [];

    for (let i = 0; i < chunks.length; i++) {
      btn.textContent = chunks.length > 1 ? `Signing batch ${i + 1}/${chunks.length}...` : 'Signing...';
      try {
        await submitEventBatchWithWallet(chunks[i]);
        synced += chunks[i].length;
      } catch (err) {
        chunks[i].forEach((event) => failures.push(`${event.filename}: ${err.message}`));
      }

      if (i < chunks.length - 1) {
        btn.textContent = `Waiting for confirmation before next batch (${i + 1}/${chunks.length})...`;
        await new Promise((resolve) => setTimeout(resolve, CONFIRMATION_WAIT_MS));
      }
    }

    const failureNote = failures.length ? ` ${failures.length} failed - check console.` : '';
    if (failures.length) console.error('[wallet sync] failures:', failures);
    alert(`Synced ${synced} event(s) with your wallet in ${chunks.length} transaction(s).${failureNote}`);
    await loadLedger();
    await loadHistory();
  } catch (err) {
    alert(`Wallet sync failed: ${err.message}`);
  } finally {
    btn.disabled = false;
    btn.textContent = 'Sign & sync with my wallet';
  }
}

async function loadLedger() {
  const res = await fetch(`${API_BASE}/workspace/events`);
  const data = await res.json();
  const list = document.getElementById('ledger-list');
  list.innerHTML = '';

  (data.events || []).slice().reverse().forEach((e) => {
    const li = document.createElement('li');
    li.textContent = `[${e.action}] ${e.filename} — ${shortHash(e.hash)} — ${new Date(e.timestamp).toLocaleString()} — ${e.synced ? 'synced' : 'pending'}`;
    list.appendChild(li);
  });
}

async function uploadFile() {
  const input = document.getElementById('file-input');
  const file = input.files[0];
  if (!file) return alert('Pick a file first');

  // The server stores/reads workspace files as plain UTF-8 text (see
  // routes/workspace.js), so we read the file as text and send JSON --
  // not FormData/multipart, which the server has no parser for and
  // would silently arrive as an empty req.body.
  const content = await file.text();

  const res = await fetch(`${API_BASE}/workspace/files`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ filename: file.name, content }),
  });

  if (res.ok) {
    input.value = '';
    await refreshAll();
  } else {
    const err = await res.json();
    alert(`Upload failed: ${err.error}`);
  }
}

async function deleteFile(filename) {
  if (!confirm(`Delete ${filename}?`)) return;
  const res = await fetch(`${API_BASE}/workspace/files/${encodeURIComponent(filename)}`, {
    method: 'DELETE',
  });
  if (res.ok) {
    await refreshAll();
  } else {
    const err = await res.json();
    alert(`Delete failed: ${err.error}`);
  }
}

async function refreshAll() {
  await loadFiles();
  // Small delay so the chokidar watcher has time to detect the write
  // and log it to the ledger before we refresh the ledger view.
  setTimeout(loadLedger, 400);
}

async function syncToChain() {
  const btn = document.getElementById('sync-btn');
  btn.disabled = true;
  btn.textContent = 'Syncing...';

  try {
    const res = await fetch(`${API_BASE}/chain/sync`, { method: 'POST' });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Sync failed');

    const failed = data.results.filter((r) => r.status === 'failed');
    const failureNote = failed.length ? ` ${failed.length} failed - check server logs.` : '';
    alert(`Synced ${data.synced} event(s).${failureNote}`);
    await loadLedger();
  } catch (err) {
    alert(`Sync failed: ${err.message}`);
  } finally {
    btn.disabled = false;
    btn.textContent = 'Sync to blockchain';
  }
}

async function loadBalance() {
  try {
    const res = await fetch(`${API_BASE}/chain/balance`);
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);
    const ada = data.balance.find((b) => b.unit === 'lovelace');
    const adaAmount = ada ? (Number(ada.quantity) / 1_000_000).toFixed(2) : '0';
    document.getElementById('wallet-balance').textContent = `Wallet balance: ${adaAmount} tADA`;
  } catch (err) {
    document.getElementById('wallet-balance').textContent = 'Wallet balance unavailable' + (err?.message ? ` (${err.message})` : '');
  }
}

async function loadHistory() {
  const list = document.getElementById('history-list');
  list.innerHTML = '<li>Loading...</li>';
  try {
    // Show the connected wallet's own history once connected, since
    // that's whose transactions the user will actually be looking for
    // after syncing with their own wallet.
    const url = connectedAddressBech32
      ? `${API_BASE}/chain/history?address=${encodeURIComponent(connectedAddressBech32)}`
      : `${API_BASE}/chain/history`;
    const res = await fetch(url);
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);

    list.innerHTML = '';
    if (!data.history.length) {
      list.innerHTML = '<li class="muted">No confirmed events yet.</li>';
      return;
    }
    data.history.forEach((h) => {
      const m = h.metadata || {};
      // Batched transactions carry metadata.events as an array (see
      // build-unsigned-batch in chain.js); older single-event syncs
      // (server-wallet /sync, or earlier per-event wallet syncs) carry
      // the event fields directly on the metadata object. Handle both
      // so history stays readable regardless of which path wrote it.
      const events = Array.isArray(m.events) ? m.events : [m];

      events.forEach((e) => {
        const li = document.createElement('li');
        li.textContent = `[${e.action || '?'}] ${e.filename || '?'} — tx ${h.txHash.slice(0, 12)}... — block ${h.blockHeight}`;
        list.appendChild(li);
      });
    });
  } catch (err) {
    list.innerHTML = `<li class="muted">Could not load history: ${err.message}</li>`;
  }
}

document.getElementById('upload-btn').addEventListener('click', uploadFile);
document.getElementById('sync-btn').addEventListener('click', syncToChain);
document.getElementById('connect-wallet-btn').addEventListener('click', connectWallet);
document.getElementById('wallet-sync-btn').addEventListener('click', syncWithWallet);
document.getElementById('refresh-history-btn').addEventListener('click', loadHistory);

await refreshAll();
await loadBalance();