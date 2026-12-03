// What to use instead when KataGo has failed on this computer, in the engine settings and the engine recovery dialog:
// its CUDA build in a Docker container where there are an NVIDIA card and Docker, and its CPU (Eigen) build, which needs
// no graphics card.

import { useEffect, useState } from "react";
import { katagoBuildOf, type KatagoBuild } from "../../core/katagoBuilds";
import { t } from "../../core/i18n";
import { platform } from "../../state/platform";
import { BuildDownload, downloadSize, useBuildDownload } from "./KatagoBuilds";

/** `path` is the KataGo path that failed; `onDownloaded` gets that of the KataGo to use instead. */
export function KatagoFallback({ path, onDownloaded }: { path: string; onDownloaded: (path: string) => void }) {
  const { build: downloading, progress, error, download } = useBuildDownload();
  // the size of the download for Docker, where KataGo can run in it
  const [dockerSize, setDockerSize] = useState<number | null>(null);
  const failed = katagoBuildOf(path);
  useEffect(() => {
    let current = true;
    platform.katagoBuilds().then(
      (builds) => {
        const docker = builds.find((b) => b.id === "cudadocker" && !b.problem);
        if (current) setDockerSize(docker?.size ?? null);
      },
      () => {},
    );
    return () => void (current = false);
  }, []);
  const use = async (build: KatagoBuild) => {
    const downloaded = (await platform.downloadedKatago(build).catch(() => null)) ?? (await download(build));
    if (downloaded) onDownloaded(downloaded);
  };
  return (
    <div className="engine-fallback alert">
      {dockerSize !== null && failed !== "cudadocker" && (
        <>
          <span>{t("engine:docker:offer")}</span>
          {!downloading && (
            <button className="text-button small" onClick={() => void use("cudadocker")}>
              {t("engine:docker:offer:button")} ({downloadSize(dockerSize)})
            </button>
          )}
        </>
      )}
      <span>{t("engine:cpu-fallback:failed")}</span>
      {!downloading && (
        <button className="text-button small" onClick={() => void use("eigen")}>
          {t("engine:cpu-fallback:button")}
        </button>
      )}
      {downloading && <BuildDownload build={downloading} progress={progress} />}
      {error && <span className="engine-fallback-error">{error}</span>}
    </div>
  );
}
