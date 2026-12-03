//! KataGo model files, and downloads of KataGo's release builds (CUDA, TensorRT, ROCm, ONNX Runtime and the CPU
//! builds).

use std::collections::{BTreeSet, HashMap};
use std::io;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

use futures_util::StreamExt;
use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, State};
use tokio::io::AsyncWriteExt;

use crate::{docker, paths};

/// Downloads in flight, keyed by file name -> cancellation flag, so a second click does not start
/// the same download twice and the UI can cancel an active transfer cleanly.
#[derive(Default)]
pub struct Downloads(Mutex<HashMap<String, Arc<AtomicBool>>>);

#[derive(Serialize)]
pub struct ModelFile {
    /// Absolute path (or a "katrain/..." path for the bundled model).
    path: String,
    name: String,
    size: u64,
}

#[derive(Clone, Serialize)]
struct Progress {
    name: String,
    received: u64,
    total: Option<u64>,
    done: bool,
    cancelled: bool,
    error: Option<String>,
    path: Option<String>,
}

/// A release build of KataGo that the engine settings can download (src/ui/dialogs/KatagoBuilds.tsx), besides the
/// bundled one (OpenCL; Metal on macOS).
struct Release {
    /// as in src/core/katagoBuilds.ts
    id: &'static str,
    version: &'static str,
    windows: Option<Asset>,
    linux: Option<Asset>,
    /// what runs the network in an ONNX Runtime build, which does not start unless it is told
    onnx_provider: Option<&'static str>,
}

/// The file of a release for a system: the build's part of its name, and the size and the SHA-256 that GitHub lists.
struct Asset {
    part: &'static str,
    size: u64,
    sha256: &'static str,
}

const CUDA_VERSION: &str = "v1.18.2";
const CUDA_LINUX: Asset = Asset {
    part: "cuda12.8-cudnn9.8.0",
    size: 51_350_638,
    sha256: "2cb197fc9bc2050f29112abb5b83cdbad63936cb4605d6e199772aedc9806c02",
};

/// KataGo releases these for x64 Windows and Linux only. CUDA comes from v1.18.2, a release of the CUDA backend alone.
/// ROCm for Windows brings AMD's libraries along, in an archive for each family of graphics cards. The build for Docker
/// is the same CUDA one, with the libraries it needs (docker.rs).
const KATAGO_BUILDS: &[Release] = &[
    Release {
        id: "cuda",
        version: CUDA_VERSION,
        windows: Some(Asset {
            part: "cuda12.8-cudnn9.8.0",
            size: 10_173_580,
            sha256: "69a94227afaaf268634134805b9469f9f482760ee6c986d315d89525de0eefa2",
        }),
        linux: Some(CUDA_LINUX),
        onnx_provider: None,
    },
    Release { id: "cudadocker", version: CUDA_VERSION, windows: None, linux: Some(CUDA_LINUX), onnx_provider: None },
    Release {
        id: "tensorrt",
        version: "v1.18.1",
        windows: Some(Asset {
            part: "trt10.9.0-cuda12.8",
            size: 8_375_820,
            sha256: "49b7229803b2ccee5205cc9d1f7b1a37790469405324de5e5acaafe7a8a9172a",
        }),
        linux: Some(Asset {
            part: "trt10.9.0-cuda12.8",
            size: 43_122_191,
            sha256: "dbf9d2929f980f15fcec3be598f052f9c9ae6ac1e1ac33c120e9c4df40facfe6",
        }),
        onnx_provider: None,
    },
    Release {
        id: "rocm",
        version: "v1.18.1",
        windows: None,
        linux: Some(Asset {
            part: "rocm7.14.0",
            size: 85_571_470,
            sha256: "f392514b335489a1a99158171f2dd6b00aee5cfcec31f097d59e098f1cf100b4",
        }),
        onnx_provider: None,
    },
    Release {
        id: "rocm103x",
        version: "v1.18.1",
        windows: Some(Asset {
            part: "rocm7.13-gfx103X",
            size: 217_380_864,
            sha256: "1786cf55cd474cc240c12f65ba2d9971e35f8d057bd019ae570ec615476c9d59",
        }),
        linux: None,
        onnx_provider: None,
    },
    Release {
        id: "rocm110x",
        version: "v1.18.1",
        windows: Some(Asset {
            part: "rocm7.13-gfx110X",
            size: 221_478_994,
            sha256: "2b89770a36dafe66ed90731aceb7f6f84ba082f50da39b9ef0d606c4d2af481a",
        }),
        linux: None,
        onnx_provider: None,
    },
    Release {
        id: "rocm1151",
        version: "v1.18.1",
        windows: Some(Asset {
            part: "rocm7.13-gfx1151",
            size: 176_153_193,
            sha256: "e9c7496825ed88c8312191e6df4ae185e0363014fe6e689856da2144743ec142",
        }),
        linux: None,
        onnx_provider: None,
    },
    Release {
        id: "rocm120x",
        version: "v1.18.1",
        windows: Some(Asset {
            part: "rocm7.13-gfx120X",
            size: 556_862_129,
            sha256: "f98f20b204d2ebb996959764e94453ccf996099ea6f46f377d6649180c5c38b3",
        }),
        linux: None,
        onnx_provider: None,
    },
    Release {
        id: "openvino",
        version: "v1.18.1",
        windows: Some(Asset {
            part: "onnx-openvino2026.2.1",
            size: 86_695_392,
            sha256: "3bde52d034e59949d8527cfafdff5a854425048faca0a448788766dfd79bd039",
        }),
        linux: Some(Asset {
            part: "onnx-openvino",
            size: 120_160_187,
            sha256: "e8884c576117f901d96184c9158db21c17a012a7b3093964a65aaf79fe0b87f9",
        }),
        onnx_provider: Some("openvino"),
    },
    Release {
        id: "directml",
        version: "v1.18.1",
        windows: Some(Asset {
            part: "onnx1.24.4-directml",
            size: 23_584_379,
            sha256: "cc5ab3923344a2c35b023307794850b5453f1f7ebbd80b7372bf4485d9ce37ee",
        }),
        linux: None,
        onnx_provider: Some("directml"),
    },
    Release {
        id: "eigenavx2",
        version: "v1.18.1",
        windows: Some(Asset {
            part: "eigenavx2",
            size: 5_899_607,
            sha256: "0d62ffa41ee04dd89dd1b80fe45e306c837231cb1e2dccb4f5780d0ca7c313db",
        }),
        linux: Some(Asset {
            part: "eigenavx2",
            size: 41_821_245,
            sha256: "33e79780dbe3bf6ee859e16f64952cdfc90f7210c8f71ad978ffcba85ad20d79",
        }),
        onnx_provider: None,
    },
    Release {
        id: "eigen",
        version: "v1.18.1",
        windows: Some(Asset {
            part: "eigen",
            size: 5_903_072,
            sha256: "074485cf150c38aa3bb14ac9f54f2952ffefbceb44673709bbb8a83650bf95d6",
        }),
        linux: Some(Asset {
            part: "eigen",
            size: 41_780_528,
            sha256: "993b642601e806037003d11e43775e7b4fc65281aed9b9469b7122f18fc16811",
        }),
        onnx_provider: None,
    },
];

