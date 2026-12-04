// Training on the mistake deck (src/core/deck.ts, saved as deck.json in the app data folder). Mistakes come from the
// game on screen and from analyzing a folder of games (the user's own, src/state/library.ts), and problems from SGF
// files of problems. Reviewing shows each position due in a tab of its own, with KataGo's hints hidden
// (src/state/quiz.ts); the first move played there is judged by the points it loses, once KataGo has analyzed it (or,
// for a problem, by the answers its record marks), and the card is scheduled again by how it went.

import { MODE_ANALYZE, type Player } from "../core/constants";
import { mainLine } from "../core/batch";
import {
  addCards,
  answerQuality,
  cardOf,
  dueCards,
  findMistakes,
  followGameInfo,
  invertMoveGtp,
  parseTransformedSgf,
  problemCards,
  quality,
  randomTransform,
  readDeck,
  resetCard,
  RUN_SIZE,
  schedule,
  stepProblem,
  transformMoveGtp,
  transformTree,
  writeDeck,
  type Deck,
  type DeckCard,
  type DeckSettings,
} from "../core/deck";
import { Game } from "../core/game";
import type { GameNode } from "../core/gameNode";
import { t, tf } from "../core/i18n";
import { Move } from "../core/move";
import { parseSgf } from "../core/sgf";
import { addTsumegoFrame } from "../core/tsumego";
import { get, log, refresh, set, setStatus } from "./appState";
import { getEngine, host } from "./engineState";
import { importUrl, openGamePath } from "./files";
import { goTo } from "./moves";
import { platform, type OpenedFile } from "./platform";
import { quizOf, setQuiz, type Quiz } from "./quiz";
import {
  requestCloseActiveTab,
  showGame,
  stashActiveTab,
  switchTab,
  tabTitle,
  tabWithFile,
  tabWithSourceUrl,
} from "./tabs";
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

export function resetCardSchedule(id: string) {
  const now = Date.now();
  return changeDeck((d) => ({ ...d, cards: d.cards.map((c) => (c.id === id ? resetCard(c, now) : c)) }));
}

/** After the game info of a game changed: its cards, found by `positions` (cardPositions before the change), follow. */
export async function followGameInfoInDeck(positions: Map<string, GameNode>) {
  const deck = await loadDeck();
  if (deck.cards.some((card) => positions.has(card.id))) await changeDeck((d) => followGameInfo(d, positions));
}

/** Add the mistakes of `player` in the main line of a game; how many positions were new. */
export async function addMistakes(
  root: GameNode,
  player: Player,
  source: { name: string; path: string | null; link?: string },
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
  const added = await addMistakes(game.root, player, {
    name: tabTitle(game),
    path: game.sgfFilename,
    ...(game.sourceUrl ? { link: game.sourceUrl } : {}),
  });
  setStatus(tf("deck:added", { count: added }), "info");
}

const baseName = (path: string) => path.split(/[\\/]/).pop() ?? path;

/** The SGF files of problems the user chooses: one file (which may hold a collection), or a folder of them. */
async function pickProblemFiles(from: "file" | "folder"): Promise<OpenedFile[] | null> {
  if (from === "file") {
    const file = await platform.openGameFile();
    return file && [file];
  }
  if (!platform.isDesktop) return platform.pickGameFiles();
  const folder = await platform.pickFolder(t("deck:import-folder"));
  if (!folder) return null;
  const files: OpenedFile[] = [];
  for (const path of await platform.listGameFiles(folder, true)) {
    if (!/\.sgf$/i.test(path)) continue;
    const file = await platform.readGameFile(path);
    // named by the folder and the path within it, like the files a browser reads
    files.push({ ...file, name: `${baseName(folder)}/${path.slice(folder.length).replace(/^[\\/]+/, "")}` });
  }
  return files;
}

/** Add the problems of SGF files to the deck: those of one file, or of every SGF file in a folder. */
export async function importProblems(from: "file" | "folder") {
  let files: OpenedFile[] | null;
  try {
    files = await pickProblemFiles(from);
  } catch (e) {
    return setStatus(tf("deck:import-failed", { error: String(e) }), "error");
  }
  if (!files) return;
  const now = Date.now();
  const cards: DeckCard[] = [];
  const failed: string[] = [];
  for (const file of files) {
    if (from === "folder" && !/\.sgf$/i.test(file.name)) continue;
    try {
      cards.push(...problemCards(file.contents, { name: file.name, path: file.path }, now));
    } catch (e) {
      log(`Cannot read the problems of ${file.name}: ${e}`, "error");
      failed.push(file.name);
    }
  }
  let added = 0;
  await changeDeck((d) => {
    const result = addCards(d, cards);
    added = result.added;
    return result.deck;
  });
  const message = tf("deck:imported", { count: added, problems: cards.length });
  if (failed.length) setStatus(`${message} ${tf("deck:import-unreadable", { files: failed.join(", ") })}`, "error");
  else setStatus(message, "info");
}

