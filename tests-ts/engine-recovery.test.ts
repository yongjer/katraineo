// When KataGo stops: what most likely went wrong, the help for it, and the engine recovery dialog that says so.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { EngineTransport } from "../src/core/engine";
import {
  anotherBuildMayHelp,
  classifyEngineProblem,
  engineHelpUrl,
  operatingSystem,
  type EngineFailure,
} from "../src/state/engineRecovery";

type Handlers = Parameters<EngineTransport["setHandlers"]>[0];

const failure = (f: Partial<EngineFailure>): EngineFailure => ({
  error: "",
  exitCode: null,
  remote: false,
  remoteUrl: "",
  lines: [],
  ...f,
});

describe("what went wrong with KataGo", () => {
  const problem = (f: Partial<EngineFailure>, remoteOnly = false) => classifyEngineProblem(failure(f), remoteOnly);

  it("tells a KataGo server that went away from one there is not", () => {
    expect(problem({ remote: true, remoteUrl: "ws://192.168.1.20:8766/?token=a" })).toBe("remote");
    expect(problem({ remote: true, remoteUrl: " " })).toBe("no-server");
    // a browser or a phone set to run KataGo itself
    expect(problem({ error: "Starting KataGo failed: In a browser, Katraineo needs a KataGo server" }, true)).toBe(
      "no-server",
    );
  });

  it("finds a missing program or file", () => {
    expect(problem({ error: "Starting KataGo failed: KataGo executable not found at /opt/katago" })).toBe("not-found");
    expect(problem({ error: "Starting KataGo failed: No such file or directory (os error 2) (command: kata)" })).toBe(
      "not-found",
    );
    expect(problem({ error: "Starting KataGo failed: The system cannot find the file specified. (os error 2)" })).toBe(
      "not-found",
    );
    expect(problem({ error: "Starting KataGo failed: KataGo model not found at /m.bin.gz" })).toBe("missing-file");
    expect(problem({ error: "Starting KataGo failed: KataGo config not found at /a.cfg" })).toBe("missing-file");
  });

  it("finds a missing library, by what the loader printed or by the exit status", () => {
    const lib = "katago: error while loading shared libraries: libzip.so.5: cannot open shared object file";
    expect(problem({ error: "Engine died unexpectedly (status 127)", exitCode: 127 })).toBe("library");
    expect(problem({ error: "Engine died unexpectedly", exitCode: -1073741515 })).toBe("library"); // a missing DLL
    expect(problem({ error: "Engine died unexpectedly", exitCode: 3221225781 })).toBe("library");
    expect(problem({ error: "Engine died unexpectedly (status 1)", exitCode: 1, lines: [lib] })).toBe("library");
    expect(
      problem({ error: "Engine died unexpectedly", lines: ["dyld[123]: Library not loaded: libzip.5.dylib"] }),
    ).toBe("library");
  });

  it("finds a graphics card KataGo cannot use, and otherwise says it crashed", () => {
    const lines = ["Found 0 device(s) on platform 0", "Uncaught exception: No OpenCL devices found"];
    expect(problem({ error: "KataGo engine failed: No OpenCL devices found", lines })).toBe("gpu");
    expect(problem({ error: "Engine died unexpectedly (status 1)", exitCode: 1, lines: ["CL_INVALID_VALUE"] })).toBe(
      "gpu",
    );
    for (const line of [
      "terminate called: ROCm backend: no ROCm-capable device is detected",
      "ONNX backend: OpenVINO provider rejected its options",
    ])
      expect(problem({ error: "Engine died unexpectedly (status 1)", exitCode: 1, lines: [line] })).toBe("gpu");
    expect(problem({ error: "Engine died unexpectedly (status 134)", exitCode: 134, lines: ["Aborted"] })).toBe(
      "crashed",
    );
  });

  it("tells what Docker says from what KataGo says in its container", () => {
    for (const line of [
      'docker: Error response from daemon: could not select device driver "" with capabilities: [[gpu]]',
      "nvidia-container-cli: initialization error: load library failed: libnvidia-ml.so.1: cannot open shared object file",
      "nvidia-container-cli: requirement error: unsatisfied condition: cuda>=12.8, please update your driver",
    ])
      expect(problem({ error: "Engine died unexpectedly (status 1)", exitCode: 1, lines: [line] })).toBe("docker");
    expect(problem({ error: "Engine died unexpectedly (status 125)", exitCode: 125 })).toBe("docker");
    expect(
      problem({ error: "Starting KataGo failed: Docker does not answer: permission denied while trying to connect" }),
    ).toBe("docker");
    // KataGo's own failures there
    const katago = "/home/me/.local/share/io.github.yongjer.katraineo/katago-cudadocker/katago";
    const lines = [`${katago}: error while loading shared libraries: libcudnn.so.9: cannot open shared object file`];
    expect(problem({ error: "Engine died unexpectedly (status 127)", exitCode: 127, lines })).toBe("library");
    expect(problem({ error: "Engine died unexpectedly (status 1)", exitCode: 1, lines: ["CUDA: out of memory"] })).toBe(
      "gpu",
    );
  });

  it("offers another build of KataGo where it may help", () => {
    for (const p of ["docker", "gpu", "library", "crashed", "not-found"] as const)
      expect([p, anotherBuildMayHelp(p)]).toEqual([p, true]);
    for (const p of ["missing-file", "remote", "no-server"] as const)
      expect([p, anotherBuildMayHelp(p)]).toEqual([p, false]);
  });

  it("links to the part of ENGINE.md about it", () => {
    const win = operatingSystem("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36");
    const mac = operatingSystem("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15");
    const linux = operatingSystem("Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/605.1.15");
    expect([win, mac, linux]).toEqual(["Windows", "Mac", "Linux"]);
    const help = "https://github.com/yongjer/katraineo/blob/main/ENGINE.md";
    expect(engineHelpUrl("library", win)).toBe(`${help}#Windows`);
    expect(engineHelpUrl("not-found", mac)).toBe(`${help}#Mac`);
    expect(engineHelpUrl("gpu", linux)).toBe(`${help}#CPU`);
    expect(engineHelpUrl("remote", linux)).toBe(`${help}#Remote`);
    expect(engineHelpUrl("docker", linux)).toBe(`${help}#Docker`);
    expect(engineHelpUrl("crashed", linux)).toBe(`${help}#General`);
  });
});

