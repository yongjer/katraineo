// Everything that differs between the Tauri desktop app, the Tauri app for phones and tablets (Android, iOS), and a
// plain browser: the web version (npm run build:web), which connects to a KataGo server over a WebSocket, and UI
// development (with scripts/engine-bridge.mjs).

import { resolveEngineBackend, type EngineSettings, type EngineTransport } from "../core/engine";
import { t } from "../core/i18n";
import type { AvailableBuild } from "../core/katagoBuilds";
import { VERSION } from "../core/constants";

/** A kind of file to save: its name and extensions in the save dialog, and its MIME type. */
export interface FileKind {
  name: string;
  extensions: string[];
  mime: string;
}

export const SGF_FILE: FileKind = { name: "SGF", extensions: ["sgf"], mime: "application/x-go-sgf" };
export const CSV_FILE: FileKind = { name: "CSV", extensions: ["csv"], mime: "text/csv" };

export interface OpenedFile {
  name: string;
  path: string | null;
  contents: string;
}

export interface ModelFile {
  path: string;
  name: string;
  size: number;
}

export interface DownloadProgress {
  name: string;
  received: number;
  total: number | null;
  done: boolean;
  cancelled?: boolean;
  error: string | null;
  path: string | null;
}

/** A newer version of the app, found by the update check. */
export interface UpdateInfo {
  version: string;
  currentVersion: string;
  notes: string | null;
}

export interface UpdateProgress {
  received: number;
  total: number | null;
}

/** What contributing to KataGo's training needs (src-tauri/src/contribute.rs). */
export interface ContributeLaunch {
  /** the KataGo of the engine settings */
  katago: string;
  username: string;
  /** null: the one in the system's keychain */
  password: string | null;
  maxGames: number;
  ownership: boolean;
}

export interface ContributeHandlers {
  onStdout(line: string): void;
  onStderr(line: string): void;
  onExit(code: number | null): void;
}

/** KataGo's contribute command, and the katagotraining.org passwords in the system's keychain (the desktop app). */
export interface ContributeApi {
  /** Start contributing; KataGo's lines and its end come to `handlers`. Resolves to the command, for the log. */
  start(launch: ContributeLaunch, handlers: ContributeHandlers): Promise<string[]>;
  /** pause, resume, or quit once the games under way are finished */
  send(command: "pause" | "resume" | "quit"): Promise<void>;
  /** Stop now: KataGo gives up the games under way. */
  stop(): Promise<void>;
  passwordSaved(username: string): Promise<boolean>;
  savePassword(username: string, password: string): Promise<void>;
  forgetPassword(username: string): Promise<void>;
}