/// A KataGo build to download: from where, its size and SHA-256, the executable in it, and the folder of the app data
/// folder it goes to.
#[derive(Debug, PartialEq)]
pub struct KatagoBuild {
    pub url: String,
    pub size: u64,
    pub sha256: &'static str,
    pub exe_name: &'static str,
    pub dir: String,
    pub label: String,
}

/// The build `id` of KataGo for `os` and `arch` (as std::env::consts names them), or None when KataGo has none.
pub fn katago_build(os: &str, arch: &str, id: &str) -> Option<KatagoBuild> {
    let release = KATAGO_BUILDS.iter().find(|b| b.id == id)?;
    let (asset, exe_name) = match (os, arch) {
        ("windows", "x86_64") => (release.windows.as_ref()?, "katago.exe"),
        ("linux", "x86_64") => (release.linux.as_ref()?, "katago"),
        _ => return None,
    };
    let (version, part) = (release.version, asset.part);
    Some(KatagoBuild {
        url: format!(
            "https://github.com/lightvector/KataGo/releases/download/{version}/katago-{version}-{part}-{os}-x64.zip"
        ),
        size: asset.size,
        sha256: asset.sha256,
        exe_name,
        dir: format!("katago-{id}"),
        label: format!("KataGo {version} ({part})"),
    })
}

/// A build there is for this computer, how large its download is, and what is missing to run it, if that is known.
#[derive(Debug, PartialEq, Serialize)]
pub struct AvailableBuild {
    id: &'static str,
    size: u64,
    problem: Option<docker::Problem>,
}

/// `in_docker` is what docker.rs says about this computer.
fn available_builds(os: &str, arch: &str, in_docker: Option<Result<(), docker::Problem>>) -> Vec<AvailableBuild> {
    let available = |b: &Release| {
        let size = katago_build(os, arch, b.id)?.size;
        Some(if b.id == docker::BUILD {
            let libraries: u64 = docker::PACKAGES.iter().map(|p| p.size).sum();
            AvailableBuild { id: b.id, size: size + libraries, problem: in_docker?.err() }
        } else {
            AvailableBuild { id: b.id, size, problem: None }
        })
    };
    KATAGO_BUILDS.iter().filter_map(available).collect()
}

