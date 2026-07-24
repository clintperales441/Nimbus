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

// Resolves a user-supplied relative path (a folder path, or a
// "folder/filename" file path) against WORKSPACE_DIR, and throws if
// the result would escape it -- e.g. a folder named "../../etc" or a
// path containing "..". Folder names are now user input that gets
// joined directly into real filesystem paths, so every route that
// touches the filesystem based on a client-supplied path must go
// through this rather than a bare path.join.
export function safeResolve(relativePath = '') {
  const resolved = path.resolve(WORKSPACE_DIR, relativePath);
  const withSep = WORKSPACE_DIR.endsWith(path.sep) ? WORKSPACE_DIR : WORKSPACE_DIR + path.sep;
  if (resolved !== WORKSPACE_DIR && !resolved.startsWith(withSep)) {
    throw new Error('Invalid path');
  }
  return resolved;
}