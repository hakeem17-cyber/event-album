import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { hostEmails } from "@/lib/supabase/config";

// The sign-in link in the email lands here with a one-time code.
export async function GET(request: NextRequest) {
  const code = request.nextUrl.searchParams.get("code");
  const to = (path: string) => NextResponse.redirect(new URL(path, request.url));
  if (!code) return to("/host/login?m=expired");

  const supabase = await createClient();
  const { data, error } = await supabase.auth.exchangeCodeForSession(code);
  if (error || !data.user) return to("/host/login?m=expired");

  const email = (data.user.email ?? "").toLowerCase();
  if (!hostEmails().includes(email)) {
    await supabase.auth.signOut();
    return to("/host/login?m=denied");
  }
  return to("/host");
}