/// The builds of KataGo that can be downloaded for this computer.
#[tauri::command]
pub async fn katago_builds() -> Result<Vec<AvailableBuild>, String> {
    // (asks Docker, which may take its time)
    let in_docker = blocking(|| Ok(docker::offer())).await?;
    Ok(available_builds(std::env::consts::OS, std::env::consts::ARCH, in_docker))
}

async fn blocking<T: Send + 'static>(f: impl FnOnce() -> Result<T, String> + Send + 'static) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(f).await.map_err(|e| e.to_string())?
}

/// The ONNX Runtime provider of the downloaded build that `exe` is of, by its folder, if it is such a build.
pub fn onnx_provider(exe: &Path) -> Option<&'static str> {
    let folder = exe.parent()?.file_name()?.to_str()?;
    KATAGO_BUILDS.iter().find(|b| folder.strip_prefix("katago-") == Some(b.id))?.onnx_provider
}

/// What KataGo's configuration has to be given for the build that `exe` is of, as "key=value": an ONNX Runtime build
/// needs to know what to run on, and compiles the network for it at every start unless it has a folder to keep that
/// in. What the user's `config` sets stays as it is.
pub fn build_overrides(exe: &Path, config: &str) -> Vec<String> {
    let Some(provider) = onnx_provider(exe) else { return Vec::new() };
    let is_set = |key: &str| {
        config.lines().any(|line| line.trim_start().strip_prefix(key).is_some_and(|l| l.trim_start().starts_with('=')))
    };
    let mut settings = vec![("onnxProvider", provider)];
    if provider == "openvino" {
        // (relative to KataGo's folder, in which it is started)
        settings.push(("onnxOpenVINOCacheDir", "openvino-cache"));
    }
    settings.into_iter().filter(|(key, _)| !is_set(key)).map(|(key, value)| format!("{key}={value}")).collect()
}

/// The SHA-256 of a file, in lower-case hex.
fn file_sha256(path: &Path) -> Result<String, String> {
    use sha2::{Digest, Sha256};
    let mut file = std::fs::File::open(path).map_err(|e| format!("Could not open {}: {e}", path.display()))?;
    let mut hasher = Sha256::new();
    io::copy(&mut file, &mut hasher).map_err(|e| format!("Could not read {}: {e}", path.display()))?;
    Ok(hasher.finalize().iter().map(|b| format!("{b:02x}")).collect())
}

/// Where downloaded models go: <app data>/models.
fn download_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?.join("models");
    std::fs::create_dir_all(&dir).map_err(|e| format!("Could not create {}: {e}", dir.display()))?;
    Ok(dir)
}

fn is_model(p: &Path) -> bool {
    let name = p.file_name().and_then(|n| n.to_str()).unwrap_or("");
    (name.ends_with(".bin.gz") || name.ends_with(".txt.gz")) && !name.contains(".part")
}

/// Models in the bundled models folder, the download folder, the Python KaTrain data folder (~/.katrain),
/// and next to any model paths currently configured.
#[tauri::command]
pub fn list_models(app: AppHandle, extra_paths: Vec<String>) -> Result<Vec<ModelFile>, String> {
    let mut dirs: Vec<(PathBuf, bool)> = vec![(paths::resolve_resource(&app, "katrain/models"), true)];
    dirs.push((download_dir(&app)?, false));
    if let Ok(home) = app.path().home_dir() {
        dirs.push((home.join(".katrain"), false));
    }
    for p in extra_paths.iter().filter(|p| !p.trim().is_empty()) {
        let resolved = paths::resolve_resource(&app, p.trim());
        let dir =
            if resolved.is_dir() { resolved } else { resolved.parent().map(Path::to_path_buf).unwrap_or(resolved) };
        dirs.push((dir, p.trim().starts_with("katrain")));
    }
    let mut seen = BTreeSet::new();
    let mut out = Vec::new();
    for (dir, bundled) in dirs {
        let Ok(entries) = std::fs::read_dir(&dir) else { continue };
        for entry in entries.flatten() {
            let path = entry.path();
            if !path.is_file() || !is_model(&path) {
                continue;
            }
            let canonical = path.canonicalize().unwrap_or(path.clone());
            if !seen.insert(canonical) {
                continue;
            }
            let name = path.file_name().and_then(|n| n.to_str()).unwrap_or_default().to_string();
            let shown = if bundled && dir == paths::resolve_resource(&app, "katrain/models") {
                format!("katrain/models/{name}")
            } else {
                path.to_string_lossy().into_owned()
            };
            let size = entry.metadata().map(|m| m.len()).unwrap_or(0);
            out.push(ModelFile { path: shown, name, size });
        }
    }
    Ok(out)
}

fn client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .user_agent(concat!("Katraineo/", env!("CARGO_PKG_VERSION")))
        .build()
        .map_err(|e| e.to_string())
}

