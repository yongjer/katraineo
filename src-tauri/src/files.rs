//! File access for game records and the user config.

use std::collections::VecDeque;
use std::fs;
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::Duration;

use encoding_rs::{Encoding, UTF_8};
use tauri::{AppHandle, Manager, State};

/// The game records passed from the OS that the window has not taken yet, oldest first: several at once when a file
/// manager opens a selection of files (the Linux launchers pass them all to one process, `%F`).
#[derive(Default)]
pub struct PendingOpenFiles(Mutex<VecDeque<String>>);

impl PendingOpenFiles {
    pub fn new(initial: Vec<String>) -> Self {
        Self(Mutex::new(initial.into()))
    }

    pub fn push(&self, path: String) {
        if let Ok(mut queue) = self.0.lock() {
            queue.push_back(path);
        }
    }

    pub fn take(&self) -> Option<String> {
        self.0.lock().ok().and_then(|mut queue| queue.pop_front())
    }
}

/// True when `path` has a supported Go game record extension.
pub fn is_game_record_path(path: &str) -> bool {
    let lower = path.to_lowercase();
    lower.ends_with(".sgf") || lower.ends_with(".gib") || lower.ends_with(".ngf")
}

/// The command line arguments that look like game record paths (not flags), in order.
pub fn game_file_args<I, S>(args: I) -> Vec<String>
where
    I: IntoIterator<Item = S>,
    S: AsRef<str>,
{
    args.into_iter()
        .map(|arg| arg.as_ref().to_string())
        .filter(|s| !s.starts_with('-') && is_game_record_path(s))
        .collect()
}

#[tauri::command]
pub fn take_pending_open_file(state: State<'_, PendingOpenFiles>) -> Option<String> {
    state.take()
}

/// Decode a game record the way pysgf does: Fox/GIB/NGF are UTF-8, otherwise trust the SGF CA[] property,
/// and fall back to statistical detection.
pub fn decode_game_bytes(bytes: &[u8], filename: &str) -> String {
    let lower = filename.to_lowercase();
    let forced_utf8 = lower.ends_with(".gib") || lower.ends_with(".ngf") || contains(bytes, b"AP[foxwq]");
    let encoding: &'static Encoding = if forced_utf8 {
        UTF_8
    } else if let Some(label) = charset_property(bytes) {
        Encoding::for_label(label.trim().as_bytes()).unwrap_or_else(|| guess(bytes))
    } else {
        guess(bytes)
    };
    let (text, _, _) = encoding.decode(bytes);
    text.into_owned()
}

fn guess(bytes: &[u8]) -> &'static Encoding {
    if std::str::from_utf8(bytes).is_ok() {
        return UTF_8;
    }
    let mut detector = chardetng::EncodingDetector::new();
    detector.feed(bytes, true);
    detector.guess(None, true)
}

fn contains(haystack: &[u8], needle: &[u8]) -> bool {
    haystack.windows(needle.len()).any(|w| w == needle)
}

fn charset_property(bytes: &[u8]) -> Option<String> {
    let pos = bytes.windows(3).position(|w| w == b"CA[")?;
    let rest = &bytes[pos + 3..];
    let end = rest.iter().position(|&b| b == b']')?;
    Some(String::from_utf8_lossy(&rest[..end]).into_owned())
}

#[tauri::command]
pub fn read_game_file(path: String) -> Result<String, String> {
    let bytes = std::fs::read(&path).map_err(|e| format!("Could not read {path}: {e}"))?;
    Ok(decode_game_bytes(&bytes, &path))
}

/// Decode a game record that the page read itself, as the file picker of a phone or tablet hands it the file and no
/// path: the request body holds the file's bytes, the `x-file-name` header its name (percent-encoded).
#[tauri::command]
pub fn decode_game_data(request: tauri::ipc::Request<'_>) -> Result<String, String> {
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err("decode_game_data takes the file's bytes".into());
    };
    let name = request.headers().get("x-file-name").and_then(|v| v.to_str().ok()).map(percent_decode);
    Ok(decode_game_bytes(bytes, &name.unwrap_or_default()))
}

