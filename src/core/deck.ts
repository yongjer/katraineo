// The mistake deck: positions where a player lost many points, taken from reviewed games, to find a better move in
// again later (src/state/deck.ts runs the quizzes), and problems imported from collections of SGF problems. Each card
// is reviewed on a spaced-repetition schedule (SM-2): a position solved comes back after longer and longer intervals,
// one missed comes back soon, so the mistakes one keeps making keep coming back.

import type { Player } from "./constants";
import { GameNode } from "./gameNode";
import { mainLine } from "./batch";
import { Board } from "./board";
import { gameDate, hashText, isoDay, MISTAKE_POINTS } from "./library";
import { Move, type Coords } from "./move";
import { escapeValue, parseSgf, parseSgfCollection, writeSgf } from "./sgf";

export const DAY = 24 * 60 * 60 * 1000;
/** A position missed comes back after this long (then a day after it is solved, then six days, …). */
export const RELEARN_DELAY = 10 * 60 * 1000;
export const MIN_EASE = 1.3;
export const START_EASE = 2.5;

export interface DeckSettings {
  /** moves losing at least this many points become cards */
  minLoss: number;
  /** a move found in a quiz passes when it loses at most this many points */
  passLoss: number;
  /** at most this many cards from each player's game, the biggest mistakes */
  perGame: number;
  /** at most this many positions never tried come up each day */
  newPerDay: number;
  /** randomly rotate and mirror the board when reviewing, so positions are read rather than recognized by corner */
  randomizeOrientation: boolean;
  /** randomly swap Black and White when reviewing */
  randomizeColors: boolean;
}

/** A symmetry of the board (rotation + horizontal mirror) and optional color swap, applied during a review. */
export interface BoardTransform {
  rotation: 0 | 1 | 2 | 3;
  flip: boolean;
  swapColors: boolean;
}

export const IDENTITY_TRANSFORM: BoardTransform = { rotation: 0, flip: false, swapColors: false };

/** A try at a card. */
export interface Review {
  at: number;
  /** the move played, e.g. "Q16" */
  move: string;
  /** null when the player gave up, or for a problem judged by its answers */
  pointsLost: number | null;
  passed: boolean;
}

export interface DeckCard {
  /** the hash of the position */
  id: string;
  /** the game up to the position, without its analysis or comments */
  sgf: string;
  /** who is to play in the position */
  player: Player;
  /** of the move to find */
  moveNumber: number;
  /** the move played in the game, and what it lost ("" and 0 for a problem) */
  played: string;
  pointsLost: number;
  /** KataGo's best move then (a problem's first answer) */
  best: string | null;
  /**
   * Only for a problem from a collection: the first moves its record marks correct, which judge a try; empty when it
   * marks none, and KataGo judges by the points lost.
   */
  answers?: string[];
  /**
   * Only for a problem with marked answers: the sanitized SGF variation tree from the starting position, so multi-move
   * problems can play opponent responses and check follow-up moves.
   */
  solution?: string;
  source: { name: string; path: string | null; link?: string; date: string | null; black: string; white: string };
  added: number;
  /** when to review it next (ms since the epoch) */
  due: number;
  /** days between the last two reviews; 0 while it is being relearned */
  interval: number;
  ease: number;
  /** passed in a row */
  reps: number;
  /** times missed after being passed */
  lapses: number;
  reviews: Review[];
}

export interface Deck {
  settings: DeckSettings;
  cards: DeckCard[];
}

export function emptyDeck(): Deck {
  return {
    settings: {
      minLoss: MISTAKE_POINTS,
      passLoss: 1,
      perGame: 10,
      newPerDay: 10,
      randomizeOrientation: false,
      randomizeColors: false,
    },
    cards: [],
  };
}

const isCard = (c: unknown): c is DeckCard => {
  const card = c as DeckCard;
  return (
    !!card &&
    typeof card.id === "string" &&
    typeof card.sgf === "string" &&
    (card.player === "B" || card.player === "W") &&
    typeof card.due === "number" &&
    typeof card.played === "string"
  );
};