const fake = vi.hoisted(() => {
  const t = {
    remoteOnly: false,
    config: null as string | null,
    failStart: null as string | null,
    handlers: null as unknown as Handlers,
    starts: 0,
    setHandlers(h: Handlers) {
      t.handlers = h;
    },
    async start() {
      t.starts++;
      if (t.failStart) throw new Error(t.failStart);
    },
    async send() {},
    async stop() {},
  };
  return t;
});

vi.mock("../src/state/platform", () => ({
  platform: {
    isDesktop: !fake.remoteOnly,
    isMobile: false,
    remoteEngineOnly: () => fake.remoteOnly,
    loadConfig: async () => fake.config,
    saveConfig: async () => {},
    makeTransport: () => fake,
    transportKind: () => "fake",
    appVersion: async () => "0.0.0",
    checkForUpdate: async () => null,
  },
}));

const until = async (cond: () => boolean, ms = 2000) => {
  const start = Date.now();
  while (!cond()) {
    if (Date.now() - start > ms) throw new Error("timed out");
    await new Promise((r) => setTimeout(r, 5));
  }
};

/** A fresh app. */
async function start({ remoteOnly = false, failStart = null as string | null, config = null as object | null } = {}) {
  Object.assign(fake, { remoteOnly, failStart, config: config && JSON.stringify(config), starts: 0 });
  const store = await import("../src/state/store");
  await store.init();
  return store;
}

describe("the engine recovery dialog", () => {
  beforeEach(() => vi.resetModules());

  it("opens when KataGo does not start", async () => {
    const { useStore, getEngine } = await start({ failStart: "KataGo executable not found at /opt/katago" });
    expect(getEngine()!.state).toBe("dead");
    expect(useStore.getState().dialog).toBe("engine");
    // the error says what went wrong, without "Error: "
    expect(useStore.getState().status?.message).toBe(
      "Starting KataGo failed: KataGo executable not found at /opt/katago",
    );
  });

  it("opens when KataGo stops while it runs, unless another dialog is open", async () => {
    const { useStore, getEngine, openDialog } = await start();
    expect(useStore.getState().dialog).toBeNull();
    fake.handlers.onStderr("Started, ready to begin handling requests");
    await until(() => getEngine()!.state === "ready");
    fake.handlers.onExit(127);
    expect(useStore.getState().dialog).toBe("engine");
    expect(getEngine()!.exitCode).toBe(127);

    // started again, then stopped while the settings are open: they stay open
    openDialog("settings");
    fake.failStart = null;
    const { restartEngine } = await import("../src/state/store");
    await restartEngine();
    fake.handlers.onStderr("Started, ready to begin handling requests");
    await until(() => getEngine()!.state === "ready");
    fake.handlers.onExit(1);
    expect(getEngine()!.state).toBe("dead");
    expect(useStore.getState().dialog).toBe("settings");
  });

  it("gives way to the settings on the web version's first start", async () => {
    const { useStore, getEngine } = await start({ remoteOnly: true });
    expect(useStore.getState().config.engine.backend).toBe("remote");
    expect(getEngine()!.state).toBe("dead"); // no server to connect to
    expect(useStore.getState().dialog).toBe("settings");
    expect(fake.starts).toBe(0);
  });

  it("opens in the web version when its KataGo server does not answer", async () => {
    const { useStore } = await start({
      remoteOnly: true,
      failStart: "connection refused",
      config: { engine: { backend: "remote", remote_url: "wss://desktop:8766/?token=a" } },
    });
    expect(useStore.getState().dialog).toBe("engine");
    expect(useStore.getState().status?.message).toContain("connection refused");
  });
});
