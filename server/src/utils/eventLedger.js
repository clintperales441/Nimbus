import { readFile, writeFile } from 'fs/promises';
import path from 'path';
import { existsSync } from 'fs';

const LEDGER_PATH = path.resolve('../database/event-ledger.json');

async function readLedger() {
  if (!existsSync(LEDGER_PATH)) return [];
  const raw = await readFile(LEDGER_PATH, 'utf-8');
  return raw.trim() ? JSON.parse(raw) : [];
}

async function writeLedger(events) {
  await writeFile(LEDGER_PATH, JSON.stringify(events, null, 2));
}

/**
 * Records a file event locally. This is the pending-events queue --
 * once chain integration (chain.js) is ready, each unsynced event
 * here gets submitted as a transaction and marked synced: true.
 *
 * @param {{ filename: string, action: 'upload'|'modify'|'delete'|'detected', hash: string|null }} event
 */
export async function logEvent({ filename, action, hash }) {
  const events = await readLedger();
  const entry = {
    id: events.length + 1,
    filename,
    action,
    hash,
    timestamp: new Date().toISOString(),
    synced: false, // flips to true once recorded on-chain
    txHash: null,
  };
  events.push(entry);
  await writeLedger(events);
  return entry;
}

export async function getEvents() {
  return readLedger();
}

export async function getUnsyncedEvents() {
  const events = await readLedger();
  return events.filter((e) => !e.synced);
}
