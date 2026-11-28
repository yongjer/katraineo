// Links to game records: what to download for a link that was pasted or typed, above all links to games on OGS
// (online-go.com), whose pages are not SGF files: the SGF of a game or a review is at its API address.

export interface GameRecordLink {
  /** what to download */
  url: string;
  /** a name for the game, for the status bar and the tab */
  name: string;
}

const OGS_HOST = /^(?:www\.|beta\.)?online-go\.com$/i;

/** The SGF download of an OGS game or review page, or null for any other address. */
function ogsRecord(url: URL): GameRecordLink | null {
  if (!OGS_HOST.test(url.hostname)) return null;
  const path = url.pathname.replace(/\/+$/, "");
  // a game: /game/123, /game/view/123, /game/123/whatever; the API address itself
  let m = /^\/(?:game(?:\/view)?|api\/v1\/games)\/(\d+)(?:\/|$)/.exec(path);
  if (m) return { url: `https://online-go.com/api/v1/games/${m[1]}/sgf`, name: `OGS ${m[1]}` };
  // reviews and demo boards (a demo board is a review)
  m = /^\/(?:review(?:\/view)?|demo(?:\/view)?|api\/v1\/reviews)\/(\d+)(?:\/|$)/.exec(path);
  if (m) return { url: `https://online-go.com/api/v1/reviews/${m[1]}/sgf`, name: `OGS review ${m[1]}` };
  return null;
}

/** The last part of a link's path, without query: the file name of an SGF link. */
function linkName(url: URL): string {
  const last = decodeURIComponent(url.pathname.split("/").filter(Boolean).pop() ?? "");
  return last || url.hostname;
}

/**
 * The game record a pasted text links to, or null if it is no link (an SGF, say). The text may have more around the
 * link ("my game: https://online-go.com/game/123"), but not be a game record itself.
 */
export function gameRecordLink(text: string): GameRecordLink | null {
  const trimmed = text.trim();
  if (trimmed.startsWith("(")) return null; // an SGF, even if a comment in it has a link
  for (const [candidate] of trimmed.matchAll(/https?:\/\/[^\s<>"'()]+/gi)) {
    let url: URL;
    try {
      url = new URL(candidate.replace(/[.,;:!?]+$/, "")); // not the full stop after a link in a sentence
    } catch {
      continue;
    }
    const ogs = ogsRecord(url);
    if (ogs) return ogs;
  }
  // any other link only at the start of the text, downloaded as it is
  const lead = /^https?:\/\/\S+/i.exec(trimmed)?.[0];
  if (!lead) return null;
  try {
    return { url: lead, name: linkName(new URL(lead)) };
  } catch {
    return { url: lead, name: lead };
  }
}