export interface Platform {
  isDesktop: boolean;
  /**
   * The app for phones and tablets, which cannot run KataGo and uses a KataGo server on another computer
   * (scripts/katago-ws-server.mjs) only. Like a browser, it has no file paths: files come from the system's file picker.
   */
  isMobile: boolean;
  /** Model files on disk (bundled, downloaded, ~/.katrain, and next to `extraPaths`). */
  listModels(extraPaths: string[]): Promise<ModelFile[]>;
  /** Resolve a katagotraining.org endpoint to a model URL. */
  resolveModelEndpoint(url: string): Promise<string>;
  /** Download a model; resolves to the saved path. */
  downloadModel(name: string, url: string): Promise<string>;
  /** Cancel an in-flight model download, or one of a KataGo build (`katago-<build>.zip`). */
  cancelModelDownload(url: string): Promise<void>;
  onDownloadProgress(cb: (p: DownloadProgress) => void): Promise<() => void>;
  /** The release builds of KataGo there are for this computer (src/core/katagoBuilds.ts). */
  katagoBuilds(): Promise<AvailableBuild[]>;
  /** Download and unpack KataGo's release build `build`; the path of its executable. */
  downloadKatago(build: string): Promise<string>;
  /** The executable of KataGo's release build `build`, when it has been downloaded. */
  downloadedKatago(build: string): Promise<string | null>;
  onKatagoDownloadProgress(cb: (p: DownloadProgress) => void): Promise<() => void>;
  /** Open a native file picker and return the chosen path, or null if cancelled. */
  pickFile(opts?: { title?: string; filterName?: string; extensions?: string[] }): Promise<string | null>;
  /** Open a native folder picker and return the chosen folder, or null if cancelled (desktop only). */
  pickFolder(title?: string): Promise<string | null>;
  /** Watch a folder for new game records (src-tauri/src/watch.rs), or stop watching with null (desktop only). */
  watchGameFolder(path: string | null): Promise<void>;
  /** A new or changed game record in the watched folder, once it is finished. Resolves to an unsubscribe function. */
  onWatchedGameFile(cb: (path: string) => void): Promise<() => void>;
  /** The game records in a folder, and in its subfolders when `recursive` (desktop only). */
  listGameFiles(folder: string, recursive: boolean): Promise<string[]>;
  /**
   * Let the user choose a folder and read the game records in it and its subfolders, named by their path within it
   * (a browser, which cannot read folders by path); null when cancelled.
   */
  pickGameFiles(): Promise<OpenedFile[] | null>;
  /** A file of the app's own data (`name` like "library.json"), or null when there is none yet. */
  loadData(name: string): Promise<string | null>;
  saveData(name: string, contents: string): Promise<void>;
  readClipboard(): Promise<string | null>;
  writeClipboard(text: string): Promise<void>;
  /** Fetch a game record from an http(s) URL (pasting a link to an SGF). */
  fetchText(url: string): Promise<string>;
  /** A transport for these engine settings; `transportKind` tells when a restart needs a different one. */
  makeTransport(settings: EngineSettings): EngineTransport;
  transportKind(settings: EngineSettings): string;
  openGameFile(): Promise<OpenedFile | null>;
  /** A theme file (.json, or a .zip) the user picks. */
  openThemeFile(): Promise<{ name: string; bytes: Uint8Array } | null>;
  /**
   * The theme files of the themes folder in the app's data folder (the desktop app only). A .zip has no contents: it
   * is read with readThemeFile.
   */
  listThemeFiles?(): Promise<{
    folder: string;
    files: { name: string; path: string; contents: string | null; error: string | null }[];
  }>;
  readThemeFile?(path: string): Promise<Uint8Array>;
  /** Read a game file at a known disk path (recent files, OS file open). */
  readGameFile(path: string): Promise<OpenedFile>;
  /**
   * Take the next game file path passed by the OS (null when there is none left): several when a file manager opens a
   * selection of files. On phones and tablets the URI of a file, or a link or a text (as a data: URL), that another app
   * opened or shared with this one.
   */
  takePendingOpenFile(): Promise<string | null>;
  /** Subscribe to game file paths forwarded by the OS while running (double-click, second instance). */
  onOpenGameFile(cb: (path: string) => void): Promise<() => void>;
  /** Files dropped onto the window. Resolves to an unsubscribe function. */
  onFileDrop(cb: (file: OpenedFile) => void): Promise<() => void>;
  /**
   * Save to `path`, or ask where to save when path is null (a game record, unless `kind` says otherwise). Returns the
   * path written, or null if cancelled.
   */
  saveTextFile(contents: string, suggestedName: string, path: string | null, kind?: FileKind): Promise<string | null>;
  /** Save a picture (a PNG) where the user chooses: the name it got, or null when cancelled (not on phones). */
  savePicture?(png: Uint8Array, suggestedName: string): Promise<string | null>;
  /** Put a picture on the clipboard: its PNG, and its pixels (not on phones). */
  copyPicture?(png: Uint8Array, pixels: ImageData): Promise<void>;
  /** Give a file to another app, where that is something else than saving it (the Android app). */
  shareTextFile?(contents: string, name: string): Promise<void>;
  loadConfig(): Promise<string | null>;
  /** The address of a KataGo server given in the page's own address (?engine=wss://…), for the web version. */
  linkedEngine?(): string | null;
  /**
   * True when this app cannot start KataGo, only connect to a KataGo server: on a phone or tablet, and in a browser
   * (unless UI development gives it scripts/engine-bridge.mjs).
   */
  remoteEngineOnly?(): boolean;
  /** Open a web page in the system's browser (in the web version, in a new tab). */
  openUrl(url: string): Promise<void>;
  /** Move a saved config that could not be read aside, so that saving does not replace it. Resolves to where it is now. */
  keepUnreadableConfig(): Promise<string>;
  /** Tell the user something they must not miss, in a dialog. */
  showWarning(message: string): Promise<void>;
  saveConfig(contents: string): Promise<void>;
  /** Persist an autosave snapshot for crash recovery. */
  saveAutosave(contents: string): Promise<void>;
  /** Read an existing autosave snapshot, or null when none is stored. */
  loadAutosave(): Promise<string | null>;
  /** Remove any stored autosave snapshot. */
  clearAutosave(): Promise<void>;
  /** Update the native window title (or document.title in browser). */
  setWindowTitle(title: string): Promise<void>;
  /** The window (the page, in a browser) filling the screen: not on phones and tablets, which always do. */
  fullscreen?: { isOn(): Promise<boolean>; set(on: boolean): Promise<void> };
  /** Intercept window close: return true from `cb` to cancel immediate close. */
  onCloseRequested(cb: () => boolean): Promise<() => void>;
  /** Force-close the app window after confirmation. */
  closeWindow(): Promise<void>;
  appVersion(): Promise<string>;
  /** Ask the release page for a newer version of the app: null when this one is the newest. */
  checkForUpdate(): Promise<UpdateInfo | null>;
  /** Download, verify and install the update the last check found, then restart. Only returns (by rejecting) on failure. */
  installUpdate(onProgress: (p: UpdateProgress) => void): Promise<void>;
  /** Contributing to KataGo's distributed training (the desktop app only). */
  contribute?: ContributeApi;
}

type Handlers = Parameters<EngineTransport["setHandlers"]>[0];

const isTauri = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

