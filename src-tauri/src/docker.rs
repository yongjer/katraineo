//! KataGo's CUDA build in a Docker container, for Linux computers with an NVIDIA card and Docker: the build needs CUDA
//! and cuDNN in versions that few distributions have, so its folder (`<app data>/katago-cudadocker`) has them next to
//! KataGo, and the container, a plain Ubuntu, has everything else. The folder is mounted into the container, so there
//! is no image to build: what `docker system prune` removes, Docker fetches again when KataGo starts.
//!
//! The graphics card gets into the container by the NVIDIA Container Toolkit, which the user installs, as they do
//! Docker and NVIDIA's driver.

use std::collections::BTreeSet;
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::thread;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use serde::Serialize;
use serde_json::Value;

use crate::{appimage, paths};

/// The build's id in models.rs, and the folder it is in.
pub const BUILD: &str = "cudadocker";
const FOLDER: &str = "katago-cudadocker";

/// The container's system. Of what KataGo needs, it has OpenSSL 3, libstdc++ and the bash of KataGo's launcher, and
/// the dpkg-deb that unpacks NVIDIA's packages.
const IMAGE: &str = "ubuntu:24.04@sha256:261d8cb462e9e7dba34577fd5e443220b1d9cc650157958bbab4523a5c5124e2";

/// A package of NVIDIA's for Ubuntu 24.04, with the SHA-256 that NVIDIA's signed package list has for it.
pub struct Package {
    pub file: &'static str,
    pub size: u64,
    pub sha256: &'static str,
}

const PACKAGES_URL: &str = "https://developer.download.nvidia.com/compute/cuda/repos/ubuntu2404/x86_64";
/// The libraries of NVIDIA's that KataGo's CUDA build loads, in the versions it was built with.
pub const PACKAGES: [Package; 3] = [
    Package {
        file: "libcudnn9-cuda-12_9.8.0.87-1_amd64.deb",
        size: 469_733_920,
        sha256: "e2339c5f18f2636cf302efa564a7d0916c6aff21e74739905b17252ae483fd90",
    },
    Package {
        file: "libcublas-12-8_12.8.4.1-1_amd64.deb",
        size: 463_506_160,
        sha256: "4542f8bf12d6f21c4ec305da66ce59cfe694458e38768a7bf80bed07601c10e7",
    },
    Package {
        file: "cuda-nvrtc-12-8_12.8.93-1_amd64.deb",
        size: 62_254_084,
        sha256: "0b97fd1c36434f55292ca1c069247cd38a8709750820214c3aa45deac168db60",
    },
];

impl Package {
    pub fn url(&self) -> String {
        format!("{PACKAGES_URL}/{}", self.file)
    }
}

/// The first driver with CUDA 12.8.
const MIN_DRIVER: u32 = 570;

/// How long Docker gets to say what it has, to fetch the image, and to unpack and try KataGo.
const INFO_TIMEOUT: Duration = Duration::from_secs(5);
const PULL_TIMEOUT: Duration = Duration::from_secs(30 * 60);
const SETUP_TIMEOUT: Duration = Duration::from_secs(10 * 60);

/// What is missing on a computer with an NVIDIA card and Docker.
#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Problem {
    /// no driver of NVIDIA's, or an older one than CUDA 12.8 needs
    Driver,
    /// Docker's daemon does not run
    Daemon,
    /// the user may not use Docker
    Permission,
    /// Docker Desktop, whose virtual machine has no graphics card on Linux
    Desktop,
    /// no NVIDIA Container Toolkit
    Toolkit,
}

/// Whether KataGo can run in a container on this computer: None when it has no NVIDIA card or no Docker, and
/// otherwise what is missing.
pub fn offer() -> Option<Result<(), Problem>> {
    if !cfg!(all(target_os = "linux", target_arch = "x86_64")) || !has_nvidia_card(Path::new("/sys/bus/pci/devices")) {
        return None;
    }
    paths::find_in_path("docker")?;
    let driver = fs::read_to_string("/sys/module/nvidia/version").unwrap_or_default();
    let toolkit = paths::find_in_path("nvidia-container-runtime-hook").is_some();
    problem(info().as_ref(), &driver, toolkit)
}

