/// <reference types="vitest/config" />
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

/**
 * The web version's service worker: src/serviceWorker.js as sw.js, told the files to keep for offline use, which are
 * this build's (but its sounds, kept once played) and those of public/. Only `npm run build:web` (mode "web") has it.
 */
function serviceWorker(): Plugin {
  return {
    name: "katraineo-service-worker",
    apply: (_config, env) => env.command === "build" && env.mode === "web",
    enforce: "post",
    generateBundle(_options, bundle) {
      const publicDir = resolve(import.meta.dirname, "public");
      const publicFiles = readdirSync(publicDir);
      const built = Object.keys(bundle).filter((f) => !/\.(map|wav|mp3)$/i.test(f));
      const files = ["./", ...new Set([...built, ...publicFiles])].sort();
      // a new version whenever a file changes: the bundles' names carry their contents, those of public/ do not
      const hash = createHash("sha256").update(files.join("\n"));
      for (const f of publicFiles) hash.update(readFileSync(resolve(publicDir, f)));
      const shell = { version: hash.digest("hex").slice(0, 12), files };
      const code = readFileSync(resolve(import.meta.dirname, "src/serviceWorker.js"), "utf8");
      this.emitFile({ type: "asset", fileName: "sw.js", source: `const SHELL = ${JSON.stringify(shell)};\n\n${code}` });
    },
  };
}

// Tauri expects a fixed dev port and must not clear the terminal so Rust errors stay visible.
const host = process.env.TAURI_DEV_HOST;

export default defineConfig({
  plugins: [react(), serviceWorker()],
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host ? { protocol: "ws", host, port: 1421 } : undefined,
    // KataGo binaries and models, and the Rust build
    watch: {
      ignored: [resolve(import.meta.dirname, "src-tauri") + "/**", resolve(import.meta.dirname, "resources") + "/**"],
    },
  },
  build: {
    target: "es2022",
    sourcemap: !!process.env.TAURI_ENV_DEBUG,
  },
  test: {
    include: ["tests-ts/**/*.test.ts"],
  },
});
