"use client";

import { useActionState, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { THEME_NAMES } from "@/lib/themes";
import { isSilent, loadRecogniser, readSound, writeWords, SPEECH_MODELS } from "@/lib/speech";
import { releaseSlots, saveBotCheck, saveSettings, saveWords, setGuest, type BotState, type ReleaseState, type SettingsState } from "./actions";

/** Keeps the live feed current without a manual reload. */
export function Refresher({ seconds }: { seconds: number }) {
  const router = useRouter();
  useEffect(() => {
    const timer = window.setInterval(() => {
      // Don't refresh under someone typing words or settings.
      const active = document.activeElement;
      if (active instanceof HTMLTextAreaElement || active instanceof HTMLInputElement || active instanceof HTMLSelectElement) return;
      router.refresh();
    }, seconds * 1000);
    return () => window.clearInterval(timer);
  }, [router, seconds]);
  return null;
}

/** Opens the next batch of wish slots ahead of its hour. */
export function ReleaseSlots({ slug, next }: { slug: string; next: number }) {
  const [state, action, pending] = useActionState<ReleaseState, FormData>(releaseSlots, {});
  return (
    <form action={action} style={{ marginTop: 12 }}>
      <input type="hidden" name="slug" value={slug} />
      <button className="btn" type="submit" disabled={pending}>{pending ? "Opening" : `Open next ${next} now`}</button>
      {state.error ? <p className="notice" role="alert" style={{ marginTop: 8 }}>{state.error}</p> : null}
      {state.open ? <p className="hint" role="status">{state.open} slots are open.</p> : null}
    </form>
  );
}

/** Blocking takes two taps, so it is not done by accident. */
export function BlockGuest({ slug, guest, name }: { slug: string; guest: string; name: string }) {
  const [asking, setAsking] = useState(false);
  if (!asking) {
    return <button type="button" className="btn-link" onClick={() => setAsking(true)}>Block guest</button>;
  }
  return (
    <form action={setGuest} className="row" style={{ gap: 8, alignItems: "center" }}>
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="guest" value={guest} />
      <input type="hidden" name="status" value="blocked" />
      <span className="hint">Hide everything from {name} and stop their uploads?</span>
      <button className="btn btn-solid" type="submit">Block</button>
      <button className="btn" type="button" onClick={() => setAsking(false)}>Keep</button>
    </form>
  );
}

/** The two Cloudflare Turnstile keys. The secret is stored in the database and never shown again. */
export function BotCheckForm({ slug, siteKey }: { slug: string; siteKey: string }) {
  const [state, action, pending] = useActionState<BotState, FormData>(saveBotCheck, {});
  return (
    <form className="form" action={action} style={{ gap: 12 }}>
      <input type="hidden" name="slug" value={slug} />
      {siteKey ? (
        <>
          <p className="hint" style={{ margin: 0 }}>On. New guests must pass Cloudflare&apos;s check before they join any of your events.</p>
          <input type="hidden" name="off" value="true" />
          <div><button className="btn" type="submit" disabled={pending}>{pending ? "Saving" : "Turn off"}</button></div>
        </>
      ) : (
        <>
          <p className="hint" style={{ margin: 0 }}>Off. Paste the two keys from your free Cloudflare Turnstile widget to turn it on for all your events.</p>
          <div className="field">
            <label className="label" htmlFor="bot-site">Site key</label>
            <input className="input" id="bot-site" name="site_key" autoComplete="off" spellCheck={false} required />
          </div>
          <div className="field">
            <label className="label" htmlFor="bot-secret">Secret key</label>
            <input className="input" id="bot-secret" name="secret_key" type="password" autoComplete="off" required />
          </div>
          <div><button className="btn" type="submit" disabled={pending}>{pending ? "Testing the keys" : "Turn on"}</button></div>
        </>
      )}
      {state.error ? <p className="notice" role="alert">{state.error}</p> : null}
      {state.message ? <p className="hint" role="status">{state.message}</p> : null}
    </form>
  );
}

export type SettingsValues = {
  slug: string;
  theme: string;
  gallery_seconds: number;
  wishes_seconds: number;
  media_limit: number;
  video_max_seconds: number;
  wish_video_max_seconds: number;
  wish_limit: number;
};

export function SettingsForm({ event, rules }: { event: SettingsValues; rules?: { screening: boolean; blocked_words: string } }) {
  const [state, action, pending] = useActionState<SettingsState, FormData>(saveSettings, {});
  const numbers: [keyof SettingsValues, string, number, number][] = [
    ["gallery_seconds", "Gallery shows for (seconds)", 5, 600],
    ["wishes_seconds", "Wishes show for (seconds)", 5, 600],
    ["media_limit", "Photos and videos per guest", 1, 50],
    ["video_max_seconds", "Longest gallery video (seconds)", 5, 120],
    ["wish_video_max_seconds", "Longest video wish (seconds)", 5, 120],
    ["wish_limit", "Wishes for the event", 1, 500],
  ];
  return (
    <form className="form" action={action} style={{ gap: 12 }}>
      <input type="hidden" name="slug" value={event.slug} />
      <div className="field">
        <label className="label" htmlFor="set-theme">Colour theme</label>
        <select className="input" id="set-theme" name="theme" defaultValue={event.theme}>
          {THEME_NAMES.map((t) => <option key={t} value={t}>{t}</option>)}
        </select>
      </div>
      {numbers.map(([name, label, min, max]) => (
        <div className="field" key={name}>
          <label className="label" htmlFor={`set-${name}`}>{label}</label>
          <input className="input" id={`set-${name}`} name={name} type="number" min={min} max={max} required defaultValue={event[name]} />
        </div>
      ))}
      {rules ? (
        <>
          <label className="row" style={{ gap: 10, alignItems: "center" }}>
            <input type="checkbox" name="screening" defaultChecked={rules.screening} />
            <span>Check items before they show</span>
          </label>
          <div className="field">
            <label className="label" htmlFor="set-words">Your own blocked words</label>
            <textarea className="input" id="set-words" name="blocked_words" maxLength={2000} defaultValue={rules.blocked_words} placeholder="Separate with commas" />
          </div>
        </>
      ) : null}
      {state.error ? <p className="notice" role="alert">{state.error}</p> : null}
      {state.saved ? <p className="hint" role="status">Saved.</p> : null}
      <div>
        <button className="btn" type="submit" disabled={pending}>{pending ? "Saving" : "Save settings"}</button>
      </div>
    </form>
  );
}

export type ZipFile = { name: string; url: string };

/** Builds the album ZIP in this browser from the visible photos and videos, plus the wishes as text. */
export function DownloadZip({ files, wishes, filename }: { files: ZipFile[]; wishes: string; filename: string }) {
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);

  async function run() {
    setBusy(true);
    let missed = 0;
    try {
      const { downloadZip } = await import("client-zip");
      const entries: { name: string; input: Blob | string }[] = [{ name: "wishes.txt", input: wishes }];
      for (let i = 0; i < files.length; i++) {
        setStatus(`Collecting ${i + 1} of ${files.length}`);
        try {
          const res = await fetch(files[i].url);
          if (!res.ok) throw new Error(String(res.status));
          entries.push({ name: files[i].name, input: await res.blob() });
        } catch {
          missed += 1;
        }
      }
      setStatus("Packing");
      const blob = await downloadZip(entries).blob();
      const link = document.createElement("a");
      link.href = URL.createObjectURL(blob);
      link.download = filename;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(link.href), 60000);
      setStatus(missed ? `Downloaded, but ${missed} ${missed === 1 ? "file" : "files"} could not be fetched.` : "Downloaded.");
    } catch {
      setStatus("The download could not be prepared. Try again.");
    }
    setBusy(false);
  }

  return (
    <div className="row" style={{ gap: 10, alignItems: "center" }}>
      <button className="btn btn-solid" type="button" onClick={() => void run()} disabled={busy}>
        Download all (ZIP)
      </button>
      {status ? <span className="hint" role="status">{status}</span> : null}
    </div>
  );
}

