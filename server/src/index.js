import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import workspaceRoutes from './routes/workspace.js';
import chainRoutes from './routes/chain.js';
import { startWorkspaceWatcher } from './utils/watcher.js';

const app = express();
const PORT = process.env.PORT || 4000;

app.use(cors());
app.use(express.json());

app.get('/health', (req, res) => {
  res.json({ status: 'ok', service: 'nimbus' });
});

app.use('/api/workspace', workspaceRoutes);
app.use('/api/chain', chainRoutes);

app.listen(PORT, () => {
  console.log(`Nimbus server running on http://localhost:${PORT}`);
  startWorkspaceWatcher();
});
