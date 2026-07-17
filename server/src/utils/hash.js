import { createHash } from 'crypto';
import { readFile } from 'fs/promises';

/**
 * Computes the SHA-256 hash of a file's contents.
 * @param {string} filePath - absolute or relative path to the file
 * @returns {Promise<string>} hex-encoded SHA-256 hash
 */
export async function hashFile(filePath) {
  const buffer = await readFile(filePath);
  return createHash('sha256').update(buffer).digest('hex');
}

/**
 * Computes the SHA-256 hash of an arbitrary string (e.g. filename + timestamp).
 * @param {string} content
 * @returns {string} hex-encoded SHA-256 hash
 */
export function hashString(content) {
  return createHash('sha256').update(content).digest('hex');
}