/** Whether a webview runs on a phone or tablet: an iPad says it is a Mac, but no Mac has a touch screen. */
export function isMobileDevice(userAgent: string, maxTouchPoints: number): boolean {
  return /Android|iPhone|iPad|iPod/.test(userAgent) || (/Macintosh/.test(userAgent) && maxTouchPoints > 1);
}

// ---------------------------------------------------------------- Tauri
class TauriTransport implements EngineTransport {
  private handlers: Handlers | null = null;
  private generation = 0;
  private listening: Promise<void> | null = null;

  setHandlers(h: Handlers) {
    this.handlers = h;
  }

  private listen(): Promise<void> {
    if (!this.listening) {
      this.listening = (async () => {
        const { listen } = await import("@tauri-apps/api/event");
        type Line = { generation: number; line: string };
        // Accept events from the newest process only; a restart bumps the generation.
        const current = (g: number) => {
          if (g < this.generation) return false;
          this.generation = g;
          return true;
        };
        await listen<Line>(
          "katago-stdout",
          (e) => current(e.payload.generation) && this.handlers?.onStdout(e.payload.line),
        );
        await listen<Line>(
          "katago-stderr",
          (e) => current(e.payload.generation) && this.handlers?.onStderr(e.payload.line),
        );
        await listen<{ generation: number; code: number | null }>(
          "katago-exit",
          (e) => e.payload.generation === this.generation && this.handlers?.onExit(e.payload.code),
        );
      })();
    }
    return this.listening;
  }

  async start(settings: EngineSettings) {
    await this.listen();
    const { invoke } = await import("@tauri-apps/api/core");
    const result = await invoke<{ generation: number; command: string[]; remote: boolean }>("engine_start", {
      settings,
    });
    this.generation = Math.max(this.generation, result.generation);
    if (result.remote) {
      this.handlers?.onStderr(`Connected to remote KataGo at ${result.command.join(" ")}`);
      return { ready: true };
    }
    this.handlers?.onStderr(`Started KataGo with ${result.command.join(" ")}`);
  }

  async send(line: string) {
    const { invoke } = await import("@tauri-apps/api/core");
    await invoke("engine_send", { line });
  }

  async stop() {
    const { invoke } = await import("@tauri-apps/api/core");
    this.generation++;
    await invoke("engine_stop");
  }
}

/** KataGo's contribute command, run by src-tauri/src/contribute.rs. */
class TauriContribute implements ContributeApi {
  private handlers: ContributeHandlers | null = null;
  private generation = 0;
  private listening: Promise<void> | null = null;

  private listen(): Promise<void> {
    if (!this.listening) {
      this.listening = (async () => {
        const { listen } = await import("@tauri-apps/api/event");
        type Line = { generation: number; line: string };
        // Lines of the newest run only: its first lines can come before start() knows its generation.
        const current = (g: number) => {
          if (g < this.generation) return false;
          this.generation = g;
          return true;
        };
        await listen<Line>(
          "contribute-stdout",
          (e) => current(e.payload.generation) && this.handlers?.onStdout(e.payload.line),
        );
        await listen<Line>(
          "contribute-stderr",
          (e) => current(e.payload.generation) && this.handlers?.onStderr(e.payload.line),
        );
        await listen<{ generation: number; code: number | null }>(
          "contribute-exit",
          (e) => current(e.payload.generation) && this.handlers?.onExit(e.payload.code),
        );
      })();
    }
    return this.listening;
  }

  async start(launch: ContributeLaunch, handlers: ContributeHandlers) {
    await this.listen();
    this.handlers = handlers;
    const { invoke } = await import("@tauri-apps/api/core");
    const result = await invoke<{ generation: number; command: string[] }>("contribute_start", { settings: launch });
    this.generation = Math.max(this.generation, result.generation);
    return result.command;
  }

  async send(command: "pause" | "resume" | "quit") {
    const { invoke } = await import("@tauri-apps/api/core");
    await invoke("contribute_send", { command });
  }

  async stop() {
    const { invoke } = await import("@tauri-apps/api/core");
    await invoke("contribute_stop");
  }

  async passwordSaved(username: string) {
    const { invoke } = await import("@tauri-apps/api/core");
    return invoke<boolean>("contribute_password_saved", { username });
  }

  async savePassword(username: string, password: string) {
    const { invoke } = await import("@tauri-apps/api/core");
    await invoke("contribute_save_password", { username, password });
  }

  async forgetPassword(username: string) {
    const { invoke } = await import("@tauri-apps/api/core");
    await invoke("contribute_forget_password", { username });
  }
}

const GAME_FILTERS = [{ name: "Go game records", extensions: ["sgf", "gib", "ngf"] }];

const THEME_EXTENSIONS = ["json", "zip"];

async function readThemeFile(path: string): Promise<Uint8Array> {
  const { invoke } = await import("@tauri-apps/api/core");
  return new Uint8Array(await invoke<ArrayBuffer>("read_theme_file", { path }));
}

