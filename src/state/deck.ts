// Training on the mistake deck (src/core/deck.ts, saved as deck.json in the app data folder). Mistakes come from the
// game on screen and from analyzing a folder of games (the user's own, src/state/library.ts). Reviewing shows each
// position due in a tab of its own, with KataGo's hints hidden (src/state/quiz.ts); the first move played there is
// judged by the points it loses, once KataGo has analyzed it, and the card is scheduled again by how it went.

import { MODE_ANALYZE, type Player } from "../core/constants";
import {
  addCards,
  cardOf,
  dueCards,
  findMistakes,
  quality,
  readDeck,
  RUN_SIZE,
  schedule,
  writeDeck,
  type Deck,
  type DeckCard,
  type DeckSettings,
} from "../core/deck";
import { Game } from "../core/game";
import type { GameNode } from "../core/gameNode";
import { t, tf } from "../core/i18n";
import { parseSgf } from "../core/sgf";
import { get, log, refresh, set, setStatus } from "./appState";
import { getEngine, host } from "./engineState";
import { goTo } from "./moves";
import { platform } from "./platform";
import { quizOf, setQuiz, type Quiz } from "./quiz";
import { requestCloseActiveTab, showGame, stashActiveTab, tabTitle } from "./tabs";
import { openDialog } from "./uiState";

const DECK_FILE = "deck.json";

let loading: Promise<Deck> | null = null;

/** The deck, loaded on first use. */
export function loadDeck(): Promise<Deck> {
  const loaded = get().deck;
  if (loaded) return Promise.resolve(loaded);
  loading ??= platform
    .loadData(DECK_FILE)
    .catch((e) => {
      log(`Cannot read the mistake deck: ${e}`, "error");
      return null;
    })
    .then((text) => {
      const deck = get().deck ?? readDeck(text);
      set({ deck });
      return deck;
    });
  return loading;
}

async function saveDeck(deck: Deck) {
  set({ deck });
  try {
    await platform.saveData(DECK_FILE, writeDeck(deck));
  } catch (e) {
    log(`Cannot save the mistake deck: ${e}`, "error");
  }
}

async function changeDeck(change: (deck: Deck) => Deck) {
  await loadDeck();
  await saveDeck(change(get().deck!));
}

export function setDeckSettings(changes: Partial<DeckSettings>) {
  return changeDeck((d) => ({ ...d, settings: { ...d.settings, ...changes } }));
}

export function removeCard(id: string) {
  return changeDeck((d) => ({ ...d, cards: d.cards.filter((c) => c.id !== id) }));
}

/** Add the mistakes of `player` in the main line of a game; how many positions were new. */
export async function addMistakes(
  root: GameNode,
  player: Player,
  source: { name: string; path: string | null },
): Promise<number> {
  const deck = await loadDeck();
  const now = Date.now();
  const cards = findMistakes(root, player, deck.settings).map((node) => cardOf(node, source, now));
  let added = 0;
  await changeDeck((d) => {
    const result = addCards(d, cards);
    added = result.added;
    return result.deck;
  });
  return added;
}

/** The mistakes of `player` in the game on screen, by the deck's settings. */
export function gameMistakes(player: Player): GameNode[] {
  const { game, deck } = get();
  return game && deck && !quizOf(game) ? findMistakes(game.root, player, deck.settings) : [];
}

/** Add the mistakes of `player` in the game on screen. */
export async function addGameMistakes(player: Player) {
  const game = get().game;
  if (!game) return;
  const added = await addMistakes(game.root, player, { name: tabTitle(game), path: game.sgfFilename });
  setStatus(tf("deck:added", { count: added }), "info");
}

/** Review the cards due now (the first RUN_SIZE), or the given ones (practicing them before they are due). */
export async function startReview(ids?: string[]) {
  const deck = await loadDeck();
  const cards = ids ? deck.cards.filter((c) => ids.includes(c.id)) : dueCards(deck, Date.now()).slice(0, RUN_SIZE);
  if (!cards.length) return setStatus(t("deck:none-due"), "info");
  showCard(cards[0], { queue: cards.slice(1).map((c) => c.id), index: 1, total: cards.length });
}

/** Show a card's position in the tab of the quiz before it, or like any game opened (see showGame). */
function showCard(card: DeckCard, run: Pick<Quiz, "queue" | "index" | "total">) {
  const replace = !!quizOf(get().game);
  stashActiveTab();
  const engine = getEngine();
  engine?.focusGame();
  let game: Game;
  try {
    game = new Game(host, engine, { moveTree: parseSgf(card.sgf), analyze: false });
  } catch (e) {
    return setStatus(tf("Failed to load SGF", { error: String(e) }), "error");
  }
  game.title = tf("deck:tab", { move: card.moveNumber });
  game.redo(9999);
  const position = game.currentNode;
  setQuiz(game, { card, position, answer: null, result: null, ...run });
  set({ dialog: null });
  showGame(game, MODE_ANALYZE, { replace });
  game.analyze(position);
}

/** The next card of the run, or the end of it: back to the deck. */
export function nextCard() {
  const quiz = quizOf(get().game);
  if (!quiz) return;
  const cards = get().deck?.cards ?? [];
  for (const [i, id] of quiz.queue.entries()) {
    const card = cards.find((c) => c.id === id);
    if (card) return showCard(card, { queue: quiz.queue.slice(i + 1), index: quiz.index + 1 + i, total: quiz.total });
  }
  requestCloseActiveTab();
  openDialog("deck");
}

/** Give up on the position: KataGo's hints show, and the card comes back soon. */
export function giveUp() {
  const quiz = quizOf(get().game);
  if (quiz && !quiz.result) judge(quiz, null, null);
}

/** Back to the position, to see what KataGo would have played. */
export function backToPosition() {
  const quiz = quizOf(get().game);
  if (quiz?.result) goTo(quiz.position);
}

/** Judge the first move played in a quiz, once KataGo has analyzed it and the position. Runs after every change. */
export function updateQuiz() {
  const game = get().game;
  const quiz = quizOf(game);
  if (!game || !quiz || quiz.result) return;
  const cn = game.currentNode;
  if (!quiz.answer && cn.parent === quiz.position && cn.move) quiz.answer = cn;
  const answer = quiz.answer;
  if (answer?.analysisComplete && quiz.position.analysisComplete)
    judge(quiz, answer.move!.gtp(), answer.pointsLost ?? null);
}

function judge(quiz: Quiz, move: string | null, pointsLost: number | null) {
  const deck = get().deck;
  if (!deck) return;
  const passLoss = deck.settings.passLoss;
  const passed = pointsLost !== null && pointsLost <= passLoss;
  const review = { at: Date.now(), move: move ?? "", pointsLost, passed };
  const card = deck.cards.find((c) => c.id === quiz.card.id) ?? quiz.card;
  const next = schedule(card, review, quality(pointsLost, passLoss));
  quiz.result = { move, pointsLost, passed, at: review.at, due: next.due };
  quiz.card = next;
  refresh();
  if (deck.cards.some((c) => c.id === next.id))
    void changeDeck((d) => ({ ...d, cards: d.cards.map((c) => (c.id === next.id ? next : c)) }));
}
