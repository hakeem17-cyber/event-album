// Browser-side preparation of photos and videos before upload.

export const MAX_FILE_BYTES = 50 * 1024 * 1024;
const LONG_EDGE = 2000;

export type PreparedPhoto = { blob: Blob; width: number; height: number };
export type VideoInfo = { width: number; height: number; duration: number; poster: Blob | null };

function toJpeg(canvas: HTMLCanvasElement, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
}

/** Resizes a photo to at most 2000 px on its long edge and re-encodes it as JPEG, upright. */
export async function preparePhoto(file: File): Promise<PreparedPhoto> {
  const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  try {
    const scale = Math.min(1, LONG_EDGE / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("no canvas");
    ctx.drawImage(bitmap, 0, 0, width, height);
    const blob = await toJpeg(canvas, 0.85);
    if (!blob) throw new Error("encode failed");
    return { blob, width, height };
  } finally {
    bitmap.close();
  }
}

/** Reads a video's size and length, and grabs a still frame for its poster when the browser allows. */
export function readVideo(file: File): Promise<VideoInfo> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const video = document.createElement("video");
    video.preload = "auto";
    video.muted = true;
    video.playsInline = true;
    let settled = false;
    const finish = (poster: Blob | null) => {
      if (settled) return;
      settled = true;
      const info = { width: video.videoWidth, height: video.videoHeight, duration: video.duration, poster };
      URL.revokeObjectURL(url);
      if (!info.width || !info.height || !Number.isFinite(info.duration)) reject(new Error("unreadable video"));
      else resolve(info);
    };
    const grab = async () => {
      try {
        const scale = Math.min(1, 1280 / Math.max(video.videoWidth, video.videoHeight));
        const canvas = document.createElement("canvas");
        canvas.width = Math.round(video.videoWidth * scale);
        canvas.height = Math.round(video.videoHeight * scale);
        canvas.getContext("2d")?.drawImage(video, 0, 0, canvas.width, canvas.height);
        finish(await toJpeg(canvas, 0.8));
      } catch {
        finish(null);
      }
    };
    video.onloadedmetadata = () => {
      // Without a poster the video still works; give the frame grab a few seconds at most.
      window.setTimeout(() => finish(null), 4000);
      if (Number.isFinite(video.duration)) {
        video.currentTime = Math.min(0.5, video.duration / 2);
      } else {
        // Some recordings carry no length; seeking far past the end makes the browser work it out.
        video.ondurationchange = () => {
          if (!Number.isFinite(video.duration)) return;
          video.ondurationchange = null;
          video.currentTime = Math.min(0.5, video.duration / 2);
        };
        video.currentTime = 1e7;
      }
    };
    video.onseeked = () => {
      if (Number.isFinite(video.duration) && video.currentTime <= video.duration / 2 + 0.01) void grab();
    };
    video.onerror = () => {
      if (settled) return;
      settled = true;
      URL.revokeObjectURL(url);
      reject(new Error("unreadable video"));
    };
    video.src = url;
  });
}

export function videoExtension(file: File): string {
  if (file.type === "video/quicktime") return "mov";
  if (file.type === "video/webm") return "webm";
  return "mp4";
}

export function formatDuration(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}