/// Undo encodeURIComponent (an HTTP header holds ASCII only).
fn percent_decode(text: &str) -> String {
    let bytes = text.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        let hex = bytes.get(i + 1..i + 3).and_then(|h| std::str::from_utf8(h).ok());
        match (bytes[i], hex.and_then(|h| u8::from_str_radix(h, 16).ok())) {
            (b'%', Some(byte)) => {
                out.push(byte);
                i += 3;
            }
            (b, _) => {
                out.push(b);
                i += 1;
            }
        }
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// Write a file chosen in the system save dialog of a phone or tablet: a content:// URI on Android, a file URL that
/// must be opened as a security-scoped resource on iOS.
#[cfg(mobile)]
#[tauri::command]
pub fn write_document(app: AppHandle, uri: String, contents: String) -> Result<(), String> {
    use tauri_plugin_fs::{FilePath, FsExt, OpenOptions};
    let path = match uri.parse::<FilePath>() {
        Ok(path) => path,
        Err(never) => match never {},
    };
    let mut options = OpenOptions::new();
    options.write(true).create(true).truncate(true);
    let mut file = app.fs().open(path, options).map_err(|e| format!("Could not open {uri}: {e}"))?;
    file.write_all(contents.as_bytes()).and_then(|_| file.sync_all()).map_err(|e| format!("Could not write {uri}: {e}"))
}

/// What to open of what another app opened or shared with this one: a file, or else a text (which Tauri gives as a
/// data: URL) or a link.
#[cfg(any(mobile, test))]
pub fn shared_item(urls: &[tauri::Url]) -> Option<String> {
    let of = |schemes: &[&str]| urls.iter().find(|url| schemes.contains(&url.scheme())).map(|url| url.to_string());
    of(&["content", "file"]).or_else(|| of(&["data", "http", "https"]))
}

/// The file name at the end of a URI.
#[cfg(any(mobile, test))]
fn uri_file_name(uri: &str) -> String {
    let path = uri.split(['?', '#']).next().unwrap_or_default();
    percent_decode(path.rsplit('/').next().unwrap_or_default())
}

/// A game record that another app opened or shared with this one.
#[cfg(mobile)]
#[derive(serde::Serialize)]
pub struct Document {
    name: String,
    contents: String,
}

/// Read a game record that another app opened or shared with this one: a content:// URI on Android, a file URL on iOS.
#[cfg(mobile)]
#[tauri::command(async)]
pub fn read_document(app: AppHandle, uri: String) -> Result<Document, String> {
    use std::io::Read;
    use tauri_plugin_fs::{FilePath, FsExt, OpenOptions};
    let path = match uri.parse::<FilePath>() {
        Ok(path) => path,
        Err(never) => match never {},
    };
    let mut options = OpenOptions::new();
    options.read(true);
    let file = app.fs().open(path, options).map_err(|e| format!("Could not open {uri}: {e}"))?;
    let mut bytes = Vec::new();
    // (any file can be shared, as most apps do not know what a game record is)
    file.take(MAX_GAME_RECORD as u64 + 1).read_to_end(&mut bytes).map_err(|e| format!("Could not read {uri}: {e}"))?;
    // on Android, the app the file is from knows its name
    let name = app.path().file_name(&uri).filter(|name| cfg!(target_os = "android") && !name.is_empty());
    let name = name.unwrap_or_else(|| uri_file_name(&uri));
    #[cfg(target_os = "ios")]
    discard_inbox_copy(&app, &uri);
    if bytes.len() > MAX_GAME_RECORD {
        return Err(format!("{name} is too large to be a game record"));
    }
    Ok(Document { contents: decode_game_bytes(&bytes, &name), name })
}

/// iOS gives the app a copy of a file from another app, in a folder of the app's whose name ends in "Inbox", where it
/// stays until the app removes it.
#[cfg(target_os = "ios")]
fn discard_inbox_copy(app: &AppHandle, uri: &str) {
    use tauri_plugin_fs::FsExt;
    let Some(path) = uri.parse::<tauri::Url>().ok().and_then(|url| url.to_file_path().ok()) else { return };
    let _ = app.fs().stop_accessing_security_scoped_resource(path.clone());
    let folder = path.parent().and_then(|p| p.file_name()).map(|n| n.to_string_lossy().into_owned());
    if folder.is_some_and(|name| name.ends_with("Inbox")) {
        let _ = fs::remove_file(path);
    }
}

/// Show Android's share sheet for a game record, as a file named `name`.
#[cfg(target_os = "android")]
#[tauri::command(async)]
pub fn share_document(app: AppHandle, name: String, contents: String) -> Result<(), String> {
    let name = Path::new(&name).file_name().ok_or("no file name")?;
    let dir = app.path().app_cache_dir().map_err(|e| e.to_string())?.join("shared");
    // what was shared before
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(&dir).map_err(|e| format!("Could not make {}: {e}", dir.display()))?;
    let path = dir.join(name);
    fs::write(&path, contents).map_err(|e| format!("Could not write {}: {e}", path.display()))?;
    tauri_plugin_katraineo_android::share_file(&app, &path, "application/x-go-sgf").map_err(|e| e.to_string())
}

#[tauri::command]
pub fn write_text_file(path: String, contents: String) -> Result<(), String> {
    let p = Path::new(&path);
    if let Some(parent) = p.parent() {
        if !parent.as_os_str().is_empty() {
            std::fs::create_dir_all(parent).map_err(|e| format!("Could not create {}: {e}", parent.display()))?;
        }
    }
    write_atomic(p, contents.as_bytes()).map_err(|e| format!("Could not write {path}: {e}"))
}

/// Write bytes the app made (a picture of the board) to a file the user chose in the save dialog: the bytes are the
/// request's body, and the path, percent-encoded (encodeURIComponent), its `x-path` header.
#[tauri::command]
pub fn write_binary_file(request: tauri::ipc::Request<'_>) -> Result<(), String> {
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err("the file's contents must be bytes".into());
    };
    let header = request.headers().get("x-path").and_then(|v| v.to_str().ok()).ok_or("no path to write to")?;
    let path = percent_decode(header);
    write_atomic(Path::new(&path), bytes).map_err(|e| format!("Could not write {path}: {e}"))
}

