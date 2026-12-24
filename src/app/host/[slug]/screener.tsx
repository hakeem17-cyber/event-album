"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { mediaUrl } from "@/lib/supabase/browser";
import { frameTimes, nudityReason, retryDelay, type Prediction } from "@/lib/screening";
import { isSilent, loadRecogniser, readSound, writeWords, type Recogniser } from "@/lib/speech";
import { listPending, recordVerdict, saveWords, type PendingItem } from "./actions";

type Classifier = { classify(img: HTMLCanvasElement): Promise<Prediction[]> };

/** Something wrong with the item itself: it is held for the host to look at. */
class Unreadable extends Error {}

let classifier: Promise<Classifier> | null = null;
let recogniser: Promise<Recogniser> | null = null;

/** The nudity and porn classifier, served with the app and run in this browser. */
function getClassifier(): Promise<Classifier> {
  classifier ??= (async () => {
    const [tf, core, { MobileNetV2MidModel }] = await Promise.all([
      import("@tensorflow/tfjs"),
      import("nsfwjs/core"),
      import("nsfwjs/models/mobilenet_v2_mid"),
    ]);
    tf.enableProdMode();
    await tf.ready();
    return core.load("MobileNetV2Mid", { modelDefinitions: [MobileNetV2MidModel] });
  })().catch((err) => {
    classifier = null;
    throw err;
  });
  return classifier;
}

function getRecogniser(): Promise<Recogniser> {
  recogniser ??= loadRecogniser("quick").catch((err) => {
    recogniser = null;
    throw err;
  });
  return recogniser;
}

async function download(key: string): Promise<Blob> {
  const res = await fetch(mediaUrl(key));
  if (res.status === 400 || res.status === 404) throw new Unreadable("The file is missing");
  if (!res.ok) throw new Error("The file could not be fetched");
  return res.blob();
}

function canvasFrom(source: CanvasImageSource, width: number, height: number): HTMLCanvasElement {
  const scale = Math.min(1, 512 / Math.max(width, height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  canvas.getContext("2d")?.drawImage(source, 0, 0, canvas.width, canvas.height);
  return canvas;
}

async function checkPicture(model: Classifier, blob: Blob): Promise<string | null> {
  const bitmap = await createImageBitmap(blob).catch(() => {
    throw new Unreadable("The picture could not be opened");
  });
  const canvas = canvasFrom(bitmap, bitmap.width, bitmap.height);
  bitmap.close();
  return nudityReason(await model.classify(canvas));
}

/** Resolves on the named event, or fails after twenty seconds or a playback error. */
function wait(video: HTMLVideoElement, event: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const done = (error?: Error) => {
      window.clearTimeout(timer);
      video.removeEventListener(event, ok);
      video.removeEventListener("error", bad);
      if (error) reject(error);
      else resolve();
    };
    const ok = () => done();
    const bad = () => done(new Unreadable("This browser cannot play the video"));
    const timer = window.setTimeout(() => done(new Unreadable("The video could not be read through")), 20000);
    video.addEventListener(event, ok);
    video.addEventListener("error", bad);
  });
}

async function checkFrames(model: Classifier, blob: Blob, seconds: number): Promise<string | null> {
  const video = document.createElement("video");
  const url = URL.createObjectURL(blob);
  try {
    video.muted = true;
    video.playsInline = true;
    video.preload = "auto";
    const ready = wait(video, "loadeddata");
    video.src = url;
    await ready;
    if (!video.videoWidth) throw new Unreadable("This browser cannot show the video's pictures");
    const length = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : seconds;
    for (const time of frameTimes(Math.max(length, seconds))) {
      const seeked = wait(video, "seeked");
      video.currentTime = Math.min(time, Math.max(0, length - 0.05));
      await seeked;
      const reason = nudityReason(await model.classify(canvasFrom(video, video.videoWidth, video.videoHeight)));
      if (reason) return reason;
    }
    return null;
  } finally {
    video.removeAttribute("src");
    video.load();
    URL.revokeObjectURL(url);
  }
}

