// The Human tab of the info panel: the move played, judged against what players of a rank would play, and what they
// would play next next to what KataGo makes of it (src/core/humanReview.ts, src/state/human.ts).

import { HUMAN_RANKS, judgePlayedMove, topHumanMoves, type Verdict } from "../core/humanReview";
import { t, tf } from "../core/i18n";
import type { Player } from "../core/constants";
import { hasHumanModel, humanPolicy, openDialog, quizHidesAnalysis, setHumanRank, useStore } from "../state/store";
import { evalColor } from "./theme";

const VERDICTS: Record<Verdict, { label: string; explain: string; tone: "good" | "warn" | "bad" | "plain" }> = {
  "typical-mistake": { label: "human:typical", explain: "human:typical:explain", tone: "warn" },
  "rare-blunder": { label: "human:rare", explain: "human:rare:explain", tone: "bad" },
  mistake: { label: "human:mistake", explain: "human:mistake:explain", tone: "warn" },
  "fine-find": { label: "human:find", explain: "human:find:explain", tone: "good" },
  fine: { label: "human:fine", explain: "human:fine:explain", tone: "plain" },
};

const percent = (share: number) => (share >= 0.1 ? `${Math.round(share * 100)}%` : `${(share * 100).toFixed(1)}%`);
/** A move with a dot of its player's color. */
function MoveName({ player, gtp }: { player: Player; gtp: string }) {
  return (
    <span className="move-name">
      <span
        className={`stone-dot stone-dot-${player}`}
        aria-label={t(player === "B" ? "setup:black" : "setup:white")}
      />
      {gtp}
    </span>
  );
}

export function HumanPanel() {
  const game = useStore((s) => s.game);
  const rank = useStore((s) => s.config.ui.human_rank);
  const trainer = useStore((s) => s.config.trainer);
  useStore((s) => s.tick);
  const node = game?.currentNode;
  if (!node) return null;
  const rankPicker = (
    <label className="human-rank">
      <span>{t("human:rank")}</span>
      <select value={rank} onChange={(e) => setHumanRank(e.target.value)}>
        {HUMAN_RANKS.map((r) => (
          <option key={r} value={r}>
            {r}
          </option>
        ))}
      </select>
    </label>
  );
  if (!hasHumanModel())
    return (
      <div className="human-panel">
        <p className="muted">{t("human:no-model")}</p>
        <button className="text-button small" onClick={() => openDialog("settings")}>
          {t("menu:settings")}
        </button>
      </div>
    );
  if (quizHidesAnalysis(game))
    return (
      <div className="human-panel">
        <p className="muted">{t("deck:hidden")}</p>
      </div>
    );
  const policy = humanPolicy(node);
  const parentPolicy = humanPolicy(node.parent);
  const played = parentPolicy ? judgePlayedMove(node, parentPolicy) : null;
  const next = policy ? topHumanMoves(policy, node) : [];
  const best = node.candidateMoves.find((c) => c.order === 0);
  const pointsText = (lost: number | undefined) =>
    lost === undefined ? "…" : lost < 0.05 ? t("human:best") : `−${lost.toFixed(1)}`;
  const dot = (lost: number | undefined) =>
    lost === undefined ? null : (
      <span
        className="eval-dot"
        style={{ background: evalColor(lost, trainer.eval_thresholds, trainer.theme) ?? "" }}
      />
    );
  return (
    <div className="human-panel">
      {rankPicker}
      {policy === null || parentPolicy === null ? <p className="muted">{t("human:no-policy")}</p> : null}
      {node.move && node.parent && (
        <section className="human-played">
          <h3>{t("human:played")}</h3>
          {played ? (
            <>
              <p>
                <strong>
                  <MoveName player={played.move.player} gtp={played.move.gtp()} />
                </strong>{" "}
                {tf("human:played-detail", {
                  lost: played.pointsLost.toFixed(1),
                  share: percent(played.share),
                  rank,
                })}
              </p>
              <p className={`verdict verdict-${VERDICTS[played.verdict].tone}`}>
                {tf(VERDICTS[played.verdict].label, { rank })}
              </p>
              <p className="muted">{tf(VERDICTS[played.verdict].explain, { rank })}</p>
            </>
          ) : (
            <p className="muted">…</p>
          )}
        </section>
      )}
      <section className="human-next">
        <h3>{tf("human:next", { rank })}</h3>
        {policy ? (
          <table className="human-table">
            <thead>
              <tr>
                <th>{t("human:move")}</th>
                <th>{tf("human:share", { rank })}</th>
                <th className="num">KataGo</th>
              </tr>
            </thead>
            <tbody>
              {next.map(({ move, share, candidate }) => (
                <tr key={move.gtp()} className={best?.move === move.gtp() ? "best" : ""}>
                  <td>
                    <MoveName player={move.player} gtp={move.gtp()} />
                  </td>
                  <td>
                    <span className="share-bar">
                      <span style={{ width: `${Math.round(share * 100)}%` }} />
                    </span>
                    {percent(share)}
                  </td>
                  <td className="num">
                    {dot(candidate?.pointsLost)}
                    {pointsText(candidate?.pointsLost)}
                  </td>
                </tr>
              ))}
              {best && !next.some((m) => m.move.gtp() === best.move) && (
                <tr className="best">
                  <td>
                    <MoveName player={node.nextPlayer} gtp={best.move} />
                  </td>
                  <td className="muted">{t("human:katago-pick")}</td>
                  <td className="num">
                    {dot(0)}
                    {t("human:best")}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        ) : (
          <p className="muted">…</p>
        )}
      </section>
    </div>
  );
}