const tauriPlatform: Platform = {
  isDesktop: true,
  isMobile: false,
  contribute: new TauriContribute(),
  async listModels(extraPaths) {
    const { invoke } = await import("@tauri-apps/api/core");
    return invoke<ModelFile[]>("list_models", { extraPaths });
  },
  async resolveModelEndpoint(url) {
    const { invoke } = await import("@tauri-apps/api/core");
    return invoke<string>("resolve_model_endpoint", { url });
  },
  async downloadModel(name, url) {
    const { invoke } = await import("@tauri-apps/api/core");
    return invoke<string>("download_model", { name, url });
  },
  async cancelModelDownload(url) {
    const { invoke } = await import("@tauri-apps/api/core");
    await invoke("cancel_model_download", { url });
  },
  async onDownloadProgress(cb) {
    const { listen } = await import("@tauri-apps/api/event");
    return listen<DownloadProgress>("model-download", (e) => cb(e.payload));
  },
  async katagoBuilds() {
    const { invoke } = await import("@tauri-apps/api/core");
    return invoke<AvailableBuild[]>("katago_builds");
  },
  async downloadKatago(build) {
    const { invoke } = await import("@tauri-apps/api/core");
    return invoke<string>("download_katago", { build });
  },
  async downloadedKatago(build) {
    const { invoke } = await import("@tauri-apps/api/core");
    return invoke<string | null>("downloaded_katago", { build });
  },
  async onKatagoDownloadProgress(cb) {
    const { listen } = await import("@tauri-apps/api/event");
    return listen<DownloadProgress>("katago-download", (e) => cb(e.payload));
  },
  async pickFile(opts) {
    const { open } = await import("@tauri-apps/plugin-dialog");
    const filters = opts?.extensions?.length
      ? [{ name: opts.filterName ?? "Files", extensions: opts.extensions }]
      : undefined;
    const path = await open({ multiple: false, directory: false, title: opts?.title, filters });
    return typeof path === "string" ? path : null;
  },
  async pickFolder(title) {
    const { open } = await import("@tauri-apps/plugin-dialog");
    const path = await open({ multiple: false, directory: true, title });
    return typeof path === "string" ? path : null;
  },
  async watchGameFolder(path) {
    const { invoke } = await import("@tauri-apps/api/core");
    await invoke("watch_game_folder", { path });
  },
  async onWatchedGameFile(cb) {
    const { listen } = await import("@tauri-apps/api/event");
    return listen<string>("watched-game-file", (e) => cb(e.payload));
  },
  async listGameFiles(folder, recursive) {
    const { invoke } = await import("@tauri-apps/api/core");
    return invoke<string[]>("list_game_files", { path: folder, recursive });
  },
  async pickGameFiles() {
    return null;
  },
  async loadData(name) {
    const { invoke } = await import("@tauri-apps/api/core");
    return invoke<string | null>("load_data", { name });
  },
  async saveData(name, contents) {
    const { invoke } = await import("@tauri-apps/api/core");
    await invoke("save_data", { name, contents });
  },
  async readClipboard() {
    const { readText } = await import("@tauri-apps/plugin-clipboard-manager");
    return readText();
  },
  async writeClipboard(text) {
    const { writeText } = await import("@tauri-apps/plugin-clipboard-manager");
    await writeText(text);
  },
  async fetchText(url) {
    const { invoke } = await import("@tauri-apps/api/core");
    return invoke<string>("fetch_text", { url });
  },
  makeTransport: () => new TauriTransport(), // the Rust side runs local, custom and remote engines
  transportKind: () => "tauri",
  async openUrl(url) {
    const { openUrl } = await import("@tauri-apps/plugin-opener");
    await openUrl(url);
  },
  async openGameFile() {
    const { open } = await import("@tauri-apps/plugin-dialog");
    const { invoke } = await import("@tauri-apps/api/core");
    const path = await open({ multiple: false, directory: false, filters: GAME_FILTERS });
    if (!path || Array.isArray(path)) return null;
    const contents = await invoke<string>("read_game_file", { path });
    return { name: path.split(/[\\/]/).pop() ?? path, path, contents };
  },
  async readGameFile(path) {
    const { invoke } = await import("@tauri-apps/api/core");
    const contents = await invoke<string>("read_game_file", { path });
    return { name: path.split(/[\\/]/).pop() ?? path, path, contents };
  },
  async openThemeFile() {
    const { open } = await import("@tauri-apps/plugin-dialog");
    const filters = [{ name: "JSON, ZIP", extensions: THEME_EXTENSIONS }];
    const path = await open({ multiple: false, directory: false, filters });
    if (!path || Array.isArray(path)) return null;
    return { name: path.split(/[\\/]/).pop() ?? path, bytes: await readThemeFile(path) };
  },
  readThemeFile,
  async listThemeFiles() {
    const { invoke } = await import("@tauri-apps/api/core");
    return invoke("list_themes");
  },
  async takePendingOpenFile() {
    const { invoke } = await import("@tauri-apps/api/core");
    return invoke<string | null>("take_pending_open_file");
  },
  /** Taken from the app rather than the event, so that each file is opened once: here, or by the start of the app. */
  async onOpenGameFile(cb) {
    const { listen } = await import("@tauri-apps/api/event");
    const { invoke } = await import("@tauri-apps/api/core");
    return listen("open-game-file", async () => {
      for (let path; (path = await invoke<string | null>("take_pending_open_file"));) cb(path);
    });
  },
  async onFileDrop(cb) {
    const { getCurrentWebview } = await import("@tauri-apps/api/webview");
    const { invoke } = await import("@tauri-apps/api/core");
    return getCurrentWebview().onDragDropEvent(async (e) => {
      if (e.payload.type !== "drop" || !e.payload.paths.length) return;
      const path = e.payload.paths[0];
      const name = path.split(/[\\/]/).pop() ?? path;
      if (!/\.(sgf|gib|ngf)$/i.test(name)) return;
      cb({ name, path, contents: await invoke<string>("read_game_file", { path }) });
    });
  },
  async saveTextFile(contents, suggestedName, path, kind = SGF_FILE) {
    const { invoke } = await import("@tauri-apps/api/core");
    let target = path;
    if (!target) {
      const { save } = await import("@tauri-apps/plugin-dialog");
      target = await save({ defaultPath: suggestedName, filters: [{ name: kind.name, extensions: kind.extensions }] });
      if (!target) return null;
    }
    await invoke("write_text_file", { path: target, contents });
    return target;
  },
  async savePicture(png, suggestedName) {
    const { save } = await import("@tauri-apps/plugin-dialog");
    const { invoke } = await import("@tauri-apps/api/core");
    const target = await save({ defaultPath: suggestedName, filters: [{ name: "PNG", extensions: ["png"] }] });
    if (!target) return null;
    // the bytes as they are, and the path (which can have any character) in a header
    await invoke("write_binary_file", png, { headers: { "x-path": encodeURIComponent(target) } });
    return target;
  },
  async copyPicture(_png, pixels) {
    const { writeImage } = await import("@tauri-apps/plugin-clipboard-manager");
    const { Image } = await import("@tauri-apps/api/image");
    await writeImage(await Image.new(new Uint8Array(pixels.data.buffer), pixels.width, pixels.height));
  },
  async loadConfig() {
    const { invoke } = await import("@tauri-apps/api/core");
    return invoke<string | null>("load_config");
  },
  async keepUnreadableConfig() {
    const { invoke } = await import("@tauri-apps/api/core");
    return invoke<string>("keep_unreadable_config");
  },
  async showWarning(text) {
    const { message } = await import("@tauri-apps/plugin-dialog");
    await message(text, { title: "Katraineo", kind: "warning" });
  },
  async saveConfig(contents) {
    const { invoke } = await import("@tauri-apps/api/core");
    await invoke("save_config", { contents });
  },
  async saveAutosave(contents) {
    const { invoke } = await import("@tauri-apps/api/core");
    await invoke("save_autosave", { contents });
  },
  async loadAutosave() {
    const { invoke } = await import("@tauri-apps/api/core");
    return invoke<string | null>("load_autosave");
  },
  async clearAutosave() {
    const { invoke } = await import("@tauri-apps/api/core");
    await invoke("clear_autosave");
  },
  async setWindowTitle(title) {
    const { getCurrentWindow } = await import("@tauri-apps/api/window");
    await getCurrentWindow().setTitle(title);
  },
  fullscreen: {
    async isOn() {
      const { getCurrentWindow } = await import("@tauri-apps/api/window");
      return getCurrentWindow().isFullscreen();
    },
    async set(on) {
      const { getCurrentWindow } = await import("@tauri-apps/api/window");
      await getCurrentWindow().setFullscreen(on);
    },
  },
  async onCloseRequested(cb) {
    const { getCurrentWindow } = await import("@tauri-apps/api/window");
    return getCurrentWindow().onCloseRequested((e) => {
      if (cb()) e.preventDefault();
    });
  },
  async closeWindow() {
    const { getCurrentWindow } = await import("@tauri-apps/api/window");
    await getCurrentWindow().destroy();
  },
  async appVersion() {
    const { getVersion } = await import("@tauri-apps/api/app");
    return getVersion();
  },
  async checkForUpdate() {
    const { invoke } = await import("@tauri-apps/api/core");
    const info = await invoke<{ version: string; current_version: string; notes: string | null } | null>(
      "update_check",
    );
    return info && { version: info.version, currentVersion: info.current_version, notes: info.notes };
  },
  async installUpdate(onProgress) {
    const { invoke } = await import("@tauri-apps/api/core");
    const { listen } = await import("@tauri-apps/api/event");
    const stop = await listen<UpdateProgress>("update-progress", (e) => onProgress(e.payload));
    try {
      await invoke("update_install");
    } finally {
      stop();
    }
  },
};

