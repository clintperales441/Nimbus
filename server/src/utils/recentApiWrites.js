// Tracks recent API writes so the watcher can skip duplicate logging.
const pending = new Map();

const TTL_MS = 5000;

export function markRecentWrite(filename) {
  clearTimeout(pending.get(filename));
  const handle = setTimeout(() => pending.delete(filename), TTL_MS);
  pending.set(filename, handle);
}

export function consumeRecentWrite(filename) {
  if (!pending.has(filename)) return false;
  clearTimeout(pending.get(filename));
  pending.delete(filename);
  return true;
}