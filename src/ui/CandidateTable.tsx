// KataGo's candidate moves for the current position as a table (the Details tab): points lost, score, win rate, visits
// and policy prior, best first. A row's variation is shown on the board while the mouse is over it or it has the focus,
// as over a hint; its button plays the move.

import { create } from "zustand";
import type { GameNode } from "../core/gameNode";
import { t, tf } from "../core/i18n";
import { Move, type Coords } from "../core/move";
import { formatVisits } from "../core/utils";
import { playAt, useStore } from "../state/store";
import { evalColor } from "./theme";

/** The most rows shown. */
const MAX_ROWS = 20;

/** The variation of the row the mouse or the focus is on: of which node, where its move is, and its moves. */
export interface RowPreview {
  node: number;
  coords: Coords;
  pv: string[];
}
export const useRowPreview = create<{ preview: RowPreview | null }>(() => ({ preview: null }));
const showRow = (preview: RowPreview | null) => useRowPreview.setState({ preview });

export function CandidateTable({ node }: { node: GameNode }) {
  const trainer = useStore((s) => s.config.trainer);
  const candidates = node.analysisExists ? node.candidateMoves.filter((c) => c.visits > 0).slice(0, MAX_ROWS) : [];
  if (!candidates.length) return null;
  const player = node.nextPlayer;
  return (
    <table className="candidates" onMouseLeave={() => showRow(null)}>
      <caption>{t("candidates:title")}</caption>
      <thead>
        <tr>
          <th scope="col">{t("candidates:move")}</th>
          <th scope="col">{t("stats:pointslost")}</th>
          <th scope="col">{t("top_move_score")}</th>
          <th scope="col">{t("top_move_winrate")}</th>
          <th scope="col">{t("top_move_visits")}</th>
          <th scope="col">{t("candidates:prior")}</th>
        </tr>
      </thead>
      <tbody>
        {candidates.map((c) => {
          const move = Move.fromGtp(c.move, player);
          const preview = move.coords
            ? { node: node.id, coords: move.coords, pv: c.pv?.length ? c.pv : [c.move] }
            : null;
          const lost = Math.max(0, c.pointsLost);
          return (
            <tr key={c.move} onMouseEnter={() => showRow(preview)}>
              <th scope="row">
                <button
                  className="candidate-move"
                  style={{ borderColor: evalColor(lost, trainer.eval_thresholds, trainer.theme) ?? undefined }}
                  title={tf("candidates:play", { move: c.move })}
                  onFocus={() => showRow(preview)}
                  onBlur={() => showRow(null)}
                  onClick={() => {
                    showRow(null);
                    playAt(move.coords);
                  }}
                >
                  {c.move}
                </button>
              </th>
              <td>{lost.toFixed(1)}</td>
              <td>{node.formatScore(c.scoreLead)}</td>
              <td>{node.formatWinrate(c.winrate)}</td>
              <td title={String(c.visits)}>{formatVisits(c.visits)}</td>
              <td>{c.prior !== undefined ? `${(100 * c.prior).toFixed(1)}%` : "–"}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