/// Write a file so that it is never left half written, e.g. when the app is killed or the disk fills up meanwhile:
/// the contents go to a temporary file next to it, which then replaces the file in one rename. A symbolic link is
/// followed, the file keeps its permissions, and a read-only file is not replaced (as writing it in place would fail).
pub fn write_atomic(path: &Path, contents: &[u8]) -> io::Result<()> {
    let target = match fs::symlink_metadata(path) {
        Ok(meta) if meta.file_type().is_symlink() => fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf()),
        _ => path.to_path_buf(),
    };
    let permissions = match fs::metadata(&target) {
        Ok(meta) if meta.permissions().readonly() => {
            return Err(io::Error::new(io::ErrorKind::PermissionDenied, "the file is read-only"));
        }
        Ok(meta) => Some(meta.permissions()),
        Err(_) => None,
    };
    let dir = target.parent().filter(|d| !d.as_os_str().is_empty()).unwrap_or(Path::new("."));
    let name = target.file_name().ok_or_else(|| io::Error::new(io::ErrorKind::InvalidInput, "not a file name"))?;
    // unique within this process; the process id keeps other processes' (and crashed runs') files apart
    static COUNTER: AtomicU64 = AtomicU64::new(0);
    let tmp = dir.join(format!(
        ".{}.{}-{}.tmp",
        name.to_string_lossy(),
        std::process::id(),
        COUNTER.fetch_add(1, Ordering::Relaxed)
    ));
    let written = write_synced(&tmp, contents, permissions).and_then(|_| rename_replacing(&tmp, &target));
    if written.is_err() {
        let _ = fs::remove_file(&tmp);
    }
    written?;
    // make the rename itself durable (a directory cannot be opened like this on Windows)
    #[cfg(unix)]
    if let Ok(d) = fs::File::open(dir) {
        let _ = d.sync_all();
    }
    Ok(())
}

fn write_synced(path: &Path, contents: &[u8], permissions: Option<fs::Permissions>) -> io::Result<()> {
    let mut file = fs::File::create(path)?;
    file.write_all(contents)?;
    file.sync_all()?;
    drop(file);
    match permissions {
        Some(p) => fs::set_permissions(path, p),
        None => Ok(()),
    }
}

/// Rename `from` over `to`. On Windows a virus scanner or the search indexer that has just opened the new file can
/// make that fail for a moment, so it is retried a few times there.
fn rename_replacing(from: &Path, to: &Path) -> io::Result<()> {
    let mut attempt = 0;
    loop {
        match fs::rename(from, to) {
            Err(e) if cfg!(windows) && e.kind() == io::ErrorKind::PermissionDenied && attempt < 5 => {
                attempt += 1;
                std::thread::sleep(Duration::from_millis(20 * attempt));
            }
            result => return result,
        }
    }
}

