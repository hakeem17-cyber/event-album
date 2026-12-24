"use client";

import { useEffect, useMemo, useState } from "react";
import { guestClient, mediaUrl } from "@/lib/supabase/browser";
import { buildPages, tileRatio } from "@/lib/layout";
import { formatDuration } from "@/lib/media";
import { nextReleaseFrom } from "@/lib/slots";

export type ScreenEvent = {
  slug: string;
  title: string;
  monogram: string;
  starts_at: string;
  duration_hours: number;
  timezone: string;
  wish_limit: number;
  gallery_seconds: number;
  wishes_seconds: number;
};

type Media = {
  id: string;
  kind: "photo" | "video";
  storage_key: string;
  poster_key: string | null;
  width: number;
  height: number;
  duration_seconds: number | null;
  transcript: string | null;
  transcript_cues: Cue[] | null;
  created_at: string;
  display_name: string;
};
type Cue = { start: number; end: number; text: string };
type Wish = {
  id: string;
  body: string;
  created_at: string;
  display_name: string;
  storage_key: string | null;
  poster_key: string | null;
  width: number | null;
  height: number | null;
  duration_seconds: number | null;
  transcript: string | null;
  transcript_cues: Cue[] | null;
};
type WishState = { taken: number; released: number; wish_limit: number; now: string };
type Playing = { src: string; name: string; transcript: string | null; cues: Cue[] | null; portrait: boolean; label: string };

const W = 1280;
const H = 720;
const POLL_MS = 5000;
const PAGE_SECONDS = 12;

function PlayIcon({ size }: { size: number }) {
  return (
    <svg aria-hidden="true" width={size} height={size} viewBox="0 0 16 16">
      <path d="M4 2l10 6-10 6z" fill="currentColor" />
    </svg>
  );
}

function VideoTile({ src, poster, preview, duration, words, name, onPlay, big }: {
  src: string; poster: string | null; preview: boolean; duration: number | null; words: string | null;
  name: string; onPlay: () => void; big?: boolean;
}) {
  return (
    <div className="s-media">
      {preview ? (
        <video src={src} poster={poster ?? undefined} autoPlay muted loop playsInline />
      ) : poster ? (
        // eslint-disable-next-line @next/next/no-img-element -- guest uploads live in storage
        <img src={poster} alt="" />
      ) : (
        <video src={src} preload="metadata" muted playsInline />
      )}
      {duration ? <span className="s-badge">{formatDuration(duration)}</span> : null}
      <button type="button" className={big ? "s-play s-play-big" : "s-play"} aria-label={`Play the full video from ${name}`} onClick={onPlay}>
        <PlayIcon size={big ? 20 : 16} />
      </button>
      {words ? <div className={big ? "s-words s-words-big" : "s-words"}>“{words}”</div> : null}
    </div>
  );
}