/// Whether one of the PCI `devices` is a graphics card of NVIDIA's (and not only its sound device).
fn has_nvidia_card(devices: &Path) -> bool {
    let Ok(entries) = fs::read_dir(devices) else { return false };
    entries.flatten().any(|device| {
        let read = |name: &str| fs::read_to_string(device.path().join(name)).unwrap_or_default();
        read("vendor").trim() == "0x10de" && read("class").starts_with("0x03")
    })
}

/// As `offer`, from what Docker says, the version of NVIDIA's driver, and whether the toolkit's program is there.
fn problem(info: Result<&Value, &String>, driver: &str, toolkit: bool) -> Option<Result<(), Problem>> {
    let info = match info {
        Ok(info) => info,
        Err(e) if e.contains("permission denied") => return Some(Err(Problem::Permission)),
        Err(_) => return Some(Err(Problem::Daemon)),
    };
    // Podman's `docker` has no such field: it starts containers, but takes other options for graphics cards
    info["ServerVersion"].as_str().filter(|v| !v.is_empty())?;
    if driver.trim().split('.').next().and_then(|major| major.parse().ok()).unwrap_or(0) < MIN_DRIVER {
        return Some(Err(Problem::Driver));
    }
    if info["OperatingSystem"].as_str() == Some("Docker Desktop") {
        return Some(Err(Problem::Desktop));
    }
    let runtime = info["Runtimes"].get("nvidia").is_some();
    let device = info["DiscoveredDevices"]
        .as_array()
        .is_some_and(|d| d.iter().any(|d| d["ID"].as_str().is_some_and(|id| id.starts_with("nvidia.com/gpu"))));
    Some(if toolkit || runtime || device { Ok(()) } else { Err(Problem::Toolkit) })
}

fn docker(args: &[String]) -> Command {
    let mut cmd = Command::new(paths::find_in_path("docker").unwrap_or_else(|| "docker".into()));
    cmd.args(args);
    appimage::restore_host_env(&mut cmd);
    cmd
}

/// What `docker info` says about the daemon, or why it does not answer.
fn info() -> Result<Value, String> {
    let args = ["info", "--format", "{{json .}}"].map(String::from);
    let output = finish(docker(&args), INFO_TIMEOUT, &AtomicBool::new(false))?;
    parse_info(&output.stdout, &output.stderr)
}

/// Without a daemon, Docker still describes itself, and says why on stderr, or among the rest in older versions.
fn parse_info(stdout: &str, stderr: &str) -> Result<Value, String> {
    let info: Value = serde_json::from_str(stdout).map_err(|_| last_lines(stderr))?;
    if info.get("ClientInfo").is_some() && info["ServerVersion"].as_str().unwrap_or_default().is_empty() {
        return Err(info["ServerErrors"][0].as_str().map_or_else(|| last_lines(stderr), String::from));
    }
    Ok(info)
}

struct Output {
    success: bool,
    stdout: String,
    stderr: String,
}

/// Run `cmd` to its end. It is stopped, with an error, when it takes longer than `timeout` or `cancel` is set.
fn finish(mut cmd: Command, timeout: Duration, cancel: &AtomicBool) -> Result<Output, String> {
    fn read(mut pipe: impl Read + Send + 'static) -> thread::JoinHandle<String> {
        thread::spawn(move || {
            let mut bytes = Vec::new();
            let _ = pipe.read_to_end(&mut bytes);
            String::from_utf8_lossy(&bytes).into_owned()
        })
    }
    let mut child = cmd
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("Docker did not start: {e}"))?;
    // both while it runs: it would wait for a full pipe
    let stdout = read(child.stdout.take().ok_or("no stdout")?);
    let stderr = read(child.stderr.take().ok_or("no stderr")?);
    let deadline = Instant::now() + timeout;
    loop {
        match child.try_wait() {
            Ok(Some(status)) => {
                return Ok(Output {
                    success: status.success(),
                    stdout: stdout.join().unwrap_or_default(),
                    stderr: stderr.join().unwrap_or_default(),
                });
            }
            Ok(None) if cancel.load(Ordering::Relaxed) => {
                stop(&mut child);
                return Err("cancelled".into());
            }
            Ok(None) if Instant::now() < deadline => thread::sleep(Duration::from_millis(20)),
            Ok(None) => {
                stop(&mut child);
                return Err(format!("no answer within {} s", timeout.as_secs()));
            }
            Err(e) => return Err(e.to_string()),
        }
    }
}

