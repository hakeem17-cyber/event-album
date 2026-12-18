import Link from "next/link";
import { notFound } from "next/navigation";
import QRCode from "qrcode";
import { isConfigured } from "@/lib/supabase/config";
import { requireHost, EVENT_COLUMNS, type EventRow } from "@/lib/host";
import { formatDate, formatTime, siteUrl } from "@/lib/site";
import { releaseSchedule } from "@/lib/slots";
import { themeVars } from "@/lib/themes";
import { SetupNotice } from "@/app/setup-notice";
import { mediaUrl } from "@/lib/supabase/browser";
import { saveWords, setStatus } from "./actions";

export default async function EventPage({ params }: { params: Promise<{ slug: string }> }) {
  if (!isConfigured()) return <SetupNotice />;
  const { slug } = await params;
  const { supabase } = await requireHost();
  const { data } = await supabase.from("events").select(EVENT_COLUMNS).eq("slug", slug).maybeSingle();
  if (!data) notFound();
  const event = data as EventRow;

  const guestUrl = `${await siteUrl()}/e/${event.slug}`;
  const qr = await QRCode.toString(guestUrl, {
    type: "svg",
    margin: 2,
    errorCorrectionLevel: "M",
    color: { dark: "#0F1F1C", light: "#F1F0EB" },
  });
  const { data: videoRows } = await supabase
    .from("media")
    .select("id, storage_key, transcript, is_wish, duration_seconds, created_at, guests(display_name)")
    .eq("event_id", event.id)
    .eq("kind", "video")
    .order("created_at", { ascending: false })
    .limit(100);
  const videos = (videoRows ?? []) as unknown as {
    id: string; storage_key: string; transcript: string | null; is_wish: boolean;
    duration_seconds: number | null; guests: { display_name: string } | null;
  }[];
  const startsAt = new Date(event.starts_at);
  const schedule = releaseSchedule({ wishLimit: event.wish_limit, durationHours: event.duration_hours, startsAt });
  const live = event.status === "live";

  return (
    <main className="page" style={themeVars(event.theme)}>
      <header className="bar">
        <div className="bar-left">
          <div className="oval">{event.monogram || "ea"}</div>
          <div>
            <div className="label">
              Host panel · {formatDate(startsAt, event.timezone)} · {event.status}
            </div>
            <h1 className="caps h1">{event.title}</h1>
          </div>
        </div>
        <div className="row" style={{ gap: 10 }}>
          <Link className="btn" href="/host">
            All events
          </Link>
          {live ? (
            <a className="btn" href={`/e/${event.slug}/screen`} target="_blank" rel="noreferrer">
              Open main screen
            </a>
          ) : null}
          <form action={setStatus}>
            <input type="hidden" name="slug" value={event.slug} />
            <input type="hidden" name="status" value={live ? "draft" : "live"} />
            <button className={live ? "btn" : "btn btn-solid"} type="submit">
              {live ? "Back to draft" : "Go live"}
            </button>
          </form>
        </div>
      </header>
      <div className="wrap split" style={{ flexDirection: "row" }}>
        <div className="side card">
          <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 12 }}>
            <div className="script">Guest QR code</div>
            <div className="qr" role="img" aria-label={`QR code for ${guestUrl}`} dangerouslySetInnerHTML={{ __html: qr }} />
            <a href={guestUrl} style={{ overflowWrap: "anywhere", textAlign: "center" }}>
              {guestUrl}
            </a>
          </div>
          <div>
            <div className="script" style={{ marginBottom: 8 }}>Settings</div>
            <div className="kv"><span className="muted">Colour theme</span><span>{event.theme}</span></div>
            <div className="kv"><span className="muted">Starts</span><span>{formatTime(startsAt, event.timezone)}</span></div>
            <div className="kv"><span className="muted">Length</span><span>{event.duration_hours} {event.duration_hours === 1 ? "hour" : "hours"}</span></div>
            <div className="kv"><span className="muted">Photos and videos per guest</span><span>{event.media_limit}</span></div>
            <div className="kv"><span className="muted">Longest gallery video</span><span>{event.video_max_seconds} seconds</span></div>
            <div className="kv"><span className="muted">Longest video wish</span><span>{event.wish_video_max_seconds} seconds</span></div>
            <div className="kv"><span className="muted">Wishes for the event</span><span>{event.wish_limit}</span></div>
          </div>
        </div>
        <div className="main">
          <div>
            <h2 className="caps" style={{ fontSize: 26 }}>Wish slots</h2>
            <p className="muted" style={{ margin: "4px 0 12px" }}>
              Slots open at the start of each hour. Unused slots carry over.
            </p>
            <table className="table">
              <thead>
                <tr><th className="label">Opens at</th><th className="label" style={{ textAlign: "left" }}>New slots</th><th className="label">Total open</th></tr>
              </thead>
              <tbody>
                {schedule.map((r) => (
                  <tr key={r.at.getTime()}>
                    <td>{formatTime(r.at, event.timezone)}</td>
                    <td style={{ textAlign: "left" }}>{r.batch}</td>
                    <td>{r.total}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div>
            <h2 className="caps" style={{ fontSize: 26 }}>Video words</h2>
            <p className="muted" style={{ margin: "4px 0 12px" }}>
              The words shown over each video on the main screen. Type what is said, then save.
            </p>
            {videos.length === 0 ? (
              <p className="hint">No videos yet.</p>
            ) : (
              <div className="words-list">
                {videos.map((v) => (
                  <div className="words-item" key={v.id}>
                    <video src={mediaUrl(v.storage_key)} controls preload="metadata" playsInline />
                    <form action={saveWords}>
                      <input type="hidden" name="slug" value={event.slug} />
                      <input type="hidden" name="id" value={v.id} />
                      <label className="label" htmlFor={`words-${v.id}`}>
                        {v.is_wish ? "Video wish" : "Gallery video"} from {v.guests?.display_name ?? "a guest"}
                        {v.transcript ? "" : " · no words yet"}
                      </label>
                      <textarea className="input" id={`words-${v.id}`} name="words" maxLength={2000} defaultValue={v.transcript ?? ""} />
                      <div>
                        <button className="btn" type="submit">Save words</button>
                      </div>
                    </form>
                  </div>
                ))}
              </div>
            )}
          </div>
          <p className="notice">
            {live
              ? "This event is live: guests can add photos, videos and a wish, and the main screen is running. Hiding items and the download arrive with the host panel milestone."
              : "This event is a draft. Guests who scan the code see the names and date, with a note that the album is not open yet."}
          </p>
        </div>
      </div>
    </main>
  );
}
