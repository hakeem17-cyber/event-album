// Writes the words said in a video with a speech model that runs in this browser:
// free, and nothing is sent to a third party. The first run downloads the model.

const LIBRARY = "https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.3.2";
export const SPEECH_MODELS = { quick: "Xenova/whisper-base", careful: "Xenova/whisper-small" } as const;

export type Cue = { start: number; end: number; text: string };
type Recognised = { text: string; chunks?: { timestamp: [number, number | null]; text: string }[] };
export type Recogniser = (sound: Float32Array, options: Record<string, unknown>) => Promise<Recognised>;
export type Progress = { status?: string; file?: string; progress?: number };

export async function loadRecogniser(quality: keyof typeof SPEECH_MODELS, onProgress?: (p: Progress) => void): Promise<Recogniser> {
  const lib = await import(/* webpackIgnore: true */ /* turbopackIgnore: true */ LIBRARY);
  return lib.pipeline("automatic-speech-recognition", SPEECH_MODELS[quality], { progress_callback: onProgress });
}

/** Mono 16 kHz samples of a video's sound, or null when it has none the browser can read. */
export async function readSound(data: ArrayBuffer): Promise<Float32Array | null> {
  const ctx = new AudioContext({ sampleRate: 16000 });
  try {
    const audio = await ctx.decodeAudioData(data);
    const out = new Float32Array(audio.length);
    for (let c = 0; c < audio.numberOfChannels; c++) {
      const channel = audio.getChannelData(c);
      for (let i = 0; i < channel.length; i++) out[i] += channel[i] / audio.numberOfChannels;
    }
    return out;
  } catch {
    return null;
  } finally {
    void ctx.close();
  }
}

export function isSilent(samples: Float32Array): boolean {
  let sum = 0;
  for (let i = 0; i < samples.length; i++) sum += samples[i] * samples[i];
  return Math.sqrt(sum / Math.max(1, samples.length)) < 0.004;
}

export async function writeWords(recognise: Recogniser, sound: Float32Array, language = ""): Promise<{ words: string; cues: Cue[] }> {
  const result = await recognise(sound, {
    chunk_length_s: 30,
    stride_length_s: 5,
    return_timestamps: true,
    ...(language ? { language, task: "transcribe" } : {}),
  });
  const cues = (result.chunks ?? [])
    .filter((c) => c.text.trim())
    .map((c) => ({ start: c.timestamp[0], end: c.timestamp[1] ?? c.timestamp[0] + 5, text: c.text.trim() }));
  return { words: result.text.trim(), cues };
}
