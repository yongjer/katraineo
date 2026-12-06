// Starting the app: the saved config, its language, the engine, the first game and a file or autosave to open.

import { t, tf } from "../core/i18n";
import { setLanguage } from "../ui/i18nLoader";
import { log, set } from "./appState";
import { isUnreadableConfig, parseSavedConfig } from "./config";
import { getEngine, offerEngineRecovery, startEngine } from "./engineState";
import { newGame, openGamePath } from "./files";
import { platform } from "./platform";
import { loadThemes } from "./themes";
import { checkForUpdates, setUpdate } from "./updates";
import { syncFolderWatch } from "./watch";

/** The saved config could not be read: keep it, as the next save would replace it, and tell the user. */
async function keepUnreadableConfig() {
  let message = t("config:unreadable");
  try {
    message += `\n\n${tf("config:kept", { file: await platform.keepUnreadableConfig() })}`;
  } catch (e) {
    log(`Keeping the unreadable config failed: ${e}`, "error");
  }
  log(message, "error");
  void platform.showWarning(message).catch((e) => log(`Showing a warning failed: ${e}`, "error"));
}

let started: Promise<void> | null = null;

/** Start the app, once: done when its first game is there. */
export function init(): Promise<void> {
  return (started ??= start());
}

async function start() {
  const saved = await platform.loadConfig().catch(() => null);
  const config = parseSavedConfig(saved);
  // the web version, opened with the address of a KataGo server to use
  const linked = platform.linkedEngine?.();
  if (linked) Object.assign(config.engine, { backend: "remote", remote_url: linked });
  // a phone, a tablet or a browser cannot run KataGo, only connect to a KataGo server
  const remoteOnly = !!platform.remoteEngineOnly?.();
  if (remoteOnly) config.engine.backend = "remote";
  await setLanguage(config.general.lang).catch(() => {});
  if (isUnreadableConfig(saved)) await keepUnreadableConfig();
  // a theme file chosen in the settings is there before the app shows
  if (config.ui.appearance.theme.startsWith("custom:")) await loadThemes();
  else void loadThemes();
  set({ config, ready: true, lang: config.general.lang });
  const autosave = await platform.loadAutosave?.().catch(() => null);
  // the game records the app was started with: one, or a selection of files opened together
  const pendingPaths: string[] = [];
  for (let path; (path = await platform.takePendingOpenFile?.().catch(() => null));) pendingPaths.push(path);
  // the autosave stays as it is while recovering it is on offer (also next to a file to open: Android starts an app it
  // ended in the background with the file it was last given)
  if (autosave?.trim()) set({ recoverySgf: autosave });
  await startEngine();
  newGame(undefined, { fromConfig: true });
  for (const path of pendingPaths) await openGamePath(path);
  if (autosave?.trim()) set({ dialog: "recovery" });
  else if (!pendingPaths.length) {
    // which server, on the first start of the web version or of the app for phones and tablets
    if (remoteOnly && !config.engine.remote_url?.trim()) set({ dialog: "settings" });
    else if (getEngine()?.state === "dead") set({ dialog: "engine" });
  }
  offerEngineRecovery();
  void platform.appVersion().then((currentVersion) => setUpdate({ currentVersion }));
  if (config.general.check_for_updates) void checkForUpdates(false);
  void syncFolderWatch();
}
