import chokidar from 'chokidar';
import path from 'path';
import { hashFile } from './hash.js';
import { logEvent } from './eventLedger.js';

const WORKSPACE_DIR = path.resolve('../workspace');

/**
 * Watches the local workspace folder and logs an event whenever a
 * file is added, changed, or removed -- including changes made
 * directly on disk (e.g. dragging a file into the folder), not
 * just through the API.
 */
export function startWorkspaceWatcher() {
  const watcher = chokidar.watch(WORKSPACE_DIR, {
    ignoreInitial: true, // don't fire events for files that already exist on startup
    persistent: true,
  });

  watcher
    .on('add', async (filePath) => {
      const filename = path.basename(filePath);
      const hash = await hashFile(filePath);
      await logEvent({ filename, action: 'detected', hash });
      console.log(`[watcher] detected new file: ${filename} (${hash.slice(0, 12)}...)`);
    })
    .on('change', async (filePath) => {
      const filename = path.basename(filePath);
      const hash = await hashFile(filePath);
      await logEvent({ filename, action: 'modify', hash });
      console.log(`[watcher] detected change: ${filename} (${hash.slice(0, 12)}...)`);
    })
    .on('unlink', async (filePath) => {
      const filename = path.basename(filePath);
      await logEvent({ filename, action: 'delete', hash: null });
      console.log(`[watcher] detected deletion: ${filename}`);
    })
    .on('error', (err) => console.error('[watcher] error:', err));

  console.log(`[watcher] watching ${WORKSPACE_DIR} for changes`);
  return watcher;
}
