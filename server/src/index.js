import 'dotenv/config';
import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import workspaceRoutes from './routes/workspace.js';
import chainRoutes from './routes/chain.js';
import { startWorkspaceWatcher } from './utils/watcher.js';

const app = express();
const PORT = process.env.PORT || 4000;
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const clientDir = path.resolve(__dirname, '../../client');

app.disable('x-powered-by');
// Uploads send the whole file's content as a JSON string body, so the
// default 100kb limit on express.json() is easy to exceed with
// anything beyond a small text file. 25mb comfortably covers typical
// documents/PDFs for this project without leaving the limit wide open.
app.use(express.json({ limit: '25mb' }));
app.use(express.static(clientDir));

app.get('/health', (req, res) => {
  res.json({ status: 'ok', service: 'nimbus' });
});

app.get('/', (req, res) => {
  res.sendFile(path.join(clientDir, 'index.html'));
});

app.use('/api/workspace', workspaceRoutes);
app.use('/api/chain', chainRoutes);

app.listen(PORT, () => {
  console.log(`Nimbus server running on http://localhost:${PORT}`);
  startWorkspaceWatcher();
});