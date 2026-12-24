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
import { deviceName } from "@/lib/screening";
import { saveWords, setGuest, setHidden, setStatus } from "./actions";
import { Screener } from "./screener";
import { AutoWords, BlockGuest, BotCheckForm, DownloadZip, Refresher, ReleaseSlots, SettingsForm, type ZipFile } from "./widgets";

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
  guest_id: string;
  screen_status?: "pending" | "passed" | "held";
  screen_note?: string | null;
  guests: { display_name: string } | null;
};
type WishRow = {
  id: string;
  body: string;
  hidden: boolean;
  flagged: boolean;
  created_at: string;
  media_id: string | null;
  guest_id: string;
  guests: { display_name: string } | null;
};
type GuestRow = {
  id: string;
  display_name: string;
  status: "waiting" | "approved" | "blocked";
  ip: string | null;
  user_agent: string | null;
  created_at: string;
};

const TABS = ["waiting", "gallery", "wishes", "hidden"] as const;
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

  // Read on their own so the page still loads on a database without the screening update.
  const extra = await supabase.from("events").select("screening, blocked_words, join_code").eq("id", event.id).maybeSingle();
  const ready = !extra.error;
  const rules = (extra.data ?? { screening: false, blocked_words: "", join_code: "" }) as {
    screening: boolean;
    blocked_words: string;
    join_code: string;
  };
  const screening = ready && rules.screening;

  const mediaColumns =
    "id, kind, storage_key, poster_key, width, height, duration_seconds, transcript, is_wish, hidden, flagged, created_at, guest_id, guests(display_name)";
  const [mediaResult, wishResult, guestResult, botResult] = await Promise.all([
    supabase
      .from("media")
      .select(ready ? `${mediaColumns}, screen_status, screen_note` : mediaColumns)
      .eq("event_id", event.id)
      .order("created_at", { ascending: false })
      .limit(1000),
    supabase
      .from("wishes")
      .select("id, body, hidden, flagged, created_at, media_id, guest_id, guests(display_name)")
      .eq("event_id", event.id)
      .order("created_at", { ascending: false })
      .limit(1000),
    ready
      ? supabase.from("guests").select("id, display_name, status, ip, user_agent, created_at").eq("event_id", event.id).limit(2000)
      : null,
    ready ? supabase.rpc("host_bot_check") : null,
  ]);
  const media = (mediaResult.data ?? []) as unknown as MediaRow[];
  const wishes = (wishResult.data ?? []) as unknown as WishRow[];
  const guests = (guestResult?.data ?? []) as GuestRow[];
  const siteKey = (botResult?.data as { site_key?: string } | null)?.site_key ?? "";
  const byId = new Map(media.map((m) => [m.id, m]));
  const guestById = new Map(guests.map((g) => [g.id, g]));

  // The same rules as the main screen, so the panel shows what guests can see.
  const blocked = (row: { guest_id: string }) => guestById.get(row.guest_id)?.status === "blocked";
  const approved = (row: { guest_id: string }) => !screening || guestById.get(row.guest_id)?.status === "approved";
  const checked = (m: MediaRow) => !screening || m.screen_status === "passed";
  const mediaShown = (m: MediaRow) => !m.hidden && !blocked(m) && approved(m) && checked(m);
  const wishShown = (w: WishRow) => {
    if (w.hidden || blocked(w) || !approved(w)) return false;
    if (!w.media_id) return true;
    const video = byId.get(w.media_id);
    return !!video && !video.hidden && checked(video);
  };

  const gallery = media.filter((m) => !m.is_wish);
  const shownGallery = gallery.filter(mediaShown);
  const shownWishes = wishes.filter(wishShown);
  const waitingGallery = gallery.filter((m) => !m.hidden && !blocked(m) && !mediaShown(m));
  const waitingWishes = wishes.filter((w) => !w.hidden && !blocked(w) && !wishShown(w) && !(w.media_id && byId.get(w.media_id)?.hidden));
  const hiddenGallery = gallery.filter((m) => m.hidden || blocked(m));
  const hiddenWishes = wishes.filter((w) => w.hidden || blocked(w) || (w.media_id && byId.get(w.media_id)?.hidden));
  const newGuests = guests
    .filter((g) => g.status === "waiting" && [...waitingGallery, ...waitingWishes].some((x) => x.guest_id === g.id))
    .sort((a, b) => a.created_at.localeCompare(b.created_at));
  const newIds = new Set(newGuests.map((g) => g.id));
  const stillChecking = waitingGallery.filter((m) => !newIds.has(m.guest_id));
  const stillCheckingWishes = waitingWishes.filter((w) => !newIds.has(w.guest_id));
  const blockedGuests = guests.filter((g) => g.status === "blocked");

  const code = rules.join_code ? `?k=${rules.join_code}` : "";
  const guestUrl = `${await siteUrl()}/e/${event.slug}${code}`;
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

  // With screening on, the engine writes the words itself.
  const pending = media
    .filter((m) => !screening && m.kind === "video" && !m.hidden && !m.transcript)
    .map((m) => ({ id: m.id, url: mediaUrl(m.storage_key), name: name(m) }));

  const HideButton = ({ table, id, hidden, guest }: { table: "media" | "wishes"; id: string; hidden: boolean; guest: string }) => (
    <form action={setHidden}>
      <input type="hidden" name="slug" value={event.slug} />
      <input type="hidden" name="table" value={table} />
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="guest" value={hidden && guestById.get(guest)?.status === "waiting" ? guest : ""} />
      <input type="hidden" name="hidden" value={hidden ? "false" : "true"} />
      <button className={hidden ? "btn btn-solid" : "btn"} type="submit">{hidden ? "Show it" : "Hide"}</button>
    </form>
  );

  const GuestButton = ({ guest, status, label, solid }: { guest: string; status: string; label: string; solid?: boolean }) => (
    <form action={setGuest}>
      <input type="hidden" name="slug" value={event.slug} />
      <input type="hidden" name="guest" value={guest} />
      <input type="hidden" name="status" value={status} />
      <button className={solid ? "btn btn-solid" : "btn"} type="submit">{label}</button>
    </form>
  );

  // What the checks and the host have decided about an item.
  const Standing = ({ m }: { m: MediaRow }) => {
    if (m.screen_status === "held") return <div className="hint"><strong>Held: {m.screen_note ?? "failed the checks"}</strong></div>;
    if (m.flagged) return <div className="hint"><strong>Held by the word filter</strong></div>;
    if (screening && !m.hidden && m.screen_status === "pending") return <div className="hint">Waiting to be checked</div>;
    if (screening && !m.hidden && !approved(m)) return <div className="hint">Passed the checks</div>;
    return null;
  };

  const Words = ({ m }: { m: MediaRow }) => (
    <form action={saveWords} className="feed-words">
      <input type="hidden" name="slug" value={event.slug} />
      <input type="hidden" name="id" value={m.id} />
      <label className="label" htmlFor={`words-${m.id}`}>Words on screen{m.transcript ? "" : " · none yet"}</label>
      <textarea className="input" id={`words-${m.id}`} name="words" maxLength={2000} defaultValue={m.transcript ?? ""} />
      <div><button className="btn" type="submit">Save words</button></div>
    </form>
  );

  const MediaCard = ({ m, noBlock }: { m: MediaRow; noBlock?: boolean }) => (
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
          <Standing m={m} />
        </div>
        <HideButton table="media" id={m.id} hidden={m.hidden} guest={m.guest_id} />
      </div>
      {ready && !noBlock && !blocked(m) ? <BlockGuest slug={event.slug} guest={m.guest_id} name={name(m)} /> : null}
      {m.kind === "video" ? <Words m={m} /> : null}
    </div>
  );

  const WishCard = ({ w, noBlock }: { w: WishRow; noBlock?: boolean }) => {
    const video = w.media_id ? byId.get(w.media_id) : undefined;
    return (
      <div className="feed-wish">
        <div className="feed-meta">
          <div>
            <div className="label" style={{ color: "var(--ink)" }}>{name(w)}</div>
            <div className="hint">{video ? "Video wish" : "Written wish"} · {formatTime(new Date(w.created_at), event.timezone)}</div>
            {video ? <Standing m={video} /> : w.flagged ? <div className="hint"><strong>Held by the word filter</strong></div> : null}
          </div>
          <HideButton table="wishes" id={w.id} hidden={w.hidden || !!video?.hidden} guest={w.guest_id} />
        </div>
        {video ? (
          <div className="feed-wish-video">
            <video src={mediaUrl(video.storage_key)} poster={video.poster_key ? mediaUrl(video.poster_key) : undefined} controls preload="none" playsInline />
            <Words m={video} />
          </div>
        ) : (
          <p className="feed-wish-text">{w.body}</p>
        )}
        {ready && !noBlock && !blocked(w) ? <BlockGuest slug={event.slug} guest={w.guest_id} name={name(w)} /> : null}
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
          {live ? <a className="btn" href={`/e/${event.slug}/screen${code}`} target="_blank" rel="noreferrer">Open main screen</a> : null}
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
            {code ? <p className="hint" style={{ textAlign: "center" }}>New guests need this exact link or QR code to join.</p> : null}
          </div>
          <div>
            <div className="script" style={{ marginBottom: 8 }}>Wish slots</div>
            <div className="kv"><span className="muted">Taken</span><span>{wishes.filter((w) => !w.hidden).length} of {event.wish_limit}</span></div>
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
            <SettingsForm event={event} rules={ready ? rules : undefined} />
          </div>
          {ready ? (
            <div>
              <div className="script" style={{ marginBottom: 8 }}>Bot check</div>
              <BotCheckForm slug={event.slug} siteKey={siteKey} />
            </div>
          ) : null}
        </div>

        <div className="main">
          <div className="guest-row" style={{ flexWrap: "wrap", alignItems: "flex-end" }}>
            <div>
              <h2 className="caps" style={{ fontSize: 30 }}>Live feed</h2>
              <p className="muted" style={{ margin: 0 }}>
                {!live
                  ? "This event is a draft. Press Go live to open it to guests."
                  : screening
                    ? "Items show once they pass the checks. A new guest also waits for you, once."
                    : "Everything appears on the main screen straight away. Hide anything with one tap."}
              </p>
            </div>
            <DownloadZip files={files} wishes={wishLines.join("\n")} filename={`${event.slug}-album.zip`} />
          </div>
          {screening ? <Screener slug={event.slug} /> : null}
          {screening && newGuests.length > 0 && tab !== "waiting" ? (
            <p className="notice" role="status">
              <Link href={`/host/${event.slug}?tab=waiting`} scroll={false}>
                {newGuests.length} new {newGuests.length === 1 ? "guest is" : "guests are"} waiting for you
              </Link>
            </p>
          ) : null}
          <nav className="s-tabs" aria-label="Feed" style={{ gap: 28 }}>
            {screening ? tabLink("waiting", `Waiting ${waitingGallery.length + waitingWishes.length}`) : null}
            {tabLink("gallery", `Gallery ${shownGallery.length}`)}
            {tabLink("wishes", `Wishes ${shownWishes.length}`)}
            {tabLink("hidden", `Hidden ${hiddenGallery.length + hiddenWishes.length}`)}
          </nav>
          <AutoWords slug={event.slug} videos={pending} />

          {tab === "waiting" && screening ? (
            waitingGallery.length + waitingWishes.length === 0 ? <p className="hint">Nothing is waiting.</p> : (
              <>
                {newGuests.map((g) => (
                  <section key={g.id} className="waiting-guest" aria-label={`New guest ${g.display_name}`}>
                    <div className="feed-meta">
                      <div>
                        <div className="label" style={{ color: "var(--ink)" }}>New guest: {g.display_name}</div>
                        <div className="hint">
                          Joined {formatTime(new Date(g.created_at), event.timezone)} · {deviceName(g.user_agent)}{g.ip ? ` · ${g.ip}` : ""}
                        </div>
                      </div>
                      <div className="row" style={{ gap: 8 }}>
                        <GuestButton guest={g.id} status="approved" label="Approve guest" solid />
                        <BlockGuest slug={event.slug} guest={g.id} name={g.display_name} />
                      </div>
                    </div>
                    <div className="feed-wishes">{waitingWishes.filter((w) => w.guest_id === g.id).map((w) => <WishCard w={w} key={w.id} noBlock />)}</div>
                    <div className="feed">{waitingGallery.filter((m) => m.guest_id === g.id).map((m) => <MediaCard m={m} key={m.id} noBlock />)}</div>
                  </section>
                ))}
                {stillChecking.length + stillCheckingWishes.length > 0 ? (
                  <>
                    <h3 className="label">Being checked</h3>
                    {stillCheckingWishes.length > 0 ? <div className="feed-wishes">{stillCheckingWishes.map((w) => <WishCard w={w} key={w.id} />)}</div> : null}
                    <div className="feed">{stillChecking.map((m) => <MediaCard m={m} key={m.id} />)}</div>
                  </>
                ) : null}
              </>
            )
          ) : null}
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
            hiddenGallery.length + hiddenWishes.length + blockedGuests.length === 0 ? <p className="hint">Nothing is hidden.</p> : (
              <>
                {blockedGuests.map((g) => (
                  <div className="feed-meta" key={g.id}>
                    <div className="hint"><strong>Blocked: {g.display_name}</strong> · {deviceName(g.user_agent)}{g.ip ? ` · ${g.ip}` : ""}</div>
                    <GuestButton guest={g.id} status="waiting" label="Unblock" />
                  </div>
                ))}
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
