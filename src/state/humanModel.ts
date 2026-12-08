// Setting up KataGo's human-like model from where a human-like AI is chosen (upstream KaTrain's "Human SL setup"): use a
// human-like model already downloaded, or download KataGo's, then restart the engine with it.

import { resolveEngineBackend } from "../core/engine";
import { t, tf } from "../core/i18n";
import { DOWNLOADABLE_MODELS, fileName, isHumanModel } from "../core/models";
import { get, log, refresh, set, setStatus } from "./appState";
import { updateConfig } from "./configState";
import { platform } from "./platform";
import { retryAiMoves } from "./trainer";

/** The model downloaded when none is found. */
export const HUMAN_MODEL = DOWNLOADABLE_MODELS.find((m) => m.humanlike)!;

/**
 * Whether KataGo has a human-like model: "missing" only when Katraineo starts KataGo itself (the desktop app's local
 * engine) without one. With a remote server or a custom command it cannot tell, and says nothing (as upstream).
 */
export function humanModelState(config = get().config): "configured" | "missing" | "unknown" {
  const engine = config.engine;
  if (engine.humanlike_model.trim()) return "configured";
  return platform.isDesktop && resolveEngineBackend(engine) === "local" ? "missing" : "unknown";
}

/** Use a human-like model already on this computer, or download KataGo's; the engine then restarts with it. */
export async function setUpHumanModel() {
  if (get().humanModelSetup) return;
  set({ humanModelSetup: { received: 0, total: null } });
  let unlisten = () => {};
  try {
    const found = (await platform.listModels([])).find((f) => isHumanModel(f.path));
    let path = found?.path;
    if (!path) {
      unlisten = await platform.onDownloadProgress((p) => {
        if (p.name === HUMAN_MODEL.name && !p.done) set({ humanModelSetup: { received: p.received, total: p.total } });
      });
      setStatus(t("human-model:downloading"), "info");
      path = await platform.downloadModel(HUMAN_MODEL.name, HUMAN_MODEL.url);
    }
    // a model chosen in the settings meanwhile stays
    if (humanModelState() === "missing") await updateConfig((c) => void (c.engine.humanlike_model = path));
    setStatus(tf("human-model:using", { file: fileName(path) }), "info");
    // a human-like AI that could not move without it plays now
    retryAiMoves();
    refresh();
  } catch (e) {
    if (String(e) === "cancelled") setStatus(t("human-model:cancelled"), "info");
    else {
      log(`Setting up the human-like model failed: ${e}`, "error");
      setStatus(tf("human-model:failed", { error: String(e) }), "error");
    }
  } finally {
    unlisten();
    set({ humanModelSetup: null });
  }
}

export function cancelHumanModelSetup() {
  void platform.cancelModelDownload(HUMAN_MODEL.url);
}
