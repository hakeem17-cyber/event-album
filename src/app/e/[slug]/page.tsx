import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { isConfigured } from "@/lib/supabase/config";
import { formatDate } from "@/lib/site";
import { themeVars } from "@/lib/themes";
import { SetupNotice } from "@/app/setup-notice";
import { GuestApp, type GuestEvent } from "./guest";

type PublicEvent = GuestEvent & { theme: string; status: "draft" | "live" };

export default async function GuestPage({ params }: { params: Promise<{ slug: string }> }) {
  if (!isConfigured()) return <SetupNotice />;
  const { slug } = await params;
  const supabase = await createClient();
  const { data } = await supabase
    .from("event_public")
    .select("id, slug, title, monogram, starts_at, duration_hours, timezone, theme, media_limit, video_max_seconds, wish_video_max_seconds, wish_limit, status")
    .eq("slug", slug)
    .maybeSingle();
  if (!data) notFound();
  const event = data as PublicEvent;

  if (event.status === "live") {
    return (
      <div style={themeVars(event.theme)}>
        <GuestApp event={event} />
      </div>
    );
  }

  const [first, ...rest] = event.title.split(/\s*&\s*/);
  return (
    <main className="page center" style={themeVars(event.theme)}>
      {event.monogram ? <div className="oval">{event.monogram}</div> : null}
      <div className="rule" />
      <h1 className="caps display">
        {first}
        {rest.length > 0 ? (
          <>
            <br />&amp;<br />
            {rest.join(" & ")}
          </>
        ) : null}
      </h1>
      <p className="script">{formatDate(new Date(event.starts_at), event.timezone)}</p>
      <div className="rule" />
      <p className="notice" style={{ maxWidth: 420 }}>This album is not open yet. Please check back at the event.</p>
    </main>
  );
}
