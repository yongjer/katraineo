// Following one's progress over the analyzed games of the library (src/state/library.ts): the games played under the
// user's names, how accurately they were played over time, and in which phase of the game the points went; and the
// mistake deck's history (DeckHistory.tsx).

import { useEffect, useMemo, useState, type KeyboardEvent } from "react";
import { rankLabel } from "../../core/ai";
import type { Player } from "../../core/constants";
import { t, tf } from "../../core/i18n";
import {
  boardSizes,
  filterMyGames,
  frequentNames,
  meanOf,
  myGames,
  rollingMean,
  type MyGame,
  type Phase,
} from "../../core/library";
import { platform } from "../../state/platform";
import {
  exportProgressCsv,
  forgetLibraryGame,
  loadLibrary,
  openDialog,
  openLibraryGame,
  setMyNames,
  useStore,
} from "../../state/store";
import { barPath, Delta, fmt, rankTicks, Tile, ticks, useWidth } from "../charts";
import { rankText } from "../HumanPanel";
import { Modal } from "./common";
import { DeckHistory } from "./DeckHistory";

/** The games the dashboard covers: the last 20, the last 50, or all. */
const RANGES = [20, 50, 0] as const;
/** The trend line is the mean of this many games up to each. */
const TREND_WINDOW = 10;

type View = "games" | "deck";
/** The view shown when Progress opens: the last one. */
let lastView: View = "games";

/** Open Progress on one of its views. */
export function openProgress(view: View) {
  lastView = view;
  openDialog("progress");
}

export function ProgressDialog() {
  const [view, setView] = useState<View>(lastView);
  const show = (v: View) => {
    lastView = v;
    setView(v);
  };
  const close = () => openDialog(null);
  return (
    <Modal title={t("progress:title")} onClose={close} wide>
      <div className="progress-dialog">
        <div className="tabs progress-views" role="radiogroup" aria-label={t("progress:view")}>
          {(["games", "deck"] as const).map((v) => (
            <button
              key={v}
              role="radio"
              aria-checked={view === v}
              className={view === v ? "active" : ""}
              onClick={() => show(v)}
            >
              {t(v === "games" ? "progress:games-view" : "deck:title")}
            </button>
          ))}
        </div>
        {view === "games" ? <GamesView /> : <DeckHistory />}
      </div>
    </Modal>
  );
}

