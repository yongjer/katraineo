#!/usr/bin/env node
// Shares a desktop's KataGo on the local network: serves KataGo's analysis engine over a WebSocket, so that the web
// version of Katraineo on a tablet or phone analyzes with the desktop's KataGo (and its GPU), and serves the web version
// itself, so that the tablet opens both from one address. Needs Node.js 20 or later and nothing else, so that it runs
// from the folder of katraineo-web-<version>.zip as well as from the repository.
//
//   node katago-ws-server.mjs [options]
//
// It prints the address to open on the tablet. Options:
//   --port N               the port (default 8766)
//   --host ADDRESS         the address to listen on (default: every address of this computer)
//   --web DIR              the web version to serve (default: this script's folder when it holds index.html, as in
//                          the zip, else dist-web/ of the repository); --web none serves no web page
//   --katago PATH          KataGo, and its files: by default those set in the desktop app (General & Engine Settings),
//   --model PATH           or else the ones it comes with
//   --human-model PATH
//   --config PATH
//   --token TOKEN          what clients must give as ?token= (default: a new random one, or $KATAGO_WS_TOKEN)
//   --max-clients N        connections at once (default 4)
//   --allow-origin ORIGIN  a web page that may connect besides this server's own addresses and GitHub Pages
//                          (https://yongjer.github.io); may be given more than once, or as * for any page
//   --cert FILE --key FILE serve https and wss, which a page served over https (such as GitHub Pages) needs
//
// Security: a client must give the token; a page in a browser may connect only from an allowed origin (so that a web
// site cannot use KataGo here through a browser on this network); connections are limited, and so is the size of
// their messages. Clients share one KataGo, each seeing only the answers to its own queries; the queries of a client
// that disconnects, or stops answering pings (a tablet going to sleep), are terminated.

import { spawn } from "node:child_process";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { createReadStream, readFileSync, statSync } from "node:fs";
import { createServer as createHttpServer } from "node:http";
import { createServer as createHttpsServer } from "node:https";
import { homedir, hostname, networkInterfaces } from "node:os";
import { delimiter, dirname, extname, join, resolve, sep } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const APP_ID = "io.github.yongjer.katraineo";
const DEFAULT_PORT = 8766;
const PAGES_ORIGIN = "https://yongjer.github.io";
/** The largest message a client may send: a query of a long game is some tens of kB. */
const MAX_MESSAGE = 1 << 20;
/** A client that has this much output waiting is too slow to keep up, and is disconnected. */
const MAX_BACKLOG = 16 << 20;
const PING_MS = 30_000;
const WS_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";

// ---------------------------------------------------------------- WebSocket frames (RFC 6455)

export class ProtocolError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

export const acceptKey = (key) =>
  createHash("sha1")
    .update(key + WS_GUID)
    .digest("base64");

/** A frame from the server (unmasked, unfragmented). */
export function encodeFrame(opcode, payload) {
  const length = payload.length;
  let header;
  if (length < 126) header = Buffer.from([0x80 | opcode, length]);
  else if (length < 65_536) {
    header = Buffer.alloc(4);
    header[1] = 126;
    header.writeUInt16BE(length, 2);
  } else {
    header = Buffer.alloc(10);
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(length), 2);
  }
  header[0] = 0x80 | opcode;
  return Buffer.concat([header, payload]);
}

/** Reads the frames of a client, which are masked, into messages (text, binary) and control frames. */
export class FrameReader {
  constructor(maxMessage = MAX_MESSAGE) {
    this.max = maxMessage;
    this.buffer = Buffer.alloc(0);
    this.opcode = 0; // of the fragmented message being read, if any
    this.parts = [];
    this.size = 0;
  }

