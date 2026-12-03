// Contributing to KataGo's distributed training (the desktop app): KataGo's contribute command
// (src-tauri/src/contribute.rs) plays training games for katagotraining.org and uploads them, and the games it plays
// are shown in a tab of their own, a move every few seconds (src/core/contribute.ts). The analysis engine is stopped
// meanwhile, as both want the graphics card, and starts again when contributing stops. The password is kept in the
// system's keychain.

import { MODE_ANALYZE, PLAYER_HUMAN } from "../core/constants";
import { ContributeGames, parseContributeLine, type ContributeGame } from "../core/contribute";
import { Game } from "../core/game";
import { t, tf } from "../core/i18n";
import { canContributeWith } from "../core/katagoBuilds";
import { get, log, refresh, set, setStatus, type ContributeStatus } from "./appState";
import { getEngine, host, restartEngine } from "./engineState";
import { platform, type ContributeHandlers } from "./platform";
import { replaceTabGame, showGame, stashActiveTab, switchTab, tabIsDirty } from "./tabs";

/** How often the game shown is moved on, and the numbers updated (ms). */
const TICK_MS = 200;
/** The players of the tab of the games: nobody plays in them, KataGo does. */
const WATCHERS = {
  B: { type: PLAYER_HUMAN, strategy: "ai:p:rank", subtype: "game:normal" },
  W: { type: PLAYER_HUMAN, strategy: "ai:p:rank", subtype: "game:normal" },
};

let games: ContributeGames<Game> | null = null;
let timer: ReturnType<typeof setInterval> | null = null;
/** what the server said when it refused, which stops KataGo */
let serverError: string | null = null;
/** the tab of the games was opened once: when the user closes it, it stays closed until they want it back */
let tabOpened = false;

/** Whether this app can contribute (the desktop app). */
export function canContribute(): boolean {
  return !!platform.contribute;
}

/** Whether the system's keychain has a password for `username`. */
export async function passwordSaved(username: string): Promise<boolean> {
  if (!platform.contribute || !username.trim()) return false;
  try {
    return await platform.contribute.passwordSaved(username.trim());
  } catch (e) {
    log(`Reading the keychain failed: ${e}`, "error");
    return false;
  }
}

/** Remove the password of `username` from the system's keychain. */
export async function forgetPassword(username: string): Promise<void> {
  try {
    await platform.contribute?.forgetPassword(username.trim());
    setStatus(t("contribute:password-forgotten"), "info");
  } catch (e) {
    setStatus(tf("contribute:keychain-failed", { error: String(e) }), "error");
  }
}

/**
 * Start contributing with the account of the settings and `password`, or the one in the keychain (null); with
 * `remember`, the password goes to the keychain first. The analysis engine stops. Whether KataGo started.
 */
export async function startContributing(password: string | null, remember: boolean): Promise<boolean> {
  const api = platform.contribute;
  if (!api || get().contribute) return false;
  const { contribute: settings, engine } = get().config;
  const username = settings.username.trim();
  if (!username) {
    setStatus(t("contribute:no-username"), "error");
    return false;
  }
  if (!canContributeWith(engine.katago)) {
    setStatus(t("contribute:onnx"), "error");
    return false;
  }
  if (password && remember) {
    try {
      await api.savePassword(username, password);
    } catch (e) {
      // contributing works without it; only the next time needs the password again
      log(tf("contribute:keychain-failed", { error: String(e) }), "error");
    }
  }
  serverError = null;
  tabOpened = false;
  games = new ContributeGames<Game>((root, id) => {
    const game = new Game(host, getEngine(), { moveTree: root, analyze: false });
    game.title = tf("contribute:game", { id });
    return game;
  }, settings.maxgames);
  set({
    contribute: {
      phase: "starting",
      message: t("contribute:starting"),
      uploaded: 0,
      movesPerMinute: 0,
      visitsPerSecond: 0,
      waiting: 0,
      shown: null,
      tabId: null,
    },
  });
  await getEngine()?.shutdown();
  // KataGo can be gone (a bad config) before its start is reported
  let exited: Promise<void> | null = null;
  const handlers: ContributeHandlers = {
    onStdout: onLine,
    onStderr: onLine,
    onExit: (code) => void (exited = onExit(code)),
  };
  try {
    const command = await api.start(
      {
        katago: engine.katago,
        username,
        password: password || null,
        maxGames: settings.maxgames,
        ownership: settings.ownership,
      },
      handlers,
    );
    log(`Contributing to KataGo's training with ${command.join(" ")}`, "info");
  } catch (e) {
    await stopped();
    setStatus(tf("contribute:failed", { error: e instanceof Error ? e.message : String(e) }), "error");
    return false;
  }
  if (exited) {
    await exited;
    return false;
  }
  timer ??= setInterval(tick, TICK_MS);
  return true;
}

/** Pause KataGo's games, or go on with them. */
export async function togglePause(): Promise<void> {
  const status = get().contribute;
  if (!status || (status.phase !== "running" && status.phase !== "paused")) return;
  const paused = status.phase === "paused";
  try {
    await platform.contribute?.send(paused ? "resume" : "pause");
    update({ phase: paused ? "running" : "paused" });
  } catch (e) {
    log(`Pausing contributing failed: ${e}`, "error");
  }
}

/** Stop once the games under way are finished and uploaded. */
export async function finishContributing(): Promise<void> {
  const status = get().contribute;
  if (!status || status.phase === "stopping" || status.phase === "finishing") return;
  try {
    // KataGo only finishes the games once it goes on with them
    if (status.phase === "paused") await platform.contribute?.send("resume");
    await platform.contribute?.send("quit");
    update({ phase: "finishing" });
  } catch (e) {
    log(`Stopping contributing failed: ${e}`, "error");
    await stopContributing();
  }
}

