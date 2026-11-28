// Comparing moves with what players of a rank would play (src/core/humanReview.ts): while the "Human moves" overlay
// or the Human tab of the info panel is on, the human policy of the current position and of the one before it are
// asked for, and the likeliest human moves that KataGo has no evaluation of are analyzed (refined) too.

import { PRIORITY_DEFAULT, PRIORITY_EXTRA_ANALYSIS } from "../core/constants";
import type { Game } from "../core/game";
import type { GameNode } from "../core/gameNode";
import { humanProfile, topHumanMoves } from "../core/humanReview";
import { get, refresh, set, type InfoTab } from "./appState";
import { updateConfig } from "./configState";
import { getEngine } from "./engineState";

/** The human policies asked for and not answered yet, by node and profile. */
const pending = new WeakMap<GameNode, Set<string>>();
/** The moves refined for the comparison, by node. */
const refined = new WeakMap<GameNode, Set<string>>();

/** The comparison is shown: on the board, or in the info panel. */
export function comparingWithHumans(): boolean {
  const { config, mode, infoTab } = get();
  return config.ui[mode].human || infoTab === "human";
}

/** The human-like model is configured: without it, KataGo has no human policy. */
export function hasHumanModel(): boolean {
  return !!get().config.engine.humanlike_model.trim();
}

export function setHumanRank(rank: string) {
  updateConfig((c) => void (c.ui.human_rank = rank));
  refresh();
}

export function setInfoTab(infoTab: InfoTab) {
  set({ infoTab });
  refresh();
}

/** The human policy of `node` for the current rank: an array, null when the engine gave none, undefined when unknown. */
export function humanPolicy(node: GameNode | null | undefined): number[] | null | undefined {
  return node?.humanPolicies.get(humanProfile(get().config.ui.human_rank));
}

function requestHumanPolicy(node: GameNode, profile: string) {
  const engine = getEngine();
  if (!engine?.isAlive || node.humanPolicies.has(profile)) return;
  const asked = pending.get(node) ?? new Set<string>();
  if (asked.has(profile)) return;
  asked.add(profile);
  pending.set(node, asked);
  const done = (policy: number[] | null) => {
    asked.delete(profile);
    node.humanPolicies.set(profile, policy);
    refresh();
  };
  engine.requestAnalysis(node, {
    callback: (result, partial) => !partial && done(result.humanPolicy ?? null),
    errorCallback: () => done(null),
    priority: PRIORITY_DEFAULT,
    visits: 1,
    timeLimit: false,
    ownership: false,
    reportEvery: null,
    extraSettings: { humanSLProfile: profile, ignorePreRootHistory: false },
  });
}

/** Ask KataGo about the likeliest human moves it has no evaluation of, once its own analysis is done. */
function refineHumanMoves(game: Game, node: GameNode, policy: number[]) {
  if (!node.analysisComplete) return;
  const done = refined.get(node) ?? new Set<string>();
  refined.set(node, done);
  for (const { move, candidate } of topHumanMoves(policy, node)) {
    const gtp = move.gtp();
    if (candidate || move.isPass || done.has(gtp)) continue;
    done.add(gtp);
    game.analyze(node, { refineMove: move, priority: PRIORITY_EXTRA_ANALYSIS });
  }
}

/** Run after every change (src/state/trainer.ts): what the comparison needs for the current position. */
export function updateHumanComparison() {
  const game = get().game;
  if (!game || !hasHumanModel() || !comparingWithHumans()) return;
  const profile = humanProfile(get().config.ui.human_rank);
  const node = game.currentNode;
  requestHumanPolicy(node, profile);
  if (node.parent && node.move) requestHumanPolicy(node.parent, profile);
  const policy = node.humanPolicies.get(profile);
  if (policy) refineHumanMoves(game, node, policy);
}
