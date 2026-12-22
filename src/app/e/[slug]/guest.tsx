"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { guestClient, mediaUrl } from "@/lib/supabase/browser";
import { MAX_FILE_BYTES, preparePhoto, readVideo, videoExtension } from "@/lib/media";
import { nextReleaseFrom } from "@/lib/slots";

export type GuestEvent = {
  id: string;
  slug: string;
  title: string;
  monogram: string;
  starts_at: string;
  duration_hours: number;
  timezone: string;
  media_limit: number;
  video_max_seconds: number;
  wish_video_max_seconds: number;
  wish_limit: number;
};

type Saved = { id: string; kind: "photo" | "video"; storage_key: string; poster_key: string | null };
type GuestState = {
  guest_id: string | null;
  name: string | null;
  media: Saved[];
  has_wish: boolean;
  taken: number;
  released: number;
  wish_limit: number;
  now: string;
};
type Tray = { key: string; label: string; status: "working" | "error"; message?: string };

const MESSAGES: Record<string, string> = {
  EA_NOT_LIVE: "This album is not open right now.",
  EA_NO_GUEST: "Please enter your name again.",
  EA_BAD_NAME: "Enter a name of up to 40 characters.",
  EA_LIMIT: "You have reached the limit for photos and videos.",
  EA_TOO_LONG: "That is too long.",
  EA_WISH_EXISTS: "You have already sent your wish.",
  EA_WISH_WAIT: "The wishes for this hour are taken.",
  EA_WISH_FULL: "Wishes are full.",
};

function explain(error: unknown, fallback: string): string {
  const text = error && typeof error === "object" && "message" in error ? String((error as { message: unknown }).message) : "";
  const code = Object.keys(MESSAGES).find((c) => text.includes(c));
  return code ? MESSAGES[code] : fallback;
}

function deviceToken(slug: string): string {
  const key = `ea:${slug}:device`;
  try {
    const existing = window.localStorage.getItem(key);
    if (existing) return existing;
    const fresh = `${crypto.randomUUID()}-${crypto.randomUUID()}`;
    window.localStorage.setItem(key, fresh);
    return fresh;
  } catch {
    // Private browsing: the guest is remembered for this visit only.
    return `${crypto.randomUUID()}-${crypto.randomUUID()}`;
  }
}

