import { Router } from 'express';
import { readdir, readFile, stat, unlink, writeFile } from 'fs/promises';
import path from 'path';
import { hashFile } from '../utils/hash.js';
import { getEvents, logEvent } from '../utils/eventLedger.js';
import { WORKSPACE_DIR } from '../utils/paths.js';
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

// List all files currently in the local workspace, with size + hash
router.get('/files', async (req, res) => {
  try {
    const names = await readdir(WORKSPACE_DIR);
    const files = await Promise.all(
      names.map(async (name) => {
        const filePath = path.join(WORKSPACE_DIR, name);
        const stats = await stat(filePath);
        const hash = await hashFile(filePath);
        return { filename: name, size: stats.size, hash, modified: stats.mtime };
      })
    );
    res.json({ files });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Download a single file's content
router.get('/files/:filename', async (req, res) => {
  try {
    const filePath = path.join(WORKSPACE_DIR, req.params.filename);
    const content = await readFile(filePath, 'utf-8');
    res.json({ filename: req.params.filename, content });
  } catch (err) {
    res.status(404).json({ error: 'File not found' });
  }
});

// Upload (create) a file in the workspace, then hash it
router.post('/files', async (req, res) => {
  const { filename, content } = req.body;
  if (!filename || content === undefined) {
    return res.status(400).json({ error: 'filename and content are required' });
  }

  try {
    const filePath = path.join(WORKSPACE_DIR, filename);
    markRecentWrite(filename);
    await writeFile(filePath, content);
    const hash = await hashFile(filePath);
    await logEvent({ filename, action: 'upload', hash });
    res.status(201).json({ filename, hash, action: 'upload' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Modify an existing file's content
router.put('/files/:filename', async (req, res) => {
  const { content } = req.body;
  if (content === undefined) {
    return res.status(400).json({ error: 'content is required' });
  }

  try {
    const filePath = path.join(WORKSPACE_DIR, req.params.filename);
    markRecentWrite(req.params.filename);
    await writeFile(filePath, content);
    const hash = await hashFile(filePath);
    await logEvent({ filename: req.params.filename, action: 'modify', hash });
    res.json({ filename: req.params.filename, hash, action: 'modify' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Delete a file from the workspace
router.delete('/files/:filename', async (req, res) => {
  try {
    const filePath = path.join(WORKSPACE_DIR, req.params.filename);
    markRecentWrite(req.params.filename);
    await unlink(filePath);
    await logEvent({ filename: req.params.filename, action: 'delete', hash: null });
    res.json({ filename: req.params.filename, action: 'delete' });
  } catch (err) {
    res.status(500).json({ error: err.message });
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