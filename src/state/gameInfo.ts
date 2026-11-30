// Editing the game info of the game on screen (KaTrain's New Game dialog in "editgame" mode): the players and their
// ranks, the rules, the komi and the game's name. A change of the rules or the komi changes what every position is
// worth, so the whole game is analyzed again.

import { SGF_INTERNAL_COMMENTS_MARKER } from "../core/constants";
import { cardPositions } from "../core/deck";
import { RULESETS } from "../core/engine";
import type { Game } from "../core/game";
import { t } from "../core/i18n";
import { get, refresh, setStatus } from "./appState";
import { followGameInfoInDeck, loadDeck } from "./deck";
import { markDirty } from "./files";
import { quizOf } from "./quiz";

export interface GameInfo {
  black: string;
  white: string;
  blackRank: string;
  whiteRank: string;
  /** as the rules menu names them, see normalizedRules */
  rules: string;
  komi: number;
  name: string;
}

/** The SGF property of each text of the game info. */
const TEXT_PROPERTIES = { black: "PB", white: "PW", blackRank: "BR", whiteRank: "WR", name: "GN" } as const;

/**
 * The rules of a game record as the rules menu names them ("jp" or "Japanese" → "japanese"), or as written when they
 * are none of those (KataGo's rules as JSON, say).
 */
export function normalizedRules(ruleset: string): string {
  return RULESETS[ruleset.trim().toLowerCase()] ?? ruleset.trim();
}

/** A player name that Katraineo wrote for an AI carries a marker, which is not for showing. */
const shown = (text: string) => text.replaceAll(SGF_INTERNAL_COMMENTS_MARKER, "").trim();

/** The game info of a game, as the Edit game tab shows it. */
export function gameInfoOf(game: Game): GameInfo {
  const text = (property: string) => shown(game.root.getProperty(property, ""));
  return {
    black: text("PB"),
    white: text("PW"),
    blackRank: text("BR"),
    whiteRank: text("WR"),
    rules: normalizedRules(game.root.ruleset),
    komi: game.komi,
    name: text("GN"),
  };
}

/** Whether the game on screen has game info to edit: not a position of the mistake deck. */
export function canEditGameInfo(game: Game | null): game is Game {
  return !!game && !quizOf(game);
}

/**
 * Write the game info of the game on screen: what changed of it (an emptied text removes its property), so that a
 * record keeps its own spelling of what did not ("jp" stays "jp"). The game is then unsaved, and its cards in the
 * mistake deck follow. When the rules or the komi changed, the whole game is analyzed again. What changed: nothing,
 * the info, or the analysis too.
 */
export async function editGameInfo(info: GameInfo): Promise<"none" | "info" | "analysis"> {
  const game = get().game;
  if (!canEditGameInfo(game)) return "none";
  const before = gameInfoOf(game);
  const texts = (Object.keys(TEXT_PROPERTIES) as (keyof typeof TEXT_PROPERTIES)[]).filter(
    (k) => info[k].trim() !== before[k],
  );
  const rules = info.rules !== before.rules;
  const komi = info.komi !== before.komi;
  if (!texts.length && !rules && !komi) return "none";

  // the cards of this game in the deck, found by their positions as they are now
  const deck = await loadDeck();
  const positions = deck.cards.length ? cardPositions(game.root) : null;
  if (get().game !== game) return "none"; // another game came on screen meanwhile

  const root = game.root;
  for (const k of texts) {
    const value = info[k].trim();
    if (value) root.setProperty(TEXT_PROPERTIES[k], value);
    else root.clearProperty(TEXT_PROPERTIES[k]);
  }
  if (rules) root.setProperty("RU", info.rules);
  if (komi) root.setProperty("KM", info.komi);
  markDirty();
  if (rules || komi) {
    game.reanalyze(root.nodesInTree);
    setStatus(t("gameinfo:reanalyzing"), "info");
  }
  refresh();
  if (positions) await followGameInfoInDeck(positions);
  return rules || komi ? "analysis" : "info";
}
