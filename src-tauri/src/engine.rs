//! Owns the KataGo analysis engine: a local process, or a WebSocket connection to a remote KataGo analysis
//! engine. The frontend (src/core/engine.ts) does all query bookkeeping, including reconnecting to a remote
//! engine; this module only spawns the process or opens the socket, forwards query lines, and streams the
//! response lines back as events. Phones and tablets only connect to a remote engine.

#[cfg(desktop)]
use std::io::{BufRead, BufReader, Write};
#[cfg(desktop)]
use std::path::{Path, PathBuf};
#[cfg(desktop)]
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
#[cfg(desktop)]
use std::thread;
use std::time::Duration;

use futures_util::{SinkExt, StreamExt};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, State};
use tokio::sync::mpsc;
use tokio_tungstenite::tungstenite::Message;

#[cfg(desktop)]
use crate::{appimage, docker, models, paths};

#[derive(Default)]
pub struct EngineState {
    running: Mutex<Option<Running>>,
    generation: AtomicU64,
}

enum Running {
    #[cfg(desktop)]
    Process {
        child: Child,
        stdin: ChildStdin,
        container: Option<docker::Container>,
    },
    Remote {
        sender: mpsc::UnboundedSender<String>,
        reader: tauri::async_runtime::JoinHandle<()>,
    },
}

/// Subset of the `engine` config section the backend needs to build the command line.
#[derive(Debug, Deserialize)]
#[serde(default)]
#[cfg_attr(mobile, allow(dead_code))]
pub struct EngineLaunch {
    pub backend: String,
    pub katago: String,
    pub altcommand: String,
    pub remote_url: String,
    pub model: String,
    pub humanlike_model: String,
    pub config: String,
}

impl Default for EngineLaunch {
    fn default() -> Self {
        Self {
            backend: String::new(),
            katago: String::new(),
            altcommand: String::new(),
            remote_url: String::new(),
            model: "katrain/models/b10c384h6nbttflrs.bin.gz".into(),
            humanlike_model: String::new(),
            config: "katrain/KataGo/analysis_config.cfg".into(),
        }
    }
}

#[derive(Clone, Serialize)]
struct LinePayload {
    generation: u64,
    line: String,
}

#[derive(Clone, Serialize)]
struct ExitPayload {
    generation: u64,
    code: Option<i32>,
}

#[derive(Serialize)]
pub struct StartResult {
    generation: u64,
    command: Vec<String>,
    /// A remote engine is ready as soon as the socket is open (there is no startup output to wait for).
    remote: bool,
}

/// Which engine to use, as resolve_engine_backend in katrain/core/engine.py: the explicit `backend` setting,
/// or for older configs a remote_url means remote and an altcommand means custom.
pub fn resolve_backend(launch: &EngineLaunch) -> &'static str {
    match launch.backend.trim().to_lowercase().as_str() {
        "local" => return "local",
        "remote" => return "remote",
        "custom" => return "custom",
        _ => {}
    }
    if !launch.remote_url.trim().is_empty() {
        "remote"
    } else if !launch.altcommand.trim().is_empty() {
        "custom"
    } else {
        "local"
    }
}

/// Default KataGo executable for this platform: the bundled one (on macOS built by scripts/build-katago-macos.sh),
/// or on macOS without it, one on PATH or in Homebrew's folders.
#[cfg(desktop)]
fn default_katago(app: &AppHandle) -> Result<PathBuf, String> {
    if cfg!(target_os = "windows") {
        return Ok(paths::resolve_resource(app, "katrain/KataGo/katago.exe"));
    }
    if cfg!(target_os = "linux") {
        // Installed in share/ rather than with the resources (tauri.linux.conf.json): the AppImage bundler rewrites
        // every ELF file below usr/lib, and KataGo for Linux is itself an AppImage, which that corrupts.
        let packaged = std::env::current_exe()
            .ok()
            .and_then(|exe| Some(exe.parent()?.parent()?.join("share/Katraineo/KataGo/katago")))
            .filter(|p| p.is_file());
        // `tauri dev` has no such folder and uses the one in the repository.
        return Ok(packaged.unwrap_or_else(|| paths::resolve_resource(app, "katrain/KataGo/katago")));
    }
    let bundled = paths::resolve_resource(app, "katrain/KataGo/katago-osx");
    if bundled.is_file() {
        return Ok(bundled);
    }
    paths::find_in_path("katago").ok_or_else(|| {
        "KataGo was not found. Install it (e.g. `brew install katago`) or set its path in the engine settings.".into()
    })
}

