// Turning the board on the screen (src/ui/boardView.ts): where its points are, and that each tab keeps its own turn.
import { describe, expect, it, vi } from "vitest";
import { Move, type Coords } from "../src/core/move";
import type { Rotation } from "../src/state/appState";
import { writeSgf } from "../src/core/sgf";
import { boardView, cellsBetween } from "../src/ui/boardView";

const ROTATIONS: Rotation[] = [0, 1, 2, 3];
const at = (gtp: string) => Move.fromGtp(gtp).coords!;

describe("the board on the screen", () => {
  it("has A1 at the bottom left, and turns clockwise", () => {
    // a board of 9 columns and 13 rows: the corners A1, A13, J13, J1, in the order in which they go round
    const corners = ["A1", "A13", "J13", "J1"].map(at);
    const places = ROTATIONS.map((rotation) => {
      const view = boardView([9, 13], rotation);
      const [right, bottom] = [view.width - 1, view.height - 1];
      const names: Record<string, string> = {
        [`0,${bottom}`]: "bottom left",
        "0,0": "top left",
        [`${right},0`]: "top right",
        [`${right},${bottom}`]: "bottom right",
      };
      return corners.map((c) => names[view.toScreen(c).join()]);
    });
    expect(places).toEqual([
      ["bottom left", "top left", "top right", "bottom right"],
      ["top left", "top right", "bottom right", "bottom left"],
      ["top right", "bottom right", "bottom left", "top left"],
      ["bottom right", "bottom left", "top left", "top right"],
    ]);
    expect(ROTATIONS.map((r) => boardView([9, 13], r)).map((v) => [v.width, v.height])).toEqual([
      [9, 13],
      [13, 9],
      [9, 13],
      [13, 9],
    ]);
  });

  it("has every point in a cell of its own, which leads back to the point", () => {
    for (const rotation of ROTATIONS) {
      const view = boardView([9, 13], rotation);
      const cells = new Set<string>();
      for (let x = 0; x < 9; x++)
        for (let y = 0; y < 13; y++) {
          const cell = view.toScreen([x, y]);
          cells.add(cell.join());
          expect(view.toBoard(cell)).toEqual([x, y]);
        }
      expect(cells.size).toBe(9 * 13);
      const outside: Coords[] = [
        [-1, 0],
        [0, -1],
        [view.width, 0],
        [0, view.height],
      ];
      for (const cell of outside) expect(view.toBoard(cell)).toBeNull();
    }
  });

  it("is labeled with the points' own coordinates", () => {
    for (const rotation of ROTATIONS) {
      const view = boardView([9, 13], rotation);
      for (const gtp of ["A1", "C12", "J7"]) {
        const [column, row] = view.toScreen(at(gtp));
        const labels = [view.columnLabel(column), view.rowLabel(row)];
        expect((rotation % 2 ? labels.reverse() : labels).join("")).toBe(gtp);
      }
    }
  });

  it("keeps a region between the same points", () => {
    expect(cellsBetween(boardView([19, 19], 0), at("B2"), at("D7"))).toEqual({ x: 1, y: 12, w: 3, h: 6 });
    expect(cellsBetween(boardView([19, 19], 1), at("B2"), at("D7"))).toEqual({ x: 1, y: 1, w: 6, h: 3 });
    expect(cellsBetween(boardView([19, 19], 2), at("D2"), at("B7"))).toEqual({ x: 15, y: 1, w: 3, h: 6 });
  });
});

vi.mock("../src/state/platform", () => ({
  platform: {
    loadConfig: async () => null,
    saveConfig: async () => {},
    appVersion: async () => "2.5.0",
    checkForUpdate: async () => null,
    makeTransport: () => ({ setHandlers() {}, async start() {}, async send() {}, async stop() {} }),
    transportKind: () => "fake",
    takePendingOpenFile: async () => null,
    setWindowTitle: async () => {},
  },
}));

describe("turning the board", () => {
  it("turns the view of this tab only, and not the game", async () => {
    const store = await import("../src/state/store");
    await store.init();
    const state = () => store.useStore.getState();
    store.playAt([3, 3]);
    const sgf = writeSgf(state().game!.root);
    const first = state().activeTab;
    const dirty = state().dirty;
    store.rotateBoard();
    expect([state().rotation, writeSgf(state().game!.root), state().dirty]).toEqual([1, sgf, dirty]);

    // a new game starts unrotated, and each tab keeps its own
    store.newTab();
    expect(state().rotation).toBe(0);
    for (let i = 0; i < 3; i++) store.rotateBoard();
    const second = state().activeTab;
    store.switchTab(first);
    expect(state().rotation).toBe(1);
    store.switchTab(second);
    expect(state().rotation).toBe(3);
    store.rotateBoard();
    expect(state().rotation).toBe(0);
  });
});
