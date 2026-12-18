"use server";

import { redirect } from "next/navigation";
import { requireHost } from "@/lib/host";
import { isTheme } from "@/lib/themes";

export type CreateState = { error?: string };

const SLUG = /^[a-z0-9][a-z0-9-]{1,58}[a-z0-9]$/;

export async function createEvent(_prev: CreateState, formData: FormData): Promise<CreateState> {
  const { supabase } = await requireHost();
  const text = (name: string) => String(formData.get(name) ?? "").trim();

  const title = text("title");
  const slug = text("slug").toLowerCase();
  const monogram = text("monogram");
  const date = text("date");
  const time = text("time");
  const duration = Number(text("duration"));
  const wishLimit = Number(text("wish_limit"));
  const theme = text("theme");

  if (!title || title.length > 80) return { error: "Enter the names for the event (up to 80 characters)." };
  if (!SLUG.test(slug)) return { error: "The link name needs 3 to 60 lowercase letters, numbers or hyphens." };
  if (monogram.length > 5) return { error: "Keep the monogram to 5 characters." };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(time)) return { error: "Enter the date and start time." };
  if (!Number.isInteger(duration) || duration < 1 || duration > 12) return { error: "Length must be 1 to 12 hours." };
  if (!Number.isInteger(wishLimit) || wishLimit < 1 || wishLimit > 500) return { error: "Wishes must be 1 to 500." };
  if (!isTheme(theme)) return { error: "Choose a colour theme." };

  // Events are entered in Singapore time (UTC+8, no daylight saving).
  const startsAt = new Date(`${date}T${time}:00+08:00`);
  if (Number.isNaN(startsAt.getTime())) return { error: "That date or time is not valid." };

  const { error } = await supabase.from("events").insert({
    title,
    slug,
    monogram,
    event_date: date,
    starts_at: startsAt.toISOString(),
    duration_hours: duration,
    wish_limit: wishLimit,
    theme,
  });
  if (error) {
    if (error.code === "23505") return { error: "That link name is already used by another event." };
    return { error: "The event could not be saved. Try again." };
  }
  redirect(`/host/${slug}`);
}
