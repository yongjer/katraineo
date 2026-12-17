// KaTrain's own theme files (its THEMES.md and katrain/gui/theme.py): JSON that overrides variables of its Theme class,
// next to the pictures they name, or that replace its own by having their names. Translated to a theme file of
// Katraineo (src/core/themeFile.ts), as far as there is a counterpart.

import { isKatrainKey, translateKatrainKeys } from "./katrainKeys";

type Json = Record<string, unknown>;

/** KaTrain's colors (red, green, blue and maybe alpha, from 0 to 1), and the color tokens they are here. */
const COLORS: Record<string, string[]> = {
  BACKGROUND_COLOR: ["bg"],
  BOX_BACKGROUND_COLOR: ["box"],
  LIGHTER_BACKGROUND_COLOR: ["box-light"],
  TEXT_COLOR: ["text"],
  PLAY_ANALYZE_TAB_COLOR: ["accent"],
  PAUSE_ACTIVE_COLOR: ["orange"],
  SCORE_COLOR: ["score"],
  WINRATE_COLOR: ["winrate"],
  POINTLOSS_COLOR: ["points-lost"],
  APPROX_BOARD_COLOR: ["board", "board-approx"],
  LINE_COLOR: ["board-line"],
  MOVE_TREE_LINE: ["tree-line"],
};

/** KaTrain's sounds, the events they are here, and KaTrain's defaults for them. */
const SOUNDS: Record<string, { event: string; defaults: string[] }> = {
  STONE_SOUNDS: { event: "stone", defaults: [1, 2, 3, 4, 5].map((i) => `stone${i}.wav`) },
  CAPTURING_SOUND: { event: "capture", defaults: ["capturing.wav"] },
  COUNTDOWN_SOUND: { event: "countdown", defaults: ["countdownbeep.wav"] },
  MINIMUM_TIME_PASSED_SOUND: { event: "minimumTime", defaults: ["boing.wav"] },
  MISTAKE_SOUNDS: { event: "mistake", defaults: [] },
};

/** A theme file of KaTrain's: its variables are all in capitals. */
export function isKatrainTheme(json: Json): boolean {
  const keys = Object.keys(json);
  return keys.length > 0 && keys.every((key) => /^[A-Z][A-Z0-9_]*$/.test(key));
}

/** A color of KaTrain's as hex, or null. */
function color(value: unknown): string | null {
  if (!Array.isArray(value) || value.length < 3 || value.length > 4) return null;
  if (!value.every((v) => typeof v === "number" && v >= 0 && v <= 1)) return null;
  const hex = (value as number[]).map((v) =>
    Math.round(v * 255)
      .toString(16)
      .padStart(2, "0"),
  );
  if (hex[3] === "ff") hex.pop();
  return `#${hex.join("")}`;
}

export interface TranslatedTheme {
  /** the theme file it is here, with the names of its pictures as `images` */
  json: Json;
  /** the pictures it names itself; the others are there only when files of their names are */
  named: string[];
  warnings: string[];
}

/** Translate a theme file of KaTrain's; `name` is its file's, without the ending. */
export function translateKatrainTheme(theme: Json, name: string): TranslatedTheme {
  const colors: Json = {};
  const sounds: Json = {};
  const json: Json = { name: name.replace(/^theme-(?=.)/, "") };
  const images: Json = { board: "board.png", black: "B_stone.png", white: "W_stone.png" };
  const named: string[] = [];
  const warnings: string[] = [];
  for (const [key, value] of Object.entries(theme)) {
    const bad = () => void warnings.push(`${key}: cannot be used: ${JSON.stringify(value).slice(0, 80)}`);
    const picture = (image: string, file: unknown) => {
      if (typeof file !== "string" || !file) return bad();
      images[image] = file;
      named.push(image);
    };
    if (key in COLORS) {
      const hex = color(value);
      if (hex) for (const token of COLORS[key]) colors[token] = hex;
      else bad();
    } else if (key === "EVAL_COLORS") {
      const normal = (value as Json | null)?.["theme:normal"];
      const list = Array.isArray(normal) ? normal.map(color) : [];
      if (list.length && list.every((c) => c !== null)) json.eval = list;
      else bad();
    } else if (key in SOUNDS) {
      // a file name, or a list of them; the same as KaTrain's own is no change
      const list = typeof value === "string" ? [value] : value;
      if (!Array.isArray(list) || !list.every((file) => typeof file === "string" && file)) bad();
      else if (JSON.stringify(list) !== JSON.stringify(SOUNDS[key].defaults)) sounds[SOUNDS[key].event] = list;
    } else if (isKatrainKey(key)) {
      continue; // below
    } else if (key === "DEFAULT_FONT") {
      // KaTrain's own font needs nothing: the app has its own
      if (typeof value !== "string" || !value) bad();
      else if (value !== "NotoSansCJKsc-Regular.otf") json.font = value;
    } else if (key === "TERRITORY_DISPLAY") json.territory = value;
    else if (key === "STONE_MARKS") json.stoneMarks = value;
    // KaTrain's is half the width of a stone's picture, in cells
    else if (key === "STONE_SIZE" && typeof value === "number") json.stoneSize = Math.round(2000 * value) / 1000;
    else if (key === "BOARD_TEXTURE") picture("board", value);
    else if (key === "STONE_TEXTURE") {
      const stones = (value ?? {}) as Json;
      picture("black", stones.B);
      picture("white", stones.W);
    } else if (key === "BOARD_COLOR_TINT" && JSON.stringify(value) === "[1,1,1,1]")
      continue; // no tint
    else warnings.push(`${key}: KaTrain's, with no counterpart here`);
  }
  if (Object.keys(colors).length) json.colors = colors;
  if (Object.keys(sounds).length) json.sounds = sounds;
  const keys = translateKatrainKeys(theme);
  warnings.push(...keys.warnings);
  if (Object.keys(keys.shortcuts).length) json.shortcuts = keys.shortcuts;
  json.images = images;
  return { json, named, warnings };
}
