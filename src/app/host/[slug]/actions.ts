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