  /** The messages completed by `chunk`, as { opcode, data }; throws a ProtocolError for a frame not allowed. */
  push(chunk) {
    this.buffer = this.buffer.length ? Buffer.concat([this.buffer, chunk]) : chunk;
    const messages = [];
    for (;;) {
      const b = this.buffer;
      if (b.length < 2) break;
      const fin = (b[0] & 0x80) !== 0;
      const opcode = b[0] & 0x0f;
      if (b[0] & 0x70) throw new ProtocolError(1002, "reserved bits set");
      if (![0, 1, 2, 8, 9, 10].includes(opcode)) throw new ProtocolError(1002, `unknown opcode ${opcode}`);
      if (!(b[1] & 0x80)) throw new ProtocolError(1002, "a client's frames must be masked");
      let length = b[1] & 0x7f;
      let offset = 2;
      if (length === 126) {
        if (b.length < 4) break;
        length = b.readUInt16BE(2);
        offset = 4;
      } else if (length === 127) {
        if (b.length < 10) break;
        const big = b.readBigUInt64BE(2);
        if (big > BigInt(this.max)) throw new ProtocolError(1009, "message too big");
        length = Number(big);
        offset = 10;
      }
      const control = opcode >= 8;
      if (control && (!fin || length > 125)) throw new ProtocolError(1002, "bad control frame");
      if (!control && this.size + length > this.max) throw new ProtocolError(1009, "message too big");
      if (b.length < offset + 4 + length) break;
      const mask = b.subarray(offset, offset + 4);
      const data = Buffer.from(b.subarray(offset + 4, offset + 4 + length));
      for (let i = 0; i < data.length; i++) data[i] ^= mask[i & 3];
      this.buffer = b.subarray(offset + 4 + length);
      if (control) {
        messages.push({ opcode, data });
        continue;
      }
      if (opcode === 0 && !this.opcode) throw new ProtocolError(1002, "continuation of no message");
      if (opcode !== 0 && this.opcode) throw new ProtocolError(1002, "a message inside a fragmented one");
      if (opcode !== 0) this.opcode = opcode;
      this.parts.push(data);
      this.size += length;
      if (fin) {
        messages.push({ opcode: this.opcode, data: Buffer.concat(this.parts) });
        this.opcode = 0;
        this.parts = [];
        this.size = 0;
      }
    }
    return messages;
  }
}

// ---------------------------------------------------------------- KataGo

const exists = (p) => {
  try {
    return statSync(p).isFile();
  } catch {
    return false;
  }
};

function findInPath(name) {
  for (const dir of [...(process.env.PATH || "").split(delimiter), "/opt/homebrew/bin", "/usr/local/bin"]) {
    if (dir && exists(join(dir, name))) return join(dir, name);
  }
  return null;
}

/** Where the desktop app keeps its settings (config.json) and its data (KataGo's homeDataDir), as Tauri does. */
export function appDirs(platform = process.platform, env = process.env, home = homedir()) {
  if (platform === "win32") {
    const roaming = env.APPDATA || join(home, "AppData", "Roaming");
    return { config: join(roaming, APP_ID), data: join(roaming, APP_ID) };
  }
  if (platform === "darwin") {
    const support = join(home, "Library", "Application Support", APP_ID);
    return { config: support, data: support };
  }
  return {
    config: join(env.XDG_CONFIG_HOME || join(home, ".config"), APP_ID),
    data: join(env.XDG_DATA_HOME || join(home, ".local", "share"), APP_ID),
  };
}

/** The folders that may hold the app's bundled files ("katrain/…" in its settings): the repository's, the installed app's. */
export function resourceDirs(platform = process.platform, env = process.env, home = homedir()) {
  const dirs = [join(HERE, "..", "resources")];
  if (platform === "linux") dirs.push("/usr/lib/Katraineo");
  if (platform === "darwin")
    dirs.push(
      "/Applications/Katraineo.app/Contents/Resources",
      join(home, "Applications", "Katraineo.app", "Contents", "Resources"),
    );
  if (platform === "win32")
    for (const base of [env.LOCALAPPDATA, env.ProgramFiles]) if (base) dirs.push(join(base, "Katraineo"));
  return dirs;
}

/**
 * The KataGo command to run: the options given, else the engine of the desktop app's settings (when it runs KataGo
 * itself), else the KataGo and model the app comes with.
 */
