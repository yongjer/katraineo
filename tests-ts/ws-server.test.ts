import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Socket } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  acceptKey,
  encodeFrame,
  engineCommand,
  FrameReader,
  ProtocolError,
  startServer,
} from "../scripts/katago-ws-server.mjs";

/** A KataGo that answers each query at once (or never, when it says hold), and writes down what it terminates. */
const FAKE_KATAGO = `
const { appendFileSync } = require("node:fs");
const log = process.argv[2];
require("node:readline").createInterface({ input: process.stdin }).on("line", (line) => {
  const q = JSON.parse(line);
  if (q.action === "terminate") {
    appendFileSync(log, q.terminateId + "\\n");
    console.log(JSON.stringify({ id: q.id, action: "terminate", terminateId: q.terminateId }));
  } else if (!q.hold) {
    console.log(JSON.stringify({ id: q.id, isDuringSearch: false, turnNumber: 0, moveInfos: [], rootInfo: { visits: q.maxVisits } }));
  }
});
`;

/** A masked frame, as a client sends it. */
function clientFrame(opcode: number, payload: Buffer, fin = true) {
  const mask = Buffer.from([1, 2, 3, 4]);
  const masked = Buffer.from(payload.map((b, i) => b ^ mask[i & 3]));
  const length =
    payload.length < 126 ? [payload.length | 0x80] : [126 | 0x80, payload.length >> 8, payload.length & 255];
  return Buffer.concat([Buffer.from([(fin ? 0x80 : 0) | opcode, ...length]), mask, masked]);
}

describe("WebSocket frames", () => {
  it("answers the handshake as RFC 6455 says", () => {
    expect(acceptKey("dGhlIHNhbXBsZSBub25jZQ==")).toBe("s3pPLMBiTxaQ9kYGzzhZRbK+xOo=");
  });

  it("reads masked messages, whole or in fragments, and across reads", () => {
    const reader = new FrameReader();
    const whole = clientFrame(1, Buffer.from("hello"));
    expect(reader.push(whole.subarray(0, 3))).toEqual([]);
    expect(reader.push(whole.subarray(3))).toEqual([{ opcode: 1, data: Buffer.from("hello") }]);
    const long = Buffer.alloc(300, "x");
    const parts = Buffer.concat([
      clientFrame(1, Buffer.from("ab"), false),
      clientFrame(9, Buffer.from("ping")), // a control frame may come between the fragments
      clientFrame(0, long),
    ]);
    const read = reader.push(parts);
    expect(read.map((m) => [m.opcode, m.data.length])).toEqual([
      [9, 4],
      [1, 302],
    ]);
  });

  it("refuses unmasked frames and messages too big", () => {
    expect(() => new FrameReader().push(encodeFrame(1, Buffer.from("x")))).toThrow(ProtocolError);
    const big = new FrameReader(10);
    expect(() => big.push(clientFrame(1, Buffer.alloc(11)))).toThrow("too big");
  });

  it("writes frames of any length", () => {
    expect([...encodeFrame(1, Buffer.from("ab"))]).toEqual([0x81, 2, 97, 98]);
    expect(encodeFrame(1, Buffer.alloc(300)).subarray(0, 4)).toEqual(Buffer.from([0x81, 126, 1, 44]));
    expect(encodeFrame(2, Buffer.alloc(70_000)).subarray(0, 2)).toEqual(Buffer.from([0x82, 127]));
  });
});

