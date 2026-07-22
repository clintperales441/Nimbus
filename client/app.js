const API_BASE = '/api';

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
      <a href="${API_BASE}/workspace/files/${encodeURIComponent(f.filename)}/download" target="_blank">
        <button type="button">Download</button>
      </a>
      <button data-action="delete" data-filename="${f.filename}">Delete</button>
    `;
    list.appendChild(li);
  });

  list.querySelectorAll('[data-action="delete"]').forEach((btn) => {
    btn.addEventListener('click', () => deleteFile(btn.dataset.filename));
  });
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

  const formData = new FormData();
  formData.append('file', file);

  const res = await fetch(`${API_BASE}/workspace/files`, {
    method: 'POST',
    body: formData,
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
    const res = await fetch(`${API_BASE}/chain/history`);
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);

    list.innerHTML = '';
    if (!data.history.length) {
      list.innerHTML = '<li class="muted">No confirmed events yet.</li>';
      return;
    }
    data.history.forEach((h) => {
      const li = document.createElement('li');
      const m = h.metadata || {};
      li.textContent = `[${m.action || '?'}] ${m.filename || '?'} — tx ${h.txHash.slice(0, 12)}... — block ${h.blockHeight}`;
      list.appendChild(li);
    });
  } catch (err) {
    list.innerHTML = `<li class="muted">Could not load history: ${err.message}</li>`;
  }
}

document.getElementById('upload-btn').addEventListener('click', uploadFile);
document.getElementById('sync-btn').addEventListener('click', syncToChain);
document.getElementById('refresh-history-btn').addEventListener('click', loadHistory);

await refreshAll();
await loadBalance();