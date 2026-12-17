// Analysis and the tools built on it: extra analysis modes, pondering, principal variations, AI self-play,
// setting up a position and the tsumego frame.

import { MODE_ANALYZE } from "../core/constants";
import type { ExtraAnalysisMode, Game, NewGameSettings } from "../core/game";
import type { GameNode } from "../core/gameNode";
import { Move } from "../core/move";
import { addTsumegoFrame } from "../core/tsumego";
import { get, refresh, set } from "./appState";
import { updateConfig } from "./configState";
import { clearStatus } from "./engineState";
import { guardUnsaved, markDirty, newGame } from "./files";
import { randomTarget, scoreGuessOf, setScoreGuess } from "./scoreGuess";

export function analyzeExtra(mode: ExtraAnalysisMode, kwargs: Parameters<Game["analyzeExtra"]>[1] = {}) {
  const game = get().game;
  if (!game) return;
  if (mode === "stop") {
    set({ pondering: false });
    if (get().status?.level === "analysis") clearStatus();
  }
  game.analyzeExtra(mode, kwargs);
  refresh();
}

export function togglePondering() {
  set((s) => ({ pondering: !s.pondering }));
  refresh();
}

export function resetAnalysis() {
  get().game?.resetCurrentAnalysis();
  refresh();
}

/** Add a principal variation (from the current position) to the move tree, as a middle click on it does. */
export function addPvToTree(moves: string[]) {
  const game = get().game;
  if (!game || !moves.length) return;
  let node = game.currentNode;
  for (const gtp of moves) {
    node = node.play(Move.fromGtp(gtp, node.nextPlayer));
    game.analyze(node, { analyzeFast: true });
  }
  markDirty();
  refresh();
}

export function selfplayToEnd() {
  const game = get().game;
  if (!game || !game.engine) return;
  game.selfplay("end");
  markDirty();
  refresh();
}

/**
 * New game, then AI self-play until `untilMove` aiming for `blackScore` ("Set up Position"). With `random`, the score
 * aimed at is drawn between -blackScore and +blackScore, and the position's score is to be guessed
 * (src/state/scoreGuess.ts).
 */
export function setupPosition(settings: NewGameSettings, untilMove: number, blackScore: number, random = false) {
  updateConfig((c) => {
    c.game.setup_move = untilMove;
    c.game.setup_advantage = blackScore;
    c.game.setup_random = random;
  });
  newGame(settings);
  const game = get().game!;
  const target = random ? randomTarget(blackScore) : blackScore;
  if (random)
    setScoreGuess(game, { settings, untilMove, range: blackScore, position: null, guess: null, answer: null });
  const finished = (node: GameNode) => {
    const guess = scoreGuessOf(game);
    if (guess && !guess.position) {
      guess.position = node;
      refresh();
    }
  };
  const start = () => {
    if (get().game !== game || !game.active) return;
    if (!game.root.analysisExists) {
      setTimeout(start, 100); // self-play steers from the root score
      return;
    }
    game.selfplay(untilMove, target, finished);
  };
  start();
}

export function requestSetupPosition(settings: NewGameSettings, untilMove: number, blackScore: number, random = false) {
  guardUnsaved(() => setupPosition(settings, untilMove, blackScore, random));
}

export function tsumegoFrame(ko: boolean, margin: number) {
  const game = get().game;
  if (!game || !game.stones.length) return;
  const [node, region] = addTsumegoFrame(game, ko, margin);
  game.setCurrentNode(node);
  set({ mode: MODE_ANALYZE });
  if (region) game.setRegionOfInterest(region);
  game.analyze(node);
  markDirty();
  refresh();
}
