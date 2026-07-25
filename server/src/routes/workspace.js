import { Router } from 'express';
import { mkdir, readdir, readFile, rename, rm, stat, unlink, writeFile } from 'fs/promises';
import path from 'path';
import { hashFile } from '../utils/hash.js';
import { getEvents, logEvent } from '../utils/eventLedger.js';
import { WORKSPACE_DIR, safeResolve } from '../utils/paths.js';
import { markRecentWrite } from '../utils/recentApiWrites.js';

const router = Router();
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

router.get('/events', async (req, res) => {
  try {
    const events = await getEvents();
    res.json({ events });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

export default router;