fn stop(child: &mut Child) {
    let _ = child.kill();
    let _ = child.wait();
}

/// The end of what a command printed, which says why it failed.
fn last_lines(text: &str) -> String {
    let lines: Vec<&str> = text.lines().map(str::trim).filter(|l| !l.is_empty()).collect();
    lines[lines.len().saturating_sub(4)..].join("\n")
}

/// A container, by its name: it can go on when its `docker run` is stopped.
#[derive(Debug)]
pub struct Container(String);

impl Container {
    fn new() -> Self {
        static COUNT: AtomicU64 = AtomicU64::new(0);
        let started = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
        let count = COUNT.fetch_add(1, Ordering::Relaxed);
        Self(format!("katraineo-{started}-{}-{count}", std::process::id()))
    }

    /// Stop and remove the container, without waiting for it: Docker goes on with that when the app closes.
    pub fn remove(&self) {
        let args = ["rm", "--force", &self.0].map(String::from);
        let mut cmd = docker(&args);
        cmd.stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());
        if let Ok(mut child) = cmd.spawn() {
            thread::spawn(move || child.wait());
        }
    }
}

/// Stop KataGo: its process, and when that is the `docker run` of a container, the container, which would go on.
pub fn kill(child: &mut Child, container: Option<&Container>) {
    stop(child);
    if let Some(container) = container {
        container.remove();
    }
}

/// The folder of the KataGo that runs in a container, when `exe` is that.
pub fn folder(exe: &Path) -> Option<&Path> {
    exe.parent().filter(|dir| dir.file_name().is_some_and(|name| name == FOLDER))
}

/// What a container gets of the computer, besides its own folder: files to read, folders to write to, the network, and
/// the graphics cards.
#[derive(Default)]
pub struct Access {
    pub files: Vec<PathBuf>,
    pub folders: Vec<PathBuf>,
    pub network: bool,
    pub gpus: bool,
}

/// A bind mount of `path`, at the same path. Its fields are those of a line of CSV.
fn mount(path: &Path, read_only: bool) -> String {
    let path = path.to_string_lossy().replace('"', "\"\"");
    let mode = if read_only { ",readonly" } else { "" };
    format!("type=bind,\"source={path}\",\"target={path}\"{mode}")
}

/// `docker run` for `program` in the container `name`, which works in the build's folder `dir`; `security` is what
/// Docker says about itself, and `owner` the user and group of the folder.
fn run_args(
    name: &str,
    dir: &Path,
    access: &Access,
    security: &[&str],
    owner: Option<(u32, u32)>,
    program: &[String],
) -> Vec<String> {
    let dir_text = dir.to_string_lossy();
    let mut args: Vec<String> = ["run", "--rm", "--interactive", "--name", name].map(String::from).into();
    let mut add = |option: &str, value: String| args.extend([option.to_string(), value]);
    if access.gpus {
        add("--gpus", "all".into());
    }
    if !access.network {
        add("--network", "none".into());
    }
    // Docker would write everything KataGo prints to the disk
    add("--log-driver", "none".into());
    add("--cap-drop", "ALL".into());
    add("--security-opt", "no-new-privileges".into());
    // SELinux keeps containers from the user's files, whatever their permissions
    add("--security-opt", "label=disable".into());
    // As the user, so that they own what KataGo writes. Rootless Docker's root is the user already.
    let is = |option: &str| security.iter().any(|s| s.split(',').any(|part| part == option));
    if let (Some((user, group)), false) = (owner, is("name=rootless")) {
        add("--user", format!("{user}:{group}"));
        if is("name=userns") {
            add("--userns", "host".into());
        }
    }
    add("--env", format!("LD_LIBRARY_PATH={dir_text}/lib"));
    add("--env", format!("HOME={dir_text}"));
    add("--workdir", dir_text.to_string());
    // each path once, or Docker refuses them
    let folders: BTreeSet<&Path> = access.folders.iter().map(PathBuf::as_path).chain([dir]).collect();
    for folder in &folders {
        add("--mount", mount(folder, false));
    }
    let files: BTreeSet<&Path> = access.files.iter().map(PathBuf::as_path).collect();
    for file in files.into_iter().filter(|file| !folders.iter().any(|folder| file.starts_with(folder))) {
        add("--mount", mount(file, true));
    }
    args.push(IMAGE.into());
    args.extend_from_slice(program);
    args
}

