import chokidar from 'chokidar';
import path from 'path';
import { hashFile } from './hash.js';
import { logEvent } from './eventLedger.js';
import { WORKSPACE_DIR } from './paths.js';
import { consumeRecentWrite } from './recentApiWrites.js';

/**
 * Watches the local workspace folder (recursively -- chokidar follows
 * subdirectories by default) and logs an event whenever a file is
 * added, changed, or removed directly on disk -- e.g. dragging a file
 * into a folder outside the app.
 *
 * Files are identified by their path RELATIVE to WORKSPACE_DIR (e.g.
 * "Reports/Q1.pdf"), not just their basename -- otherwise two files
 * with the same name in different folders would collide in the
 * ledger and in the recentApiWrites claim system.
 *
 * Writes made through the API (routes/workspace.js) are logged there
 * directly with the specific action (upload/modify/delete) and are
 * "claimed" via markRecentWrite beforehand, so when chokidar sees the
 * resulting filesystem event here, consumeRecentWrite finds the claim
 * and we skip re-logging it -- otherwise every app upload would end up
 * double-logged, once correctly as 'upload' and once here as
 * 'detected'.
 */
export function startWorkspaceWatcher() {
  const watcher = chokidar.watch(WORKSPACE_DIR, {
    ignoreInitial: true, // don't fire events for files that already exist on startup
    persistent: true,
  });

  watcher
    .on('add', async (filePath) => {
      const relativePath = path.relative(WORKSPACE_DIR, filePath).split(path.sep).join('/');
      if (consumeRecentWrite(relativePath)) return; // already logged as 'upload' by the API
      const hash = await hashFile(filePath);
      await logEvent({ filename: relativePath, action: 'detected', hash });
      console.log(`[watcher] detected new file: ${relativePath} (${hash.slice(0, 12)}...)`);
    })
    .on('change', async (filePath) => {
      const relativePath = path.relative(WORKSPACE_DIR, filePath).split(path.sep).join('/');
      if (consumeRecentWrite(relativePath)) return; // already logged as 'modify' by the API
      const hash = await hashFile(filePath);
      await logEvent({ filename: relativePath, action: 'modify', hash });
      console.log(`[watcher] detected change: ${relativePath} (${hash.slice(0, 12)}...)`);
    })
    .on('unlink', async (filePath) => {
      const relativePath = path.relative(WORKSPACE_DIR, filePath).split(path.sep).join('/');
      if (consumeRecentWrite(relativePath)) return; // already logged as 'delete' by the API
      await logEvent({ filename: relativePath, action: 'delete', hash: null });
      console.log(`[watcher] detected deletion: ${relativePath}`);
    })
    // Folder creation/deletion is intentionally NOT logged (see the
    // note at the top of routes/workspace.js) -- addDir/unlinkDir are
    // left unhandled here on purpose, so a folder delete's cascade of
    // file removals doesn't flood the ledger with noise for files that
    // were already part of a deliberate folder-level action.
    .on('error', (err) => console.error('[watcher] error:', err));

  console.log(`[watcher] watching ${WORKSPACE_DIR} for changes`);
  return watcher;
}