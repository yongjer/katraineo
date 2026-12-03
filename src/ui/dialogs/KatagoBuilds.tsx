// The KataGo build in the engine settings (Windows and Linux): the bundled one, or one of KataGo's release builds for
// this system, downloaded, checked and unpacked by the app (src-tauri/src/models.rs).

import { useEffect, useState } from "react";
import { isKatagoBuild, katagoBuildOf, type AvailableBuild, type KatagoBuild } from "../../core/katagoBuilds";
import { t } from "../../core/i18n";
import { ENGINE_HELP_URL } from "../../core/links";
import { platform, type DownloadProgress } from "../../state/platform";
import { Field } from "./common";

const megabytes = (bytes: number) => Math.round(bytes / 1e6);
export const downloadSize = (bytes: number) =>
  bytes < 1e9 ? `${megabytes(bytes)} MB` : `${(bytes / 1e9).toFixed(1)} GB`;

/**
 * The download of a build: the one under way, how far it is, and why the last one failed. `download` resolves to the
 * path of the build's KataGo, or to null when it failed or was cancelled.
 */
export function useBuildDownload() {
  const [build, setBuild] = useState<KatagoBuild | null>(null);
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
  const download = async (wanted: KatagoBuild) => {
    setError(null);
    setProgress(null);
    setBuild(wanted);
    try {
      return await platform.downloadKatago(wanted);
    } catch (e) {
      if (String(e) !== "cancelled") setError(String(e));
      return null;
    } finally {
      setBuild(null);
    }
  };
  return { build, progress, error, setError, download };
}

/** How far the download of `build` is, and a button to cancel it until everything is there. */
export function BuildDownload({ build, progress }: { build: KatagoBuild; progress: DownloadProgress | null }) {
  const { received, total } = progress ?? { received: 0, total: null };
  const unpacking = !!total && received >= total;
  return (
    <span className="download-inline">
      <progress max={total ?? undefined} value={total && !unpacking ? received : undefined} />
      <span>
        {unpacking
          ? t(build === "cudadocker" ? "engine:docker:setup" : "engine:build:unpacking")
          : total
            ? `${megabytes(received)} / ${megabytes(total)} MB`
            : "…"}
      </span>
      {!unpacking && (
        <button
          type="button"
          className="text-button small"
          onClick={() => void platform.cancelModelDownload(`katago-${build}.zip`)}
        >
          {t("unsaved:cancel")}
        </button>
      )}
    </span>
  );
}

/** `path` is the KataGo path of the settings, which `onPath` changes: "" for the bundled build. */
export function KatagoBuildField({ path, onPath }: { path: string; onPath: (path: string) => void }) {
  const current = katagoBuildOf(path);
  const [available, setAvailable] = useState<AvailableBuild[]>([]);
  // a build chosen that has not been downloaded yet
  const [wanted, setWanted] = useState<KatagoBuild | null>(null);
  const { build: downloading, progress, error, setError, download } = useBuildDownload();
  useEffect(() => {
    let current = true;
    platform.katagoBuilds().then(
      (builds) => current && setAvailable(builds),
      (e) => current && setError(String(e)),
    );
    return () => void (current = false);
  }, [setError]);
  const shown = wanted ?? current ?? "custom";
  const { size, problem } = available.find((b) => b.id === shown) ?? {};
  const builds: KatagoBuild[] = ["bundled", ...available.map((b) => b.id).filter(isKatagoBuild)];
  // (a path from another computer)
  if (current && !builds.includes(current)) builds.push(current);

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
  const downloadWanted = async (build: KatagoBuild) => {
    const downloaded = await download(build);
    if (!downloaded) return;
    setWanted(null);
    onPath(downloaded);
  };

  return (
    <Field
      label={t("engine:build")}
      hint={shown === "custom" ? t("engine:build:custom:hint") : t(`engine:build:needs:${shown}`)}
    >
      <span className="input-with-browse">
        <select value={shown} disabled={!!downloading} onChange={(e) => void choose(e.target.value)}>
          {builds.map((b) => (
            <option key={b} value={b}>
              {t(`engine:build:${b}`)}
            </option>
          ))}
          {current === null && <option value="custom">{t("engine:build:custom")}</option>}
        </select>
        {wanted && !downloading && !problem && (
          <button type="button" className="text-button small" onClick={() => void downloadWanted(wanted)}>
            {t("engine:build:download")}
            {size !== undefined && ` (${downloadSize(size)})`}
          </button>
        )}
        {problem && (
          <button
            type="button"
            className="text-button small"
            onClick={() => void platform.openUrl(`${ENGINE_HELP_URL}#Docker`).catch((e) => setError(String(e)))}
          >
            {t("engine:recovery:help")}
          </button>
        )}
      </span>
      {problem && (
        <span className="engine-fallback-error" role="alert">
          {t(`engine:docker:${problem}`)}
        </span>
      )}
      {downloading && <BuildDownload build={downloading} progress={progress} />}
      {error && <span className="engine-fallback-error">{error}</span>}
    </Field>
  );
}
