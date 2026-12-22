"use server";

import { revalidatePath } from "next/cache";
import { requireHost } from "@/lib/host";
import { isTheme } from "@/lib/themes";

export async function setStatus(formData: FormData) {
  const { supabase } = await requireHost();
  const slug = String(formData.get("slug") ?? "");
  const status = String(formData.get("status") ?? "");
  if (status !== "draft" && status !== "live") return;
  await supabase.from("events").update({ status }).eq("slug", slug);
  revalidatePath(`/host/${slug}`);
}

/** Hides an item from the main screen, or restores it. */
export async function setHidden(formData: FormData) {
  const { supabase } = await requireHost();
  const slug = String(formData.get("slug") ?? "");
  const table = String(formData.get("table") ?? "");
  const id = String(formData.get("id") ?? "");
  const hidden = formData.get("hidden") === "true";
  if (table !== "media" && table !== "wishes") return;
  // Restoring an item the word filter held also clears its flag.
  await supabase.from(table).update(hidden ? { hidden } : { hidden, flagged: false }).eq("id", id);
  revalidatePath(`/host/${slug}`);
}

export type ReleaseState = { error?: string; open?: number };

/** Opens the next scheduled batch of wish slots now, ahead of its hour. */
export async function releaseSlots(_prev: ReleaseState, formData: FormData): Promise<ReleaseState> {
  const { supabase } = await requireHost();
  const slug = String(formData.get("slug") ?? "");
  const { data, error } = await supabase.rpc("host_release_slots", { p_slug: slug });
  if (error) {
    if (error.message.includes("EA_CLOSED")) return { error: "Wishes have closed for this event." };
    return { error: "The slots could not be opened. Try again." };
  }
  revalidatePath(`/host/${slug}`);
  return { open: Number(data) };
}

export type Cue = { start: number; end: number; text: string };

/** Saves the words shown over a video on the main screen, with timed lines when there are any. */
export async function saveWords(formData: FormData) {
  const { supabase } = await requireHost();
  const slug = String(formData.get("slug") ?? "");
  const id = String(formData.get("id") ?? "");
  const words = String(formData.get("words") ?? "").trim().slice(0, 2000);
  let cues: Cue[] | null = null;
  try {
    const raw = JSON.parse(String(formData.get("cues") ?? "null"));
    if (Array.isArray(raw)) {
      cues = raw
        .filter((c) => c && typeof c.text === "string" && Number.isFinite(c.start) && Number.isFinite(c.end))
        .slice(0, 200)
        .map((c) => ({ start: Number(c.start), end: Number(c.end), text: String(c.text).slice(0, 400) }));
    }
  } catch {}
  await supabase
    .from("media")
    .update({ transcript: words || null, transcript_cues: words ? cues : null, transcript_status: words ? "ready" : "pending" })
    .eq("id", id);
  revalidatePath(`/host/${slug}`);
}

export type SettingsState = { error?: string; saved?: boolean };

export async function saveSettings(_prev: SettingsState, formData: FormData): Promise<SettingsState> {
  const { supabase } = await requireHost();
  const slug = String(formData.get("slug") ?? "");
  const theme = String(formData.get("theme") ?? "");
  const int = (name: string) => Number(String(formData.get(name) ?? ""));
  const values = {
    gallery_seconds: int("gallery_seconds"),
    wishes_seconds: int("wishes_seconds"),
    media_limit: int("media_limit"),
    video_max_seconds: int("video_max_seconds"),
    wish_video_max_seconds: int("wish_video_max_seconds"),
    wish_limit: int("wish_limit"),
  };
  const ranges: Record<keyof typeof values, [number, number, string]> = {
    gallery_seconds: [5, 600, "Gallery time"],
    wishes_seconds: [5, 600, "Wishes time"],
    media_limit: [1, 50, "Photos and videos per guest"],
    video_max_seconds: [5, 120, "Longest gallery video"],
    wish_video_max_seconds: [5, 120, "Longest video wish"],
    wish_limit: [1, 500, "Wishes for the event"],
  };
  if (!isTheme(theme)) return { error: "Choose a colour theme." };
  for (const key of Object.keys(values) as (keyof typeof values)[]) {
    const [min, max, label] = ranges[key];
    if (!Number.isInteger(values[key]) || values[key] < min || values[key] > max) {
      return { error: `${label} must be ${min} to ${max}.` };
    }
  }
  const { error } = await supabase.from("events").update({ theme, ...values }).eq("slug", slug);
  if (error) return { error: "The settings could not be saved. Try again." };
  revalidatePath(`/host/${slug}`);
  return { saved: true };
}