/** Stop now: the games under way are given up. */
export async function stopContributing(): Promise<void> {
  if (!get().contribute) return;
  update({ phase: "stopping" });
  try {
    await platform.contribute?.stop();
  } catch (e) {
    log(`Stopping contributing failed: ${e}`, "error");
  }
}

/** Show the tab of the games: switch to it, or open it again. */
export function watchGames() {
  const status = get().contribute;
  if (!status) return;
  if (status.tabId !== null && get().tabs.some((tab) => tab.id === status.tabId)) return switchTab(status.tabId);
  const shown = games?.shownGame;
  if (shown) openTab(shown.game);
}

function openTab(game: Game) {
  stashActiveTab();
  showGame(game, MODE_ANALYZE, { newTab: true, players: structuredClone(WATCHERS) });
  tabOpened = true;
  update({ tabId: get().activeTab });
}

function onLine(line: string) {
  if (!games || !line.trim()) return;
  const parsed = parseContributeLine(line);
  switch (parsed.kind) {
    case "move": {
      const { data } = parsed;
      const entry = games.addMove(data, Date.now());
      log(
        `Game ${data.gameId} move ${data.moves.length + 1}: ${data.move.join(" ")} (${data.rootInfo.visits} visits)`,
        "debug",
      );
      if (get().contribute?.phase === "starting") update({ phase: "running" });
      if (entry.id === games.showing) refresh();
      return;
    }
    case "finished": {
      log(line.trim(), "stderr");
      const entry = games.finish(parsed.gameId, parsed.uploaded);
      if (entry) void finishedGame(entry, parsed.sgf);
      return;
    }
    case "error":
      serverError = parsed.message;
      log(parsed.message, "error");
      update({ message: parsed.message });
      return;
    case "log":
      log(parsed.message, "stderr");
      update({ message: parsed.message });
  }
}

/** A finished game: its result from KataGo's record of it, and saved as SGF when the settings say so. */
async function finishedGame(entry: ContributeGame<Game>, katagoSgf: string) {
  try {
    const result = /\bRE\[([^\]]*)\]/.exec((await platform.readGameFile(katagoSgf)).contents)?.[1];
    if (result) {
      entry.result = result;
      entry.game.root.setProperty("RE", result);
    }
  } catch (e) {
    log(`Reading ${katagoSgf} failed: ${e}`, "debug");
  }
  const { contribute: settings, trainer } = get().config;
  const folder = settings.savepath.trim();
  if (settings.savesgf && folder) {
    const path = joinPath(folder, `${entry.id}.sgf`);
    try {
      await platform.saveTextFile(entry.game.toSgf(trainer, { B: true, W: true }), `${entry.id}.sgf`, path);
      log(tf("sgf written", { file_name: path }), "info");
    } catch (e) {
      log(tf("Saving failed", { error: String(e) }), "error");
    }
  }
  if (entry.id === games?.showing) update({});
}

/** A file in a folder, with the folder's kind of separator. */
export function joinPath(folder: string, file: string): string {
  const separator = folder.includes("\\") && !folder.includes("/") ? "\\" : "/";
  return `${folder.replace(/[\\/]+$/, "")}${separator}${file}`;
}

function tick() {
  if (!games) return;
  if (games.advance(Date.now(), get().config.contribute.movespeed)) showShownGame();
  update({});
}

/** Put the game shown in the tab of the games: opened the first time, unless the user has made the game theirs. */
function showShownGame() {
  const entry = games?.shownGame;
  const status = get().contribute;
  if (!entry || !status) return;
  let tabId = status.tabId;
  // closed, or changed by the user (a move, a note): that game is theirs now
  if (tabId !== null && (!get().tabs.some((tab) => tab.id === tabId) || tabIsDirty(tabId))) tabId = null;
  if (tabId !== null) replaceTabGame(tabId, entry.game);
  else if (!tabOpened) return openTab(entry.game);
  if (tabId !== status.tabId) update({ tabId });
  refresh();
}

/** Bring the numbers up to date, with `patch`. */
function update(patch: Partial<ContributeStatus>) {
  const status = get().contribute;
  if (!status || !games) return;
  const now = Date.now();
  const seconds = games.startedAt === null ? 0 : Math.max((now - games.startedAt) / 1000, 1);
  const shown = games.shownGame;
  const next: ContributeStatus = {
    ...status,
    ...patch,
    uploaded: games.uploaded,
    movesPerMinute: seconds ? Math.round((600 * games.moves) / seconds) / 10 : 0,
    visitsPerSecond: seconds ? Math.round(games.visits / seconds) : 0,
    waiting: games.waiting,
    shown: shown ? { id: shown.id, move: shown.shown, result: shown.result } : null,
  };
  if (JSON.stringify(next) !== JSON.stringify(status)) set({ contribute: next });
}

/** KataGo stopped: say how it went, and start the analysis engine again. */
async function onExit(code: number | null) {
  const status = get().contribute;
  const uploaded = games?.uploaded ?? 0;
  const error = serverError;
  await stopped();
  log(`KataGo stopped contributing (exit status ${code})`, "info");
  const deliberate = status?.phase === "stopping" || status?.phase === "finishing";
  if (error) {
    setStatus(tf("contribute:server-error", { error }), "error");
    void platform.showWarning(tf("contribute:server-error", { error })).catch(() => {});
  } else if (!deliberate && code !== 0) setStatus(tf("contribute:crashed", { code: String(code) }), "error");
  else setStatus(tf("contribute:stopped", { count: uploaded }), "info");
}

async function stopped() {
  if (timer) clearInterval(timer);
  timer = null;
  games = null;
  set({ contribute: null });
  await restartEngine();
}