describe("the KataGo WebSocket server", () => {
  let dir: string;
  let terminated: string;
  let server: Awaited<ReturnType<typeof startServer>>;
  const logged: string[] = [];

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), "katraineo-ws-"));
    writeFileSync(join(dir, "katago.cjs"), FAKE_KATAGO);
    terminated = join(dir, "terminated.txt");
    writeFileSync(terminated, "");
    mkdirSync(join(dir, "web", "assets"), { recursive: true });
    writeFileSync(join(dir, "web", "index.html"), "<title>Katraineo</title>");
    writeFileSync(join(dir, "web", "assets", "app-1234.js"), "export {}");
    writeFileSync(join(dir, "secret.txt"), "not served");
    server = await startServer({
      command: { cmd: process.execPath, args: [join(dir, "katago.cjs"), terminated] },
      host: "127.0.0.1",
      port: 0,
      token: "letmein",
      maxClients: 2,
      web: join(dir, "web"),
      pingMs: 100,
      log: (m: string) => logged.push(m),
    });
  });

  afterAll(async () => {
    await server.close();
    rmSync(dir, { recursive: true, force: true });
  });

  const url = (token = "letmein") => `ws://127.0.0.1:${server.port}/?token=${token}`;

  /** A connected client and the messages it got. */
  async function connect() {
    const ws = new WebSocket(url());
    const got: Record<string, unknown>[] = [];
    const waiting: (() => void)[] = [];
    ws.onmessage = (e) => {
      got.push(JSON.parse(String(e.data)));
      waiting.splice(0).forEach((w) => w());
    };
    await new Promise((done, fail) => {
      ws.onopen = done;
      ws.onerror = (e) =>
        fail((e as unknown as { error?: Error }).error?.cause ?? (e as unknown as { error?: Error }).error);
    });
    const next = async (count: number) => {
      while (got.length < count) await new Promise<void>((w) => waiting.push(w));
      return got.slice(0, count);
    };
    return { ws, got, next };
  }

  /** The status a handshake gets (101 when accepted), and its socket. */
  function handshake(path: string, headers: Record<string, string> = {}) {
    return new Promise<{ status: number; socket: Socket | null }>((done) => {
      const req = request({
        host: "127.0.0.1",
        port: server.port,
        path,
        headers: {
          Connection: "Upgrade",
          Upgrade: "websocket",
          "Sec-WebSocket-Version": "13",
          "Sec-WebSocket-Key": "dGhlIHNhbXBsZSBub25jZQ==",
          ...headers,
        },
      });
      req.on("upgrade", (_res, socket) => done({ status: 101, socket }));
      req.on("response", (res) => done({ status: res.statusCode ?? 0, socket: null }));
      req.end();
    });
  }

  const waitFor = async (check: () => boolean) => {
    for (let i = 0; i < 100 && !check(); i++) await new Promise((r) => setTimeout(r, 20));
    return check();
  };
  /** Until the server has seen every client leave. */
  const allGone = () =>
    waitFor(
      () =>
        logged.filter((m) => m.includes(" connected from")).length ===
        logged.filter((m) => m.includes(" disconnected")).length,
    );

  it("refuses a wrong token and the pages of other sites", async () => {
    expect((await handshake("/?token=nope")).status).toBe(401);
    expect((await handshake("/")).status).toBe(401);
    expect((await handshake("/?token=letmein", { Origin: "https://evil.example" })).status).toBe(403);
    const own = await handshake("/?token=letmein", { Origin: `http://127.0.0.1:${server.port}` });
    expect(own.status).toBe(101);
    own.socket!.destroy();
    const pages = await handshake("/?token=letmein", { Origin: "https://yongjer.github.io" });
    expect(pages.status).toBe(101);
    pages.socket!.destroy();
    await allGone();
  });

  it("keeps the answers of each client to itself, whatever ids they use", async () => {
    const a = await connect();
    const b = await connect();
    a.ws.send(JSON.stringify({ id: "QUERY:1", maxVisits: 10 }));
    b.ws.send(
      `${JSON.stringify({ id: "QUERY:1", maxVisits: 20 })}\n${JSON.stringify({ id: "QUERY:2", maxVisits: 30 })}`,
    );
    expect(await a.next(1)).toEqual([expect.objectContaining({ id: "QUERY:1", rootInfo: { visits: 10 } })]);
    const answers = await b.next(2);
    expect(answers.map((m) => [m.id, (m.rootInfo as { visits: number }).visits])).toEqual([
      ["QUERY:1", 20],
      ["QUERY:2", 30],
    ]);
    // a third connection is one too many
    expect((await handshake("/?token=letmein")).status).toBe(503);
    a.ws.send("not json");
    b.ws.send(JSON.stringify({ maxVisits: 1 }));
    expect((await a.next(2))[1]).toEqual({ error: "Could not parse the query as JSON" });
    expect((await b.next(3))[2]).toMatchObject({ field: "id" });
    a.ws.close();
    b.ws.close();
    await allGone();
  });

  it("terminates the queries of a client that leaves, or stops answering pings", async () => {
    const a = await connect();
    a.ws.send(JSON.stringify({ id: "Q", hold: true }));
    a.ws.send(JSON.stringify({ id: "T", action: "terminate", terminateId: "Q" }));
    const [ack] = await a.next(1);
    expect(ack).toEqual({ id: "T", action: "terminate", terminateId: "Q" });
    a.ws.send(JSON.stringify({ id: "held", hold: true }));
    a.ws.send(JSON.stringify({ id: "done", maxVisits: 1 }));
    await a.next(2);
    a.ws.close();
    expect(await waitFor(() => readFileSync(terminated, "utf8").includes(":held\n"))).toBe(true);
    // the query that was answered is not terminated
    expect(readFileSync(terminated, "utf8")).not.toContain(":done\n");

    // a client that does not answer the server's pings (a tablet gone to sleep)
    const asleep = (await handshake("/?token=letmein")).socket!;
    asleep.resume(); // reads the pings, without answering them
    asleep.write(clientFrame(1, Buffer.from(JSON.stringify({ id: "sleepy", hold: true }))));
    expect(await waitFor(() => readFileSync(terminated, "utf8").includes(":sleepy\n"))).toBe(true);
    expect(await waitFor(() => asleep.destroyed)).toBe(true);
    expect(logged).toContainEqual(expect.stringMatching(/stopped answering/));
  });

  it("serves the web version, and nothing outside it", async () => {
    const base = `http://127.0.0.1:${server.port}`;
    const page = await fetch(`${base}/?engine=${url()}`);
    expect(await page.text()).toBe("<title>Katraineo</title>");
    expect(page.headers.get("cache-control")).toBe("no-cache");
    const asset = await fetch(`${base}/assets/app-1234.js`);
    expect(asset.headers.get("content-type")).toContain("text/javascript");
    expect(asset.headers.get("cache-control")).toContain("immutable");
    expect((await fetch(`${base}/missing.js`)).status).toBe(404);
    const status = (path: string) =>
      new Promise<number>((done) =>
        request({ host: "127.0.0.1", port: server.port, path }, (res) => done(res.statusCode ?? 0)).end(),
      );
    expect(await status("/..%2fsecret.txt")).toBe(403);
    expect(await status("/%2e%2e/secret.txt")).toBe(404); // the same as /secret.txt
    expect(await status("/.hidden")).toBe(403);
  });
});