export function Screen({ event, qr }: { event: ScreenEvent; qr: string }) {
  const supabase = guestClient();
  const [media, setMedia] = useState<Media[]>([]);
  const [wishes, setWishes] = useState<Wish[]>([]);
  const [wishState, setWishState] = useState<WishState | null>(null);
  const [online, setOnline] = useState(true);
  const [turnState, setTurnState] = useState<{ tab: "gallery" | "wishes"; elapsed: number }>({ tab: "gallery", elapsed: 0 });
  const { tab, elapsed } = turnState;
  const [scale, setScale] = useState(1);
  const [playing, setPlaying] = useState<Playing | null>(null);
  const [playTime, setPlayTime] = useState(0);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const fit = () => setScale(Math.min(window.innerWidth / W, window.innerHeight / H));
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, []);

  useEffect(() => {
    let stopped = false;
    const load = async () => {
      const [m, w, s] = await Promise.all([
        supabase.from("media_public").select("*").eq("slug", event.slug).order("created_at", { ascending: false }).limit(300),
        supabase.from("wishes_public").select("*").eq("slug", event.slug).order("created_at", { ascending: false }).limit(300),
        supabase.rpc("event_wish_state", { p_slug: event.slug }),
      ]);
      if (stopped) return;
      // On a dropped connection the screen keeps showing what it has.
      setOnline(!m.error && !w.error);
      if (!m.error) setMedia(m.data as Media[]);
      if (!w.error) setWishes(w.data as Wish[]);
      if (!s.error) setWishState(s.data as WishState);
    };
    void load();
    const timer = window.setInterval(() => void load(), POLL_MS);
    return () => {
      stopped = true;
      window.clearInterval(timer);
    };
  }, [supabase, event.slug]);

  // One clock drives the tab countdown and page turns; it pauses while a video is open.
  useEffect(() => {
    if (playing) return;
    const timer = window.setInterval(() => {
      setNow(Date.now());
      setTurnState((s) => {
        const limit = s.tab === "gallery" ? event.gallery_seconds : event.wishes_seconds;
        if (s.elapsed + 1 >= limit) return { tab: s.tab === "gallery" ? "wishes" : "gallery", elapsed: 0 };
        return { tab: s.tab, elapsed: s.elapsed + 1 };
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [playing, event.gallery_seconds, event.wishes_seconds]);

  const tabSeconds = tab === "gallery" ? event.gallery_seconds : event.wishes_seconds;
  const choose = (next: "gallery" | "wishes") => setTurnState({ tab: next, elapsed: 0 });

  const galleryPages = useMemo(
    () => buildPages(media.map((m) => ({ ...m, ratio: tileRatio(m.width / m.height) })), 2, 3.4),
    [media],
  );
  const wishPages = useMemo(() => {
    // A portrait video wish fills a column; everything else takes half of one.
    const columns: Wish[][] = [];
    let current: Wish[] = [];
    let used = 0;
    for (const w of wishes) {
      const size = w.storage_key && (w.height ?? 0) > (w.width ?? 0) ? 2 : 1;
      if (used + size > 2) {
        columns.push(current);
        current = [];
        used = 0;
      }
      current.push(w);
      used += size;
    }
    if (current.length > 0) columns.push(current);
    const pages: Wish[][][] = [];
    for (let i = 0; i < columns.length; i += 3) pages.push(columns.slice(i, i + 3));
    return pages;
  }, [wishes]);

  const turn = Math.floor(elapsed / PAGE_SECONDS);
  const galleryPage = galleryPages.length > 0 ? galleryPages[turn % galleryPages.length] : [];
  const wishPage = wishPages.length > 0 ? wishPages[turn % wishPages.length] : [];
  const newestId = media.length > 0 && now - new Date(media[0].created_at).getTime() < 90000 ? media[0].id : null;
  const newestWish = wishes.length > 0 && now - new Date(wishes[0].created_at).getTime() < 90000 ? wishes[0].id : null;

  const startsAt = new Date(event.starts_at);
  const clock = new Intl.DateTimeFormat("en-SG", { hour: "numeric", minute: "2-digit", hour12: true, timeZone: event.timezone });
  const dateText = new Intl.DateTimeFormat("en-SG", { day: "numeric", month: "long", year: "numeric", timeZone: event.timezone }).format(startsAt);
  const upcoming = wishState ? nextReleaseFrom({ wishLimit: event.wish_limit, durationHours: event.duration_hours, startsAt }, new Date(now), wishState.released) : null;
  const videos = media.filter((m) => m.kind === "video").length;
  const guests = new Set(media.map((m) => m.display_name)).size;
  const [first, ...rest] = event.title.split(/\s*&\s*/);
  const currentCue = playing?.cues?.find((c) => playTime >= c.start && playTime < c.end) ?? null;
  // Only the first two videos on a page play their muted preview.
  const previewIds = new Set(galleryPage.flatMap((r) => r.items).filter((m) => m.kind === "video").slice(0, 2).map((m) => m.id));

  return (
    <div className="s-stage">
      <div className="s-frame" style={{ transform: `translate(-50%, -50%) scale(${scale})` }}>
        <header className="s-top">
          <div className="s-side"><div className="oval s-oval">{event.monogram}</div></div>
          <nav className="s-tabs" aria-label="Main screen tabs">
            <button type="button" className={tab === "gallery" ? "s-tab on" : "s-tab"} aria-pressed={tab === "gallery"} onClick={() => choose("gallery")}>Gallery</button>
            <button type="button" className={tab === "wishes" ? "s-tab on" : "s-tab"} aria-pressed={tab === "wishes"} onClick={() => choose("wishes")}>Wishes</button>
          </nav>
          <div className="s-side s-scan">
            {qr ? (
              <>
                <div>
                  <div className="script s-scan-line">Scan to add yours</div>
                  <div className="label">Photos · videos · 1 wish</div>
                </div>
                <div className="s-qr" role="img" aria-label="QR code for the guest page" dangerouslySetInnerHTML={{ __html: qr }} />
              </>
            ) : null}
          </div>
        </header>

        <div className="s-body">
          <aside className="s-left">
            <div className="rule" />
            {tab === "gallery" ? (
              <>
                <h1 className="caps s-names">{first}{rest.length > 0 ? <><br />&amp;<br />{rest.join(" & ")}</> : null}</h1>
                <div className="script s-date">{dateText}</div>
              </>
            ) : (
              <>
                <h1 className="caps s-names">Well<br />wishes</h1>
                <div className="script s-date">for {event.title}</div>
              </>
            )}
            <div className="rule" />
            <div className="label">
              {tab === "gallery"
                ? `${media.length - videos} ${media.length - videos === 1 ? "photo" : "photos"} · ${videos} ${videos === 1 ? "video" : "videos"} · ${guests} ${guests === 1 ? "guest" : "guests"}`
                : wishState
                  ? `${wishState.taken} of ${wishState.wish_limit} wishes${upcoming ? ` · next ${upcoming.slots} at ${clock.format(upcoming.at)}` : ""}`
                  : `${wishes.length} wishes`}
            </div>
            <div className="s-count label">
              <div className="s-bar"><div style={{ width: `${Math.min(100, (elapsed / tabSeconds) * 100)}%` }} /></div>
              <span>{tab === "gallery" ? "Wishes" : "Gallery"} in {formatDuration(Math.max(0, tabSeconds - elapsed))}</span>
            </div>
          </aside>

          {tab === "gallery" ? (
            <section className="s-gallery" aria-label="Gallery">
              {galleryPage.length === 0 ? <p className="s-empty script">{qr ? "No photos yet. Scan the code to add the first." : "No photos yet."}</p> : null}
              {galleryPage.map((row, r) => (
                <div className="s-row" key={r}>
                  {row.items.map((m) => {
                    const src = mediaUrl(m.storage_key);
                    const poster = m.poster_key ? mediaUrl(m.poster_key) : null;
                    const preview = previewIds.has(m.id);
                    return (
                      <figure className="s-tile" key={m.id} style={{ flex: `${m.ratio} 1 0` }}>
                        {m.kind === "photo" ? (
                          // eslint-disable-next-line @next/next/no-img-element -- guest uploads live in storage
                          <div className="s-media">
                            <img src={src} alt={`Photo from ${m.display_name}`} />
                            {m.id === newestId ? <span className="s-new">Just in</span> : null}
                          </div>
                        ) : (
                          <VideoTile src={src} poster={poster} preview={preview} duration={m.duration_seconds} words={m.transcript} name={m.display_name}
                            onPlay={() => setPlaying({ src, name: m.display_name, transcript: m.transcript, cues: m.transcript_cues, portrait: m.height > m.width, label: "Video" })} />
                        )}
                        <figcaption className="s-cap label">
                          {m.display_name}{m.kind === "video" ? " · video" : ""}{m.kind === "video" && m.id === newestId ? " · just in" : ""}
                        </figcaption>
                      </figure>
                    );
                  })}
                  {row.filler > 0.05 ? <div style={{ flex: `${row.filler} 1 0` }} /> : null}
                </div>
              ))}
            </section>
          ) : (
            <section className="s-wishes" aria-label="Wishes">
              {wishPage.length === 0 ? <p className="s-empty script">{qr ? "No wishes yet. Scan the code to leave the first." : "No wishes yet."}</p> : null}
              {wishPage.map((column, c) => (
                <div className="s-col" key={c}>
                  {column.map((w) => {
                    const src = w.storage_key ? mediaUrl(w.storage_key) : null;
                    const portrait = (w.height ?? 0) > (w.width ?? 0);
                    const words = w.transcript || w.body || null;
                    return (
                      <article className={w.id === newestWish ? "s-wish fresh" : "s-wish"} key={w.id} style={{ flex: src && portrait ? "1 1 100%" : "0 0 50%" }}>
                        {w.id === newestWish ? <div className="label">Just in</div> : null}
                        {src ? (
                          <div className={portrait ? "s-wish-video tall" : "s-wish-video"}>
                            <VideoTile src={src} poster={w.poster_key ? mediaUrl(w.poster_key) : null} preview={false} duration={w.duration_seconds}
                              words={words} name={w.display_name} big={portrait}
                              onPlay={() => setPlaying({ src, name: w.display_name, transcript: words, cues: w.transcript_cues, portrait, label: "Video wish" })} />
                          </div>
                        ) : (
                          <p className={w.body.length > 150 ? "s-wish-text small" : "s-wish-text"}>{w.body}</p>
                        )}
                        <div className="script s-sign">{w.display_name}</div>
                      </article>
                    );
                  })}
                </div>
              ))}
            </section>
          )}
        </div>

        <footer className="s-foot label">
          <span>{online ? "Live" : "Reconnecting"} · videos preview muted · click one to watch in full</span>
          <span>Event album by Studiohakim</span>
        </footer>

        {playing ? (
          <div className="s-modal" role="dialog" aria-modal="true" aria-label={`${playing.label} from ${playing.name}`}>
            <div className="s-modal-video">
              <div className="s-modal-wrap">
                <video src={playing.src} controls autoPlay playsInline className={playing.portrait ? "tall" : ""}
                  onTimeUpdate={(e) => setPlayTime(e.currentTarget.currentTime)} />
                {currentCue ? <div className="s-modal-cue">{currentCue.text}</div> : null}
              </div>
            </div>
            <div className="s-modal-side">
              <div className="s-modal-top">
                <span className="label">{playing.label}</span>
                <button type="button" className="btn" onClick={() => setPlaying(null)}>Close</button>
              </div>
              <h2 className="caps s-modal-name">From {playing.name}</h2>
              {playing.cues && playing.cues.length > 0 ? (
                <div className="s-modal-words">
                  {playing.cues.map((c, i) => <p key={i} className={c === currentCue ? "now" : ""}>{c.text}</p>)}
                </div>
              ) : playing.transcript ? <p className="s-modal-words">{playing.transcript}</p> : <p className="label">No words added for this video yet.</p>}
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}
