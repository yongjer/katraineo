import { describe, expect, it } from "vitest";
import { BatchCancelled } from "../src/core/batch";
import { findOgsAccount, newOgsGames, OgsClient, ogsGameLink, ogsSgfUrl, ogsUsernames } from "../src/core/ogs";

/** A clock that only moves when slept on, and what was asked for. */
function client(answer: (url: string, attempt: number) => string) {
  let now = 0;
  const requests: { url: string; at: number }[] = [];
  const slept: number[] = [];
  const fetchText = async (url: string) => {
    requests.push({ url, at: now });
    return answer(url, requests.filter((r) => r.url === url).length);
  };
  const ogs = new OgsClient(fetchText, {
    interval: 1000,
    backoff: 30_000,
    now: () => now,
    sleep: async (ms) => {
      slept.push(ms);
      now += ms;
    },
  });
  return { ogs, requests, slept };
}

const game = (id: number, extra: Record<string, unknown> = {}) => ({
  id,
  ended: "2026-03-06T17:49:51Z",
  outcome: "Resignation",
  players: { black: { username: `b${id}` }, white: { username: `w${id}` } },
  ...extra,
});

describe("importing games from OGS", () => {
  it("reads the usernames of a text", () => {
    expect(ogsUsernames(" alice, Bob\ncarol,,ALICE ")).toEqual(["alice", "Bob", "carol"]);
    expect(ogsUsernames("  ")).toEqual([]);
  });

  it("links to games and their SGF", () => {
    expect(ogsGameLink(12)).toBe("https://online-go.com/game/12");
    expect(ogsSgfUrl(12)).toBe("https://online-go.com/api/v1/games/12/sgf");
  });

  it("asks at most once a second, and again after a while when OGS says too many requests", async () => {
    const { ogs, requests, slept } = client((url, attempt) => {
      if (url === "b" && attempt < 3) throw new Error("https://online-go.com/b returned 429 Too Many Requests");
      return url;
    });
    expect(await ogs.text("a")).toBe("a");
    expect(await ogs.text("b")).toBe("b");
    expect(requests.map((r) => [r.url, r.at])).toEqual([
      ["a", 0],
      ["b", 1000],
      ["b", 31_000],
      ["b", 91_000],
    ]);
    expect(slept).toEqual([1000, 30_000, 60_000]);
  });

  it("gives up on other errors, and after a few times too many", async () => {
    const failing = client(() => {
      throw new Error("https://online-go.com/api/v1/games/429/sgf returned 404 Not Found");
    });
    await expect(failing.ogs.text("x")).rejects.toThrow("404");
    expect(failing.requests).toHaveLength(1);
    const busy = client(() => {
      throw new Error("x returned 429 Too Many Requests");
    });
    await expect(busy.ogs.text("x")).rejects.toThrow("429");
    expect(busy.requests).toHaveLength(4);
  });

  it("stops waiting when cancelled", async () => {
    const { ogs, requests } = client((url) => url);
    await ogs.text("a");
    const run = new AbortController();
    run.abort();
    await expect(ogs.text("b", run.signal)).rejects.toBeInstanceOf(BatchCancelled);
    expect(requests).toHaveLength(1);
  });

  it("finds the account of a username in any case", async () => {
    const { ogs, requests } = client((url) =>
      JSON.stringify({ results: url.includes("nobody") ? [] : [{ id: 7, username: "Let it go" }] }),
    );
    expect(await findOgsAccount(ogs, "let IT go")).toEqual({ username: "Let it go", id: 7 });
    expect(requests[0].url).toBe("https://online-go.com/api/v1/players?username=let%20IT%20go");
    expect(await findOgsAccount(ogs, "nobody")).toBeNull();
  });

  it("lists the newest finished games not in the library, page by page", async () => {
    const pages: Record<string, { next: string | null; results: unknown[] }> = {
      first: {
        next: "https://online-go.com/api/v1/players/7/games?page=2",
        results: [game(9), game(8, { outcome: "Cancellation" }), game(7, { rengo: true }), game(6)],
      },
      "https://online-go.com/api/v1/players/7/games?page=2": {
        next: "https://online-go.com/api/v1/players/7/games?page=3",
        results: [game(5), game(4), game(3), game(2)],
      },
      "https://online-go.com/api/v1/players/7/games?page=3": { next: null, results: [game(1)] },
    };
    const { ogs, requests } = client((url) => JSON.stringify(pages[url] ?? pages.first));
    const account = { username: "Let it go", id: 7 };
    const games = await newOgsGames(ogs, account, 6, () => false);
    expect(games.map((g) => g.id)).toEqual([9, 6, 5, 4]); // the 6 newest, without the cancelled and the rengo game
    expect(games[0]).toEqual({ id: 9, black: "b9", white: "w9", ended: "2026-03-06T17:49:51Z" });
    expect(requests[0].url).toBe(
      "https://online-go.com/api/v1/players/7/games?ordering=-ended&ended__isnull=false&page_size=6",
    );
    expect(requests).toHaveLength(2);

    // a page of games all known ends the list
    requests.length = 0;
    expect((await newOgsGames(ogs, account, 100, (id) => id <= 5)).map((g) => g.id)).toEqual([9, 6]);
    expect(requests).toHaveLength(2);
    requests.length = 0;
    expect((await newOgsGames(ogs, account, 100, () => false)).map((g) => g.id)).toEqual([9, 6, 5, 4, 3, 2, 1]);
    expect(requests).toHaveLength(3);
  });

  it("follows the pages of OGS only", async () => {
    const { ogs, requests } = client(() =>
      JSON.stringify({ next: "https://example.com/api/v1/players/7/games?page=2", results: [game(2), game(1)] }),
    );
    expect(await newOgsGames(ogs, { username: "a", id: 7 }, 10, () => false)).toHaveLength(2);
    expect(requests).toHaveLength(1);
  });
});
