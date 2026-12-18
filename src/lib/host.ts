import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { hostEmails } from "@/lib/supabase/config";

/** The signed-in host and a database client acting as them, or a redirect to sign-in. */
export async function requireHost() {
  const supabase = await createClient();
  const { data } = await supabase.auth.getUser();
  const email = (data.user?.email ?? "").toLowerCase();
  if (!data.user || !hostEmails().includes(email)) redirect("/host/login");
  return { supabase, user: data.user };
}

export type EventRow = {
  id: string;
  slug: string;
  title: string;
  monogram: string;
  event_date: string;
  starts_at: string;
  duration_hours: number;
  timezone: string;
  theme: string;
  gallery_seconds: number;
  wishes_seconds: number;
  media_limit: number;
  video_max_seconds: number;
  wish_video_max_seconds: number;
  wish_limit: number;
  status: "draft" | "live" | "archived";
};

export const EVENT_COLUMNS =
  "id, slug, title, monogram, event_date, starts_at, duration_hours, timezone, theme, gallery_seconds, wishes_seconds, media_limit, video_max_seconds, wish_video_max_seconds, wish_limit, status";