/// Rename a file that could not be read to `<name>.broken.<ext>` next to it (`.broken-2` and so on if that exists),
/// so that it is not replaced when a new one is written. Returns its new path.
fn move_aside(path: &Path) -> io::Result<PathBuf> {
    let stem = path.file_stem().unwrap_or_default().to_string_lossy();
    let ext = path.extension().map(|e| format!(".{}", e.to_string_lossy())).unwrap_or_default();
    let mut aside = path.with_file_name(format!("{stem}.broken{ext}"));
    let mut n = 2;
    while aside.exists() {
        aside = path.with_file_name(format!("{stem}.broken-{n}{ext}"));
        n += 1;
    }
    fs::rename(path, &aside)?;
    Ok(aside)
}

fn config_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_config_dir().map_err(|e| e.to_string())?;
    Ok(dir.join("config.json"))
}

/// The saved user config, or None on first start.
#[tauri::command]
pub fn load_config(app: AppHandle) -> Result<Option<String>, String> {
    let path = config_path(&app)?;
    match std::fs::read_to_string(&path) {
        Ok(s) => Ok(Some(s)),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(format!("Could not read {}: {e}", path.display())),
    }
}

/// Keep a saved config that could not be read, before the next save replaces it. Returns where it is now.
#[tauri::command]
pub fn keep_unreadable_config(app: AppHandle) -> Result<String, String> {
    let path = config_path(&app)?;
    move_aside(&path)
        .map(|p| p.to_string_lossy().into_owned())
        .map_err(|e| format!("Could not rename {}: {e}", path.display()))
}

#[tauri::command]
pub fn save_config(app: AppHandle, contents: String) -> Result<(), String> {
    let path = config_path(&app)?;
    write_text_file(path.to_string_lossy().into_owned(), contents)
}

fn autosave_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    Ok(dir.join("autosave.sgf"))
}

#[tauri::command]
pub fn save_autosave(app: AppHandle, contents: String) -> Result<(), String> {
    let path = autosave_path(&app)?;
    write_text_file(path.to_string_lossy().into_owned(), contents)
}

#[tauri::command]
pub fn load_autosave(app: AppHandle) -> Result<Option<String>, String> {
    let path = autosave_path(&app)?;
    match fs::read_to_string(&path) {
        Ok(s) => Ok(Some(s)),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(format!("Could not read {}: {e}", path.display())),
    }
}

#[tauri::command]
pub fn clear_autosave(app: AppHandle) -> Result<(), String> {
    let path = autosave_path(&app)?;
    match fs::remove_file(&path) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(format!("Could not remove {}: {e}", path.display())),
    }
}

/// A file of the app's own data, such as the results of analyzing a folder of games: `name` is a plain file name
/// ending in .json, kept in the app data folder.
fn data_path(app: &AppHandle, name: &str) -> Result<PathBuf, String> {
    if !is_data_name(name) {
        return Err(format!("{name} is not a data file name"));
    }
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    Ok(dir.join(name))
}

fn is_data_name(name: &str) -> bool {
    name.strip_suffix(".json").is_some_and(|stem| {
        !stem.is_empty() && stem.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-' || c == '_')
    })
}

/// The contents of an app data file, or None when there is none yet.
#[tauri::command]
pub fn load_data(app: AppHandle, name: String) -> Result<Option<String>, String> {
    let path = data_path(&app, &name)?;
    match fs::read_to_string(&path) {
        Ok(s) => Ok(Some(s)),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(format!("Could not read {}: {e}", path.display())),
    }
}

#[tauri::command]
pub fn save_data(app: AppHandle, name: String, contents: String) -> Result<(), String> {
    let path = data_path(&app, &name)?;
    write_text_file(path.to_string_lossy().into_owned(), contents)
}

/// A theme file of the themes folder: its contents, or why it could not be read; neither for a .zip, which the app
/// reads with read_theme_file.
#[derive(serde::Serialize, Debug, PartialEq)]
pub struct ThemeFile {
    name: String,
    path: String,
    contents: Option<String>,
    error: Option<String>,
}

/// The themes folder and its theme files.
#[derive(serde::Serialize)]
pub struct ThemeFolder {
    folder: String,
    files: Vec<ThemeFile>,
}

/// The largest theme file read: a theme is a few colours, but can have pictures, sounds and a font in it.
const MAX_THEME_FILE: u64 = 32 << 20;
/// The most theme files read, and the most of the .json ones together, which are sent to the app at once.
const MAX_THEME_FILES: usize = 100;
const MAX_THEME_BYTES: u64 = 64 << 20;

/// Whether a theme file is JSON, a .zip, or neither.
fn theme_kind(path: &Path) -> Option<&'static str> {
    let extension = path.extension()?;
    ["json", "zip"].into_iter().find(|kind| extension.eq_ignore_ascii_case(kind))
}

