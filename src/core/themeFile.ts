// Theme files (THEMES.md): JSON that names a theme and changes the colors of the app, the board and the evaluation
// of the moves, and may choose a board and stone style or bring its own pictures of them (as data: URLs; in a .zip,
// src/core/themeArchive.ts, as files next to it). Everything in one is checked: what is not understood, or not a
// color, is left out with a warning, and the rest of the theme still applies. KaTrain's theme files are translated.

import { isKatrainTheme, translateKatrainTheme } from "./katrainTheme";
import { pictureBytes, pictureProblem } from "./picture";
import { fontBytes, fontProblem } from "./themeFont";
import { SOUND_EVENTS, readSounds, type ThemeSounds } from "./themeSound";

/** The built-in themes a theme file can start from. */
export const THEME_BASES = ["dark", "light"] as const;
export type ThemeBase = (typeof THEME_BASES)[number];

/** The color tokens of styles.css that a theme file can change, without their leading "--". */
export const THEME_COLORS = [
  "bg",
  "box",
  "box-light",
  "text",
  "muted",
  "accent",
  "accent-text",
  "focus",
  "orange",
  "danger",
  "error-text",
  "score",
  "winrate",
  "points-lost",
  "graph-b",
  "graph-w",
  "graph-mid",
  "tree-line",
  "viz-series",
  "viz-context",
  "board",
  "board-approx",
  "board-line",
  "board-coord",
] as const;

/** How many evaluation colors a theme gives: one for each class of point loss, the worst first. */
export const EVAL_COLOR_COUNT = 6;

/** The pictures a theme can bring: of the whole board, and of the stones. */
export const THEME_IMAGES = ["board", "black", "white"] as const;
export type ThemeImages = Partial<Record<(typeof THEME_IMAGES)[number], string>>;

/** How wide the pictures of the stones can be, in cells. */
const STONE_SIZES = [0.5, 1.5];

export interface ThemeFile {
  /** what the Appearance settings call it */
  name: string;
  /** the built-in theme whose colors it starts from */
  base: ThemeBase;
  /** a board and a stone style it chooses, when it does, */
  board?: string;
  stones?: string;
  /** and how the territory is drawn, and which stones are marked */
  territory?: string;
  stoneMarks?: string;
  /** color token (without "--") → CSS color */
  colors: Record<string, string>;
  /** the evaluation colors, the worst class first */
  eval?: string[];
  /** its pictures, as data: URLs; of the stones both or neither */
  images?: ThemeImages;
  /** how wide the pictures of the stones are, in cells */
  stoneSize?: number;
  /** its sounds, as data: URLs or the names of the app's own */
  sounds?: ThemeSounds;
  /** its font, as a data: URL */
  font?: string;
  /** action id (src/ui/shortcuts.ts) → key combinations, in place of the action's defaults */
  shortcuts?: Record<string, string[]>;
}

export interface ParsedTheme {
  theme: ThemeFile;
  /** what in the file was left out, and why */
  warnings: string[];
}

const HEX = /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const FUNCTION = /^(?:rgba?|hsla?)\((?:[\d.\s,%/]|deg|turn)+\)$/i;

/**
 * Whether a theme's value is a color: hex (#rgb, #rgba, #rrggbb, #rrggbbaa), or rgb(), rgba(), hsl() or hsla() of
 * numbers. Nothing else can get into the app's style: no names to look up, no url() to fetch.
 */
export function isThemeColor(value: unknown): value is string {
  return typeof value === "string" && (HEX.test(value.trim()) || FUNCTION.test(value.trim()));
}

/** What a theme can choose among the app's own styles. */
export const STYLE_KEYS = ["board", "stones", "territory", "stoneMarks"] as const;
export type ThemeStyles = Record<(typeof STYLE_KEYS)[number], readonly string[]>;

const KNOWN_KEYS = new Set([
  "name",
  "base",
  ...STYLE_KEYS,
  "colors",
  "eval",
  "images",
  "stoneSize",
  "sounds",
  "font",
  "shortcuts",
  "description",
  "author",
]);
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/**
 * Read a theme file. `fallbackName` names a theme without a name (its file name); `styles` are the styles there
 * are, and `actions` the ids of the actions that have shortcuts (when they are not given, any is taken). Throws when the
 * text is no theme at all: not JSON, or not a JSON object.
 */
export function parseThemeFile(
  text: string,
  fallbackName: string,
  styles: ThemeStyles,
  actions?: readonly string[],
): ParsedTheme {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch (e) {
    throw new Error(`not JSON: ${e instanceof Error ? e.message : String(e)}`);
  }
  if (!isObject(json)) throw new Error("not a JSON object");
  const warnings: string[] = [];
  if (isKatrainTheme(json)) {
    const katrain = translateKatrainTheme(json, fallbackName);
    const { images, ...rest } = katrain.json;
    warnings.push(...katrain.warnings);
    for (const image of katrain.named)
      warnings.push(`${(images as Record<string, string>)[image]}: pictures come in a .zip with the theme`);
    if (Object.keys(rest).length === 1) throw new Error("none of this KaTrain theme can be used here");
    json = rest;
  }
  return readTheme(json as Record<string, unknown>, fallbackName, styles, warnings, actions);
}

/** Whether a theme's value can be a key combination: what it names is not checked, only its form. */
const isCombo = (value: unknown) => typeof value === "string" && !!value.trim() && value.length <= 40;

