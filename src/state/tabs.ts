// Several games open at once, each in a tab. The store's game, dirty flag, mode and rotation, and the player setup in
// the config, are those of the active tab; the other tabs keep theirs in `tabs` (see GameTab). The games in the other
// tabs keep being analyzed in the background, behind the active one: KataGo's queries for them are only dropped when
// a tab is closed or its game replaced.
//
// New and opened games get a tab of their own, unless the active tab has nothing in it yet (a new game without
// moves), which they take over. So opening a game never puts another one at risk, and only closing a tab (or the
// window) asks about unsaved changes.

import { PRIORITY_GAME_ANALYSIS, type UiMode } from "../core/constants";
import type { Game } from "../core/game";
import { t } from "../core/i18n";
import { get, refresh, set, type GameTab } from "./appState";
import { updateConfig } from "./configState";
import { clearStatus, getEngine } from "./engineState";
import { guardUnsaved, newGame, syncAutosave, syncWindowTitle } from "./files";
import { finishSetup } from "./setup";
import { resetTimer } from "./timer";

/** More tabs than this, and opening a game closes the one unused longest that has no unsaved changes. */
export const MAX_TABS = 12;

let nextTabId = 1;

/** What a tab is called: its file, the link it came from, its players, or "New game". */
export function tabTitle(game: Game): string {
  if (game.sgfFilename) return game.sgfFilename.split(/[\\/]/).pop() ?? game.sgfFilename;
  if (game.title) return game.title;
  const [b, w] = [game.root.getProperty("PB"), game.root.getProperty("PW")].map((n) =>
    n && !n.includes("ㅤ") ? n.trim() : "",
  );
  if (b || w) return `${b || "?"} – ${w || "?"}`;
  return t("gametab:new-game");
}

/** The tabs, with the active one brought up to date from the store and the config. */
export function currentTabs(): GameTab[] {
  const s = get();
  return s.tabs.map((tab) =>
    tab.id === s.activeTab && s.game
      ? {
          ...tab,
          game: s.game,
          dirty: s.dirty,
          mode: s.mode,
          rotation: s.rotation,
          players: structuredClone(s.config.ui.players),
        }
      : tab,
  );
}

/** Any open game with unsaved changes. */
export function anyUnsaved(): boolean {
  return currentTabs().some((tab) => tab.dirty);
}

/** The active tab holds nothing yet: a new game without moves, from no file or link, unchanged. */
function activeTabIsEmpty(): boolean {
  const { game, dirty } = get();
  return !game || (!dirty && !game.root.children.length && !game.sgfFilename && !game.title);
}

/** Stop what runs for the active game alone: AI moves, self-play, the position editor, selecting a region. */
function leaveActiveGame() {
  const { game, setupTool } = get();
  if (setupTool) finishSetup();
  if (game) game.active = false;
  set({ selectingRegion: false, pondering: false });
}

/** Show `tab`: its game, dirty flag, mode and players become the store's. */
function show(tab: GameTab) {
  tab.game.active = true;
  set({
    tabs: get().tabs.map((t) => (t.id === tab.id ? { ...tab, lastActive: performance.now() } : t)),
    activeTab: tab.id,
    game: tab.game,
    dirty: tab.dirty,
    mode: tab.mode,
    rotation: tab.rotation,
    setupTool: null,
  });
  if (JSON.stringify(get().config.ui.players) !== JSON.stringify(tab.players))
    updateConfig((c) => void (c.ui.players = structuredClone(tab.players)));
  resetTimer();
  syncWindowTitle();
  clearStatus();
  refresh();
}

/** Analyze what the engine left unanalyzed while the game was in the background (an engine restart, say). */
function resumeAnalysis(game: Game) {
  const engine = getEngine();
  if (!engine?.isAlive) return;
  const pending = engine.pendingNodes();
  for (const node of game.root.nodesInTree)
    if (!node.analysisComplete && !pending.has(node))
      game.analyze(node, { priority: PRIORITY_GAME_ANALYSIS, analyzeFast: true });
}

/**
 * Bring the active tab's entry up to date, before a new game changes the store or the player setup in the config.
 */
export function stashActiveTab() {
  if (get().game) set({ tabs: currentTabs() });
}

/**
 * Show a game that was just made or opened: in the active tab if that has nothing in it yet (unless `newTab`) or if
 * `replace` (the caller made sure it has nothing unsaved), or in a new tab. The active tab was stashed (stashActiveTab)
 * before the player setup was changed for the new game, and the engine was told about the game (focusGame) before it
 * was made, so that its analysis comes first.
 */
export function showGame(
  game: Game,
  mode: UiMode,
  opts: { newTab?: boolean; replace?: boolean; players?: GameTab["players"] } = {},
) {
  const s = get();
  const tabs = s.tabs;
  const players = structuredClone(opts.players ?? s.config.ui.players);
  const tab: GameTab = {
    id: nextTabId++,
    game,
    dirty: false,
    mode,
    players,
    rotation: 0,
    lastActive: performance.now(),
  };
  leaveActiveGame();
  if (s.game && (opts.replace || (!opts.newTab && activeTabIsEmpty()))) {
    getEngine()?.forgetGame(s.game.root);
    set({ tabs: tabs.map((t) => (t.id === s.activeTab ? tab : t)) });
  } else {
    const index = tabs.findIndex((t) => t.id === s.activeTab);
    const next = [...tabs.slice(0, index + 1), tab, ...tabs.slice(index + 1)];
    set({ tabs: tooMany(next, tab) });
  }
  show(tab);
}