/// The KataGo executable of the engine settings' `katago` path: the default one when it is empty, and one on PATH when
/// it is a bare name. Also the KataGo that contributes to KataGo's training (src/contribute.rs).
#[cfg(desktop)]
pub fn katago_exe(app: &AppHandle, katago: &str) -> Result<PathBuf, String> {
    let exe = if katago.trim().is_empty() {
        default_katago(app)?
    } else {
        let p = paths::resolve_resource(app, katago.trim());
        if p.components().count() == 1 {
            paths::find_in_path(katago.trim()).unwrap_or(p)
        } else {
            p
        }
    };
    if !exe.is_file() {
        return Err(format!("KataGo executable not found at {}", exe.display()));
    }
    Ok(exe)
}

/// How KataGo is started: the command, its text for the log, and the container when KataGo runs in one.
#[cfg(desktop)]
pub struct KatagoCommand {
    pub command: Command,
    pub shown: Vec<String>,
    pub container: Option<docker::Container>,
}

/// The KataGo at `exe` with `args`. The one for Docker runs in a container, with `access` to the computer.
#[cfg(desktop)]
pub fn katago_command(exe: &Path, args: &[String], access: docker::Access) -> Result<KatagoCommand, String> {
    if let Some(folder) = docker::folder(exe) {
        let (command, shown, container) = docker::command(folder, exe, args, &access)?;
        return Ok(KatagoCommand { command, shown, container: Some(container) });
    }
    let mut command = Command::new(exe);
    command.args(args);
    appimage::restore_host_env(&mut command);
    // KataGo looks for DLLs and certificates next to itself.
    if let Some(dir) = exe.parent() {
        command.current_dir(dir);
    }
    let shown = [path_str(exe)].into_iter().chain(args.iter().cloned()).collect();
    Ok(KatagoCommand { command, shown, container: None })
}

#[cfg(desktop)]
fn build_command(app: &AppHandle, launch: &EngineLaunch) -> Result<KatagoCommand, String> {
    let data_dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&data_dir).map_err(|e| format!("Could not create {}: {e}", data_dir.display()))?;

    if resolve_backend(launch) == "custom" {
        let cmdline = launch.altcommand.trim().to_string();
        let mut cmd = if cfg!(target_os = "windows") {
            let mut c = Command::new("cmd");
            c.args(["/C", &cmdline]);
            c
        } else {
            let mut c = Command::new("sh");
            c.args(["-c", &cmdline]);
            c
        };
        appimage::restore_host_env(&mut cmd);
        cmd.current_dir(&data_dir);
        return Ok(KatagoCommand { command: cmd, shown: vec![cmdline], container: None });
    }

    let exe = katago_exe(app, &launch.katago)?;
    let container = docker::folder(&exe);
    let mut files = Vec::new();
    let mut file = |path: &str, what: &str, role: &str| {
        let file = paths::resolve_resource(app, path);
        if !file.is_file() {
            return Err(format!("{what} not found at {}", file.display()));
        }
        let file = match container {
            Some(folder) => docker::reachable(&file, folder, role)?,
            None => file,
        };
        files.push(file.clone());
        Ok(file)
    };
    let model = file(&launch.model, "KataGo model", "model")?;
    let config = file(&launch.config, "KataGo config", "config")?;

    let mut args: Vec<String> = vec!["analysis".into(), "-model".into(), path_str(&model)];
    if !launch.humanlike_model.trim().is_empty() {
        let human = file(launch.humanlike_model.trim(), "Human-like model", "human-model")?;
        args.extend(["-human-model".into(), path_str(&human)]);
    }
    args.extend([
        "-config".into(),
        path_str(&config),
        "-override-config".into(),
        format!("homeDataDir={}", path_str(container.unwrap_or(&data_dir))),
    ]);
    let config_text = std::fs::read(&config).map(|b| String::from_utf8_lossy(&b).into_owned()).unwrap_or_default();
    for setting in models::build_overrides(&exe, &config_text) {
        args.extend(["-override-config".into(), setting]);
    }
    if container.is_some() {
        // when the app crashes: KataGo would first finish what it was asked, with the graphics card busy all along
        args.push("-quit-without-waiting".into());
    }
    katago_command(&exe, &args, docker::Access { files, gpus: true, ..Default::default() })
}

#[cfg(desktop)]
fn path_str(p: &Path) -> String {
    p.to_string_lossy().into_owned()
}

