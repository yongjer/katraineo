// The KataGo build in the engine settings (Windows and Linux): the bundled one, or one of KataGo's release builds,
// downloaded, checked and unpacked by the app (src-tauri/src/models.rs).

import { useEffect, useState } from "react";
import { KATAGO_BUILDS, katagoBuildOf, type KatagoBuild } from "../../core/katagoBuilds";
import { t } from "../../core/i18n";
import { platform, type DownloadProgress } from "../../state/platform";
import { Field } from "./common";

/** `path` is the KataGo path of the settings, which `onPath` changes: "" for the bundled build. */
export function KatagoBuildField({ path, onPath }: { path: string; onPath: (path: string) => void }) {
  const current = katagoBuildOf(path);
  // a build chosen that has not been downloaded yet
  const [wanted, setWanted] = useState<KatagoBuild | null>(null);
  const [progress, setProgress] = useState<DownloadProgress | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let unlisten = () => {};
    let gone = false;
    void platform.onKatagoDownloadProgress((p) => setProgress(p)).then((u) => (gone ? u() : (unlisten = u)));
    return () => {
      gone = true;
      unlisten();
    };
  }, []);
  const shown = wanted ?? current ?? "custom";
  const busy = !!progress && !progress.done;

  const choose = async (value: string) => {
    setError(null);
    setWanted(null);
    if (value === "custom") return;
    const build = value as KatagoBuild;
    if (build === "bundled") return onPath("");
    try {
      const downloaded = await platform.downloadedKatago(build);
      if (downloaded) onPath(downloaded);
      else setWanted(build);
    } catch (e) {
      setError(String(e));
    }
  };
  const download = async (build: KatagoBuild) => {
    setError(null);
    setProgress({ name: t(`engine:build:${build}`), received: 0, total: null, done: false, error: null, path: null });
    try {
      const downloaded = await platform.downloadKatago(build);
      setWanted(null);
      onPath(downloaded);
    } catch (e) {
      setError(String(e));
    } finally {
      setProgress(null);
    }
  };

  return (
    <Field
      label={t("engine:build")}
      hint={shown === "custom" ? t("engine:build:custom:hint") : t(`engine:build:needs:${shown}`)}
    >
      <span className="input-with-browse">
        <select value={shown} disabled={busy} onChange={(e) => void choose(e.target.value)}>
          {KATAGO_BUILDS.map((b) => (
            <option key={b} value={b}>
              {t(`engine:build:${b}`)}
            </option>
          ))}
          {current === null && <option value="custom">{t("engine:build:custom")}</option>}
        </select>
        {wanted && !busy && (
          <button type="button" className="text-button small" onClick={() => void download(wanted)}>
            {t("engine:build:download")}
          </button>
        )}
      </span>
      {busy && (
        <span className="download-inline">
          <progress max={progress.total ?? undefined} value={progress.total ? progress.received : undefined} />
          <span>
            {progress.total ? `${Math.round(progress.received / 1e6)} / ${Math.round(progress.total / 1e6)} MB` : "…"}
          </span>
        </span>
      )}
      {error && <span className="engine-fallback-error">{error}</span>}
    </Field>
  );
}