// ---------------------------------------------------------------- Browser (development)
/**
 * Talks to scripts/engine-bridge.mjs, a tiny local server that runs KataGo for browser-based UI work.
 * Without a bridge the app still runs; the engine simply reports that it is not available.
 */
class HttpBridgeTransport implements EngineTransport {
  private handlers: Handlers | null = null;
  private source: EventSource | null = null;
  private base: string | null = null;
  private token = "";
  constructor(bridge: string | null) {
    if (bridge) {
      const url = new URL(bridge);
      this.token = url.searchParams.get("token") ?? "";
      this.base = url.origin;
    }
  }

  private url(path: string, extra = "") {
    return `${this.base}${path}?token=${encodeURIComponent(this.token)}${extra}`;
  }

  setHandlers(h: Handlers) {
    this.handlers = h;
  }

  async start(settings: EngineSettings) {
    if (!this.base) throw new Error(t("engine:browser"));
    this.source?.close();
    const res = await fetch(this.url("/start"), { method: "POST", body: JSON.stringify(settings) });
    if (!res.ok) throw new Error(await res.text());
    const { generation } = (await res.json()) as { generation: number };
    this.source = new EventSource(this.url("/events", `&generation=${generation}`));
    this.source.addEventListener("stdout", (e) => this.handlers?.onStdout((e as MessageEvent).data));
    this.source.addEventListener("stderr", (e) => this.handlers?.onStderr((e as MessageEvent).data));
    this.source.addEventListener("exit", (e) => {
      this.source?.close();
      this.handlers?.onExit(Number((e as MessageEvent).data));
    });
  }

