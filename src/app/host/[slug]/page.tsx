import Link from "next/link";
import { notFound } from "next/navigation";
import QRCode from "qrcode";
import { isConfigured } from "@/lib/supabase/config";
import { mediaUrl } from "@/lib/supabase/browser";
import { requireHost, EVENT_COLUMNS, type EventRow } from "@/lib/host";
import { formatDate, formatTime, siteUrl } from "@/lib/site";
import { formatDuration } from "@/lib/media";
import { releaseSchedule, slotsReleased } from "@/lib/slots";
import { themeVars } from "@/lib/themes";
import { SetupNotice } from "@/app/setup-notice";
import { saveWords, setHidden, setStatus } from "./actions";
import { AutoWords, DownloadZip, Refresher, ReleaseSlots, SettingsForm, type ZipFile } from "./widgets";

type MediaRow = {
  id: string;
  kind: "photo" | "video";
  storage_key: string;
  poster_key: string | null;
  width: number;
  height: number;
  duration_seconds: number | null;
  transcript: string | null;
  is_wish: boolean;
  hidden: boolean;
  flagged: boolean;
  created_at: string;
  guests: { display_name: string } | null;
};
type WishRow = {
  id: string;
  body: string;
  hidden: boolean;
  flagged: boolean;
  created_at: string;
  media_id: string | null;
  guests: { display_name: string } | null;
};

const TABS = ["gallery", "wishes", "hidden"] as const;
type Tab = (typeof TABS)[number];

const safe = (name: string) => name.replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "").slice(0, 30) || "guest";
const ext = (key: string) => key.slice(key.lastIndexOf(".") + 1);