/// Resolve katagotraining.org's "latest"/"strongest" endpoints to a model URL.
#[tauri::command]
pub async fn resolve_model_endpoint(url: String) -> Result<String, String> {
    if !url.starts_with("https://katagotraining.org/") {
        return Err("only katagotraining.org endpoints are supported".into());
    }
    let res = client()?.get(&url).send().await.map_err(|e| e.to_string())?;
    if !res.status().is_success() {
        return Err(format!("{url} returned {}", res.status()));
    }
    let json: serde_json::Value = res.json().await.map_err(|e| e.to_string())?;
    json.get("model_file")
        .and_then(|v| v.as_str())
        .map(String::from)
        .ok_or_else(|| format!("{url} did not return a model_file"))
}

/// Allowed download hosts: the ones KaTrain's model list points at.
fn allowed(url: &str) -> bool {
    [
        "https://github.com/lightvector/KataGo/releases/download/",
        "https://media.katagotraining.org/",
        "https://d3dndmfyhecmj0.cloudfront.net/",
    ]
    .iter()
    .any(|prefix| url.starts_with(prefix))
}

fn model_file_name(url: &str) -> String {
    url.rsplit('/').next().unwrap_or_default().to_string()
}

/// Request cancellation of an in-flight model download.
#[tauri::command]
pub fn cancel_model_download(state: State<'_, Downloads>, url: String) -> Result<(), String> {
    let file_name = model_file_name(&url);
    let active = state.0.lock().map_err(|e| e.to_string())?;
    if let Some(flag) = active.get(&file_name) {
        flag.store(true, Ordering::Relaxed);
    }
    Ok(())
}

/// Download a model into the download folder, reporting progress as "model-download" events.
/// Returns the saved path.
#[tauri::command]
pub async fn download_model(
    app: AppHandle,
    state: State<'_, Downloads>,
    name: String,
    url: String,
) -> Result<String, String> {
    if !allowed(&url) {
        return Err(format!("Refusing to download from {url}"));
    }
    let file_name = model_file_name(&url);
    if file_name.is_empty()
        || file_name.contains("..")
        || !(file_name.ends_with(".bin.gz") || file_name.ends_with(".txt.gz"))
    {
        return Err(format!("Unexpected model file name in {url}"));
    }
    let cancel = Arc::new(AtomicBool::new(false));
    {
        let mut active = state.0.lock().map_err(|e| e.to_string())?;
        if active.contains_key(&file_name) {
            return Err(format!("{file_name} is already downloading"));
        }
        active.insert(file_name.clone(), cancel.clone());
    }
    let transfer = Transfer { event: "model-download", name: &name, before: 0, total: None };
    let result = match download_dir(&app) {
        Ok(dir) => do_download(&app, &transfer, &url, &dir, &file_name, &cancel).await,
        Err(e) => Err(e),
    };
    if let Ok(mut active) = state.0.lock() {
        active.remove(&file_name);
    }
    let report = |done: bool, cancelled: bool, error: Option<String>, path: Option<String>| {
        let _ = app.emit(
            "model-download",
            Progress { name: name.clone(), received: 0, total: None, done, cancelled, error, path },
        );
    };
    match &result {
        Ok(path) => report(true, false, None, Some(path.clone())),
        Err(e) if e == "cancelled" => report(true, true, None, None),
        Err(e) => report(true, false, Some(e.clone()), None),
    }
    result
}

fn this_build(id: &str) -> Result<KatagoBuild, String> {
    katago_build(std::env::consts::OS, std::env::consts::ARCH, id).ok_or_else(|| {
        if std::env::consts::OS == "macos" {
            "KataGo releases no other builds for macOS: the bundled one uses Metal. For a CPU build, install KataGo with `brew install katago` and select `/opt/homebrew/bin/katago`.".into()
        } else {
            format!("KataGo releases no {id} build for this computer")
        }
    })
}

/// The executable of KataGo's build `id`, when it has been downloaded.
#[tauri::command]
pub fn downloaded_katago(app: AppHandle, build: String) -> Result<Option<String>, String> {
    let spec = this_build(&build)?;
    let exe = app.path().app_data_dir().map_err(|e| e.to_string())?.join(&spec.dir).join(spec.exe_name);
    Ok(exe.is_file().then(|| exe.to_string_lossy().into_owned()))
}

