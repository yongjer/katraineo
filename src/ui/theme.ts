// Visual constants, ported from katrain/gui/theme.py.

import { useEffect } from "react";
import { fontBytes } from "../core/themeFont";
import { evaluationClass } from "../core/utils";
import {
  BOARD_STYLES,
  STONE_MARKS,
  STONE_STYLES,
  TERRITORY_STYLES,
  UI_THEMES,
  type AppearanceSettings,
} from "../state/config";
import { useStore } from "../state/store";
import { log, type CustomTheme } from "../state/appState";
import { customTheme } from "../state/themes";

export const IS_MAC = typeof navigator !== "undefined" && navigator.platform.startsWith("Mac");

export const EVAL_COLORS: Record<string, string[]> = {
  "theme:normal": ["#72216b", "#cc0000", "#e6661a", "#f2f200", "#abe62e", "#1e9600"],
  "theme:red-green-colourblind": ["#ff00ff", "#ff0000", "#ff8000", "#ffff00", "#00ffff", "#0000ff"],
};

export const THEME = {
  board: "#d9ad66",
  boardApprox: "#f2bf78",
  line: "#000000",
  topMoveBorder: "#0ac8fa",
  hintText: "#0d0d0d",
  number: "rgba(217,173,102,0.85)",
  passCircle: "rgba(115,13,115,0.7)",
  ownership: { B: "rgba(0,0,26,0.75)", W: "rgba(235,235,255,0.8)" },
  ownershipGamma: 1.33,
  /** in the blocks style, how sure a point must be to be a side's */
  blocksThreshold: 0.3,
  stoneMinAlpha: 0.85,
  /** of a stone, in cells */
  stoneRadius: 0.48,
  /** of a mark that says whose a point or a stone is, of a stone's size */
  markSize: 0.42,
  hintsAlpha: 0.8,
  hintsLoAlpha: 0.6,
  hintScale: 0.98,
  uncertainHintScale: 0.7,
  ghostAlpha: 0.6,
  policyAlpha: 0.5,
  evalDotMin: 0.25,
  evalDotMax: 0.5,
  score: "#4db3e6",
  winrate: "#1acc1a",
  pointLoss: "#cccc1a",
  engine: { dead: "#cc0000", busy: "#e6661a", ready: "#1e9600", pondering: "#cccc1a" },
};

/**
 * The evaluation colors of a palette (trainer/theme), the worst class first: a theme file that gives its own replaces
 * the normal ones while it is the theme (src/state/themes.ts).
 */
export function evalPalette(theme: string, uiTheme?: string): string[] {
  if (theme === "theme:normal" || !EVAL_COLORS[theme]) {
    const s = useStore.getState();
    const custom = customTheme(uiTheme ?? s.config.ui.appearance.theme, s.themes.list);
    if (custom?.eval) return custom.eval;
  }
  return EVAL_COLORS[theme] ?? EVAL_COLORS["theme:normal"];
}

export function evalColor(
  pointsLost: number,
  thresholds: number[],
  theme: string,
  showClass?: boolean[],
): string | null {
  const i = evaluationClass(pointsLost, thresholds);
  if (showClass && !showClass[i]) return null;
  return evalPalette(theme)[i];
}

// ---------------------------------------------------------------- appearance (Settings → Appearance)
export { BOARD_STYLES, STONE_MARKS, STONE_STYLES, TERRITORY_STYLES, UI_THEMES };

/**
 * The appearance settings, with unknown values (from a hand-edited config) replaced by the defaults. A theme file's
 * id stays, loaded or not (yet).
 */
export function appearanceOf(a: Partial<AppearanceSettings> | undefined): AppearanceSettings {
  const pick = <T extends string>(v: T | undefined, options: readonly T[]): T =>
    v && options.includes(v) ? v : options[0];
  const theme = a?.theme;
  return {
    theme: typeof theme === "string" && /^custom:./.test(theme) ? theme : pick(theme, UI_THEMES),
    board: a?.board === "theme" ? "theme" : pick(a?.board, BOARD_STYLES),
    stones: a?.stones === "theme" ? "theme" : pick(a?.stones, STONE_STYLES),
    territory: pick(a?.territory, TERRITORY_STYLES),
    stoneMarks: pick(a?.stoneMarks, STONE_MARKS),
  };
}

