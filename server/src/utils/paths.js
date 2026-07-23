import path from 'path';
import { fileURLToPath } from 'node:url';

// Resolves relative to this file's location on disk, not the process's
// current working directory. `path.resolve('../workspace')` (the old
// approach) only worked if you happened to launch the server from
// server/ -- run `npm start` from anywhere else (repo root, a CI
// runner, etc.) and it silently pointed at the wrong folder.
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// server/src/utils -> server/src -> server -> <repo root>/workspace
export const WORKSPACE_DIR = path.resolve(__dirname, '../../../workspace');