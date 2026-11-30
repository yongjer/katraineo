// Above the board while KataGo contributes to its training (src/state/contribute.ts): how it goes, the game shown and
// how fast it moves on, and pausing and stopping.

import { t, tf } from "../core/i18n";
import { finishContributing, stopContributing, togglePause, updateConfig, useStore, watchGames } from "../state/store";

/** The move speeds on offer, in seconds a move. */
export const MOVE_SPEEDS = [0.5, 1, 2, 3, 5, 10];

/** How long each move of the game shown stays on screen. */
export function MoveSpeedSelect({ id }: { id?: string }) {
  const speed = useStore((s) => s.config.contribute.movespeed);
  const speeds = MOVE_SPEEDS.includes(speed) ? MOVE_SPEEDS : [...MOVE_SPEEDS, speed].sort((a, b) => a - b);
  return (
    <select
      id={id}
      aria-label={t("contribute:movespeed")}
      title={t("contribute:movespeed:hint")}
      value={speed}
      onChange={(e) => updateConfig((c) => void (c.contribute.movespeed = Number(e.target.value)))}
    >
      {speeds.map((s) => (
        <option key={s} value={s}>
          {tf("contribute:seconds", { seconds: s })}
        </option>
      ))}
    </select>
  );
}

/** Pause or go on, and stop: once the games under way are finished, or now. */
export function ContributeActions() {
  const phase = useStore((s) => s.contribute?.phase);
  if (!phase) return null;
  const stopping = phase === "stopping" || phase === "finishing";
  return (
    <>
      <button
        className="text-button small"
        disabled={phase !== "running" && phase !== "paused"}
        onClick={() => void togglePause()}
      >
        {t(phase === "paused" ? "contribute:resume" : "contribute:pause")}
      </button>
      <button
        className="text-button small"
        disabled={stopping}
        title={t("contribute:finish:hint")}
        onClick={() => void finishContributing()}
      >
        {t("contribute:finish")}
      </button>
      <button
        className="text-button small danger"
        disabled={phase === "stopping"}
        title={t("contribute:stop:hint")}
        onClick={() => void stopContributing()}
      >
        {t("contribute:stop")}
      </button>
    </>
  );
}

/** What KataGo is doing: starting, or the games uploaded and how fast it plays; paused or stopping. */
export function contributeSummary(status: NonNullable<ReturnType<typeof useStore.getState>["contribute"]>): string {
  if (status.phase === "stopping") return t("contribute:stopping");
  if (status.phase === "finishing") return t("contribute:finishing");
  if (!status.shown && status.phase === "starting") return status.message;
  const stats = tf("contribute:stats", {
    uploaded: status.uploaded,
    moves: status.movesPerMinute,
    visits: status.visitsPerSecond,
  });
  return status.phase === "paused" ? `${t("contribute:paused")} · ${stats}` : stats;
}

export function ContributeBar() {
  const status = useStore((s) => s.contribute);
  const watching = useStore((s) => s.contribute?.tabId != null && s.contribute.tabId === s.activeTab);
  if (!status) return null;
  const shown = status.shown;
  return (
    <div className="contribute-bar" role="status">
      <div className="contribute-text">
        <strong>{t("contribute:running")}</strong>
        <span className="contribute-summary" title={status.message}>
          {contributeSummary(status)}
        </span>
        {watching && shown && (
          <span className="contribute-game">
            {tf("contribute:shown", { id: shown.id, move: shown.move })}
            {shown.result && ` · ${tf("contribute:result", { result: shown.result })}`}
            {status.waiting > 0 && ` · ${tf("contribute:waiting", { count: status.waiting })}`}
          </span>
        )}
      </div>
      <div className="contribute-actions">
        {watching ? (
          <MoveSpeedSelect />
        ) : (
          <button className="primary small" disabled={!shown} onClick={watchGames}>
            {t("contribute:watch")}
          </button>
        )}
        <ContributeActions />
      </div>
    </div>
  );
}
