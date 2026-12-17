// User configuration. Defaults are KaTrain's config.json (src/state/defaults.json), so configs stay compatible.

import packagedConfig from "./defaults.json";
import type { AiSettings } from "../core/ai";
import type { EngineSettings } from "../core/engine";
import type { TrainerSettings } from "../core/game";

export interface AnalysisToggles {
  show_children: boolean;
  eval: boolean;
  hints: boolean;
  policy: boolean;
  ownership: boolean;
  /** what players of `ui.human_rank` would play (KataGo's human-like model) */
  human: boolean;
}

export interface PlayerSetup {
  type: string;
  strategy: string;
  /** human players: "game:normal" or "game:teach" */
  subtype: string;
}

export interface TimerSettings {
  /** minutes */
  main_time: number;
  /** seconds per byo-yomi period */
  byo_length: number;
  byo_periods: number;
  /** seconds a move must take at least in byo-yomi (0 = off) */
  minimal_use: number;
  sound: boolean;
}

/** How the app looks (Settings → Appearance). */
export const UI_THEMES = ["dark", "light", "system"] as const;
export const BOARD_STYLES = ["classic", "wood", "light", "gray"] as const;
export const STONE_STYLES = ["classic", "slate-shell", "flat"] as const;
/** How the expected territory is drawn, and which stones are marked with whose they are (src/ui/territory.ts). */
export const TERRITORY_STYLES = ["blended", "shaded", "marks", "blocks"] as const;
export const STONE_MARKS = ["weak", "all", "none"] as const;

export interface AppearanceSettings {
  /**
   * the UI colors: KaTrain's dark blue, light, whichever of the two the system prefers, or a theme file's
   * ("custom:" and its id, src/state/themes.ts)
   */
  theme: (typeof UI_THEMES)[number] | `custom:${string}`;
  /** "theme": the picture the theme file brings */
  board: (typeof BOARD_STYLES)[number] | "theme";
  stones: (typeof STONE_STYLES)[number] | "theme";
  territory: (typeof TERRITORY_STYLES)[number];
  stoneMarks: (typeof STONE_MARKS)[number];
}

export interface AppConfig {
  engine: EngineSettings;
  timer: TimerSettings;
  game: {
    size: string;
    komi: number;
    handicap: number;
    rules: string;
    /** clear KataGo's cache when a new game starts, so that the AI does not replay the last game */
    clear_cache: boolean;
    setup_move: number;
    setup_advantage: number;
    /** Set up Position aims at a random score, to be guessed (src/state/scoreGuess.ts) */
    setup_random: boolean;
  };
  trainer: TrainerSettings & { show_move_numbers: boolean; lock_ai: boolean };
  ai: Record<string, AiSettings>;
  general: {
    lang: string;
    sgf_load: string;
    sgf_save: string;
    load_fast_analysis: boolean;
    load_sgf_rewind: boolean;
    anim_pv_time: number;
    /** seconds between two moves when replaying a game (src/state/replay.ts) */
    replay_seconds: number;
    anim_pv_moves: number;
    debug_level: number;
    check_for_updates: boolean;
    recent_files: string[];
    /** a folder to watch for new game records (src/state/watch.ts), or "" */
    watch_folder: string;
    /** on a touch screen, the first tap on a point shows the stone (or the variation) and a second one plays it */
    touch_confirm: boolean;
  };
  ui: {
    play: AnalysisToggles;
    analyze: AnalysisToggles;
    /** the graph's series: the point loss bars are off unless asked for */
    graph: { score: boolean; winrate: boolean; pointloss: boolean };
    players: { B: PlayerSetup; W: PlayerSetup };
    appearance: AppearanceSettings;
    /** the rank to compare moves with, e.g. "5k" (src/core/humanReview.ts) */
    human_rank: string;
  };
  /**
   * contributing to KataGo's distributed training (src/state/contribute.ts), with KaTrain's keys; the password is in
   * the system's keychain, never here
   */
  contribute: ContributeSettings;
  /** keyboard shortcuts that differ from the defaults: action id → key combinations (src/ui/shortcuts.ts) */
  shortcuts: Record<string, string[]>;
}

