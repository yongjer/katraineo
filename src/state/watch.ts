// Watching a folder for new game records (Settings → General), such as the folder Fox or Tygem saves finished games
// to: each one found is offered for opening with one click (src/ui/WatchNotices.tsx). The desktop app scans the
// folder (src-tauri/src/watch.rs); a browser cannot watch folders.

import { tf } from "../core/i18n";
import { get, log, set, setStatus, useStore } from "./appState";
import { requestOpenGamePath } from "./files";
import { platform } from "./platform";

/** How many found records are offered at a time; older ones drop off. */
const MAX_OFFERED = 5;

let watching: string | null = null;
let listening = false;

/** A record the watcher found: offer it, unless it is the game the app has open (and just saved, say). */
export function foundGameFile(path: string) {
  if (path === get().game?.sgfFilename) return;
  log(`New game record in the watched folder: ${path}`, "info");
  set((s) => ({ watchedFiles: [path, ...s.watchedFiles.filter((p) => p !== path)].slice(0, MAX_OFFERED) }));
}

/** Watch the folder of the settings, or stop watching when it is cleared. Watching starts again when it changes. */
export async function syncFolderWatch() {
  if (!platform.isDesktop) return;
  if (!listening) {
    listening = true;
    useStore.subscribe((s, prev) => {
      if (s.config.general.watch_folder !== prev.config.general.watch_folder) void syncFolderWatch();
    });
    await platform.onWatchedGameFile?.(foundGameFile)?.catch((e) => log(`Cannot hear of watched files: ${e}`, "error"));
  }
  const folder = get().config.general.watch_folder.trim() || null;
  if (folder === watching) return;
  watching = folder;
  set({ watchedFiles: [] });
  try {
    await platform.watchGameFolder?.(folder);
    if (folder) log(`Watching ${folder} for new game records`, "info");
  } catch (e) {
    watching = null;
    setStatus(tf("watch:failed", { folder, error: String(e) }), "error");
  }
}

export function openWatchedFile(path: string) {
  dismissWatchedFile(path);
  requestOpenGamePath(path);
}

export function dismissWatchedFile(path: string) {
  set((s) => ({ watchedFiles: s.watchedFiles.filter((p) => p !== path) }));
}