/** Why the item must be held, or null when it passes. Words said are saved along the way. */
async function examine(slug: string, item: PendingItem, say: (line: string) => void): Promise<string | null> {
  const model = await getClassifier();
  if (item.kind === "photo") return checkPicture(model, await download(item.storage_key));

  // The still shown before a video plays is its own file, so it is checked too.
  if (item.poster_key) {
    const reason = await checkPicture(model, await download(item.poster_key));
    if (reason) return reason;
  }
  const blob = await download(item.storage_key);
  const reason = await checkFrames(model, blob, item.duration_seconds ?? 0);
  if (reason || item.transcript) return reason;

  const sound = await readSound(await blob.arrayBuffer());
  if (!sound) return "No sound could be read, so its words were not checked";
  if (isSilent(sound)) return null;
  say(recogniser ? `Listening to the video from ${item.name}` : "Loading the speech model, a large download the first time");
  const { words, cues } = await writeWords(await getRecogniser(), sound);
  if (words) {
    const form = new FormData();
    form.set("slug", slug);
    form.set("id", item.id);
    form.set("words", words.slice(0, 2000));
    form.set("cues", JSON.stringify(cues));
    await saveWords(form);
  }
  return null;
}

/**
 * The screening engine. While this page is open it checks each new photo and video on
 * this computer, and releases only what passes.
 */
export function Screener({ slug }: { slug: string }) {
  const router = useRouter();
  const [status, setStatus] = useState("Starting");
  const [problem, setProblem] = useState("");
  const [tally, setTally] = useState({ passed: 0, held: 0 });
  const busy = useRef(false);
  const failures = useRef(new Map<string, { count: number; after: number }>());

  useEffect(() => {
    let stopped = false;

    async function tick() {
      if (busy.current) return;
      busy.current = true;
      let changed = false;
      try {
        const all = await listPending(slug);
        const due = all.filter((item) => (failures.current.get(item.id)?.after ?? 0) <= Date.now());
        if (all.length === 0) setProblem("");
        for (let i = 0; i < due.length && !stopped; i++) {
          const item = due[i];
          setStatus(`${classifier ? "Checking" : "Loading the checker, then checking"} the ${item.kind} from ${item.name} (${due.length - i} waiting)`);
          try {
            let reason: string | null;
            try {
              reason = await examine(slug, item, setStatus);
            } catch (err) {
              if (!(err instanceof Unreadable)) throw err;
              reason = `Could not be checked: ${err.message}`;
            }
            const result = await recordVerdict(slug, item.id, reason ? "held" : "passed", reason ?? "");
            if (!result) throw new Error("The result could not be saved");
            failures.current.delete(item.id);
            setTally((t) => ({ ...t, [result]: t[result] + 1 }));
            setProblem("");
            changed = true;
          } catch (err) {
            // A passing fault: the item stays unseen and is tried again.
            const count = (failures.current.get(item.id)?.count ?? 0) + 1;
            failures.current.set(item.id, { count, after: Date.now() + retryDelay(count) });
            setProblem(`The ${item.kind} from ${item.name} is still waiting: ${err instanceof Error ? err.message : "something went wrong"}. It will be tried again.`);
          }
        }
        setStatus(all.length > due.length ? `${all.length - due.length} waiting to be tried again` : "All checked. Watching for new items");
      } catch {
        setStatus("Cannot reach the album. Trying again");
      }
      busy.current = false;
      if (changed && !stopped) router.refresh();
    }

    // A timer in a worker keeps ticking when this tab is behind another one.
    const url = URL.createObjectURL(new Blob(["setInterval(() => postMessage(0), 6000)"], { type: "text/javascript" }));
    const worker = new Worker(url);
    worker.onmessage = () => void tick();
    void tick();
    return () => {
      stopped = true;
      worker.terminate();
      URL.revokeObjectURL(url);
    };
  }, [slug, router]);

  return (
    <div className="notice">
      <strong>Screening runs on this computer.</strong> Keep this page open, in its own window and not minimised.
      <div className="hint" role="status" aria-live="polite">
        {status}
        {tally.passed + tally.held > 0 ? ` · ${tally.passed} passed, ${tally.held} held since you opened this page` : ""}
      </div>
      {problem ? <div className="hint" role="alert">{problem}</div> : null}
    </div>
  );
}
