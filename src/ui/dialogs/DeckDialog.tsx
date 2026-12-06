// The mistake deck (src/state/deck.ts): reviewing the positions due, adding the mistakes of the game on screen,
// importing problems, the settings, and the positions with when each comes back.

import { useEffect, useMemo, useState } from "react";
import type { Player } from "../../core/constants";
import { dueCards, filterCards, isDue, RUN_SIZE, type DeckCard, type DeckFilterKind } from "../../core/deck";
import { t, tf } from "../../core/i18n";
import {
  addGameMistakes,
  gameMistakes,
  importProblems,
  loadDeck,
  openDialog,
  quizOf,
  removeCard,
  resetCardSchedule,
  setDeckSettings,
  startReview,
  useStore,
} from "../../state/store";
import { PositionPreview } from "../PositionPreview";
import { dueLabel, useNow } from "../QuizBar";
import { Field, Modal, NumberInput } from "./common";
import { CardSource } from "./DeckHistory";
import { openProgress } from "./ProgressDialog";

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
        <div className="modal-actions">
          <button className="text-button deck-history-link" onClick={() => openProgress("deck")}>
            {t("deck:history")}
          </button>
          <button className="primary" disabled={!due} onClick={() => void startReview()}>
            {due ? tf("deck:review", { count: Math.min(due, RUN_SIZE) }) : t("deck:none-due")}
          </button>
        </div>
      }
    >
      {deck && (
        <div className="deck-dialog">
          <p className="deck-summary">
            {deck.cards.length ? tf("deck:summary", { cards: deck.cards.length, due }) : t("deck:empty")}
          </p>
          <FromThisGame />
          <section className="deck-section">
            <h3>{t("deck:problems")}</h3>
            <p className="muted deck-hint">{t("deck:problems:hint")}</p>
            <div className="deck-import">
              <button className="text-button small" onClick={() => void importProblems("file")}>
                {t("deck:import-file")}
              </button>
              <button className="text-button small" onClick={() => void importProblems("folder")}>
                {t("deck:import-folder")}
              </button>
            </div>
          </section>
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
              <Field label={t("deck:new-per-day")}>
                <NumberInput
                  min={1}
                  step={1}
                  value={deck.settings.newPerDay}
                  onValue={(v) => void setDeckSettings({ newPerDay: Math.max(1, Math.round(v)) })}
                />
              </Field>
              <Field label={t("deck:randomize-orientation")} hint={t("deck:randomize-orientation:hint")}>
                <input
                  type="checkbox"
                  checked={deck.settings.randomizeOrientation}
                  onChange={(e) => void setDeckSettings({ randomizeOrientation: e.target.checked })}
                />
              </Field>
              <Field label={t("deck:randomize-colors")} hint={t("deck:randomize-colors:hint")}>
                <input
                  type="checkbox"
                  checked={deck.settings.randomizeColors}
                  onChange={(e) => void setDeckSettings({ randomizeColors: e.target.checked })}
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

const DECK_FILTERS: [DeckFilterKind, string][] = [
  ["all", "progress:all"],
  ["due", "deck:filter-due"],
  ["mistakes", "deck:filter-mistakes"],
  ["problems", "deck:filter-problems"],
];

function Cards({ cards, now }: { cards: DeckCard[]; now: number }) {
  const [kind, setKind] = useState<DeckFilterKind>("all");
  const [query, setQuery] = useState("");
  const filtered = useMemo(
    () => filterCards(cards, { kind, query }, now).sort((a, b) => a.due - b.due),
    [cards, kind, query, now],
  );
  const filtering = kind !== "all" || query.trim() !== "";
  return (
    <section className="deck-section">
      <div className="deck-filter-bar">
        <div className="tabs" role="radiogroup" aria-label={t("deck:filter")}>
          {DECK_FILTERS.map(([id, label]) => (
            <button
              key={id}
              role="radio"
              aria-checked={kind === id}
              className={kind === id ? "active" : ""}
              onClick={() => setKind(id)}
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
          placeholder={t("deck:search")}
          aria-label={t("deck:search")}
          spellCheck={false}
        />
        {filtering && filtered.length > 0 && (
          <button
            className="text-button small"
            onClick={() => void startReview(filtered.slice(0, RUN_SIZE).map((c) => c.id))}
          >
            {tf("deck:practice-filtered", { count: Math.min(filtered.length, RUN_SIZE) })}
          </button>
        )}
      </div>
      {!filtered.length ? (
        <p className="muted deck-hint">{t("deck:no-matches")}</p>
      ) : (
        <div className="progress-table-wrap">
          <table className="progress-table deck-table">
            <thead>
              <tr>
                <th>
                  <span className="visually-hidden">{t("deck:position")}</span>
                </th>
                <th>{t("deck:game")}</th>
                <th>{t("deck:move")}</th>
                <th className="num">{t("deck:lost")}</th>
                <th>{t("deck:next-review-short")}</th>
                <th className="num">{t("deck:tries")}</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {filtered.map((card) => {
                const passed = card.reviews.filter((r) => r.passed).length;
                return (
                  <tr key={card.id}>
                    <td className="deck-preview">
                      <PositionPreview sgf={card.sgf} />
                    </td>
                    <td className="deck-game" title={card.source.path ?? card.source.link ?? card.source.name}>
                      <CardSource card={card} />
                    </td>
                    <td>
                      <span className="move-name">
                        <span
                          className={`stone-dot stone-dot-${card.player}`}
                          role="img"
                          aria-label={t(card.player === "B" ? "setup:black" : "setup:white")}
                        />
                        {card.answers
                          ? t("deck:problem")
                          : tf("deck:move-at", { move: card.played, number: card.moveNumber })}
                      </span>
                    </td>
                    <td className="num">{card.answers ? "–" : `−${card.pointsLost.toFixed(1)}`}</td>
                    <td className={isDue(card, now) ? "deck-due" : ""}>
                      {card.reviews.length ? dueLabel(card.due, now) : t("deck:new")}
                    </td>
                    <td className="num">{card.reviews.length ? `${passed}/${card.reviews.length}` : "–"}</td>
                    <td className="deck-actions">
                      <button className="text-button small" onClick={() => void startReview([card.id])}>
                        {t("deck:practice")}
                      </button>
                      {card.reviews.length > 0 && (
                        <button
                          className="icon-button small"
                          aria-label={t("deck:reset-card")}
                          title={t("deck:reset-card")}
                          onClick={() => void resetCardSchedule(card.id)}
                        >
                          ↺
                        </button>
                      )}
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
      )}
    </section>
  );
}
