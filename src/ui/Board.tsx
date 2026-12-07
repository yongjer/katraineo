// The go board, ported from katrain/gui/badukpan.py. Drawn as SVG in board units: one grid cell = 1.

import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  MODE_PLAY,
  PLAYER_AI,
  TOP_MOVE_DELTA_SCORE,
  TOP_MOVE_DELTA_WINRATE,
  TOP_MOVE_NOTHING,
  TOP_MOVE_SCORE,
  TOP_MOVE_VISITS,
  TOP_MOVE_WINRATE,
  type Player,
} from "../core/constants";
import { GameNode, type CandidateMove, type Markup } from "../core/gameNode";
import { humanProfile, topHumanMoves } from "../core/humanReview";
import { t, tf } from "../core/i18n";
import { Move, type Coords } from "../core/move";
import { formatVisits, varToGrid } from "../core/utils";
import { addPvToTree, analysisHiddenBy, editAt, finishRegionSelect, playAt, useStore } from "../state/store";
import { announce, pointText } from "./Announcer";
import { boardView, cellsBetween, type BoardView } from "./boardView";
import { useRowPreview } from "./CandidateTable";
import { ContextMenu } from "./ContextMenu";
import { previewPv, shownMoves, usePvPreview, wheelPvDepth } from "./pvPreview";

/** The system asks for less motion: variations are shown whole, not played out. */
const reducedMotion = () =>
  typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
import { useShortcutLabels } from "./shortcuts";
import type { AnalysisToggles, AppearanceSettings } from "../state/config";
import { stoneOwnership, territorySquares } from "./territory";
import { THEME, boardLook, evalColor, evalPalette, type STONE_STYLES } from "./theme";
import { woodTexture } from "./woodTexture";

const STONE_R = THEME.stoneRadius;
/** A stone of which nobody knows yet whose it will be. */
const UNKNOWN = { opacity: 1, mark: null };
const NO_TOGGLES: AnalysisToggles = {
  show_children: false,
  eval: false,
  hints: false,
  policy: false,
  ownership: false,
  human: false,
};

interface PvOverlay {
  moves: string[];
  startPlayer: Player;
}

function formatLoss(x: number, extraPrecision: boolean): string {
  if (extraPrecision) {
    if (Math.abs(x) < 0.005) return "0.0";
    if (x > 0 && x <= 0.995) return "+" + x.toFixed(2).slice(1);
    if (x < 0 && x >= -0.995) return "-" + x.toFixed(2).slice(2);
  }
  const s = x.toFixed(1);
  return x >= 0 && !s.startsWith("-") ? `+${s}` : s;
}

