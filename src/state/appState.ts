// The application state (a zustand store) and the few helpers every controller module needs: logging, the status bar
// and refresh(). The controller logic lives in the other modules of src/state; src/state/store.ts re-exports them all.

import { create } from "zustand";
import { MODE_PLAY, type Player, type UiMode } from "../core/constants";
import type { LogLevel } from "../core/engine";
import type { Game, StatusLevel } from "../core/game";
import type { Deck } from "../core/deck";
import type { Library } from "../core/library";
import type { ThemeFile } from "../core/themeFile";
import { parseSavedConfig, type AppConfig, type PlayerSetup } from "./config";
import type { UpdateInfo, UpdateProgress } from "./platform";

export interface Status {
  message: string;
  level: StatusLevel;
}

export interface LogEntry {
  message: string;
  level: LogLevel;
}

export type DialogKind =
  | null
  | "newgame"
  | "settings"
  | "ai"
  | "log"
  | "timer"
  | "tsumego"
  | "report"
  | "reanalyze"
  | "update"
  | "unsaved"
  | "recovery"
  | "engine"
  | "shortcuts"
  | "importurl"
  | "gotomove"
  | "find"
  | "batch"
  | "progress"
  | "deck"
  | "contribute";

export type InfoTab = "info" | "details" | "notes" | "human";

/** Analyzing a folder of games (src/state/library.ts). */
export interface BatchProgress {
  running: boolean;
  /** game records found */
  total: number;
  /** of them, analyzed or left out so far */
  done: number;
  analyzed: number;
  /** left out: in the library already */
  skipped: number;
  /** "name: what went wrong" */
  failed: string[];
  /** the record being analyzed, and how many of its positions are (the OGS account looked at, while listing) */
  current: string | null;
  positions: [number, number];
  /**
   * what is being done: listing the new games of an OGS account, analyzing the positions of a record, or asking the
   * human-like model about them for its rank
   */
  stage?: "listing" | "analysis" | "ranks";
}

/**
 * An open game (src/state/tabs.ts). The active tab's game, dirty flag, mode and players are the store's and the
 * config's; its entry here is only brought up to date when another tab becomes active.
 */
export interface GameTab {
  id: number;
  game: Game;
  dirty: boolean;
  mode: UiMode;
  players: Record<Player, PlayerSetup>;
  /** how the board is turned */
  rotation: Rotation;
  /** when it was last the active tab (performance.now()), to close the one unused longest when there are too many */
  lastActive: number;
}

/** Quarter turns clockwise. */
export type Rotation = 0 | 1 | 2 | 3;

/** Focus modes (~ / F12): 0 shows everything, 1 hides the side panels, 2 shows only the board. */
export type FocusMode = 0 | 1 | 2;

/** A theme file that was loaded: from the themes folder, or imported in Settings (src/state/themes.ts). */
export interface CustomTheme extends ThemeFile {
  /** the theme's id in the settings: "custom:" and this */
  id: string;
  source: "folder" | "imported";
  /** the name of its file */
  file: string;
}

/** Contributing to KataGo's distributed training (src/state/contribute.ts). */
export interface ContributeStatus {
  /** KataGo is starting (connecting, downloading a network), playing, paused, or stopping */
  phase: "starting" | "running" | "paused" | "finishing" | "stopping";
  /** what KataGo said last, shown until its games come */
  message: string;
  /** games uploaded */
  uploaded: number;
  movesPerMinute: number;
  visitsPerSecond: number;
  /** games left to show, other than the one shown */
  waiting: number;
  /** the game shown: its id, the move shown, and its result once KataGo has finished it */
  shown: { id: string; move: number; result: string | null } | null;
  /** the tab that shows the games, while it is open */
  tabId: number | null;
}

/** What a click on the board does while editing the position (see state/setup.ts). */
export type SetupTool = "B" | "W" | "AE" | "TR" | "SQ" | "CR" | "MA" | "letters" | "numbers";

/** Updates of the app itself: `checking` and `latest` only follow a check from the menu. */
export interface UpdateState {
  phase: "idle" | "checking" | "latest" | "available" | "installing" | "error";
  currentVersion: string;
  info: UpdateInfo | null;
  progress: UpdateProgress | null;
  error: string | null;
}

/** What the clock shows: main time, or the current byo-yomi period and the periods left. */
export interface TimerState {
  paused: boolean;
  /** seconds left, of main time or of the current period */
  remaining: number;
  /** byo-yomi periods left, or null during main time */
  periods: number | null;
  /** the player on the clock is an AI */
  ai: boolean;
}

