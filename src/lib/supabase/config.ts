export const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
export const SUPABASE_KEY =
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "";

export function isConfigured(): boolean {
  return SUPABASE_URL !== "" && SUPABASE_KEY !== "";
}

/** Emails allowed to sign in as host, from HOST_EMAILS (comma-separated). */
export function hostEmails(): string[] {
  return (process.env.HOST_EMAILS ?? "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
}