  async send(line: string) {
    await fetch(this.url("/send"), { method: "POST", body: line });
  }

  async stop() {
    this.source?.close();
    this.source = null;
    if (this.base) await fetch(this.url("/stop"), { method: "POST" }).catch(() => {});
  }
}

/** A remote KataGo analysis engine over a WebSocket, straight from the browser (development builds). */
class WebSocketTransport implements EngineTransport {
  private handlers: Handlers | null = null;
  private ws: WebSocket | null = null;

  setHandlers(h: Handlers) {
    this.handlers = h;
  }

  start(settings: EngineSettings) {
    this.ws?.close();
    const url = (settings.remote_url ?? "").trim();
    return new Promise<{ ready: boolean }>((resolve, reject) => {
      const ws = new WebSocket(url);
      let open = false;
      ws.onopen = () => {
        open = true;
        this.handlers?.onStderr(`Connected to remote KataGo at ${url}`);
        resolve({ ready: true });
      };
      ws.onmessage = async (e) => {
        const text = typeof e.data === "string" ? e.data : await new Response(e.data as Blob).text();
        for (const line of text.split(/\r?\n/)) if (line.trim()) this.handlers?.onStdout(line);
      };
      ws.onclose = (e) => {
        if (this.ws !== ws) return;
        this.ws = null;
        if (!open) return reject(new Error(e.reason || `connection failed (${e.code})`));
        this.handlers?.onStderr(`Remote KataGo disconnected: ${e.reason || "closed by remote"}`);
        this.handlers?.onExit(null);
      };
      this.ws = ws;
    });
  }

  async send(line: string) {
    if (this.ws?.readyState !== WebSocket.OPEN) throw new Error("Remote KataGo is disconnected");
    this.ws.send(line);
  }

  async stop() {
    const ws = this.ws;
    this.ws = null;
    ws?.close();
  }
}

