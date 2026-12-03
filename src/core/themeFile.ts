// Theme files (THEMES.md): JSON that names a theme and changes the colors of the app, the board and the evaluation
// of the moves, and may choose a board and stone style. Everything in one is checked: what is not understood, or not
// a color, is left out with a warning, and the rest of the theme still applies.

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

const KNOWN_KEYS = new Set(["name", "base", ...STYLE_KEYS, "colors", "eval", "description", "author"]);
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/**
 * Read a theme file. `fallbackName` names a theme without a name (its file name); `styles` are the styles there
 * are. Throws when the text is no theme at all: not JSON, or not a JSON object.
 */
export function parseThemeFile(text: string, fallbackName: string, styles: ThemeStyles): ParsedTheme {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch (e) {
    throw new Error(`not JSON: ${e instanceof Error ? e.message : String(e)}`);
  }
  if (!isObject(json)) throw new Error("not a JSON object");
  const warnings: string[] = [];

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
