// The sounds of a theme (THEMES.md): what the app plays, its own sounds for each, and what a sound file is by its
// contents. A theme's sounds are kept as data: URLs, or as the names of the app's own.

/** What the app plays a sound for. */
export const SOUND_EVENTS = ["stone", "capture", "mistake", "countdown", "minimumTime"] as const;
export type SoundEvent = (typeof SOUND_EVENTS)[number];

/** A theme's sounds: for each event it changes, the sounds one of which is played (none: silence). */
export type ThemeSounds = Partial<Record<SoundEvent, string[]>>;

/** The app's own sounds (src/assets/sounds), with the names KaTrain has for them too. */
export const APP_SOUNDS: Record<SoundEvent, readonly string[]> = {
  stone: ["stone1.wav", "stone2.wav", "stone3.wav", "stone4.wav", "stone5.wav"],
  capture: ["capturing.wav"],
  mistake: ["boing.wav"],
  countdown: ["countdownbeep.wav"],
  minimumTime: ["boing.wav"],
};
export const APP_SOUND_FILES: ReadonlySet<string> = new Set(Object.values(APP_SOUNDS).flat());

/** The largest sound, and the most sounds an event can have. */
export const MAX_SOUND_BYTES = 2 << 20;
export const MAX_SOUNDS = 10;

const TYPES = ["audio/wav", "audio/mpeg", "audio/ogg"] as const;
type SoundType = (typeof TYPES)[number];

const ascii = (b: Uint8Array, from: number, to: number) => String.fromCharCode(...b.subarray(from, to));

/** What sound `b` is, from its header: WAV, MP3 or Ogg, or null for anything else. */
export function soundType(b: Uint8Array): SoundType | null {
  if (b.length >= 12 && ascii(b, 0, 4) === "RIFF" && ascii(b, 8, 12) === "WAVE") return "audio/wav";
  if (b.length >= 4 && ascii(b, 0, 4) === "OggS") return "audio/ogg";
  // an ID3 tag, or the sync bits of an MPEG audio frame (with a layer)
  if (b.length >= 4 && (ascii(b, 0, 3) === "ID3" || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0 && (b[1] & 0x06) !== 0)))
    return "audio/mpeg";
  return null;
}

/** Why a sound cannot be used, or null when it can. */
export function soundProblem(b: Uint8Array): string | null {
  if (b.length > MAX_SOUND_BYTES) return `larger than ${MAX_SOUND_BYTES >> 20} MB`;
  if (!soundType(b)) return "not a WAV, MP3 or Ogg sound";
  return null;
}

/** Bytes as a data: URL of `type`. */
export function dataUrl(b: Uint8Array, type: string): string {
  let binary = "";
  for (let i = 0; i < b.length; i += 0x8000) binary += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return `data:${type};base64,${btoa(binary)}`;
}

/** The bytes of a base64 data: URL whose type matches `types`, of at most `max` bytes; or null. */
export function dataUrlBytes(url: string, types: RegExp, max: number): Uint8Array | null {
  const m = /^data:([\w.+-]+\/[\w.+-]+);base64,([A-Za-z0-9+/]+={0,2})$/.exec(url);
  if (!m || !types.test(m[1]) || m[2].length > Math.ceil(max / 3) * 4) return null;
  try {
    return Uint8Array.from(atob(m[2]), (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
}

/** A sound as a data: URL. */
export const soundUrl = (b: Uint8Array) => dataUrl(b, soundType(b) ?? "application/octet-stream");

/** The bytes of a data: URL that soundUrl could have made, or null. */
export const soundBytes = (url: string) => dataUrlBytes(url, /^audio\/(?:wav|mpeg|ogg)$/, MAX_SOUND_BYTES);

/**
 * A theme's sounds for one event as it gives them (a sound or a list): the ones that can be used, as data: URLs or the
 * names of the app's own, and why the others cannot. `file` turns a name that is no data: URL into the sound's bytes,
 * or a reason it has none; null when sounds can only be data: URLs or the app's.
 */
export function readSounds(
  value: unknown,
  file: ((name: string) => Uint8Array | string) | null,
): { sounds: string[]; problems: string[] } | null {
  const list = typeof value === "string" ? [value] : value;
  if (!Array.isArray(list) || !list.every((s) => typeof s === "string")) return null;
  const sounds: string[] = [];
  const problems: string[] = [];
  for (const entry of (list as string[]).slice(0, MAX_SOUNDS)) {
    const short = entry.length > 60 ? `${entry.slice(0, 57)}…` : entry;
    if (entry.startsWith("data:")) {
      const bytes = soundBytes(entry);
      const problem = bytes ? soundProblem(bytes) : "not a WAV, MP3 or Ogg sound";
      if (problem) problems.push(`${short}: ${problem}`);
      else sounds.push(entry);
      continue;
    }
    const found = file?.(entry);
    if (found instanceof Uint8Array) {
      const problem = soundProblem(found);
      if (problem) problems.push(`${short}: ${problem}`);
      else sounds.push(soundUrl(found));
    } else if (APP_SOUND_FILES.has(entry)) sounds.push(entry);
    else problems.push(`${short}: ${found ?? "not a sound: files come in a .zip with the theme"}`);
  }
  if (list.length > MAX_SOUNDS) problems.push(`only the first ${MAX_SOUNDS} are used`);
  return { sounds, problems };
}
