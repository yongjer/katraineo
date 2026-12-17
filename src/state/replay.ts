// Replaying the moves of the line on screen on their own, one every few seconds (general.replay_seconds), with the
// stone sounds. Any other move to another position (a key, a click on the board, the move tree or the graph), or
// another tab, stops it.

import type { Game } from "../core/game";
import type { GameNode } from "../core/gameNode";
import { sounds } from "../ui/sounds";
import { get, refresh, set, useStore } from "./appState";

let timer: ReturnType<typeof setTimeout> | null = null;
/** The game replayed, and the position the replay put on screen: anything else means someone moved elsewhere. */
let replayed: { game: Game; node: GameNode } | null = null;
let watching = false;

export function toggleReplay() {
  if (get().replaying) stopReplay();
  else startReplay();
}

/** Replay from the position on screen; at the end of its line, from the start of the game. */
export function startReplay() {
  const game = get().game;
  if (!game || game.insertMode) return;
  if (!game.currentNode.children.length) {
    game.setCurrentNode(game.root);
    if (!game.root.children.length) return;
  }
  if (!watching) {
    watching = true;
    useStore.subscribe((s) => {
      if (s.replaying && replayed && (s.game !== replayed.game || s.game.currentNode !== replayed.node)) stopReplay();
    });
  }
  replayed = { game, node: game.currentNode };
  set({ replaying: true });
  refresh();
  schedule();
}

export function stopReplay() {
  if (timer) clearTimeout(timer);
  timer = null;
  replayed = null;
  if (get().replaying) set({ replaying: false });
}

function schedule() {
  const seconds = Math.max(0.1, get().config.general.replay_seconds || 1);
  timer = setTimeout(step, seconds * 1000);
}

function step() {
  timer = null;
  const game = get().game;
  if (!replayed || !game || game !== replayed.game || game.currentNode !== replayed.node) return stopReplay();
  const before = game.prisonerCount.B + game.prisonerCount.W;
  game.redo(1);
  const node = game.currentNode;
  if (node === replayed.node) return stopReplay();
  replayed = { game, node };
  if (game.prisonerCount.B + game.prisonerCount.W > before) sounds.capture();
  else if (node.move && !node.move.isPass) sounds.stone();
  if (node.children.length) schedule();
  else stopReplay();
  refresh();
}