/** Download a file (a browser's way to save one). */
function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const browserPlatform: Platform = {
  isDesktop: false,
  isMobile: false,
  async listModels() {
    return [];
  },
  async resolveModelEndpoint() {
    throw new Error("Model downloads need the desktop app");
  },
  async downloadModel() {
    throw new Error("Model downloads need the desktop app");
  },
  async cancelModelDownload() {},
  async onDownloadProgress() {
    return () => {};
  },
  async katagoBuilds() {
    return [];
  },
  async downloadKatago() {
    throw new Error("KataGo downloads need the desktop app");
  },
  async downloadedKatago() {
    return null;
  },
  async onKatagoDownloadProgress() {
    return () => {};
  },
  async pickFile() {
    return null;
  },
  async pickFolder() {
    return null;
  },
  async watchGameFolder() {},
  async onWatchedGameFile() {
    return () => {};
  },
  async listGameFiles() {
    throw new Error("Reading folders by path needs the desktop app");
  },
  pickGameFiles() {
    return new Promise((resolve) => {
      const input = document.createElement("input");
      input.type = "file";
      input.webkitdirectory = true;
      input.onchange = async () => {
        const files = [...(input.files ?? [])].filter((f) => /\.(sgf|gib|ngf)$/i.test(f.name));
        resolve(
          await Promise.all(
            files.map(async (f) => ({ name: f.webkitRelativePath || f.name, path: null, contents: await f.text() })),
          ),
        );
      };
      input.oncancel = () => resolve(null);
      input.click();
    });
  },
  async loadData(name) {
    try {
      return localStorage.getItem(`katraineo-${name}`);
    } catch {
      return null;
    }
  },
  async saveData(name, contents) {
    localStorage.setItem(`katraineo-${name}`, contents);
  },
  async readClipboard() {
    return navigator.clipboard.readText();
  },
  async writeClipboard(text) {
    await navigator.clipboard.writeText(text);
  },
  async fetchText(url) {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`${url} returned ${res.status}`);
    return res.text();
  },
  makeTransport: (settings) =>
    resolveEngineBackend(settings) === "remote"
      ? new WebSocketTransport()
      : new HttpBridgeTransport(new URLSearchParams(window.location.search).get("bridge")),
  transportKind: (settings) => (resolveEngineBackend(settings) === "remote" ? "websocket" : "bridge"),
  remoteEngineOnly: () => !new URLSearchParams(window.location.search).get("bridge"),
  async openUrl(url) {
    window.open(url, "_blank", "noopener");
  },
  openGameFile() {
    return new Promise((resolve) => {
      const input = document.createElement("input");
      input.type = "file";
      input.accept = ".sgf,.gib,.ngf";
      input.onchange = async () => {
        const file = input.files?.[0];
        if (!file) return resolve(null);
        resolve({ name: file.name, path: null, contents: await file.text() });
      };
      input.click();
    });
  },
  openThemeFile() {
    return new Promise((resolve) => {
      const input = document.createElement("input");
      input.type = "file";
      input.accept = THEME_EXTENSIONS.map((e) => `.${e}`).join(",");
      input.onchange = async () => {
        const file = input.files?.[0];
        resolve(file ? { name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) } : null);
      };
      input.oncancel = () => resolve(null);
      input.click();
    });
  },
  async readGameFile() {
    throw new Error("Opening files by path needs the desktop app");
  },
  async takePendingOpenFile() {
    return null;
  },
  async onOpenGameFile() {
    return () => {};
  },
  async onFileDrop(cb) {
    const over = (e: DragEvent) => e.preventDefault();
    const drop = async (e: DragEvent) => {
      e.preventDefault();
      const file = e.dataTransfer?.files[0];
      if (file) cb({ name: file.name, path: null, contents: await file.text() });
    };
    window.addEventListener("dragover", over);
    window.addEventListener("drop", drop);
    return () => {
      window.removeEventListener("dragover", over);
      window.removeEventListener("drop", drop);
    };
  },
  async saveTextFile(contents, suggestedName, _path, kind = SGF_FILE) {
    download(new Blob([contents], { type: kind.mime }), suggestedName);
    return suggestedName;
  },
  async savePicture(png, suggestedName) {
    download(new Blob([png.slice()], { type: "image/png" }), suggestedName);
    return suggestedName;
  },
  async copyPicture(png) {
    await navigator.clipboard.write([
      new ClipboardItem({ "image/png": new Blob([png.slice()], { type: "image/png" }) }),
    ]);
  },
  linkedEngine() {
    const url = new URLSearchParams(window.location.search).get("engine")?.trim() ?? "";
    return /^wss?:\/\/\S+$/i.test(url) ? url : null;
  },
  async loadConfig() {
    try {
      return localStorage.getItem("katrain-config");
    } catch {
      return null;
    }
  },
  async keepUnreadableConfig() {
    const key = "katrain-config.broken";
    localStorage.setItem(key, localStorage.getItem("katrain-config") ?? "");
    localStorage.removeItem("katrain-config");
    return `localStorage "${key}"`;
  },
  async showWarning(text) {
    window.alert(text);
  },
  async saveConfig(contents) {
    try {
      localStorage.setItem("katrain-config", contents);
    } catch {
      /* storage unavailable */
    }
  },
  async saveAutosave(contents) {
    try {
      localStorage.setItem("katraineo-autosave", contents);
    } catch {
      /* storage unavailable */
    }
  },
  async loadAutosave() {
    try {
      return localStorage.getItem("katraineo-autosave");
    } catch {
      return null;
    }
  },
  async clearAutosave() {
    try {
      localStorage.removeItem("katraineo-autosave");
    } catch {
      /* storage unavailable */
    }
  },
  async setWindowTitle(title) {
    if (typeof document !== "undefined") document.title = title;
  },
  fullscreen:
    typeof document !== "undefined" && document.fullscreenEnabled
      ? {
          isOn: async () => !!document.fullscreenElement,
          async set(on) {
            if (on) await document.documentElement.requestFullscreen();
            else if (document.fullscreenElement) await document.exitFullscreen();
          },
        }
      : undefined,
  async onCloseRequested(cb) {
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (cb()) e.preventDefault();
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  },
  async closeWindow() {
    window.close();
  },
  async appVersion() {
    return VERSION;
  },
  async checkForUpdate() {
    return null; // a browser always loads the current version
  },
  async installUpdate() {
    throw new Error("Updates need the desktop app");
  },
};

// ---------------------------------------------------------------- Phones and tablets
/**
 * Let the user choose files in the system's file picker, as the page's own file input. No `accept` list: the Android
 * webview turns the extensions it knows no MIME type for (.sgf, .gib, .ngf) into none, and fails.
 */
function pickDocuments(multiple: boolean): Promise<File[] | null> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.multiple = multiple;
    input.onchange = () => resolve([...(input.files ?? [])]);
    input.oncancel = () => resolve(null);
    input.click();
  });
}

