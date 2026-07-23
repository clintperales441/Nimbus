// Lets the API routes "claim" a file write before it happens, so the
// chokidar watcher (which sees every write regardless of where it came
// from) can tell "the app just did this, I already logged it with the
// right action" apart from "this file changed on disk some other way,
// I need to log it myself."
//
// Without this, the watcher can't distinguish an app upload from a file
// someone dragged into the workspace folder -- both look like a plain
// filesystem 'add' event, so everything ends up logged as 'detected'
// even when it came from the app's own upload endpoint.

const pending = new Map(); // filename -> timeout handle

// TTL is a safety net only: if chokidar's event never fires for some
// reason (e.g. the write failed after this was called), we don't want
// the filename stuck "claimed" forever.
const TTL_MS = 5000;

export function markRecentWrite(filename) {
  clearTimeout(pending.get(filename));
  const handle = setTimeout(() => pending.delete(filename), TTL_MS);
  pending.set(filename, handle);
}

// Returns true (and consumes the claim) if this filename was recently
// written by the API. Each claim is single-use so a later, genuinely
// external change to the same filename is still picked up normally.
export function consumeRecentWrite(filename) {
  if (!pending.has(filename)) return false;
  clearTimeout(pending.get(filename));
  pending.delete(filename);
  return true;
}