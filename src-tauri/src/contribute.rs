//! Contributing to KataGo's distributed training (katagotraining.org): KataGo's `contribute` command plays training
//! games and uploads them. The katagotraining.org password is kept in the system's keychain, never in the app's
//! config; KataGo gets it in a config file of its own that only the user can read, which is removed as soon as KataGo
//! has read it. The frontend (src/state/contribute.ts) follows the games from the lines KataGo prints.

use std::fs;
use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Stdio};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, Runtime};

use crate::{docker, engine, models};

/// The keychain entries of the passwords: one for each katagotraining.org username.
const KEYCHAIN_SERVICE: &str = "Katraineo (katagotraining.org)";
const SERVER_URL: &str = "https://katagotraining.org/";
/// How long KataGo gets to stop after `forcequit` before it is killed: from the app, and when the app quits.
const STOP_TIMEOUT: Duration = Duration::from_secs(10);
const EXIT_TIMEOUT: Duration = Duration::from_secs(3);
/// What KataGo's contribute command understands on its standard input.
const COMMANDS: [&str; 4] = ["pause", "resume", "quit", "forcequit"];

#[derive(Default)]
pub struct ContributeState {
    running: Mutex<Option<Running>>,
    generation: AtomicU64,
}

struct Running {
    generation: u64,
    child: Child,
    stdin: ChildStdin,
    container: Option<docker::Container>,
}

/// What contributing needs from the frontend. Without a `password`, the one in the keychain. (Not Debug: it has the
/// password.)
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ContributeLaunch {
    pub katago: String,
    pub username: String,
    pub password: Option<String>,
    pub max_games: u32,
    pub ownership: bool,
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

#[derive(Debug, Serialize)]
pub struct ContributeStarted {
    generation: u64,
    command: Vec<String>,
}

fn entry(username: &str) -> Result<keyring::Entry, String> {
    keyring::Entry::new(KEYCHAIN_SERVICE, username.trim()).map_err(|e| e.to_string())
}

/// The keychain's password for `username`, if it has one.
fn saved_password(username: &str) -> Result<Option<String>, String> {
    match entry(username)?.get_password() {
        Ok(password) => Ok(Some(password)),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

/// Run a keychain call off the main thread: unlocking the keychain may ask the user first.
async fn blocking<T: Send + 'static>(f: impl FnOnce() -> Result<T, String> + Send + 'static) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(f).await.map_err(|e| e.to_string())?
}

/// Whether the keychain has a password for `username`.
#[tauri::command]
pub async fn contribute_password_saved(username: String) -> Result<bool, String> {
    blocking(move || Ok(saved_password(&username)?.is_some())).await
}

#[tauri::command]
pub async fn contribute_save_password(username: String, password: String) -> Result<(), String> {
    check_value("username", &username)?;
    check_value("password", &password)?;
    blocking(move || entry(&username)?.set_password(&password).map_err(|e| e.to_string())).await
}

#[tauri::command]
pub async fn contribute_forget_password(username: String) -> Result<(), String> {
    blocking(move || match entry(&username)?.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(e.to_string()),
    })
    .await
}

/// A username or password must fit on one line of KataGo's config.
fn check_value(name: &str, value: &str) -> Result<(), String> {
    if value.trim().is_empty() {
        return Err(format!("The {name} is empty"));
    }
    if value.contains(['\n', '\r', '\0']) {
        return Err(format!("The {name} cannot have line breaks"));
    }
    Ok(())
}

/// A value of KataGo's config in double quotes, in which backslashes escape.
fn quoted(value: &str) -> String {
    format!("\"{}\"", value.replace('\\', "\\\\").replace('"', "\\\""))
}

/// KataGo's contribute config: the account, how many games at once, and the JSON line of every move.
fn config_text(username: &str, password: &str, max_games: u32, ownership: bool, home: &Path) -> Result<String, String> {
    check_value("username", username)?;
    check_value("password", password)?;
    let home = home.to_string_lossy();
    if home.contains(['\n', '\r', '\0']) {
        return Err("The app's data folder cannot be used".into());
    }
    Ok(format!(
        "# Written by Katraineo for KataGo's contribute command, and removed once KataGo has read it.\n\
         serverUrl = {SERVER_URL}\n\
         username = {}\n\
         password = {}\n\
         maxSimultaneousGames = {}\n\
         includeOwnership = {ownership}\n\
         logGamesAsJson = true\n\
         watchOngoingGameInFile = false\n\
         homeDataDir = {}\n",
        quoted(username.trim()),
        quoted(password),
        max_games.clamp(1, 256),
        quoted(&home),
    ))
}

