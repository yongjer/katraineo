// Contributing to KataGo's distributed training: what KataGo's contribute command prints, the games built from it and
// shown one at a time, and the app around it (src/state/contribute.ts) with a fake contribute process.
import { afterEach, describe, expect, it, vi } from "vitest";
import { ContributeGames, GIVE_UP_MS, parseContributeLine, SHOW_RESULT_MS } from "../src/core/contribute";
import type { GameNode } from "../src/core/gameNode";
import type { ContributeHandlers, ContributeLaunch } from "../src/state/platform";

const RULES = { ko: "POSITIONAL", scoring: "AREA", tax: "NONE", suicide: true, hasButton: false, komi: 7 };

/** The line KataGo prints before it plays `move` in game `gameId`, after `moves`. */
function moveLine(gameId: string, moves: string[], move: string, extra: Record<string, unknown> = {}): string {
  const color = (i: number) => (i % 2 ? "W" : "B");
  return JSON.stringify({
    gameId,
    move: [color(moves.length), move],
    blackPlayer: "kata1-b28c512nbt-s1",
    whitePlayer: "kata1-b28c512nbt-s2",
    rules: RULES,
    boardXSize: 19,
    boardYSize: 19,
    moves: moves.map((m, i) => [color(i), m]),
    initialStones: [],
    initialPlayer: "B",
    initialTurnNumber: 0,
    turnNumber: moves.length,
    rootInfo: { visits: 100 + moves.length, winrate: 0.5, scoreLead: 0.5 - moves.length },
    moveInfos: [{ move, order: 0, visits: 90, winrate: 0.5, scoreLead: 0.5, pv: [move] }],
    ...extra,
  });
}

describe("KataGo's contribute output", () => {
  it("has the moves, the finished games, errors and the rest of the log", () => {
    const move = parseContributeLine(moveLine("1A2B", ["Q16"], "D4"));
    expect(move.kind === "move" && [move.data.gameId, move.data.move]).toEqual(["1A2B", ["W", "D4"]]);

    expect(
      parseContributeLine(
        "2026-11-30 17:55:49+0800: Finished game 12 (training), uploaded sgf C:\\Users\\Ann B\\kc\\kata1\\sgfs\\kata1-b28\\1A2B.sgf and training data C:\\x.npz (240 rows)",
      ),
    ).toEqual({
      kind: "finished",
      gameId: "1A2B",
      sgf: "C:\\Users\\Ann B\\kc\\kata1\\sgfs\\kata1-b28\\1A2B.sgf",
      uploaded: true,
    });
    expect(
      parseContributeLine("2026-11-30 17:55:49+0800: Finished game 3 (rating), uploaded sgf /kc/sgfs/r/FF.sgf"),
    ).toEqual({
      kind: "finished",
      gameId: "FF",
      sgf: "/kc/sgfs/r/FF.sgf",
      uploaded: true,
    });
    expect(
      parseContributeLine(
        "Finished game 4 (training), skipping uploading sgf /kc/sgfs/n/EE.sgf since it's an empty game",
      ),
    ).toMatchObject({ kind: "finished", gameId: "EE", uploaded: false });

    expect(parseContributeLine("Uncaught exception: Server returned error 401: invalid username or password")).toEqual({
      kind: "error",
      message: "Server returned error 401: invalid username or password",
    });
    expect(parseContributeLine("2026-11-30 17:55:49+0800: Found active training run: kata1")).toEqual({
      kind: "log",
      message: "Found active training run: kata1",
    });
    expect(parseContributeLine("{not json")).toEqual({ kind: "log", message: "{not json" });
  });
});

/** A stand-in for a Game: the position on screen. */
class Shown {
  currentNode: GameNode;
  constructor(public root: GameNode) {
    this.currentNode = root;
  }
  setCurrentNode(node: GameNode) {
    this.currentNode = node;
  }
}

const play = (games: ContributeGames<Shown>, id: string, moves: string[], now: number) => {
  for (let i = 0; i < moves.length; i++) {
    const parsed = parseContributeLine(moveLine(id, moves.slice(0, i), moves[i]));
    if (parsed.kind === "move") games.addMove(parsed.data, now);
  }
};