/** A deck as saved (see writeDeck); anything unreadable in it is left out. */
export function readDeck(text: string | null): Deck {
  const deck = emptyDeck();
  if (!text) return deck;
  let saved: Partial<Deck>;
  try {
    saved = JSON.parse(text) as Partial<Deck>;
  } catch {
    return deck;
  }
  if (saved.settings && typeof saved.settings === "object") {
    const s = saved.settings as unknown as Record<string, unknown>;
    for (const key of ["minLoss", "passLoss", "perGame", "newPerDay"] as const)
      if (typeof s[key] === "number" && Number.isFinite(s[key])) deck.settings[key] = s[key];
    for (const key of ["randomizeOrientation", "randomizeColors"] as const)
      if (typeof s[key] === "boolean") deck.settings[key] = s[key];
  }
  if (Array.isArray(saved.cards))
    deck.cards = saved.cards.filter(isCard).map((c) => ({
      ...c,
      interval: Number(c.interval) || 0,
      ease: Number(c.ease) || START_EASE,
      reps: Number(c.reps) || 0,
      lapses: Number(c.lapses) || 0,
      reviews: Array.isArray(c.reviews) ? c.reviews : [],
      ...(c.answers === undefined ? {} : { answers: Array.isArray(c.answers) ? c.answers.map(String) : [] }),
      ...(typeof c.solution === "string" ? { solution: c.solution } : {}),
    }));
  return deck;
}

export function writeDeck(deck: Deck): string {
  return JSON.stringify({ katraineo: "deck", version: 1, ...deck });
}

/** What a card keeps of the root: the board, the rules and who played. */
const ROOT_PROPERTIES = new Set(["GM", "FF", "CA", "SZ", "KM", "RU", "HA", "AB", "AW", "AE", "PL", "PB", "PW", "BR", "WR", "DT", "EV", "GN"]); // prettier-ignore
/** …and of the other nodes: the moves and setup stones. */
const NODE_PROPERTIES = new Set(["B", "W", "AB", "AW", "AE", "PL"]);

/**
 * The game up to `position`: its moves (so that KataGo knows the ko), without analysis, comments or variations; with
 * `player` to play there, and its comment when `comment` (a problem's question).
 */
export function positionSgf(position: GameNode, opts: { player?: Player; comment?: boolean } = {}): string {
  const nodes = position.nodesFromRoot.map((node) => {
    const keep = node.isRoot ? ROOT_PROPERTIES : NODE_PROPERTIES;
    const properties = new Map([...node.properties].filter(([key, values]) => keep.has(key) && values.length));
    if (node === position) {
      if (opts.player) properties.set("PL", [opts.player]);
      const comment = node.note.trim(); // the SGF's C
      if (opts.comment && comment) properties.set("C", [comment]);
    }
    return `;${[...properties].map(([key, values]) => key + values.map((v) => `[${escapeValue(v)}]`).join("")).join("")}`;
  });
  return `(${nodes.join("")})`;
}

/**
 * The mistakes of `player` in the main line of a game, as the moves (nodes) that made them: at least
 * `settings.minLoss` points lost, the biggest `settings.perGame`, in the order they were played. Passes and moves
 * not analyzed yet are left out.
 */
export function findMistakes(
  root: GameNode,
  player: Player,
  settings: Pick<DeckSettings, "minLoss" | "perGame">,
): GameNode[] {
  const mistakes = mainLine(root).filter(
    (n) =>
      n.move?.player === player &&
      !n.move.isPass &&
      n.parent &&
      n.analysisComplete &&
      n.parent.analysisComplete &&
      (n.pointsLost ?? -Infinity) >= settings.minLoss,
  );
  const biggest = new Set(
    [...mistakes].sort((a, b) => b.pointsLost! - a.pointsLost!).slice(0, Math.max(0, settings.perGame)),
  );
  return mistakes.filter((n) => biggest.has(n));
}

