// The font of a theme (THEMES.md): what a font file is by its contents. A theme's font is kept as a data: URL.

import { dataUrl, dataUrlBytes } from "./dataUrl";

/** The largest font: a font with Chinese, Japanese or Korean characters can be large. */
export const MAX_FONT_BYTES = 20 << 20;

const TYPES = ["font/ttf", "font/otf", "font/woff", "font/woff2"] as const;
type FontType = (typeof TYPES)[number];

const ascii = (b: Uint8Array, from: number, to: number) => String.fromCharCode(...b.subarray(from, to));

/** What font `b` is, from its header: TrueType, OpenType, WOFF or WOFF2, or null for anything else. */
export function fontType(b: Uint8Array): FontType | null {
  if (b.length < 12) return null;
  const tag = ascii(b, 0, 4);
  if (tag === "\0\x01\0\0" || tag === "true") return "font/ttf";
  if (tag === "OTTO") return "font/otf";
  if (tag === "wOFF") return "font/woff";
  if (tag === "wOF2") return "font/woff2";
  return null;
}

/** Why a font cannot be used, or null when it can. */
export function fontProblem(b: Uint8Array): string | null {
  if (b.length > MAX_FONT_BYTES) return `larger than ${MAX_FONT_BYTES >> 20} MB`;
  if (b.length >= 4 && ascii(b, 0, 4) === "ttcf") return "a font collection (.ttc), not one font";
  if (!fontType(b)) return "not a TrueType, OpenType, WOFF or WOFF2 font";
  return null;
}

/** A font as a data: URL. */
export const fontUrl = (b: Uint8Array) => dataUrl(b, fontType(b) ?? "application/octet-stream");

/** The bytes of a data: URL that fontUrl could have made, or null. */
export const fontBytes = (url: string) => dataUrlBytes(url, /^font\/(?:ttf|otf|woff2?)$/, MAX_FONT_BYTES);
