import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { SUPABASE_KEY, SUPABASE_URL } from "./config";

let client: SupabaseClient | null = null;

/**
 * Client for guests and the main screen. It never carries a signed-in session,
 * so it can only reach the public views and the guest functions.
 */
export function guestClient(): SupabaseClient {
  client ??= createClient(SUPABASE_URL, SUPABASE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  return client;
}

/** Public address of a stored file. */
export function mediaUrl(key: string): string {
  return `${SUPABASE_URL}/storage/v1/object/public/media/${key.split("/").map(encodeURIComponent).join("/")}`;
}