/** Open the game a mistake comes from, at the move played there (from disk or its online link). */
export async function openCardGame(card: DeckCard) {
  if (card.answers) return;
  const path = card.source.path;
  const link = card.source.link;
  if (path && platform.isDesktop) {
    const open = tabWithFile(path);
    if (open) switchTab(open.id);
    else await openGamePath(path);
    const game = get().game;
    if (game?.sgfFilename !== path) return;
    const node = mainLine(game.root)[card.moveNumber];
    if (node) goTo(node);
    return;
  }
  if (!link) return;
  const open = tabWithSourceUrl(link);
  if (open) switchTab(open.id);
  else if (!(await importUrl(link))) return;
  const game = get().game;
  if (!game) return;
  const node = mainLine(game.root)[card.moveNumber];
  if (node) goTo(node);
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
  const settings = get().deck?.settings;
  let rawRoot: GameNode;
  try {
    rawRoot = parseSgf(card.sgf);
  } catch (e) {
    return setStatus(tf("Failed to load SGF", { error: String(e) }), "error");
  }
  const boardSize = rawRoot.boardSize;
  const transform = randomTransform(boardSize, {
    orientation: !!settings?.randomizeOrientation,
    colors: !!settings?.randomizeColors,
  });
  let game: Game;
  try {
    game = new Game(host, engine, { moveTree: transformTree(rawRoot, transform), analyze: false });
  } catch (e) {
    return setStatus(tf("Failed to load SGF", { error: String(e) }), "error");
  }
  let solutionRoot: GameNode | null = null;
  if (card.solution) {
    try {
      solutionRoot = parseTransformedSgf(card.solution, transform);
    } catch {
      solutionRoot = null;
    }
  }
  game.title = card.answers
    ? tf("deck:problem-tab", { name: card.source.name })
    : tf("deck:tab", { move: card.moveNumber });
  game.redo(9999);
  let position = game.currentNode;
  if (card.answers && !card.answers.length) {
    // a problem judged by KataGo: a tsumego frame fills the rest of the board, for it to read the problem as one
    const [framed, region] = addTsumegoFrame(game, false, 4);
    game.setCurrentNode(framed);
    if (region) game.setRegionOfInterest(region);
    position = framed;
  }
  setQuiz(game, {
    card,
    position,
    transform,
    boardSize,
    solutionRoot,
    solutionNode: solutionRoot,
    expectFrom: position,
    lastReply: null,
    answer: null,
    result: null,
    ...run,
  });
  set({ dialog: null });
  showGame(game, MODE_ANALYZE, { replace });
  if (game.regionOfInterest) {
    // as after a move played in a region (Game.play): the whole board, for the evaluation, then the region's moves
    game.analyze(position, { analyzeFast: true });
    game.analyze(position, { regionOfInterest: game.regionOfInterest });
  } else game.analyze(position);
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

/**
 * Judge the move played in a quiz: by a problem's solution tree (playing opponent replies for multi-move problems),
 * by legacy first-move answers, or once KataGo has analyzed it and the position. Runs after every change.
 */
export function updateQuiz() {
  const game = get().game;
  const quiz = quizOf(game);
  if (!game || !quiz || quiz.result) return;
  const cn = game.currentNode;
  const solver: Player = quiz.transform.swapColors ? (quiz.card.player === "B" ? "W" : "B") : quiz.card.player;

  if (quiz.solutionNode) {
    if (cn.parent !== quiz.expectFrom || !cn.move || cn.move.player !== solver) return;
    if (!quiz.answer) quiz.answer = cn;
    const step = stepProblem(quiz.solutionNode, cn.move.gtp(), solver, (replies) => {
      return replies[Math.floor(Math.random() * replies.length)];
    });
    const opponent: Player = solver === "B" ? "W" : "B";
    if (step.reply) {
      try {
        game.play(Move.fromGtp(step.reply, opponent), { analyze: step.status !== "continue" });
      } catch {
        // malformed SGF reply on an occupied point: leave the solver's move as the last node
      }
    }
    if (step.status === "continue") {
      quiz.solutionNode = step.nextNode;
      quiz.expectFrom = game.currentNode;
      quiz.lastReply = step.reply ? { move: step.reply, comment: step.comment } : null;
      refresh();
      return;
    }
    quiz.lastReply = null;
    judge(quiz, quiz.answer.move!.gtp(), null, step.status === "correct", step.comment);
    return;
  }

  if (!quiz.answer && cn.parent === quiz.position && cn.move) quiz.answer = cn;
  const answer = quiz.answer;
  if (!answer) return;
  const move = answer.move!.gtp();
  if (quiz.card.answers?.length) {
    const expected = quiz.card.answers.map((m) => transformMoveGtp(m, quiz.boardSize, quiz.transform));
    judge(quiz, move, null, expected.includes(move));
  } else if (answer.analysisComplete && quiz.position.analysisComplete) {
    judge(quiz, move, answer.pointsLost ?? null);
  }
}

/** Judge a try: passed by `correct` (a problem's answers), or else by the points it lost. */
function judge(quiz: Quiz, move: string | null, pointsLost: number | null, correct?: boolean, comment?: string) {
  const deck = get().deck;
  if (!deck) return;
  const passLoss = deck.settings.passLoss;
  const byAnswers = !!quiz.card.answers?.length;
  const passed = byAnswers ? !!correct : pointsLost !== null && pointsLost <= passLoss;
  const canonicalMove = move ? invertMoveGtp(move, quiz.boardSize, quiz.transform) : "";
  const review = { at: Date.now(), move: canonicalMove, pointsLost, passed };
  const card = deck.cards.find((c) => c.id === quiz.card.id) ?? quiz.card;
  const next = schedule(card, review, byAnswers ? answerQuality(move, passed) : quality(pointsLost, passLoss));
  quiz.result = {
    move,
    pointsLost,
    passed,
    ...(comment ? { comment } : {}),
    at: review.at,
    due: next.due,
  };
  quiz.card = next;
  refresh();
  if (deck.cards.some((c) => c.id === next.id))
    void changeDeck((d) => ({ ...d, cards: d.cards.map((c) => (c.id === next.id ? next : c)) }));
}
