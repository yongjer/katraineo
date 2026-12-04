// Above the board while a position of the mistake deck is on screen (src/state/deck.ts): what to find and where the
// position comes from, then how the move played went, when the position comes back, and on to the next one.

import { useEffect, useState } from "react";
import type { Player } from "../core/constants";
import { DAY, isTrivialVerdictComment, solutionLine, transformMoveGtp } from "../core/deck";
import { t, tf } from "../core/i18n";
import { platform } from "../state/platform";
import { backToPosition, giveUp, nextCard, openCardGame, quizOf, useStore, type Quiz } from "../state/store";

/** When a card is due, from now: "now", "in 10 minutes", "in 3 hours", "in 6 days". */
export function dueLabel(due: number, now: number): string {
  const ms = due - now;
  if (ms <= 0) return t("deck:due-now");
  if (ms < 60 * 60 * 1000) return tf("deck:in-minutes", { count: Math.max(1, Math.round(ms / 60000)) });
  if (ms < DAY) return tf("deck:in-hours", { count: Math.round(ms / 3600000) });
  return tf("deck:in-days", { count: Math.round(ms / DAY) });
}

/** The time, updated every minute: for showing when cards are due. */
export function useNow(every = 60_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), every);
    return () => clearInterval(timer);
  }, [every]);
  return now;
}

/** How the move played went (shown in the quiz bar, and told to screen readers), or null before it is judged. */
export function quizVerdict(quiz: Quiz): { text: string; tone: "good" | "bad" } | null {
  const { card, result } = quiz;
  if (!result) return null;
  const lost = result.pointsLost?.toFixed(1);
  if (result.move === null) return { text: t("deck:gave-up"), tone: "bad" };
  if (card.answers?.length)
    return result.passed
      ? { text: tf("deck:correct", { move: result.move }), tone: "good" }
      : { text: tf("deck:wrong", { move: result.move }), tone: "bad" };
  return result.passed
    ? { text: tf(result.pointsLost! <= 0.5 ? "deck:best" : "deck:passed", { move: result.move, lost }), tone: "good" }
    : { text: tf("deck:missed", { move: result.move, lost }), tone: "bad" };
}

export function QuizBar() {
  const game = useStore((s) => s.game);
  useStore((s) => s.tick); // the quiz changes with the game
  const quiz = quizOf(game);
  if (!game || !quiz) return null;
  const { card, result, transform, boardSize } = quiz;
  const remaining = quiz.total - quiz.index;
  const problem = !!card.answers;
  const byAnswers = !!card.answers?.length;
  const player: Player = transform.swapColors ? (card.player === "B" ? "W" : "B") : card.player;
  const showMove = (m: string) => transformMoveGtp(m, boardSize, transform);
  const players = [`${card.source.black || "?"} – ${card.source.white || "?"}`, card.source.date]
    .filter(Boolean)
    .join(", ");
  const source = problem ? card.source.name : tf("deck:source", { game: players, move: card.moveNumber });
  const verdict = quizVerdict(quiz);
  const best = card.best ? showMove(card.best) : (quiz.position.candidateMoves.find((c) => c.order === 0)?.move ?? "–");
  const line = quiz.solutionRoot ? solutionLine(quiz.solutionRoot, player) : [];
  const answer = byAnswers
    ? line.length > 1
      ? tf("deck:problem-sequence", { moves: line.join(" → ") })
      : tf("deck:problem-answer", { moves: card.answers!.map(showMove).join(t("deck:or")) })
    : problem
      ? tf("deck:problem-best", { best })
      : tf("deck:answer", { played: showMove(card.played), lost: card.pointsLost.toFixed(1), best });
  const find = problem
    ? t(player === "B" ? "deck:problem-B" : "deck:problem-W")
    : t(player === "B" ? "deck:find-B" : "deck:find-W");
  const note = result?.comment && !isTrivialVerdictComment(result.comment) ? result.comment : null;
  const replyNote =
    quiz.lastReply?.comment && !isTrivialVerdictComment(quiz.lastReply.comment) ? quiz.lastReply.comment : null;
  const canOpenGame = !problem && ((!!card.source.path && platform.isDesktop) || !!card.source.link);
  return (
    <div className="quiz-bar" role="region" aria-label={t("deck:title")}>
      <div className="quiz-text">
        {verdict ? (
          <>
            <strong className={`verdict verdict-${verdict.tone}`}>
              {verdict.text}
              {note && <span className="quiz-comment"> — {note}</span>}
            </strong>
            <span>
              {answer} {tf("deck:next-review", { when: dueLabel(result!.due, result!.at) })}
            </span>
          </>
        ) : (
          <>
            <strong className="quiz-title">
              <span className={`stone-dot stone-dot-${player}`} aria-hidden="true" />
              {find}
            </strong>
            <span className="muted">
              {quiz.lastReply
                ? `${tf("deck:opponent-replied", { move: quiz.lastReply.move })}${replyNote ? ` — ${replyNote}` : ""}`
                : quiz.answer
                  ? tf("deck:checking", { move: quiz.answer.move!.gtp() })
                  : source}
              {quiz.total > 1 && ` · ${tf("deck:count", { index: quiz.index, total: quiz.total })}`}
            </span>
          </>
        )}
      </div>
      <div className="quiz-actions">
        {!result && (!quiz.answer || !!quiz.solutionNode) && (
          <button className="text-button small" onClick={giveUp}>
            {t("deck:give-up")}
          </button>
        )}
        {result && canOpenGame && (
          <button className="text-button small" onClick={() => void openCardGame(card)}>
            {t("deck:open-game")}
          </button>
        )}
        {result && game.currentNode !== quiz.position && (
          <button className="text-button small" onClick={backToPosition}>
            {t("deck:to-position")}
          </button>
        )}
        {result && (
          <button className="primary small" onClick={nextCard}>
            {remaining > 0 ? tf("deck:next", { count: remaining }) : t("deck:finish")}
          </button>
        )}
      </div>
    </div>
  );
}
