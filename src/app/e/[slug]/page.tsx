import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { isConfigured } from "@/lib/supabase/config";
import { formatDate, formatTime } from "@/lib/site";
import { nextRelease, slotsReleased } from "@/lib/slots";
import { themeVars } from "@/lib/themes";
import { SetupNotice } from "@/app/setup-notice";

type PublicEvent = {
  slug: string;
  title: string;
  monogram: string;
  starts_at: string;
  duration_hours: number;
  timezone: string;
  theme: string;
  wish_limit: number;
  status: "draft" | "live";
};

export default async function GuestPage({ params }: { params: Promise<{ slug: string }> }) {
  if (!isConfigured()) return <SetupNotice />;
  const { slug } = await params;
  const supabase = await createClient();
  const { data } = await supabase
    .from("event_public")
    .select("slug, title, monogram, starts_at, duration_hours, timezone, theme, wish_limit, status")
    .eq("slug", slug)
    .maybeSingle();
  if (!data) notFound();
  const event = data as PublicEvent;

  const startsAt = new Date(event.starts_at);
  const now = new Date();
  const config = { wishLimit: event.wish_limit, durationHours: event.duration_hours, startsAt };
  const open = slotsReleased(config, now);
  const next = nextRelease(config, now);
  const [first, ...rest] = event.title.split(/\s*&\s*/);

  let message: string;
  if (event.status !== "live") {
    message = "This album is not open yet. Please check back at the event.";
  } else if (now < startsAt) {
    message = `The album opens at ${formatTime(startsAt, event.timezone)}.`;
  } else {
    message = "The album is open. Photo, video and wish uploads are coming to this page soon.";
  }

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
      <p className="script">{formatDate(startsAt, event.timezone)}</p>
      <div className="rule" />
      <p className="notice" style={{ maxWidth: 420 }}>{message}</p>
      {event.status === "live" ? (
        <p className="label">
          {open} of {event.wish_limit} wish slots open
          {next ? ` · next ${next.slots} at ${formatTime(next.at, event.timezone)}` : ""}
        </p>
      ) : null}
    </main>
  );
}