fn kill(running: &mut Option<Running>) {
    match running.take() {
        #[cfg(desktop)]
        Some(Running::Process { mut child, container, .. }) => docker::kill(&mut child, container.as_ref()),
        // Dropping the sender makes the writer send a close frame; the reader stops right away.
        Some(Running::Remote { reader, .. }) => reader.abort(),
        None => {}
    }
}

fn emit_exit(app: &AppHandle, generation: u64, code: Option<i32>) {
    let _ = app.emit("katago-exit", ExitPayload { generation, code });
}

/// Start (or restart) KataGo. Returns a generation number that tags all events from this process or connection.
#[tauri::command]
pub async fn engine_start(app: AppHandle, settings: EngineLaunch) -> Result<StartResult, String> {
    let state = app.state::<EngineState>();
    if resolve_backend(&settings) == "remote" {
        let generation = {
            let mut guard = state.running.lock().map_err(|e| e.to_string())?;
            kill(&mut guard);
            state.generation.fetch_add(1, Ordering::SeqCst) + 1
        };
        // Connecting cannot hold the lock; start_remote checks that no other start or stop came in meanwhile.
        return start_remote(app.clone(), generation, settings.remote_url.trim().to_string()).await;
    }
    #[cfg(mobile)]
    return Err(MOBILE_LOCAL.into());
    #[cfg(desktop)]
    start_local(&app, &settings)
}

/// What starting a local or custom engine on a phone or tablet says.
#[cfg(mobile)]
const MOBILE_LOCAL: &str = "KataGo cannot run on this device: set the address of a KataGo server (remote engine)";

#[cfg(desktop)]
fn start_local(app: &AppHandle, settings: &EngineLaunch) -> Result<StartResult, String> {
    let state = app.state::<EngineState>();
    // A local engine is started in one critical section, from stopping the old engine to storing the new one: with
    // a gap in between, two starts at once could each spawn a process, and the second would replace the first
    // without stopping it, leaving a KataGo running that nothing owns.
    let mut guard = state.running.lock().map_err(|e| e.to_string())?;
    kill(&mut guard);
    let generation = state.generation.fetch_add(1, Ordering::SeqCst) + 1;

    let KatagoCommand { command: mut cmd, shown, container } = build_command(app, settings)?;
    cmd.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped());
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    let mut child = cmd.spawn().map_err(|e| format!("Starting KataGo failed: {e} (command: {})", shown.join(" ")))?;
    let stdin = child.stdin.take().ok_or("no stdin")?;
    let stdout = child.stdout.take().ok_or("no stdout")?;
    let stderr = child.stderr.take().ok_or("no stderr")?;

    let app_out = app.clone();
    thread::spawn(move || {
        let reader = BufReader::with_capacity(1 << 20, stdout);
        for line in reader.lines() {
            let Ok(line) = line else { break };
            let _ = app_out.emit("katago-stdout", LinePayload { generation, line });
        }
        // stdout closed: the process is gone (or about to be). Report how it ended.
        let state = app_out.state::<EngineState>();
        let code = match state.running.lock() {
            Ok(mut guard) => {
                let ours = state.generation.load(Ordering::SeqCst) == generation;
                match guard.as_mut() {
                    Some(Running::Process { child, .. }) if ours => {
                        let status = child.wait().ok();
                        *guard = None;
                        status.and_then(|s| s.code())
                    }
                    _ => None,
                }
            }
            Err(_) => None,
        };
        emit_exit(&app_out, generation, code);
    });

    let app_err = app.clone();
    thread::spawn(move || {
        let reader = BufReader::new(stderr);
        for line in reader.lines() {
            let Ok(line) = line else { break };
            let _ = app_err.emit("katago-stderr", LinePayload { generation, line });
        }
    });

    *guard = Some(Running::Process { child, stdin, container });
    Ok(StartResult { generation, command: shown, remote: false })
}