/// Download KataGo's build `id` for this computer, check it against the SHA-256 of its release, and unpack it into
/// `<app data>/katago-<id>`; the path of its executable.
#[tauri::command]
pub async fn download_katago(app: AppHandle, state: State<'_, Downloads>, build: String) -> Result<String, String> {
    let spec = this_build(&build)?;
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?.join(&spec.dir);
    let exe_path = dir.join(spec.exe_name);
    let key = format!("{}.zip", spec.dir);
    let cancel = Arc::new(AtomicBool::new(false));
    {
        let mut active = state.0.lock().map_err(|e| e.to_string())?;
        if active.contains_key(&key) {
            return Err(format!("{} is already downloading", spec.label));
        }
        active.insert(key.clone(), cancel.clone());
    }
    let name = spec.label.clone();
    let downloaded = if build == docker::BUILD {
        download_for_docker(&app, &spec, &dir, &cancel).await
    } else {
        download_build(&app, &spec, &dir, &cancel).await
    };
    let result = downloaded.map(|()| exe_path.to_string_lossy().into_owned());
    if let Ok(mut active) = state.0.lock() {
        active.remove(&key);
    }
    let report = |done: bool, cancelled: bool, error: Option<String>, path: Option<String>| {
        let _ = app.emit(
            "katago-download",
            Progress { name: name.clone(), received: 0, total: None, done, cancelled, error, path },
        );
    };
    match &result {
        Ok(path) => report(true, false, None, Some(path.clone())),
        Err(e) if e == "cancelled" => report(true, true, None, None),
        Err(e) => report(true, false, Some(e.clone()), None),
    }
    result
}

fn damaged(name: &str) -> String {
    format!("The download of {name} is damaged: it is not the file that was released")
}

/// Download a build and unpack it into `dir`.
async fn download_build(app: &AppHandle, spec: &KatagoBuild, dir: &Path, cancel: &AtomicBool) -> Result<(), String> {
    std::fs::create_dir_all(dir).map_err(|e| format!("Could not create {}: {e}", dir.display()))?;
    let transfer = Transfer { event: "katago-download", name: &spec.label, before: 0, total: None };
    let zip_path = PathBuf::from(do_download(app, &transfer, &spec.url, dir, "katago.zip", cancel).await?);
    let (dir, sha256, exe_name, damaged) = (dir.to_path_buf(), spec.sha256, spec.exe_name, damaged(&spec.label));
    // (up to 1.8 GB)
    blocking(move || {
        let unpacked = match file_sha256(&zip_path) {
            Ok(sum) if sum == sha256 => extract_katago_zip(&zip_path, &dir, exe_name),
            Ok(_) => Err(damaged),
            Err(e) => Err(e),
        };
        let _ = std::fs::remove_file(&zip_path);
        unpacked
    })
    .await
}

/// Download a build and the libraries it needs, and set it up for its container (docker.rs), in a folder next to `dir`
/// that becomes `dir` once KataGo starts in it. When that fails, the files that came are kept for another try.
async fn download_for_docker(
    app: &AppHandle,
    spec: &KatagoBuild,
    dir: &Path,
    cancel: &Arc<AtomicBool>,
) -> Result<(), String> {
    let new = dir.with_extension("new");
    let packages = new.join("packages");
    std::fs::create_dir_all(&packages).map_err(|e| format!("Could not create {}: {e}", packages.display()))?;
    let downloaded = async {
        // first, as it says whether Docker works at all
        let cancel_pull = cancel.clone();
        blocking(move || docker::pull(&cancel_pull)).await?;
        let mut files = vec![(spec.url.clone(), "katago.zip", spec.size, spec.sha256)];
        files.extend(docker::PACKAGES.iter().map(|p| (p.url(), p.file, p.size, p.sha256)));
        let total = files.iter().map(|(_, _, size, _)| size).sum();
        let mut before = 0;
        for (url, file, size, sha256) in files {
            let path = packages.join(file);
            let is_there = |path: PathBuf| blocking(move || Ok(path.is_file() && file_sha256(&path)? == sha256));
            if !is_there(path.clone()).await? {
                let transfer = Transfer { event: "katago-download", name: &spec.label, before, total: Some(total) };
                do_download(app, &transfer, &url, &packages, file, cancel).await?;
                if !is_there(path.clone()).await? {
                    let _ = std::fs::remove_file(&path);
                    return Err(damaged(file));
                }
            }
            before += size;
        }
        Ok(())
    };
    if let Err(e) = downloaded.await {
        if e == "cancelled" {
            let _ = std::fs::remove_dir_all(&new);
        }
        return Err(e);
    }
    let (dir, exe_name) = (dir.to_path_buf(), spec.exe_name);
    blocking(move || set_up_for_docker(&new, &dir, exe_name)).await
}