/// Write a file only the user can read.
fn write_private(path: &Path, text: &str) -> std::io::Result<()> {
    let mut options = fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    options.open(path)?.write_all(text.as_bytes())
}

/// The config file with the password, removed when KataGo has read it (its first line of output), or has stopped.
struct SecretFile(Mutex<Option<PathBuf>>);

impl SecretFile {
    fn remove(&self) {
        if let Some(path) = self.0.lock().ok().and_then(|mut p| p.take()) {
            let _ = fs::remove_file(path);
        }
    }
}

impl Drop for SecretFile {
    fn drop(&mut self) {
        self.remove();
    }
}

/// Remove the config files a contribute run left behind when the app did not stop it (it crashed, say).
fn remove_stale_configs(dir: &Path) {
    let Ok(entries) = fs::read_dir(dir) else { return };
    for path in entries.filter_map(|e| e.ok().map(|e| e.path())) {
        let name = path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
        if name.starts_with("contribute-") && name.ends_with(".cfg") {
            let _ = fs::remove_file(&path);
        }
    }
}

/// Start contributing: stop a run under way, then start KataGo's contribute command with the account of `settings`.
/// Its output comes as `contribute-stdout` and `contribute-stderr` events, and its end as `contribute-exit`, all
/// tagged with the run's generation.
#[tauri::command]
pub async fn contribute_start(app: AppHandle, settings: ContributeLaunch) -> Result<ContributeStarted, String> {
    let username = settings.username.trim().to_string();
    check_value("username", &username)?;
    let password = match settings.password.filter(|p| !p.is_empty()) {
        Some(password) => password,
        None => {
            let user = username.clone();
            blocking(move || saved_password(&user))
                .await?
                .ok_or_else(|| format!("There is no password for {username} in the keychain"))?
        }
    };
    let exe = engine::katago_exe(&app, &settings.katago)?;
    if models::onnx_provider(&exe).is_some() {
        return Err("KataGo's ONNX builds (OpenVINO, DirectML) cannot contribute".into());
    }
    let home = app.path().app_data_dir().map_err(|e| e.to_string())?;
    let dir = home.join("katago-contribute");
    fs::create_dir_all(&dir).map_err(|e| format!("Could not make {}: {e}", dir.display()))?;
    // in a container, KataGo's own folder is all it gets of the app's
    let katago_home = docker::folder(&exe).unwrap_or(&home);
    let config = config_text(&username, &password, settings.max_games, settings.ownership, katago_home)?;
    start_process(&app, &exe, &dir, &config)
}

/// Start `exe contribute` with `config`, written to a private file in `dir` (also KataGo's base folder).
fn start_process<R: Runtime>(
    app: &AppHandle<R>,
    exe: &Path,
    dir: &Path,
    config: &str,
) -> Result<ContributeStarted, String> {
    let state = app.state::<ContributeState>();
    let mut guard = state.running.lock().map_err(|e| e.to_string())?;
    if let Some(running) = guard.take() {
        stop_now(running);
    }
    let generation = state.generation.fetch_add(1, Ordering::SeqCst) + 1;

    remove_stale_configs(dir);
    let stamp = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0);
    let config_path = dir.join(format!("contribute-{}-{stamp}.cfg", std::process::id()));
    write_private(&config_path, config).map_err(|e| format!("Could not write {}: {e}", config_path.display()))?;
    let secret = Arc::new(SecretFile(Mutex::new(Some(config_path.clone()))));

    let mut args: Vec<String> = vec![
        "contribute".into(),
        "-config".into(),
        config_path.to_string_lossy().into_owned(),
        "-base-dir".into(),
        dir.to_string_lossy().into_owned(),
    ];
    if let Some(folder) = docker::folder(exe) {
        // its container has no certificates
        args.extend(["-cacerts".into(), folder.join("cacert.pem").to_string_lossy().into_owned()]);
    }
    let access = docker::Access { folders: vec![dir.into()], network: true, gpus: true, ..Default::default() };
    let engine::KatagoCommand { command: mut cmd, shown, container } = engine::katago_command(exe, &args, access)?;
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

    let (app_out, secret_out) = (app.clone(), secret.clone());
    thread::spawn(move || {
        for line in BufReader::new(stdout).lines() {
            let Ok(line) = line else { break };
            secret_out.remove();
            let _ = app_out.emit("contribute-stdout", LinePayload { generation, line });
        }
        secret_out.remove();
        // stdout closed: KataGo stopped, or is about to. Report how it ended, unless another run replaced it.
        let state = app_out.state::<ContributeState>();
        let code = match state.running.lock() {
            Ok(mut guard) if guard.as_ref().is_some_and(|r| r.generation == generation) => {
                let mut running = guard.take().expect("checked");
                running.child.wait().ok().and_then(|s| s.code())
            }
            _ => None,
        };
        let _ = app_out.emit("contribute-exit", ExitPayload { generation, code });
    });
    let app_err = app.clone();
    thread::spawn(move || {
        for line in BufReader::new(stderr).lines() {
            let Ok(line) = line else { break };
            secret.remove();
            let _ = app_err.emit("contribute-stderr", LinePayload { generation, line });
        }
    });

    *guard = Some(Running { generation, child, stdin, container });
    // shown in the log; the config file is the only place with the password
    Ok(ContributeStarted { generation, command: shown })
}