function GamesView() {
  const library = useStore((s) => s.library);
  const [range, setRange] = useState<(typeof RANGES)[number]>(50);
  const [size, setSize] = useState<number | null>(null);
  const [color, setColor] = useState<Player | null>(null);
  const [query, setQuery] = useState("");
  useEffect(() => {
    void loadLibrary();
  }, []);
  const all = useMemo(() => (library ? myGames(library) : []), [library]);
  const sizes = useMemo(() => boardSizes(all), [all]);
  const activeSize = size !== null && sizes.includes(size) ? size : null;
  const filtered = useMemo(
    () => filterMyGames(all, { size: activeSize, color, query }),
    [all, activeSize, color, query],
  );
  const shown = range ? filtered.slice(-range) : filtered;
  const earlier = range ? filtered.slice(0, -range) : [];
  const clearFilters = () => {
    setSize(null);
    setColor(null);
    setQuery("");
  };
  return (
    <>
      {!library ? null : !library.games.length ? (
        <div className="progress-empty">
          <p>{t("progress:empty")}</p>
          <button className="primary" onClick={() => openDialog("batch")}>
            {t("batch:title")}
          </button>
        </div>
      ) : (
        <>
          <div className="progress-filters">
            <MyNames />
            <div className="tabs" role="radiogroup" aria-label={t("progress:range")}>
              {RANGES.map((r) => (
                <button
                  key={r}
                  role="radio"
                  aria-checked={range === r}
                  className={range === r ? "active" : ""}
                  onClick={() => setRange(r)}
                >
                  {r ? tf("progress:last", { count: r }) : t("progress:all")}
                </button>
              ))}
            </div>
            <button
              className="text-button small"
              disabled={!shown.length}
              title={tf("progress:export-hint", { count: shown.length })}
              onClick={() => void exportProgressCsv(shown)}
            >
              {t("progress:export")}
            </button>
            <button className="text-button small" onClick={() => openDialog("batch")}>
              {t("batch:title")}
            </button>
          </div>
          {all.length > 0 && (
            <div className="progress-filter-bar">
              {sizes.length > 1 && (
                <div className="tabs" role="radiogroup" aria-label={t("progress:board-size")}>
                  <button
                    role="radio"
                    aria-checked={activeSize === null}
                    className={activeSize === null ? "active" : ""}
                    onClick={() => setSize(null)}
                  >
                    {t("progress:all")}
                  </button>
                  {sizes.map((s) => (
                    <button
                      key={s}
                      role="radio"
                      aria-checked={activeSize === s}
                      className={activeSize === s ? "active" : ""}
                      onClick={() => setSize(s)}
                    >
                      {`${s}×${s}`}
                    </button>
                  ))}
                </div>
              )}
              <div className="tabs" role="radiogroup" aria-label={t("progress:color")}>
                {(
                  [
                    [null, "progress:all"],
                    ["B", "setup:black-short"],
                    ["W", "setup:white-short"],
                  ] as const
                ).map(([c, label]) => (
                  <button
                    key={c ?? "all"}
                    role="radio"
                    aria-checked={color === c}
                    className={color === c ? "active" : ""}
                    onClick={() => setColor(c)}
                  >
                    {t(label)}
                  </button>
                ))}
              </div>
              <input
                type="search"
                className="filter-search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={t("progress:search")}
                aria-label={t("progress:search")}
                spellCheck={false}
              />
            </div>
          )}
          {!all.length ? (
            <p className="progress-empty">
              {library.myNames.length ? t("progress:no-games-of-mine") : t("progress:names-first")}
            </p>
          ) : !shown.length ? (
            <div className="progress-empty">
              <p>{t("progress:no-matches")}</p>
              <button className="text-button small" onClick={clearFilters}>
                {t("progress:clear-filters")}
              </button>
            </div>
          ) : (
            <>
              <StatTiles games={shown} earlier={earlier} />
              <div className="progress-charts">
                <figure className="progress-card">
                  <figcaption>{t("progress:accuracy-chart")}</figcaption>
                  <AccuracyChart games={shown} />
                </figure>
                <figure className="progress-card">
                  <figcaption>{t("progress:phase-chart")}</figcaption>
                  <PhaseChart games={shown} />
                </figure>
              </div>
              {shown.some((g) => g.rank) && (
                <figure className="progress-card">
                  <figcaption>{t("progress:rank-chart")}</figcaption>
                  <RankChart games={shown.filter((g) => g.rank)} />
                </figure>
              )}
              <GamesTable games={shown} showSize={sizes.length > 1 && activeSize === null} />
            </>
          )}
        </>
      )}
    </>
  );
}

