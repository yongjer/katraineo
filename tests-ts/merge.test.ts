// Merging another record of a game into the game on screen (src/core/merge.ts).
import { describe, expect, it } from "vitest";
import { mergeGame, MergeError } from "../src/core/merge";
import { parseSgf, writeSgf } from "../src/core/sgf";

const lines = (sgf: string) => {
  const root = parseSgf(sgf);
  const out: string[] = [];
  const walk = (node: typeof root, path: string[]) => {
    const here = node.move ? [...path, `${node.move.player} ${node.move.gtp()}`] : path;
    if (!node.children.length) out.push(here.join(" "));
    for (const c of node.children) walk(c, here);
  };
  walk(root, []);
  return out;
};

describe("merging a record into a game", () => {
  it("follows the moves already there and adds the others as branches, with their comments and markup", () => {
    const root = parseSgf("(;GM[1]SZ[9];B[ee];W[cc];B[gg])");
    const other = parseSgf(
      "(;GM[1]SZ[9]C[teacher's review];B[ee];W[cc]C[too slow]TR[dd];B[gc](;W[gg]C[here])(;W[dc]))",
    );
    const { added, notes } = mergeGame(root, other);
    expect(added.map((n) => `${n.move!.player} ${n.move!.gtp()}`)).toEqual(["B G7", "W G3", "W D7"]);
    expect(notes).toBe(2); // the root's and W C7's
    const merged = writeSgf(root);
    expect(lines(merged)).toEqual(["B E5 W C7 B G3", "B E5 W C7 B G7 W G3", "B E5 W C7 B G7 W D7"]);
    const c7 = root.children[0].children[0];
    expect(c7.note).toBe("too slow");
    expect(c7.getProperty("TR")).toBeUndefined(); // the markup of a position already there stays as it was
    expect(root.note).toBe("teacher's review");
    expect(added[1].note).toBe("here");
    expect(added[1].depth).toBe(4);
    expect(added[1].root).toBe(root);
  });

  it("adds a comment under the existing one, unless it says the same", () => {
    const root = parseSgf("(;SZ[9];B[ee]C[good shape])");
    expect(mergeGame(root, parseSgf("(;SZ[9];B[ee]C[good shape])")).notes).toBe(0);
    expect(mergeGame(root, parseSgf("(;SZ[9];B[ee]C[but slow])")).notes).toBe(1);
    expect(root.children[0].note).toBe("good shape\n\nbut slow");
  });

  it("adds nothing when the other record is part of this one", () => {
    const root = parseSgf("(;SZ[9];B[ee];W[cc];B[gg])");
    expect(mergeGame(root, parseSgf("(;SZ[9];B[ee];W[cc])"))).toEqual({ added: [], notes: 0 });
  });

  it("keeps the analysis saved in the other record, to be loaded instead of analyzed again", () => {
    const root = parseSgf("(;SZ[9];B[ee])");
    const { added } = mergeGame(root, parseSgf("(;SZ[9];B[cc]KT[abc][def][ghi])"));
    expect(added[0].analysisFromSgf).toEqual(["abc", "def", "ghi"]);
  });

  it("matches setup stones and passes however they are written", () => {
    const root = parseSgf("(;SZ[9]HA[2]AB[cc][gg];W[ee];B[])");
    const { added } = mergeGame(root, parseSgf("(;SZ[9]HA[2]AB[gg][cc];W[ee];B[tt];W[cg])"));
    expect(added.map((n) => n.move!.gtp())).toEqual(["C3"]);
  });

  it("refuses a record on another board size, or from another position, and changes nothing", () => {
    const root = parseSgf("(;SZ[9];B[ee])");
    expect(() => mergeGame(root, parseSgf("(;SZ[13];B[ee];W[cc])"))).toThrow(MergeError);
    expect(() => mergeGame(root, parseSgf("(;SZ[9]AB[cc];W[ee])"))).toThrow(
      expect.objectContaining({ reason: "setup" }),
    );
    expect(writeSgf(root)).toBe(writeSgf(parseSgf("(;SZ[9];B[ee])")));
  });
});

describe("Merge a Game into This One", () => {
  it("merges the file picked into the game on screen, marks it unsaved and says what it added", async () => {
    const { vi } = await import("vitest");
    const { platform } = await import("../src/state/platform");
    const { Game } = await import("../src/core/game");
    const { host } = await import("./helpers");
    const { get, set } = await import("../src/state/appState");
    const { mergeGameFile } = await import("../src/state/store");
    const game = new Game(host, null, { moveTree: parseSgf("(;SZ[9];B[ee];W[cc])") });
    set({ game, dirty: false });
    const open = vi
      .spyOn(platform, "openGameFile")
      .mockResolvedValueOnce({
        name: "review.sgf",
        path: null,
        contents: "(;SZ[9];B[ee](;W[gg])(;W[cc];B[gc]C[nice]))",
      })
      .mockResolvedValueOnce({ name: "13x13.sgf", path: null, contents: "(;SZ[13];B[ee])" });
    await mergeGameFile();
    expect(lines(writeSgf(game.root))).toEqual(["B E5 W C7 B G7", "B E5 W G3"]);
    expect(get().dirty).toBe(true);
    expect(get().status?.message).toMatch(/review\.sgf.*2.*0/);

    await mergeGameFile();
    expect(get().status).toMatchObject({ level: "error" });
    expect(lines(writeSgf(game.root))).toEqual(["B E5 W C7 B G7", "B E5 W G3"]);
    open.mockRestore();
  });
});
