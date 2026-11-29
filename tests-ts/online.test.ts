// Opening games from links (src/core/onlineGames.ts, importUrl and pasteSgf) and the watched folder (src/state/watch.ts).
import { beforeEach, describe, expect, it, vi } from "vitest";
import { gameRecordLink } from "../src/core/onlineGames";

const fetched = vi.hoisted(() => [] as string[]);
const clipboard = vi.hoisted(() => ({ text: "" }));
vi.mock("../src/state/platform", () => ({
  platform: {
    isDesktop: true,
    saveConfig: async () => {},
    clearAutosave: async () => {},
    setWindowTitle: async () => {},
    readClipboard: async () => clipboard.text,
    fetchText: async (url: string) => {
      fetched.push(url);
      if (url.includes("/404/")) throw new Error(`${url} returned 404 Not Found`);
      return "(;GM[1]SZ[9]PB[icus288]PW[IP_Maria];B[ee];W[gg])";
    },
  },
}));

import { foundGameFile } from "../src/state/watch";
import { dismissWatchedFile, importUrl, newGame, pasteSgf, useStore } from "../src/state/store";

describe("links to game records", () => {
  it("download the SGF of an OGS game", () => {
    for (const link of [
      "https://online-go.com/game/50000000",
      "https://online-go.com/game/view/50000000",
      "https://online-go.com/game/50000000/",
      "http://www.online-go.com/game/50000000?move=12#chat",
      "https://beta.online-go.com/game/50000000",
      "https://online-go.com/api/v1/games/50000000/sgf",
    ]) {
      expect(gameRecordLink(link)).toEqual({
        url: "https://online-go.com/api/v1/games/50000000/sgf",
        name: "OGS 50000000",
      });
    }
  });

  it("download the SGF of an OGS review or demo board", () => {
    for (const link of ["https://online-go.com/review/1000000", "https://online-go.com/demo/view/1000000"])
      expect(gameRecordLink(link)?.url).toBe("https://online-go.com/api/v1/reviews/1000000/sgf");
  });

  it("are found within a message", () => {
    expect(gameRecordLink("my game yesterday: https://online-go.com/game/123. what went wrong?")?.url).toBe(
      "https://online-go.com/api/v1/games/123/sgf",
    );
  });

  it("are downloaded as they are when they lead elsewhere", () => {
    expect(gameRecordLink("https://example.com/games/a%20game.sgf")).toEqual({
      url: "https://example.com/games/a%20game.sgf",
      name: "a game.sgf",
    });
    // only at the start of the text, as before
    expect(gameRecordLink("see https://example.com/game.sgf")).toBeNull();
  });

  it("are not looked for in an SGF, or in OGS pages that are no game", () => {
    expect(gameRecordLink("(;GM[1]C[from https://online-go.com/game/1])")).toBeNull();
    expect(gameRecordLink("https://online-go.com/player/123")?.url).toBe("https://online-go.com/player/123");
    expect(gameRecordLink("no link here")).toBeNull();
  });
});

describe("opening a game from a link", () => {
  beforeEach(() => {
    fetched.length = 0;
    newGame();
  });

  it("downloads an OGS game from the clipboard", async () => {
    clipboard.text = "https://online-go.com/game/50000000";
    await pasteSgf();
    expect(fetched).toEqual(["https://online-go.com/api/v1/games/50000000/sgf"]);
    const s = useStore.getState();
    expect(s.game?.root.getProperty("PB")).toBe("icus288");
    expect(s.game?.currentNode.depth).toBe(2);
    expect(s.status?.message).toContain("OGS 50000000");
    // reviewed like a loaded game: no AI plays in it
    expect(s.config.ui.players.W.type).toBe("player:human");
  });

  it("downloads the link typed into the dialog", async () => {
    await importUrl(" https://online-go.com/review/77 ");
    expect(fetched).toEqual(["https://online-go.com/api/v1/reviews/77/sgf"]);
    expect(useStore.getState().game?.root.getProperty("PW")).toBe("IP_Maria");
  });

  it("says what went wrong", async () => {
    await importUrl("https://online-go.com/game/404/");
    expect(useStore.getState().status?.level).toBe("error");
    expect(useStore.getState().status?.message).toContain("404");
    await importUrl("hello");
    expect(useStore.getState().status?.message).toContain("hello");
    expect(fetched).toEqual(["https://online-go.com/api/v1/games/404/sgf"]);
  });
});

describe("the watched folder", () => {
  beforeEach(() => useStore.setState({ watchedFiles: [] }));

  it("offers the newest records first, a few at a time", () => {
    for (let i = 1; i <= 7; i++) foundGameFile(`/fox/${i}.sgf`);
    foundGameFile("/fox/5.sgf"); // changed again
    expect(useStore.getState().watchedFiles).toEqual([
      "/fox/5.sgf",
      "/fox/7.sgf",
      "/fox/6.sgf",
      "/fox/4.sgf",
      "/fox/3.sgf",
    ]);
    dismissWatchedFile("/fox/7.sgf");
    expect(useStore.getState().watchedFiles).toHaveLength(4);
  });

  it("does not offer the game that is open", () => {
    useStore.getState().game!.sgfFilename = "/fox/mine.sgf";
    foundGameFile("/fox/mine.sgf");
    expect(useStore.getState().watchedFiles).toEqual([]);
  });
});