/**
 * With too many tabs, without the one unused longest that has no unsaved changes (if there is one), other than the
 * active tab and the one just opened.
 */
function tooMany(tabs: GameTab[], opened: GameTab): GameTab[] {
  if (tabs.length <= MAX_TABS) return tabs;
  const active = get().activeTab;
  const unused = tabs
    .filter((t) => !t.dirty && t.id !== active && t !== opened)
    .sort((a, b) => a.lastActive - b.lastActive)[0];
  if (!unused) return tabs;
  getEngine()?.forgetGame(unused.game.root);
  unused.game.active = false;
  return tabs.filter((t) => t !== unused);
}

/**
 * Put `game` in the tab `id` in place of its game, which is dropped (KataGo's training games, src/state/contribute.ts);
 * shown, when the tab is active. False when there is no such tab.
 */
export function replaceTabGame(id: number, game: Game): boolean {
  const s = get();
  const tab = s.tabs.find((t) => t.id === id);
  if (!tab) return false;
  const old = id === s.activeTab && s.game ? s.game : tab.game;
  const rotation = id === s.activeTab ? s.rotation : tab.rotation;
  const replaced: GameTab = { ...tab, game, dirty: false, rotation };
  if (id === s.activeTab) leaveActiveGame();
  old.active = false;
  getEngine()?.forgetGame(old.root);
  set({ tabs: s.tabs.map((t) => (t.id === id ? replaced : t)) });
  if (id === s.activeTab) show(replaced);
  else game.active = false;
  return true;
}

/** Whether the tab `id` has unsaved changes. */
export function tabIsDirty(id: number): boolean {
  return currentTabs().find((t) => t.id === id)?.dirty ?? false;
}

export function switchTab(id: number) {
  const s = get();
  if (id === s.activeTab) return;
  const tabs = currentTabs();
  const tab = tabs.find((t) => t.id === id);
  if (!tab) return;
  leaveActiveGame();
  set({ tabs });
  getEngine()?.focusGame();
  show(tab);
  resumeAnalysis(tab.game);
}

/** The next tab (or the previous one, with -1), going round. */
export function cycleTab(direction: 1 | -1) {
  const { tabs, activeTab } = get();
  if (tabs.length < 2) return;
  const index = tabs.findIndex((t) => t.id === activeTab);
  switchTab(tabs[(index + direction + tabs.length) % tabs.length].id);
}

/** A new game in a new tab, with the settings of the last one. */
export function newTab() {
  newGame(undefined, { fromConfig: true, newTab: true });
}

/** Close a tab, after asking about its unsaved changes (it becomes the active tab for that). */
export function requestCloseTab(id: number) {
  const tab = currentTabs().find((t) => t.id === id);
  if (!tab) return;
  if (!tab.dirty) return closeTab(id);
  switchTab(id);
  guardUnsaved(() => closeTab(id));
}

/** Close the active tab. */
export function requestCloseActiveTab() {
  requestCloseTab(get().activeTab);
}

function closeTab(id: number) {
  const tabs = currentTabs();
  const index = tabs.findIndex((t) => t.id === id);
  if (index < 0) return;
  const tab = tabs[index];
  const active = id === get().activeTab;
  if (active) leaveActiveGame();
  tab.game.active = false;
  getEngine()?.forgetGame(tab.game.root);
  const rest = tabs.filter((t) => t.id !== id);
  set({ tabs: rest });
  if (!rest.length) {
    set({ game: null, activeTab: 0 });
    newGame(undefined, { fromConfig: true });
  } else if (active) {
    const next = rest[Math.min(index, rest.length - 1)];
    getEngine()?.focusGame();
    show(next);
    resumeAnalysis(next.game);
  }
  void syncAutosave();
}

/**
 * Ask about the unsaved changes of each game in turn (showing it), then run `done`; cancelling stops there. For
 * closing the window.
 */
export function resolveAllUnsaved(done: () => void | Promise<void>) {
  const tabs = currentTabs();
  const tab = tabs.find((t) => t.dirty && t.id === get().activeTab) ?? tabs.find((t) => t.dirty);
  if (!tab) return void done();
  switchTab(tab.id);
  guardUnsaved(() => resolveAllUnsaved(done));
}

/** The tab that has the game of this file open, if any. */
export function tabWithFile(path: string): GameTab | undefined {
  return currentTabs().find((t) => t.game.sgfFilename === path);
}

/** The tab that has the game imported from this link open, if any. */
export function tabWithSourceUrl(url: string): GameTab | undefined {
  return currentTabs().find((t) => t.game.sourceUrl === url);
}