/// Connect to a remote KataGo analysis engine that speaks the same JSON lines over a WebSocket.
async fn start_remote(app: AppHandle, generation: u64, url: String) -> Result<StartResult, String> {
    if url.is_empty() {
        return Err("Remote KataGo URL is empty".into());
    }
    if !(url.starts_with("ws://") || url.starts_with("wss://")) {
        return Err("Remote KataGo URL must start with ws:// or wss://".into());
    }
    let connect = tokio::time::timeout(Duration::from_secs(30), tokio_tungstenite::connect_async(url.as_str()));
    let (socket, _) = match connect.await {
        Ok(Ok(s)) => s,
        // The frontend wraps these in the translated "Connecting to remote KataGo failed" message.
        Ok(Err(e)) => return Err(e.to_string()),
        Err(_) => return Err("timed out".into()),
    };
    let (mut write, mut read) = socket.split();
    let (sender, mut queue) = mpsc::unbounded_channel::<String>();

    tauri::async_runtime::spawn(async move {
        while let Some(line) = queue.recv().await {
            if write.send(Message::text(line)).await.is_err() {
                return;
            }
        }
        let _ = write.close().await;
    });

    let app_read = app.clone();
    let reader = tauri::async_runtime::spawn(async move {
        let reason = loop {
            let text = match read.next().await {
                Some(Ok(Message::Text(t))) => t.to_string(),
                Some(Ok(Message::Binary(b))) => String::from_utf8_lossy(&b).into_owned(),
                Some(Ok(Message::Close(frame))) => {
                    break frame
                        .map(|f| f.reason.to_string())
                        .filter(|r| !r.is_empty())
                        .unwrap_or_else(|| "closed by remote".into())
                }
                Some(Ok(_)) => continue, // ping/pong
                Some(Err(e)) => break e.to_string(),
                None => break "connection closed".into(),
            };
            // A frame may hold several newline-separated responses.
            for line in text.lines().map(str::trim).filter(|l| !l.is_empty()) {
                let _ = app_read.emit("katago-stdout", LinePayload { generation, line: line.to_string() });
            }
        };
        let state = app_read.state::<EngineState>();
        if state.generation.load(Ordering::SeqCst) == generation {
            if let Ok(mut guard) = state.running.lock() {
                *guard = None;
            }
            let _ = app_read.emit(
                "katago-stderr",
                LinePayload { generation, line: format!("Remote KataGo disconnected: {reason}") },
            );
        }
        emit_exit(&app_read, generation, None);
    });

    let state = app.state::<EngineState>();
    let mut guard = state.running.lock().map_err(|e| e.to_string())?;
    if state.generation.load(Ordering::SeqCst) != generation {
        reader.abort(); // stopped or restarted while connecting
        return Err("Connection superseded".into());
    }
    *guard = Some(Running::Remote { sender, reader });
    Ok(StartResult { generation, command: vec![url], remote: true })
}

#[tauri::command]
pub fn engine_send(state: State<'_, EngineState>, line: String) -> Result<(), String> {
    let mut guard = state.running.lock().map_err(|e| e.to_string())?;
    match guard.as_mut().ok_or("KataGo is not running")? {
        #[cfg(desktop)]
        Running::Process { stdin, .. } => stdin
            .write_all(line.as_bytes())
            .and_then(|_| stdin.write_all(b"\n"))
            .and_then(|_| stdin.flush())
            .map_err(|e| format!("Exception in writing to KataGo: {e}")),
        Running::Remote { sender, .. } => sender.send(line).map_err(|_| "Remote KataGo is disconnected".to_string()),
    }
}

#[tauri::command]
pub fn engine_stop(state: State<'_, EngineState>) -> Result<(), String> {
    let mut guard = state.running.lock().map_err(|e| e.to_string())?;
    state.generation.fetch_add(1, Ordering::SeqCst);
    kill(&mut guard);
    Ok(())
}

/// Called when the app exits so KataGo never outlives the window.
pub fn shutdown(app: &AppHandle) {
    let state = app.state::<EngineState>();
    if let Ok(mut guard) = state.running.lock() {
        kill(&mut guard);
    };
}

#[cfg(test)]
mod tests {
    use super::*;

    fn launch(backend: &str, remote_url: &str, altcommand: &str) -> EngineLaunch {
        EngineLaunch {
            backend: backend.into(),
            remote_url: remote_url.into(),
            altcommand: altcommand.into(),
            ..Default::default()
        }
    }

    #[test]
    fn backend_resolution_matches_python() {
        assert_eq!(resolve_backend(&launch("", "", "")), "local");
        assert_eq!(resolve_backend(&launch("", "ws://x", "")), "remote");
        assert_eq!(resolve_backend(&launch("", "", "katago gtp")), "custom");
        assert_eq!(resolve_backend(&launch("", "ws://x", "katago gtp")), "remote");
        assert_eq!(resolve_backend(&launch("Local", "ws://x", "katago gtp")), "local");
        assert_eq!(resolve_backend(&launch("custom", "ws://x", "katago gtp")), "custom");
        assert_eq!(resolve_backend(&launch("bogus", "", "")), "local");
    }
}
