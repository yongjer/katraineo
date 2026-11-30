//! KataGo model files, and downloads of KataGo's release builds (CUDA, TensorRT, and the CPU builds).

use std::collections::{BTreeSet, HashMap};
use std::io;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

use futures_util::StreamExt;
use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, State};
use tokio::io::AsyncWriteExt;

use crate::paths;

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

/// The KataGo release builds the engine settings can download (src/ui/dialogs/KatagoBuilds.tsx), besides the bundled
/// one (OpenCL; Metal on macOS): id, release, the build's part of the asset name, and the SHA-256 that GitHub lists for
/// the Windows and the Linux asset. KataGo releases these for x64 Windows and Linux only. CUDA comes from v1.18.2, a
/// release of the CUDA backend alone.
const KATAGO_BUILDS: &[(&str, &str, &str, &str, &str)] = &[
    (
        "cuda",
        "v1.18.2",
        "cuda12.8-cudnn9.8.0",
        "69a94227afaaf268634134805b9469f9f482760ee6c986d315d89525de0eefa2",
        "2cb197fc9bc2050f29112abb5b83cdbad63936cb4605d6e199772aedc9806c02",
    ),
    (
        "tensorrt",
        "v1.18.1",
        "trt10.9.0-cuda12.8",
        "49b7229803b2ccee5205cc9d1f7b1a37790469405324de5e5acaafe7a8a9172a",
        "dbf9d2929f980f15fcec3be598f052f9c9ae6ac1e1ac33c120e9c4df40facfe6",
    ),
    (
        "eigenavx2",
        "v1.18.1",
        "eigenavx2",
        "0d62ffa41ee04dd89dd1b80fe45e306c837231cb1e2dccb4f5780d0ca7c313db",
        "33e79780dbe3bf6ee859e16f64952cdfc90f7210c8f71ad978ffcba85ad20d79",
    ),
    (
        "eigen",
        "v1.18.1",
        "eigen",
        "074485cf150c38aa3bb14ac9f54f2952ffefbceb44673709bbb8a83650bf95d6",
        "993b642601e806037003d11e43775e7b4fc65281aed9b9469b7122f18fc16811",
    ),
];

/// A KataGo build to download: from where, its SHA-256, the executable in it, and the folder of the app data folder it
/// goes to.
#[derive(Debug, PartialEq)]
pub struct KatagoBuild {
    pub url: String,
    pub sha256: &'static str,
    pub exe_name: &'static str,
    pub dir: String,
    pub label: String,
}