export function Board() {
  const game = useStore((s) => s.game);
  const tick = useStore((s) => s.tick);
  const config = useStore((s) => s.config);
  const mode = useStore((s) => s.mode);
  const aiThinking = useStore((s) => s.aiThinking);
  const teachingStatus = useStore((s) => s.status?.level === "teaching");
  const svgRef = useRef<SVGSVGElement>(null);
  const [hover, setHover] = useState<Coords | null>(null);
  // the keyboard's cursor: shown and moved by the arrow keys while the board has the focus from the keyboard (when
  // a click gave it the focus, the arrow keys go on stepping through the game)
  const [cursor, setCursor] = useState<Coords | null>(null);
  const [keyboard, setKeyboard] = useState(false);
  // touch screens: the point tapped once, to be played by a second tap (general.touch_confirm)
  const pointerType = useRef("mouse");
  const [pending, setPending] = useState<{ node: GameNode; coords: Coords } | null>(null);
  const touchConfirm = useStore((s) => s.config.general.touch_confirm);
  const selecting = useStore((s) => s.selectingRegion);
  const setupTool = useStore((s) => s.setupTool);
  const showCoords = useStore((s) => s.showCoords);
  const rotation = useStore((s) => s.rotation);
  const [sizeX, sizeY] = game?.boardSize ?? [19, 19];
  const view = useMemo(() => boardView([sizeX, sizeY], rotation), [sizeX, sizeY, rotation]);
  const appearance = useStore((s) => s.config.ui.appearance);
  const themes = useStore((s) => s.themes.list);
  const style = useMemo(() => boardLook(appearance, themes), [appearance, themes]);
  const { territory, stoneMarks } = style;
  const look: StoneLook = style.stonePictures ? "picture" : style.stones === "slate-shell" ? "shell" : "plain";
  const [box, setBox] = useState<[number, number, number, number] | null>(null);
  const justSelected = useRef(false); // the click that ends a region selection must not play a stone
  const [boardMenu, setBoardMenu] = useState<{
    x: number;
    y: number;
    coords: Coords;
    pv: string[];
    shown: number;
  } | null>(null);
  const closeBoardMenu = useCallback(() => setBoardMenu(null), []);
  const key = useShortcutLabels();

  // a position of the mistake deck shows none of KataGo's hints until a move is played and judged, and Lock AI none
  // until the game is over
  const hideAnalysis = useStore((s) => !!analysisHiddenBy(s));
  const toggles = hideAnalysis ? NO_TOGGLES : config.ui[mode];
  const trainer = config.trainer;
  const humanRank = config.ui.human_rank;
  const theme = trainer.theme;

  const content = useMemo(() => {
    if (!game) return null;
    const [sx, sy] = game.boardSize;
    const at = view.toScreen;
    const cn = game.currentNode;
    const nextPlayer = cn.nextPlayer;
    const stoneGrid = game.stoneGrid;
    const endResult = game.endResult;
    const layers: ReactNode[] = [];

    // ---------------------------------------------------- ownership
    const ownership = cn.ownership ?? cn.parent?.ownership ?? null;
    let ownershipGrid: number[][] | null = null;
    const undone = cn.children.at(-1);
    if (toggles.ownership && ownership) {
      let grid: number[][];
      let lossColor: string | null = null;
      if (teachingStatus && undone?.autoUndo && undone.ownership && undone.move) {
        // teaching undo: show where the undone move lost territory
        const sign = undone.move.player === "B" ? -1 : 1;
        grid = varToGrid(
          undone.ownership.map((o, i) => Math.max(0, sign * (o - ownership[i]))),
          [sx, sy],
        );
        lossColor = evalPalette(theme)[1];
      } else grid = ownershipGrid = varToGrid(ownership, [sx, sy]);
      const squares = territorySquares(grid, territory).map(({ x, y, owner, size, opacity }) => {
        const [cx, cy] = at([x, y]);
        const key = `o${x},${y}`;
        const square = { x: cx - size / 2, y: cy - size / 2, width: size, height: size };
        if (territory === "marks" && !lossColor) return <rect key={key} {...square} className={`mark mark-${owner}`} />;
        return (
          <rect
            key={key}
            {...square}
            fill={lossColor ?? THEME.ownership[owner]}
            opacity={lossColor && territory !== "marks" ? opacity * THEME.hintsAlpha : opacity}
          />
        );
      });
      layers.push(
        <g key="ownership" clipPath="url(#board-clip)">
          {/* squares side by side have no seams between them without antialiasing */}
          <g
            filter={territory === "blended" ? "url(#territory-blur)" : undefined}
            shapeRendering={territory === "shaded" || territory === "blocks" ? "crispEdges" : undefined}
          >
            {squares}
          </g>
        </g>,
      );
    }

    // ---------------------------------------------------- policy
    let policy = cn.policy;
    if (
      !policy &&
      cn.parent?.policy &&
      config.ui.players[cn.player].type === PLAYER_AI &&
      config.ui.players[nextPlayer].type === PLAYER_AI
    ) {
      policy = cn.parent.policy; // AI self-play: allow one step out of date
    }
    if (toggles.policy && policy) {
      const grid = varToGrid(policy, [sx, sy]);
      const best = Math.max(...policy);
      const colors = evalPalette(theme);
      const items: ReactNode[] = [];
      for (let y = 0; y < sy; y++) {
        for (let x = 0; x < sx; x++) {
          const p = grid[y][x];
          if (p < 0) continue;
          const order = Math.max(0, 5 + Math.trunc(Math.log10(Math.max(1e-9, p - 1e-9))));
          const big = p > 1e-4;
          const [cx, cy] = at([x, y]);
          items.push(
            <g key={`p${x},${y}`}>
              {big && <circle cx={cx} cy={cy} r={STONE_R * THEME.hintScale * 0.98} className="hint-bg" />}
              <circle
                cx={cx}
                cy={cy}
                r={STONE_R * THEME.hintScale * (big ? 0.95 : 0.5)}
                fill={colors[Math.min(order, colors.length - 1)]}
                opacity={THEME.policyAlpha}
              />
              {big && (
                <text x={cx} y={cy} className="hint-text single">
                  {`${(100 * p).toFixed(2).slice(0, 4)}%`}
                </text>
              )}
              {p === best && (
                <circle cx={cx} cy={cy} r={STONE_R - 0.03} className="top-ring" opacity={THEME.policyAlpha} />
              )}
            </g>,
          );
        }
      }
      layers.push(<g key="policy">{items}</g>);
    }

    // ---------------------------------------------------- stones
    const showDotsFor: Record<Player, boolean> = {
      B: trainer.eval_show_ai || config.ui.players.B.type !== PLAYER_AI,
      W: trainer.eval_show_ai || config.ui.players.W.type !== PLAYER_AI,
    };
    const markup = cn.markup;
    // no move marker, number or evaluation dot under a mark
    const marked = new Set(markup.map((m) => `${m.coords[0]},${m.coords[1]}`));
    const drawn = new Set<string>();
    const stones: ReactNode[] = [];
    const nodes = cn.nodesFromRoot.reverse();
    let realized: number | null = null;
    nodes.forEach((node, i) => {
      const pl = node.pointsLost;
      let evalScale = 1;
      if (pl && realized) {
        if (pl <= 0.5 && realized <= 1.5) evalScale = 0;
        else evalScale = Math.min(1, Math.max(0, realized / pl));
      }
      const placements = node.placements;
      for (const m of [...node.moves, ...placements]) {
        if (!m.coords) continue;
        const key = `${m.coords[0]},${m.coords[1]}`;
        if (stoneGrid[m.coords[1]][m.coords[0]] !== m.player || drawn.has(key)) continue;
        drawn.add(key);
        const isPlacement = placements.includes(m);
        const evalOn = toggles.eval && showDotsFor[m.player] && i < trainer.eval_on_show_last && !marked.has(key);
        const evalCol = evalOn && pl !== null ? evalColor(pl, trainer.eval_thresholds, theme, trainer.show_dots) : null;
        const newMove = cn.move?.coords && m.sameCoords(cn.move) && !cn.ownership;
        const own = ownershipGrid && !newMove ? ownershipGrid[m.coords[1]][m.coords[0]] : null;
        const { opacity, mark } = own === null ? UNKNOWN : stoneOwnership(m.player, own, { territory, stoneMarks });
        const [x, y] = at(m.coords);
        stones.push(
          <Stone
            key={key}
            x={x}
            y={y}
            player={m.player}
            opacity={opacity}
            markOwner={mark?.owner}
            markSize={mark?.size}
            evalColor={evalCol}
            evalScale={evalScale}
            last={i === 0 && !isPlacement && !marked.has(key)}
            number={config.trainer.show_move_numbers && !marked.has(key) ? node.depth : null}
            look={look}
          />,
        );
      }
      realized = node.parentRealizedPointsLost;
    });
    // stones present on the board but not found walking the moves (should not happen) are still drawn
    for (let y = 0; y < sy; y++) {
      for (let x = 0; x < sx; x++) {
        const p = stoneGrid[y][x];
        if (!p || drawn.has(`${x},${y}`)) continue;
        const [cx, cy] = at([x, y]);
        stones.push(<Stone key={`x${x},${y}`} x={cx} y={cy} player={p} look={look} />);
      }
    }
    layers.push(<g key="stones">{stones}</g>);

    // ---------------------------------------------------- hints (top moves)
    const hintTargets: { coords: Coords; pv: string[] }[] = [];
    let topMoveCoords: Coords | null = null;
    let hintMoves: CandidateMove[] = toggles.hints && !toggles.policy && !endResult ? cn.candidateMoves : [];
    if (!hintMoves.length && teachingStatus) {
      // after a teaching undo, show the evaluation of the move that was undone
      const undoneMoves = new Set(cn.children.filter((c) => c.autoUndo && c.move).map((c) => c.move!.gtp()));
      hintMoves = cn.candidateMoves.filter((m) => undoneMoves.has(m.move));
    }
    if (hintMoves.length) {
      const childMoves = new Set(cn.children.map((c) => c.move?.gtp()).filter(Boolean));
      const show = [trainer.top_moves_show, trainer.top_moves_show_secondary].filter(
        (o) => o && o !== TOP_MOVE_NOTHING,
      );
      const sign = GameNode.playerSign(nextPlayer);
      const items: ReactNode[] = [];
      for (const d of hintMoves) {
        const move = Move.fromGtp(d.move);
        if (!move.coords) continue;
        const best = (d.order ?? 99) === 0;
        let scale = THEME.hintScale;
        let textOn = true;
        let alpha = THEME.hintsAlpha;
        if (d.visits < trainer.low_visits && !best && !childMoves.has(d.move)) {
          scale = THEME.uncertainHintScale;
          textOn = false;
          alpha = THEME.hintsLoAlpha;
        }
        if (d.pv) hintTargets.push({ coords: move.coords, pv: d.pv });
        const [x, y] = at(move.coords);
        const values: Record<string, string> = {
          [TOP_MOVE_DELTA_SCORE]: formatLoss(-d.pointsLost, trainer.extra_precision),
          [TOP_MOVE_SCORE]: (sign * d.scoreLead).toFixed(1),
          [TOP_MOVE_WINRATE]: (100 * (sign === 1 ? d.winrate : 1 - d.winrate)).toFixed(1),
          [TOP_MOVE_DELTA_WINRATE]: `${-d.winrateLost >= 0 ? "+" : ""}${(-100 * d.winrateLost).toFixed(1)}%`,
          [TOP_MOVE_VISITS]: formatVisits(d.visits),
        };
        const col = evalColor(d.pointsLost, trainer.eval_thresholds, theme)!;
        items.push(
          <g key={`h${d.move}`} className="hint">
            {textOn && show.length > 0 && <circle cx={x} cy={y} r={STONE_R * scale * 0.98} className="hint-bg" />}
            <circle cx={x} cy={y} r={STONE_R * scale} fill={col} opacity={alpha} />
            {textOn && show.length === 1 && (
              <text x={x} y={y} className="hint-text single">
                {values[show[0]]}
              </text>
            )}
            {textOn && show.length === 2 && (
              <>
                <text x={x} y={y - 0.12} className="hint-text primary">
                  {values[show[0]]}
                </text>
                <text x={x} y={y + 0.2} className="hint-text secondary">
                  {values[show[1]]}
                </text>
              </>
            )}
            {best && <circle cx={x} cy={y} r={STONE_R - 0.03} className="top-ring" />}
          </g>,
        );
        if (best) topMoveCoords = move.coords;
      }
      layers.push(<g key="hints">{items}</g>);
    }

    // ---------------------------------------------------- human moves: what players of the rank would play
    const humanPolicy = toggles.human && !endResult ? cn.humanPolicies.get(humanProfile(humanRank)) : null;
    if (humanPolicy) {
      const moves = topHumanMoves(humanPolicy, cn);
      const most = moves[0]?.share || 1;
      const items: ReactNode[] = [];
      for (const { move, share } of moves) {
        if (!move.coords) continue;
        const [x, y] = at(move.coords);
        items.push(
          <g key={`hu${move.gtp()}`} className="human-move">
            <circle cx={x} cy={y} r={STONE_R * 0.9} className="human-ring" strokeWidth={0.04 + (0.07 * share) / most} />
            <text x={x + STONE_R * 0.78} y={y - STONE_R * 0.78} className="human-share">
              {Math.round(share * 100)}
            </text>
          </g>,
        );
      }
      layers.push(<g key="human">{items}</g>);
    }

    // ---------------------------------------------------- next moves (children)
    if (toggles.show_children) {
      const items: ReactNode[] = [];
      for (const child of cn.children) {
        const m = child.move;
        if (!m?.coords) continue;
        if (child.analysisExists)
          hintTargets.push({ coords: m.coords, pv: [m.gtp(), ...(child.candidateMoves[0]?.pv ?? [])] });
        const top = topMoveCoords && m.sameCoords(new Move(topMoveCoords));
        const [x, y] = at(m.coords);
        items.push(
          <g key={`c${child.id}`}>
            {!top && <circle cx={x} cy={y} r={STONE_R - 0.03} className={`child-ring contrast-${child.player}`} />}
            <circle
              cx={x}
              cy={y}
              r={STONE_R - 0.03}
              className={`child-ring dashed-${child.player} ${top ? "short" : ""}`}
            />
          </g>,
        );
      }
      layers.push(<g key="children">{items}</g>);
    }

    // ---------------------------------------------------- region of interest
    if (game.regionOfInterest) {
      const [xmin, xmax, ymin, ymax] = game.regionOfInterest;
      const { x, y, w, h } = cellsBetween(view, [xmin, ymin], [xmax, ymax]);
      layers.push(<rect key="roi" x={x - 0.5} y={y - 0.5} width={w} height={h} className="roi" />);
    }

    // ---------------------------------------------------- markup (SGF TR, SQ, CR, MA and LB)
    if (markup.length) {
      layers.push(
        <g key="markup">
          {markup.map((m) => {
            const [x, y] = at(m.coords);
            return (
              <MarkupMark
                key={`${m.kind}${m.coords[0]},${m.coords[1]}`}
                mark={m}
                x={x}
                y={y}
                on={stoneGrid[m.coords[1]][m.coords[0]]}
              />
            );
          })}
        </g>,
      );
    }

    return { layers, hintTargets, sx, sy, stoneGrid, endResult, nextPlayer };
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- the game changes in place: tick counts its changes
  }, [
    game,
    tick,
    toggles,
    trainer,
    theme,
    config.ui.players,
    config.trainer.show_move_numbers,
    teachingStatus,
    look,
    humanRank,
    view,
    territory,
    stoneMarks,
  ]);

  // hover: PV preview over a hint / next move, otherwise a ghost stone
  // (while editing the position: the stone the tool puts down)
  const cn = game?.currentNode ?? null;
  const targetAt = (c: Coords | null) =>
    (c && content?.hintTargets.find((h) => h.coords[0] === c[0] && h.coords[1] === c[1])) || null;
  const pvKey = (c: Coords) => `${cn?.id}:${c[0]},${c[1]}`;
  // (while the menu of a move is open, its variation stays shown)
  const pointer = hover ?? (keyboard ? cursor : null);
  // a row of the candidate moves' table (the Details tab) the mouse or the focus is on, while the board has neither
  const row = useRowPreview((s) => s.preview);
  const rowTarget = row && cn && row.node === cn.id && !pointer && !boardMenu && !hideAnalysis ? row : null;
  const hoverTarget = setupTool ? null : (targetAt(boardMenu ? boardMenu.coords : pointer) ?? rowTarget);
  const previewKey = hoverTarget ? pvKey(hoverTarget.coords) : null;
  const previewLength = hoverTarget?.pv.length ?? 0;
  const { anim_pv_time: animSeconds, anim_pv_moves: animMoves } = config.general;
  useEffect(
    () => previewPv(previewKey, previewLength, reducedMotion() ? null : { seconds: animSeconds, moves: animMoves }),
    [previewKey, previewLength, animSeconds, animMoves],
  );
  const depth = usePvPreview((s) => (s.target === previewKey ? s.depth : null));
  const shown = shownMoves(previewLength, depth);
  /** The moves of the variation at a point, as many as are shown. */
  const shownPv = (c: Coords): string[] | null => {
    const target = targetAt(c);
    if (!target) return null;
    const preview = usePvPreview.getState();
    return target.pv.slice(0, preview.target === pvKey(c) ? shownMoves(target.pv.length, preview.depth) : undefined);
  };

  // Scrolling over a previewed move shows more or fewer of its moves, once the mouse has moved onto it at this node:
  // scrolling through the game must not stop when a top move of the next position happens to be under the mouse.
  const movedAt = useRef<GameNode | null>(null);
  const previewing = useRef(false);
  useLayoutEffect(() => {
    previewing.current = previewKey !== null;
  });
  const hasBoard = content !== null;
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const onWheel = (e: WheelEvent) => {
      if (!previewing.current || movedAt.current !== useStore.getState().game?.currentNode) return;
      e.stopPropagation(); // not to the window, where it would step through the game
      wheelPvDepth(e.deltaY, e.deltaMode, performance.now());
    };
    svg.addEventListener("wheel", onWheel, { passive: true });
    return () => svg.removeEventListener("wheel", onWheel);
  }, [hasBoard]);

  if (!game || !content || !cn) return <div className="board-wrap" />;
  const { layers, sx, sy, stoneGrid, endResult, nextPlayer } = content;
  const { width, height } = view; // in cells
  const pv: PvOverlay | null = hoverTarget ? { moves: hoverTarget.pv.slice(0, shown), startPlayer: nextPlayer } : null;
  const canPlay = !endResult && !(mode === MODE_PLAY && aiThinking) && !selecting && !setupTool;
  const ghostPlayer: Player | null = setupTool
    ? setupTool === "B" || setupTool === "W"
      ? setupTool
      : null
    : nextPlayer;
  const tapped = pending?.node === cn && !stoneGrid[pending.coords[1]][pending.coords[0]] ? pending.coords : null;
  const ghost =
    !pv && pointer && ghostPlayer && (canPlay || setupTool) && !stoneGrid[pointer[1]][pointer[0]] ? pointer : null;

  /** Arrow keys move the cursor, Enter plays there (or edits, editing the position); other keys are shortcuts. */
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (!keyboard || e.ctrlKey || e.metaKey || e.altKey) return;
    // on the screen, however the board is turned
    const steps: Record<string, Coords> = {
      ArrowLeft: [-1, 0],
      ArrowRight: [1, 0],
      ArrowUp: [0, -1],
      ArrowDown: [0, 1],
    };
    const at = cursor ?? startingPoint();
    if (e.key in steps) {
      const [dx, dy] = steps[e.key];
      const [column, row] = view.toScreen(at);
      const next = view.toBoard([column + dx, row + dy]) ?? at;
      setCursor(next);
      announce(pointText(next, stoneGrid[next[1]][next[0]]));
    } else if (e.key === "Enter") {
      if (setupTool) editAt(at);
      else if (canPlay && !stoneGrid[at[1]][at[0]]) playAt(at);
      else announce(tf("a11y:cannot-play", { point: new Move(at).gtp() }));
    } else return;
    e.preventDefault();
    e.stopPropagation(); // not to the window, where the arrow keys step through the game
  };
  /** Where the cursor starts: on the last move, or in the middle. */
  const startingPoint = (): Coords => cn.move?.coords ?? [Math.floor(sx / 2), Math.floor(sy / 2)];

  const toBoard = (e: React.MouseEvent): Coords | null => {
    const svg = svgRef.current;
    if (!svg) return null;
    const pt = svg.createSVGPoint();
    pt.x = e.clientX;
    pt.y = e.clientY;
    const ctm = svg.getScreenCTM();
    if (!ctm) return null;
    const p = pt.matrixTransform(ctm.inverse());
    return view.toBoard([Math.round(p.x), Math.round(p.y)]);
  };
  const at = view.toScreen;
  const [ghostAt, tappedAt, cursorAt] = [ghost, tapped, keyboard ? cursor : null].map((c) => c && at(c));
  const boxAt = box && cellsBetween(view, [box[0], box[2]], [box[1], box[3]]);

  return (
    <div className="board-wrap">
      <svg
        ref={svgRef}
        viewBox={`-1.1 -1.1 ${width + 1.2} ${height + 1.2}`}
        preserveAspectRatio="xMidYMid meet"
        className={`board ${selecting ? "selecting" : ""} ${setupTool ? "editing" : ""}`}
        tabIndex={0}
        role="application"
        aria-roledescription={t("a11y:board")}
        aria-label={tf("a11y:board-label", { player: t(nextPlayer === "B" ? "a11y:player-B" : "a11y:player-W") })}
        aria-describedby="board-help"
        onFocus={(e) => {
          // the focus from the keyboard (Tab), not from a click
          if (!e.currentTarget.matches(":focus-visible")) return;
          const at = cursor ?? startingPoint();
          setKeyboard(true);
          setCursor(at);
          announce(pointText(at, stoneGrid[at[1]][at[0]]));
        }}
        onBlur={() => setKeyboard(false)}
        onKeyDown={onKeyDown}
        onPointerDown={(e) => {
          pointerType.current = e.pointerType;
          setKeyboard(false);
        }}
        onMouseDown={(e) => {
          // WebKit may send no click after the drag that selects a region: then this one is a new click to keep
          justSelected.current = false;
          const c = toBoard(e);
          if (selecting && e.button === 0 && c) setBox([c[0], c[0], c[1], c[1]]);
          // middle click on a hint or next move: add its variation to the move tree
          // (use the event's position: `hover` can still hold the previous point if the mouse has just moved)
          const moves = e.button === 1 && c && !setupTool ? shownPv(c) : null;
          if (moves) {
            e.preventDefault();
            addPvToTree(moves);
          }
        }}
        onMouseMove={(e) => {
          movedAt.current = cn;
          const c = toBoard(e);
          if (c?.[0] !== hover?.[0] || c?.[1] !== hover?.[1]) setHover(c);
          if (selecting && box && c && (e.buttons & 1) !== 0) setBox([box[0], c[0], box[2], c[1]]);
        }}
        onMouseUp={() => {
          if (selecting && box) {
            justSelected.current = true;
            finishRegionSelect(box);
            setBox(null);
          }
        }}
        onMouseLeave={() => setHover(null)}
        onClick={(e) => {
          if (justSelected.current) {
            justSelected.current = false;
            return;
          }
          const c = toBoard(e);
          // Shift+click on a hint or next move: add its variation (as much as is shown) to the move tree
          const moves = e.shiftKey && c && !setupTool ? shownPv(c) : null;
          if (setupTool) {
            if (c) editAt(c);
          } else if (moves) addPvToTree(moves);
          else if (c && canPlay && !stoneGrid[c[1]][c[0]]) {
            // a first tap only shows the stone, or the variation of a top move, there
            const confirmed = pending?.node === cn && pending.coords[0] === c[0] && pending.coords[1] === c[1];
            if (pointerType.current === "touch" && touchConfirm && !confirmed) {
              setPending({ node: cn, coords: c });
              setHover(c);
              return;
            }
            setPending(null);
            playAt(c);
          } else setPending(null);
        }}
        onContextMenu={(e) => {
          const c = toBoard(e);
          if (setupTool) {
            // editing: the other color, or erase the markup
            e.preventDefault();
            if (c) editAt(c, true);
            return;
          }
          const target = targetAt(c);
          if (!c || !target) return;
          e.preventDefault();
          setBoardMenu({ x: e.clientX, y: e.clientY, coords: c, pv: target.pv, shown: shownPv(c)!.length });
        }}
      >
        <BoardDefs
          width={width}
          height={height}
          stones={style.stones}
          pictures={style.stonePictures}
          pictureSize={style.stoneSize}
        />
        <BoardGrid
          view={view}
          showCoords={showCoords}
          inserting={game.insertMode}
          texture={style.boardPicture ?? (style.board === "wood" ? woodTexture() : null)}
        />
        {layers}
        {/* (data-transient: what follows the mouse or the keyboard, left out of a picture of the board) */}
        {pv && (
          <g data-transient="">
            <PvStones pv={pv} at={at} look={look} />
          </g>
        )}
        {ghostAt && ghostPlayer && (
          <g data-transient="">
            <Stone x={ghostAt[0]} y={ghostAt[1]} player={ghostPlayer} opacity={THEME.ghostAlpha} look={look} />
          </g>
        )}
        {tappedAt && (
          <circle cx={tappedAt[0]} cy={tappedAt[1]} r={STONE_R + 0.05} className="touch-pending" data-transient="" />
        )}
        {cursorAt && (
          <g className="board-cursor" data-transient="">
            {/* a dark edge around the bright one, to stand out on a light board and on stones of both colors */}
            {["board-cursor-edge", "board-cursor-line"].map((c) => (
              <rect
                key={c}
                className={c}
                x={cursorAt[0] - 0.48}
                y={cursorAt[1] - 0.48}
                width={0.96}
                height={0.96}
                rx={0.12}
              />
            ))}
          </g>
        )}
        {boxAt && (
          <rect
            x={boxAt.x - 0.5}
            y={boxAt.y - 0.5}
            width={boxAt.w}
            height={boxAt.h}
            className="roi selecting"
            data-transient=""
          />
        )}
        {(cn.isPass || endResult) && (
          <g className="pass-circle">
            <circle cx={(width - 1) / 2} cy={(height - 1) / 2} r={Math.min(sx, sy) * 0.12} />
            <text x={(width - 1) / 2} y={(height - 1) / 2}>
              {(endResult ?? t("board-pass")).replace(/\n/g, " ")}
            </text>
          </g>
        )}
      </svg>
      <p id="board-help" className="visually-hidden">
        {t("a11y:board-help")}
      </p>
      {pv && previewLength > 1 && (
        <div className="pv-badge">
          {tf("pv:shown", { shown, total: previewLength })}
          <span className="pv-badge-hint">
            {t("pv:hint-depth")}
            {[key("pv-shorter"), key("pv-longer")].filter(Boolean).map((k) => (
              <kbd key={k}>{k}</kbd>
            ))}
          </span>
          <span className="pv-badge-hint">{t("pv:hint-add")}</span>
          {tapped && <span className="touch-hint">{t("touch:tap-again")}</span>}
        </div>
      )}
      {tapped && !(pv && previewLength > 1) && (
        <div className="pv-badge">
          <span className="touch-hint">{t("touch:tap-again")}</span>
        </div>
      )}
      {boardMenu && (
        <ContextMenu x={boardMenu.x} y={boardMenu.y} onClose={closeBoardMenu}>
          <button
            className="menu-item"
            onClick={() => {
              addPvToTree(boardMenu.pv.slice(0, boardMenu.shown));
              closeBoardMenu();
            }}
          >
            <span>{boardMenu.shown === 1 ? t("pv:add-one") : tf("pv:add", { moves: boardMenu.shown })}</span>
            <kbd>{t("pv:shift-click")}</kbd>
          </button>
          {boardMenu.shown < boardMenu.pv.length && (
            <button
              className="menu-item"
              onClick={() => {
                addPvToTree(boardMenu.pv);
                closeBoardMenu();
              }}
            >
              <span>{tf("pv:add", { moves: boardMenu.pv.length })}</span>
            </button>
          )}
          {canPlay && !stoneGrid[boardMenu.coords[1]][boardMenu.coords[0]] && (
            <button
              className="menu-item"
              onClick={() => {
                playAt(boardMenu.coords);
                closeBoardMenu();
              }}
            >
              <span>{t("pv:play")}</span>
            </button>
          )}
        </ContextMenu>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- static layers
// The parts of the board that only change with its size: memoized, so that the frequent re-renders while analysis
// comes in (pondering above all) do not rebuild them.

const starCoords = (size: number) => {
  if (size < 7) return [];
  const edge = size >= 13 ? 3 : 2;
  const pts = [edge, size - 1 - edge];
  if (size % 2 === 1 && size > 9) pts.splice(1, 0, (size - 1) / 2);
  return pts;
};

/** The wooden board, its lines, star points and coordinates. */
export const BoardGrid = memo(function BoardGrid({
  view,
  showCoords,
  inserting,
  texture,
}: {
  view: BoardView;
  showCoords: boolean;
  inserting: boolean;
  /** a picture of the board, stretched over all of it */
  texture: string | null;
}) {
  const { width, height } = view;
  const lines: ReactNode[] = [];
  for (let x = 0; x < width; x++) lines.push(<line key={`v${x}`} x1={x} y1={0} x2={x} y2={height - 1} />);
  for (let y = 0; y < height; y++) lines.push(<line key={`h${y}`} x1={0} y1={y} x2={width - 1} y2={y} />);
  const stars: ReactNode[] = [];
  for (const x of starCoords(width))
    for (const y of starCoords(height)) stars.push(<circle key={`s${x},${y}`} cx={x} cy={y} r={0.1} />);
  if (width === height && width % 2 === 1 && width <= 9 && width >= 7)
    stars.push(<circle key="tengen" cx={(width - 1) / 2} cy={(height - 1) / 2} r={0.1} />);
  const coords: ReactNode[] = [];
  if (showCoords) {
    for (let x = 0; x < width; x++) {
      const label = view.columnLabel(x);
      coords.push(
        <text key={`cx${x}`} x={x} y={height - 1 + 0.82} className="coord">
          {label}
        </text>,
        <text key={`cxt${x}`} x={x} y={-0.62} className="coord">
          {label}
        </text>,
      );
    }
    for (let y = 0; y < height; y++) {
      const label = view.rowLabel(y);
      coords.push(
        <text key={`cy${y}`} x={-0.8} y={y} className="coord">
          {label}
        </text>,
        <text key={`cyr${y}`} x={width - 1 + 0.8} y={y} className="coord">
          {label}
        </text>,
      );
    }
  }
  return (
    <g>
      <rect
        x={-1.05}
        y={-1.05}
        width={width + 1.1}
        height={height + 1.1}
        rx={0.15}
        className={`board-bg ${inserting ? "inserting" : ""}`}
      />
      {texture && (
        <>
          <clipPath id="board-shape">
            <rect x={-1.05} y={-1.05} width={width + 1.1} height={height + 1.1} rx={0.15} />
          </clipPath>
          <image
            href={texture}
            x={-1.05}
            y={-1.05}
            width={width + 1.1}
            height={height + 1.1}
            preserveAspectRatio="none"
            clipPath="url(#board-shape)"
            className={`board-texture ${inserting ? "inserting" : ""}`}
          />
        </>
      )}
      <g className="grid">{lines}</g>
      <g className="stars">{stars}</g>
      {showCoords && <g className="coords">{coords}</g>}
    </g>
  );
});

/** The gradients of the stones, for each stone style: [black stops, white stops] as [offset, color]. */
const STONE_GRADIENTS: Record<(typeof STONE_STYLES)[number], [string, string][][]> = {
  classic: [
    [
      ["0%", "#5a5a5a"],
      ["45%", "#1c1c1c"],
      ["100%", "#030303"],
    ],
    [
      ["0%", "#ffffff"],
      ["60%", "#ececec"],
      ["100%", "#bdbdbd"],
    ],
  ],
  // matte slate and clam shell, a little warmer
  "slate-shell": [
    [
      ["0%", "#4a4a48"],
      ["35%", "#242423"],
      ["100%", "#0b0b0a"],
    ],
    [
      ["0%", "#fefdf8"],
      ["65%", "#efede4"],
      ["100%", "#cbc7b8"],
    ],
  ],
  flat: [
    [
      ["0%", "#151515"],
      ["100%", "#151515"],
    ],
    [
      ["0%", "#f6f6f6"],
      ["100%", "#f6f6f6"],
    ],
  ],
};

/** Gradients, patterns and filters used by the other layers. */
const BoardDefs = memo(function BoardDefs({
  width,
  height,
  stones,
  pictures,
  pictureSize,
}: {
  width: number;
  height: number;
  stones: AppearanceSettings["stones"];
  /** a theme's pictures of the stones, and how wide they are */
  pictures: Record<Player, string> | null;
  pictureSize: number;
}) {
  const [black, white] = STONE_GRADIENTS[stones === "theme" ? "classic" : stones];
  return (
    <defs>
      <clipPath id="board-clip">
        <rect x={-0.5} y={-0.5} width={width} height={height} />
      </clipPath>
      {pictures &&
        (["B", "W"] as const).map((player) => (
          <image
            key={player}
            id={`stone-picture-${player}`}
            href={pictures[player]}
            x={-pictureSize / 2}
            y={-pictureSize / 2}
            width={pictureSize}
            height={pictureSize}
          />
        ))}
      <radialGradient id="stone-B" cx="35%" cy="30%" r="75%">
        {black.map(([offset, color]) => (
          <stop key={offset} offset={offset} stopColor={color} />
        ))}
      </radialGradient>
      <radialGradient id="stone-W" cx="35%" cy="30%" r="80%">
        {white.map(([offset, color]) => (
          <stop key={offset} offset={offset} stopColor={color} />
        ))}
      </radialGradient>
      {/* the stripes of a shell stone, the same on every stone */}
      <pattern id="shell-grain" patternContentUnits="objectBoundingBox" width={1} height={1}>
        {Array.from({ length: 11 }, (_, i) => {
          const y = 0.08 + i * 0.085;
          return <path key={i} d={`M-0.1,${y + 0.05} Q0.5,${y - 0.07} 1.1,${y + 0.03}`} className="shell-line" />;
        })}
      </pattern>
      <radialGradient id="eval-dot" cx="50%" cy="50%" r="50%">
        <stop offset="60%" stopColor="white" stopOpacity="1" />
        <stop offset="100%" stopColor="white" stopOpacity="0.6" />
      </radialGradient>
      <filter id="territory-blur" x="-5%" y="-5%" width="110%" height="110%">
        <feGaussianBlur stdDeviation="0.28" />
      </filter>
      <filter id="stone-shadow" x="-20%" y="-20%" width="150%" height="150%">
        <feDropShadow dx="0.05" dy="0.07" stdDeviation="0.05" floodOpacity="0.45" />
      </filter>
    </defs>
  );
});

// ---------------------------------------------------------------- stones
/** How stones are drawn: with a gradient, as slate and shell (white stones have stripes), or as a theme's picture. */
type StoneLook = "plain" | "shell" | "picture";

/** A stone, with its ownership mark, evaluation dot, last move marker and move number. Memoized: its props are plain
 * values, so a stone whose look did not change is not rendered again. */
const Stone = memo(function Stone(props: {
  x: number;
  y: number;
  player: Player;
  opacity?: number;
  /** whose it is expected to be at the end: a square of this size in that player's color */
  markOwner?: Player;
  markSize?: number;
  evalColor?: string | null;
  evalScale?: number;
  last?: boolean;
  number?: number | null;
  look: StoneLook;
}) {
  const {
    x,
    y,
    player,
    opacity = 1,
    markOwner,
    markSize = 0,
    evalColor: ec = null,
    evalScale = 1,
    last = false,
    number = null,
    look,
  } = props;
  const evalR = STONE_R * (THEME.evalDotMin + Math.sqrt(evalScale) * (THEME.evalDotMax - THEME.evalDotMin));
  return (
    <g opacity={opacity}>
      <StoneBody x={x} y={y} player={player} look={look} />
      {markOwner && (
        <rect
          x={x - markSize / 2}
          y={y - markSize / 2}
          width={markSize}
          height={markSize}
          className={`mark mark-${markOwner}`}
        />
      )}
      {ec && <circle cx={x} cy={y} r={evalR} fill={ec} className="eval-dot" />}
      {last && <circle cx={x} cy={y} r={STONE_R * 0.4} className={`last-move last-${player}`} />}
      {number !== null && number > 0 && (
        <text x={x} y={y} className={`stone-number on-${player}`}>
          {number}
        </text>
      )}
    </g>
  );
});

function StoneBody({ x, y, player, look }: { x: number; y: number; player: Player; look: StoneLook }) {
  if (look === "picture") return <use href={`#stone-picture-${player}`} x={x} y={y} />;
  return (
    <>
      <circle cx={x} cy={y} r={STONE_R} fill={`url(#stone-${player})`} className={`stone stone-${player}`} />
      {look === "shell" && player === "W" && <circle cx={x} cy={y} r={STONE_R} fill="url(#shell-grain)" />}
    </>
  );
}

/** A mark (triangle, square, circle, cross) or label on a point, in a color that stands out on what is there. */
function MarkupMark({ mark, x, y, on }: { mark: Markup; x: number; y: number; on: Player | null }) {
  const cls = `markup on-${on ?? "empty"}`;
  switch (mark.kind) {
    case "TR": {
      const r = 0.29;
      const points = [-90, 30, 150]
        .map((a) => (a * Math.PI) / 180)
        .map((a) => `${(x + r * Math.cos(a)).toFixed(3)},${(y + 0.04 + r * Math.sin(a)).toFixed(3)}`);
      return <polygon points={points.join(" ")} className={cls} />;
    }
    case "SQ":
      return <rect x={x - 0.2} y={y - 0.2} width={0.4} height={0.4} className={cls} />;
    case "CR":
      return <circle cx={x} cy={y} r={0.23} className={cls} />;
    case "MA": {
      const d = 0.19;
      return <path d={`M${x - d},${y - d}L${x + d},${y + d}M${x + d},${y - d}L${x - d},${y + d}`} className={cls} />;
    }
    case "LB": {
      const text = mark.label ?? "";
      const size = Math.min(0.6, 1.1 / Math.max(1, text.length));
      return (
        <g>
          {!on && <circle cx={x} cy={y} r={0.38} className="markup-label-bg" />}
          <text x={x} y={y} className={`markup-label on-${on ?? "empty"}`} style={{ fontSize: `${size}px` }}>
            {text}
          </text>
        </g>
      );
    }
  }
}

function PvStones({ pv, at, look }: { pv: PvOverlay; at: BoardView["toScreen"]; look: StoneLook }) {
  const players: Player[] = [pv.startPlayer, Move.opponentPlayer(pv.startPlayer)];
  const seen = new Set<string>();
  const items: ReactNode[] = [];
  pv.moves.forEach((gtp, i) => {
    const m = Move.fromGtp(gtp, players[i % 2]);
    if (!m.coords) return;
    const key = `${m.coords[0]},${m.coords[1]}`;
    if (seen.has(key)) return; // later recaptures at the same point are not drawn, like KaTrain
    seen.add(key);
    const [x, y] = at(m.coords);
    items.push(
      <g key={`pv${i}`}>
        <StoneBody x={x} y={y} player={m.player} look={look} />
        <text x={x} y={y} className={`stone-number pv on-${m.player}`}>
          {i + 1}
        </text>
      </g>,
    );
  });
  return <g className="pv">{items}</g>;
}