export interface ContributeSettings {
  /** the katagotraining.org account */
  username: string;
  /** games KataGo plays at once */
  maxgames: number;
  /** seconds a move of the game shown stays on screen */
  movespeed: number;
  /** KataGo gives the territory of each position (a little slower) */
  ownership: boolean;
  /** save the finished games as SGF, in `savepath` */
  savesgf: boolean;
  savepath: string;
}

export function defaultConfig(): AppConfig {
  const p = structuredClone(packagedConfig) as unknown as Record<string, any>;
  return {
    engine: p.engine,
    timer: p.timer,
    game: p.game,
    trainer: p.trainer,
    ai: p.ai,
    general: p.general,
    ui: {
      play: { ...p.ui_state.play.analysis_controls, human: false },
      analyze: { ...p.ui_state.analyze.analysis_controls, human: false },
      graph: { score: true, winrate: true, pointloss: false },
      players: {
        B: { type: "player:human", strategy: "ai:p:rank", subtype: "game:normal" },
        W: { type: "player:ai", strategy: "ai:p:rank", subtype: "game:normal" },
      },
      appearance: {
        theme: "dark",
        board: "classic",
        stones: "classic",
        territory: "blended",
        stoneMarks: "weak",
      },
      human_rank: "5k",
    },
    contribute: { username: "", maxgames: 6, movespeed: 2, ownership: false, savesgf: false, savepath: "" },
    shortcuts: {},
  };
}

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** Deep merge saved values over defaults, ignoring keys that no longer exist and type changes. */
export function mergeConfig<T>(defaults: T, saved: unknown): T {
  if (!isObject(defaults) || !isObject(saved)) return defaults;
  const out: Record<string, unknown> = { ...defaults };
  for (const [k, dv] of Object.entries(defaults)) {
    if (!(k in saved)) continue;
    const sv = saved[k];
    if (isObject(dv)) out[k] = isObject(sv) ? mergeConfig(dv, sv) : dv;
    else if (k === "ai" || dv === null || typeof dv === typeof sv || (Array.isArray(dv) && Array.isArray(sv)))
      out[k] = sv;
  }
  // AI strategy sections are open-ended: those saved are kept as they are, with the settings added since
  if ("ai" in out && isObject(saved.ai)) {
    const ai: Record<string, unknown> = { ...(out.ai as object) };
    for (const [strategy, settings] of Object.entries(saved.ai)) {
      const own = (defaults as Record<string, Record<string, unknown>>).ai?.[strategy];
      ai[strategy] = isObject(own) && isObject(settings) ? { ...own, ...settings } : settings;
    }
    out.ai = ai;
  }
  // so are the changed shortcuts: action id → key combinations
  if ("shortcuts" in out && isObject(saved.shortcuts)) {
    const shortcuts: Record<string, string[]> = {};
    for (const [id, keys] of Object.entries(saved.shortcuts))
      if (Array.isArray(keys) && keys.every((k) => typeof k === "string")) shortcuts[id] = keys;
    out.shortcuts = shortcuts;
  }
  return out as T;
}

export function parseSavedConfig(text: string | null): AppConfig {
  const defaults = defaultConfig();
  if (!text) return defaults;
  try {
    return mergeConfig(defaults, JSON.parse(text));
  } catch {
    return defaults;
  }
}

/** Insert `path` at the front of the recent files list, deduplicated and capped to `limit`. */
export function addRecentFile(list: string[], path: string, limit = 10): string[] {
  const trimmed = path.trim();
  if (!trimmed) return list;
  return [trimmed, ...list.filter((p) => p !== trimmed)].slice(0, limit);
}

/** A saved config with something in it that is not a settings object at all (e.g. a damaged file): none of it applies. */
export function isUnreadableConfig(text: string | null): boolean {
  if (!text?.trim()) return false;
  try {
    const parsed: unknown = JSON.parse(text);
    return !isObject(parsed);
  } catch {
    return true;
  }
}