export function GuestApp({ event }: { event: GuestEvent }) {
  const supabase = guestClient();
  const device = useRef("");
  const [state, setState] = useState<GuestState | null>(null);
  const [name, setName] = useState("");
  const [joining, setJoining] = useState(false);
  const [notice, setNotice] = useState("");
  const [tray, setTray] = useState<Tray[]>([]);
  const [wishMode, setWishMode] = useState<"text" | "video">("text");
  const [wishBody, setWishBody] = useState("");
  const [wishBusy, setWishBusy] = useState("");
  const [wishNotice, setWishNotice] = useState("");
  // Server time, kept current by the refresh timer; the server's clock decides the slots.
  const [serverNow, setServerNow] = useState<Date | null>(null);

  const refresh = useCallback(async () => {
    const { data, error } = await supabase.rpc("guest_state", { p_slug: event.slug, p_device: device.current });
    if (error) {
      setNotice(explain(error, "The album could not be reached. Check your signal and reload."));
      return null;
    }
    const next = data as GuestState;
    setState(next);
    setServerNow(new Date(next.now));
    return next;
  }, [supabase, event.slug]);

  useEffect(() => {
    device.current = deviceToken(event.slug);
    void refresh().then(() => {
      // Offer the name this phone used last time.
      try {
        const remembered = window.localStorage.getItem("ea:name");
        if (remembered) setName((current) => current || remembered);
      } catch {}
    });
    const timer = window.setInterval(() => void refresh(), 30000);
    return () => window.clearInterval(timer);
  }, [event.slug, refresh]);

  async function join(e: React.FormEvent) {
    e.preventDefault();
    setJoining(true);
    setNotice("");
    const { error } = await supabase.rpc("guest_join", { p_slug: event.slug, p_device: device.current, p_name: name });
    if (error) setNotice(explain(error, "That did not work. Please try again."));
    else {
      try {
        window.localStorage.setItem("ea:name", name.trim());
      } catch {}
      await refresh();
    }
    setJoining(false);
  }

  const guestId = state?.guest_id ?? null;
  const saved = state?.media ?? [];
  const working = tray.filter((t) => t.status === "working").length;
  const room = event.media_limit - saved.length - working;

  async function upload(key: string, body: Blob, contentType: string) {
    const { error } = await supabase.storage.from("media").upload(key, body, { contentType, cacheControl: "31536000", upsert: false });
    if (error) throw error;
  }

  async function addFiles(files: FileList | null) {
    if (!files || !guestId) return;
    setNotice("");
    let left = room;
    for (const file of Array.from(files)) {
      const id = crypto.randomUUID();
      const isVideo = file.type.startsWith("video/");
      if (left <= 0) {
        setNotice(`You can add up to ${event.media_limit} photos and videos.`);
        break;
      }
      left -= 1;
      setTray((t) => [...t, { key: id, label: isVideo ? "Video" : "Photo", status: "working" }]);
      const fail = (message: string) => setTray((t) => t.map((x) => (x.key === id ? { ...x, status: "error", message } : x)));
      const base = `${event.id}/${guestId}/${id}`;
      try {
        if (isVideo) {
          if (file.size > MAX_FILE_BYTES) {
            fail("Over 50 MB. Try a shorter clip.");
            continue;
          }
          const info = await readVideo(file);
          if (info.duration > event.video_max_seconds + 1) {
            fail(`Longer than ${event.video_max_seconds} seconds.`);
            continue;
          }
          const key = `${base}.${videoExtension(file)}`;
          await upload(key, file, file.type || "video/mp4");
          let poster: string | null = null;
          if (info.poster) {
            poster = `${base}-poster.jpg`;
            await upload(poster, info.poster, "image/jpeg").catch(() => (poster = null));
          }
          const { error } = await supabase.rpc("guest_add_media", {
            p_slug: event.slug, p_device: device.current, p_kind: "video", p_key: key, p_poster: poster,
            p_width: info.width, p_height: info.height, p_duration: Math.round(info.duration * 10) / 10,
          });
          if (error) throw error;
        } else {
          const photo = await preparePhoto(file);
          const key = `${base}.jpg`;
          await upload(key, photo.blob, "image/jpeg");
          const { error } = await supabase.rpc("guest_add_media", {
            p_slug: event.slug, p_device: device.current, p_kind: "photo", p_key: key, p_poster: null,
            p_width: photo.width, p_height: photo.height, p_duration: null,
          });
          if (error) throw error;
        }
        setTray((t) => t.filter((x) => x.key !== id));
        await refresh();
      } catch (err) {
        fail(explain(err, "Did not upload. Tap + to try again."));
      }
    }
  }

  async function sendWish(video?: File) {
    if (!guestId) return;
    setWishNotice("");
    try {
      let args = { p_key: null as string | null, p_poster: null as string | null, p_width: null as number | null, p_height: null as number | null, p_duration: null as number | null };
      if (video) {
        if (video.size > MAX_FILE_BYTES) throw new Error("Over 50 MB. Try a shorter clip.");
        setWishBusy("Preparing your video");
        const info = await readVideo(video);
        if (info.duration > event.wish_video_max_seconds + 1) throw new Error(`Keep your video wish to ${event.wish_video_max_seconds} seconds.`);
        setWishBusy("Uploading your video");
        const base = `${event.id}/${guestId}/wish-${crypto.randomUUID()}`;
        const key = `${base}.${videoExtension(video)}`;
        await upload(key, video, video.type || "video/mp4");
        let poster: string | null = null;
        if (info.poster) {
          poster = `${base}-poster.jpg`;
          await upload(poster, info.poster, "image/jpeg").catch(() => (poster = null));
        }
        args = { p_key: key, p_poster: poster, p_width: info.width, p_height: info.height, p_duration: Math.round(info.duration * 10) / 10 };
      } else {
        setWishBusy("Sending your wish");
      }
      const { error } = await supabase.rpc("guest_add_wish", { p_slug: event.slug, p_device: device.current, p_body: video ? "" : wishBody, ...args });
      if (error) throw error;
      setWishBody("");
    } catch (err) {
      const own = err instanceof Error && !("code" in err) ? err.message : "";
      setWishNotice(own && !own.startsWith("EA_") ? own : explain(err, "Your wish was not sent. Please try again."));
    }
    setWishBusy("");
    await refresh();
  }

  const startsAt = new Date(event.starts_at);
  const fmt = new Intl.DateTimeFormat("en-SG", { hour: "numeric", minute: "2-digit", hour12: true, timeZone: event.timezone });
  const upcoming = serverNow && state ? nextReleaseFrom({ wishLimit: event.wish_limit, durationHours: event.duration_hours, startsAt }, serverNow, state.released) : null;
  const slotsLeft = state ? Math.max(0, state.released - state.taken) : 0;
  const full = state ? state.taken >= state.wish_limit : false;
  const [first, ...rest] = event.title.split(/\s*&\s*/);

  return (
    <main className="page guest">
      <header className="guest-head">
        {event.monogram ? <div className="oval">{event.monogram}</div> : null}
        <h1 className="caps guest-title">
          {first}
          {rest.length > 0 ? <> &amp;<br />{rest.join(" & ")}</> : null}
        </h1>
        <p className="script">Share your photos and a wish</p>
      </header>

      {notice ? <p className="notice" role="status">{notice}</p> : null}

      {!guestId ? (
        <form className="form" onSubmit={join}>
          <div className="field">
            <label className="label" htmlFor="g-name">Your name</label>
            <input className="input" id="g-name" required maxLength={40} autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <button className="btn btn-solid" type="submit" disabled={joining || !state}>
            {joining ? "One moment" : "Continue"}
          </button>
        </form>
      ) : (
        <>
          <p className="label" style={{ textAlign: "center" }}>Adding as {state?.name}</p>

          <section className="form" aria-label="Photos and videos">
            <div className="guest-row label">
              <span>Photos and videos</span>
              <span>{saved.length} of {event.media_limit}</span>
            </div>
            <div className="meter"><div style={{ width: `${Math.min(100, (saved.length / event.media_limit) * 100)}%` }} /></div>
            {saved.length + tray.length > 0 ? (
              <div className="thumbs">
                {saved.map((m) => (
                  <div className="thumb" key={m.id}>
                    {m.kind === "photo" || m.poster_key ? (
                      // eslint-disable-next-line @next/next/no-img-element -- guest uploads live in storage, not in the app
                      <img src={mediaUrl(m.kind === "photo" ? m.storage_key : (m.poster_key as string))} alt={m.kind === "photo" ? "Your photo" : "Your video"} />
                    ) : null}
                    {m.kind === "video" ? <span className="thumb-tag">Video</span> : null}
                  </div>
                ))}
                {tray.map((t) => (
                  <div className={`thumb thumb-${t.status}`} key={t.key} role="status">
                    <span>{t.status === "working" ? `${t.label} uploading` : t.message}</span>
                    {t.status === "error" ? (
                      <button type="button" className="thumb-x" aria-label="Dismiss" onClick={() => setTray((x) => x.filter((y) => y.key !== t.key))}>×</button>
                    ) : null}
                  </div>
                ))}
              </div>
            ) : null}
            {room > 0 ? (
              <div className="pick">
                <label className="btn">Take photo<input type="file" accept="image/*" capture="environment" onChange={(e) => { void addFiles(e.target.files); e.target.value = ""; }} /></label>
                <label className="btn">Take video<input type="file" accept="video/*" capture="environment" onChange={(e) => { void addFiles(e.target.files); e.target.value = ""; }} /></label>
                <label className="btn">Library<input type="file" accept="image/*,video/*" multiple onChange={(e) => { void addFiles(e.target.files); e.target.value = ""; }} /></label>
              </div>
            ) : (
              <p className="notice">You have added all {event.media_limit}. Thank you!</p>
            )}
            <p className="hint">Videos up to {event.video_max_seconds} seconds and 50 MB.</p>
          </section>

          <section className="form" aria-label="Your wish">
            <div className="guest-row label">
              <span>Your wish</span>
              {state && !state.has_wish && !full ? (
                <span>{slotsLeft > 0 ? `${slotsLeft} left` : "None left"}{upcoming ? ` · more at ${fmt.format(upcoming.at)}` : ""}</span>
              ) : null}
            </div>
            {state?.has_wish ? (
              <p className="notice">Your wish is in. Thank you!</p>
            ) : full ? (
              <p className="notice">Wishes are full. You can still add photos and videos.</p>
            ) : slotsLeft <= 0 ? (
              <p className="notice" role="status">
                {upcoming
                  ? `The wishes for this hour are taken. The next ${upcoming.slots} open at ${fmt.format(upcoming.at)}.`
                  : "Wishes are closed for this event."}
              </p>
            ) : wishBusy ? (
              <p className="notice" role="status">{wishBusy}…</p>
            ) : (
              <>
                <div className="toggle">
                  <button type="button" className={wishMode === "text" ? "btn btn-solid" : "btn"} aria-pressed={wishMode === "text"} onClick={() => setWishMode("text")}>Write it</button>
                  <button type="button" className={wishMode === "video" ? "btn btn-solid" : "btn"} aria-pressed={wishMode === "video"} onClick={() => setWishMode("video")}>Record video · {event.wish_video_max_seconds}s</button>
                </div>
                {wishMode === "text" ? (
                  <>
                    <label className="sr-only" htmlFor="g-wish">Your wish</label>
                    <textarea className="input wish-box" id="g-wish" maxLength={280} value={wishBody} onChange={(e) => setWishBody(e.target.value)} />
                    <div className="guest-row hint"><span>{wishBody.length} / 280</span></div>
                    <button type="button" className="btn btn-solid" disabled={wishBody.trim().length === 0} onClick={() => void sendWish()}>Send to the big screen</button>
                  </>
                ) : (
                  <label className="btn btn-solid">
                    Record your wish
                    <input type="file" accept="video/*" capture="user" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void sendWish(f); }} />
                  </label>
                )}
              </>
            )}
            {wishNotice ? <p className="notice" role="alert">{wishNotice}</p> : null}
          </section>
          <p className="hint" style={{ textAlign: "center" }}>
            Everything you add is shown on screen at the event and shared with the hosts.
          </p>
        </>
      )}
    </main>
  );
}
