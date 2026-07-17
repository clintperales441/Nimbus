const API_BASE = 'http://localhost:4000/api';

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
      <button data-action="download" data-filename="${f.filename}">View</button>
      <button data-action="delete" data-filename="${f.filename}">Delete</button>
    `;
    list.appendChild(li);
  });

  list.querySelectorAll('[data-action="download"]').forEach((btn) => {
    btn.addEventListener('click', () => viewFile(btn.dataset.filename));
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
  const filename = document.getElementById('filename').value.trim();
  const content = document.getElementById('content').value;
  if (!filename) return alert('Filename is required');

  const res = await fetch(`${API_BASE}/workspace/files`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ filename, content }),
  });

  if (res.ok) {
    document.getElementById('filename').value = '';
    document.getElementById('content').value = '';
    await refreshAll();
  } else {
    const err = await res.json();
    alert(`Upload failed: ${err.error}`);
  }
}

async function viewFile(filename) {
  const res = await fetch(`${API_BASE}/workspace/files/${encodeURIComponent(filename)}`);
  const data = await res.json();
  if (!res.ok) return alert(`Could not load file: ${data.error}`);

  const newContent = prompt(`Editing ${filename} (save to modify, cancel to leave unchanged):`, data.content);
  if (newContent !== null && newContent !== data.content) {
    await modifyFile(filename, newContent);
  }
}

async function modifyFile(filename, content) {
  const res = await fetch(`${API_BASE}/workspace/files/${encodeURIComponent(filename)}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ content }),
  });
  if (res.ok) {
    await refreshAll();
  } else {
    const err = await res.json();
    alert(`Modify failed: ${err.error}`);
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

document.getElementById('upload-btn').addEventListener('click', uploadFile);
refreshAll();