/// `docker run` for `program` in a new container with the build in `dir`; the command's arguments, and the container.
fn run(dir: &Path, access: &Access, program: &[String]) -> Result<(Vec<String>, Container), String> {
    let info = info().map_err(|e| format!("Docker does not answer: {e}"))?;
    let security: Vec<&str> =
        info["SecurityOptions"].as_array().into_iter().flatten().filter_map(Value::as_str).collect();
    let container = Container::new();
    Ok((run_args(&container.0, dir, access, &security, owner(dir), program), container))
}

/// The user and group a folder belongs to.
fn owner(dir: &Path) -> Option<(u32, u32)> {
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        fs::metadata(dir).ok().map(|m| (m.uid(), m.gid()))
    }
    #[cfg(not(unix))]
    {
        let _ = dir;
        None
    }
}

/// The command that runs the KataGo of the build in `dir` with `args` in a container, its text for the log, and the
/// container.
pub fn command(
    dir: &Path,
    exe: &Path,
    args: &[String],
    access: &Access,
) -> Result<(Command, Vec<String>, Container), String> {
    let program: Vec<String> = [exe.to_string_lossy().into_owned()].into_iter().chain(args.iter().cloned()).collect();
    let (args, container) = run(dir, access, &program)?;
    let shown = ["docker".to_string()].into_iter().chain(args.iter().cloned()).collect();
    Ok((docker(&args), shown, container))
}

/// Whether Docker's daemon, although it is root, cannot read `path`, by /proc/self/mountinfo: it is on a file system
/// that a program of the user's serves (FUSE), like that of the AppImage Katraineo runs from.
fn hidden_from_docker(mountinfo: &str, path: &Path) -> bool {
    let mut on = (0, false);
    for line in mountinfo.lines() {
        // 36 35 98:0 / /mount/point rw,noatime shared:1 - ext4 /dev/sda1 rw
        let Some((mount, file_system)) = line.split_once(" - ") else { continue };
        let Some(point) = mount.split(' ').nth(4) else { continue };
        let point = point.replace("\\040", " ").replace("\\011", "\t").replace("\\012", "\n").replace("\\134", "\\");
        if path.starts_with(&point) && point.len() >= on.0 {
            let mut fields = file_system.split(' ');
            let kind = fields.next().unwrap_or_default();
            let fuse = kind == "fuse" || kind.starts_with("fuse.");
            on = (point.len(), fuse && !fields.any(|f| f.split(',').any(|option| option == "allow_other")));
        }
    }
    on.1
}

/// `file` as a container can be given it: itself, or a copy in the build's folder `dir` when Docker cannot read it.
/// `role` is what KataGo uses it as; only the last file of each is kept.
pub fn reachable(file: &Path, dir: &Path, role: &str) -> Result<PathBuf, String> {
    let absolute = std::env::current_dir().map(|d| d.join(file)).unwrap_or_else(|_| file.to_path_buf());
    let real = absolute.canonicalize().unwrap_or_else(|_| absolute.clone());
    let mountinfo = fs::read_to_string("/proc/self/mountinfo").unwrap_or_default();
    if hidden_from_docker(&mountinfo, &real) {
        copy_once(&real, &dir.join("files").join(role))
            .map_err(|e| format!("Could not copy {} for Docker: {e}", file.display()))
    } else {
        Ok(absolute)
    }
}

/// The copy of `file` in `folder`, made unless it is there from before.
fn copy_once(file: &Path, folder: &Path) -> std::io::Result<PathBuf> {
    let copy = folder.join(file.file_name().unwrap_or_default());
    let source = fs::metadata(file)?;
    if fs::metadata(&copy)
        .is_ok_and(|m| m.len() == source.len() && m.modified().ok() == source.modified().ok() && m.modified().is_ok())
    {
        return Ok(copy);
    }
    if folder.exists() {
        fs::remove_dir_all(folder)?;
    }
    fs::create_dir_all(folder)?;
    fs::copy(file, &copy)?;
    // (last: a copy that was cut short has another time)
    fs::OpenOptions::new().write(true).open(&copy)?.set_modified(source.modified()?)?;
    Ok(copy)
}