/// Tell KataGo to pause, resume, quit once its games are finished, or quit now (forcequit).
#[tauri::command]
pub fn contribute_send(app: AppHandle, command: String) -> Result<(), String> {
    send(&app, &command)
}

fn send<R: Runtime>(app: &AppHandle<R>, command: &str) -> Result<(), String> {
    if !COMMANDS.contains(&command) {
        return Err(format!("Unknown contribute command: {command}"));
    }
    let state = app.state::<ContributeState>();
    let mut guard = state.running.lock().map_err(|e| e.to_string())?;
    let running = guard.as_mut().ok_or("KataGo is not contributing")?;
    writeln!(running.stdin, "{command}").and_then(|_| running.stdin.flush()).map_err(|e| e.to_string())
}

/// Stop contributing now: KataGo gives up the games under way and stops, or is stopped after a while.
#[tauri::command]
pub fn contribute_stop(app: AppHandle) -> Result<(), String> {
    stop(&app)
}

fn stop<R: Runtime>(app: &AppHandle<R>) -> Result<(), String> {
    let state = app.state::<ContributeState>();
    let generation = {
        let mut guard = state.running.lock().map_err(|e| e.to_string())?;
        let Some(running) = guard.as_mut() else { return Ok(()) };
        let _ = writeln!(running.stdin, "forcequit").and_then(|_| running.stdin.flush());
        running.generation
    };
    let app = app.clone();
    thread::spawn(move || {
        let deadline = Instant::now() + STOP_TIMEOUT;
        loop {
            thread::sleep(Duration::from_millis(100));
            let state = app.state::<ContributeState>();
            let Ok(mut guard) = state.running.lock() else { return };
            match guard.as_mut() {
                Some(running) if running.generation == generation => {
                    // once it has stopped, the stdout reader reports it
                    if matches!(running.child.try_wait(), Ok(Some(_))) {
                        return;
                    }
                    if Instant::now() >= deadline {
                        docker::kill(&mut running.child, running.container.as_ref());
                        return;
                    }
                }
                _ => return,
            }
        }
    });
    Ok(())
}

/// Stop a run right away (another one starts): forcequit, a moment to stop, then kill.
fn stop_now(mut running: Running) {
    let _ = writeln!(running.stdin, "forcequit").and_then(|_| running.stdin.flush());
    wait_or_kill(&mut running, Duration::from_millis(500));
}

fn wait_or_kill(running: &mut Running, timeout: Duration) {
    let deadline = Instant::now() + timeout;
    while Instant::now() < deadline {
        if matches!(running.child.try_wait(), Ok(Some(_))) {
            return;
        }
        thread::sleep(Duration::from_millis(50));
    }
    docker::kill(&mut running.child, running.container.as_ref());
}

