// Importing a player's games from OGS (online-go.com) into the library (src/state/library.ts): finding the account of
// a username, listing its finished games, the newest first, and downloading the SGF of each, no faster than OGS's API
// allows.

import { BatchCancelled } from "./batch";

const OGS_SITE = "https://online-go.com";
const OGS_API = `${OGS_SITE}/api/v1`;
/** The games asked for in one page of a player's games. */
const PAGE_SIZE = 50;
/** No more often than this to the API... */
const INTERVAL_MS = 1000;
/** ...and, after OGS answers 429 (too many requests), this long before asking again, longer each time. */
const BACKOFF_MS = 30_000;
const RETRIES = 3;

export interface OgsAccount {
  /** as OGS spells it */
  username: string;
  id: number;
}

export interface OgsGame {
  id: number;
  black: string;
  white: string;
  /** when it ended (ISO time) */
  ended: string;
}

/** The page of an OGS game: the library's id of a game imported from OGS, and how it is opened again. */
export const ogsGameLink = (id: number) => `${OGS_SITE}/game/${id}`;
export const ogsSgfUrl = (id: number) => `${OGS_API}/games/${id}/sgf`;

/** The OGS usernames of a text: separated by commas (or new lines), each once. */
export function ogsUsernames(text: string): string[] {
  const names = text
    .split(/[,\n]/)
    .map((n) => n.trim())
    .filter(Boolean);
  return names.filter((n, i) => names.findIndex((m) => m.toLowerCase() === n.toLowerCase()) === i);
}

type Sleep = (ms: number, signal?: AbortSignal) => Promise<void>;

const sleep: Sleep = (ms, signal) =>
  new Promise((resolve) => {
    const timer = setTimeout(done, ms);
    function done() {
      clearTimeout(timer);
      signal?.removeEventListener("abort", done);
      resolve();
    }
    signal?.addEventListener("abort", done);
  });

/**
 * Requests to the OGS API, one at a time and at most one a second, asking again (after a while) for what OGS turned
 * down for too many requests.
 */
export class OgsClient {
  private next = 0;

  constructor(
    private fetchText: (url: string) => Promise<string>,
    private timing: { interval: number; backoff: number; sleep: Sleep; now: () => number } = {
      interval: INTERVAL_MS,
      backoff: BACKOFF_MS,
      sleep,
      now: () => Date.now(),
    },
  ) {}

  async text(url: string, signal?: AbortSignal): Promise<string> {
    for (let attempt = 0; ; attempt++) {
      const wait = this.next - this.timing.now();
      if (wait > 0) await this.timing.sleep(wait, signal);
      if (signal?.aborted) throw new BatchCancelled();
      this.next = this.timing.now() + this.timing.interval;
      try {
        return await this.fetchText(url);
      } catch (e) {
        // both platforms' fetchText say "<url> returned <status>"
        if (!/returned 429\b/.test(String(e)) || attempt >= RETRIES) throw e;
        this.next = this.timing.now() + this.timing.backoff * (attempt + 1);
      }
    }
  }

  async json<T>(url: string, signal?: AbortSignal): Promise<T> {
    return JSON.parse(await this.text(url, signal)) as T;
  }
}

/** The account of a username (in any case), or null when OGS has none. */
export async function findOgsAccount(
  client: OgsClient,
  username: string,
  signal?: AbortSignal,
): Promise<OgsAccount | null> {
  const page = await client.json<{ results?: { id: number; username: string }[] }>(
    `${OGS_API}/players?username=${encodeURIComponent(username)}`,
    signal,
  );
  const found = page.results?.find((p) => p.username.toLowerCase() === username.toLowerCase());
  return found ? { username: found.username, id: found.id } : null;
}

interface GamesPage {
  next: string | null;
  results: {
    id: number;
    ended: string | null;
    outcome: string;
    rengo?: boolean;
    players: { black: { username: string }; white: { username: string } };
  }[];
}

/**
 * Of the `recent` newest finished games of an account, those that are not `known` (in the library already), leaving
 * out those that are no game to learn from: cancelled ones, and rengo, where a side is a team. As the newest come
 * first, a page of games all known ends the list: the older ones were imported before.
 */
export async function newOgsGames(
  client: OgsClient,
  account: OgsAccount,
  recent: number,
  known: (id: number) => boolean,
  signal?: AbortSignal,
): Promise<OgsGame[]> {
  const games: OgsGame[] = [];
  const query = `ordering=-ended&ended__isnull=false&page_size=${Math.max(1, Math.min(PAGE_SIZE, recent))}`;
  let url: string | null = `${OGS_API}/players/${account.id}/games?${query}`;
  let seen = 0;
  while (url && seen < recent) {
    const page: GamesPage = await client.json<GamesPage>(url, signal);
    const listed = page.results.slice(0, recent - seen);
    seen += listed.length;
    const fresh = listed.filter((g) => !known(g.id));
    for (const g of fresh)
      if (g.ended && !g.rengo && g.outcome !== "Cancellation")
        games.push({ id: g.id, black: g.players.black.username, white: g.players.white.username, ended: g.ended });
    if (!fresh.length || !listed.length) break;
    // only ever to OGS itself
    url = page.next?.startsWith(`${OGS_API}/`) ? page.next : null;
  }
  return games;
}