export function engineCommand(options, { platform = process.platform, env = process.env, home = homedir() } = {}) {
  const dirs = appDirs(platform, env, home);
  let settings = {};
  try {
    const config = JSON.parse(readFileSync(join(dirs.config, "config.json"), "utf8"));
    const engine = config.engine ?? {};
    const backend = engine.backend || (engine.remote_url ? "remote" : engine.altcommand ? "custom" : "local");
    if (backend === "local") settings = engine;
  } catch {
    /* no desktop settings */
  }
  const resources = resourceDirs(platform, env, home);
  const resolvePath = (p) => {
    const n = p.replace(/\\/g, "/");
    if (n.startsWith("katrain/")) {
      const rel = n.slice("katrain/".length);
      const found = resources.map((d) => join(d, rel)).find(exists);
      return found ?? join(resources[0], rel);
    }
    if (n.startsWith("~/")) return join(home, n.slice(2));
    return p;
  };
  const pick = (option, setting, fallback) => resolvePath(option || setting?.trim() || fallback);

  let katago = options.katago || settings.katago?.trim();
  if (katago) {
    katago = resolvePath(katago);
    if (!/[\\/]/.test(katago)) katago = findInPath(katago) ?? katago;
  } else if (platform === "win32") katago = resolvePath("katrain/KataGo/katago.exe");
  else if (platform === "darwin") {
    katago = resolvePath("katrain/KataGo/katago-osx");
    if (!exists(katago)) katago = findInPath("katago") ?? katago;
  } else {
    // the .deb installs KataGo in share/ rather than with the other files (see default_katago in src-tauri)
    const repo = join(HERE, "..", "resources", "KataGo", "katago");
    katago = [repo, "/usr/share/Katraineo/KataGo/katago"].find(exists) ?? repo;
  }
  const model = pick(options.model, settings.model, "katrain/models/b10c384h6nbttflrs.bin.gz");
  const config = pick(options.config, settings.config, "katrain/KataGo/analysis_config.cfg");
  const human = options.humanModel || settings.humanlike_model?.trim();
  const args = ["analysis", "-model", model];
  if (human) args.push("-human-model", resolvePath(human));
  args.push("-config", config, "-override-config", `homeDataDir=${dirs.data}`);
  const missing = [
    ["KataGo", katago],
    ["the model", model],
    ["the config", config],
    ...(human ? [["the human-like model", resolvePath(human)]] : []),
  ].filter(([, p]) => !exists(p));
  return { cmd: katago, args, dataDir: dirs.data, missing: missing.map(([what, p]) => `${what} (${p})`) };
}

/**
 * One KataGo shared by the clients. The id of each query is given the client's prefix on the way in and has it taken
 * off on the way out, so that each client sees the answers to its own queries only, whatever ids it uses.
 */
class Engine {
  constructor(command, log) {
    this.command = command;
    this.log = log;
    this.proc = null;
    this.clients = new Map(); // prefix → client
    this.counter = 0;
  }

  start() {
    if (this.proc) return;
    const { cmd, args } = this.command;
    this.log(`Starting KataGo: ${cmd} ${args.join(" ")}`);
    const proc = spawn(cmd, args, { stdio: ["pipe", "pipe", "pipe"], cwd: dirname(cmd) || undefined });
    this.proc = proc;
    const stopped = (why) => {
      if (this.proc !== proc) return;
      this.proc = null;
      this.log(`KataGo stopped (${why}); it starts again with the next connection.`);
      for (const client of this.clients.values()) client.close(1011, "KataGo stopped");
    };
    proc.on("error", (e) => stopped(`it could not start: ${e.message}`));
    proc.on("close", (code, signal) => stopped(signal ?? `exit code ${code}`));
    proc.stdin.on("error", () => {});
    createInterface({ input: proc.stdout }).on("line", (line) => this.fromKatago(line));
    createInterface({ input: proc.stderr }).on("line", (line) => this.log(`[katago] ${line}`));
  }

  stop() {
    const proc = this.proc;
    this.proc = null;
    proc?.stdin.end(); // KataGo stops at the end of its input, and so does one in a container
    proc?.kill();
  }

  /** A client's prefix: what its query ids start with in KataGo. */
  add(client) {
    if (!this.proc) this.start();
    const prefix = `c${++this.counter}`;
    this.clients.set(prefix, client);
    return prefix;
  }

  /** A client that left: its queries are not needed anymore. */
  remove(prefix, outstanding) {
    this.clients.delete(prefix);
    for (const id of outstanding) this.write({ id: "-", action: "terminate", terminateId: `${prefix}:${id}` });
  }

  write(query) {
    if (!this.proc?.stdin.writable) return false;
    this.proc.stdin.write(`${JSON.stringify(query)}\n`);
    return true;
  }

  fromKatago(line) {
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      return this.log(`[katago] ${line}`);
    }
    if (typeof message?.id !== "string") {
      // not about any query: a warning, say, for everyone
      for (const client of this.clients.values()) client.send(line);
      return;
    }
    const cut = message.id.indexOf(":");
    const client = cut > 0 ? this.clients.get(message.id.slice(0, cut)) : undefined;
    if (!client) return; // a client that left, or this server's own terminate
    message.id = message.id.slice(cut + 1);
    if (typeof message.terminateId === "string") message.terminateId = message.terminateId.slice(cut + 1);
    if (message.isDuringSearch === false || message.noResults || message.error) client.outstanding.delete(message.id);
    client.send(JSON.stringify(message));
  }
}