export type PendingVideo = { id: string; url: string; name: string };

/**
 * Writes video words with a speech model that runs in this browser: free, and nothing
 * is sent to a third party. The first run downloads the model.
 */
export function AutoWords({ slug, videos }: { slug: string; videos: PendingVideo[] }) {
  const router = useRouter();
  const [quality, setQuality] = useState<keyof typeof SPEECH_MODELS>("quick");
  const [language, setLanguage] = useState("");
  const [busy, setBusy] = useState(false);
  const [lines, setLines] = useState<string[]>([]);
  const say = (line: string) => setLines((l) => [...l.slice(-7), line]);

  async function run() {
    setBusy(true);
    setLines([]);
    try {
      say("Loading the speech model. The first time, this is a large download.");
      let lastShown = 0;
      const recognise = await loadRecogniser(quality, (p) => {
        if (p.status === "progress" && p.file && p.progress !== undefined && Date.now() - lastShown > 1500) {
          lastShown = Date.now();
          say(`Downloading ${p.file}: ${Math.round(p.progress)}%`);
        }
      });
      for (const video of videos) {
        say(`Listening to the video from ${video.name}`);
        const sound = await readSound(await (await fetch(video.url)).arrayBuffer());
        if (!sound || isSilent(sound)) {
          say(`No speech found in the video from ${video.name}.`);
          continue;
        }
        const { words, cues } = await writeWords(recognise, sound, language);
        if (!words) {
          say(`No speech found in the video from ${video.name}.`);
          continue;
        }
        const form = new FormData();
        form.set("slug", slug);
        form.set("id", video.id);
        form.set("words", words);
        form.set("cues", JSON.stringify(cues));
        await saveWords(form);
        say(`Saved words for ${video.name}: “${words.slice(0, 70)}${words.length > 70 ? "…" : ""}”`);
      }
      say("Done. Check each video's words below and correct any names.");
      router.refresh();
    } catch (err) {
      say(`Stopped: ${err instanceof Error ? err.message : "the speech model could not run in this browser"}.`);
    }
    setBusy(false);
  }

  if (videos.length === 0) return null;
  return (
    <div className="notice form" style={{ gap: 10 }}>
      <div>
        <strong>{videos.length} {videos.length === 1 ? "video has" : "videos have"} no words yet.</strong>{" "}
        This computer can listen and write them. It is free and runs in this browser tab; keep the tab open while it works.
      </div>
      <div className="row" style={{ gap: 10, alignItems: "flex-end" }}>
        <div className="field" style={{ flex: "0 1 190px" }}>
          <label className="label" htmlFor="aw-lang">Spoken language</label>
          <select className="input" id="aw-lang" value={language} onChange={(e) => setLanguage(e.target.value)} disabled={busy}>
            <option value="">Detect</option>
            <option value="english">English</option>
            <option value="malay">Malay</option>
            <option value="chinese">Chinese</option>
            <option value="tamil">Tamil</option>
          </select>
        </div>
        <div className="field" style={{ flex: "0 1 230px" }}>
          <label className="label" htmlFor="aw-quality">Model</label>
          <select className="input" id="aw-quality" value={quality} onChange={(e) => setQuality(e.target.value as keyof typeof SPEECH_MODELS)} disabled={busy}>
            <option value="quick">Quicker, smaller download</option>
            <option value="careful">More accurate, larger download</option>
          </select>
        </div>
        <button className="btn btn-solid" type="button" onClick={() => void run()} disabled={busy}>
          {busy ? "Working" : "Write the words"}
        </button>
      </div>
      {lines.length > 0 ? (
        <div className="hint" role="status" aria-live="polite">
          {lines.map((l, i) => <div key={i}>{l}</div>)}
        </div>
      ) : null}
    </div>
  );
}
