import { createOptionWheel } from './option-wheel.js';

const API_BASE = '/api';

let eternlApi = null; // raw CIP-30 API object, from window.cardano.eternl.enable()
let connectedAddressHex = null; // raw hex address, straight from the wallet
let connectedAddressBech32 = null; // resolved server-side, used for history lookups
let currentFolder = ''; // '' = workspace root; e.g. "Reports/2026" once navigated in

function shortHash(hash) {
  return hash ? `${hash.slice(0, 10)}…` : '—';
}

// Custom folder icon (no icon library in this project) -- flat folder
// shape with the same accent gradient used on primary buttons
// elsewhere, so it reads as part of the same design system rather
// than a mismatched stock icon.
const FOLDER_ICON_SVG = `
<svg class="folder-icon" viewBox="0 0 24 20" width="22" height="19" xmlns="http://www.w3.org/2000/svg">
  <path d="M2 4a2 2 0 0 1 2-2h4.4l2 2H20a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V4Z"
        fill="url(#folderGrad)" stroke="rgba(255,255,255,0.14)" stroke-width="0.6" />
  <defs>
    <linearGradient id="folderGrad" x1="2" y1="2" x2="22" y2="18" gradientUnits="userSpaceOnUse">
      <stop stop-color="#4fe3c1" />
      <stop offset="1" stop-color="#1fb38f" />
    </linearGradient>
  </defs>
</svg>`;

function renderBreadcrumbs() {
  const nav = document.getElementById('breadcrumbs');
  const segments = currentFolder ? currentFolder.split('/') : [];

  const crumbs = [{ label: 'Workspace', path: '' }];
  segments.forEach((seg, i) => {
    crumbs.push({ label: seg, path: segments.slice(0, i + 1).join('/') });
  });

  nav.innerHTML = crumbs
    .map((c, i) => {
      const isLast = i === crumbs.length - 1;
      return isLast
        ? `<span class="crumb crumb--current">${c.label}</span>`
        : `<button class="crumb" data-path="${c.path}">${c.label}</button><span class="crumb-sep">/</span>`;
    })
    .join('');

  nav.querySelectorAll('.crumb[data-path]').forEach((btn) => {
    btn.addEventListener('click', () => navigateToFolder(btn.dataset.path));
  });
}

async function navigateToFolder(folderPath) {
  currentFolder = folderPath;
  await loadFiles();
}

async function loadFiles() {
  const res = await fetch(`${API_BASE}/workspace/list?folder=${encodeURIComponent(currentFolder)}`);
  const data = await res.json();
  const list = document.getElementById('file-list');
  list.innerHTML = '';
  renderBreadcrumbs();

  (data.subfolders || []).forEach((name) => {
    const folderPath = currentFolder ? `${currentFolder}/${name}` : name;
    const li = document.createElement('li');
    li.className = 'file-row folder-row';
    li.innerHTML = `
      ${FOLDER_ICON_SVG}
      <span class="file-name folder-name" data-action="open" data-path="${folderPath}">${name}</span>
      <button data-action="rename-folder" data-path="${folderPath}" data-name="${name}">Rename</button>
      <button data-action="delete-folder" data-path="${folderPath}">Delete</button>
    `;
    list.appendChild(li);
  });

  (data.files || []).forEach((f) => {
    const filePath = f.path || (currentFolder ? `${currentFolder}/${f.filename}` : f.filename);
    const li = document.createElement('li');
    li.className = 'file-row';
    li.innerHTML = `
      <span class="file-name">${f.filename}</span>
      <span class="file-hash muted">${shortHash(f.hash)}</span>
      <button data-action="download" data-path="${filePath}">Download</button>
      <button data-action="delete" data-path="${filePath}">Delete</button>
    `;
    list.appendChild(li);
  });

  list.querySelectorAll('[data-action="open"]').forEach((el) => {
    el.addEventListener('click', () => navigateToFolder(el.dataset.path));
  });
  list.querySelectorAll('[data-action="download"]').forEach((btn) => {
    btn.addEventListener('click', () => downloadFile(btn.dataset.path));
  });
  list.querySelectorAll('[data-action="delete"]').forEach((btn) => {
    btn.addEventListener('click', () => deleteFile(btn.dataset.path));
  });
  list.querySelectorAll('[data-action="rename-folder"]').forEach((btn) => {
    btn.addEventListener('click', () => renameFolder(btn.dataset.path, btn.dataset.name));
  });
  list.querySelectorAll('[data-action="delete-folder"]').forEach((btn) => {
    btn.addEventListener('click', () => deleteFolder(btn.dataset.path));
  });
}

