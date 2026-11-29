// The mistake deck's history in Progress (src/core/deck.ts): the positions tried each day and how many were solved,
// the solve rate week by week, and the positions missed most often.

import { useEffect, useState, type KeyboardEvent } from "react";
import {
  dueCards,
  misses,
  mostMissed,
  newLeftToday,
  reviewsByDay,
  solveRateByWeek,
  type DayReviews,
  type Deck,
  type DeckCard,
  type WeekReviews,
} from "../../core/deck";
import { t, tf } from "../../core/i18n";
import { isoDay } from "../../core/library";
import { loadDeck, openDialog, startReview, useStore } from "../../state/store";
import { columnPath, Delta, Tile, ticks, useWidth } from "../charts";
import { PositionPreview } from "../PositionPreview";
import { useNow } from "../QuizBar";

/** The days the tiles and the daily chart cover, and the weeks of the solve-rate chart. */
const DAYS = 30;
const WEEKS = 12;

export function DeckHistory() {
  const deck = useStore((s) => s.deck);
  useEffect(() => {
    void loadDeck();
  }, []);
  const now = useNow();
  if (!deck) return null;
  if (!deck.cards.some((c) => c.reviews.length))
    return (
      <div className="progress-empty">
        <p>{deck.cards.length ? t("progress:deck-not-tried") : t("progress:deck-empty")}</p>
        <button className="primary" onClick={() => openDialog("deck")}>
          {t("deck:title")}
        </button>
      </div>
    );
  const days = reviewsByDay(deck, now, 2 * DAYS);
  const weeks = solveRateByWeek(deck, now, WEEKS);
  return (
    <>
      <DeckTiles deck={deck} days={days} now={now} />
      <div className="progress-charts">
        <figure className="progress-card">
          <figcaption>{tf("progress:tries-chart", { count: DAYS })}</figcaption>
          <TriesChart days={days.slice(-DAYS)} />
        </figure>
        <figure className="progress-card">
          <figcaption>{tf("progress:solve-rate-chart", { count: WEEKS })}</figcaption>
          <SolveRateChart weeks={weeks} />
        </figure>
      </div>
      <MostMissed deck={deck} />
    </>
  );
}

const sum = (days: DayReviews[], key: "solved" | "missed") => days.reduce((s, d) => s + d[key], 0);
const rate = (days: DayReviews[]) => {
  const tries = sum(days, "solved") + sum(days, "missed");
  return tries ? (100 * sum(days, "solved")) / tries : null;
};

/** The last DAYS days against the DAYS before, and what is waiting. `days` covers both periods. */
function DeckTiles({ deck, days, now }: { deck: Deck; days: DayReviews[]; now: number }) {
  const recent = days.slice(-DAYS);
  const before = days.slice(0, -DAYS);
  const tried = sum(recent, "solved") + sum(recent, "missed");
  const solveRate = rate(recent);
  const fresh = deck.cards.filter((c) => !c.reviews.length).length;
  return (
    <div className="stat-tiles">
      <Tile label={tf("progress:tries", { count: DAYS })} value={String(tried)}>
        {tf("progress:solved", { count: sum(recent, "solved") })}
      </Tile>
      <Tile
        label={tf("progress:solve-rate", { count: DAYS })}
        value={solveRate === null ? "–" : `${solveRate.toFixed(0)}%`}
      >
        <Delta
          now={solveRate}
          before={rate(before)}
          upIsGood
          digits={0}
          unit="%"
          against={tf("progress:vs-before", { count: DAYS })}
        />
      </Tile>
      <Tile label={t("progress:to-review")} value={String(dueCards(deck, now).length)}>
        {tf("progress:new-left", { count: Math.min(fresh, newLeftToday(deck, now)) })}
      </Tile>
      <Tile label={t("progress:positions")} value={String(deck.cards.length)}>
        {tf("progress:not-tried", { count: fresh })}
      </Tile>
    </div>
  );
}

/** Arrow keys move the highlighted item of a chart, as hovering does. */
function arrowKeys(count: number, setHover: (update: (h: number | null) => number | null) => void) {
  return (e: KeyboardEvent) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    const step = e.key === "ArrowLeft" ? -1 : 1;
    setHover((h) => (h === null ? count - 1 : Math.max(0, Math.min(count - 1, h + step))));
  };
}

const shortDay = (day: string) => day.slice(5);

function Legend({ items }: { items: [string, string][] }) {
  return (
    <div className="chart-legend">
      {items.map(([className, label]) => (
        <span key={label}>
          <svg width="10" height="10" aria-hidden>
            <rect width="10" height="10" rx="2" className={className} />
          </svg>
          {label}
        </span>
      ))}
    </div>
  );
}

