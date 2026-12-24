"use server";

import { revalidatePath } from "next/cache";
import { requireHost } from "@/lib/host";
import { isTheme } from "@/lib/themes";
import type { Cue } from "@/lib/speech";

export async function setStatus(formData: FormData) {
  const { supabase } = await requireHost();
  const slug = String(formData.get("slug") ?? "");
  const status = String(formData.get("status") ?? "");
  if (status !== "draft" && status !== "live") return;
  await supabase.from("events").update({ status }).eq("slug", slug);
  revalidatePath(`/host/${slug}`);
}

/** Hides an item from the main screen, or shows it (which also overrules a hold by the checks). */
export async function setHidden(formData: FormData) {
  const { supabase } = await requireHost();
  const slug = String(formData.get("slug") ?? "");
  const table = String(formData.get("table") ?? "");
  const id = String(formData.get("id") ?? "");
  const hidden = formData.get("hidden") === "true";
  if (table !== "media" && table !== "wishes") return;
  if (hidden) {
    await supabase.from(table).update({ hidden }).eq("id", id);
  } else {
    // Showing an item the word filter or the checks held also clears its flag.
    const shown = { hidden: false, flagged: false };
    const checked = { ...shown, screen_status: "passed", screen_note: null };
    if (table === "media") {
      const { error } = await supabase.from("media").update(checked).eq("id", id);
      if (error) await supabase.from("media").update(shown).eq("id", id);
    } else {
      const { data } = await supabase.from("wishes").update(shown).eq("id", id).select("media_id").maybeSingle();
      const mediaId = (data as { media_id?: string | null } | null)?.media_id;
      if (mediaId) await supabase.from("media").update(checked).eq("id", mediaId);
    }
    // The host has now seen something from this guest, so a waiting guest is approved.
    const guestId = String(formData.get("guest") ?? "");
    if (guestId) await supabase.rpc("host_set_guest", { p_guest: guestId, p_status: "approved" });
  }
  revalidatePath(`/host/${slug}`);
}

/** Approves a waiting guest, blocks one, or lifts a block. */
export async function setGuest(formData: FormData) {
  const { supabase } = await requireHost();
  const slug = String(formData.get("slug") ?? "");
  const guest = String(formData.get("guest") ?? "");
  const status = String(formData.get("status") ?? "");
  await supabase.rpc("host_set_guest", { p_guest: guest, p_status: status });
  revalidatePath(`/host/${slug}`);
}

export type PendingItem = {
  id: string;
  kind: "photo" | "video";
  storage_key: string;
  poster_key: string | null;
  duration_seconds: number | null;
  transcript: string | null;
  name: string;
};

/** Photos and videos still waiting for the screening engine, oldest first. */
export async function listPending(slug: string): Promise<PendingItem[]> {
  const { supabase } = await requireHost();
  const { data: event } = await supabase.from("events").select("id").eq("slug", slug).maybeSingle();
  if (!event) return [];
  const { data, error } = await supabase
    .from("media")
    .select("id, kind, storage_key, poster_key, duration_seconds, transcript, guests(display_name)")
    .eq("event_id", (event as { id: string }).id)
    .eq("screen_status", "pending")
    .eq("hidden", false)
    .order("created_at", { ascending: true })
    .limit(30);
  if (error) throw new Error("The waiting items could not be read.");
  return ((data ?? []) as unknown as (Omit<PendingItem, "name"> & { guests: { display_name: string } | null })[])
    .map(({ guests, ...item }) => ({ ...item, name: guests?.display_name ?? "a guest" }));
}

/**
 * Records what the screening engine decided and reports where the item now stands,
 * or null when it could not be saved. A pass never undoes a hold.
 */
export async function recordVerdict(slug: string, id: string, verdict: "passed" | "held", note = ""): Promise<"passed" | "held" | null> {
  const { supabase } = await requireHost();
  const update = verdict === "passed"
    ? supabase.from("media").update({ screen_status: "passed" }).eq("id", id).eq("screen_status", "pending")
    : supabase.from("media").update({ screen_status: "held", hidden: true, flagged: true, screen_note: note.slice(0, 200) }).eq("id", id);
  const { error } = await update;
  if (error) return null;
  const { data } = await supabase.from("media").select("screen_status").eq("id", id).maybeSingle();
  revalidatePath(`/host/${slug}`);
  return (data as { screen_status?: string } | null)?.screen_status === "held" ? "held" : "passed";
}

export type BotState = { error?: string; message?: string };

/** Saves or removes the Cloudflare Turnstile keys. The database tests the secret before keeping it. */
export async function saveBotCheck(_prev: BotState, formData: FormData): Promise<BotState> {
  const { supabase } = await requireHost();
  const slug = String(formData.get("slug") ?? "");
  const off = formData.get("off") === "true";
  const site = off ? "" : String(formData.get("site_key") ?? "").trim();
  const secret = off ? "" : String(formData.get("secret_key") ?? "").trim();
  if (!off && (!site || !secret)) return { error: "Paste both keys." };
  const { data, error } = await supabase.rpc("host_set_bot_check", { p_site: site, p_secret: secret });
  if (error) {
    if (error.message.includes("EA_KEYS")) return { error: "Those do not look like the two keys. Copy each one again." };
    if (error.message.includes("EA_SECRET")) return { error: "Cloudflare did not accept the secret key. Copy it again." };
    if (error.message.includes("EA_BOT_DOWN")) return { error: "Cloudflare could not be reached from the database. The keys were not saved." };
    return { error: "The keys could not be saved. Try again." };
  }
  revalidatePath(`/host/${slug}`);
  return { message: data === "on" ? "The bot check is on." : "The bot check is off." };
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
  // These two are only on the form once the database has the screening update.
  const screening = formData.has("blocked_words")
    ? { screening: formData.get("screening") === "on", blocked_words: String(formData.get("blocked_words") ?? "").trim().slice(0, 2000) }
    : {};
  const { error } = await supabase.from("events").update({ theme, ...values, ...screening }).eq("slug", slug);
  if (error) return { error: "The settings could not be saved. Try again." };
  revalidatePath(`/host/${slug}`);
  return { saved: true };
}
