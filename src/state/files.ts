// Games and files: new games, loading and saving, the clipboard, and keeping unsaved changes safe (the dirty flag,
// autosave, crash recovery and the "save changes?" guard).

import { aiRankEstimation, rankLabel } from "../core/ai";
import {
  MODE_ANALYZE,
  MODE_PLAY,
  PLAYER_AI,
  PLAYER_HUMAN,
  PRIORITY_GAME_ANALYSIS,
  SGF_INTERNAL_COMMENTS_MARKER,
  type Player,
  type UiMode,
} from "../core/constants";
import { Game, type NewGameSettings } from "../core/game";
import type { GameNode } from "../core/gameNode";
import { t, tf } from "../core/i18n";
import { mergeGame, MergeError } from "../core/merge";
import { gameRecordLink, type GameRecordLink } from "../core/onlineGames";
import { parseGameFile, parseSgf, writeSgf } from "../core/sgf";
import { get, log, refresh, set, setStatus } from "./appState";
import { recordRecentFile, rememberPlayerTypes, restorePlayerTypes, updateConfig } from "./configState";
import { getEngine, host } from "./engineState";
import { platform } from "./platform";
import { quizOf } from "./quiz";
import { anyUnsaved, currentTabs, resolveAllUnsaved, showGame, stashActiveTab, switchTab, tabWithFile } from "./tabs";
import { openDialog } from "./uiState";

// ---------------------------------------------------------------- dirty tracking, autosave & unsaved guard
let autosaveTimer: ReturnType<typeof setTimeout> | null = null;
let pendingUnsavedAction: (() => void | Promise<void>) | null = null;

export function syncWindowTitle(game = get().game, dirty = get().dirty) {
  const file = game?.sgfFilename ? (game.sgfFilename.split(/[\\/]/).pop() ?? null) : null;
  const title = `${dirty ? "• " : ""}${file ? `${file} — ` : ""}Katraineo`;
  if (typeof document !== "undefined") document.title = title;
  void platform.setWindowTitle?.(title)?.catch(() => {});
}

function clearAutosaveTimer() {
  if (autosaveTimer !== null) {
    clearTimeout(autosaveTimer);
    autosaveTimer = null;
  }
}

/** A game in an autosave: its SGF, and the file and name it had. */
export interface AutosavedGame {
  sgf: string;
  path: string | null;
  title: string | null;
}

/** The games of an autosave: a list of them, or (from before tabs) one SGF. */
export function readAutosave(text: string): AutosavedGame[] {
  const trimmed = text.trim();
  if (trimmed.startsWith("{")) {
    try {
      const saved = JSON.parse(trimmed) as { games?: AutosavedGame[] };
      if (Array.isArray(saved.games)) return saved.games.filter((g) => typeof g?.sgf === "string");
    } catch {
      /* not a list of games after all */
    }
  }
  return trimmed ? [{ sgf: text, path: null, title: null }] : [];
}

/** Write the games with unsaved changes to the autosave, or remove it when there are none. */
export async function syncAutosave() {
  clearAutosaveTimer();
  if (get().recoverySgf !== null) return; // the autosave of the last session is still on offer
  const games: AutosavedGame[] = currentTabs()
    .filter((tab) => tab.dirty)
    .map(({ game }) => ({ sgf: writeSgf(game.root), path: game.sgfFilename, title: game.title }));
  try {
    if (games.length) await platform.saveAutosave?.(JSON.stringify({ katraineo: "autosave", games }));
    else await platform.clearAutosave?.();
  } catch (e) {
    log(`Autosave failed: ${e}`, "debug");
  }
}

function scheduleAutosave() {
  clearAutosaveTimer();
  autosaveTimer = setTimeout(() => void syncAutosave(), 1500);
}

/** Flush any pending debounced autosave immediately (e.g. for tests). */
export async function flushAutosave() {
  await syncAutosave();
}

/** The game has changed since it was last saved or loaded. */
export function markDirty() {
  if (quizOf(get().game)) return; // a position of the mistake deck is not a record to save
  if (!get().dirty) set({ dirty: true });
  syncWindowTitle(get().game, true);
  scheduleAutosave();
}

