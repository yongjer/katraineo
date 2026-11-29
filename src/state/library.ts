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
  myColor,
  readLibrary,
  writeLibrary,
  type BatchSettings,
  type Library,
  type LibraryEntry,
} from "../core/library";
import { gameRanks, requestHumanPolicies } from "../core/rankEstimate";
import { parseGameFile } from "../core/sgf";
import { get, log, set, setStatus, type BatchProgress } from "./appState";
import { addMistakes } from "./deck";
import { getEngine, host } from "./engineState";
import { requestOpenGamePath } from "./files";
import { hasHumanModel } from "./human";
import { platform, type OpenedFile } from "./platform";

const LIBRARY_FILE = "library.json";

let loading: Promise<Library> | null = null;
let controller: AbortController | null = null;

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
  if (!entry.path) return;
  set({ dialog: null });
  requestOpenGamePath(entry.path);
}

/** A game record to analyze: from a folder on disk, or chosen in a browser. */
interface Source {
  id: string;
  path: string | null;
  name: string;
  read(): Promise<string>;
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
 * Analyze the game records of the settings' folder (or those chosen in a browser, `picked`), adding each to the
 * library. Runs until all are done or cancelBatch.
 */
export async function startBatch(settings: BatchSettings, picked: OpenedFile[] | null = null) {
  if (get().batch?.running) return;
  const engine = getEngine();
  if (!engine?.isAlive) return setStatus(t("batch:no-engine"), "error");
  await changeLibrary((l) => ({ ...l, batch: settings }));
  let sources: Source[];
  try {
    sources = picked
      ? picked.map((f) => ({ id: f.name, path: null, name: baseName(f.name), read: async () => f.contents }))
      : (await platform.listGameFiles(settings.folder, settings.recursive)).map((path) => ({
          id: path,
          path,
          name: baseName(path),
          read: async () => (await platform.readGameFile(path)).contents,
        }));
  } catch (e) {
    return setStatus(tf("batch:failed", { error: String(e) }), "error");
  }
  const run = new AbortController();
  controller = run;
  set({
    batch: {
      running: true,
      total: sources.length,
      done: 0,
      analyzed: 0,
      skipped: 0,
      failed: [],
      current: null,
      positions: [0, 0],
    },
  });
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
  if (
    settings.skipAnalyzed &&
    known &&
    known.hash === hash &&
    known.visits >= settings.visits &&
    (!ranks || known.ranks)
  )
    return false;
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
  const estimated = ranks ? gameRanks(game.root) : null;
  if (estimated && (estimated.B.game || estimated.W.game)) entry.ranks = estimated;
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