export default async function EventPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ tab?: string }>;
}) {
  if (!isConfigured()) return <SetupNotice />;
  const { slug } = await params;
  const { tab: tabParam } = await searchParams;
  const tab: Tab = TABS.includes(tabParam as Tab) ? (tabParam as Tab) : "gallery";
  const { supabase } = await requireHost();
  const { data } = await supabase.from("events").select(EVENT_COLUMNS).eq("slug", slug).maybeSingle();
  if (!data) notFound();
  const event = data as EventRow;

  const [mediaResult, wishResult] = await Promise.all([
    supabase
      .from("media")
      .select("id, kind, storage_key, poster_key, width, height, duration_seconds, transcript, is_wish, hidden, flagged, created_at, guests(display_name)")
      .eq("event_id", event.id)
      .order("created_at", { ascending: false })
      .limit(1000),
    supabase
      .from("wishes")
      .select("id, body, hidden, flagged, created_at, media_id, guests(display_name)")
      .eq("event_id", event.id)
      .order("created_at", { ascending: false })
      .limit(1000),
  ]);
  const media = (mediaResult.data ?? []) as unknown as MediaRow[];
  const wishes = (wishResult.data ?? []) as unknown as WishRow[];
  const byId = new Map(media.map((m) => [m.id, m]));
  const gallery = media.filter((m) => !m.is_wish);
  const shownGallery = gallery.filter((m) => !m.hidden);
  const shownWishes = wishes.filter((w) => !w.hidden);
  const hiddenGallery = gallery.filter((m) => m.hidden);
  const hiddenWishes = wishes.filter((w) => w.hidden);

  const guestUrl = `${await siteUrl()}/e/${event.slug}`;
  const qr = await QRCode.toString(guestUrl, { type: "svg", margin: 2, errorCorrectionLevel: "M", color: { dark: "#0F1F1C", light: "#F1F0EB" } });
  const startsAt = new Date(event.starts_at);
  const slotConfig = { wishLimit: event.wish_limit, durationHours: event.duration_hours, startsAt };
  const schedule = releaseSchedule(slotConfig);
  // Slots the host opened early. Read on its own so the page still loads on a database without that column.
  const early = await supabase.from("events").select("early_slots").eq("id", event.id).maybeSingle();
  const earlySlots = Math.min(event.wish_limit, Number((early.data as { early_slots?: number } | null)?.early_slots ?? 0));
  const openNow = Math.max(slotsReleased(slotConfig, new Date()), earlySlots);
  // No button until the database has the early-release update.
  const nextTotal = early.error ? undefined : schedule.find((r) => r.total > openNow)?.total;
  const live = event.status === "live";
  const name = (row: { guests: { display_name: string } | null }) => row.guests?.display_name ?? "a guest";

  // Everything visible goes into the ZIP: gallery items, video wishes, and the wishes as text.
  const files: ZipFile[] = [];
  [...shownGallery].reverse().forEach((m, i) => {
    const n = String(i + 1).padStart(3, "0");
    files.push({ name: `${m.kind === "photo" ? "photos" : "videos"}/${n}-${safe(name(m))}.${ext(m.storage_key)}`, url: mediaUrl(m.storage_key) });
  });
  const wishLines: string[] = [`Wishes for ${event.title}`, ""];
  [...shownWishes].reverse().forEach((w, i) => {
    const video = w.media_id ? byId.get(w.media_id) : undefined;
    if (video && !video.hidden) {
      const n = String(i + 1).padStart(3, "0");
      const file = `wish-videos/${n}-${safe(name(w))}.${ext(video.storage_key)}`;
      files.push({ name: file, url: mediaUrl(video.storage_key) });
      wishLines.push(`${name(w)} (video, ${file}):`, video.transcript ?? "(no words written)", "");
    } else if (!video) {
      wishLines.push(`${name(w)}:`, w.body, "");
    }
  });

  const pending = media
    .filter((m) => m.kind === "video" && !m.hidden && !m.transcript)
    .map((m) => ({ id: m.id, url: mediaUrl(m.storage_key), name: name(m) }));

  const HideButton = ({ table, id, hidden }: { table: "media" | "wishes"; id: string; hidden: boolean }) => (
    <form action={setHidden}>
      <input type="hidden" name="slug" value={event.slug} />
      <input type="hidden" name="table" value={table} />
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="hidden" value={hidden ? "false" : "true"} />
      <button className={hidden ? "btn btn-solid" : "btn"} type="submit">{hidden ? "Restore" : "Hide"}</button>
    </form>
  );

  const Words = ({ m }: { m: MediaRow }) => (
    <form action={saveWords} className="feed-words">
      <input type="hidden" name="slug" value={event.slug} />
      <input type="hidden" name="id" value={m.id} />
      <label className="label" htmlFor={`words-${m.id}`}>Words on screen{m.transcript ? "" : " · none yet"}</label>
      <textarea className="input" id={`words-${m.id}`} name="words" maxLength={2000} defaultValue={m.transcript ?? ""} />
      <div><button className="btn" type="submit">Save words</button></div>
    </form>
  );

  const MediaCard = ({ m }: { m: MediaRow }) => (
    <div className="feed-item">
      <div className="feed-thumb" style={{ aspectRatio: `${m.width} / ${m.height}` }}>
        {m.kind === "photo" ? (
          // eslint-disable-next-line @next/next/no-img-element -- guest uploads live in storage
          <img src={mediaUrl(m.storage_key)} alt={`Photo from ${name(m)}`} loading="lazy" />
        ) : (
          <video src={mediaUrl(m.storage_key)} poster={m.poster_key ? mediaUrl(m.poster_key) : undefined} controls preload="none" playsInline />
        )}
      </div>
      <div className="feed-meta">
        <div>
          <div className="label" style={{ color: "var(--ink)" }}>{name(m)}</div>
          <div className="hint">
            {m.kind === "photo" ? "Photo" : `Video ${formatDuration(m.duration_seconds ?? 0)}`} · {m.height > m.width ? "portrait" : "landscape"} · {formatTime(new Date(m.created_at), event.timezone)}
          </div>
          {m.flagged ? <div className="hint"><strong>Held by the word filter</strong></div> : null}
        </div>
        <HideButton table="media" id={m.id} hidden={m.hidden} />
      </div>
      {m.kind === "video" ? <Words m={m} /> : null}
    </div>
  );

  const WishCard = ({ w }: { w: WishRow }) => {
    const video = w.media_id ? byId.get(w.media_id) : undefined;
    return (
      <div className="feed-wish">
        <div className="feed-meta">
          <div>
            <div className="label" style={{ color: "var(--ink)" }}>{name(w)}</div>
            <div className="hint">{video ? "Video wish" : "Written wish"} · {formatTime(new Date(w.created_at), event.timezone)}</div>
            {w.flagged || video?.flagged ? <div className="hint"><strong>Held by the word filter</strong></div> : null}
          </div>
          <HideButton table="wishes" id={w.id} hidden={w.hidden} />
        </div>
        {video ? (
          <div className="feed-wish-video">
            <video src={mediaUrl(video.storage_key)} poster={video.poster_key ? mediaUrl(video.poster_key) : undefined} controls preload="none" playsInline />
            <Words m={video} />
          </div>
        ) : (
          <p className="feed-wish-text">{w.body}</p>
        )}
      </div>
    );
  };

  const tabLink = (t: Tab, label: string) => (
    <Link className={tab === t ? "s-tab on" : "s-tab"} href={`/host/${event.slug}?tab=${t}`} aria-current={tab === t ? "page" : undefined} scroll={false}>
      {label}
    </Link>
  );

  return (
    <main className="page" style={themeVars(event.theme)}>
      <Refresher seconds={10} />
      <header className="bar">
        <div className="bar-left">
          <div className="oval">{event.monogram || "ea"}</div>
          <div>
            <div className="label">Host panel · {formatDate(startsAt, event.timezone)} · {event.status}</div>
            <h1 className="caps h1">{event.title}</h1>
          </div>
        </div>
        <div className="row" style={{ gap: 10 }}>
          <Link className="btn" href="/host">All events</Link>
          {live ? <a className="btn" href={`/e/${event.slug}/screen`} target="_blank" rel="noreferrer">Open main screen</a> : null}
          <form action={setStatus}>
            <input type="hidden" name="slug" value={event.slug} />
            <input type="hidden" name="status" value={live ? "draft" : "live"} />
            <button className={live ? "btn" : "btn btn-solid"} type="submit">{live ? "Back to draft" : "Go live"}</button>
          </form>
        </div>
      </header>

      <div className="wrap split" style={{ flexDirection: "row", maxWidth: 1280 }}>
        <div className="side card">
          <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 12 }}>
            <div className="script">Guest QR code</div>
            <div className="qr" role="img" aria-label={`QR code for ${guestUrl}`} dangerouslySetInnerHTML={{ __html: qr }} />
            <a href={guestUrl} style={{ overflowWrap: "anywhere", textAlign: "center" }}>{guestUrl}</a>
          </div>
          <div>
            <div className="script" style={{ marginBottom: 8 }}>Wish slots</div>
            <div className="kv"><span className="muted">Taken</span><span>{shownWishes.length} of {event.wish_limit}</span></div>
            <div className="kv"><span className="muted">Open now</span><span>{openNow}</span></div>
            <table className="table" style={{ marginTop: 10 }}>
              <thead><tr><th className="label">Opens at</th><th className="label" style={{ textAlign: "left" }}>New</th><th className="label">Total</th></tr></thead>
              <tbody>
                {schedule.map((r) => (
                  <tr key={r.at.getTime()}><td>{formatTime(r.at, event.timezone)}</td><td style={{ textAlign: "left" }}>{r.batch}</td><td>{r.total}</td></tr>
                ))}
              </tbody>
            </table>
            {live && nextTotal ? <ReleaseSlots slug={event.slug} next={nextTotal - openNow} /> : null}
            {live && nextTotal ? <p className="hint">Opens the next batch ahead of its hour. Guests see the new slots within a few seconds.</p> : null}
          </div>
          <div>
            <div className="script" style={{ marginBottom: 8 }}>Settings</div>
            <SettingsForm event={event} />
          </div>
        </div>

        <div className="main">
          <div className="guest-row" style={{ flexWrap: "wrap", alignItems: "flex-end" }}>
            <div>
              <h2 className="caps" style={{ fontSize: 30 }}>Live feed</h2>
              <p className="muted" style={{ margin: 0 }}>
                {live ? "Everything appears on the main screen straight away. Hide anything with one tap." : "This event is a draft. Press Go live to open it to guests."}
              </p>
            </div>
            <DownloadZip files={files} wishes={wishLines.join("\n")} filename={`${event.slug}-album.zip`} />
          </div>
          <nav className="s-tabs" aria-label="Feed" style={{ gap: 28 }}>
            {tabLink("gallery", `Gallery ${shownGallery.length}`)}
            {tabLink("wishes", `Wishes ${shownWishes.length}`)}
            {tabLink("hidden", `Hidden ${hiddenGallery.length + hiddenWishes.length}`)}
          </nav>
          <AutoWords slug={event.slug} videos={pending} />

          {tab === "gallery" ? (
            shownGallery.length === 0 ? <p className="hint">No photos or videos yet.</p> : (
              <div className="feed">{shownGallery.map((m) => <MediaCard m={m} key={m.id} />)}</div>
            )
          ) : null}
          {tab === "wishes" ? (
            shownWishes.length === 0 ? <p className="hint">No wishes yet.</p> : (
              <div className="feed-wishes">{shownWishes.map((w) => <WishCard w={w} key={w.id} />)}</div>
            )
          ) : null}
          {tab === "hidden" ? (
            hiddenGallery.length + hiddenWishes.length === 0 ? <p className="hint">Nothing is hidden.</p> : (
              <>
                {hiddenWishes.length > 0 ? <div className="feed-wishes">{hiddenWishes.map((w) => <WishCard w={w} key={w.id} />)}</div> : null}
                {hiddenGallery.length > 0 ? <div className="feed">{hiddenGallery.map((m) => <MediaCard m={m} key={m.id} />)}</div> : null}
              </>
            )
          ) : null}
        </div>
      </div>
    </main>
  );
}
