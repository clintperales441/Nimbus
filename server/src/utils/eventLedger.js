import { getSupabase } from './supabase.js';

/**
 * Records a file event in the Supabase file_events table. This is the
 * pending-events queue -- once chain integration (chain.js) is ready,
 * each unsynced row here gets submitted as a transaction and updated
 * with synced: true and the resulting tx_hash.
 *
 * @param {{ filename: string, action: 'upload'|'modify'|'delete'|'detected', hash: string|null }} event
 */
export async function logEvent({ filename, action, hash }) {
  const supabase = getSupabase();
  const { data, error } = await supabase
    .from('file_events')
    .insert({ filename, action, hash, synced: false })
    .select()
    .single();

  if (error) {
    console.error('[eventLedger] failed to log event:', error.message);
    throw error;
  }

  return toClientShape(data);
}

export async function getEvents() {
  const supabase = getSupabase();
  const { data, error } = await supabase
    .from('file_events')
    .select('*')
    .order('created_at', { ascending: true });

  if (error) {
    console.error('[eventLedger] failed to fetch events:', error.message);
    throw error;
  }

  return data.map(toClientShape);
}

export async function getUnsyncedEvents() {
  const supabase = getSupabase();
  const { data, error } = await supabase
    .from('file_events')
    .select('*')
    .eq('synced', false)
    .order('created_at', { ascending: true });

  if (error) {
    console.error('[eventLedger] failed to fetch unsynced events:', error.message);
    throw error;
  }

  return data.map(toClientShape);
}

export async function getEventById(id) {
  const supabase = getSupabase();
  const { data, error } = await supabase
    .from('file_events')
    .select('*')
    .eq('id', id)
    .single();

  if (error) {
    console.error('[eventLedger] failed to fetch event:', error.message);
    throw error;
  }

  return toClientShape(data);
}

// Marks an event as synced once it's been recorded on-chain.
// Will be called from chain.js once transaction sending is wired up.
export async function markSynced(id, txHash) {
  const supabase = getSupabase();
  const { data, error } = await supabase
    .from('file_events')
    .update({ synced: true, tx_hash: txHash })
    .eq('id', id)
    .select()
    .single();

  if (error) {
    console.error('[eventLedger] failed to mark event synced:', error.message);
    throw error;
  }

  return toClientShape(data);
}

// Supabase returns snake_case columns (created_at, tx_hash) -- map to
// the camelCase-ish shape the rest of the app (and the client UI) expects.
function toClientShape(row) {
  return {
    id: row.id,
    filename: row.filename,
    action: row.action,
    hash: row.hash,
    timestamp: row.created_at,
    synced: row.synced,
    txHash: row.tx_hash,
  };
}