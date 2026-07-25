import { createHash } from 'crypto';
import { readFile } from 'fs/promises';
export async function hashFile(filePath) {
  const buffer = await readFile(filePath);
  return createHash('sha256').update(buffer).digest('hex');
}

export function hashString(content) {
  return createHash('sha256').update(content).digest('hex');
}