async function createFolder() {
  const name = prompt('Folder name:');
  if (!name) return;
  try {
    const res = await fetch(`${API_BASE}/workspace/folders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ folder: currentFolder, name }),
    });
    const data = await res.json();
    if (!res.ok) return alert(`Could not create folder: ${data.error}`);
    await loadFiles();
  } catch (err) {
    alert(`Could not create folder: ${err.message}`);
  }
}

async function renameFolder(folderPath, currentName) {
  const newName = prompt('New folder name:', currentName);
  if (!newName || newName === currentName) return;
  const parent = folderPath.includes('/') ? folderPath.slice(0, folderPath.lastIndexOf('/')) : '';
  const newPath = parent ? `${parent}/${newName}` : newName;
  try {
    const res = await fetch(`${API_BASE}/workspace/folders/rename`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ oldPath: folderPath, newPath }),
    });
    const data = await res.json();
    if (!res.ok) return alert(`Could not rename folder: ${data.error}`);
    await loadFiles();
  } catch (err) {
    alert(`Could not rename folder: ${err.message}`);
  }
}

async function deleteFolder(folderPath) {
  if (!confirm(`Delete "${folderPath}" and everything inside it? This can't be undone.`)) return;
  try {
    const res = await fetch(`${API_BASE}/workspace/folders`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: folderPath }),
    });
    const data = await res.json();
    if (!res.ok) return alert(`Could not delete folder: ${data.error}`);
    await loadFiles();
  } catch (err) {
    alert(`Could not delete folder: ${err.message}`);
  }
}

// There's no /download route on the server -- GET /file?path=...
// returns { path, content } as JSON, not raw file bytes. Linking an
// <a href> straight at that URL would just open/show the JSON in a
// new tab instead of downloading the original file. So we fetch the
// content ourselves and build a real download client-side.
async function downloadFile(filePath) {
  const res = await fetch(`${API_BASE}/workspace/file?path=${encodeURIComponent(filePath)}`);
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    return alert(`Download failed: ${err.error || res.statusText}`);
  }
  const data = await res.json();
  const blob = new Blob([data.content], { type: 'text/plain' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filePath.split('/').pop();
  a.click();
  URL.revokeObjectURL(url);
}

// Connects directly to the CIP-30 API Eternl injects into the page --
// window.cardano.eternl -- with no external library involved. This is
// plain browser-native JS, so there's nothing to load from a CDN and
// nothing that can fail to bundle.
// Two places display wallet status: the compact navbar chip (visible
// on every page) and the fuller panel on the Blockchain History page.
// Both reflect the same underlying connection state.
function setWalletStatus(text) {
  document.getElementById('user-wallet-status').textContent = text;
  const fullEl = document.getElementById('user-wallet-status-full');
  if (fullEl) fullEl.textContent = text;
}

async function connectWallet() {
  const btn = document.getElementById('connect-wallet-btn');

  try {
    btn.disabled = true;
    btn.textContent = 'Connecting...';

    if (!window.cardano || !window.cardano.eternl) {
      setWalletStatus('Eternl extension not found');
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

    setWalletStatus(`Connected: ${connectedAddressBech32.slice(0, 14)}...${connectedAddressBech32.slice(-6)}`);
    document.getElementById('wallet-sync-btn').disabled = false;
    btn.textContent = 'Connected';

    await loadHistory(); // re-pull history for the now-connected address
  } catch (err) {
    console.error('[wallet] connect failed:', err);
    setWalletStatus('Connection failed');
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

  const uploadBtn = document.getElementById('upload-btn');
  uploadBtn.disabled = true;
  uploadBtn.textContent = 'Uploading...';

  try {
    const res = await fetch(`${API_BASE}/workspace/files`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ folder: currentFolder, filename: file.name, content }),
    });

    if (!res.ok) {
      const err = await res.json();
      return alert(`Upload failed: ${err.error}`);
    }

    input.value = '';
    await refreshAll();

    // routes/workspace.js logs the 'upload' event synchronously before
    // responding, so it's already in the ledger by the time we get
    // here -- no need to wait for the watcher. If a wallet is
    // connected, fold straight into signing instead of leaving that as
    // a separate manual step; syncWithWallet() picks up ALL pending
    // events (not just this one), so any earlier untouched uploads get
    // swept in too.
    if (eternlApi) {
      await syncWithWallet();
    } else {
      alert('File uploaded. Connect your wallet to sign and sync it on-chain.');
    }
  } finally {
    uploadBtn.disabled = false;
    uploadBtn.textContent = 'Upload to workspace';
  }
}