/**
 * The appearance settings with the pictures of the theme file chosen, if any: of the board, and of the stones, which
 * are `stoneSize` cells wide. Without them (the theme is not loaded, or has none any more), "theme" is the classic style.
 */
export function boardLook(a: Partial<AppearanceSettings> | undefined, themes: CustomTheme[]) {
  const appearance = appearanceOf(a);
  const custom = customTheme(appearance.theme, themes);
  const images = custom?.images;
  const boardPicture = (appearance.board === "theme" && images?.board) || null;
  const stonePictures =
    appearance.stones === "theme" && images?.black && images.white ? { B: images.black, W: images.white } : null;
  return {
    ...appearance,
    board: appearance.board === "theme" && !boardPicture ? BOARD_STYLES[0] : appearance.board,
    stones: appearance.stones === "theme" && !stonePictures ? STONE_STYLES[0] : appearance.stones,
    boardPicture,
    stonePictures,
    stoneSize: custom?.stoneSize ?? 1,
  };
}

/** The color tokens a theme file set on the root element, to take away when another theme is chosen. */
let themeTokens: string[] = [];

/**
 * Apply the UI theme and board style: styles.css picks its colors by these attributes of the root element, and a
 * theme file's colors go on it as well, over those of the built-in theme it starts from (dark until it is loaded).
 */
export function useAppearance() {
  const appearance = useStore((s) => s.config.ui.appearance);
  const themes = useStore((s) => s.themes.list);
  useEffect(() => {
    const { theme, board, stones } = boardLook(appearance, themes);
    const { base, colors } = themeStyle(theme, themes);
    const root = document.documentElement;
    root.dataset.theme = base;
    root.dataset.board = board;
    root.dataset.stones = stones;
    for (const token of themeTokens) root.style.removeProperty(`--${token}`);
    themeTokens = Object.keys(colors);
    for (const [token, color] of Object.entries(colors)) root.style.setProperty(`--${token}`, color);
    const custom = customTheme(theme, themes);
    void applyThemeFont(custom?.font, custom?.file ?? "");
  }, [appearance, themes]);
}

/** The family of a theme file's font, which styles.css puts before its own through --theme-font. */
export const THEME_FONT = "Katraineo Theme";

/** The font of the theme file chosen, as the web view has it. */
let themeFont: { url: string; face: FontFace } | null = null;

/** Make `url` (a theme's font, as a data: URL) the font of the app, or none. */
async function applyThemeFont(url: string | undefined, file: string) {
  if (themeFont?.url === url) return;
  const root = document.documentElement;
  if (themeFont) document.fonts.delete(themeFont.face);
  themeFont = null;
  root.style.removeProperty("--theme-font");
  const bytes = url ? fontBytes(url) : null;
  if (!url || !bytes || typeof FontFace === "undefined") return;
  const face = new FontFace(THEME_FONT, bytes.buffer as ArrayBuffer);
  themeFont = { url, face };
  try {
    await face.load();
    if (themeFont?.face !== face) return; // another theme was chosen meanwhile
    document.fonts.add(face);
    root.style.setProperty("--theme-font", `"${THEME_FONT}",`);
  } catch (e) {
    if (themeFont?.face === face) themeFont = null;
    log(`Theme ${file}: font: ${e instanceof Error ? e.message : String(e)}`, "error");
  }
}

/**
 * The built-in theme styles.css starts from, and the color tokens to set over it: those of the theme file chosen;
 * dark and none while it is not loaded.
 */
export function themeStyle(
  theme: AppearanceSettings["theme"],
  themes: CustomTheme[],
): { base: string; colors: Record<string, string> } {
  if (!theme.startsWith("custom:")) return { base: theme, colors: {} };
  const custom = customTheme(theme, themes);
  return custom ? { base: custom.base, colors: custom.colors } : { base: "dark", colors: {} };
}
