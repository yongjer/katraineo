// Game records found in the watched folder (Settings → General), each offered for opening with one click.

import { t } from "../core/i18n";
import { dismissWatchedFile, openWatchedFile, useStore } from "../state/store";

export function WatchNotices() {
  const files = useStore((s) => s.watchedFiles);
  if (!files.length) return null;
  return (
    <div className="watch-notices" role="status">
      {files.map((path) => (
        <div key={path} className="watch-notice">
          <span className="watch-notice-text" title={path}>
            <span className="watch-notice-label">{t("watch:new-game")}</span>
            <span className="watch-notice-name">{path.split(/[\\/]/).pop()}</span>
          </span>
          <button className="primary small" onClick={() => openWatchedFile(path)}>
            {t("watch:open")}
          </button>
          <button className="icon-button" aria-label={t("a11y:close")} onClick={() => dismissWatchedFile(path)}>
            ✕
          </button>
        </div>
      ))}
    </div>
  );
}