// ---------------------------------------------------------------- clients

class Client {
  constructor(socket, engine, log, onClose) {
    this.socket = socket;
    this.engine = engine;
    this.log = log;
    this.reader = new FrameReader();
    this.outstanding = new Set();
    this.alive = true;
    this.closed = false;
    this.prefix = engine.add(this);
    socket.on("data", (chunk) => this.receive(chunk));
    socket.on("error", () => {});
    socket.on("close", () => {
      this.closed = true;
      engine.remove(this.prefix, this.outstanding);
      onClose(this);
    });
  }

  receive(chunk) {
    let messages;
    try {
      messages = this.reader.push(chunk);
    } catch (e) {
      return this.close(e instanceof ProtocolError ? e.code : 1002, e.message);
    }
    for (const { opcode, data } of messages) {
      if (opcode === 1 || opcode === 2) this.queries(data.toString("utf8"));
      else if (opcode === 9) this.write(encodeFrame(10, data));
      else if (opcode === 10) this.alive = true;
      else if (opcode === 8) {
        const code = data.length >= 2 ? data.readUInt16BE(0) : 1000;
        this.close([1000, 1001].includes(code) ? code : 1000, "");
      }
    }
  }

  /** A message's queries, one JSON object a line, as KataGo reads them. */
  queries(text) {
    for (const line of text.split(/\r?\n/)) {
      if (!line.trim()) continue;
      let query;
      try {
        query = JSON.parse(line);
      } catch {
        this.send(JSON.stringify({ error: "Could not parse the query as JSON" }));
        continue;
      }
      if (typeof query !== "object" || query === null || Array.isArray(query) || typeof query.id !== "string") {
        this.send(JSON.stringify({ error: "A query must be a JSON object with a string id", field: "id" }));
        continue;
      }
      const id = query.id;
      if (query.action === "terminate_all") {
        // only this client's queries: KataGo's terminate_all would stop the others' too
        for (const q of this.outstanding)
          this.engine.write({ id: "-", action: "terminate", terminateId: `${this.prefix}:${q}` });
        this.send(JSON.stringify({ id, action: "terminate_all" }));
        continue;
      }
      query.id = `${this.prefix}:${id}`;
      if (query.action === "terminate" && typeof query.terminateId === "string")
        query.terminateId = `${this.prefix}:${query.terminateId}`;
      if (query.action === undefined) this.outstanding.add(id);
      if (!this.engine.write(query)) this.send(JSON.stringify({ id, error: "KataGo is not running" }));
    }
  }

  send(text) {
    this.write(encodeFrame(1, Buffer.from(text, "utf8")));
  }

  write(frame) {
    if (this.closed) return;
    if (this.socket.writableLength > MAX_BACKLOG) {
      this.log(`Client ${this.prefix} cannot keep up; disconnecting it`);
      this.closed = true;
      this.socket.destroy();
      return;
    }
    this.socket.write(frame);
  }

  ping() {
    if (!this.alive) {
      this.log(`Client ${this.prefix} stopped answering; disconnecting it`);
      this.socket.destroy();
      return;
    }
    this.alive = false;
    this.write(encodeFrame(9, Buffer.alloc(0)));
  }

  close(code, reason) {
    if (this.closed) return;
    const why = Buffer.from(reason.slice(0, 100), "utf8");
    const payload = Buffer.alloc(2 + why.length);
    payload.writeUInt16BE(code, 0);
    why.copy(payload, 2);
    this.write(encodeFrame(8, payload));
    this.closed = true;
    this.socket.end();
  }
}

// ---------------------------------------------------------------- the web version

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".webmanifest": "application/manifest+json",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".wav": "audio/wav",
  ".mp3": "audio/mpeg",
  ".woff2": "font/woff2",
};

