// Estimating the rank the game on screen was played at (src/core/rankEstimate.ts), from the Human tab: the human-like
// model is asked about each position of the main line at each rank, behind the analysis of the moves on screen.

import { BatchCancelled } from "../core/batch";
import { PRIORITY_RANK_ESTIMATE } from "../core/constants";
import type { Game } from "../core/game";
import { t, tf } from "../core/i18n";
import { gameRanks, requestHumanPolicies, type GameRanks } from "../core/rankEstimate";
import { get, refresh, setStatus } from "./appState";
import { getEngine } from "./engineState";
import { hasHumanModel } from "./human";

export interface RankRun {
  running: boolean;
  /** of the human policies asked for */
  progress: [number, number];
  result: GameRanks | null;
  error: string | null;
  controller: AbortController;
}

/** The estimate of each open game, while it runs and once it is done. */
const runs = new WeakMap<Game, RankRun>();

export function rankRunOf(game: Game | null | undefined): RankRun | undefined {
  return game ? runs.get(game) : undefined;
}

/** Estimate the rank each player of the game on screen played at; the result stays with the game. */
export async function estimateRanks() {
  const game = get().game;
  const engine = getEngine();
  if (!game || runs.get(game)?.running) return;
  if (!hasHumanModel()) return setStatus(t("human:no-model"), "error");
  if (!engine?.isAlive) return setStatus(t("batch:no-engine"), "error");
  const run: RankRun = {
    running: true,
    progress: [0, 0],
    result: null,
    error: null,
    controller: new AbortController(),
  };
  runs.set(game, run);
  refresh();
  try {
    await requestHumanPolicies(engine, game.root, {
      priority: PRIORITY_RANK_ESTIMATE,
      signal: run.controller.signal,
      onProgress: (done, total) => {
        if (done === run.progress[0] && total === run.progress[1]) return;
        run.progress = [done, total];
        refresh();
      },
    });
    run.result = gameRanks(game.root);
  } catch (e) {
    if (!(e instanceof BatchCancelled)) {
      run.error = e instanceof Error ? e.message : String(e);
      setStatus(tf("rank:failed", { error: run.error }), "error");
    }
  } finally {
    run.running = false;
    refresh();
  }
}

export function cancelRankEstimate() {
  rankRunOf(get().game)?.controller.abort();
}
