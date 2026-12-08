// Analyzing a folder of games at once, and the library of the games analyzed that way (library.json in the app data
// folder): how each player did in each phase of each game, for following one's progress (src/ui/dialogs/ProgressDialog.tsx).
//
// The games are analyzed one after another, with a fixed number of visits, behind everything else KataGo is asked
// (src/core/batch.ts); the library is saved after each one, so stopping or closing the app loses nothing.

import { analyzeMainLine, BatchCancelled, PRIORITY_BATCH } from "../core/batch";
import { Game } from "../core/game";
import { t, tf } from "../core/i18n";
import {
  libraryEntry,
  hashText,
  isoDay,
  myColor,
  readLibrary,
  writeLibrary,
  type BatchSettings,
  type Library,
  type LibraryEntry,
  type MyGame,
} from "../core/library";
import { progressCsv } from "../core/progressCsv";
import { findOgsAccount, newOgsGames, OgsClient, ogsGameLink, ogsSgfUrl, type OgsAccount } from "../core/ogs";
import { gameRanks, requestHumanPolicies } from "../core/rankEstimate";
import { parseGameFile } from "../core/sgf";
import { get, log, set, setStatus, type BatchProgress } from "./appState";
import { addMistakes } from "./deck";
import { getEngine, host } from "./engineState";
import { importUrl, requestOpenGamePath } from "./files";
import { hasHumanModel } from "./human";
import { CSV_FILE, platform, type OpenedFile } from "./platform";

const LIBRARY_FILE = "library.json";

let loading: Promise<Library> | null = null;
let controller: AbortController | null = null;
/** one for all requests to OGS, so that they keep to its rate limit together */
let ogs: OgsClient | null = null;
const ogsClient = () => (ogs ??= new OgsClient((url) => platform.fetchText(url)));

/** The library, loaded on first use. */
export function loadLibrary(): Promise<Library> {
  const loaded = get().library;
  if (loaded) return Promise.resolve(loaded);
  loading ??= platform
    .loadData(LIBRARY_FILE)
    .catch((e) => {
      log(`Cannot read the library: ${e}`, "error");
      return null;
    })
    .then((text) => {
      const library = get().library ?? readLibrary(text);
      set({ library });
      return library;
    });
  return loading;
}

async function saveLibrary(library: Library) {
  set({ library });
  try {
    await platform.saveData(LIBRARY_FILE, writeLibrary(library));
  } catch (e) {
    log(`Cannot save the library: ${e}`, "error");
  }
}

/** Change the library as it is once loaded, so that changes started together all count. */
async function changeLibrary(change: (library: Library) => Library) {
  await loadLibrary();
  await saveLibrary(change(get().library!));
}

export function setMyNames(names: string[]) {
  const myNames = [...new Set(names.map((n) => n.trim()).filter(Boolean))];
  return changeLibrary((l) => ({ ...l, myNames }));
}

/** Forget an analyzed game (its file stays as it is). */
export function forgetLibraryGame(id: string) {
  return changeLibrary((l) => ({ ...l, games: l.games.filter((g) => g.id !== id) }));
}

export function openLibraryGame(entry: LibraryEntry) {
  if (!entry.path && !entry.link) return;
  set({ dialog: null });
  if (entry.path) requestOpenGamePath(entry.path);
  else void importUrl(entry.link!);
}

/**
 * Remember whose games to import from OGS (the usernames, looked up on OGS when new), and add the names to the user's.
 * Resolves to the usernames OGS has no account of (nothing is changed then), or rejects when OGS cannot be reached.
 */
export async function setOgsAccounts(usernames: string[]): Promise<string[]> {
  const library = await loadLibrary();
  const accounts: OgsAccount[] = [];
  const missing: string[] = [];
  for (const name of usernames) {
    const known = library.ogsAccounts.find((a) => a.username.toLowerCase() === name.toLowerCase());
    const account = known ?? (await findOgsAccount(ogsClient(), name));
    if (account) accounts.push(account);
    else missing.push(name);
  }
  if (missing.length) return missing;
  await changeLibrary((l) => ({
    ...l,
    ogsAccounts: accounts,
    myNames: [...l.myNames, ...accounts.map((a) => a.username).filter((n) => !l.myNames.includes(n))],
  }));
  return [];
}

