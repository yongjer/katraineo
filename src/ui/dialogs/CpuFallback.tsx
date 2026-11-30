// The offer to download KataGo's CPU (Eigen) build, for a computer whose graphics card the bundled KataGo cannot use:
// in the engine settings and in the engine recovery dialog.

import { useEffect, useState } from "react";
import { t } from "../../core/i18n";
import { platform, type DownloadProgress } from "../../state/platform";

/** `alert`: KataGo has failed, so the offer stands out. `onDownloaded` gets the path of the downloaded KataGo. */
export function CpuFallback({ alert, onDownloaded }: { alert: boolean; onDownloaded: (path: string) => void }) {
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
  const download = async () => {
    setError(null);
    setProgress({ name: "KataGo (CPU)", received: 0, total: null, done: false, error: null, path: null });
    try {
      const path = await platform.downloadKatago("eigen");
      setProgress(null);
      onDownloaded(path);
    } catch (err) {
      setProgress(null);
      setError(String(err));
    }
  };
  return (
    <div className={`engine-fallback ${alert ? "alert" : ""}`}>
      <span>{alert ? t("engine:cpu-fallback:failed") : t("engine:cpu-fallback:hint")}</span>
      {progress && !progress.done ? (
        <span className="download-inline">
          <progress max={progress.total ?? undefined} value={progress.total ? progress.received : undefined} />
          <span>
            {progress.total ? `${Math.round(progress.received / 1e6)} / ${Math.round(progress.total / 1e6)} MB` : "…"}
          </span>
        </span>
      ) : (
        <button className="text-button small" onClick={() => void download()}>
          {t("engine:cpu-fallback:button")}
        </button>
      )}
      {error && <span className="engine-fallback-error">{error}</span>}
    </div>
  );
}