export interface State {
  ready: boolean;
  config: AppConfig;
  game: Game | null;
  /** Incremented whenever the (mutable) game tree or analysis changes. */
  tick: number;
  mode: UiMode;
  pondering: boolean;
  aiThinking: boolean;
  status: Status | null;
  logs: LogEntry[];
  dialog: DialogKind;
  /** Loaded UI language; the app re-renders fully when it changes. */
  lang: string;
  timer: TimerState;
  /** Dragging on the board selects a region of interest (key g) instead of playing. */
  selectingRegion: boolean;
  showCoords: boolean;
  /** How the board of the active game is turned on the screen: quarter turns clockwise (src/ui/boardView.ts). */
  rotation: Rotation;
  update: UpdateState;
  /** True when the active game has edits (moves, branches, notes) since last save or load. */
  dirty: boolean;
  /** SGF recovered from a previous session's autosave, waiting for user confirmation. */
  recoverySgf: string | null;
  focusMode: FocusMode;
  /** The tool of the position editor, or null when not editing. */
  setupTool: SetupTool | null;
  /** New game records found in the watched folder, newest first, not opened or dismissed yet. */
  watchedFiles: string[];
  /** The tab of the info panel: the comment, its details, the notes, or the comparison with human players. */
  infoTab: InfoTab;
  /** The open games, in the order of their tabs. */
  tabs: GameTab[];
  /** The id of the active tab. */
  activeTab: number;
  /** Analyzing a folder of games: under way, or how the last run went. */
  batch: BatchProgress | null;
  /** The analyzed games, once loaded (src/state/library.ts). */
  library: Library | null;
  /** The mistake deck, once loaded (src/state/deck.ts). */
  deck: Deck | null;
  /** The theme files loaded, and the folder they come from on the desktop (src/state/themes.ts). */
  themes: { list: CustomTheme[]; folder: string | null };
  /** Contributing to KataGo's distributed training, while it runs. */
  contribute: ContributeStatus | null;
  /** The moves are being replayed on their own (src/state/replay.ts). */
  replaying: boolean;
  /** Setting up KataGo's human-like model from the players panel (src/state/humanModel.ts), while it runs. */
  humanModelSetup: { received: number; total: number | null } | null;
}

export const useStore = create<State>(() => ({
  ready: false,
  config: parseSavedConfig(null),
  game: null,
  tick: 0,
  mode: MODE_PLAY,
  pondering: false,
  aiThinking: false,
  status: null,
  logs: [],
  dialog: null,
  lang: "en",
  timer: { paused: true, remaining: 30, periods: 5, ai: false },
  selectingRegion: false,
  showCoords: true,
  rotation: 0,
  update: { phase: "idle", currentVersion: "", info: null, progress: null, error: null },
  dirty: false,
  recoverySgf: null,
  focusMode: 0,
  setupTool: null,
  watchedFiles: [],
  infoTab: "info",
  tabs: [],
  activeTab: 0,
  batch: null,
  humanModelSetup: null,
  replaying: false,
  library: null,
  deck: null,
  themes: { list: [], folder: null },
  contribute: null,
}));

export const get = useStore.getState;
export const set = useStore.setState;

// ---------------------------------------------------------------- logging & refresh
export function log(message: string, level: LogLevel = "info") {
  if (level === "error") console.error(message);
  // the debug level: 0 keeps neither, 1 the queries sent to KataGo, 2 also KataGo's answers
  const debugLevel = get().config.general.debug_level;
  if ((level === "debug" && debugLevel < 1) || (level === "trace" && debugLevel < 2)) return;
  set((s) => ({ logs: [...s.logs.slice(-499), { message, level }] }));
}

/** The AI / teaching / pondering logic that runs after changes; state/trainer.ts sets it. */
let updateLogic: () => void = () => {};
export function setUpdateLogic(logic: () => void) {
  updateLogic = logic;
}

let renderScheduled = false;
let updateScheduled = false;
/**
 * Re-render (at most once per frame) and run the AI / teaching / pondering logic (at most about as often).
 * The logic runs on a timer of its own: web views pause animation frames while the window is minimized or hidden,
 * and AI moves must go on then.
 */
export function refresh() {
  if (!updateScheduled) {
    updateScheduled = true;
    setTimeout(() => {
      updateScheduled = false;
      updateLogic();
    }, 16);
  }
  if (!renderScheduled) {
    renderScheduled = true;
    const render = () => {
      renderScheduled = false;
      set((s) => ({ tick: s.tick + 1 }));
    };
    if (typeof requestAnimationFrame !== "undefined") requestAnimationFrame(render);
    else setTimeout(render, 16);
  }
}

export function setStatus(message: string, level: StatusLevel = "info") {
  set({ status: message ? { message, level } : null });
}
