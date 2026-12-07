// Calibrated Rank AI with "adjust rank" (ai:p:rank adjust_rank): when a game you play against it in Play mode ends
// with a winner (and the AI played in it here), its rank moves one step, stronger after you win and weaker after you
// lose (KaTrain request #175).

import { rankLabel } from "../core/ai";
import { AI_RANK, MODE_PLAY, PLAYER_AI, PLAYER_HUMAN, type Player } from "../core/constants";
import type { Game } from "../core/game";
import { tf } from "../core/i18n";
import { get, setStatus } from "./appState";
import { updateConfig } from "./configState";

/** The ranks it moves between, as kyu_rank: 5 dan (-4) to 20 kyu. */
export const KYU_RANKS = [-4, 20] as const;

/** Who won the line through the current move: by resignation, or by KataGo's score after two passes. */
export function winnerOf(game: Game): Player | null {
  const cn = game.currentNode;
  if (cn.endState) return (/^([BW])\+/.exec(cn.endState)?.[1] as Player | undefined) ?? null;
  if (cn.parent && cn.isPass && cn.parent.isPass && cn.score !== null && cn.score !== undefined && cn.score !== 0)
    return cn.score > 0 ? "B" : "W";
  return null;
}

/** The kyu rank after a game: one step stronger after the human won, weaker after they lost, within KYU_RANKS. */
export function nextKyuRank(kyu: number, humanWon: boolean): number {
  return Math.min(KYU_RANKS[1], Math.max(KYU_RANKS[0], Math.round(kyu) + (humanWon ? -1 : 1)));
}

const adjusted = new WeakSet<Game>();
/** The games in which the AI played a move here: those played against it, not opened finished. */
const playedByAi = new WeakSet<Game>();

/** The AI played a move in `game` (src/state/trainer.ts). */
export function aiPlayedIn(game: Game) {
  playedByAi.add(game);
}

/** After every change: a game against Calibrated Rank that has just ended moves its rank, once. */
export function updateAdaptiveRank() {
  const { game, mode, config } = get();
  if (!game || mode !== MODE_PLAY || !playedByAi.has(game) || adjusted.has(game)) return;
  const settings = config.ai[AI_RANK];
  if (!settings?.adjust_rank) return;
  const players = config.ui.players;
  const human = (["B", "W"] as Player[]).find(
    (p) => players[p].type === PLAYER_HUMAN && players[p === "B" ? "W" : "B"].type === PLAYER_AI,
  );
  if (!human || players[human === "B" ? "W" : "B"].strategy !== AI_RANK) return;
  const winner = winnerOf(game);
  if (!winner) return;
  adjusted.add(game);
  const was = Number(settings.kyu_rank);
  const won = winner === human;
  const kyu = nextKyuRank(was, won);
  if (kyu !== was) updateConfig((c) => void (c.ai[AI_RANK] = { ...c.ai[AI_RANK], kyu_rank: kyu }));
  setStatus(
    tf(won ? "ai:adjust-won" : "ai:adjust-lost", { rank: rankLabel(1 - kyu), was: rankLabel(1 - was) }),
    "info",
  );
}