/// Set the build for Docker up in `new`, which has what was downloaded in `packages`, and put it in the place of `dir`.
fn set_up_for_docker(new: &Path, dir: &Path, exe_name: &str) -> Result<(), String> {
    let set_up = || -> io::Result<Result<(), String>> {
        // what an earlier try left
        for entry in std::fs::read_dir(new)? {
            let entry = entry?;
            if entry.file_name() == "packages" {
                continue;
            } else if entry.file_type()?.is_dir() {
                std::fs::remove_dir_all(entry.path())?;
            } else {
                std::fs::remove_file(entry.path())?;
            }
        }
        let done =
            extract_katago_zip(&new.join("packages/katago.zip"), new, exe_name).and_then(|()| docker::set_up(new));
        if done.is_ok() {
            for unpacked in ["packages", "files"] {
                std::fs::remove_dir_all(new.join(unpacked))?;
            }
            if dir.exists() {
                std::fs::remove_dir_all(dir)?;
            }
            std::fs::rename(new, dir)?;
        }
        Ok(done)
    };
    set_up().map_err(|e| format!("Could not set up {}: {e}", dir.display()))?
}

/// Unpack a KataGo release archive into `dest_dir`, with its folders (ROCm's libraries look for their files next to
/// them), but without the readme and the example configurations. The executable comes last: when it is there, so is
/// everything it needs.
fn extract_katago_zip(zip_path: &Path, dest_dir: &Path, exe_name: &str) -> Result<(), String> {
    let file = std::fs::File::open(zip_path).map_err(|e| format!("Could not open {}: {e}", zip_path.display()))?;
    let mut archive = zip::ZipArchive::new(file).map_err(|e| format!("Invalid KataGo archive: {e}"))?;
    let exe = archive.index_for_name(exe_name).ok_or_else(|| format!("Archive did not contain {exe_name}"))?;
    for i in (0..archive.len()).filter(|&i| i != exe).chain([exe]) {
        let mut entry = archive.by_index(i).map_err(|e| format!("Invalid KataGo archive: {e}"))?;
        // (None for a path out of the folder)
        let Some(name) = entry.enclosed_name() else { continue };
        let unused = name.extension().is_some_and(|x| x == "cfg" || x == "txt");
        if entry.is_dir() || unused {
            continue;
        }
        let target = dest_dir.join(&name);
        if let Some(folder) = target.parent() {
            std::fs::create_dir_all(folder).map_err(|e| format!("Could not create {}: {e}", folder.display()))?;
        }
        let written = if i == exe { dest_dir.join(format!("{exe_name}.part")) } else { target.clone() };
        std::fs::File::create(&written)
            .and_then(|mut out| io::copy(&mut entry, &mut out))
            .map_err(|e| format!("Could not write {}: {e}", written.display()))?;
        if i == exe {
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                let _ = std::fs::set_permissions(&written, std::fs::Permissions::from_mode(0o755));
            }
            std::fs::rename(&written, &target).map_err(|e| format!("Could not write {}: {e}", target.display()))?;
        }
    }
    Ok(())
}

/// What the progress events of a download say: for a file that is not the only one, with the size of those before it,
/// and of all.
struct Transfer<'a> {
    event: &'a str,
    name: &'a str,
    before: u64,
    total: Option<u64>,
}

impl Transfer<'_> {
    fn report(&self, app: &AppHandle, received: u64, size: Option<u64>) {
        let (received, total) = (self.before + received, self.total.or(size));
        let _ = app.emit(
            self.event,
            Progress {
                name: self.name.into(),
                received,
                total,
                done: false,
                cancelled: false,
                error: None,
                path: None,
            },
        );
    }
}

