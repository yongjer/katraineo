// What a screen reader is told as it happens, in an ARIA live region: the moves played or stepped to and what they
// captured, KataGo's evaluation of a position once its analysis is done, how a move of the mistake deck went, and
// the point under the board's keyboard cursor (src/ui/Board.tsx).

import { useEffect } from "react";
import { create } from "zustand";
import type { Game } from "../core/game";
import type { GameNode } from "../core/gameNode";
import { t, tf } from "../core/i18n";
import { Move, type Coords } from "../core/move";
import { analysisHiddenBy, quizOf, useStore } from "../state/store";
import { quizVerdict } from "./QuizBar";

const useAnnouncement = create<{ text: string; count: number }>(() => ({ text: "", count: 0 }));

/** Tell a screen reader `text` (even when it is what it was told last). */
export function announce(text: string) {
  useAnnouncement.setState((s) => ({ text, count: s.count + 1 }));
}

/** What a screen reader was told last. */
export const lastAnnouncement = () => useAnnouncement.getState().text;

const playerName = (player: "B" | "W") => t(player === "B" ? "a11y:player-B" : "a11y:player-W");

/** A point and what is on it: "D4, black stone". */
export function pointText(coords: Coords, stone: "B" | "W" | null): string {
  const point = new Move(coords).gtp();
  return tf(stone === "B" ? "a11y:point-B" : stone === "W" ? "a11y:point-W" : "a11y:point-empty", { point });
}

/** The move of a position: "Move 42: Black D4, 2 captured"; null for a node that sets up stones. */
export function moveText(game: Game, node: GameNode): string | null {
  if (!node.parent) return t("a11y:start");
  const move = node.move;
  if (!move) return null;
  const player = playerName(move.player);
  if (move.isPass) return tf("a11y:pass", { number: node.depth, player });
  const text = tf("a11y:move", { number: node.depth, player, move: move.gtp() });
  const captured = node === game.currentNode ? game.lastCapture.length : 0;
  return captured ? `${text}, ${tf("a11y:captures", { count: captured })}` : text;
}

/** KataGo's evaluation of a position, and how much the move to it lost. */
export function evaluationText(node: GameNode): string | null {
  const score = node.score;
  const winrate = node.winrate;
  if (score === null || winrate === null) return null;
  const lead =
    Math.abs(score) < 0.05
      ? t("a11y:even")
      : tf("a11y:leads", { player: playerName(score > 0 ? "B" : "W"), points: Math.abs(score).toFixed(1) });
  const wins = tf("a11y:wins", {
    player: playerName(winrate >= 0.5 ? "B" : "W"),
    percent: Math.round(100 * Math.max(winrate, 1 - winrate)),
  });
  const parts = [tf("a11y:evaluation", { lead, wins })];
  const lost = node.pointsLost;
  if (node.move && !node.move.isPass && lost !== null && lost >= 0.05)
    parts.push(
      tf("a11y:lost", { player: playerName(node.move.player), move: node.move.gtp(), points: lost.toFixed(1) }),
    );
  return parts.join(". ");
}

/**
 * Follow the game on screen, telling the moves, the evaluations and the mistake deck's verdicts as they come.
 * Returns the function that stops it.
 */
export function followGame(): () => void {
  let shown: GameNode | null = null;
  let evaluated: GameNode | null = null;
  let judged: object | null = null;
  return useStore.subscribe((s) => {
    const game = s.game;
    if (!game) return;
    const node = game.currentNode;
    const parts: string[] = [];
    if (node !== shown) {
      shown = node;
      const text = moveText(game, node);
      if (text) parts.push(text);
    }
    // a position of the mistake deck keeps KataGo's evaluation to itself until a move is judged, and Lock AI until
    // the game is over
    if (node !== evaluated && node.analysisComplete && !analysisHiddenBy(s)) {
      evaluated = node;
      const text = evaluationText(node);
      if (text) parts.push(text);
    }
    const quiz = quizOf(game);
    if (quiz?.result && quiz.result !== judged) {
      judged = quiz.result;
      const verdict = quizVerdict(quiz);
      if (verdict) parts.push(verdict.text);
    }
    if (parts.length) announce(parts.join(". "));
  });
}

export function Announcer() {
  const { text, count } = useAnnouncement();
  useEffect(() => followGame(), []);
  return (
    <div className="visually-hidden" role="status" aria-live="polite" aria-atomic="true">
      {/* a new element each time, so that the same words are told again */}
      <span key={count}>{text}</span>
    </div>
  );
}
