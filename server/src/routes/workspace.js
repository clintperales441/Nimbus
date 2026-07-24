import { Router } from 'express';
import { mkdir, readdir, readFile, rename, rm, stat, unlink, writeFile } from 'fs/promises';
import path from 'path';
import { hashFile } from '../utils/hash.js';
import { getEvents, logEvent } from '../utils/eventLedger.js';
import { WORKSPACE_DIR, safeResolve } from '../utils/paths.js';
import { markRecentWrite } from '../utils/recentApiWrites.js';

const router = Router();

// File events are logged directly here, with the specific action that
// occurred (upload/modify/delete) -- not left to the chokidar watcher
// (utils/watcher.js) to infer. The watcher still catches changes made
// outside the app (e.g. a file dropped into the workspace folder on
// disk), but it defers to whatever action the API already logged for
// writes that came from here, via markRecentWrite. See
// utils/recentApiWrites.js for why: a plain filesystem 'add' event
// can't tell an app upload apart from an external file drop, so
// leaving it entirely to the watcher meant every event -- including
// uploads made through this API -- was logged as 'detected'.
//
// Folders are purely an organizational/filesystem concept here -- they
// are NOT logged to the ledger or synced on-chain. Only individual
// file events (upload/modify/delete) carry blockchain meaning; a
// folder has no content or hash to anchor. Files inside folders are
// identified by their path relative to WORKSPACE_DIR (e.g.
// "Reports/Q1.pdf"), used consistently as the ledger's `filename`
// field, in URLs, and by the watcher -- not just the basename.

// List the contents (subfolders + files) of a folder. folder='' (the
// default) lists the workspace root, matching how Google Drive's file
// browser works: one level at a time, navigated by clicking in.
router.get('/list', async (req, res) => {
  const folder = req.query.folder || '';
  try {
    const dirPath = safeResolve(folder);
    const entries = await readdir(dirPath, { withFileTypes: true });

    const subfolders = entries.filter((e) => e.isDirectory()).map((e) => e.name).sort();

    const files = await Promise.all(
      entries
        .filter((e) => e.isFile())
        .map(async (e) => {
          const filePath = path.join(dirPath, e.name);
          const relativePath = folder ? `${folder}/${e.name}` : e.name;
          const stats = await stat(filePath);
          const hash = await hashFile(filePath);
          return { filename: e.name, path: relativePath, size: stats.size, hash, modified: stats.mtime };
        })
    );

    res.json({ folder, subfolders, files });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Legacy root-listing shape, kept so nothing that still calls the old
// endpoint breaks -- equivalent to /list?folder= with a flatter response.
router.get('/files', async (req, res) => {
  try {
    const names = await readdir(WORKSPACE_DIR, { withFileTypes: true });
    const files = await Promise.all(
      names
        .filter((e) => e.isFile())
        .map(async (e) => {
          const filePath = path.join(WORKSPACE_DIR, e.name);
          const stats = await stat(filePath);
          const hash = await hashFile(filePath);
          return { filename: e.name, size: stats.size, hash, modified: stats.mtime };
        })
    );
    res.json({ files });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Create a folder. `folder` is the parent path ('' for root), `name`
// is the new folder's own name -- kept separate (rather than one
// combined path) so the client can't accidentally create nested paths
// by putting a slash in a name meant to be a single folder.
router.post('/folders', async (req, res) => {
  const { folder = '', name } = req.body;
  if (!name || name.includes('/') || name.includes('\\')) {
    return res.status(400).json({ error: 'A valid folder name (no slashes) is required' });
  }
  try {
    const targetPath = folder ? `${folder}/${name}` : name;
    await mkdir(safeResolve(targetPath), { recursive: false });
    res.status(201).json({ path: targetPath });
  } catch (err) {
    if (err.code === 'EEXIST') return res.status(409).json({ error: 'A folder with that name already exists' });
    res.status(400).json({ error: err.message });
  }
});

// Rename (or move) a folder.
router.put('/folders/rename', async (req, res) => {
  const { oldPath, newPath } = req.body;
  if (!oldPath || !newPath) {
    return res.status(400).json({ error: 'oldPath and newPath are required' });
  }
  try {
    await rename(safeResolve(oldPath), safeResolve(newPath));
    res.json({ oldPath, newPath });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Delete a folder and everything inside it. Deliberately NOT logged to
// the ledger (see the note at the top of this file) -- only individual
// file actions carry blockchain meaning.
router.delete('/folders', async (req, res) => {
  const { path: folderPath } = req.body;
  if (!folderPath) return res.status(400).json({ error: 'path is required' });
  try {
    await rm(safeResolve(folderPath), { recursive: true, force: false });
    res.json({ path: folderPath, action: 'delete-folder' });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Download a single file's content, addressed by its path relative to
// WORKSPACE_DIR (e.g. "Reports/Q1.pdf", or just "notes.txt" at root).
router.get('/file', async (req, res) => {
  const relativePath = req.query.path;
  if (!relativePath) return res.status(400).json({ error: 'path is required' });
  try {
    const content = await readFile(safeResolve(relativePath), 'utf-8');
    res.json({ path: relativePath, content });
  } catch (err) {
    res.status(404).json({ error: 'File not found' });
  }
});

// Upload (create) a file into a folder ('' for root), then hash it.
router.post('/files', async (req, res) => {
  const { folder = '', filename, content } = req.body;
  if (!filename || content === undefined) {
    return res.status(400).json({ error: 'filename and content are required' });
  }

  try {
    const relativePath = folder ? `${folder}/${filename}` : filename;
    const filePath = safeResolve(relativePath);
    markRecentWrite(relativePath);
    await writeFile(filePath, content);
    const hash = await hashFile(filePath);
    await logEvent({ filename: relativePath, action: 'upload', hash });
    res.status(201).json({ filename: relativePath, hash, action: 'upload' });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Modify an existing file's content, addressed by its relative path.
router.put('/file', async (req, res) => {
  const { path: relativePath, content } = req.body;
  if (!relativePath || content === undefined) {
    return res.status(400).json({ error: 'path and content are required' });
  }

  try {
    const filePath = safeResolve(relativePath);
    markRecentWrite(relativePath);
    await writeFile(filePath, content);
    const hash = await hashFile(filePath);
    await logEvent({ filename: relativePath, action: 'modify', hash });
    res.json({ filename: relativePath, hash, action: 'modify' });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Delete a file from the workspace, addressed by its relative path.
router.delete('/file', async (req, res) => {
  const { path: relativePath } = req.body;
  if (!relativePath) return res.status(400).json({ error: 'path is required' });
  try {
    const filePath = safeResolve(relativePath);
    markRecentWrite(relativePath);
    await unlink(filePath);
    await logEvent({ filename: relativePath, action: 'delete', hash: null });
    res.json({ filename: relativePath, action: 'delete' });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Read the local event ledger (pending queue for future chain sync)
router.get('/events', async (req, res) => {
  try {
    const events = await getEvents();
    res.json({ events });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

export default router;