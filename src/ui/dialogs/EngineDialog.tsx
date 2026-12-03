// The engine recovery dialog, which opens when KataGo stops (it crashed or did not start, or the KataGo server went
// away): what most likely went wrong and what to do about it, with KataGo's last lines, and buttons to try again, to
// change the engine settings, and for the help about the problem.

import { useEffect, useState } from "react";
import { t } from "../../core/i18n";
import {
  anotherBuildMayHelp,
  classifyEngineProblem,
  engineFailure,
  engineHelpUrl,
  operatingSystem,
} from "../../state/engineRecovery";
import { platform } from "../../state/platform";
import { getEngine, openDialog, restartEngine, setStatus, updateConfig, useStore } from "../../state/store";
import { IS_MAC } from "../theme";
import { Modal } from "./common";
import { KatagoFallback } from "./KatagoFallback";

export function EngineDialog() {
  useStore((s) => s.tick);
  const logs = useStore((s) => s.logs);
  const engine = getEngine();
  const [retrying, setRetrying] = useState(false);
  const close = () => openDialog(null);
  const running = engine?.state === "ready";
  // started again (the queued analysis goes on): nothing left to recover from
  useEffect(() => {
    if (retrying && running) openDialog(null);
  }, [retrying, running]);
  if (!engine) return null;
  const dead = engine.state === "dead";
  const failure = engineFailure(engine, logs);
  const problem = classifyEngineProblem(failure, !!platform.remoteEngineOnly?.());
  const retry = () => {
    setRetrying(true);
    void restartEngine();
  };
  const help = () =>
    void platform
      .openUrl(engineHelpUrl(problem, operatingSystem(navigator.userAgent)))
      .catch((e) => setStatus(String(e), "error"));
  const offerBuilds = platform.isDesktop && !IS_MAC && !engine.isRemote && anotherBuildMayHelp(problem);
  // without a server to connect to, trying again cannot help: the settings come first
  const settingsFirst = problem === "no-server";
  const footer = (
    <div className="modal-actions">
      <button className="text-button" onClick={help}>
        {t("engine:recovery:help")}
      </button>
      <button className="text-button" onClick={() => openDialog("log")}>
        {t("menu:katago-log")}
      </button>
      <button className={settingsFirst ? "primary" : "text-button"} onClick={() => openDialog("settings")}>
        {t("engine settings")}
      </button>
      {!settingsFirst && (
        <button className="primary" disabled={!dead} onClick={retry}>
          {t("engine:recovery:retry")}
        </button>
      )}
    </div>
  );
  return (
    <Modal title={t("engine:recovery:title")} onClose={close} footer={footer}>
      <div className="engine-recovery">
        {dead ? (
          <>
            <p className="engine-recovery-error">{failure.error}</p>
            <p>{t(`engine:problem:${problem}`)}</p>
            {offerBuilds && (
              <KatagoFallback
                path={engine.settings.katago}
                onDownloaded={(path) => {
                  setRetrying(true);
                  // a new KataGo path restarts the engine
                  updateConfig((c) => void (c.engine.katago = path));
                }}
              />
            )}
            {failure.lines.length > 0 && (
              <>
                <h4>{t("engine:recovery:lines")}</h4>
                <pre className="log">
                  {failure.lines.map((line, i) => (
                    <div key={i}>{line}</div>
                  ))}
                </pre>
              </>
            )}
          </>
        ) : (
          <p role="status">{engine.connectionMessage ?? t("engine:starting")}</p>
        )}
      </div>
    </Modal>
  );
}
