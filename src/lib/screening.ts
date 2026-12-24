// The rules the screening engine applies to what the classifier reports.

export type Prediction = { className: string; probability: number };

/** Why a picture should be held for the host, or null when it may pass. */
export function nudityReason(predictions: Prediction[]): string | null {
  const of = (name: string) => predictions.find((p) => p.className === name)?.probability ?? 0;
  if (of("Porn") + of("Hentai") >= 0.5) return "Looks like nudity or porn";
  if (of("Sexy") >= 0.85) return "Looks revealing";
  return null;
}

/** The moments of a video to look at: about every two seconds, plus the very end. */
export function frameTimes(seconds: number): number[] {
  const length = Number.isFinite(seconds) && seconds > 0 ? Math.min(seconds, 150) : 0;
  const times = [0.1];
  for (let t = 2; t < length - 0.25; t += 2) times.push(t);
  const last = Math.round((length - 0.25) * 100) / 100;
  if (last > times[times.length - 1]) times.push(last);
  return times;
}

/** How long to leave an item before trying again after something went wrong. */
export function retryDelay(failures: number): number {
  return Math.min(60000, 5000 * 2 ** Math.max(0, failures - 1));
}

/** A short description of the phone a guest joined from. */
export function deviceName(userAgent: string | null | undefined): string {
  const ua = userAgent ?? "";
  const phone = /iPhone/.test(ua) ? "iPhone" : /iPad/.test(ua) ? "iPad" : /Android/.test(ua) ? "Android"
    : /Windows/.test(ua) ? "Windows computer" : /Macintosh/.test(ua) ? "Mac" : "Unknown device";
  const app = /Instagram/.test(ua) ? "Instagram" : /FBAN|FBAV/.test(ua) ? "Facebook" : /WhatsApp/.test(ua) ? "WhatsApp"
    : /EdgA?\//.test(ua) ? "Edge" : /SamsungBrowser/.test(ua) ? "Samsung Internet" : /FxiOS|Firefox/.test(ua) ? "Firefox"
    : /CriOS|Chrome/.test(ua) ? "Chrome" : /Safari/.test(ua) ? "Safari" : "";
  return app ? `${phone}, ${app}` : phone;
}
