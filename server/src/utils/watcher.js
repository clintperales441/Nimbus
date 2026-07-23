import chokidar from 'chokidar';
import path from 'path';
import { hashFile } from './hash.js';
import { logEvent } from './eventLedger.js';
import { WORKSPACE_DIR } from './paths.js';
import { consumeRecentWrite } from './recentApiWrites.js';

/**
 * Watches the local workspace folder and logs an event whenever a
 * file is added, changed, or removed directly on disk -- e.g.
 * dragging a file into the folder outside the app.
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
      const filename = path.basename(filePath);
      if (consumeRecentWrite(filename)) return; // already logged as 'upload' by the API
      const hash = await hashFile(filePath);
      await logEvent({ filename, action: 'detected', hash });
      console.log(`[watcher] detected new file: ${filename} (${hash.slice(0, 12)}...)`);
    })
    .on('change', async (filePath) => {
      const filename = path.basename(filePath);
      if (consumeRecentWrite(filename)) return; // already logged as 'modify' by the API
      const hash = await hashFile(filePath);
      await logEvent({ filename, action: 'modify', hash });
      console.log(`[watcher] detected change: ${filename} (${hash.slice(0, 12)}...)`);
    })
    .on('unlink', async (filePath) => {
      const filename = path.basename(filePath);
      if (consumeRecentWrite(filename)) return; // already logged as 'delete' by the API
      await logEvent({ filename, action: 'delete', hash: null });
      console.log(`[watcher] detected deletion: ${filename}`);
    })
    .on('error', (err) => console.error('[watcher] error:', err));

  console.log(`[watcher] watching ${WORKSPACE_DIR} for changes`);
  return watcher;
}