/// The build `id` of KataGo for `os` and `arch` (as std::env::consts names them), or None when KataGo has none.
pub fn katago_build(os: &str, arch: &str, id: &str) -> Option<KatagoBuild> {
    let (_, version, build, windows, linux) = KATAGO_BUILDS.iter().find(|b| b.0 == id)?;
    let (os_tag, sha256, exe_name) = match (os, arch) {
        ("windows", "x86_64") => ("windows", *windows, "katago.exe"),
        ("linux", "x86_64") => ("linux", *linux, "katago"),
        _ => return None,
    };
    Some(KatagoBuild {
        url: format!(
            "https://github.com/lightvector/KataGo/releases/download/{version}/katago-{version}-{build}-{os_tag}-x64.zip"
        ),
        sha256,
        exe_name,
        dir: format!("katago-{id}"),
        label: format!("KataGo {version} ({build})"),
    })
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
    let result = do_download(&app, "model-download", &name, &url, &download_dir(&app)?, &file_name, &cancel).await;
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
    std::fs::create_dir_all(&dir).map_err(|e| format!("Could not create {}: {e}", dir.display()))?;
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
    let zip_result = do_download(&app, "katago-download", &name, &spec.url, &dir, &key, &cancel).await;
    let result = match zip_result {
        Ok(zip_path) => {
            let zip_path = PathBuf::from(zip_path);
            let unpacked = match file_sha256(&zip_path) {
                Ok(sum) if sum == spec.sha256 => extract_katago_zip(&zip_path, &dir, spec.exe_name),
                Ok(_) => Err(format!("The download of {name} is damaged: it is not the file KataGo released")),
                Err(e) => Err(e),
            };
            let _ = std::fs::remove_file(&zip_path);
            unpacked.map(|()| exe_path.to_string_lossy().into_owned())
        }
        Err(e) => Err(e),
    };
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

/// Extract the KataGo binary and its companion DLLs/certs from a KataGo release zip archive.
fn extract_katago_zip(zip_path: &Path, dest_dir: &Path, exe_name: &str) -> Result<(), String> {
    let file = std::fs::File::open(zip_path).map_err(|e| format!("Could not open {}: {e}", zip_path.display()))?;
    let mut archive = zip::ZipArchive::new(file).map_err(|e| format!("Invalid KataGo archive: {e}"))?;
    let mut found_exe = false;
    for i in 0..archive.len() {
        let mut entry = archive.by_index(i).map_err(|e| e.to_string())?;
        let Some(name) = entry.enclosed_name().and_then(|p| p.file_name().map(|n| n.to_string_lossy().into_owned()))
        else {
            continue;
        };
        let keep = name == exe_name || name.ends_with(".dll") || name == "cacert.pem";
        if !keep || entry.is_dir() {
            continue;
        }
        let target = dest_dir.join(&name);
        let mut out =
            std::fs::File::create(&target).map_err(|e| format!("Could not create {}: {e}", target.display()))?;
        io::copy(&mut entry, &mut out).map_err(|e| format!("Could not extract {name}: {e}"))?;
        #[cfg(unix)]
        if name == exe_name {
            use std::os::unix::fs::PermissionsExt;
            let _ = std::fs::set_permissions(&target, std::fs::Permissions::from_mode(0o755));
        }
        if name == exe_name {
            found_exe = true;
        }
    }
    if !found_exe {
        return Err(format!("Archive did not contain {exe_name}"));
    }
    Ok(())
}

async fn do_download(
    app: &AppHandle,
    event: &str,
    name: &str,
    url: &str,
    dir: &Path,
    file_name: &str,
    cancel: &AtomicBool,
) -> Result<String, String> {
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
            let _ = app.emit(
                event,
                Progress { name: name.into(), received, total, done: false, cancelled: false, error: None, path: None },
            );
        }
    }
    if cancel.load(Ordering::Relaxed) {
        drop(file);
        let _ = tokio::fs::remove_file(&part).await;
        return Err("cancelled".into());
    }
    file.flush().await.map_err(|e| e.to_string())?;
    drop(file);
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
        // none for macOS, other processors, or builds there are none of
        for (os, arch, id) in
            [("macos", "aarch64", "cuda"), ("linux", "aarch64", "cuda"), ("linux", "x86_64", "opencl")]
        {
            assert_eq!(katago_build(os, arch, id), None, "{os} {arch} {id}");
        }
        // each a different SHA-256, written as GitHub lists it
        let mut sums: Vec<&str> = KATAGO_BUILDS.iter().flat_map(|b| [b.3, b.4]).collect();
        assert!(sums
            .iter()
            .all(|s| s.len() == 64 && s.chars().all(|c| c.is_ascii_hexdigit() && !c.is_ascii_uppercase())));
        sums.sort_unstable();
        sums.dedup();
        assert_eq!(sums.len(), KATAGO_BUILDS.len() * 2);
    }

    #[test]
    fn hashes_a_file() {
        let path = std::env::temp_dir().join(format!("katraineo-sha-{}", std::process::id()));
        std::fs::write(&path, b"abc").unwrap();
        assert_eq!(file_sha256(&path).unwrap(), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
        let _ = std::fs::remove_file(&path);
    }

    #[test]
    fn extracts_katago_binary_and_dlls_only() {
        let dir = std::env::temp_dir().join(format!("katraineo-zip-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let zip_path = dir.join("test.zip");
        {
            let f = std::fs::File::create(&zip_path).unwrap();
            let mut w = zip::ZipWriter::new(f);
            let opts = zip::write::SimpleFileOptions::default();
            w.start_file("katago.exe", opts).unwrap();
            io::Write::write_all(&mut w, b"exe").unwrap();
            w.start_file("z.dll", opts).unwrap();
            io::Write::write_all(&mut w, b"dll").unwrap();
            w.start_file("README.txt", opts).unwrap();
            io::Write::write_all(&mut w, b"ignore").unwrap();
            w.finish().unwrap();
        }
        extract_katago_zip(&zip_path, &dir, "katago.exe").unwrap();
        assert_eq!(std::fs::read(dir.join("katago.exe")).unwrap(), b"exe");
        assert_eq!(std::fs::read(dir.join("z.dll")).unwrap(), b"dll");
        assert!(!dir.join("README.txt").exists());
        let _ = std::fs::remove_dir_all(&dir);
    }
}