/// Fetch the container's system from Docker Hub, 30 MB.
pub fn pull(cancel: &AtomicBool) -> Result<(), String> {
    let args = ["pull", "--quiet", IMAGE].map(String::from);
    let output = finish(docker(&args), PULL_TIMEOUT, cancel)?;
    if output.success {
        Ok(())
    } else {
        Err(format!("Docker could not download {IMAGE}: {}", last_lines(&output.stderr)))
    }
}

/// Unpacks NVIDIA's packages and KataGo, an AppImage, in the build's folder: `katago` starts the unpacked one from then
/// on. (Of NVIDIA's libraries, the .alt ones are for programs that ask for them.)
const UNPACK: &str = "\
for package in packages/*.deb; do dpkg-deb -x \"$package\" files; done
mkdir lib
find files -name 'lib*.so*' ! -name '*.alt.so*' -exec mv -t lib {} +
mv files/usr/share/doc licenses
./katago --appimage-extract > /dev/null
mv squashfs-root app
ln -sf app/AppRun katago";

/// Unpack what was downloaded to the build's folder `dir`, and try KataGo out: whether the container gets the graphics
/// card, and KataGo finds its libraries.
pub fn set_up(dir: &Path) -> Result<(), String> {
    let unpack = ["sh", "-ec", UNPACK].map(String::from);
    run_to_end(dir, &Access::default(), &unpack, "Unpacking KataGo in a container failed")?;
    let version = [dir.join("katago").to_string_lossy().into_owned(), "version".into()];
    let gpus = Access { gpus: true, ..Access::default() };
    run_to_end(dir, &gpus, &version, "KataGo does not start in a container")
}