/** A game record to analyze: from a folder on disk, chosen in a browser, or on OGS. */
interface Source {
  id: string;
  path: string | null;
  link?: string;
  name: string;
  read(): Promise<string>;
}

/** Whether a game of the library needs no analysis again with `settings` (when they leave out those analyzed). */
function upToDate(known: LibraryEntry, settings: BatchSettings): boolean {
  return known.visits >= settings.visits && (!(settings.estimateRank && hasHumanModel()) || !!known.ranks);
}

/**
 * The games of the OGS accounts to analyze, the newest of each account first: those not in the library (as an OGS game
 * does not change, it is not downloaded again to tell).
 */
async function ogsSources(settings: BatchSettings, signal: AbortSignal): Promise<Source[]> {
  const library = get().library!;
  const known = new Map(library.games.map((g) => [g.id, g]));
  const analyzed = (id: number) => {
    const entry = known.get(ogsGameLink(id));
    return settings.skipAnalyzed && !!entry && upToDate(entry, settings);
  };
  const sources: Source[] = [];
  for (const account of library.ogsAccounts) {
    progress({ current: account.username, stage: "listing" });
    const games = await newOgsGames(ogsClient(), account, settings.ogsRecent, analyzed, signal);
    for (const game of games) {
      const link = ogsGameLink(game.id);
      if (sources.some((s) => s.id === link)) continue; // a game between two of the accounts
      sources.push({
        id: link,
        path: null,
        link,
        name: `${game.black} – ${game.white} (OGS ${game.id})`,
        read: () => ogsClient().text(ogsSgfUrl(game.id), signal),
      });
    }
  }
  return sources;
}

const baseName = (path: string) => path.split(/[\\/]/).pop() ?? path;

/** Where the game of `path` (in `folder`) is saved with its analysis: the same place within `output`, as .sgf. */
export function outputPath(path: string, folder: string, output: string): string {
  const sep = output.includes("\\") && !output.includes("/") ? "\\" : "/";
  const relative = (path.startsWith(folder) ? path.slice(folder.length) : baseName(path)).replace(/^[\\/]+/, "");
  const target = `${output.replace(/[\\/]+$/, "")}${sep}${relative.replace(/[\\/]/g, sep)}`.replace(
    /\.(gib|ngf|sgf)$/i,
    ".sgf",
  );
  return target === path ? target.replace(/\.sgf$/, "-analyzed.sgf") : target;
}

function progress(change: Partial<BatchProgress>) {
  const batch = get().batch;
  if (batch) set({ batch: { ...batch, ...change } });
}

/**
 * Analyze the game records of the settings' folder (or those chosen in a browser, `picked`), or the new games of the
 * OGS accounts, adding each to the library. Runs until all are done or cancelBatch.
 */
export async function startBatch(settings: BatchSettings, picked: OpenedFile[] | null = null) {
  if (get().batch?.running) return;
  const engine = getEngine();
  if (!engine?.isAlive) return setStatus(t("batch:no-engine"), "error");
  await changeLibrary((l) => ({ ...l, batch: settings }));
  const run = new AbortController();
  controller = run;
  set({
    batch: {
      running: true,
      total: 0,
      done: 0,
      analyzed: 0,
      skipped: 0,
      failed: [],
      current: null,
      positions: [0, 0],
    },
  });
  let sources: Source[];
  try {
    sources =
      settings.source === "ogs"
        ? await ogsSources(settings, run.signal)
        : picked
          ? picked.map((f) => ({ id: f.name, path: null, name: baseName(f.name), read: async () => f.contents }))
          : (await platform.listGameFiles(settings.folder, settings.recursive)).map((path) => ({
              id: path,
              path,
              name: baseName(path),
              read: async () => (await platform.readGameFile(path)).contents,
            }));
  } catch (e) {
    if (controller === run) controller = null;
    set({ batch: null });
    if (e instanceof BatchCancelled) return;
    return setStatus(tf("batch:failed", { error: e instanceof Error ? e.message : String(e) }), "error");
  }
  progress({ total: sources.length, current: null, stage: undefined });
  for (const [i, source] of sources.entries()) {
    if (run.signal.aborted) break;
    progress({ current: source.name, positions: [0, 0], stage: "analysis" });
    try {
      if (await analyzeSource(source, settings, run.signal)) progress({ analyzed: get().batch!.analyzed + 1 });
      else progress({ skipped: get().batch!.skipped + 1 });
    } catch (e) {
      if (e instanceof BatchCancelled) break;
      log(`Batch analysis of ${source.id} failed: ${e}`, "error");
      progress({ failed: [...get().batch!.failed, `${source.name}: ${e instanceof Error ? e.message : e}`] });
    }
    progress({ done: i + 1 });
  }
  if (controller === run) controller = null;
  const batch = get().batch!;
  progress({ running: false, current: null });
  if (settings.source === "ogs" && !sources.length) return setStatus(t("batch:ogs-none"), "info");
  setStatus(
    tf("batch:finished", { analyzed: batch.analyzed, skipped: batch.skipped, failed: batch.failed.length }),
    batch.failed.length ? "error" : "info",
  );
}

