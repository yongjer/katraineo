// The mistake deck (src/state/deck.ts): reviewing the positions due, adding the mistakes of the game on screen, the
// settings, and the positions with when each comes back.

import { useEffect } from "react";
import type { Player } from "../../core/constants";
import { dueCards, isDue, RUN_SIZE, type DeckCard } from "../../core/deck";
import { t, tf } from "../../core/i18n";
import {
  addGameMistakes,
  gameMistakes,
  loadDeck,
  openDialog,
  quizOf,
  removeCard,
  setDeckSettings,
  startReview,
  useStore,
} from "../../state/store";
import { dueLabel, useNow } from "../QuizBar";
import { Field, Modal, NumberInput } from "./common";

export function DeckDialog() {
  const deck = useStore((s) => s.deck);
  useEffect(() => {
    void loadDeck();
  }, []);
  const close = () => openDialog(null);
  const now = useNow();
  const due = deck ? dueCards(deck, now).length : 0;
  return (
    <Modal
      title={t("deck:title")}
      onClose={close}
      wide
      footer={
        <button className="primary" disabled={!due} onClick={() => void startReview()}>
          {due ? tf("deck:review", { count: Math.min(due, RUN_SIZE) }) : t("deck:none-due")}
        </button>
      }
    >
      {deck && (
        <div className="deck-dialog">
          <p className="deck-summary">
            {deck.cards.length ? tf("deck:summary", { cards: deck.cards.length, due }) : t("deck:empty")}
          </p>
          <FromThisGame />
          <section className="deck-section">
            <h3>{t("deck:settings")}</h3>
            <div className="deck-settings">
              <Field label={t("deck:min-loss")}>
                <NumberInput
                  min={0.5}
                  step={0.5}
                  value={deck.settings.minLoss}
                  onValue={(v) => void setDeckSettings({ minLoss: Math.max(0.5, v) })}
                />
              </Field>
              <Field label={t("deck:pass-loss")}>
                <NumberInput
                  min={0}
                  step={0.5}
                  value={deck.settings.passLoss}
                  onValue={(v) => void setDeckSettings({ passLoss: Math.max(0, v) })}
                />
              </Field>
              <Field label={t("deck:per-game")}>
                <NumberInput
                  min={1}
                  step={1}
                  value={deck.settings.perGame}
                  onValue={(v) => void setDeckSettings({ perGame: Math.max(1, Math.round(v)) })}
                />
              </Field>
            </div>
          </section>
          {deck.cards.length > 0 && <Cards cards={deck.cards} now={now} />}
        </div>
      )}
    </Modal>
  );
}

/** Adding the mistakes of each player of the game on screen. */
function FromThisGame() {
  const game = useStore((s) => s.game);
  useStore((s) => s.tick); // its analysis comes in
  useStore((s) => s.deck?.settings);
  if (!game || quizOf(game) || !game.root.children.length) return null;
  const analyzed = game.mainLineThroughCurrent.some((n) => n.move && n.analysisComplete);
  const name = (p: Player) => game.root.getProperty(p === "B" ? "PB" : "PW", "")!.trim();
  return (
    <section className="deck-section">
      <h3>{t("deck:from-game")}</h3>
      {!analyzed ? (
        <p className="muted">{t("deck:not-analyzed")}</p>
      ) : (
        <div className="deck-from-game">
          {(["B", "W"] as const).map((player) => {
            const count = gameMistakes(player).length;
            return (
              <div key={player} className="deck-player">
                <span className={`stone-dot stone-dot-${player}`} aria-hidden="true" />
                <span className="deck-player-name">
                  {name(player) || t(player === "B" ? "setup:black" : "setup:white")}
                </span>
                <span className="muted">{tf("deck:found", { count })}</span>
                <button className="text-button small" disabled={!count} onClick={() => void addGameMistakes(player)}>
                  {t("deck:add")}
                </button>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

function Cards({ cards, now }: { cards: DeckCard[]; now: number }) {
  const sorted = [...cards].sort((a, b) => a.due - b.due);
  return (
    <div className="progress-table-wrap">
      <table className="progress-table deck-table">
        <thead>
          <tr>
            <th>{t("deck:game")}</th>
            <th>{t("deck:move")}</th>
            <th className="num">{t("deck:lost")}</th>
            <th>{t("deck:next-review-short")}</th>
            <th className="num">{t("deck:tries")}</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {sorted.map((card) => {
            const passed = card.reviews.filter((r) => r.passed).length;
            const players = `${card.source.black || "?"} – ${card.source.white || "?"}`;
            return (
              <tr key={card.id}>
                <td className="deck-game" title={card.source.path ?? card.source.name}>
                  {card.source.date && <span className="muted">{card.source.date} </span>}
                  {players}
                </td>
                <td>
                  <span className="move-name">
                    <span
                      className={`stone-dot stone-dot-${card.player}`}
                      aria-label={t(card.player === "B" ? "setup:black" : "setup:white")}
                    />
                    {tf("deck:move-at", { move: card.played, number: card.moveNumber })}
                  </span>
                </td>
                <td className="num">−{card.pointsLost.toFixed(1)}</td>
                <td className={isDue(card, now) ? "deck-due" : ""}>
                  {card.reviews.length ? dueLabel(card.due, now) : t("deck:new")}
                </td>
                <td className="num">{card.reviews.length ? `${passed}/${card.reviews.length}` : "–"}</td>
                <td className="deck-actions">
                  <button className="text-button small" onClick={() => void startReview([card.id])}>
                    {t("deck:practice")}
                  </button>
                  <button
                    className="icon-button small"
                    aria-label={t("deck:remove")}
                    title={t("deck:remove")}
                    onClick={() => void removeCard(card.id)}
                  >
                    ✕
                  </button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