describe("the KataGo the server runs", () => {
  it("is the one of the desktop app's settings, else the one it comes with", () => {
    const home = mkdtempSync(join(tmpdir(), "katraineo-home-"));
    try {
      const env = { XDG_CONFIG_HOME: join(home, "config"), XDG_DATA_HOME: join(home, "data") };
      const bundled = engineCommand({}, { platform: "linux", env, home });
      expect(bundled.args).toEqual([
        "analysis",
        "-model",
        expect.stringMatching(/models[\\/]b10c384h6nbttflrs\.bin\.gz$/),
        "-config",
        expect.stringMatching(/KataGo[\\/]analysis_config\.cfg$/),
        "-override-config",
        `homeDataDir=${join(home, "data", "io.github.yongjer.katraineo")}`,
      ]);

      const configDir = join(home, "config", "io.github.yongjer.katraineo");
      mkdirSync(configDir, { recursive: true });
      const engine = { backend: "local", katago: "/opt/kg/katago", model: "~/m.bin.gz", humanlike_model: "/h.bin.gz" };
      writeFileSync(join(configDir, "config.json"), JSON.stringify({ engine }));
      const desktop = engineCommand({}, { platform: "linux", env, home });
      expect(desktop.cmd).toBe("/opt/kg/katago");
      expect(desktop.args.slice(0, 5)).toEqual([
        "analysis",
        "-model",
        join(home, "m.bin.gz"),
        "-human-model",
        "/h.bin.gz",
      ]);
      expect(desktop.missing).toContain("KataGo (/opt/kg/katago)");
      // the options win; and a remote engine in the settings is no KataGo to run here
      expect(engineCommand({ model: "/x.bin.gz" }, { platform: "linux", env, home }).args[2]).toBe("/x.bin.gz");
      writeFileSync(join(configDir, "config.json"), JSON.stringify({ engine: { ...engine, backend: "remote" } }));
      expect(engineCommand({}, { platform: "linux", env, home }).args).not.toContain("-human-model");
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });
});