/** A card for finding a better move than the mistake `node`. */
export function cardOf(
  node: GameNode,
  source: { name: string; path: string | null; link?: string },
  now: number,
): DeckCard {
  const position = node.parent!;
  const root = node.root;
  const sgf = positionSgf(position);
  const name = (p: Player) => root.getProperty(p === "B" ? "PB" : "PW", "")!.trim();
  return {
    id: hashText(sgf),
    sgf,
    player: node.move!.player,
    moveNumber: node.depth,
    played: node.move!.gtp(),
    pointsLost: node.pointsLost!,
    best: position.candidateMoves.find((c) => c.order === 0)?.move ?? null,
    source: {
      name: source.name,
      path: source.path,
      ...(source.link ? { link: source.link } : {}),
      date: gameDate(root.getProperty("DT")),
      black: name("B"),
      white: name("W"),
    },
    added: now,
    due: now,
    interval: 0,
    ease: START_EASE,
    reps: 0,
    lapses: 0,
    reviews: [],
  };
}

/** Each position of a game by the id its card has (from positionSgf): what finds the game's cards in a deck. */
export function cardPositions(root: GameNode): Map<string, GameNode> {
  return new Map(root.nodesInTree.map((node) => [hashText(positionSgf(node)), node]));
}

/**
 * The deck after the game info of a game changed (its players, rules or komi): the cards of its positions, found by
 * `before` (its cardPositions before the change), take the new game info, and the id that goes with it.
 */
export function followGameInfo(deck: Deck, before: Map<string, GameNode>): Deck {
  const ids = new Set<string>();
  const cards: DeckCard[] = [];
  for (const card of deck.cards) {
    const position = before.get(card.id);
    let next = card;
    if (position) {
      const sgf = positionSgf(position);
      const name = (p: Player) => position.root.getProperty(p === "B" ? "PB" : "PW", "")!.trim();
      next = { ...card, id: hashText(sgf), sgf, source: { ...card.source, black: name("B"), white: name("W") } };
    }
    // a card the deck has already (by position)
    if (ids.has(next.id)) continue;
    ids.add(next.id);
    cards.push(next);
  }
  return { ...deck, cards };
}

/**
 * The deck with the cards it does not have yet (by position); the cards it has keep their schedule, while gaining
 * newly available metadata (a problem's solution tree or an OGS link).
 */
export function addCards(deck: Deck, cards: DeckCard[]): { deck: Deck; added: number } {
  const byId = new Map(deck.cards.map((c, i) => [c.id, i]));
  const next = [...deck.cards];
  let changed = false;
  let added = 0;
  for (const card of cards) {
    const existingIdx = byId.get(card.id);
    if (existingIdx === undefined) {
      byId.set(card.id, next.length);
      next.push(card);
      added++;
      changed = true;
    } else {
      const existing = next[existingIdx];
      const addSolution = !existing.solution && card.solution;
      const addLink = !existing.source.link && card.source.link;
      if (addSolution || addLink) {
        next[existingIdx] = {
          ...existing,
          ...(addSolution ? { solution: card.solution } : {}),
          ...(addLink ? { source: { ...existing.source, link: card.source.link } } : {}),
        };
        changed = true;
      }
    }
  }
  return { deck: changed ? { ...deck, cards: next } : deck, added };
}

/** Reset a card's spaced-repetition progress so it comes up for review again as a new card. */
export function resetCard(card: DeckCard, now: number): DeckCard {
  return { ...card, due: now, interval: 0, ease: START_EASE, reps: 0, lapses: 0, reviews: [] };
}

export type DeckFilterKind = "all" | "due" | "mistakes" | "problems";

export interface DeckFilter {
  kind?: DeckFilterKind;
  query?: string;
}