async function deleteFile(filePath) {
  if (!confirm(`Delete ${filePath}?`)) return;
  const res = await fetch(`${API_BASE}/workspace/file`, {
    method: 'DELETE',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ path: filePath }),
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
document.getElementById('new-folder-btn').addEventListener('click', createFolder);
document.getElementById('sync-btn').addEventListener('click', syncToChain);
document.getElementById('connect-wallet-btn').addEventListener('click', connectWallet);
document.getElementById('wallet-sync-btn').addEventListener('click', syncWithWallet);
document.getElementById('refresh-history-btn').addEventListener('click', loadHistory);

// Hash-based router: switches which <section class="page"> is visible
// with no full page reload, so eternlApi/connectedAddress (in-memory
// JS state) survive navigating between Home/Workspace/History -- a
// real page reload would lose the wallet connection every time.
const PAGES = ['home', 'workspace', 'history'];
const PAGE_LABELS = ['Home', 'Workspace', 'Blockchain History'];

// The wheel is the nav control now (replacing plain links), so the
// router and the wheel need to stay in sync both ways: picking a wheel
// option navigates, and navigating (back/forward, a direct link, a
// programmatic hash change) moves the wheel to match -- without the
// wheel's own onChange firing again and re-triggering navigation.
let syncingFromRouter = false;

const navWheel = createOptionWheel(document.getElementById('nav-wheel'), {
  items: PAGE_LABELS,
  defaultSelected: 0,
  side: 'left',
  fontSize: 1.9,
  spacing: 1.9,
  curve: 0.8,
  tilt: 10,
  blur: 1,
  fade: 0.35,
  inset: 12,
  smoothing: 180,
  textColor: 'rgba(255,255,255,0.55)',
  activeColor: '#ffffff',
  onChange: (index) => {
    if (syncingFromRouter) return; // avoid feedback loop with routeFromHash
    window.location.hash = PAGES[index];
  },
});

function showPage(name) {
  if (!PAGES.includes(name)) name = 'home';

  PAGES.forEach((page) => {
    document.getElementById(`page-${page}`).hidden = page !== name;
  });

  syncingFromRouter = true;
  navWheel.setSelected(PAGES.indexOf(name));
  syncingFromRouter = false;
}

function routeFromHash() {
  showPage(window.location.hash.replace('#', '') || 'home');
}

window.addEventListener('hashchange', routeFromHash);
routeFromHash();

await refreshAll();
await loadBalance();
await loadHistory();