describe("the games KataGo plays", () => {
  it("have its board, rules, players and stones, each move, and the analysis of each position", () => {
    const games = new ContributeGames((root) => new Shown(root), 4);
    const line = parseContributeLine(
      moveLine("H1", [], "E5", {
        boardXSize: 9,
        boardYSize: 13,
        initialStones: [
          ["B", "C3"],
          ["W", "G7"],
          ["B", "D4"],
        ],
        initialPlayer: "W",
        move: ["W", "E5"],
      }),
    );
    if (line.kind !== "move") throw new Error("not a move");
    const entry = games.addMove(line.data, 1000);
    const root = entry.game.root;
    expect(root.getProperty("SZ")).toBe("9:13");
    expect(root.komi).toBe(7);
    expect(JSON.parse(root.getProperty("RU")!)).toEqual(RULES);
    expect([root.getProperty("PB"), root.getProperty("PW")]).toEqual(["kata1-b28c512nbt-s1", "kata1-b28c512nbt-s2"]);
    expect(root.getListProperty("AB")).toEqual(["ck", "dj"]);
    expect(root.getListProperty("AW")).toEqual(["gg"]);
    expect(root.getProperty("PL")).toBe("W");
    // the analysis is of the position before the move, which is played too
    expect(root.rootVisits).toBe(100);
    expect(entry.line.map((n) => n.move?.gtp() ?? null)).toEqual([null, "E5"]);

    play(games, "G2", ["Q16", "D4", "Q4"], 2000);
    const g2 = games.games.get("G2")!;
    expect(g2.line.map((n) => n.move?.gtp() ?? null)).toEqual([null, "Q16", "D4", "Q4"]);
    expect(g2.line.slice(0, 3).map((n) => n.rootVisits)).toEqual([100, 101, 102]);
    expect(g2.line[3].analysisExists).toBe(false);
    // from the scores of the positions before and after: Black's lead goes down a point at each move
    expect([g2.line[1].pointsLost, g2.line[2].pointsLost]).toEqual([1, -1]);
    expect([games.moves, games.visits, games.startedAt]).toEqual([4, 403, 1000]);
  });

  it("are shown one at a time, a move every few seconds, the one with the most moves left first", () => {
    const games = new ContributeGames((root) => new Shown(root), 2);
    play(games, "A", ["Q16", "D4"], 0);
    play(games, "B", ["Q16", "D4", "Q4", "D16"], 0);
    expect(games.advance(0, 2)).toBe(true);
    expect(games.showing).toBe("B");
    const b = games.shownGame!;
    expect(b.game.currentNode).toBe(b.line[0]);
    expect(games.advance(1999, 2)).toBe(false);
    expect(games.advance(2000, 2)).toBe(true);
    expect(b.game.currentNode.move?.gtp()).toBe("Q16");
    expect(games.waiting).toBe(1);
    for (let t = 4000; t <= 8000; t += 2000) games.advance(t, 2);
    expect(b.shown).toBe(4); // all its moves
    // nothing more to show: it waits for the next move, and gives up on a game that seems stuck
    expect(games.advance(GIVE_UP_MS - 1, 2)).toBe(false); // its last move came at 0
    expect(games.advance(GIVE_UP_MS + 1, 2)).toBe(true);
    expect(games.showing).toBe("A");
    expect(b.watched).toBe(true);

    // a game that ends with two passes: its result stays on screen for a while
    play(games, "A", ["Q16", "D4", "pass", "pass"], GIVE_UP_MS);
    const a = games.shownGame!;
    for (let t = 1; t <= 4; t++) games.advance(GIVE_UP_MS + 1 + 2000 * t, 2);
    expect(a.game.currentNode.isPass && a.game.currentNode.parent?.isPass).toBe(true);
    const end = GIVE_UP_MS + 1 + 8000;
    expect(games.advance(end + SHOW_RESULT_MS - 1, 2)).toBe(false);
    games.finish("A", true);
    expect(games.advance(end + SHOW_RESULT_MS, 2)).toBe(false); // nothing else to show
    expect(games.showing).toBe(null);
    expect([games.uploaded, games.watched, [...games.games.keys()]]).toEqual([1, 1, ["B"]]);
  });

  it("move on at once when many games wait, and forget finished ones never shown", () => {
    const games = new ContributeGames((root) => new Shown(root), 1);
    for (const id of ["A", "B", "C"]) play(games, id, ["Q16", "D4"], 0);
    games.advance(0, 10);
    expect(games.advance(1, 10)).toBe(true); // more than twice as many games as KataGo plays at once
    games.finish("B", true);
    games.finish("C", false);
    play(games, "D", ["Q16"], 1);
    expect([...games.games.keys()]).toEqual(["A", "C", "D"]);
    expect(games.uploaded).toBe(1);
  });

  it("keep their speed when KataGo says games are finished after they were shown", () => {
    const games = new ContributeGames((root) => new Shown(root), 1);
    let now = 0;
    for (const id of ["A", "B", "C", "D"]) {
      play(games, id, ["pass", "pass"], now);
      while (!games.games.get(id)!.watched) games.advance((now += 1000), 1);
    }
    expect(games.games.size).toBe(3); // the first one was forgotten
    play(games, "E", ["Q16", "D4"], now);
    games.advance((now += 1000), 10);
    expect(games.showing).toBe("E");
    expect(games.advance((now += 5000), 10)).toBe(false); // the games already shown do not count
    for (const id of ["A", "B", "C", "D"]) games.finish(id, true);
    expect([...games.games.keys()]).toEqual(["E"]);
    expect(games.uploaded).toBe(4);
  });
});