/** Filter cards in the deck dialog by category (due, mistakes, problems) and text search. */
export function filterCards(cards: DeckCard[], filter: DeckFilter, now: number): DeckCard[] {
  const kind = filter.kind ?? "all";
  const q = filter.query?.trim().toLowerCase() ?? "";
  return cards.filter((card) => {
    if (kind === "due" && !isDue(card, now)) return false;
    if (kind === "mistakes" && card.answers) return false;
    if (kind === "problems" && !card.answers) return false;
    if (q) {
      const hay =
        `${card.source.name} ${card.source.black} ${card.source.white} ${card.source.date ?? ""} ${card.played}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

/** A run of reviews takes at most this many cards. */
export const RUN_SIZE = 20;

/** A card is due once its time has come, and a new one (never tried) at once. */
export const isDue = (card: DeckCard, now: number) => card.due <= now || !card.reviews.length;

/** The start of the local day of a time. */
export function startOfDay(ms: number): number {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/** How many positions never tried may still come up today (see DeckSettings.newPerDay). */
export function newLeftToday(deck: Deck, now: number): number {
  const today = startOfDay(now);
  const started = deck.cards.filter((c) => c.reviews.length && c.reviews[0].at >= today).length;
  return Math.max(0, deck.settings.newPerDay - started);
}

/** The cards to review now: those due, longest first, then new ones, the oldest first, up to the day's limit. */
export function dueCards(deck: Deck, now: number): DeckCard[] {
  const byDue = (a: DeckCard, b: DeckCard) => a.due - b.due;
  const due = deck.cards.filter((c) => c.reviews.length && c.due <= now).sort(byDue);
  const fresh = deck.cards.filter((c) => !c.reviews.length).sort(byDue);
  return [...due, ...fresh.slice(0, newLeftToday(deck, now))];
}

/**
 * How well a try went, as SM-2's quality of recall (0-5): 5 for a move as good as KataGo's best, 4 for one within the
 * pass threshold, 1 for a miss (and 0 for giving up).
 */
export function quality(pointsLost: number | null, passLoss: number): number {
  if (pointsLost === null) return 0;
  if (pointsLost <= Math.min(0.5, passLoss)) return 5;
  return pointsLost <= passLoss ? 4 : 1;
}

/** How well a try at a problem judged by its answers went (see quality): right, wrong or given up. */
export function answerQuality(move: string | null, passed: boolean): number {
  return move === null ? 0 : passed ? 5 : 1;
}

/** The card after a try of the given quality (see quality): when it comes back, and how easy it has become. */
export function schedule(card: DeckCard, review: Review, q: number): DeckCard {
  const ease = Math.max(MIN_EASE, card.ease + 0.1 - (5 - q) * (0.08 + (5 - q) * 0.02));
  const reviews = [...card.reviews, review];
  if (q < 3)
    return {
      ...card,
      ease,
      reps: 0,
      lapses: card.lapses + (card.reps > 0 ? 1 : 0),
      interval: 0,
      due: review.at + RELEARN_DELAY,
      reviews,
    };
  const reps = card.reps + 1;
  const interval = reps === 1 ? 1 : reps === 2 ? 6 : Math.round(Math.max(1, card.interval) * card.ease);
  return { ...card, ease, reps, interval, due: review.at + interval * DAY, reviews };
}

// ---------------------------------------------------------------- problem collections
/** Comments that mark a line correct or wrong, as problem collections do ("RIGHT", "Correct", "+", "正解"). */
const CORRECT = /\b(right|correct)\b|正解|正确|正確|^\s*\+\s*$/im;
const WRONG = /\b(wrong|incorrect|failure|fail(ed|s)?)\b|失敗|失败|錯誤|错误|^\s*-\s*$/im;

// a node's note is the comment (C) of its record
const markedCorrect = (node: GameNode) => node.hasProperty("TE") || (CORRECT.test(node.note) && !WRONG.test(node.note));
const markedWrong = (node: GameNode) => node.hasProperty("BM") || WRONG.test(node.note);

/** Where a problem starts: the last node before its first move, along the main line (past setup nodes). */
export function problemStart(root: GameNode): GameNode {
  let node = root;
  while (node.children.length === 1 && !node.children[0].move) node = node.children[0];
  return node;
}

/** The child move nodes of `parent` that lead to a correct line (same rules as `problemAnswers`). */
function correctMoveChildren(parent: GameNode): GameNode[] {
  const firsts = parent.children.filter((c) => c.move && !c.move.isPass);
  const correct = firsts.filter((c) => c.nodesInTree.some(markedCorrect));
  if (correct.length) return correct;
  const wrong = firsts.filter((c) => c.nodesInTree.some(markedWrong));
  if (wrong.length) return wrong.length < firsts.length ? firsts.filter((c) => !wrong.includes(c)) : [];
  return firsts.length === 1 ? firsts : [];
}

/**
 * The first moves a problem's record marks correct: those with a line marked correct after them; else, when some
 * lines are marked wrong, the first moves of the others; else the first move of the only line, the solution. Empty
 * when the record tells nothing.
 */
export function problemAnswers(start: GameNode): string[] {
  return [...new Set(correctMoveChildren(start).map((n) => n.move!.gtp()))];
}

const SOLUTION_NODE_PROPS = new Set(["B", "W", "C", "TE", "BM", "TR", "SQ", "CR", "MA", "LB", "PL"]);

/** Copy a problem's variation tree (from `start` downward) without board setup stones or analysis. */
export function solutionSgf(start: GameNode, player: Player): string | undefined {
  if (!start.children.some((c) => c.move && !c.move.isPass)) return undefined;
  const root = new GameNode();
  const sz = start.root.getProperty("SZ");
  if (sz) root.setProperty("SZ", sz);
  root.setProperty("PL", player);
  const copyChildren = (src: GameNode, dst: GameNode) => {
    for (const child of src.children) {
      const next = new GameNode(dst);
      for (const [k, vals] of child.properties) {
        if (SOLUTION_NODE_PROPS.has(k) && vals.length) next.addListProperty(k, [...vals]);
      }
      if (child.note) next.note = child.note;
      copyChildren(child, next);
    }
  };
  copyChildren(start, root);
  return writeSgf(root);
}

export interface ProblemStep {
  status: "continue" | "correct" | "wrong";
  /** the opponent's response move in GTP, when the problem tree has one */
  reply: string | null;
  /** the node in the solution tree after the move (and opponent's reply, if any) */
  nextNode: GameNode | null;
  /** SGF comment on the played or reply node, if any */
  comment: string;
}

/**
 * Advance one solver move through a problem's solution tree.
 * Returns `"continue"` with an opponent reply when the problem needs another move from the solver,
 * `"correct"` when a winning leaf is reached, or `"wrong"` (with any refutation reply from the tree).
 */
export function stepProblem(
  parent: GameNode,
  moveGtp: string,
  solver: Player,
  pickReply: (replies: GameNode[]) => GameNode = (replies) => replies[0],
): ProblemStep {
  const played = parent.children.find((c) => c.move && !c.move.isPass && c.move.gtp() === moveGtp);
  if (!played) return { status: "wrong", reply: null, nextNode: null, comment: "" };
  const winning = new Set(correctMoveChildren(parent));
  const oppMoves = played.children.filter((c) => c.move && !c.move.isPass && c.move.player !== solver);
  if (!winning.has(played)) {
    const wrongOpps = oppMoves.filter((o) => o.nodesInTree.some(markedWrong));
    const opp = oppMoves.length ? pickReply(wrongOpps.length ? wrongOpps : oppMoves) : null;
    const comment = (opp?.note.trim() || played.note.trim()).trim();
    return { status: "wrong", reply: opp?.move?.gtp() ?? null, nextNode: opp ?? played, comment };
  }
  if (!oppMoves.length) return { status: "correct", reply: null, nextNode: played, comment: played.note.trim() };
  const continuing = oppMoves.filter((o) =>
    o.children.some((c) => c.move && !c.move.isPass && c.move.player === solver),
  );
  if (continuing.length) {
    const solvable = continuing.filter((o) => correctMoveChildren(o).length > 0);
    const opp = pickReply(solvable.length ? solvable : continuing);
    const comment = (opp.note.trim() || played.note.trim()).trim();
    return { status: "continue", reply: opp.move!.gtp(), nextNode: opp, comment };
  }
  const goodOpps = oppMoves.filter(markedCorrect);
  const opp = pickReply(goodOpps.length ? goodOpps : oppMoves);
  const comment = (opp.note.trim() || played.note.trim()).trim();
  return { status: "correct", reply: opp.move!.gtp(), nextNode: opp, comment };
}

/** Extract one primary winning sequence (GTP moves) from a problem's solution tree, for showing after the verdict. */
export function solutionLine(start: GameNode, solver: Player): string[] {
  const line: string[] = [];
  let node: GameNode | null = start;
  while (node && line.length < 20) {
    const best: GameNode | undefined = correctMoveChildren(node)[0];
    if (!best?.move) break;
    line.push(best.move.gtp());
    const oppMoves: GameNode[] = best.children.filter((c) => c.move && !c.move.isPass && c.move.player !== solver);
    if (!oppMoves.length) break;
    const continuing: GameNode[] = oppMoves.filter((o) => correctMoveChildren(o).length > 0);
    const opp: GameNode | undefined = continuing[0] ?? oppMoves.find(markedCorrect) ?? oppMoves[0];
    if (!opp?.move) break;
    line.push(opp.move.gtp());
    if (!continuing.length) break;
    node = opp;
  }
  return line;
}

const VERDICT_ONLY =
  /^\s*(right|correct|wrong|incorrect|fail(ure|ed|s)?|\+|-|正解|正确|正確|失敗|失败|錯誤|错误)[.!。！]?\s*$/i;

/** True when a comment only restates right/wrong and adds no extra explanation for the quiz bar. */
export function isTrivialVerdictComment(comment: string): boolean {
  return !comment.trim() || VERDICT_ONLY.test(comment);
}

/** A card for a problem (the root of its record), or null when it has no stones to solve. */
export function problemCard(
  root: GameNode,
  source: { name: string; path: string | null },
  now: number,
): DeckCard | null {
  const start = problemStart(root);
  if (!Board.after(root.boardSize, start.nodesFromRoot).stones.length) return null;
  const answers = problemAnswers(start);
  const first = start.children.find((c) => c.move)?.move;
  const player: Player = start.hasProperty("PL") || !first ? start.nextPlayer : first.player;
  const sgf = positionSgf(start, { player, comment: true });
  const solution = answers.length ? solutionSgf(start, player) : undefined;
  return {
    id: hashText(sgf),
    sgf,
    player,
    moveNumber: start.depth + 1,
    played: "",
    pointsLost: 0,
    best: answers[0] ?? null,
    answers,
    ...(solution ? { solution } : {}),
    source: { ...source, date: null, black: "", white: "" },
    added: now,
    due: now,
    interval: 0,
    ease: START_EASE,
    reps: 0,
    lapses: 0,
    reviews: [],
  };
}

// ---------------------------------------------------------------- board orientation & color transforms
export function isIdentityTransform(t: BoardTransform): boolean {
  return t.rotation === 0 && !t.flip && !t.swapColors;
}

/** Pick a random board symmetry (8 for square boards, 4 for rectangular) and optional color swap. */
export function randomTransform(
  [sx, sy]: readonly [number, number],
  opts: { orientation: boolean; colors: boolean },
  rand: () => number = Math.random,
): BoardTransform {
  const rotations: (0 | 1 | 2 | 3)[] = sx === sy ? [0, 1, 2, 3] : [0, 2];
  return {
    rotation: opts.orientation ? rotations[Math.floor(rand() * rotations.length)] : 0,
    flip: opts.orientation ? rand() < 0.5 : false,
    swapColors: opts.colors ? rand() < 0.5 : false,
  };
}

/** Apply `t` (horizontal flip then clockwise rotation) to board coordinates `[x, y]` (0-indexed from bottom-left). */
export function transformCoords([x, y]: Coords, [sx, sy]: readonly [number, number], t: BoardTransform): Coords {
  const fx = t.flip ? sx - 1 - x : x;
  const fy = y;
  switch (t.rotation) {
    case 0:
      return [fx, fy];
    case 1:
      return [fy, sx - 1 - fx];
    case 2:
      return [sx - 1 - fx, sy - 1 - fy];
    case 3:
      return [sx - 1 - fy, fx];
  }
}

/** Invert `transformCoords`: map displayed coordinates back to the canonical board. */
export function invertCoords([tx, ty]: Coords, [sx, sy]: readonly [number, number], t: BoardTransform): Coords {
  let ux: number;
  let uy: number;
  switch (t.rotation) {
    case 0:
      [ux, uy] = [tx, ty];
      break;
    case 1:
      [ux, uy] = [sx - 1 - ty, tx];
      break;
    case 2:
      [ux, uy] = [sx - 1 - tx, sy - 1 - ty];
      break;
    case 3:
      [ux, uy] = [ty, sx - 1 - tx];
      break;
  }
  return [t.flip ? sx - 1 - ux : ux, uy];
}

/** Transform a GTP move string (like "Q16"); passes and invalid strings pass through unchanged. */
export function transformMoveGtp(gtp: string, boardSize: readonly [number, number], t: BoardTransform): string {
  if (!gtp || (!t.rotation && !t.flip)) return gtp;
  try {
    const m = Move.fromGtp(gtp);
    if (!m.coords) return gtp;
    return new Move(transformCoords(m.coords, boardSize, t)).gtp();
  } catch {
    return gtp;
  }
}

/** Map a displayed GTP move string back to canonical coordinates. */
export function invertMoveGtp(gtp: string, boardSize: readonly [number, number], t: BoardTransform): string {
  if (!gtp || (!t.rotation && !t.flip)) return gtp;
  try {
    const m = Move.fromGtp(gtp);
    if (!m.coords) return gtp;
    return new Move(invertCoords(m.coords, boardSize, t)).gtp();
  } catch {
    return gtp;
  }
}

const POINT_LIST_PROPS = new Set(["AB", "AW", "AE", "TR", "SQ", "CR", "MA"]);

/** Transform an SGF point or compressed rectangle ("aa:cc") into one or more transformed SGF points. */
function transformSgfPoints(value: string, boardSize: [number, number], t: BoardTransform): string[] {
  if (value.includes(":")) {
    const [a, b] = value.split(":");
    const ma = Move.fromSgf(a, boardSize);
    const mb = Move.fromSgf(b, boardSize);
    if (!ma.coords || !mb.coords) return [value];
    const [x0, x1] = [Math.min(ma.coords[0], mb.coords[0]), Math.max(ma.coords[0], mb.coords[0])];
    const [y0, y1] = [Math.min(ma.coords[1], mb.coords[1]), Math.max(ma.coords[1], mb.coords[1])];
    const out: string[] = [];
    for (let x = x0; x <= x1; x++)
      for (let y = y0; y <= y1; y++) out.push(new Move(transformCoords([x, y], boardSize, t)).sgf(boardSize));
    return out;
  }
  const m = Move.fromSgf(value, boardSize);
  if (!m.coords) return [value];
  return [new Move(transformCoords(m.coords, boardSize, t)).sgf(boardSize)];
}

/** Return a transformed copy of an SGF tree (preserving the original), applying rotation, mirror and/or color swap. */
export function transformTree(root: GameNode, t: BoardTransform): GameNode {
  if (isIdentityTransform(t)) return root;
  const boardSize = root.boardSize;
  const swapKey = (k: string): string => {
    if (!t.swapColors) return k;
    switch (k) {
      case "B":
        return "W";
      case "W":
        return "B";
      case "AB":
        return "AW";
      case "AW":
        return "AB";
      case "PB":
        return "PW";
      case "PW":
        return "PB";
      case "BR":
        return "WR";
      case "WR":
        return "BR";
      default:
        return k;
    }
  };
  const clone = (src: GameNode, parent?: GameNode): GameNode => {
    const dst = new GameNode(parent);
    for (const [rawKey, vals] of src.properties) {
      const key = swapKey(rawKey);
      if (rawKey === "B" || rawKey === "W") {
        dst.addListProperty(
          key,
          vals.map((v) => {
            const m = Move.fromSgf(v, boardSize);
            return m.coords ? new Move(transformCoords(m.coords, boardSize, t)).sgf(boardSize) : v;
          }),
        );
      } else if (POINT_LIST_PROPS.has(rawKey)) {
        dst.addListProperty(
          key,
          vals.flatMap((v) => transformSgfPoints(v, boardSize, t)),
        );
      } else if (rawKey === "LB") {
        dst.addListProperty(
          key,
          vals.map((v) => {
            const sep = v.indexOf(":");
            if (sep < 0) return v;
            const m = Move.fromSgf(v.slice(0, sep), boardSize);
            if (!m.coords) return v;
            return `${new Move(transformCoords(m.coords, boardSize, t)).sgf(boardSize)}${v.slice(sep)}`;
          }),
        );
      } else if (rawKey === "PL" && t.swapColors) {
        dst.addListProperty(
          key,
          vals.map((v) => (v === "B" ? "W" : v === "W" ? "B" : v)),
        );
      } else if (rawKey === "KM" && t.swapColors) {
        dst.addListProperty(
          key,
          vals.map((v) => {
            const n = Number(v);
            return Number.isFinite(n) && n !== 0 ? String(-n) : v;
          }),
        );
      } else {
        dst.addListProperty(key, [...vals]);
      }
    }
    if (src.note) dst.note = src.note;
    for (const child of src.children) clone(child, dst);
    return dst;
  };
  return clone(root);
}

/** Parse and transform an SGF string in one step. */
export function parseTransformedSgf(sgf: string, t: BoardTransform): GameNode {
  return transformTree(parseSgf(sgf), t);
}

/** The cards of the problems in an SGF file, which may hold one problem or a collection of them. */
export function problemCards(contents: string, file: { name: string; path: string | null }, now: number): DeckCard[] {
  const roots = parseSgfCollection(contents);
  return roots.flatMap((root, i) => {
    const name = roots.length > 1 ? `${file.name} #${i + 1}` : file.name;
    return problemCard(root, { name, path: file.path }, now) ?? [];
  });
}

// ---------------------------------------------------------------- review history
export interface DayReviews {
  /** YYYY-MM-DD, local time */
  day: string;
  solved: number;
  missed: number;
}

const allReviews = (deck: Deck) => deck.cards.flatMap((c) => c.reviews);

/** The tries of each of the last `days` days, up to the day of `now`, oldest first. */
export function reviewsByDay(deck: Deck, now: number, days = 30): DayReviews[] {
  const today = startOfDay(now);
  // days are found by date, not by 24-hour steps, which daylight saving time would throw off
  const out: DayReviews[] = [];
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(today);
    d.setDate(d.getDate() - i);
    out.push({ day: isoDay(d.getTime()), solved: 0, missed: 0 });
  }
  const index = new Map(out.map((d, i) => [d.day, i]));
  for (const r of allReviews(deck)) {
    const i = index.get(isoDay(r.at));
    if (i !== undefined) out[i][r.passed ? "solved" : "missed"]++;
  }
  return out;
}