/** The tries of each day, solved (blue) under missed (gray). */
function TriesChart({ days }: { days: DayReviews[] }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const height = 200;
  const pad = { left: 30, right: 8, top: 10, bottom: 26 };
  const plotW = Math.max(1, width - pad.left - pad.right);
  const plotH = height - pad.top - pad.bottom;
  const yTicks = ticks(0, Math.max(4, ...days.map((d) => d.solved + d.missed)));
  const hi = yTicks.at(-1)!;
  const base = pad.top + plotH;
  const band = plotW / days.length;
  const barW = Math.max(2, Math.min(18, band * 0.7));
  const h = (v: number) => (v / hi) * plotH;
  const labelIdx = [0, Math.floor((days.length - 1) / 2), days.length - 1];
  const hovered = hover === null ? null : days[hover];
  return (
    <div className="chart" ref={ref}>
      <Legend
        items={[
          ["mark-trend", t("progress:solved-legend")],
          ["mark-context", t("progress:missed-legend")],
        ]}
      />
      {width > 0 && (
        <svg
          width={width}
          height={height}
          tabIndex={0}
          role="img"
          aria-label={tf("progress:tries-chart", { count: days.length })}
          onPointerMove={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            const i = Math.floor((e.clientX - rect.left - pad.left) / band);
            setHover(i >= 0 && i < days.length ? i : null);
          }}
          onPointerLeave={() => setHover(null)}
          onFocus={() => setHover(days.length - 1)}
          onBlur={() => setHover(null)}
          onKeyDown={arrowKeys(days.length, setHover)}
        >
          {yTicks.map((v) => (
            <g key={v}>
              <line className="grid" x1={pad.left} x2={width - pad.right} y1={base - h(v)} y2={base - h(v)} />
              <text className="axis" x={pad.left - 6} y={base - h(v)} textAnchor="end" dominantBaseline="middle">
                {v}
              </text>
            </g>
          ))}
          {labelIdx.map((i, k) => (
            <text
              key={i}
              className="axis"
              x={pad.left + (i + 0.5) * band}
              y={height - 8}
              textAnchor={k === 0 ? "start" : k === 2 ? "end" : "middle"}
            >
              {shortDay(days[i].day)}
            </text>
          ))}
          {days.map((d, i) => {
            const x0 = pad.left + i * band + (band - barW) / 2;
            const solved = h(d.solved);
            // a 2px gap in the color of the surface keeps the two parts of a bar apart
            const gap = d.solved && d.missed ? 2 : 0;
            const missed = Math.max(d.missed ? 1 : 0, h(d.missed) - gap);
            return (
              <g key={d.day} className={hover === i ? "hover" : ""}>
                {d.solved > 0 && <path className="mark-trend bar" d={columnPath(x0, base, barW, solved, !d.missed)} />}
                {d.missed > 0 && (
                  <path className="mark-context bar" d={columnPath(x0, base - solved - gap, barW, missed)} />
                )}
              </g>
            );
          })}
        </svg>
      )}
      {hovered && hover !== null && (
        <div
          className="chart-tooltip"
          style={{
            left: Math.min(Math.max(pad.left + (hover + 0.5) * band, 80), width - 80),
            top: Math.max(0, base - h(hovered.solved + hovered.missed) - 8),
          }}
        >
          <div className="tooltip-title">{hovered.day}</div>
          <div className="tooltip-row">
            <strong>{hovered.solved}</strong> {t("progress:solved-legend")}
          </div>
          <div className="tooltip-row">
            <strong>{hovered.missed}</strong> {t("progress:missed-legend")}
          </div>
        </div>
      )}
    </div>
  );
}