/** The names the user plays under, and names that play in many games as suggestions. */
function MyNames() {
  const library = useStore((s) => s.library)!;
  const [text, setText] = useState(library.myNames.join(", "));
  const suggestions = frequentNames(library.games).filter(
    (n) => !library.myNames.some((m) => m.toLowerCase() === n.toLowerCase()),
  );
  const save = (names: string[]) => {
    setText(names.join(", "));
    void setMyNames(names);
  };
  return (
    <div className="my-names">
      <label>
        <span className="field-label">{t("progress:my-names")}</span>
        <input
          value={text}
          placeholder={t("progress:my-names:hint")}
          onChange={(e) => setText(e.target.value)}
          onBlur={() => save(text.split(","))}
          onKeyDown={(e) => e.key === "Enter" && save(text.split(","))}
          spellCheck={false}
        />
      </label>
      {suggestions.length > 0 && (
        <span className="name-suggestions">
          {suggestions.map((n) => (
            <button
              key={n}
              className="chip"
              title={t("progress:add-name")}
              onClick={() => save([...library.myNames, n])}
            >
              + {n}
            </button>
          ))}
        </span>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- stat tiles
/** The mean of the ranks the games were played at, of those that have one (see rankValue). */
function meanRank(games: MyGame[]): number | null {
  const ranks = games.flatMap((g) => (g.rank ? [g.rank.rank] : []));
  return ranks.length ? ranks.reduce((s, r) => s + r, 0) / ranks.length : null;
}

function StatTiles({ games, earlier }: { games: MyGame[]; earlier: MyGame[] }) {
  const wins = games.filter((g) => g.won === true).length;
  const losses = games.filter((g) => g.won === false).length;
  const blunders = (gs: MyGame[]) => (gs.length ? meanOf(gs, "game", "blunders") : null);
  return (
    <div className="stat-tiles">
      <Tile label={t("progress:games")} value={String(games.length)}>
        {tf("progress:wins-losses", { wins, losses })}
      </Tile>
      <Tile label={t("progress:accuracy")} value={fmt(meanOf(games, "game", "accuracy"))}>
        <Delta now={meanOf(games, "game", "accuracy")} before={meanOf(earlier, "game", "accuracy")} upIsGood />
      </Tile>
      <Tile label={t("progress:loss-per-move")} value={fmt(meanOf(games, "game", "meanLoss"), 2)}>
        <Delta now={meanOf(games, "game", "meanLoss")} before={meanOf(earlier, "game", "meanLoss")} digits={2} />
      </Tile>
      <Tile label={t("progress:blunders")} value={fmt(blunders(games))}>
        <Delta now={blunders(games)} before={blunders(earlier)} />
      </Tile>
      {meanRank(games) !== null && (
        <Tile label={t("progress:rank")} value={rankLabel(meanRank(games)!)}>
          <Delta now={meanRank(games)} before={meanRank(earlier)} upIsGood unit={t("progress:rank-unit")} />
        </Tile>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- charts
/** The accuracy of each game, from 0 to 100. */
function AccuracyChart({ games }: { games: MyGame[] }) {
  const values = games.map((g) => g.stats.game!.accuracy);
  const lo = Math.max(0, Math.floor((Math.min(...values) - 5) / 10) * 10);
  const hi = Math.min(100, Math.ceil((Math.max(...values) + 5) / 10) * 10);
  const format = (v: number) => v.toFixed(1);
  return (
    <TrendChart games={games} values={values} lo={lo} hi={hi} format={format} label={t("progress:accuracy-chart")} />
  );
}

/** The rank each game was played at (src/core/rankEstimate.ts), of the games that have one. */
function RankChart({ games }: { games: MyGame[] }) {
  const values = games.map((g) => g.rank!.rank);
  // a rank of room around the games, past 20k and 9d too, so that no dot sits on the edge
  const lo = Math.max(-20, Math.floor(Math.min(...values)) - 1);
  const hi = Math.min(10, Math.ceil(Math.max(...values)) + 1);
  return (
    <TrendChart
      games={games}
      values={values}
      lo={lo}
      hi={hi}
      tickValues={rankTicks(lo, hi)}
      format={rankLabel}
      label={t("progress:rank-chart")}
    />
  );
}

/** A value of each game (gray dots) and its trend (the blue line: the mean of the last games up to each). */
function TrendChart({
  games,
  values,
  lo,
  hi,
  tickValues = ticks(lo, hi),
  format,
  label,
}: {
  games: MyGame[];
  values: number[];
  lo: number;
  hi: number;
  tickValues?: number[];
  format: (v: number) => string;
  label: string;
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const trend = rollingMean(values, TREND_WINDOW);
  const height = 220;
  const pad = { left: 36, right: 12, top: 10, bottom: 26 };
  const plotW = Math.max(1, width - pad.left - pad.right);
  const plotH = height - pad.top - pad.bottom;
  const x = (i: number) => pad.left + (games.length === 1 ? plotW / 2 : (i * plotW) / (games.length - 1));
  const y = (v: number) => pad.top + plotH - ((v - lo) / (hi - lo || 1)) * plotH;
  const nearest = (clientX: number, rect: DOMRect) => {
    const i = Math.round(((clientX - rect.left - pad.left) / plotW) * (games.length - 1));
    return Math.max(0, Math.min(games.length - 1, i));
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    const step = e.key === "ArrowLeft" ? -1 : 1;
    setHover((h) => Math.max(0, Math.min(games.length - 1, (h ?? games.length - 1) + (h === null ? 0 : step))));
  };
  const labelIdx = [...new Set([0, Math.floor((games.length - 1) / 2), games.length - 1])];
  const line = trend.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join("");
  const hovered = hover === null ? null : games[hover];
  return (
    <div className="chart" ref={ref}>
      <div className="chart-legend">
        <span>
          <svg width="10" height="10" aria-hidden>
            <circle cx="5" cy="5" r="4" className="mark-context" />
          </svg>
          {t("progress:each-game")}
        </span>
        <span>
          <svg width="16" height="10" aria-hidden>
            <line x1="1" x2="15" y1="5" y2="5" className="mark-trend-line" />
          </svg>
          {tf("progress:trend", { count: TREND_WINDOW })}
        </span>
      </div>
      {width > 0 && (
        <svg
          width={width}
          height={height}
          tabIndex={0}
          role="img"
          aria-label={label}
          onPointerMove={(e) => setHover(nearest(e.clientX, e.currentTarget.getBoundingClientRect()))}
          onPointerLeave={() => setHover(null)}
          onFocus={() => setHover(games.length - 1)}
          onBlur={() => setHover(null)}
          onKeyDown={onKey}
        >
          {tickValues.map((v) => (
            <g key={v}>
              <line className="grid" x1={pad.left} x2={width - pad.right} y1={y(v)} y2={y(v)} />
              <text className="axis" x={pad.left - 6} y={y(v)} textAnchor="end" dominantBaseline="middle">
                {format(v).replace(/\.0$/, "")}
              </text>
            </g>
          ))}
          {labelIdx.map((i) => (
            <text
              key={i}
              className="axis"
              x={x(i)}
              y={height - 8}
              textAnchor={labelIdx.length > 1 && i === 0 ? "start" : i === games.length - 1 && i ? "end" : "middle"}
            >
              {games[i].day}
            </text>
          ))}
          {hover !== null && (
            <line className="crosshair" x1={x(hover)} x2={x(hover)} y1={pad.top} y2={pad.top + plotH} />
          )}
          {values.map((v, i) => (
            <circle key={i} className="mark-context dot" cx={x(i)} cy={y(v)} r={hover === i ? 5 : 4} />
          ))}
          <path className="mark-trend-line" d={line} />
          <circle className="mark-trend dot" cx={x(trend.length - 1)} cy={y(trend[trend.length - 1])} r={4} />
        </svg>
      )}
      {hovered && hover !== null && (
        <div
          className="chart-tooltip"
          style={{ left: Math.min(Math.max(x(hover), 90), width - 90), top: Math.max(0, y(values[hover]) - 8) }}
        >
          <div className="tooltip-title">
            {hovered.day} · {opponentLabel(hovered)}
          </div>
          <div className="tooltip-row">
            <svg width="10" height="10" aria-hidden>
              <circle cx="5" cy="5" r="4" className="mark-context" />
            </svg>
            <strong>{format(values[hover])}</strong> {t("progress:each-game")}
          </div>
          <div className="tooltip-row">
            <svg width="14" height="10" aria-hidden>
              <line x1="1" x2="13" y1="5" y2="5" className="mark-trend-line" />
            </svg>
            <strong>{format(trend[hover])}</strong> {tf("progress:trend", { count: TREND_WINDOW })}
          </div>
        </div>
      )}
    </div>
  );
}

const PHASE_LABELS: [Exclude<Phase, "game">, string][] = [
  ["opening", "Opening"],
  ["midgame", "Midgame"],
  ["endgame", "Endgame"],
];

/** Mean points lost per move in each phase of the game: where the points go. */
function PhaseChart({ games }: { games: MyGame[] }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const rows = PHASE_LABELS.map(([phase, label]) => ({
    label: t(label),
    value: meanOf(games, phase, "meanLoss"),
    moves: games.reduce((s, g) => s + (g.stats[phase]?.moves ?? 0), 0),
    mistakes: meanOf(games, phase, "mistakes"),
  }));
  const max = Math.max(0.1, ...rows.map((r) => r.value ?? 0));
  const labelW = 84;
  const valueW = 44;
  const barH = 20;
  const rowH = 44;
  const plotW = Math.max(1, width - labelW - valueW);
  const height = rows.length * rowH;
  return (
    <div className="chart" ref={ref}>
      {width > 0 && (
        <svg width={width} height={height} role="img" aria-label={t("progress:phase-chart")}>
          <line className="grid" x1={labelW} x2={labelW} y1={0} y2={height} />
          {rows.map((r, i) => {
            const w = r.value === null ? 0 : (r.value / max) * plotW;
            const top = i * rowH + (rowH - barH) / 2;
            return (
              <g
                key={r.label}
                tabIndex={0}
                onPointerEnter={() => setHover(i)}
                onPointerLeave={() => setHover(null)}
                onFocus={() => setHover(i)}
                onBlur={() => setHover(null)}
              >
                <rect x={0} y={i * rowH} width={width} height={rowH} fill="transparent" />
                <text
                  className="axis-label"
                  x={labelW - 8}
                  y={top + barH / 2}
                  textAnchor="end"
                  dominantBaseline="middle"
                >
                  {r.label}
                </text>
                {w > 0 && (
                  <path
                    className={`mark-trend bar ${hover === i ? "hover" : ""}`}
                    d={barPath(labelW, top, Math.max(w, 4), barH)}
                  />
                )}
                <text className="value-label" x={labelW + w + 6} y={top + barH / 2} dominantBaseline="middle">
                  {fmt(r.value, 2)}
                </text>
              </g>
            );
          })}
        </svg>
      )}
      {hover !== null && (
        <div className="chart-tooltip" style={{ left: labelW + 120, top: hover * rowH + rowH / 2 - 10 }}>
          <div className="tooltip-title">{rows[hover].label}</div>
          <div className="tooltip-row">
            <strong>{fmt(rows[hover].value, 2)}</strong> {t("progress:loss-per-move")}
          </div>
          <div className="tooltip-row">
            <strong>{fmt(rows[hover].mistakes)}</strong> {t("progress:mistakes-per-game")}
          </div>
          <div className="tooltip-row">
            <strong>{rows[hover].moves}</strong> {t("progress:moves")}
          </div>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- table
function opponentLabel(g: MyGame): string {
  const name = g.opponent.name || "?";
  return g.opponent.rank ? `${name} (${g.opponent.rank})` : name;
}

function GamesTable({ games, showSize }: { games: MyGame[]; showSize: boolean }) {
  const newest = [...games].reverse();
  const ranks = games.some((g) => g.rank);
  return (
    <div className="progress-table-wrap">
      <table className="progress-table">
        <thead>
          <tr>
            <th>{t("progress:date")}</th>
            {showSize && <th>{t("progress:board-size")}</th>}
            <th>{t("progress:opponent")}</th>
            <th>{t("progress:result")}</th>
            <th className="num">{t("progress:accuracy")}</th>
            <th className="num">{t("progress:loss-per-move")}</th>
            <th className="num">{t("progress:blunders-short")}</th>
            {ranks && <th className="num">{t("progress:rank-short")}</th>}
            <th />
          </tr>
        </thead>
        <tbody>
          {newest.map((g) => (
            <tr key={g.entry.id}>
              <td>{g.day}</td>
              {showSize && <td>{`${g.entry.size}×${g.entry.size}`}</td>}
              <td title={g.entry.name}>
                <span
                  className={`stone-dot stone-dot-${g.color}`}
                  role="img"
                  title={t(g.color === "B" ? "progress:played-black" : "progress:played-white")}
                  aria-label={t(g.color === "B" ? "progress:played-black" : "progress:played-white")}
                />{" "}
                {opponentLabel(g)}
              </td>
              <td>{g.won === null ? g.entry.result || "–" : g.won ? t("progress:won") : t("progress:lost")}</td>
              <td className="num">{fmt(g.stats.game?.accuracy ?? null)}</td>
              <td className="num">{fmt(g.stats.game?.meanLoss ?? null, 2)}</td>
              <td className="num">{g.stats.game?.blunders ?? "–"}</td>
              {ranks && (
                <td className="num" title={g.rank ? rankText(g.rank).title : undefined}>
                  {g.rank ? rankLabel(g.rank.rank) : "–"}
                </td>
              )}
              <td className="progress-actions">
                {((g.entry.path && platform.isDesktop) || g.entry.link) && (
                  <button className="text-button small" onClick={() => openLibraryGame(g.entry)}>
                    {t("watch:open")}
                  </button>
                )}
                <button
                  className="icon-button small"
                  aria-label={t("progress:remove")}
                  title={t("progress:remove")}
                  onClick={() => void forgetLibraryGame(g.entry.id)}
                >
                  ✕
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
