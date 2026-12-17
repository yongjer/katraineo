// Above the board while a position made by Set up Position with a random score is on screen (src/state/scoreGuess.ts):
// first that it is being made, then a field for Black's lead, then KataGo's score and how far off the guess was.

import { useState } from "react";
import { t, tf } from "../core/i18n";
import { requestSetupPosition } from "../state/analysis";
import { answerGuess, guessSession, refresh, scoreGuessOf, useStore } from "../state/store";
import { announce } from "./Announcer";

export function GuessBar() {
  const game = useStore((s) => s.game);
  useStore((s) => s.tick); // the position is made move by move
  const [text, setText] = useState("");
  const guess = scoreGuessOf(game);
  if (!game || !guess) return null;
  const value = /^\s*[-+]?\d+(\.\d+)?\s*$/.test(text) ? parseFloat(text) : null;
  const node = guess.position ?? game.currentNode;
  const lead = (score: number) => node.formatScore(score)!;
  const session = guessSession();
  return (
    <div className="quiz-bar guess-bar" role="region" aria-label={t("guess:title")}>
      {!guess.position ? (
        <div className="quiz-text">
          <strong className="quiz-title">{t("guess:title")}</strong>
          <span className="muted">{tf("guess:making", { move: game.currentNode.depth, until: guess.untilMove })}</span>
        </div>
      ) : guess.answer === null ? (
        <form
          className="guess-form"
          onSubmit={(e) => {
            e.preventDefault();
            if (value === null || !answerGuess(guess, value)) return;
            refresh();
            announce(tf("guess:result", resultParams()));
          }}
        >
          <label className="quiz-text">
            <strong className="quiz-title">{t("guess:title")}</strong>
            <span className="muted">{t("guess:ask")}</span>
          </label>
          <div className="quiz-actions">
            <input
              type="number"
              step={0.5}
              className="guess-input"
              aria-label={t("guess:ask")}
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
            <button type="submit" className="primary small" disabled={value === null || node.score === null}>
              {t("guess:check")}
            </button>
          </div>
        </form>
      ) : (
        <>
          <div className="quiz-text">
            <strong className={`verdict verdict-${Math.abs(guess.guess! - guess.answer) <= 3 ? "good" : "bad"}`}>
              {tf("guess:result", resultParams())}
            </strong>
            <span className="muted">
              {tf("guess:session", { count: session.count, average: session.average.toFixed(1) })}
            </span>
          </div>
          <div className="quiz-actions">
            <button
              className="primary small"
              onClick={() => requestSetupPosition(guess.settings, guess.untilMove, guess.range, true)}
            >
              {t("guess:another")}
            </button>
          </div>
        </>
      )}
    </div>
  );

  function resultParams() {
    return {
      answer: lead(guess!.answer!),
      guess: lead(guess!.guess!),
      off: Math.abs(guess!.guess! - guess!.answer!).toFixed(1),
    };
  }
}
