# Katraineo

**A modern, lightweight native desktop app for analyzing Go / Baduk / Weiqi games and training with KataGo.**

[![Latest Release](https://img.shields.io/github/v/release/yongjer/katraineo)](https://github.com/yongjer/katraineo/releases/latest)
[![Build & E2E](https://github.com/yongjer/katraineo/actions/workflows/tauri.yml/badge.svg?branch=main)](https://github.com/yongjer/katraineo/actions/workflows/tauri.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

![Katraineo analyzing game 4 of AlphaGo vs Lee Sedol at White 78, with Fan Hui's commentary](docs/screenshot.png)

> **Using an AI agent (Codex, Claude Code, Antigravity, etc.)?** Copy and paste this prompt into your agent:

```text
Set up Katraineo (https://github.com/yongjer/katraineo) for my OS and architecture:
- To install the desktop app, download the matching installer from https://github.com/yongjer/katraineo/releases/latest (macOS, Apple Silicon only: aarch64 DMG or katraineo.rb Homebrew Cask with --no-quarantine; Windows: x64-setup.exe / .msi or katraineo.json Scoop manifest; Linux: .deb or .AppImage).
- To build or develop from source, clone the repo, run `npm ci && npm run fetch:resources` (plus `scripts/build-katago-macos.sh` on macOS), and verify with `npm run typecheck && npm run lint && npm test`.
- If KataGo fails to start on my GPU, configure KataGo's CPU (Eigen) build or help me connect a remote WebSocket KataGo engine.
```

## Highlights

* **Fast, native desktop experience** — Built with [Tauri v2](https://v2.tauri.app/) (Rust), React, and TypeScript with crisp SVG board rendering, native file dialogs, OS file associations (`.sgf`, `.gib`, `.ngf`), single-instance file handoff, remembered window layout, and a *Recent Files* menu.
* **Ready out of the box — local, remote, or CPU** — Bundles KataGo (`Metal` on Apple Silicon, `OpenCL` on Windows/Linux) with the `b10c384h6nbt` transformer model, connects to remote WebSocket KataGo servers with automatic reconnect & query resumption, supports custom SSH commands, and offers a one-click CPU (Eigen) fallback download on Windows and Linux.
* **Built-in model manager & signed auto-updates** — Download human-like, medium/large transformer (`b10c512`, `b11c768`), and latest/strongest distributed models right inside the app (with progress and cancellation), and stay up to date via signed in-app updates.
* **Safe editing workflow** — Protects unsaved games, notes, and branches before a tab or the window is closed, automatically saves recovery snapshots of every open game on disk, and writes files atomically with full charset detection.
* **Focused Go training & deep analysis** — Instant point-loss feedback dots, teaching mode with automatic mistake undo, calibrated & human-like AI opponents, performance reports by game phase, tsumego frames, region-of-interest search, and insert mode.
* **Compare with human players** — With KataGo's human-like model, see what players of your rank (20k to 9d) would play next to what KataGo finds best, on the board and in the *Human* tab, and learn whether a mistake is one most players of the rank make or a rare blunder.
* **Train on your own mistakes** — The *Mistake deck* turns the positions where you lost the most points into problems: find a better move than in the game, with KataGo's hints hidden until KataGo has judged your move. Positions you solve come back after longer and longer intervals, those you miss come back soon (spaced repetition), and *Analyze a folder of games* adds the mistakes of your own games by itself.
* **Many games at once** — Each open game has a tab of its own and keeps being analyzed in the background. *Analyze a folder of games* analyzes a whole folder of game records (Fox, Tygem, OGS downloads, your own SGFs) behind the game you are looking at, and *Progress* follows your accuracy and the points you lose in the opening, midgame and endgame over all of them.
* **Agent & automation friendly** — Ships with a UI-free TypeScript core (`src/core/`), a local browser engine bridge (`scripts/engine-bridge.mjs`), single-instance CLI file opening, WebDriver E2E harness, and semantic ARIA roles for AI coding and browser/desktop agents.
* **Broad format & language support** — Reads and writes `.sgf` (including saved `KT` analysis caches), `.gib`, and `.ngf` files, imports games via drag-and-drop, the clipboard, or a link (OGS games and reviews open straight from their page's address), offers new records in a watched folder (Fox, Tygem) with one click, and ships with 11 UI languages.

## Table of Contents

- [Installation](#install)
- [Configuring KataGo](#kata)
- [Play & Train Against AI](#ai)
- [Analysis Tools](#analysis)
- [Keyboard and Mouse Shortcuts](#keyboard)
- [For Agentic AI Users & Automation](#agentic)
- [FAQ](#faq)
- [Development & Credits](#credits)

## <a name="install"></a> Installation

Download installers for Windows, macOS (Apple Silicon), and Linux from the
[latest release](https://github.com/yongjer/katraineo/releases/latest). Katraineo checks for updates on startup and
installs verified updates from the menu (*Check for Updates*). Development test builds are also published on the
[`tauri-nightly` prerelease](https://github.com/yongjer/katraineo/releases/tag/tauri-nightly).

* **macOS**:
  * Download `_aarch64.dmg` and drag Katraineo to Applications, or install via the `katraineo.rb` Homebrew Cask attached
    to each release (`--no-quarantine` skips manual Gatekeeper steps).
  * Only Macs with Apple Silicon and macOS 15 (Sequoia) or later are supported: the bundled KataGo needs them. v2.1.0
    is the last release with an Intel (`_x64.dmg`) build.
  * Because releases are not signed with a paid Apple Developer certificate, macOS blocks the DMG build on first launch:
    open *System Settings → Privacy & Security*, click *Open Anyway*, and confirm (on macOS 14 or earlier, right-click
    → *Open* in Finder also works). If macOS reports the app as damaged, run
    `xattr -dr com.apple.quarantine /Applications/Katraineo.app` in Terminal.
* **Windows**:
  * Run the `-setup.exe` (NSIS) or `.msi` installer, or install via the `katraineo.json` Scoop manifest attached to each
    release.
  * SmartScreen may warn about an unknown publisher; choose *More info → Run anyway*.
* **Linux**:
  * Install the `.deb` package, or make the `.AppImage` executable and run it (AppImage requires FUSE: on
    Ubuntu/Debian, `sudo apt install libfuse2t64`, or `libfuse2` on older releases).
* **Web version (tablets and phones)**:
  * `npm run build:web` builds Katraineo as a web page in `dist-web/` (each CI run also keeps it as the
    `katraineo-web` artifact). Serve that folder from any web server; on an iPad or Android tablet, *Add to Home
    Screen* makes it an app of its own.
  * In a browser Katraineo cannot run KataGo itself: it connects to a KataGo analysis engine served over a WebSocket,
    set under *General & Engine Settings → Remote engine*, or given in the page's address:
    `https://your-server/katraineo/?engine=wss://your-katago-server`.
  * The layout follows the size of the screen, and on a touch screen the first tap on a point shows the stone (or the
    variation of a top move) and a second tap plays it (*Tap twice to play on touch screens* in the settings).

## <a name="kata"></a> Configuring KataGo

Katraineo ships with KataGo and the `b10c384h6nbt` transformer model, using **Metal** on Apple Silicon Macs (macOS 15+)
and **OpenCL** on Windows and Linux.

Open *General & Engine Settings* (<kbd>F8</kbd>) to pick your engine backend:

* **Local engine**: Select a custom KataGo executable or config file with the native *Browse…* picker, or open
  *Download Models* to fetch the human-like model, medium/large transformer models (`b10c512`, `b11c768`), and the
  latest/strongest distributed models from `katagotraining.org`.
  * **No compatible GPU?** On Windows and Linux, click *Download CPU (Eigen) KataGo* in the Local engine tab to install
    and switch to KataGo's CPU build automatically.
  * For specialized accelerators (NVIDIA CUDA / TensorRT, AMD ROCm, Intel ONNX / DirectML), download a build from
    [KataGo releases](https://github.com/lightvector/KataGo/releases) and select it with *Browse…*.
* **Remote engine**: Enter a `ws://` or `wss://` URL to a remote KataGo analysis WebSocket server. Katraineo
  automatically reconnects on disconnects and resumes pending queries.
* **Custom command**: Provide a full command line to launch KataGo's analysis engine (for example, over `ssh`).

Katraineo speaks KataGo's **analysis engine** JSON protocol (not GTP). See [ENGINE.md](ENGINE.md) for troubleshooting
tips if KataGo fails to start.

## <a name="ai"></a> Play & Train Against AI

* Choose players at the top of the side panel or in *New Game* (<kbd>Ctrl</kbd>+<kbd>N</kbd>).
* In **Teaching** mode, Katraineo evaluates each move and automatically undoes major blunders so you can retry with
  immediate territory-loss feedback.
* Against AI, *Undo* reverts both the AI's reply and your last move.
* In Play mode, configure main time, byo-yomi, and minimum thinking time under *Timer Settings* (<kbd>F5</kbd>).

### Instant feedback dots

Coloured dots on recent moves visualize point loss at a glance:

* **Colour** shows the size of the mistake according to KataGo.
* **Size** shows whether the mistake was actually punished on the board (largest when fully punished, smallest when it
  had no score impact).

You can customize thresholds, colours (including a colourblind-friendly palette), and SGF feedback output under
*General & Engine Settings* (<kbd>F8</kbd>).

### AI opponents

Calibrated opponents sit at the top of *AI Settings* (<kbd>F7</kbd>) with an estimated rank readout:

* **Recommended for training**:
  * **KataGo** — Full-strength analysis engine.
  * **Calibrated Rank** — Balanced strength scaling from DDK to dan without artificial endgame collapses.
  * **Simple Style** — Prefers moves that settle territory cleanly.
  * **Human-like** & **Historical Pro** — Powered by KataGo's human-trained network to imitate a target rank or pro era
    (download the *Human-like model* in *Download Models*).
* **Classic & experimental styles**: **Score Loss**, **Policy**, **Policy Weighted**, **Blinded Policy**, **Local
  Style**, **Tenuki Style**, **Influential Style**, **Territorial Style**, **KataJigo**, and **KataAntiMirror**.

## <a name="analysis"></a> Analysis Tools

| Key | Description | Details |
| --- | --- | --- |
| <kbd>Tab</kbd> | Toggle Play / Analysis mode | Suspends AI turns, teaching undo, and clocks in Analysis mode. Overlay toggles are saved independently per mode. |

Top-bar board overlays:

| Key | Overlay | Details |
| --- | --- | --- |
| <kbd>q</kbd> | Next moves | Show existing child moves in the game tree. |
| <kbd>w</kbd> | Show dots | Point-loss evaluation dots on recent moves. |
| <kbd>e</kbd> | Top moves | KataGo's top candidates coloured by point loss. Hover any candidate to preview its principal variation (PV). |
| <kbd>r</kbd> | Policy moves | Raw policy-network intuition without search reading. |
| <kbd>t</kbd> | Expected territory | Expected ownership map for each intersection. |
| <kbd>y</kbd> | Human moves | What players of the rank chosen in the *Human* tab would play, in percent (needs the human-like model). |

Deep analysis & study actions (*Analysis Options*):

| Key | Action | Details |
| --- | --- | --- |
| <kbd>a</kbd> | Deeper analysis | Re-evaluate the current position with additional visits. |
| <kbd>s</kbd> | Equalize visits | Bring all displayed candidate moves up to the top move's visit count. |
| <kbd>d</kbd> | Analyze all moves | Sweep every legal intersection using fast visits. |
| <kbd>f</kbd> | Find alternatives | Search again while excluding current top candidates. |
| <kbd>g</kbd> | Area of interest | Drag a box to restrict search to a local area (click a single point to clear). |
| <kbd>h</kbd> | Reset analysis | Discard refined results and re-run a normal query. |
| <kbd>i</kbd> | Insert mode | Insert an exchange into the middle of a branch and replay the following moves. |
| <kbd>l</kbd> | Play out the game | Let AI play to the end as a collapsed branch. |
| <kbd>Space</kbd> | Continuous analysis | Ponder the current position continuously while idle. |
| <kbd>Enter</kbd> | AI move | Play one AI move for the current turn regardless of player settings. |
| <kbd>F2</kbd> | Deeper full game analysis | Re-analyze the whole game, a move range, or mistakes only at higher visits. |
| <kbd>F3</kbd> | Performance report | Accuracy, mean point loss, AI agreement, and mistake histogram by phase (opening / midgame / endgame). |
| <kbd>u</kbd> | Edit position | Add or remove stones (SGF `AB`/`AW`/`AE`), set who plays next, and mark points with triangles, squares, circles, crosses and labels. Set up a problem on an empty board, or change a position in the middle of a game: the stones go into a new node after the move. |
| <kbd>F10</kbd> | Tsumego frame | Surround a corner/side life-and-death position with a balanced frame for accurate local reading. |
| <kbd>Escape</kbd> | Stop all analysis | Cancel queued and continuous analysis. |

## <a name="keyboard"></a> Keyboard and Mouse Shortcuts

| Key / Action | Description |
| --- | --- |
| <kbd>`</kbd> / <kbd>~</kbd> / <kbd>F12</kbd> | Focus mode: hide the side panels, then everything but the board, then show all again |
| <kbd>k</kbd> | Toggle board coordinates |
| <kbd>m</kbd> | Toggle move numbers |
| <kbd>p</kbd> | Pass |
| <kbd>Pause</kbd> | Pause / resume clock |
| <kbd>←</kbd> / <kbd>z</kbd> | Undo move (<kbd>Shift</kbd>: 10 moves, <kbd>Ctrl</kbd>: start of game) |
| <kbd>→</kbd> / <kbd>x</kbd> | Redo move (<kbd>Shift</kbd>: 10 moves, <kbd>Ctrl</kbd>: end of game) |
| <kbd>↑</kbd> / <kbd>↓</kbd> | Switch branch |
| <kbd>Home</kbd> / <kbd>End</kbd> | Jump to start / end of game |
| <kbd>PageUp</kbd> | Promote current branch to main branch |
| <kbd>Ctrl</kbd> + <kbd>Delete</kbd> | Delete current node |
| <kbd>c</kbd> | Collapse / expand branch to previous fork |
| <kbd>b</kbd> | Jump back to previous branch point (<kbd>Shift</kbd>: back to main branch) |
| <kbd>n</kbd> | Jump to one move before the next human mistake (<kbd>Shift</kbd>: previous mistake) |
| Scroll over board | Step forward / backward |
| Hover a top move or next move | Preview its principal variation; scroll (mouse wheel or touchpad) or <kbd>,</kbd> / <kbd>.</kbd> to show fewer or more of its moves |
| <kbd>Shift</kbd> + click / middle-click a top move | Add its principal variation, as far as it is shown, to the move tree |
| Right-click a top move | Add its variation (as shown, or all of it) to the move tree, or play the move |
| Editing the position (<kbd>u</kbd>) | Click puts the tool's stone or mark on a point (again: takes it off); right-click puts the other color, or erases the mark; <kbd>1</kbd>–<kbd>9</kbd> choose the tool; <kbd>Esc</kbd> is done |
| Right-click in move tree | Delete, promote to main branch, collapse, or prune |
| Double-click / drop a file | Open `.sgf`, `.gib`, or `.ngf` game records directly in Katraineo |
| <kbd>Ctrl</kbd> + <kbd>v</kbd> | Import an SGF from the clipboard, or the game behind a link on it: an SGF file, or a game or review on OGS (`online-go.com/game/…`) |
| <kbd>Ctrl</kbd> + <kbd>Shift</kbd> + <kbd>v</kbd> | Open a game from a link (OGS game or review, or an SGF file) |
| <kbd>Ctrl</kbd> + <kbd>c</kbd> | Copy the current game as SGF to the clipboard |
| <kbd>Ctrl</kbd> + <kbd>t</kbd> | New game in a new tab (with the settings of the last one) |
| <kbd>Ctrl</kbd> + <kbd>w</kbd> / middle-click a tab | Close the tab (asks first when the game has unsaved changes) |
| <kbd>Ctrl</kbd> + <kbd>Tab</kbd> / <kbd>Ctrl</kbd> + <kbd>PageDown</kbd> | Next tab (<kbd>Shift</kbd> or <kbd>PageUp</kbd>: previous tab) |

On macOS, <kbd>Cmd</kbd> works wherever this table lists <kbd>Ctrl</kbd>.

Every keyboard shortcut can be changed under *Keyboard Shortcuts* in the main menu (<kbd>Ctrl</kbd> + <kbd>/</kbd>):
give an action more keys, remove them, or reset them. A key given to one action is taken from any other that had it.
The UI theme (KaTrain's dark blue, light, or the system's), the board (classic, wood grain, light wood, gray) and the
stones (classic, slate and shell, flat) are under *Appearance* in *General & Engine Settings* (<kbd>F8</kbd>).

## <a name="agentic"></a> For Agentic AI Users & Automation

Katraineo is structured so AI coding agents, browser agents, and automated Go workflows can use, test, and extend it
reliably without brittle workarounds:

* **Open games from the CLI (single-instance handoff)**: Pass any `.sgf`, `.gib`, or `.ngf` file path directly to the
  `katraineo` executable (`katraineo path/to/game.sgf`). If Katraineo is already running, the existing window focuses
  and loads the game instead of spawning a duplicate KataGo process.
* **Headless TypeScript core (`src/core/`)**: All Go rules, SGF/GIB/NGF parsing and serialization (`sgf.ts`), game tree
  & analysis bookkeeping (`game.ts`, `gameNode.ts`), KataGo JSON-lines client (`engine.ts`), AI strategies (`ai.ts`),
  performance reports (`report.ts`), and tsumego framing (`tsumego.ts`) have zero UI or Tauri dependencies. Plug in any
  `EngineTransport` (such as Node `child_process` or WebSocket) for scripted batch review or custom AI agents.
* **Browser-agent mode (Playwright / CDP)**: Run the full React UI in any standard browser with a real local KataGo
  process via the token-authenticated localhost bridge (or connect directly to a remote `ws://`/`wss://` KataGo server):
  ```sh
  npm run dev
  node scripts/engine-bridge.mjs   # listens on 127.0.0.1:8765 and prints the tokenized URL
  ```
* **Native desktop WebDriver automation**: `e2e/smoke.mjs` and `e2e/webdriver.mjs` drive the installed desktop app
  through `tauri-driver` + `WebKitWebDriver` (Linux) and `msedgedriver` + WebView2 (Windows). Interactive controls expose
  semantic ARIA roles and labels (`role="tablist"`, `role="tree"`, `role="dialog"`, `aria-label` on menus and inputs).
* **Fast non-interactive setup & verification (for coding agents)**:
  ```sh
  npm ci && npm run fetch:resources
  npm run typecheck && npm run lint && npm run format:check && npm test
  cargo fmt --manifest-path src-tauri/Cargo.toml --check
  cargo test --manifest-path src-tauri/Cargo.toml
  cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings
  ```
  Real-engine end-to-end tests can also be run headlessly with `KATAGO_E2E=1 npx vitest run tests-ts/engine.e2e.test.ts tests-ts/selfplay.e2e.test.ts`.

## <a name="faq"></a> FAQ

* **Analysis feels slow — how can I speed it up?**
  * Lower *Maximum visits* or *Maximum time* under *General & Engine Settings* (<kbd>F8</kbd>).
* **KataGo crashes with out-of-memory or GPU errors — what should I do?**
  * On Windows and Linux, click *Download CPU (Eigen) KataGo* under *General & Engine Settings* (<kbd>F8</kbd>) to run
    without a GPU, or lower `nnMaxBatchSize` in your KataGo config file.
  * Check *KataGo log* in the main menu for exact engine diagnostics, and see [ENGINE.md](ENGINE.md).

## <a name="credits"></a> Development & Credits

See [DEVELOPMENT.md](DEVELOPMENT.md) for architecture details, local setup (`npm run fetch:resources`), testing, and
release workflows.

Katraineo is built on the Go training design, AI strategy calibrations, and community translations originally created for
[KaTrain](https://github.com/sanderland/katrain) by [Sander Land](https://github.com/sanderland/) and its
[contributors](CONTRIBUTIONS.md), and is powered by [KataGo](https://github.com/lightvector/KataGo) by David Wu
(`lightvector`).
