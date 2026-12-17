// Score / win rate / point loss graph over the line through the current move (katrain/gui/widgets/graph.py).

import { useMemo, useRef, useState } from "react";
import { t } from "../core/i18n";
import { analysisHiddenBy, goTo, hiddenMessage, updateConfig, useStore } from "../state/store";
import { pointLossRange, pointLossSeries } from "./graphData";
import { evalColor } from "./theme";

const W = 1000;
const H = 300;
/** the widest a point loss bar gets, in graph units */
const MAX_BAR = 12;

export function Graph() {
  const game = useStore((s) => s.game);
  const tick = useStore((s) => s.tick);
  const show = useStore((s) => s.config.ui.graph);
  const trainer = useStore((s) => s.config.trainer);
  const hiddenBy = useStore(analysisHiddenBy);
  const ref = useRef<SVGSVGElement>(null);
  const [hover, setHover] = useState<number | null>(null);

  const data = useMemo(() => {
    if (!game) return null;
    const nodes = game.mainLineThroughCurrent;
    const scores = nodes.map((n) => n.score);
    const winrates = nodes.map((n) => n.winrate);
    const losses = pointLossSeries(nodes);
    const maxAbs = Math.max(5, ...scores.filter((s): s is number => s !== null).map(Math.abs));
    const scoreRange = Math.ceil(maxAbs / 5) * 5;
    const lossRange = pointLossRange(losses);
    const n = Math.max(nodes.length - 1, 1);
    const x = (i: number) => (i / n) * W;
    const path = (values: (number | null)[], y: (v: number) => number) => {
      let d = "";
      let pen = false;
      values.forEach((v, i) => {
        if (v === null || v === undefined) {
          pen = false;
          return;
        }
        d += `${pen ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`;
        pen = true;
      });
      return d;
    };
    const scorePath = path(scores, (v) => H / 2 - (v / scoreRange) * (H / 2));
    const winratePath = path(winrates, (v) => H - v * H);
    const current = nodes.indexOf(game.currentNode);
    return { nodes, losses, scorePath, winratePath, scoreRange, lossRange, current, x };
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- the game changes in place: tick counts its changes
  }, [game, tick]);

  if (!game || !data) return null;
  if (hiddenBy)
    return (
      <div className="graph panel locked">
        <span className="muted">{t(hiddenMessage(hiddenBy))}</span>
      </div>
    );
  const { nodes, losses, scorePath, winratePath, scoreRange, lossRange, current, x } = data;
  const cn = game.currentNode;
  const cnLoss = losses[current] ?? null;

  /** The place in the line of the move under the pointer. */
  const indexAt = (clientX: number): number | null => {
    const rect = ref.current?.getBoundingClientRect();
    if (!rect || !rect.width) return null;
    const ix = Math.round(((clientX - rect.left) / rect.width) * (nodes.length - 1));
    return Math.max(0, Math.min(nodes.length - 1, ix));
  };
  const onClick = (e: React.MouseEvent) => {
    const ix = indexAt(e.clientX);
    if (ix !== null) goTo(nodes[ix]);
  };
  // the tooltip follows a mouse: a tap on a touch screen goes to the move
  const onPointerMove = (e: React.PointerEvent) => setHover(e.pointerType === "mouse" ? indexAt(e.clientX) : null);

  // Point loss bars from the middle line, the way the mistake moved the score: down for Black's, up for White's.
  const barWidth = Math.min(MAX_BAR, (W / nodes.length) * 0.7);
  const bars = show.pointloss
    ? losses.map((p) => {
        if (!p || p.loss <= 0) return null;
        const h = (Math.min(p.loss, lossRange) / lossRange) * (H / 2);
        const left = Math.min(Math.max(x(p.index) - barWidth / 2, 0), W - barWidth);
        return (
          <rect
            key={p.index}
            x={left}
            y={p.player === "B" ? H / 2 : H / 2 - h}
            width={barWidth}
            height={h}
            className={`graph-bar ${p.player}`}
            style={{ fill: evalColor(p.loss, trainer.eval_thresholds, trainer.theme) ?? undefined }}
          />
        );
      })
    : null;

  const hovered = hover !== null ? nodes[hover] : null;
  const hoveredLoss = hover !== null ? losses[hover] : null;
  const hoverFrac = hover !== null ? x(hover) / W : 0;

  return (
    <div className="graph panel">
      <div className="graph-header">
        <label className="legend score">
          <input
            type="checkbox"
            checked={show.score}
            onChange={() => updateConfig((c) => void (c.ui.graph.score = !c.ui.graph.score))}
          />
          {t("tab:score")}
          {show.score && cn.score !== null && <b>{cn.formatScore()}</b>}
        </label>
        <label className="legend winrate">
          <input
            type="checkbox"
            checked={show.winrate}
            onChange={() => updateConfig((c) => void (c.ui.graph.winrate = !c.ui.graph.winrate))}
          />
          {t("tab:winrate")}
          {show.winrate && cn.winrate !== null && <b>{cn.formatWinrate()}</b>}
        </label>
        <label className="legend pointloss">
          <input
            type="checkbox"
            checked={show.pointloss}
            onChange={() => updateConfig((c) => void (c.ui.graph.pointloss = !c.ui.graph.pointloss))}
          />
          {t("tab:points")}
          {show.pointloss && cnLoss && <b>{lossText(cnLoss.player, cnLoss.loss)}</b>}
        </label>
        <span className="graph-range">±{scoreRange}</span>
      </div>
      <div className="graph-plot">
        <svg
          ref={ref}
          viewBox={`0 0 ${W} ${H}`}
          preserveAspectRatio="none"
          onClick={onClick}
          onPointerMove={onPointerMove}
          onPointerLeave={() => setHover(null)}
          className="graph-svg"
        >
          <rect x={0} y={0} width={W} height={H / 2} className="graph-bg-b" />
          <rect x={0} y={H / 2} width={W} height={H / 2} className="graph-bg-w" />
          <line x1={0} y1={H / 2} x2={W} y2={H / 2} className="graph-mid" />
          {bars}
          {show.winrate && <path d={winratePath} className="graph-line winrate" />}
          {show.score && <path d={scorePath} className="graph-line score" />}
          {current >= 0 && <line x1={x(current)} y1={0} x2={x(current)} y2={H} className="graph-cursor" />}
          {hover !== null && hover !== current && (
            <line x1={x(hover)} y1={0} x2={x(hover)} y2={H} className="graph-hover" />
          )}
        </svg>
        {hovered && (
          <div
            className="graph-tip"
            role="tooltip"
            style={hoverFrac > 0.5 ? { right: `${(1 - hoverFrac) * 100}%` } : { left: `${hoverFrac * 100}%` }}
          >
            <b>
              {t("move").replace("{number}", String(hovered.depth))}
              {hovered.move && ` · ${t(`short color ${hovered.move.player}`)} ${hovered.move.gtp()}`}
            </b>
            {show.score && hovered.score !== null && <span className="tip score">{hovered.formatScore()}</span>}
            {show.winrate && hovered.winrate !== null && <span className="tip winrate">{hovered.formatWinrate()}</span>}
            {show.pointloss && hoveredLoss && (
              <span className="tip pointloss">
                {t("tab:points")} {lossText(hoveredLoss.player, hoveredLoss.loss)}
              </span>
            )}
          </div>
        )}
      </div>
      <div className="graph-footer">
        <span>{t("move").replace("{number}", String(cn.depth))}</span>
        <span>{nodes.length - 1}</span>
      </div>
    </div>
  );
}

/** A move's point loss, e.g. "B 3.2". */
function lossText(player: "B" | "W", loss: number): string {
  return `${t(`short color ${player}`)} ${loss.toFixed(1)}`;
}