/// The app quits: stop contributing, giving KataGo a moment to stop by itself.
pub fn shutdown<R: Runtime>(app: &AppHandle<R>) {
    let Some(state) = app.try_state::<ContributeState>() else { return };
    let running = state.running.lock().ok().and_then(|mut g| g.take());
    if let Some(mut running) = running {
        let _ = writeln!(running.stdin, "forcequit").and_then(|_| running.stdin.flush());
        wait_or_kill(&mut running, EXIT_TIMEOUT);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tauri::Listener;

    #[test]
    fn config_has_the_account_in_quotes() {
        let text = config_text(" ann ", r#"p#ss "word"\ "#, 6, false, Path::new("/home/a b/data")).unwrap();
        assert!(text.contains("serverUrl = https://katagotraining.org/\n"));
        assert!(text.contains("username = \"ann\"\n"));
        // KataGo's config: in double quotes, a backslash escapes the next character, and # is no comment
        assert!(text.contains(r#"password = "p#ss \"word\"\\ ""#));
        assert!(text.contains("maxSimultaneousGames = 6\nincludeOwnership = false\nlogGamesAsJson = true\n"));
        assert!(text.contains("homeDataDir = \"/home/a b/data\"\n"));
        let windows = config_text("a", "b", 1000, true, Path::new(r"C:\Users\Ann")).unwrap();
        assert!(windows.contains(r#"homeDataDir = "C:\\Users\\Ann""#));
        assert!(windows.contains("maxSimultaneousGames = 256\nincludeOwnership = true\n"));
    }

    #[test]
    fn config_takes_no_line_breaks() {
        let home = Path::new("/home");
        assert!(config_text("ann", "a\nmaxSimultaneousGames = 1000", 4, false, home).is_err());
        assert!(config_text("ann\r", "x", 4, false, home).is_err());
        assert!(config_text("  ", "x", 4, false, home).is_err());
        assert!(config_text("ann", "", 4, false, home).is_err());
    }

    /// A fake KataGo that says whether its config is there, prints a move as JSON, then echoes what it is told until
    /// it is told to quit.
    #[cfg(target_os = "linux")]
    #[test]
    fn runs_katago_and_removes_its_config() {
        use std::os::unix::fs::PermissionsExt;
        use std::sync::mpsc;

        let _alone = crate::STARTS_PROGRAMS.lock().unwrap_or_else(|e| e.into_inner());
        let dir = std::env::temp_dir().join(format!("katraineo-contribute-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("contribute-1-1.cfg"), "left behind").unwrap();
        let exe = dir.join("katago");
        fs::write(
            &exe,
            "#!/bin/sh\n\
             [ \"$1\" = contribute ] || exit 3\n\
             cfg=\"$3\"\n\
             echo \"mode $(stat -c %a \"$cfg\") $(grep -c password \"$cfg\")\"\n\
             echo '{\"gameId\":\"AB12\",\"move\":[\"B\",\"Q16\"]}'\n\
             sleep 0.2\n\
             [ -e \"$cfg\" ] && echo kept || echo removed\n\
             sleep 0.1\n\
             echo 'some warning' >&2\n\
             while read line; do echo \"got $line\"; [ \"$line\" = forcequit ] && exit 7; done\n",
        )
        .unwrap();
        fs::set_permissions(&exe, fs::Permissions::from_mode(0o755)).unwrap();

        let app = tauri::test::mock_builder().build(tauri::test::mock_context(tauri::test::noop_assets())).unwrap();
        app.manage(ContributeState::default());
        let handle = app.handle().clone();
        let (tx, rx) = mpsc::channel::<String>();
        let (out, err, exit) = (tx.clone(), tx.clone(), tx);
        handle.listen_any("contribute-stdout", move |e| out.send(format!("out {}", e.payload())).unwrap());
        handle.listen_any("contribute-stderr", move |e| err.send(format!("err {}", e.payload())).unwrap());
        handle.listen_any("contribute-exit", move |e| exit.send(format!("exit {}", e.payload())).unwrap());
        let next = || rx.recv_timeout(Duration::from_secs(5)).unwrap();

        let started = start_process(&handle, &exe, &dir, "password = \"x\"\n").unwrap();
        assert_eq!(started.generation, 1);
        assert_eq!(started.command[1..3], ["contribute".to_string(), "-config".to_string()]);
        assert!(!dir.join("contribute-1-1.cfg").exists(), "a config left behind is removed");
        assert_eq!(next(), r#"out {"generation":1,"line":"mode 600 1"}"#);
        assert_eq!(next(), r#"out {"generation":1,"line":"{\"gameId\":\"AB12\",\"move\":[\"B\",\"Q16\"]}"}"#);
        assert_eq!(next(), r#"out {"generation":1,"line":"removed"}"#);
        assert_eq!(next(), r#"err {"generation":1,"line":"some warning"}"#);
        send(&handle, "pause").unwrap();
        assert_eq!(next(), r#"out {"generation":1,"line":"got pause"}"#);
        assert!(send(&handle, "rm -rf /").is_err());
        stop(&handle).unwrap();
        assert_eq!(next(), r#"out {"generation":1,"line":"got forcequit"}"#);
        assert_eq!(next(), r#"exit {"generation":1,"code":7}"#);
        assert!(send(&handle, "resume").is_err(), "nothing runs any more");
        let left: Vec<_> = fs::read_dir(&dir).unwrap().filter_map(|e| e.ok()).map(|e| e.file_name()).collect();
        assert_eq!(left, ["katago"]);
        fs::remove_dir_all(&dir).unwrap();
    }
}