fn run_to_end(dir: &Path, access: &Access, program: &[String], failed: &str) -> Result<(), String> {
    let (args, container) = run(dir, access, program)?;
    match finish(docker(&args), SETUP_TIMEOUT, &AtomicBool::new(false)) {
        Ok(output) if output.success => Ok(()),
        Ok(output) => Err(format!("{failed}: {}", last_lines(&format!("{}\n{}", output.stdout, output.stderr)))),
        Err(e) => {
            container.remove();
            Err(format!("{failed}: {e}"))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn test_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("katraineo-docker-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn finds_a_graphics_card_of_nvidias() {
        let devices = test_dir("pci");
        let add = |slot: &str, vendor: &str, class: &str| {
            fs::create_dir_all(devices.join(slot)).unwrap();
            fs::write(devices.join(slot).join("vendor"), format!("{vendor}\n")).unwrap();
            fs::write(devices.join(slot).join("class"), format!("{class}\n")).unwrap();
        };
        add("0000:00:02.0", "0x8086", "0x030000"); // Intel's graphics
        add("0000:01:00.1", "0x10de", "0x040300"); // the sound device of a card
        assert!(!has_nvidia_card(&devices));
        add("0000:01:00.0", "0x10de", "0x030200"); // a laptop's card, which no screen is connected to
        assert!(has_nvidia_card(&devices));
        assert!(!has_nvidia_card(&devices.join("none")));
        let _ = fs::remove_dir_all(&devices);
    }

    #[test]
    fn says_what_is_missing() {
        let working = json!({ "ServerVersion": "29.4.1", "OperatingSystem": "Ubuntu 26.04.1 LTS", "Runtimes": {
            "runc": {}, "nvidia": {} }, "DiscoveredDevices": null });
        let with = |changes: Value| {
            let mut info = working.clone();
            info.as_object_mut().unwrap().extend(changes.as_object().unwrap().clone());
            info
        };
        let found = |info: &Value, driver: &str, toolkit: bool| problem(Ok(info), driver, toolkit);
        assert_eq!(found(&working, "595.112.07\n", false), Some(Ok(())));
        assert_eq!(found(&working, "570.26", false), Some(Ok(())));
        for driver in ["", "560.35.03\n", "nouveau"] {
            assert_eq!(found(&working, driver, true), Some(Err(Problem::Driver)), "{driver:?}");
        }
        // the toolkit, by what Docker was told of it, the cards it found, or the toolkit's program
        let bare = with(json!({ "Runtimes": { "runc": {} } }));
        assert_eq!(found(&bare, "595.1", false), Some(Err(Problem::Toolkit)));
        assert_eq!(found(&bare, "595.1", true), Some(Ok(())));
        let cards = with(json!({ "Runtimes": {}, "DiscoveredDevices": [{ "ID": "nvidia.com/gpu=all" }] }));
        assert_eq!(found(&cards, "595.1", false), Some(Ok(())));
        let desktop = with(json!({ "OperatingSystem": "Docker Desktop" }));
        assert_eq!(found(&desktop, "595.1", true), Some(Err(Problem::Desktop)));
        // Podman's `docker`
        assert_eq!(found(&json!({ "host": {}, "store": {} }), "595.1", true), None);
        assert_eq!(serde_json::to_value(Problem::Toolkit).unwrap(), "toolkit");
    }

    #[test]
    fn tells_a_daemon_that_is_not_there_from_one_that_refuses() {
        let client = r#"{"ServerVersion":"","Runtimes":null,"ClientInfo":{"Version":"29.4.1"}}"#;
        let refused = "permission denied while trying to connect to the docker API at unix:///var/run/docker.sock\n";
        let stopped =
            "failed to connect to the docker API at unix:///var/run/docker.sock; check if the path is correct\n";
        let found = |stdout: &str, stderr: &str| problem(parse_info(stdout, stderr).as_ref(), "595.1", true);
        assert_eq!(found(client, refused), Some(Err(Problem::Permission)));
        assert_eq!(found(client, stopped), Some(Err(Problem::Daemon)));
        assert_eq!(found("", "docker: not a command\n"), Some(Err(Problem::Daemon)));
        // before Docker 29
        let older = r#"{"ServerErrors":["Got permission denied, permission denied"],"ClientInfo":{}}"#;
        assert_eq!(found(older, "errors pretty printing info\n"), Some(Err(Problem::Permission)));
        let working = r#"{"ServerVersion":"29.4.1","Runtimes":{"nvidia":{}},"ClientInfo":{}}"#;
        assert_eq!(found(working, ""), Some(Ok(())));
    }

    #[test]
    fn gives_the_container_what_katago_needs() {
        let dir = Path::new("/data/katago-cudadocker");
        let model = PathBuf::from("/models/a, b.bin.gz");
        let access = Access {
            files: vec![model.clone(), model, "/etc/a.cfg".into(), dir.join("files/model/c.bin.gz")],
            gpus: true,
            ..Access::default()
        };
        let program = ["/data/katago-cudadocker/katago", "analysis"].map(String::from);
        let args = run_args("name", dir, &access, &["name=seccomp,profile=builtin"], Some((1000, 1001)), &program);
        let has = |option: &str, value: &str| args.windows(2).any(|w| w == [option, value]);
        assert_eq!(args[..5], ["run", "--rm", "--interactive", "--name", "name"]);
        assert!(has("--gpus", "all") && has("--network", "none") && has("--user", "1000:1001"));
        assert!(has("--env", "LD_LIBRARY_PATH=/data/katago-cudadocker/lib"));
        assert!(!args.contains(&"--userns".to_string()));
        // each file once, and those in the folder with it
        let mounts: Vec<&String> =
            args.iter().zip(&args[1..]).filter(|(option, _)| *option == "--mount").map(|(_, value)| value).collect();
        assert_eq!(
            mounts,
            [
                r#"type=bind,"source=/data/katago-cudadocker","target=/data/katago-cudadocker""#,
                r#"type=bind,"source=/etc/a.cfg","target=/etc/a.cfg",readonly"#,
                r#"type=bind,"source=/models/a, b.bin.gz","target=/models/a, b.bin.gz",readonly"#,
            ]
        );
        assert_eq!(args[args.len() - 3..], [IMAGE, "/data/katago-cudadocker/katago", "analysis"]);
    }

    #[test]
    fn runs_as_the_user_in_every_kind_of_docker() {
        let dir = Path::new("/data/katago-cudadocker");
        let access = Access { network: true, folders: vec!["/data/contribute".into()], ..Access::default() };
        let args = |security: &[&str]| run_args("name", dir, &access, security, Some((1000, 1000)), &[]);
        let rootless = args(&["name=seccomp,profile=builtin", "name=rootless"]);
        assert!(!rootless.contains(&"--user".to_string()));
        let remapped = args(&["name=userns"]);
        assert!(remapped.windows(2).any(|w| w == ["--userns", "host"]));
        assert!(!remapped.contains(&"--network".to_string()) && !remapped.contains(&"--gpus".to_string()));
        assert!(remapped.contains(&r#"type=bind,"source=/data/contribute","target=/data/contribute""#.to_string()));
    }

    #[test]
    fn knows_what_docker_cannot_read() {
        let mountinfo = "\
29 1 259:2 / / rw,relatime shared:1 - ext4 /dev/nvme0n1p2 rw
99 29 0:55 / /tmp/.mount_KatraiAb12 ro,nosuid,nodev - fuse.Katraineo.AppImage Katraineo.AppImage ro,user_id=1000
98 29 0:56 / /media/my\\040disk rw - fuse.sshfs host: rw,user_id=1000,allow_other
97 29 8:1 / /media/windows rw - fuseblk /dev/sda1 rw,user_id=0
96 29 0:57 / /home/me/remote rw - fuse.sshfs host: rw,user_id=1000
95 96 0:58 / /home/me/remote/local rw - tmpfs tmpfs rw
";
        let hidden = |path: &str| hidden_from_docker(mountinfo, Path::new(path));
        assert!(hidden("/tmp/.mount_KatraiAb12/usr/lib/Katraineo/katrain/models/m.bin.gz"));
        assert!(hidden("/home/me/remote/m.bin.gz"));
        for path in [
            "/home/me/m.bin.gz",
            "/tmp/.mount_KatraiAb123/m.bin.gz",
            "/media/my disk/m.bin.gz",
            "/media/windows/m.bin.gz",
            "/home/me/remote/local/m.bin.gz",
        ] {
            assert!(!hidden(path), "{path}");
        }
        assert!(!hidden_from_docker("", Path::new("/a")));
    }

    #[test]
    fn copies_a_file_once() {
        let dir = test_dir("copy");
        let (file, folder) = (dir.join("a.cfg"), dir.join("files/config"));
        fs::write(&file, "one").unwrap();
        let copy = copy_once(&file, &folder).unwrap();
        assert_eq!(copy, folder.join("a.cfg"));
        assert_eq!(fs::read_to_string(&copy).unwrap(), "one");
        // the same file: the copy stays
        let mark = folder.join("mark");
        fs::write(&mark, "").unwrap();
        assert_eq!(copy_once(&file, &folder).unwrap(), copy);
        assert!(mark.exists());
        // changed, with the same length
        fs::write(&file, "two").unwrap();
        let later = SystemTime::now() + Duration::from_secs(60);
        fs::OpenOptions::new().write(true).open(&file).unwrap().set_modified(later).unwrap();
        assert_eq!(fs::read_to_string(copy_once(&file, &folder).unwrap()).unwrap(), "two");
        assert!(!mark.exists(), "only the last file is kept");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn is_one_of_the_builds() {
        let exe = Path::new("/data/katago-cudadocker/katago");
        assert_eq!(folder(exe), Some(Path::new("/data/katago-cudadocker")));
        assert_eq!(FOLDER, format!("katago-{BUILD}"));
        for other in ["/data/katago-cuda/katago", "/opt/katago", "katago"] {
            assert_eq!(folder(Path::new(other)), None, "{other}");
        }
    }

    /// The whole way with a real Docker and a real graphics card, but a KataGo and packages made here:
    /// `cargo test docker -- --ignored`
    #[cfg(target_os = "linux")]
    #[test]
    #[ignore = "needs Docker, an NVIDIA card and the NVIDIA Container Toolkit"]
    fn runs_a_program_in_a_container() {
        use std::io::{BufRead, BufReader, Write};
        use std::os::unix::fs::PermissionsExt;

        let _alone = crate::STARTS_PROGRAMS.lock().unwrap_or_else(|e| e.into_inner());
        assert_eq!(offer(), Some(Ok(())));
        pull(&AtomicBool::new(false)).unwrap();
        let dir = test_dir("run").join("a, \"b\"").join(FOLDER);
        let package = dir.join("package");
        for (path, text) in [
            ("packages/none", ""),
            ("package/DEBIAN/control", "Package: a\nVersion: 1\nArchitecture: all\nMaintainer: a\nDescription: a\n"),
            ("package/usr/local/cuda-12.8/lib/liba.so.1", "a"),
            ("package/usr/local/cuda-12.8/lib/liba.alt.so.1", "not needed"),
            ("package/usr/share/doc/a/copyright", "a license"),
            (
                "katago",
                "#!/bin/sh\n[ \"$1\" = --appimage-extract ] || exit 4\nmkdir squashfs-root\nmv AppRun squashfs-root\n",
            ),
            (
                "AppRun",
                "#!/bin/bash\n\
                 nvidia-smi --list-gpus || exit 5\n\
                 [ -e \"$LD_LIBRARY_PATH/liba.so.1\" ] || exit 6\n\
                 [ \"$1\" = version ] && exit\n\
                 cat \"$2\"; echo written > written; echo x 2>/dev/null >> \"$2\" || echo 'read only'\n\
                 while read line; do echo \"got $line\"; done\n",
            ),
        ] {
            let path = dir.join(path);
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(&path, text).unwrap();
            fs::set_permissions(&path, fs::Permissions::from_mode(0o755)).unwrap();
        }
        let build = ["dpkg-deb", "--build", "package", "packages/a.deb"].map(String::from);
        run_to_end(&dir, &Access::default(), &build, "dpkg-deb").unwrap();
        fs::remove_dir_all(&package).unwrap();

        set_up(&dir).unwrap();
        assert_eq!(fs::read_link(dir.join("katago")).unwrap(), Path::new("app/AppRun"));
        assert!(dir.join("lib/liba.so.1").is_file() && !dir.join("lib/liba.alt.so.1").exists());
        assert!(dir.join("licenses/a/copyright").is_file());

        let model = dir.parent().unwrap().join("model");
        fs::write(&model, "the model\n").unwrap();
        let args = ["analysis".to_string(), model.to_string_lossy().into_owned()];
        let access = Access { files: vec![model], gpus: true, ..Access::default() };
        let (mut cmd, _, container) = command(&dir, &dir.join("katago"), &args, &access).unwrap();
        let mut child = cmd.stdin(Stdio::piped()).stdout(Stdio::piped()).spawn().unwrap();
        let mut lines = BufReader::new(child.stdout.take().unwrap()).lines().map(Result::unwrap);
        assert!(lines.next().unwrap().starts_with("GPU 0: NVIDIA"));
        assert_eq!(lines.next().unwrap(), "the model");
        assert_eq!(lines.next().unwrap(), "read only");
        let mut stdin = child.stdin.take().unwrap();
        stdin.write_all(b"a query\n").unwrap();
        assert_eq!(lines.next().unwrap(), "got a query");
        assert_eq!(owner(&dir.join("written")), owner(&dir), "the files it writes are the user's");

        let running = || {
            let args = ["ps", "--all", "--quiet", "--filter", &format!("name={}", container.0)].map(String::from);
            !finish(docker(&args), INFO_TIMEOUT, &AtomicBool::new(false)).unwrap().stdout.is_empty()
        };
        assert!(running());
        kill(&mut child, Some(&container));
        let deadline = Instant::now() + Duration::from_secs(10);
        while running() {
            assert!(Instant::now() < deadline, "the container goes on");
            thread::sleep(Duration::from_millis(50));
        }
        // a program that fails says why
        let failed =
            run_to_end(&dir, &Access::default(), &["sh", "-c", "echo why >&2; exit 1"].map(String::from), "It");
        assert_eq!(failed, Err("It: why".into()));
        let _ = fs::remove_dir_all(dir.parent().unwrap().parent().unwrap());
    }

    #[cfg(unix)]
    #[test]
    fn stops_a_command_that_takes_too_long() {
        let _alone = crate::STARTS_PROGRAMS.lock().unwrap_or_else(|e| e.into_inner());
        let sh = |script: &str| {
            let mut cmd = Command::new("sh");
            cmd.args(["-c", script]);
            cmd
        };
        let (soon, late) = (Duration::from_millis(100), Duration::from_secs(20));
        let go_on = AtomicBool::new(false);
        let output = finish(sh("echo out; echo 'a\n\nb' >&2; exit 3"), late, &go_on).unwrap();
        assert_eq!((output.success, output.stdout.as_str()), (false, "out\n"));
        assert_eq!(last_lines(&output.stderr), "a\nb");
        assert_eq!(finish(sh("exec sleep 30"), soon, &go_on).err().unwrap(), "no answer within 0 s");
        assert_eq!(finish(sh("exec sleep 30"), late, &AtomicBool::new(true)).err().unwrap(), "cancelled");
    }
}
