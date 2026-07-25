import chokidar from 'chokidar';
import path from 'path';
import { hashFile } from './hash.js';
import { logEvent } from './eventLedger.js';
import { WORKSPACE_DIR } from './paths.js';
import { consumeRecentWrite } from './recentApiWrites.js';

export function startWorkspaceWatcher() {
  const watcher = chokidar.watch(WORKSPACE_DIR, {
    ignoreInitial: true,
    persistent: true,
  });

  watcher
    .on('add', async (filePath) => {
      const relativePath = path.relative(WORKSPACE_DIR, filePath).split(path.sep).join('/');
      if (consumeRecentWrite(relativePath)) return;
      const hash = await hashFile(filePath);
      await logEvent({ filename: relativePath, action: 'detected', hash });
      console.log(`[watcher] detected new file: ${relativePath} (${hash.slice(0, 12)}...)`);
    })
    .on('change', async (filePath) => {
      const relativePath = path.relative(WORKSPACE_DIR, filePath).split(path.sep).join('/');
      if (consumeRecentWrite(relativePath)) return;
      const hash = await hashFile(filePath);
      await logEvent({ filename: relativePath, action: 'modify', hash });
      console.log(`[watcher] detected change: ${relativePath} (${hash.slice(0, 12)}...)`);
    })
    .on('unlink', async (filePath) => {
      const relativePath = path.relative(WORKSPACE_DIR, filePath).split(path.sep).join('/');
      if (consumeRecentWrite(relativePath)) return;
      await logEvent({ filename: relativePath, action: 'delete', hash: null });
      console.log(`[watcher] detected deletion: ${relativePath}`);
    })
    .on('error', (err) => console.error('[watcher] error:', err));

  console.log(`[watcher] watching ${WORKSPACE_DIR} for changes`);
  return watcher;
}