export function guardUnsaved(action: () => void | Promise<void>) {
  if (!get().dirty) {
    void action();
    return;
  }
  pendingUnsavedAction = action;
  openDialog("unsaved");
}

export async function resolveUnsaved(choice: "save" | "discard" | "cancel") {
  const action = pendingUnsavedAction;
  if (choice === "cancel") {
    pendingUnsavedAction = null;
    openDialog(null);
    return;
  }
  if (choice === "save") {
    const saved = await saveGame(false);
    if (!saved) return;
  } else {
    set({ dirty: false });
    await syncAutosave();
    syncWindowTitle(get().game, false);
  }
  pendingUnsavedAction = null;
  openDialog(null);
  if (action) await action();
}

/** Open the games of the last session's autosave, each in a tab, with their changes still unsaved. */
export function recoverAutosave() {
  const text = get().recoverySgf;
  set({ recoverySgf: null, dialog: null });
  if (!text) return;
  for (const saved of readAutosave(text)) {
    loadGameFromString(saved.sgf, saved.path ?? "autosave.sgf", saved.path);
    const game = get().game;
    if (game && !game.sgfFilename) game.title = saved.title;
    markDirty();
  }
  void syncAutosave();
}

export function discardAutosave() {
  set({ recoverySgf: null, dialog: null });
  void syncAutosave();
}

/**
 * Called when the OS requests closing the main window; returns true to defer closing while asking about the unsaved
 * changes of each game.
 */
export function requestWindowClose(): boolean {
  if (!anyUnsaved()) {
    void syncAutosave();
    return false;
  }
  resolveAllUnsaved(async () => {
    clearAutosaveTimer();
    await platform.clearAutosave?.().catch(() => {});
    await platform.closeWindow?.();
  });
  return true;
}

// ---------------------------------------------------------------- new games & loading
/** Show a new or opened game: in a tab of its own, unless the active tab has nothing in it yet (see tabs.ts). */
function startGame(game: Game, mode: UiMode, opts: { newTab?: boolean } = {}) {
  showGame(game, mode, opts);
  void syncAutosave();
}

export function newGame(settings?: NewGameSettings, opts: { fromConfig?: boolean; newTab?: boolean } = {}) {
  stashActiveTab();
  restorePlayerTypes();
  const cfg = get().config;
  const s: NewGameSettings = settings ?? {
    size: String(cfg.game.size),
    komi: cfg.game.komi,
    handicap: cfg.game.handicap,
    rules: cfg.game.rules,
  };
  if (settings && !opts.fromConfig) {
    updateConfig((c) => {
      c.game.size = settings.size;
      c.game.komi = settings.komi;
      c.game.handicap = settings.handicap;
      c.game.rules = settings.rules;
    });
  }
  const engine = getEngine();
  engine?.focusGame();
  // not when the app starts: KataGo has just started, with nothing in its cache
  if (get().config.game.clear_cache && !opts.fromConfig) engine?.clearCache();
  startGame(new Game(host, engine, { newGame: s, analyzeFast: true }), MODE_PLAY, { newTab: opts.newTab });
}

/** A new game: in a tab of its own, so nothing is at risk. */
export function requestNewGame(settings?: NewGameSettings) {
  newGame(settings);
}

/** Open a game file, or show its tab if it is open already. */
export function requestOpenGamePath(path: string) {
  const open = tabWithFile(path);
  if (open) switchTab(open.id);
  else void openGamePath(path);
}

export function requestFileDrop(file: { contents: string; name: string; path: string | null }) {
  const open = file.path ? tabWithFile(file.path) : undefined;
  if (open) switchTab(open.id);
  else loadGameFromString(file.contents, file.name, file.path);
}

/** Loaded games (from files, the clipboard or links) are reviewed by humans, until the next new game. */
function reviewWithHumans() {
  rememberPlayerTypes();
  updateConfig((c) => {
    c.ui.players.B.type = PLAYER_HUMAN;
    c.ui.players.W.type = PLAYER_HUMAN;
  });
}