/** The share of tries solved each week; a week without tries leaves a gap in the line. */
function SolveRateChart({ weeks }: { weeks: WeekReviews[] }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const height = 200;
  const pad = { left: 40, right: 12, top: 10, bottom: 26 };
  const plotW = Math.max(1, width - pad.left - pad.right);
  const plotH = height - pad.top - pad.bottom;
  const x = (i: number) => pad.left + (i * plotW) / Math.max(1, weeks.length - 1);
  const y = (rate: number) => pad.top + plotH - rate * plotH;
  let line = "";
  weeks.forEach((w, i) => {
    if (w.rate === null) return;
    const joined = i > 0 && weeks[i - 1].rate !== null;
    line += `${joined ? "L" : "M"}${x(i).toFixed(1)},${y(w.rate).toFixed(1)}`;
  });
  const labelIdx = [0, Math.floor((weeks.length - 1) / 2), weeks.length - 1];
  const hovered = hover === null ? null : weeks[hover];
  return (
    <div className="chart" ref={ref}>
      <div className="chart-legend">
        <span>
          <svg width="16" height="10" aria-hidden>
            <line x1="1" x2="15" y1="5" y2="5" className="mark-trend-line" />
          </svg>
          {t("progress:solve-rate-legend")}
        </span>
      </div>
      {width > 0 && (
        <svg
          width={width}
          height={height}
          tabIndex={0}
          role="img"
          aria-label={tf("progress:solve-rate-chart", { count: weeks.length })}
          onPointerMove={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            const i = Math.round(((e.clientX - rect.left - pad.left) / plotW) * (weeks.length - 1));
            setHover(Math.max(0, Math.min(weeks.length - 1, i)));
          }}
          onPointerLeave={() => setHover(null)}
          onFocus={() => setHover(weeks.length - 1)}
          onBlur={() => setHover(null)}
          onKeyDown={arrowKeys(weeks.length, setHover)}
        >
          {[0, 0.25, 0.5, 0.75, 1].map((v) => (
            <g key={v}>
              <line className="grid" x1={pad.left} x2={width - pad.right} y1={y(v)} y2={y(v)} />
              <text className="axis" x={pad.left - 6} y={y(v)} textAnchor="end" dominantBaseline="middle">
                {`${v * 100}%`}
              </text>
            </g>
          ))}
          {labelIdx.map((i, k) => (
            <text
              key={i}
              className="axis"
              x={x(i)}
              y={height - 8}
              textAnchor={k === 0 ? "start" : k === 2 ? "end" : "middle"}
            >
              {shortDay(weeks[i].start)}
            </text>
          ))}
          {hover !== null && (
            <line className="crosshair" x1={x(hover)} x2={x(hover)} y1={pad.top} y2={pad.top + plotH} />
          )}
          <path className="mark-trend-line" d={line} />
          {weeks.map(
            (w, i) =>
              w.rate !== null && (
                <circle key={w.start} className="mark-trend dot" cx={x(i)} cy={y(w.rate)} r={hover === i ? 5 : 4} />
              ),
          )}
        </svg>
      )}
      {hovered && hover !== null && (
        <div
          className="chart-tooltip"
          style={{ left: Math.min(Math.max(x(hover), 80), width - 80), top: Math.max(0, y(hovered.rate ?? 1) - 8) }}
        >
          <div className="tooltip-title">{tf("progress:week-of", { day: hovered.start })}</div>
          <div className="tooltip-row">
            <strong>{hovered.rate === null ? "–" : `${(hovered.rate * 100).toFixed(0)}%`}</strong>{" "}
            {t("progress:solve-rate-legend")}
          </div>
          <div className="tooltip-row">
            <strong>{hovered.tries}</strong> {t("progress:tries-legend")}
          </div>
        </div>
      )}
    </div>
  );
}

function MostMissed({ deck }: { deck: Deck }) {
  const cards = mostMissed(deck);
  if (!cards.length) return null;
  return (
    <section className="deck-section">
      <h3>{t("progress:most-missed")}</h3>
      <div className="progress-table-wrap">
        <table className="progress-table deck-table">
          <thead>
            <tr>
              <th>
                <span className="visually-hidden">{t("deck:position")}</span>
              </th>
              <th>{t("deck:game")}</th>
              <th>{t("deck:move")}</th>
              <th className="num">{t("progress:missed-legend")}</th>
              <th>{t("progress:last-try")}</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {cards.map((card) => (
              <tr key={card.id}>
                <td className="deck-preview">
                  <PositionPreview sgf={card.sgf} />
                </td>
                <td className="deck-game" title={card.source.path ?? card.source.name}>
                  <CardSource card={card} />
                </td>
                <td>
                  {card.answers
                    ? t("deck:problem")
                    : tf("deck:move-at", { move: card.played, number: card.moveNumber })}
                </td>
                <td className="num">{`${misses(card)}/${card.reviews.length}`}</td>
                <td>{isoDay(card.reviews.at(-1)!.at)}</td>
                <td className="deck-actions">
                  <button className="text-button small" onClick={() => void startReview([card.id])}>
                    {t("deck:practice")}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

/** Where a card comes from: the date and players of its game, or the problem's file. */
export function CardSource({ card }: { card: DeckCard }) {
  if (card.answers) return <>{card.source.name}</>;
  return (
    <>
      {card.source.date && <span className="muted">{card.source.date} </span>}
      {`${card.source.black || "?"} – ${card.source.white || "?"}`}
    </>
  );
}
