import path from 'path';
import { fileURLToPath } from 'node:url';
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const WORKSPACE_DIR = path.resolve(__dirname, '../../../workspace');
export function safeResolve(relativePath = '') {
  const resolved = path.resolve(WORKSPACE_DIR, relativePath);
  const withSep = WORKSPACE_DIR.endsWith(path.sep) ? WORKSPACE_DIR : WORKSPACE_DIR + path.sep;
  if (resolved !== WORKSPACE_DIR && !resolved.startsWith(withSep)) {
    throw new Error('Invalid path');
  }
  return resolved;
}