import { createClient, type SupabaseClient } from "@supabase/supabase-js";

// Palm & Polish Cleaning Co. has its own Supabase project. Server-side only.
export function palmClient(): SupabaseClient | null {
  const url = process.env.PALM_SUPABASE_URL;
  const key = process.env.PALM_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}