/// Download `url` to the file `file_name` in `dir`; its path.
async fn do_download(
    app: &AppHandle,
    transfer: &Transfer<'_>,
    url: &str,
    dir: &Path,
    file_name: &str,
    cancel: &AtomicBool,
) -> Result<String, String> {
    let name = transfer.name;
    let target = dir.join(file_name);
    let part = dir.join(format!("{file_name}.part"));
    let res = client()?.get(url).send().await.map_err(|e| format!("Download of {name} failed: {e}"))?;
    if !res.status().is_success() {
        return Err(format!("Download of {name} failed: HTTP {}", res.status()));
    }
    let total = res.content_length();
    let mut file =
        tokio::fs::File::create(&part).await.map_err(|e| format!("Could not create {}: {e}", part.display()))?;
    let mut received: u64 = 0;
    let mut last_report: u64 = 0;
    let mut stream = res.bytes_stream();
    while let Some(chunk) = stream.next().await {
        if cancel.load(Ordering::Relaxed) {
            drop(file);
            let _ = tokio::fs::remove_file(&part).await;
            return Err("cancelled".into());
        }
        let chunk = match chunk {
            Ok(c) => c,
            Err(e) => {
                drop(file);
                let _ = tokio::fs::remove_file(&part).await;
                return Err(format!("Download of {name} failed: {e}"));
            }
        };
        file.write_all(&chunk).await.map_err(|e| e.to_string())?;
        received += chunk.len() as u64;
        if received - last_report > 1 << 20 {
            last_report = received;
            transfer.report(app, received, total);
        }
    }
    if cancel.load(Ordering::Relaxed) {
        drop(file);
        let _ = tokio::fs::remove_file(&part).await;
        return Err("cancelled".into());
    }
    file.flush().await.map_err(|e| e.to_string())?;
    drop(file);
    transfer.report(app, received, total);
    tokio::fs::rename(&part, &target).await.map_err(|e| format!("Could not move {}: {e}", part.display()))?;
    Ok(target.to_string_lossy().into_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resolves_the_katago_builds_per_os_and_backend() {
        let cuda = katago_build("linux", "x86_64", "cuda").unwrap();
        assert_eq!(
            cuda.url,
            "https://github.com/lightvector/KataGo/releases/download/v1.18.2/katago-v1.18.2-cuda12.8-cudnn9.8.0-linux-x64.zip"
        );
        assert_eq!(cuda.exe_name, "katago");
        assert_eq!(cuda.dir, "katago-cuda");
        assert_eq!(cuda.sha256, "2cb197fc9bc2050f29112abb5b83cdbad63936cb4605d6e199772aedc9806c02");
        let trt = katago_build("windows", "x86_64", "tensorrt").unwrap();
        assert_eq!(
            trt.url,
            "https://github.com/lightvector/KataGo/releases/download/v1.18.1/katago-v1.18.1-trt10.9.0-cuda12.8-windows-x64.zip"
        );
        assert_eq!(trt.exe_name, "katago.exe");
        assert_eq!(trt.label, "KataGo v1.18.1 (trt10.9.0-cuda12.8)");
        // the CPU fallback keeps its folder
        let eigen = katago_build("windows", "x86_64", "eigen").unwrap();
        assert!(eigen.url.ends_with("/v1.18.1/katago-v1.18.1-eigen-windows-x64.zip"));
        assert_eq!(eigen.dir, "katago-eigen");
        assert!(katago_build("linux", "x86_64", "eigenavx2").unwrap().url.ends_with("-eigenavx2-linux-x64.zip"));
        let rocm = katago_build("windows", "x86_64", "rocm120x").unwrap();
        assert!(rocm.url.ends_with("/katago-v1.18.1-rocm7.13-gfx120X-windows-x64.zip"));
        // none for macOS, other processors, or builds there are none of
        for (os, arch, id) in [
            ("macos", "aarch64", "cuda"),
            ("linux", "aarch64", "cuda"),
            ("linux", "x86_64", "opencl"),
            ("linux", "x86_64", "directml"),
            ("windows", "x86_64", "rocm"),
        ] {
            assert_eq!(katago_build(os, arch, id), None, "{os} {arch} {id}");
        }
        // the one for Docker is the same, in a folder of its own
        let in_docker = katago_build("linux", "x86_64", docker::BUILD).unwrap();
        assert_eq!((&in_docker.url, in_docker.sha256), (&cuda.url, cuda.sha256));
        assert_eq!(
            docker::folder(&Path::new("/data").join(&in_docker.dir).join("katago")),
            Some(Path::new("/data/katago-cudadocker"))
        );
        // each a different SHA-256, written as GitHub lists it
        let others = KATAGO_BUILDS.iter().filter(|b| b.id != docker::BUILD);
        let assets: Vec<&Asset> = others.flat_map(|b| [&b.windows, &b.linux]).flatten().collect();
        let mut sums: Vec<&str> = assets.iter().map(|a| a.sha256).collect();
        assert!(sums
            .iter()
            .all(|s| s.len() == 64 && s.chars().all(|c| c.is_ascii_hexdigit() && !c.is_ascii_uppercase())));
        sums.sort_unstable();
        sums.dedup();
        assert_eq!(sums.len(), assets.len());
    }

    #[test]
    fn lists_the_builds_there_are_for_a_system() {
        let ids = |os, arch| available_builds(os, arch, None).iter().map(|b| b.id).collect::<Vec<_>>();
        assert_eq!(ids("linux", "x86_64"), ["cuda", "tensorrt", "rocm", "openvino", "eigenavx2", "eigen"]);
        assert_eq!(
            ids("windows", "x86_64"),
            [
                "cuda",
                "tensorrt",
                "rocm103x",
                "rocm110x",
                "rocm1151",
                "rocm120x",
                "openvino",
                "directml",
                "eigenavx2",
                "eigen"
            ]
        );
        assert_eq!(available_builds("macos", "aarch64", None), []);
        assert_eq!(available_builds("windows", "aarch64", None), []);
        let rocm = AvailableBuild { id: "rocm", size: 85_571_470, problem: None };
        assert_eq!(available_builds("linux", "x86_64", None)[2], rocm);
    }

    #[test]
    fn offers_the_build_for_docker_where_there_are_docker_and_an_nvidia_card() {
        let offered =
            |os, in_docker| available_builds(os, "x86_64", in_docker).into_iter().find(|b| b.id == docker::BUILD);
        // KataGo and NVIDIA's libraries
        let build = |problem| AvailableBuild { id: docker::BUILD, size: 1_046_844_802, problem };
        assert_eq!(offered("linux", None), None);
        assert_eq!(offered("linux", Some(Ok(()))), Some(build(None)));
        let toolkit = docker::Problem::Toolkit;
        assert_eq!(offered("linux", Some(Err(toolkit))), Some(build(Some(toolkit))));
        assert_eq!(offered("windows", Some(Ok(()))), None);
        assert_eq!(available_builds("linux", "x86_64", Some(Ok(())))[1].id, docker::BUILD);
    }

    #[test]
    fn tells_the_onnx_builds_what_to_run_on() {
        let exe = |build: &str| PathBuf::from(format!("/data/katago-{build}/katago"));
        let commented = "# onnxProvider = cuda\nnumSearchThreads = 8\nonnxProviderX = 1\n";
        assert_eq!(
            build_overrides(&exe("openvino"), commented),
            ["onnxProvider=openvino", "onnxOpenVINOCacheDir=openvino-cache"]
        );
        assert_eq!(build_overrides(&exe("directml"), ""), ["onnxProvider=directml"]);
        // what the user's configuration says stays
        assert_eq!(
            build_overrides(&exe("openvino"), "  onnxProvider=cpu\r\n"),
            ["onnxOpenVINOCacheDir=openvino-cache"]
        );
        // the others have no such settings, and KataGo says so of settings it does not know
        for other in [exe("cuda"), exe("rocm"), exe("onnx"), PathBuf::from("/opt/katago"), PathBuf::from("katago")] {
            assert!(build_overrides(&other, "").is_empty(), "{}", other.display());
        }
    }

    #[test]
    fn hashes_a_file() {
        let path = std::env::temp_dir().join(format!("katraineo-sha-{}", std::process::id()));
        std::fs::write(&path, b"abc").unwrap();
        assert_eq!(file_sha256(&path).unwrap(), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
        let _ = std::fs::remove_file(&path);
    }

    /// A zip of `files` in a new folder; the folder and the zip.
    fn test_zip(name: &str, files: &[(&str, &[u8])]) -> (PathBuf, PathBuf) {
        let dir = std::env::temp_dir().join(format!("katraineo-zip-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("katago-x")).unwrap();
        let zip_path = dir.join("test.zip");
        let mut w = zip::ZipWriter::new(std::fs::File::create(&zip_path).unwrap());
        for (name, contents) in files {
            w.start_file(*name, zip::write::SimpleFileOptions::default()).unwrap();
            io::Write::write_all(&mut w, contents).unwrap();
        }
        w.finish().unwrap();
        (dir, zip_path)
    }

    #[test]
    fn unpacks_katago_with_its_folders() {
        let (dir, zip_path) = test_zip(
            "folders",
            &[
                ("katago.exe", b"exe"),
                ("README.txt", b"not needed"),
                ("default_gtp.cfg", b"not needed"),
                ("z.dll", b"dll"),
                ("cacert.pem", b"pem"),
                ("rocblas/library/gfx1100/a.dat", b"dat"),
                ("../outside.dll", b"not in the folder"),
            ],
        );
        let to = dir.join("katago-x");
        std::fs::write(to.join("katago.exe"), b"an older one").unwrap();
        extract_katago_zip(&zip_path, &to, "katago.exe").unwrap();
        for (name, contents) in
            [("katago.exe", "exe"), ("z.dll", "dll"), ("cacert.pem", "pem"), ("rocblas/library/gfx1100/a.dat", "dat")]
        {
            assert_eq!(std::fs::read_to_string(to.join(name)).unwrap(), contents, "{name}");
        }
        let mut names: Vec<_> =
            std::fs::read_dir(&to).unwrap().map(|e| e.unwrap().file_name().into_string().unwrap()).collect();
        names.sort();
        assert_eq!(names, ["cacert.pem", "katago.exe", "rocblas", "z.dll"]);
        assert!(!dir.join("outside.dll").exists());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn leaves_no_executable_when_unpacking_fails() {
        // a file where a folder has to go
        let (dir, zip_path) = test_zip("fails", &[("katago", b"exe"), ("lib/a.dat", b"dat")]);
        let to = dir.join("katago-x");
        std::fs::write(to.join("lib"), b"in the way").unwrap();
        assert!(extract_katago_zip(&zip_path, &to, "katago").is_err());
        assert!(!to.join("katago").exists());
        let (other, zip_path) = test_zip("no-exe", &[("readme", b"")]);
        assert_eq!(
            extract_katago_zip(&zip_path, &other, "katago.exe").unwrap_err(),
            "Archive did not contain katago.exe"
        );
        let _ = std::fs::remove_dir_all(&dir);
        let _ = std::fs::remove_dir_all(&other);
    }
}