/** Read a picked game record, with the encoding detection of the desktop app (GIB files, for one, are not UTF-8). */
async function readDocument(file: File): Promise<OpenedFile> {
  const { invoke } = await import("@tauri-apps/api/core");
  const contents = await invoke<string>("decode_game_data", new Uint8Array(await file.arrayBuffer()), {
    headers: { "x-file-name": encodeURIComponent(file.name) },
  });
  return { name: file.name, path: null, contents };
}

const isGameRecord = (name: string) => /\.(sgf|gib|ngf)$/i.test(name);

const mobilePlatform: Platform = {
  ...tauriPlatform,
  // (the save dialog of a phone gives no path to write to, and its clipboard takes text)
  savePicture: undefined,
  copyPicture: undefined,
  fullscreen: undefined,
  isDesktop: false,
  isMobile: true,
  remoteEngineOnly: () => true,
  // KataGo, its models and the app's updates (from the app store) are not this app's business
  contribute: undefined,
  listModels: browserPlatform.listModels,
  resolveModelEndpoint: browserPlatform.resolveModelEndpoint,
  downloadModel: browserPlatform.downloadModel,
  cancelModelDownload: browserPlatform.cancelModelDownload,
  onDownloadProgress: browserPlatform.onDownloadProgress,
  katagoBuilds: browserPlatform.katagoBuilds,
  downloadKatago: browserPlatform.downloadKatago,
  downloadedKatago: browserPlatform.downloadedKatago,
  onKatagoDownloadProgress: browserPlatform.onKatagoDownloadProgress,
  checkForUpdate: browserPlatform.checkForUpdate,
  installUpdate: browserPlatform.installUpdate,
  // no paths and no folders
  pickFile: browserPlatform.pickFile,
  pickFolder: browserPlatform.pickFolder,
  watchGameFolder: browserPlatform.watchGameFolder,
  onWatchedGameFile: browserPlatform.onWatchedGameFile,
  listGameFiles: browserPlatform.listGameFiles,
  /** Taken from the app rather than the event, so that only one of this and the start of the app gets it. */
  async onOpenGameFile(cb) {
    const { listen } = await import("@tauri-apps/api/event");
    return listen("open-game-file", async () => {
      for (let uri; (uri = await tauriPlatform.takePendingOpenFile());) cb(uri);
    });
  },
  /** A game record that another app opened or shared with this one, by its URI: a copy, with no path to save to. */
  async readGameFile(uri) {
    const { invoke } = await import("@tauri-apps/api/core");
    return { ...(await invoke<{ name: string; contents: string }>("read_document", { uri })), path: null };
  },
  async onFileDrop() {
    return () => {};
  },
  async pickGameFiles() {
    // the system picker chooses files, not folders
    const files = await pickDocuments(true);
    return files && Promise.all(files.filter((f) => isGameRecord(f.name)).map(readDocument));
  },
  async openGameFile() {
    const [file] = (await pickDocuments(false)) ?? [];
    return file ? readDocument(file) : null;
  },
  async openThemeFile() {
    const [file] = (await pickDocuments(false)) ?? [];
    return file ? { name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) } : null;
  },
  // the app's data folder is out of the user's reach
  listThemeFiles: undefined,
  readThemeFile: undefined,
  /**
   * The share sheet where there is one (iOS: AirDrop, messages, Save to Files), otherwise the system's save dialog
   * (Android: a folder on the device, Google Drive, …).
   */
  async saveTextFile(contents, suggestedName, _path, kind = SGF_FILE) {
    const file = new File([contents], suggestedName, { type: kind.mime });
    if (navigator.canShare?.({ files: [file] })) {
      try {
        await navigator.share({ files: [file] });
        return suggestedName;
      } catch (e) {
        if (e instanceof DOMException && e.name === "AbortError") return null;
        // sharing is not allowed here after all: save instead
      }
    }
    const { save } = await import("@tauri-apps/plugin-dialog");
    const { invoke } = await import("@tauri-apps/api/core");
    // a MIME type, which Android's save dialog takes (it knows no extension .sgf)
    const uri = await save({
      defaultPath: suggestedName,
      filters: [{ name: kind.name, extensions: [kind.mime] }],
    });
    if (!uri) return null;
    await invoke("write_document", { uri, contents });
    return suggestedName;
  },
  /** Android's share sheet, which its webview does not have (on iOS, saving shows it). */
  shareTextFile:
    typeof navigator !== "undefined" && /Android/i.test(navigator.userAgent)
      ? async (contents, name) => {
          const { invoke } = await import("@tauri-apps/api/core");
          await invoke("share_document", { name, contents });
        }
      : undefined,
  async setWindowTitle(title) {
    document.title = title;
  },
  // the system ends an app in the background without asking; the autosave keeps the game
  async onCloseRequested() {
    return () => {};
  },
};

export const platform: Platform = !isTauri
  ? browserPlatform
  : isMobileDevice(navigator.userAgent, navigator.maxTouchPoints)
    ? mobilePlatform
    : tauriPlatform;