export function loadGameFromString(contents: string, filename: string, path: string | null) {
  try {
    const tree = parseGameFile(contents, filename);
    stashActiveTab();
    const engine = getEngine();
    engine?.focusGame();
    const cfg = get().config;
    const game = new Game(host, engine, {
      moveTree: tree,
      sgfFilename: path,
      analyzeFast: cfg.general.load_fast_analysis,
    });
    if (!cfg.general.load_sgf_rewind) game.redo(9999);
    reviewWithHumans();
    if (path) recordRecentFile(path);
    startGame(game, MODE_ANALYZE);
    setStatus(`${filename}`, "info");
  } catch (e) {
    setStatus(tf("Failed to load SGF", { error: String(e) }), "error");
  }
}

/**
 * The text or link that another app shared with this one, of the URI the platform gives for it; null for a file, of
 * which it is the path or the URI.
 */
function sharedText(uri: string): string | null {
  if (/^https?:/i.test(uri)) return uri;
  const text = /^data:text\/plain[^,]*,([^]*)$/i.exec(uri)?.[1];
  if (text === undefined) return null;
  try {
    return decodeURIComponent(text);
  } catch {
    return text; // with a % of its own
  }
}

/** Open a game record by its path, or what another app shared with this one. */
export async function openGamePath(path: string) {
  const text = sharedText(path);
  if (text !== null) {
    if (gameRecordLink(text) || text.trimStart().startsWith("(")) await openText(text);
    else setStatus(tf("import:not-shared", { contents: text.trim().slice(0, 50) }), "error");
    return;
  }
  try {
    const file = await platform.readGameFile(path);
    loadGameFromString(file.contents, file.name, file.path);
  } catch (e) {
    setStatus(tf("Failed to load SGF", { error: String(e) }), "error");
  }
}

export async function loadGame() {
  try {
    const file = await platform.openGameFile();
    if (file) requestFileDrop(file);
  } catch (e) {
    setStatus(tf("Failed to load SGF", { error: String(e) }), "error");
  }
}

/**
 * Merge another record of the game (a file the user picks) into the game on screen: its other moves become branches,
 * with their comments and saved analysis; the new positions are analyzed as a loaded game's are.
 */
export async function mergeGameFile() {
  const game = get().game;
  if (!game || quizOf(game)) return;
  try {
    const file = await platform.openGameFile();
    if (!file || get().game !== game) return;
    const { added, notes } = mergeGame(game.root, parseGameFile(file.contents, file.name));
    const analyzeFast = get().config.general.load_fast_analysis;
    for (const node of added)
      if (!node.analysisFromSgf || !node.loadAnalysis())
        game.analyze(node, { priority: PRIORITY_GAME_ANALYSIS, analyzeFast });
    if (added.length || notes) markDirty();
    setStatus(tf("merge:done", { file: file.name, positions: added.length, comments: notes }), "info");
  } catch (e) {
    const reason = !(e instanceof MergeError) ? String(e) : e.reason === "size" ? t("merge:size") : t("merge:setup");
    setStatus(tf("merge:failed", { error: reason }), "error");
  }
  refresh();
}

// ---------------------------------------------------------------- saving
function playerName(p: Player): string | null {
  const setup = get().config.ui.players[p];
  if (setup.type !== PLAYER_AI) return null;
  return `${t(PLAYER_AI)} (${t(setup.strategy)})${SGF_INTERNAL_COMMENTS_MARKER}`;
}

/** The game as SGF, with its players, for a file. */
function gameFile(game: Game): string {
  const { config } = get();
  game.updateRootProperties({ B: playerName("B"), W: playerName("W") });
  for (const p of ["B", "W"] as Player[]) {
    const setup = config.ui.players[p];
    if (setup.type === PLAYER_AI && !game.externalGame && game.hasAutomaticName(p)) {
      game.root.setProperty(`${p}R`, rankLabel(aiRankEstimation(setup.strategy, config.ai[setup.strategy] ?? {})));
    }
  }
  const showDotsFor = {
    B: config.trainer.eval_show_ai || config.ui.players.B.type === PLAYER_HUMAN,
    W: config.trainer.eval_show_ai || config.ui.players.W.type === PLAYER_HUMAN,
  };
  return game.toSgf(config.trainer, showDotsFor);
}