/// Why a theme file of `size` is not read, if it is not.
fn theme_too_large(size: u64) -> Result<(), String> {
    if size > MAX_THEME_FILE {
        return Err(format!("larger than {} MB", MAX_THEME_FILE >> 20));
    }
    Ok(())
}

/// The bytes of a theme file (.json or .zip) that the user picked, or of the themes folder.
#[tauri::command]
pub fn read_theme_file(path: String) -> Result<tauri::ipc::Response, String> {
    read_theme_bytes(Path::new(&path)).map(tauri::ipc::Response::new)
}

fn read_theme_bytes(path: &Path) -> Result<Vec<u8>, String> {
    if theme_kind(path).is_none() {
        return Err(format!("{} is not a theme file (.json or .zip)", path.display()));
    }
    theme_too_large(fs::metadata(path).map_err(|e| e.to_string())?.len())?;
    fs::read(path).map_err(|e| e.to_string())
}

/// The theme files (`*.json` and `*.zip`) in the `themes` folder of the app data folder, which is made when there is
/// none yet so that users find where theirs go (src/state/themes.ts).
#[tauri::command]
pub fn list_themes(app: AppHandle) -> Result<ThemeFolder, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?.join("themes");
    fs::create_dir_all(&dir).map_err(|e| format!("Could not make {}: {e}", dir.display()))?;
    Ok(ThemeFolder { folder: dir.to_string_lossy().into_owned(), files: read_theme_files(&dir)? })
}

/// The theme files of a folder by name: the first MAX_THEME_FILES, each read if it is not too large.
fn read_theme_files(dir: &Path) -> Result<Vec<ThemeFile>, String> {
    let entries = fs::read_dir(dir).map_err(|e| format!("Could not read {}: {e}", dir.display()))?;
    let mut paths: Vec<PathBuf> = entries
        .filter_map(|entry| entry.ok().map(|e| e.path()))
        .filter(|p| p.is_file() && theme_kind(p).is_some())
        .collect();
    paths.sort();
    paths.truncate(MAX_THEME_FILES);
    let mut total = 0;
    Ok(paths
        .into_iter()
        .map(|path| {
            let name = path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
            let mut read = || {
                let size = fs::metadata(&path).map_err(|e| e.to_string())?.len();
                theme_too_large(size)?;
                if theme_kind(&path) == Some("zip") {
                    return Ok(None);
                }
                total += size;
                if total > MAX_THEME_BYTES {
                    return Err("too many large theme files".to_string());
                }
                fs::read_to_string(&path).map(Some).map_err(|e| e.to_string())
            };
            let (contents, error) = match read() {
                Ok(contents) => (contents, None),
                Err(error) => (None, Some(error)),
            };
            ThemeFile { name, path: path.to_string_lossy().into_owned(), contents, error }
        })
        .collect())
}

/// The largest game record "paste a link to an SGF" downloads.
const MAX_GAME_RECORD: usize = 10 << 20;

/// Download a game record for "paste a link to an SGF". Only http(s), at most 10 MB, within a minute.
#[tauri::command]
pub async fn fetch_text(url: String) -> Result<String, String> {
    if !(url.starts_with("https://") || url.starts_with("http://")) {
        return Err("only http(s) links can be imported".into());
    }
    let client = reqwest::Client::builder()
        .user_agent(concat!("Katraineo/", env!("CARGO_PKG_VERSION")))
        .connect_timeout(Duration::from_secs(15))
        .timeout(Duration::from_secs(60))
        .build()
        .map_err(|e| e.to_string())?;
    let bytes = fetch_limited(&client, &url, MAX_GAME_RECORD).await?;
    Ok(decode_game_bytes(&bytes, &url))
}