function serveFile(root, req, res) {
  const answer = (status, text) => {
    res.writeHead(status, { "Content-Type": "text/plain; charset=utf-8" });
    res.end(text);
  };
  if (!root) return answer(404, "This server serves KataGo over a WebSocket only.\n");
  if (req.method !== "GET" && req.method !== "HEAD") return answer(405, "Method not allowed\n");
  let path;
  try {
    path = decodeURIComponent(new URL(req.url, "http://x").pathname);
  } catch {
    return answer(400, "Bad request\n");
  }
  if (path.endsWith("/")) path += "index.html";
  const file = resolve(root, `.${path}`);
  if (!file.startsWith(root + sep) || path.split("/").some((part) => part.startsWith(".")))
    return answer(403, "Forbidden\n");
  if (!exists(file)) return answer(404, "Not found\n");
  res.writeHead(200, {
    "Content-Type": TYPES[extname(file).toLowerCase()] ?? "application/octet-stream",
    "Content-Length": statSync(file).size,
    // the bundles' names change with their contents; the rest is asked for again each time
    "Cache-Control": path.includes("/assets/") ? "public, max-age=31536000, immutable" : "no-cache",
    "X-Content-Type-Options": "nosniff",
  });
  if (req.method === "HEAD") return res.end();
  createReadStream(file).pipe(res);
}

/** The web version to serve by default: next to this script (the zip), or the repository's build. */
function defaultWeb() {
  return [HERE, resolve(HERE, "..", "dist-web")].find((d) => exists(join(d, "index.html"))) ?? null;
}

// ---------------------------------------------------------------- the server

/** This computer's addresses, as they go in a URL; the network ones first. */
export function localHosts() {
  const network = [];
  for (const [name, list] of Object.entries(networkInterfaces())) {
    // the bridges of containers and virtual machines are no way in from a tablet
    if (/^(docker|br-|veth|virbr|vmnet|vboxnet)/.test(name)) continue;
    for (const a of list ?? []) if (!a.internal && (a.family === "IPv4" || a.family === 4)) network.push(a.address);
  }
  const name = hostname();
  return { network, all: [...network, "localhost", "127.0.0.1", "[::1]", name, `${name}.local`] };
}

const sameToken = (given, token) => {
  const a = createHash("sha256")
    .update(String(given ?? ""))
    .digest();
  const b = createHash("sha256").update(token).digest();
  return timingSafeEqual(a, b);
};

/**
 * Start the server. Returns its port, its token and the addresses to open, and `close`. `command` replaces the KataGo
 * command (tests).
 */
