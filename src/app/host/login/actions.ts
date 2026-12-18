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
  // Supabase's free email service sends only a few emails an hour, and one link a minute per address.
  if (error?.code === "over_email_send_rate_limit") redirect("/host/login?m=hourly");
  if (error?.status === 429) redirect("/host/login?m=wait");
  redirect(error ? "/host/login?m=failed" : "/host/login?m=sent");
}

/** Signs the host in with the password they set from the Events page. No email is involved. */
export async function signInPassword(formData: FormData) {
  const email = String(formData.get("email") ?? "").trim().toLowerCase();
  const password = String(formData.get("password") ?? "");
  if (!email || !hostEmails().includes(email)) redirect("/host/login?m=denied");
  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithPassword({ email, password });
  redirect(error ? "/host/login?m=badpass" : "/host");
}

/** Sets or changes the signed-in host's password. */
export async function setPassword(formData: FormData) {
  const password = String(formData.get("password") ?? "");
  const again = String(formData.get("again") ?? "");
  if (password.length < 10) redirect("/host?m=short");
  if (password !== again) redirect("/host?m=mismatch");
  const supabase = await createClient();
  const { data } = await supabase.auth.getUser();
  if (!data.user || !hostEmails().includes((data.user.email ?? "").toLowerCase())) redirect("/host/login");
  const { error } = await supabase.auth.updateUser({ password });
  redirect(error ? "/host?m=pwfailed" : "/host?m=pwset");
}

export async function signOut() {
  const supabase = await createClient();
  await supabase.auth.signOut();
  redirect("/host/login");
}