/** Analyze one record into the library: false when it is there already, unchanged. */
async function analyzeSource(source: Source, settings: BatchSettings, signal: AbortSignal): Promise<boolean> {
  const engine = getEngine();
  if (!engine) throw new Error(t("batch:no-engine"));
  const contents = await source.read();
  const hash = hashText(contents);
  const known = get().library?.games.find((g) => g.id === source.id);
  const ranks = settings.estimateRank && hasHumanModel();
  if (settings.skipAnalyzed && known?.hash === hash && upToDate(known, settings)) return false;
  // a game without the engine, so that only the moves of the main line are analyzed (and those with their
  // analysis saved in the record are not); it places handicap stones the record leaves out
  const game = new Game(host, null, { moveTree: parseGameFile(contents, source.name), sgfFilename: source.path });
  await analyzeMainLine(engine, game.root, {
    visits: settings.visits,
    signal,
    onProgress: (done, total) => progress({ positions: [done, total] }),
  });
  if (ranks) {
    // one-visit queries of the human-like model, at each rank asked about (src/core/rankEstimate.ts)
    progress({ stage: "ranks", positions: [0, 0] });
    await requestHumanPolicies(engine, game.root, {
      priority: PRIORITY_BATCH,
      signal,
      onProgress: (done, total) => progress({ positions: [done, total] }),
    });
  }
  const config = get().config;
  const entry = libraryEntry(game.root, config.trainer.eval_thresholds, { ...source, hash, visits: settings.visits });
  // also when the game is too short to tell, so that it is not analyzed again for it
  if (ranks) entry.ranks = gameRanks(game.root);
  await changeLibrary((l) => ({ ...l, games: [...l.games.filter((g) => g.id !== entry.id), entry] }));
  const mine = myColor(entry, get().library!.myNames);
  if (settings.addToDeck && mine) await addMistakes(game.root, mine, source);
  if (settings.outputFolder.trim() && source.path) {
    const sgf = game.toSgf({ ...config.trainer, save_analysis: true }, { B: true, W: true });
    const target = outputPath(source.path, settings.folder, settings.outputFolder.trim());
    await platform.saveTextFile(sgf, baseName(target), target);
  }
  return true;
}

export function cancelBatch() {
  controller?.abort();
}

/** Clear how the last run went, once it is over. */
export function clearBatch() {
  if (!get().batch?.running) set({ batch: null });
}

/** Save the games shown in Progress as a CSV file (src/core/progressCsv.ts), where the user chooses. */
export async function exportProgressCsv(games: MyGame[]) {
  try {
    const name = `katraineo-progress-${isoDay(Date.now())}.csv`;
    const saved = await platform.saveTextFile(progressCsv(games), name, null, CSV_FILE);
    if (saved) setStatus(tf("progress:exported", { count: games.length, file: baseName(saved) }), "info");
  } catch (e) {
    setStatus(tf("progress:export-failed", { error: String(e) }), "error");
  }
}