function readTheme(
  json: Record<string, unknown>,
  fallbackName: string,
  styles: ThemeStyles,
  warnings: string[],
  actions?: readonly string[],
): ParsedTheme {
  const named = typeof json.name === "string" && !!json.name.trim();
  if (json.name !== undefined && !named) warnings.push("name: not a text");
  const name = named ? (json.name as string).trim().slice(0, 60) : fallbackName;

  let base: ThemeBase = "dark";
  if (json.base !== undefined) {
    if (THEME_BASES.includes(json.base as ThemeBase)) base = json.base as ThemeBase;
    else warnings.push(`base: ${JSON.stringify(json.base)} is not one of ${THEME_BASES.join(", ")}`);
  }

  const theme: ThemeFile = { name, base, colors: {} };
  for (const key of STYLE_KEYS) {
    const value = json[key];
    if (value === undefined) continue;
    if (typeof value === "string" && styles[key].includes(value)) theme[key] = value;
    else warnings.push(`${key}: ${JSON.stringify(value)} is not one of ${styles[key].join(", ")}`);
  }

  if (json.colors !== undefined) {
    if (!isObject(json.colors)) warnings.push("colors: not an object");
    else
      for (const [token, value] of Object.entries(json.colors)) {
        if (!(THEME_COLORS as readonly string[]).includes(token)) warnings.push(`colors.${token}: unknown`);
        else if (!isThemeColor(value)) warnings.push(`colors.${token}: ${JSON.stringify(value)} is not a color`);
        else theme.colors[token] = value.trim();
      }
  }

  if (json.eval !== undefined) {
    const colors = json.eval;
    if (!Array.isArray(colors) || colors.length !== EVAL_COLOR_COUNT)
      warnings.push(`eval: not a list of ${EVAL_COLOR_COUNT} colors`);
    else if (!colors.every(isThemeColor)) warnings.push("eval: not all colors");
    else theme.eval = colors.map((c) => c.trim());
  }

  if (json.images !== undefined) {
    if (!isObject(json.images)) warnings.push("images: not an object");
    else {
      const images: ThemeImages = {};
      for (const [image, value] of Object.entries(json.images)) {
        const bytes = typeof value === "string" ? pictureBytes(value) : null;
        const problem = bytes ? pictureProblem(bytes) : "not a picture: files come in a .zip with the theme";
        if (!(THEME_IMAGES as readonly string[]).includes(image)) warnings.push(`images.${image}: unknown`);
        else if (problem) warnings.push(`images.${image}: ${problem}`);
        else images[image as keyof ThemeImages] = value as string;
      }
      if (!images.black !== !images.white) {
        warnings.push(`images.${images.black ? "white" : "black"}: missing, so the other stones' picture is not used`);
        delete images.black;
        delete images.white;
      }
      if (Object.keys(images).length) theme.images = images;
    }
  }
  if (json.stoneSize !== undefined) {
    const size = json.stoneSize;
    if (typeof size === "number" && size >= STONE_SIZES[0] && size <= STONE_SIZES[1]) theme.stoneSize = size;
    else warnings.push(`stoneSize: ${JSON.stringify(size)} is not a number from ${STONE_SIZES.join(" to ")}`);
  }

  if (json.sounds !== undefined) {
    if (!isObject(json.sounds)) warnings.push("sounds: not an object");
    else {
      const sounds: ThemeSounds = {};
      for (const [event, value] of Object.entries(json.sounds)) {
        const read = readSounds(value, null);
        if (!(SOUND_EVENTS as readonly string[]).includes(event)) warnings.push(`sounds.${event}: unknown`);
        else if (!read) warnings.push(`sounds.${event}: not a sound or a list of them`);
        else {
          for (const problem of read.problems) warnings.push(`sounds.${event}: ${problem}`);
          // an empty list is silence, but one of which nothing could be used is not
          if (read.sounds.length || (Array.isArray(value) && !value.length))
            sounds[event as keyof ThemeSounds] = read.sounds;
        }
      }
      if (Object.keys(sounds).length) theme.sounds = sounds;
    }
  }

  if (json.font !== undefined) {
    const bytes = typeof json.font === "string" ? fontBytes(json.font) : null;
    const problem = bytes ? fontProblem(bytes) : "not a font: files come in a .zip with the theme";
    if (problem) warnings.push(`font: ${problem}`);
    else theme.font = json.font as string;
  }

  if (json.shortcuts !== undefined) {
    if (!isObject(json.shortcuts)) warnings.push("shortcuts: not an object");
    else {
      const shortcuts: Record<string, string[]> = {};
      for (const [action, value] of Object.entries(json.shortcuts)) {
        const keys = typeof value === "string" ? [value] : value;
        if (actions && !actions.includes(action)) warnings.push(`shortcuts.${action}: no such action`);
        else if (!Array.isArray(keys) || !keys.every(isCombo))
          warnings.push(`shortcuts.${action}: not a key or a list of them`);
        else shortcuts[action] = (keys as string[]).map((key) => key.trim());
      }
      if (Object.keys(shortcuts).length) theme.shortcuts = shortcuts;
    }
  }

  for (const key of Object.keys(json)) if (!KNOWN_KEYS.has(key)) warnings.push(`${key}: unknown`);
  return { theme, warnings };
}

/** The id of a theme in the settings: its name, in lower case, with dashes for the rest. */
export function themeId(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-|-$/g, "");
  return slug || "theme";
}
