"use server";

import { revalidatePath } from "next/cache";
import { requireHost } from "@/lib/host";

export async function setStatus(formData: FormData) {
  const { supabase } = await requireHost();
  const slug = String(formData.get("slug") ?? "");
  const status = String(formData.get("status") ?? "");
  if (status !== "draft" && status !== "live") return;
  await supabase.from("events").update({ status }).eq("slug", slug);
  revalidatePath(`/host/${slug}`);
}

/** Saves the words shown over a video on the main screen. */
export async function saveWords(formData: FormData) {
  const { supabase } = await requireHost();
  const slug = String(formData.get("slug") ?? "");
  const id = String(formData.get("id") ?? "");
  const words = String(formData.get("words") ?? "").trim().slice(0, 2000);
  await supabase
    .from("media")
    .update({ transcript: words || null, transcript_status: words ? "ready" : "pending" })
    .eq("id", id);
  revalidatePath(`/host/${slug}`);
}