/** Give the game to another app (a chat, a mail), as a file: a copy, so it still has to be saved. */
export async function shareGame() {
  const { game } = get();
  if (!game) return;
  try {
    await platform.shareTextFile?.(gameFile(game), game.generateFilename());
  } catch (e) {
    setStatus(tf("share:failed", { error: String(e) }), "error");
  }
}

export async function saveGame(saveAs = false): Promise<boolean> {
  const { game } = get();
  if (!game) return false;
  try {
    const path = await platform.saveTextFile(gameFile(game), game.generateFilename(), saveAs ? null : game.sgfFilename);
    if (path) {
      game.sgfFilename = platform.isDesktop ? path : null;
      if (platform.isDesktop) recordRecentFile(path);
      set({ dirty: false });
      await syncAutosave();
      syncWindowTitle(game, false);
      setStatus(tf("sgf written", { file_name: path }), "info");
      return true;
    }
    return false;
  } catch (e) {
    setStatus(tf("Saving failed", { error: String(e) }), "error");
    return false;
  }
}

// ---------------------------------------------------------------- clipboard
export async function copySgf() {
  const game = get().game;
  if (!game) return;
  try {
    await platform.writeClipboard(writeSgf(game.root));
    setStatus(t("Copied SGF to clipboard."), "info");
  } catch (e) {
    setStatus(String(e), "error");
  }
}

export async function pasteSgf() {
  let text: string;
  try {
    text = (await platform.readClipboard()) ?? "";
  } catch (e) {
    setStatus(String(e), "error");
    return;
  }
  if (!text.trim()) {
    setStatus(t("clipboard empty"), "info");
    return;
  }
  await openText(text);
}

/** Open an SGF, or the game record behind a link. */
async function openText(text: string) {
  const link = gameRecordLink(text);
  if (link) await importFromLink(text, link);
  else importSgf(text, null);
}

/** Download and open the game record behind a link: an SGF file, or a game or review on OGS. */
export async function importUrl(text: string): Promise<boolean> {
  const link = gameRecordLink(text);
  if (!link) {
    setStatus(tf("import:not-a-link", { contents: text.trim().slice(0, 50) }), "error");
    return false;
  }
  return importFromLink(text, link);
}

/** Canonical page URL for a downloaded game record (e.g. OGS game page rather than its API SGF endpoint). */
function canonicalSourceUrl(url: string): string {
  const m = /^https?:\/\/online-go\.com\/api\/v1\/(games|reviews)\/(\d+)\/sgf$/i.exec(url);
  if (m) return `https://online-go.com/${m[1] === "games" ? "game" : "review"}/${m[2]}`;
  return url;
}

async function importFromLink(text: string, link: GameRecordLink): Promise<boolean> {
  log(`Recognized url: ${link.url}`, "info");
  setStatus(tf("import:downloading", { name: link.name }), "info");
  let sgf: string;
  try {
    sgf = await platform.fetchText(link.url);
  } catch (e) {
    setStatus(tf("Failed to import from clipboard", { error: String(e), contents: text.trim().slice(0, 50) }), "error");
    return false;
  }
  return importSgf(sgf, link.name, canonicalSourceUrl(link.url));
}

/** Open a game record from the clipboard or a download (`name` for a download). */
function importSgf(text: string, name: string | null, sourceUrl: string | null = null): boolean {
  let tree: GameNode;
  try {
    tree = parseSgf(text);
  } catch (e) {
    setStatus(tf("Failed to import from clipboard", { error: String(e), contents: text.slice(0, 50) }), "error");
    return false;
  }
  stashActiveTab();
  const engine = getEngine();
  engine?.focusGame();
  const game = new Game(host, engine, { moveTree: tree, analyzeFast: true });
  game.title = name;
  game.sourceUrl = sourceUrl;
  game.redo(9999);
  reviewWithHumans();
  startGame(game, MODE_ANALYZE);
  if (name) setStatus(tf("import:done", { name }), "info");
  log(name ? `Imported ${name}.` : "Imported game from clipboard.", "info");
  return true;
}
