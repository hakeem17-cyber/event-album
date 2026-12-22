// The per-event home screen icon: the couple's initials and the date in a frame, in the event's colours.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ImageResponse } from "next/og";
import { createClient } from "@/lib/supabase/server";
import { isConfigured } from "@/lib/supabase/config";
import { DEFAULT_THEME, THEMES, isTheme } from "@/lib/themes";
import { initialsFor } from "@/lib/initials";

export type IconEvent = { title: string; monogram: string | null; starts_at: string; timezone: string; theme: string };

export async function iconEvent(slug: string): Promise<IconEvent | null> {
  if (!isConfigured()) return null;
  const supabase = await createClient();
  const { data } = await supabase
    .from("event_public")
    .select("title, monogram, starts_at, timezone, theme")
    .eq("slug", slug)
    .maybeSingle();
  return (data as IconEvent | null) ?? null;
}

export async function eventIcon(slug: string, size: number) {
  const event = await iconEvent(slug);
  if (!event) return new Response("Not found", { status: 404 });
  const theme = THEMES[isTheme(event.theme) ? event.theme : DEFAULT_THEME];
  const initials = initialsFor(event.monogram, event.title);
  const date = new Intl.DateTimeFormat("en-GB", { day: "2-digit", month: "2-digit", timeZone: event.timezone })
    .format(new Date(event.starts_at))
    .replace("/", ".");
  const [serif, sans] = await Promise.all([
    readFile(join(process.cwd(), "src/assets/cormorant-garamond-latin-600-normal.woff")),
    readFile(join(process.cwd(), "src/assets/jost-latin-400-normal.woff")),
  ]);
  const u = size / 180;
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", padding: 20 * u, background: theme.panel }}>
        <div
          style={{
            flex: 1,
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
            border: `${Math.max(2, 3 * u)}px solid ${theme.ink}`,
          }}
        >
          <div style={{ fontFamily: "serif", fontSize: (initials.length > 3 ? 42 : 58) * u, color: theme.ink }}>{initials}</div>
          <div style={{ fontFamily: "sans", fontSize: 18 * u, letterSpacing: 3 * u, color: theme.muted }}>{date}</div>
        </div>
      </div>
    ),
    {
      width: size,
      height: size,
      fonts: [
        { name: "serif", data: serif, weight: 400, style: "normal" },
        { name: "sans", data: sans, weight: 400, style: "normal" },
      ],
      headers: { "Cache-Control": "public, max-age=3600" },
    },
  );
}