// ---------------------------------------------------------------- the app, with a fake contribute process
const fake = vi.hoisted(() => ({
  launches: [] as ContributeLaunch[],
  handlers: null as ContributeHandlers | null,
  sent: [] as string[],
  stops: 0,
  keychain: {} as Record<string, string>,
  failStart: null as string | null,
  /** KataGo prints this and exits before its start is reported */
  exitAtOnce: null as string | null,
  engineStarts: 0,
  engineStops: 0,
  files: {} as Record<string, string>,
  saved: [] as { path: string | null; contents: string }[],
  warnings: [] as string[],
}));

vi.mock("../src/state/platform", () => ({
  platform: {
    isDesktop: true,
    loadConfig: async () => null,
    saveConfig: async () => {},
    appVersion: async () => "2.0.0",
    checkForUpdate: async () => null,
    makeTransport: () => ({
      setHandlers() {},
      async start() {
        fake.engineStarts++;
      },
      async send() {},
      async stop() {
        fake.engineStops++;
      },
    }),
    transportKind: () => "fake",
    takePendingOpenFile: async () => null,
    setWindowTitle: async () => {},
    showWarning: async (message: string) => void fake.warnings.push(message),
    readGameFile: async (path: string) => {
      if (!(path in fake.files)) throw new Error(`no such file: ${path}`);
      return { contents: fake.files[path], name: path.split("/").pop()!, path };
    },
    saveTextFile: async (contents: string, _name: string, path: string | null) => {
      fake.saved.push({ path, contents });
      return path;
    },
    contribute: {
      async start(launch: ContributeLaunch, handlers: ContributeHandlers) {
        if (fake.failStart) throw new Error(fake.failStart);
        fake.launches.push(launch);
        fake.handlers = handlers;
        if (fake.exitAtOnce) {
          handlers.onStderr(fake.exitAtOnce);
          handlers.onExit(1);
        }
        return ["/bin/katago", "contribute", "-config", "/data/katago-contribute/contribute-1.cfg"];
      },
      async send(command: string) {
        fake.sent.push(command);
      },
      async stop() {
        fake.stops++;
      },
      async passwordSaved(username: string) {
        return username in fake.keychain;
      },
      async savePassword(username: string, password: string) {
        fake.keychain[username] = password;
      },
      async forgetPassword(username: string) {
        delete fake.keychain[username];
      },
    },
  },
}));

async function boot() {
  Object.assign(fake, {
    launches: [],
    handlers: null,
    sent: [],
    stops: 0,
    keychain: {},
    failStart: null,
    exitAtOnce: null,
    engineStarts: 0,
    engineStops: 0,
    files: {},
    saved: [],
    warnings: [],
  });
  vi.resetModules();
  const store = await import("../src/state/store");
  await store.init();
  store.updateConfig((c) => {
    c.contribute.username = "ann";
    c.contribute.maxgames = 2;
  });
  const state = () => store.useStore.getState();
  return { store, state };
}

