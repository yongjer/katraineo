// The debug level decides how much of the traffic with KataGo the KataGo log keeps.
import { beforeEach, describe, expect, it } from "vitest";
import { KataGoEngine, type EngineTransport, type LogLevel } from "../src/core/engine";
import { MANUAL_URL, SUPPORT_URL } from "../src/core/links";
import { log, useStore } from "../src/state/appState";

const setLevel = (level: number) =>
  useStore.setState((s) => ({ config: { ...s.config, general: { ...s.config.general, debug_level: level } } }));

describe("the debug level", () => {
  beforeEach(() => useStore.setState({ logs: [] }));

  it("keeps the queries from level 1 on, and KataGo's answers from level 2 on", () => {
    const kept = (level: number) => {
      useStore.setState({ logs: [] });
      setLevel(level);
      for (const l of ["error", "stderr", "info", "debug", "trace"] as LogLevel[]) log(`a ${l} line`, l);
      return useStore.getState().logs.map((e) => e.level);
    };
    expect(kept(0)).toEqual(["error", "stderr", "info"]);
    expect(kept(1)).toEqual(["error", "stderr", "info", "debug"]);
    expect(kept(2)).toEqual(["error", "stderr", "info", "debug", "trace"]);
  });

  it("logs each answer of KataGo as a trace line", async () => {
    let handlers: Parameters<EngineTransport["setHandlers"]>[0] | null = null;
    const transport: EngineTransport = {
      setHandlers: (h) => void (handlers = h),
      start: async () => ({ ready: true }),
      send: async () => {},
      stop: async () => {},
    };
    const lines: [string, LogLevel][] = [];
    const engine = new KataGoEngine(transport, { katago: "", model: "", config: "" } as never, (m, l) =>
      lines.push([m, l]),
    );
    await engine.start();
    handlers!.onStdout('{"id":"QUERY:1","isDuringSearch":false,"moveInfos":[]}');
    expect(lines).toContainEqual(['KataGo: {"id":"QUERY:1","isDuringSearch":false,"moveInfos":[]}', "trace"]);
  });
});

describe("the help links", () => {
  it("lead to the README and the issue tracker", () => {
    expect(MANUAL_URL).toBe("https://github.com/yongjer/katraineo#readme");
    expect(SUPPORT_URL).toBe("https://github.com/yongjer/katraineo/issues");
  });
});
