#!/usr/bin/env node
// End-to-end test of the Android app on an emulator (or a device) that adb is connected to: another app starts it with
// a game record, shares a text with one while it runs, and it shares a game itself. CI runs it on the debug APK it
// built; see "Phones and tablets" in DEVELOPMENT.md. It replaces an installed Katraineo, with its data.
//
// Environment:
//   KATRAINEO_APK  the APK: a debug build, whose page can be looked into (the WebView's DevTools protocol)
//   E2E_OUT        a screenshot and the log of each step (default: e2e-output)

import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const PACKAGE = "io.github.yongjer.katraineo";
const PORT = 9333;
const apk = process.env.KATRAINEO_APK;
const out = process.env.E2E_OUT ?? "e2e-output";
if (!apk) throw new Error("set KATRAINEO_APK");
mkdirSync(out, { recursive: true });

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const adb = (...args) => execFileSync("adb", args, { encoding: "utf-8", maxBuffer: 1 << 26 });
/** Run a command on the device; its arguments are quoted for the device's shell. */
const shell = (...args) => adb("shell", args.map((a) => `'${a.replaceAll("'", "'\\''")}'`).join(" "));

async function until(what, check, timeout = 120_000) {
  const end = Date.now() + timeout;
  let last;
  while (Date.now() < end) {
    try {
      const value = await check();
      if (value) return value;
    } catch (e) {
      last = e;
    }
    await sleep(1000);
  }
  throw new Error(`timed out waiting for ${what}${last ? `: ${last.message}` : ""}`);
}

/** Evaluate JavaScript in the app's page. */
async function page(expression) {
  // the socket has the process id in its name
  const pid = shell("pidof", PACKAGE).trim();
  adb("forward", `tcp:${PORT}`, `localabstract:webview_devtools_remote_${pid}`);
  const targets = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
  const target = targets.find((t) => t.type === "page");
  if (!target) throw new Error("the app has no page");
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  try {
    return await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("the page did not answer")), 10_000);
      socket.onerror = () => reject(new Error("cannot connect to the page"));
      socket.onopen = () =>
        socket.send(
          JSON.stringify({
            id: 1,
            method: "Runtime.evaluate",
            params: { expression, awaitPromise: true, returnByValue: true },
          }),
        );
      socket.onmessage = (message) => {
        const { id, result, error } = JSON.parse(message.data);
        if (id !== 1) return;
        clearTimeout(timer);
        if (error || result.exceptionDetails)
          reject(new Error(error?.message ?? result.exceptionDetails.exception?.description));
        else resolve(result.result.value);
      };
    });
  } finally {
    socket.close();
  }
}

const text = () => page("document.body.innerText");
const click = (name) =>
  page(`(() => {
    const wanted = ${JSON.stringify(name)};
    const button = [...document.querySelectorAll("button, [role=menuitem]")]
      .find((b) => b.getAttribute("aria-label") === wanted || b.innerText.trim() === wanted);
    button?.click();
    return !!button;
  })()`);

/** The state of the device at a step: a screenshot, and the app's log. */
function keep(name) {
  try {
    const png = spawnSync("adb", ["exec-out", "screencap", "-p"], { maxBuffer: 1 << 26 }).stdout;
    writeFileSync(join(out, `android-${name}.png`), png);
    writeFileSync(join(out, `android-${name}.log`), adb("logcat", "-d", "-t", "3000"));
  } catch (e) {
    console.log(`no screenshot of ${name}: ${e.message}`);
  }
}

async function step(name, run) {
  console.log(`- ${name}`);
  const file = name.replace(/\W+/g, "-").toLowerCase();
  try {
    await run();
  } catch (e) {
    keep(`${file}-failed`);
    throw e;
  }
  await sleep(2000); // the page has it before the screen does
  keep(file);
}

spawnSync("adb", ["uninstall", PACKAGE]);
adb("install", apk);

/** Put a game record in the device's downloads; its URI, with which other apps give it to this one. */
async function download(name, sgf) {
  const file = join(mkdtempSync(join(tmpdir(), "katraineo-")), "game.sgf");
  writeFileSync(file, sgf);
  adb("push", file, `/sdcard/Download/${name}`);
  return await until(`${name} to be known to the device`, () => {
    shell("content", "call", "--uri", "content://media", "--method", "scan_volume", "--arg", "external_primary");
    const where = `_display_name='${name}'`;
    const query = ["--uri", "content://media/external/file", "--projection", "_id:mime_type", "--where", where];
    const row = /_id=(\d+), mime_type=(\S+)/.exec(shell("content", "query", ...query));
    if (row) console.log(`  ${name}: ${row[2]}`);
    return row && `content://media/external/file/${row[1]}`;
  });
}

/** Start the app as another app does, which only works with what its manifest says it takes. */
const start = (...intent) => {
  const result = shell("am", "start", "-W", "--grant-read-uri-permission", ...intent, PACKAGE);
  if (/Error|Exception/.test(result)) throw new Error(result);
};

await step("open a game record", async () => {
  const uri = await download("e2e 棋譜.sgf", "(;GM[1]FF[4]CA[UTF-8]SZ[9]PB[Downloaded]PW[李];B[ee];W[cc];B[gg])");
  start("-a", "android.intent.action.VIEW", "-d", uri, "-t", "application/x-go-sgf");
  await until("the game", async () => (await text()).includes("Downloaded"), 180_000);
  if (!(await text()).includes("李")) throw new Error("the game record was not read as UTF-8");
});

await step("stay clear of the system bars", async () => {
  const [available, used] = await page("[screen.height, innerHeight]");
  console.log(`  ${used} of ${available} px for the page`);
  // the status bar has at least 24 px
  if (used > available - 24) throw new Error("the page is behind the status bar");
});

await step("open a file of an unknown type", async () => {
  const uri = await download("e2e.sgf", "(;GM[1]SZ[9]PB[Unknown type]PW[White];B[ee])");
  start("-a", "android.intent.action.VIEW", "-d", uri, "-t", "application/octet-stream");
  await until("the game", async () => (await text()).includes("Unknown type"));
});

await step("share a text with a game record", async () => {
  const sgf = "(;GM[1]SZ[9]PB[Shared text]PW[100%];B[ee])";
  start("-a", "android.intent.action.SEND", "-t", "text/plain", "--es", "android.intent.extra.TEXT", sgf);
  await until("the game", async () => (await text()).includes("Shared text"));
});

await step("share the game", async () => {
  if (!(await click("Menu"))) throw new Error("there is no menu button");
  await until("the menu", () => click("Share…"));
  await until("the share sheet", () =>
    /(?:topResumedActivity|mResumedActivity|ResumedActivity).*(?:Chooser|Resolver)Activity/i.test(
      shell("dumpsys", "activity", "activities"),
    ),
  );
});

console.log("The Android app works.");