/** Let the promises settle. */
const settle = () => vi.advanceTimersByTimeAsync(0);

describe("contributing", () => {
  afterEach(() => vi.useRealTimers());

  it("stops the analysis engine, shows KataGo's games in a tab of their own, saves them, and stops", async () => {
    const { store, state } = await boot();
    store.updateConfig((c) => Object.assign(c.contribute, { savesgf: true, savepath: "/games/training/" }));
    vi.useFakeTimers({ now: 0 });
    const startsBefore = fake.engineStarts;
    expect(await store.startContributing("hunter2", true)).toBe(true);
    expect(fake.keychain).toEqual({ ann: "hunter2" });
    expect(fake.launches).toEqual([
      { katago: "", username: "ann", password: "hunter2", maxGames: 2, ownership: false },
    ]);
    expect(fake.engineStops).toBe(1);
    expect(state().contribute?.phase).toBe("starting");
    // the engine waits meanwhile
    await store.restartEngine();
    expect(fake.engineStarts).toBe(startsBefore);
    expect(state().status?.message).toBe("The analysis engine starts again when contributing stops.");

    const katago = fake.handlers!;
    katago.onStdout("2026-11-30 17:55:49+0800: Found active training run: kata1");
    await vi.advanceTimersByTimeAsync(200);
    expect(state().contribute?.message).toBe("Found active training run: kata1");
    expect(state().tabs).toHaveLength(1);

    const moves = ["Q16", "D4", "Q4", "D16"];
    for (let i = 0; i < moves.length; i++) katago.onStdout(moveLine("AB12", moves.slice(0, i), moves[i]));
    katago.onStdout(moveLine("CD34", [], "R16"));
    await vi.advanceTimersByTimeAsync(200);
    const tabs = state().tabs;
    expect(tabs).toHaveLength(2);
    expect(state().activeTab).toBe(tabs[1].id);
    expect(store.tabTitle(state().game!)).toBe("Training game AB12");
    expect(state().config.ui.players.B.type).toBe("player:human"); // nobody plays here
    expect(state().contribute).toMatchObject({ phase: "running", tabId: tabs[1].id, waiting: 1 });
    expect(state().contribute?.shown).toEqual({ id: "AB12", move: 0, result: null });

    store.updateConfig((c) => void (c.contribute.movespeed = 1));
    await vi.advanceTimersByTimeAsync(1000);
    expect(state().game!.currentNode.move?.gtp()).toBe("Q16");
    expect(state().contribute?.uploaded).toBe(0);
    expect(state().contribute?.movesPerMinute).toBeGreaterThan(0);

    // KataGo finished the game: its result, and the game saved as SGF
    fake.files["/kc/kata1/sgfs/net/AB12.sgf"] = "(;GM[1]FF[4]SZ[19]RE[W+R];B[pd])";
    katago.onStdout(
      "2026-11-30 18:01:02+0800: Finished game 1 (training), uploaded sgf /kc/kata1/sgfs/net/AB12.sgf and training data /kc/x.npz (12 rows)",
    );
    await settle();
    expect(fake.saved.map((s) => s.path)).toEqual(["/games/training/AB12.sgf"]);
    expect(fake.saved[0].contents).toContain("RE[W+R]");
    expect(fake.saved[0].contents).toMatch(/;B\[pd\].*;W\[dp\].*;B\[pp\].*;W\[dd\]/s);
    expect(state().contribute?.uploaded).toBe(1);
    await vi.advanceTimersByTimeAsync(3000);
    expect(state().contribute?.shown).toEqual({ id: "AB12", move: 4, result: "W+R" });

    // then the next game, in the same tab
    await vi.advanceTimersByTimeAsync(5000);
    expect(state().tabs).toHaveLength(2);
    expect(store.tabTitle(state().game!)).toBe("Training game CD34");

    await store.togglePause();
    expect(state().contribute?.phase).toBe("paused");
    await store.togglePause();
    expect(fake.sent).toEqual(["pause", "resume"]);

    await store.stopContributing();
    expect([fake.stops, state().contribute?.phase]).toEqual([1, "stopping"]);
    katago.onExit(0);
    await settle();
    expect(state().contribute).toBeNull();
    expect(fake.engineStarts).toBe(startsBefore + 1);
    expect(state().status?.message).toBe("Stopped contributing. Games uploaded: 1.");
    // the last game stays, as a game of its own
    expect(store.tabTitle(state().game!)).toBe("Training game CD34");
    await vi.advanceTimersByTimeAsync(5000);
    expect(state().tabs).toHaveLength(2);
  });

  it("uses the keychain's password, and says why the server stopped it", async () => {
    const { store, state } = await boot();
    vi.useFakeTimers({ now: 0 });
    fake.keychain.ann = "saved";
    expect(await store.passwordSaved("ann")).toBe(true);
    expect(await store.startContributing(null, true)).toBe(true);
    expect(fake.launches[0].password).toBeNull();
    fake.handlers!.onStderr("Uncaught exception: Server returned error 401: invalid username or password");
    fake.handlers!.onExit(1);
    await settle();
    const message = "Contributing stopped: Server returned error 401: invalid username or password";
    expect(state().status?.message).toBe(message);
    expect(fake.warnings).toEqual([message]);

    await store.forgetPassword("ann");
    expect(fake.keychain).toEqual({});
  });

  it("says why it could not start, and starts the engine again", async () => {
    const { store, state } = await boot();
    const startsBefore = fake.engineStarts;
    fake.failStart = "KataGo executable not found at /nowhere/katago";
    expect(await store.startContributing("pw", false)).toBe(false);
    expect(fake.keychain).toEqual({}); // not remembered
    expect(state().contribute).toBeNull();
    expect(fake.engineStarts).toBe(startsBefore + 1);
    expect(state().status?.message).toBe(
      "Contributing could not start: KataGo executable not found at /nowhere/katago",
    );

    store.updateConfig((c) => void (c.contribute.username = " "));
    expect(await store.startContributing("pw", false)).toBe(false);
    expect(state().status?.message).toBe("Enter your katagotraining.org username.");
  });

  it("has not started when KataGo exits at once", async () => {
    const { store, state } = await boot();
    vi.useFakeTimers({ now: 0 });
    const startsBefore = fake.engineStarts;
    fake.exitAtOnce = "Uncaught exception: Could not parse the config";
    expect(await store.startContributing("pw", false)).toBe(false);
    expect(state().contribute).toBeNull();
    expect(state().status?.message).toBe("Contributing stopped: Could not parse the config");
    expect(fake.engineStarts).toBe(startsBefore + 1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("leaves the tab closed once the user closes it, until they want to watch again", async () => {
    const { store, state } = await boot();
    vi.useFakeTimers({ now: 0 });
    await store.startContributing("pw", false);
    const katago = fake.handlers!;
    katago.onStdout(moveLine("A1", [], "Q16"));
    katago.onStdout(moveLine("B2", [], "Q16"));
    await vi.advanceTimersByTimeAsync(200);
    const tabId = state().contribute!.tabId!;
    store.requestCloseTab(tabId);
    expect(state().tabs.map((t) => t.id)).not.toContain(tabId);
    katago.onStdout(moveLine("A1", ["Q16"], "D4"));
    await vi.advanceTimersByTimeAsync(20_000);
    expect(state().tabs).toHaveLength(1);

    store.watchGames();
    expect(state().tabs).toHaveLength(2);
    expect(store.tabTitle(state().game!)).toMatch(/^Training game /);
    const watching = state().contribute!.tabId;
    expect(watching).toBe(state().activeTab);

    // a game the user changes is theirs: the games go on without it
    store.playAt([0, 0]);
    expect(state().dirty).toBe(true);
    const theirs = state().game;
    katago.onStdout(moveLine("B2", ["Q16"], "D4"));
    await vi.advanceTimersByTimeAsync(GIVE_UP_MS + 10_000);
    expect(state().game).toBe(theirs);
    expect(state().contribute!.tabId).toBeNull();

    await store.finishContributing();
    expect(fake.sent).toEqual(["quit"]);
    fake.handlers!.onExit(0);
    await settle();
    expect(state().status?.message).toBe("Stopped contributing. Games uploaded: 0.");
  });
});
