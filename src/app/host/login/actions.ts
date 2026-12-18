"use server";

import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { hostEmails } from "@/lib/supabase/config";
import { siteUrl } from "@/lib/site";

export async function sendLink(formData: FormData) {
  const email = String(formData.get("email") ?? "").trim().toLowerCase();
  const allowed = hostEmails();
  // Only listed hosts may sign in. With no list set, nobody can.
  if (!email || !allowed.includes(email)) redirect("/host/login?m=denied");

  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithOtp({
    email,
    options: { emailRedirectTo: `${await siteUrl()}/auth/callback` },
  });
  redirect(error ? "/host/login?m=failed" : "/host/login?m=sent");
}

export async function signOut() {
  const supabase = await createClient();
  await supabase.auth.signOut();
  redirect("/host/login");
}
