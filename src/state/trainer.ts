// The logic that runs after every change (refresh): the mistake sound, teaching undos, AI moves, pondering, and the
// rank of an adaptive Calibrated Rank AI when a game ends.

import { generateAiMove, HumanPolicyUnavailableError } from "../core/ai";
import { MODE_PLAY, PLAYER_AI, PLAYER_HUMAN, PLAYING_TEACHING } from "../core/constants";
import type { GameNode } from "../core/gameNode";
import { tf } from "../core/i18n";
import { sounds } from "../ui/sounds";
import { get, log, refresh, set, setStatus, setUpdateLogic } from "./appState";
import { getEngine } from "./engineState";
import { markDirty } from "./files";
import { updateQuiz } from "./deck";
import { updateHumanComparison } from "./human";
import { guessHidesAnalysis } from "./scoreGuess";
import { aiPlayedIn, updateAdaptiveRank } from "./adaptiveRank";

const mistakeSoundPlayed = new WeakSet<GameNode>();
/** Positions where the AI could not move: it does not try again on its own there (Force AI Move does). */
let aiFailedAt = new WeakSet<GameNode>();

/** Let the AI try again where it could not move, as something it lacked (the human-like model) was set up. */
export function retryAiMoves() {
  aiFailedAt = new WeakSet();
}

function updateState() {
  const { game, mode, config, aiThinking, pondering } = get();
  if (!game) return;
  const cn = game.currentNode;
  const players = config.ui.players;
  if (mode === MODE_PLAY && cn.move) {
    const last = players[cn.player];
    const pl = cn.pointsLost;
    if (
      last.type === PLAYER_HUMAN &&
      cn.analysisComplete &&
      pl !== null &&
      pl > config.trainer.eval_thresholds.at(-4)! &&
      !mistakeSoundPlayed.has(cn)
    ) {
      mistakeSoundPlayed.add(cn);
      sounds.mistake();
    }
  }
  // teaching games: undo the human's move if it lost too many points
  const teaching =
    mode === MODE_PLAY &&
    !!cn.move &&
    !!cn.parent &&
    players[cn.player].type === PLAYER_HUMAN &&
    players[cn.player].subtype === PLAYING_TEACHING;
  if (teaching && cn.analysisComplete && cn.parent!.analysisComplete && !cn.children.length && !game.endResult) {
    if (game.analyzeUndo(cn)) {
      refresh();
      return;
    }
  }
  if (
    mode === MODE_PLAY &&
    !aiThinking &&
    get().dialog === null &&
    get().setupTool === null &&
    cn.analysisComplete &&
    players[cn.nextPlayer].type === PLAYER_AI &&
    !cn.children.length &&
    !aiFailedAt.has(cn) &&
    !game.endResult &&
    !(teaching && cn.autoUndo === null) &&
    // a position whose score is to be guessed stays as it was made until the guess
    !guessHidesAnalysis(game)
  ) {
    void aiMove(cn);
  }
  const engine = getEngine();
  if (engine && engine.isAlive) {
    if (pondering) game.analyzeExtra("ponder");
    else engine.stopPondering();
  }
  updateHumanComparison();
  updateQuiz();
  updateAdaptiveRank();
}
setUpdateLogic(updateState);

async function aiMove(node: GameNode) {
  const { game, config } = get();
  if (!game || game.currentNode !== node) return;
  const strategy = config.ui.players[node.nextPlayer].strategy;
  set({ aiThinking: true });
  try {
    const played = await generateAiMove(game, strategy, config.ai[strategy] ?? {});
    if (played && get().game === game) {
      aiPlayedIn(game);
      sounds.stone();
      markDirty();
    }
  } catch (e) {
    aiFailedAt.add(node);
    log(`AI move failed: ${e}`, "error");
    if (e instanceof HumanPolicyUnavailableError) setStatus(e.message, "error");
    else setStatus(tf("AI move failed", { error: String(e) }), "error");
  } finally {
    set({ aiThinking: false });
    refresh();
  }
}

export function aiMoveNow() {
  const game = get().game;
  if (!game || get().aiThinking) return;
  aiFailedAt.delete(game.currentNode);
  void aiMove(game.currentNode);
}