export interface WeekReviews {
  /** the first day of the week (YYYY-MM-DD), which ends on a day like today */
  start: string;
  tries: number;
  /** the share of tries solved (0-1), or null without tries */
  rate: number | null;
}

/** The tries and how many were solved in each of the last `weeks` weeks (of 7 days, ending today), oldest first. */
export function solveRateByWeek(deck: Deck, now: number, weeks = 12): WeekReviews[] {
  const days = reviewsByDay(deck, now, weeks * 7);
  return Array.from({ length: weeks }, (_, w) => {
    const part = days.slice(w * 7, w * 7 + 7);
    const solved = part.reduce((s, d) => s + d.solved, 0);
    const tries = solved + part.reduce((s, d) => s + d.missed, 0);
    return { start: part[0].day, tries, rate: tries ? solved / tries : null };
  });
}

/** How many tries at a card failed (given up or missed). */
export const misses = (card: DeckCard) => card.reviews.filter((r) => !r.passed).length;

/** The cards missed most often, at most `max`: the most misses first, then those missed most recently. */
export function mostMissed(deck: Deck, max = 10): DeckCard[] {
  const lastMiss = (c: DeckCard) => Math.max(...c.reviews.filter((r) => !r.passed).map((r) => r.at));
  return deck.cards
    .filter((c) => misses(c) > 0)
    .sort((a, b) => misses(b) - misses(a) || lastMiss(b) - lastMiss(a))
    .slice(0, max);
}