export async function startServer(options = {}) {
  const log = options.log ?? ((m) => console.log(m));
  const token = options.token || randomBytes(10).toString("hex");
  const maxClients = options.maxClients ?? 4;
  const tls = Boolean(options.cert && options.key);
  const web = options.web === "none" ? null : options.web ? resolve(options.web) : defaultWeb();
  const command = options.command ?? engineCommand(options);
  if (command.missing?.length) throw new Error(`Not found: ${command.missing.join(", ")}`);

  const engine = new Engine(command, log);
  const clients = new Set();
  const handler = (req, res) => serveFile(web, req, res);
  const server = tls
    ? createHttpsServer({ cert: readFileSync(options.cert), key: readFileSync(options.key) }, handler)
    : createHttpServer(handler);
  await new Promise((done, fail) => {
    server.once("error", fail);
    server.listen(options.port ?? DEFAULT_PORT, options.host, done);
  });
  const port = server.address().port;
  const scheme = tls ? "https" : "http";
  const hosts = localHosts();
  const allowed = new Set([PAGES_ORIGIN]);
  for (const host of hosts.all) {
    allowed.add(`${scheme}://${host}:${port}`);
    if (port === (tls ? 443 : 80)) allowed.add(`${scheme}://${host}`);
  }
  for (const origin of options.allowOrigins ?? []) allowed.add(origin === "*" ? "*" : new URL(origin).origin);

  server.on("upgrade", (req, socket) => {
    const refuse = (status, text, why) => {
      log(`Refused a connection from ${req.socket.remoteAddress}: ${why}`);
      socket.end(`HTTP/1.1 ${status} ${text}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
    };
    const key = req.headers["sec-websocket-key"];
    if (req.headers.upgrade?.toLowerCase() !== "websocket" || !key)
      return refuse(400, "Bad Request", "not a WebSocket");
    if (req.headers["sec-websocket-version"] !== "13")
      return refuse(426, "Upgrade Required\r\nSec-WebSocket-Version: 13", "another WebSocket version");
    if (!sameToken(new URL(req.url, "http://x").searchParams.get("token"), token))
      return refuse(401, "Unauthorized", "wrong token");
    const origin = req.headers.origin;
    // a browser says which page connects; other programs (the desktop app) do not
    if (origin !== undefined && !allowed.has("*") && !allowed.has(origin))
      return refuse(403, "Forbidden", `a page of ${origin} (allow it with --allow-origin)`);
    if (clients.size >= maxClients) return refuse(503, "Service Unavailable", `already ${maxClients} connections`);
    socket.write(
      [
        "HTTP/1.1 101 Switching Protocols",
        "Upgrade: websocket",
        "Connection: Upgrade",
        `Sec-WebSocket-Accept: ${acceptKey(key)}`,
        "",
        "",
      ].join("\r\n"),
    );
    socket.setNoDelay(true);
    const client = new Client(socket, engine, log, (c) => {
      clients.delete(c);
      log(`Client ${c.prefix} disconnected (${clients.size} connected)`);
    });
    clients.add(client);
    log(`Client ${client.prefix} connected from ${req.socket.remoteAddress}${origin ? ` (${origin})` : ""}`);
  });

  if (options.startEngine !== false) engine.start();
  const pinger = setInterval(() => clients.forEach((c) => c.ping()), options.pingMs ?? PING_MS);
  pinger.unref();
  const wsScheme = tls ? "wss" : "ws";
  const engineUrl = (host) => `${wsScheme}://${host}:${port}/?token=${token}`;
  return {
    port,
    token,
    web,
    engineUrls: hosts.network.map(engineUrl),
    pageUrls: web ? hosts.network.map((h) => `${scheme}://${h}:${port}/?engine=${engineUrl(h)}`) : [],
    localEngineUrl: engineUrl("127.0.0.1"),
    async close() {
      clearInterval(pinger);
      for (const c of clients) c.socket.destroy();
      engine.stop();
      await new Promise((done) => server.close(() => done()));
    },
  };
}

// ---------------------------------------------------------------- command line

function parseArgs(argv) {
  const options = { allowOrigins: [] };
  const names = {
    "--port": "port",
    "--host": "host",
    "--web": "web",
    "--katago": "katago",
    "--model": "model",
    "--human-model": "humanModel",
    "--config": "config",
    "--token": "token",
    "--max-clients": "maxClients",
    "--cert": "cert",
    "--key": "key",
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") return null;
    const value = argv[++i];
    if (value === undefined) throw new Error(`${arg} needs a value`);
    if (arg === "--allow-origin") options.allowOrigins.push(value);
    else if (names[arg]) options[names[arg]] = ["port", "maxClients"].includes(names[arg]) ? Number(value) : value;
    else throw new Error(`Unknown option ${arg}`);
  }
  if (Boolean(options.cert) !== Boolean(options.key)) throw new Error("--cert and --key go together");
  options.token ||= process.env.KATAGO_WS_TOKEN;
  return options;
}

async function main() {
  let options;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (e) {
    console.error(`${e.message}; see --help`);
    process.exit(2);
  }
  if (!options) {
    const help = readFileSync(fileURLToPath(import.meta.url), "utf8").split("\n");
    console.log(
      help
        .slice(
          1,
          help.findIndex((l) => l.startsWith("import")),
        )
        .map((l) => l.replace(/^\/\/ ?/, ""))
        .join("\n")
        .trim(),
    );
    return;
  }
  let server;
  try {
    server = await startServer(options);
  } catch (e) {
    console.error(`${e.message}\nGive KataGo and its files with --katago, --model and --config (see --help).`);
    process.exit(1);
  }
  const lines = ["", `Katraineo's KataGo server is listening on port ${server.port}.`];
  if (server.pageUrls.length) {
    lines.push("On a tablet or phone on this network, open:");
    for (const url of server.pageUrls) lines.push(`  ${url}`);
    lines.push(
      "Or, in the Katraineo app (on a phone, tablet or computer), set General & Engine Settings → Remote engine to:",
    );
  } else lines.push("In Katraineo on another device, set General & Engine Settings → Remote engine to:");
  for (const url of server.engineUrls.length ? server.engineUrls : [server.localEngineUrl]) lines.push(`  ${url}`);
  if (!server.web) lines.push("(No web version to serve: build it with `npm run build:web`, or give --web.)");
  lines.push("Anyone with the token can use KataGo here. Stop the server with Ctrl+C.", "");
  console.log(lines.join("\n"));
  const stop = () => void server.close().then(() => process.exit(0));
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
