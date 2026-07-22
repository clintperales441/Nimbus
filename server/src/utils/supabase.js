import { createClient } from '@supabase/supabase-js';

if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SECRET_KEY) {
  console.warn('[supabase] SUPABASE_URL or SUPABASE_SECRET_KEY is missing from .env');
}

// Using the secret key here since this only ever runs on the server.
// Never import this file or expose this key in client-side code.
let supabase = null;

export function getSupabase() {
  if (!supabase) {
    supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SECRET_KEY);
  }

  return supabase;
}