/// GET `url`, reading at most `limit` bytes: a server that sends more, with or without saying so in Content-Length,
/// is cut off instead of read to the end.
async fn fetch_limited(client: &reqwest::Client, url: &str, limit: usize) -> Result<Vec<u8>, String> {
    let error =
        |e: reqwest::Error| if e.is_timeout() { format!("{url} did not answer in time") } else { e.to_string() };
    let too_large = || format!("{url} is too large to be a game record");
    let mut res = client.get(url).send().await.map_err(error)?;
    if !res.status().is_success() {
        return Err(format!("{url} returned {}", res.status()));
    }
    if res.content_length().is_some_and(|n| n > limit as u64) {
        return Err(too_large());
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = res.chunk().await.map_err(error)? {
        if bytes.len() + chunk.len() > limit {
            return Err(too_large());
        }
        bytes.extend_from_slice(&chunk);
    }
    Ok(bytes)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_plain_data_file_names_only() {
        for good in ["library.json", "deck.json", "my-games_2.json"] {
            assert!(is_data_name(good), "{good}");
        }
        for bad in [".json", "library", "library.sgf", "../library.json", "a/b.json", "a\\b.json", "Library.json", ""] {
            assert!(!is_data_name(bad), "{bad}");
        }
    }

    #[test]
    fn reads_the_theme_files_of_a_folder() {
        let dir = folder("themes");
        fs::create_dir_all(dir.join("sub.json")).unwrap();
        fs::write(dir.join("b.json"), r#"{"name":"B"}"#).unwrap();
        fs::write(dir.join("A.JSON"), r#"{"name":"A"}"#).unwrap();
        fs::write(dir.join("notes.txt"), "not a theme").unwrap();
        fs::write(dir.join("big.json"), vec![b' '; MAX_THEME_FILE as usize + 1]).unwrap();
        fs::write(dir.join("bad.json"), [0xff, 0xfe, 0x00]).unwrap();
        fs::write(dir.join("stones.Zip"), b"PK").unwrap();
        let files = read_theme_files(&dir).unwrap();
        let names: Vec<&str> = files.iter().map(|f| f.name.as_str()).collect();
        assert_eq!(names, ["A.JSON", "b.json", "bad.json", "big.json", "stones.Zip"]);
        assert_eq!(files[0].contents.as_deref(), Some(r#"{"name":"A"}"#));
        assert!(files[2].contents.is_none() && files[2].error.is_some());
        assert_eq!(files[3].error.as_deref(), Some("larger than 32 MB"));
        // a .zip is read by itself, as bytes
        assert!(files[4].contents.is_none() && files[4].error.is_none());
        assert_eq!(read_theme_bytes(Path::new(&files[4].path)).unwrap(), b"PK");
        assert_eq!(read_theme_bytes(&dir.join("big.json")).unwrap_err(), "larger than 32 MB");
        assert!(read_theme_bytes(&dir.join("notes.txt")).unwrap_err().ends_with("is not a theme file (.json or .zip)"));
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn decodes_utf8_and_charset() {
        assert_eq!(decode_game_bytes("(;PB[李])".as_bytes(), "a.sgf"), "(;PB[李])");
        let (gbk, _, _) = encoding_rs::GBK.encode("(;CA[GB2312]PB[李昌镐])");
        assert_eq!(decode_game_bytes(&gbk, "a.sgf"), "(;CA[GB2312]PB[李昌镐])");
        let (sjis, _, _) = encoding_rs::SHIFT_JIS.encode("(;PB[井山裕太]PW[張栩];B[pd];W[dp];B[pp];W[dd])");
        assert!(decode_game_bytes(&sjis, "a.sgf").contains("井山裕太"));
    }

    #[test]
    fn opens_the_file_of_what_another_app_shares() {
        let item = |urls: &[&str]| shared_item(&urls.iter().map(|url| url.parse().unwrap()).collect::<Vec<_>>());
        let file = "content://com.android.providers.downloads.documents/document/msf%3A12";
        assert_eq!(item(&["data:text/plain,hello", file]).as_deref(), Some(file));
        assert_eq!(item(&["file:///var/x/Inbox/a%20b.sgf"]).as_deref(), Some("file:///var/x/Inbox/a%20b.sgf"));
        assert_eq!(item(&["https://online-go.com/game/1"]).as_deref(), Some("https://online-go.com/game/1"));
        assert_eq!(item(&["data:text/plain,(;B[aa])"]).as_deref(), Some("data:text/plain,(;B[aa])"));
        assert_eq!(item(&["geo:1,2"]), None);
        assert_eq!(item(&[]), None);
    }

    #[test]
    fn names_a_file_by_the_end_of_its_uri() {
        assert_eq!(uri_file_name("file:///var/x/Inbox/%E6%9D%8E%20vs%20x.sgf"), "李 vs x.sgf");
        assert_eq!(uri_file_name("content://files/a.gib?version=2#x"), "a.gib");
        assert_eq!(uri_file_name(""), "");
    }

    #[test]
    fn decodes_a_picked_file_from_its_bytes_and_name() {
        let app = tauri::test::mock_builder()
            .invoke_handler(tauri::generate_handler![decode_game_data])
            .build(tauri::test::mock_context(tauri::test::noop_assets()))
            .unwrap();
        let webview = tauri::WebviewWindowBuilder::new(&app, "main", Default::default()).build().unwrap();
        let decode = |body: tauri::ipc::InvokeBody, name: &str| {
            let mut headers = tauri::http::HeaderMap::new();
            headers.insert("x-file-name", name.parse().unwrap());
            let request = tauri::webview::InvokeRequest {
                cmd: "decode_game_data".into(),
                callback: tauri::ipc::CallbackFn(0),
                error: tauri::ipc::CallbackFn(1),
                url: "tauri://localhost".parse().unwrap(),
                body,
                headers,
                invoke_key: tauri::test::INVOKE_KEY.to_string(),
            };
            tauri::test::get_ipc_response(&webview, request).map(|b| b.deserialize::<String>().unwrap())
        };
        let (euc_kr, _, _) = encoding_rs::EUC_KR.encode("(;CA[EUC-KR]PB[이세돌])");
        let raw = || tauri::ipc::InvokeBody::Raw(euc_kr.to_vec());
        assert_eq!(decode(raw(), "game.sgf").unwrap(), "(;CA[EUC-KR]PB[이세돌])");
        // 대국.gib, as the page sends it: a GIB file is UTF-8 whatever it says
        assert!(decode(raw(), "%EB%8C%80%EA%B5%AD.gib").unwrap().contains('\u{FFFD}'));
        assert!(decode(tauri::ipc::InvokeBody::Json(serde_json::json!({})), "game.sgf").is_err());
    }

    /// Answer one HTTP request on a local port with `respond`, after reading the request; returns the URL.
    fn serve_once(respond: impl FnOnce(std::net::TcpStream) + Send + 'static) -> String {
        use std::io::Read;
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}/game.sgf", listener.local_addr().unwrap());
        std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let mut head = Vec::new();
            let mut buf = [0u8; 1024];
            while !head.windows(4).any(|w| w == b"\r\n\r\n") {
                match stream.read(&mut buf) {
                    Ok(0) | Err(_) => return,
                    Ok(n) => head.extend_from_slice(&buf[..n]),
                }
            }
            respond(stream);
        });
        url
    }

    fn fetch(url: &str, limit: usize) -> Result<Vec<u8>, String> {
        // straight to the local server, past any proxy of the environment
        let client = reqwest::Client::builder().no_proxy().timeout(Duration::from_millis(500)).build().unwrap();
        tauri::async_runtime::block_on(fetch_limited(&client, url, limit))
    }

    #[test]
    fn fetches_a_game_record() {
        let url = serve_once(|mut s| {
            let _ = s.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 8\r\nConnection: close\r\n\r\n(;GM[1])");
        });
        assert_eq!(fetch(&url, 1000).unwrap(), b"(;GM[1])");
        let url = serve_once(|mut s| {
            let _ = s.write_all(b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
        });
        assert!(fetch(&url, 1000).unwrap_err().ends_with("returned 404 Not Found"));
    }

    #[test]
    fn stops_reading_a_response_larger_than_the_limit() {
        // too large by its Content-Length: not read at all
        let url = serve_once(|mut s| {
            let _ = s.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 5000\r\n\r\n");
            std::thread::sleep(Duration::from_secs(2));
        });
        assert!(fetch(&url, 1000).unwrap_err().ends_with("is too large to be a game record"));
        // no Content-Length: cut off once the limit is passed, without waiting for the rest
        let url = serve_once(|mut s| {
            let _ = s.write_all(b"HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n");
            for _ in 0..2 {
                let _ = s.write_all(format!("258\r\n{}\r\n", "a".repeat(600)).as_bytes());
                let _ = s.flush();
            }
            std::thread::sleep(Duration::from_secs(2));
        });
        assert!(fetch(&url, 1000).unwrap_err().ends_with("is too large to be a game record"));
    }

    #[test]
    fn gives_up_on_a_server_that_stops_sending() {
        let url = serve_once(|mut s| {
            let _ = s.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 100\r\n\r\n(;GM[1]");
            std::thread::sleep(Duration::from_secs(2));
        });
        assert!(fetch(&url, 1000).unwrap_err().ends_with("did not answer in time"));
    }

    /// An empty folder for one test.
    fn folder(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("katraineo-test-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn names(dir: &Path) -> Vec<String> {
        let mut names: Vec<String> =
            fs::read_dir(dir).unwrap().map(|e| e.unwrap().file_name().to_string_lossy().into_owned()).collect();
        names.sort();
        names
    }

    #[test]
    fn writes_and_replaces_files_without_leaving_temporary_ones() {
        let dir = folder("replace");
        let path = dir.join("config.json");
        write_atomic(&path, b"first").unwrap();
        write_atomic(&path, b"second").unwrap();
        assert_eq!(fs::read_to_string(&path).unwrap(), "second");
        assert_eq!(names(&dir), ["config.json"]);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn leaves_the_old_file_and_no_temporary_one_when_replacing_fails() {
        let dir = folder("fails");
        // a folder cannot be replaced by a file: the rename fails after the new contents are written
        let path = dir.join("game.sgf");
        fs::create_dir(&path).unwrap();
        fs::write(path.join("inside"), "old").unwrap();
        assert!(write_atomic(&path, b"(;GM[1])").is_err());
        assert_eq!(fs::read_to_string(path.join("inside")).unwrap(), "old");
        assert_eq!(names(&dir), ["game.sgf"]);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn does_not_replace_a_read_only_file() {
        let dir = folder("readonly");
        let path = dir.join("game.sgf");
        fs::write(&path, "old").unwrap();
        let mut permissions = fs::metadata(&path).unwrap().permissions();
        permissions.set_readonly(true);
        fs::set_permissions(&path, permissions).unwrap();
        assert_eq!(write_atomic(&path, b"new").unwrap_err().kind(), io::ErrorKind::PermissionDenied);
        assert_eq!(fs::read_to_string(&path).unwrap(), "old");
        assert_eq!(names(&dir), ["game.sgf"]);
        let _ = fs::remove_dir_all(&dir);
    }

    #[cfg(unix)]
    #[test]
    fn keeps_permissions_and_writes_through_symbolic_links() {
        use std::os::unix::fs::PermissionsExt;
        let dir = folder("links");
        let path = dir.join("config.json");
        fs::write(&path, "old").unwrap();
        fs::set_permissions(&path, fs::Permissions::from_mode(0o640)).unwrap();
        let link = dir.join("link.json");
        std::os::unix::fs::symlink(&path, &link).unwrap();
        write_atomic(&link, b"new").unwrap();
        assert!(fs::symlink_metadata(&link).unwrap().file_type().is_symlink());
        assert_eq!(fs::read_to_string(&path).unwrap(), "new");
        assert_eq!(fs::metadata(&path).unwrap().permissions().mode() & 0o777, 0o640);
        assert_eq!(names(&dir), ["config.json", "link.json"]);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn moves_an_unreadable_file_aside_without_replacing_an_earlier_one() {
        let dir = folder("aside");
        let path = dir.join("config.json");
        fs::write(&path, "{ broken").unwrap();
        assert_eq!(move_aside(&path).unwrap(), dir.join("config.broken.json"));
        fs::write(&path, "{ broken again").unwrap();
        assert_eq!(move_aside(&path).unwrap(), dir.join("config.broken-2.json"));
        assert_eq!(names(&dir), ["config.broken-2.json", "config.broken.json"]);
        assert_eq!(fs::read_to_string(dir.join("config.broken.json")).unwrap(), "{ broken");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn decodes_percent_encoded_file_names() {
        assert_eq!(percent_decode("%E5%B0%8D%E5%B1%80%20%231.gib"), "對局 #1.gib");
        assert_eq!(percent_decode("plain.sgf"), "plain.sgf");
        assert_eq!(percent_decode("100%.sgf"), "100%.sgf");
        assert_eq!(percent_decode("%zz%4"), "%zz%4");
    }

    #[test]
    fn picks_game_records_from_cli_args() {
        assert_eq!(
            game_file_args(["--flag", "notes.txt", "/games/match.SGF", "/games/other.gib"]),
            ["/games/match.SGF", "/games/other.gib"]
        );
        assert!(game_file_args(["-open.sgf", "readme.md"]).is_empty());
        assert!(is_game_record_path("game.gib"));
        assert!(is_game_record_path("game.NGF"));
        assert!(!is_game_record_path("game.txt"));
    }

    #[test]
    fn pending_files_are_taken_in_order_once() {
        let pending = PendingOpenFiles::new(vec!["/a.sgf".into(), "/b.gib".into()]);
        pending.push("/c.ngf".into());
        assert_eq!(pending.take().as_deref(), Some("/a.sgf"));
        assert_eq!(pending.take().as_deref(), Some("/b.gib"));
        assert_eq!(pending.take().as_deref(), Some("/c.ngf"));
        assert_eq!(pending.take(), None);
    }
}
