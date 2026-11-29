//! Folders of game records: listing them (for analyzing a folder of games at once), and watching a folder for new
//! ones, such as the folder where Fox or Tygem saves finished games. The UI hears of each new or changed record once
//! it has stopped changing (`watched-game-file`), and offers to open it.
//!
//! The folder is scanned every two seconds rather than watched with OS notifications: that works the same on every
//! platform and for network folders, and a record is only announced once two scans in a row found it the same,
//! so that a record is not opened while it is still being written.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::{Duration, SystemTime};

use tauri::{AppHandle, Emitter, State};

use crate::files::is_game_record_path;

const POLL: Duration = Duration::from_secs(2);
/// Subfolders are watched this deep (some programs save games in a folder per month or per day).
const MAX_DEPTH: usize = 3;
/// Subfolders are listed this deep.
const MAX_LIST_DEPTH: usize = 8;
/// A scan stops after this many records: a folder that large is not one games are saved to.
const MAX_FILES: usize = 50_000;

/// The size and modification time of each game record in the folder.
pub type Snapshot = HashMap<PathBuf, (u64, SystemTime)>;

/// The game records in `dir` and its subfolders (not hidden ones), up to `MAX_DEPTH` deep.
pub fn scan(dir: &Path) -> Snapshot {
    scan_to_depth(dir, MAX_DEPTH)
}

fn scan_to_depth(dir: &Path, max_depth: usize) -> Snapshot {
    let mut found = Snapshot::new();
    scan_into(dir, 0, max_depth, &mut found);
    found
}

fn scan_into(dir: &Path, depth: usize, max_depth: usize, found: &mut Snapshot) {
    let Ok(entries) = std::fs::read_dir(dir) else { return };
    for entry in entries.flatten() {
        if found.len() >= MAX_FILES {
            return;
        }
        let path = entry.path();
        let Ok(meta) = entry.metadata() else { continue };
        let hidden = entry.file_name().to_string_lossy().starts_with('.');
        if meta.is_dir() {
            if depth < max_depth && !hidden {
                scan_into(&path, depth + 1, max_depth, found);
            }
        } else if meta.is_file() && !hidden && is_game_record_path(&path.to_string_lossy()) {
            found.insert(path, (meta.len(), meta.modified().unwrap_or(SystemTime::UNIX_EPOCH)));
        }
    }
}

/// Which records to announce, scan by scan.
pub struct Tracker {
    /// what the records were when they were announced (or when watching started)
    known: Snapshot,
    /// new or changed records as the last scan found them, not announced yet
    pending: Snapshot,
}

impl Tracker {
    /// Start watching: the records already there are not new.
    pub fn new(baseline: Snapshot) -> Self {
        Self { known: baseline, pending: Snapshot::new() }
    }

    /// The records that are new or changed and were the same in the previous scan, so finished.
    pub fn update(&mut self, scan: Snapshot) -> Vec<PathBuf> {
        let mut finished = Vec::new();
        for (path, meta) in &scan {
            if self.known.get(path) == Some(meta) || meta.0 == 0 {
                continue; // unchanged, or created but nothing written yet
            }
            if self.pending.get(path) == Some(meta) {
                self.pending.remove(path);
                self.known.insert(path.clone(), *meta);
                finished.push(path.clone());
            } else {
                self.pending.insert(path.clone(), *meta);
            }
        }
        // a record that is gone is new again if it comes back
        self.known.retain(|p, _| scan.contains_key(p));
        self.pending.retain(|p, _| scan.contains_key(p));
        finished.sort();
        finished
    }
}

/// The game records in a folder, and in its subfolders when `recursive`, sorted by path.
#[tauri::command]
pub fn list_game_files(path: String, recursive: bool) -> Result<Vec<String>, String> {
    let dir = PathBuf::from(path.trim());
    if !dir.is_dir() {
        return Err(format!("{path} is not a folder"));
    }
    let mut files: Vec<String> = scan_to_depth(&dir, if recursive { MAX_LIST_DEPTH } else { 0 })
        .into_keys()
        .map(|p| p.to_string_lossy().into_owned())
        .collect();
    files.sort();
    Ok(files)
}

/// Counts the watches started: a watch ends once a newer one has started (or watching has been turned off).
#[derive(Default)]
pub struct FolderWatch(Arc<AtomicU64>);

/// Watch `path` for new game records, or stop watching with no path.
#[tauri::command]
pub fn watch_game_folder(app: AppHandle, state: State<'_, FolderWatch>, path: Option<String>) -> Result<(), String> {
    let generation = state.0.fetch_add(1, Ordering::SeqCst) + 1;
    let Some(path) = path.map(|p| p.trim().to_string()).filter(|p| !p.is_empty()) else {
        return Ok(());
    };
    let dir = PathBuf::from(&path);
    if !dir.is_dir() {
        return Err(format!("{path} is not a folder"));
    }
    let current = state.0.clone();
    std::thread::spawn(move || {
        let mut tracker = Tracker::new(scan(&dir));
        loop {
            std::thread::sleep(POLL);
            if current.load(Ordering::SeqCst) != generation {
                return;
            }
            for file in tracker.update(scan(&dir)) {
                let _ = app.emit("watched-game-file", file.to_string_lossy().into_owned());
            }
        }
    });
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn snapshot(entries: &[(&str, u64, u64)]) -> Snapshot {
        entries
            .iter()
            .map(|(p, size, secs)| (PathBuf::from(p), (*size, SystemTime::UNIX_EPOCH + Duration::from_secs(*secs))))
            .collect()
    }

    #[test]
    fn announces_new_records_once_they_stop_changing() {
        let mut t = Tracker::new(snapshot(&[("old.sgf", 100, 1)]));
        assert!(t.update(snapshot(&[("old.sgf", 100, 1)])).is_empty());
        // being written: growing, then the same in two scans
        assert!(t.update(snapshot(&[("old.sgf", 100, 1), ("new.sgf", 0, 5)])).is_empty());
        assert!(t.update(snapshot(&[("old.sgf", 100, 1), ("new.sgf", 50, 6)])).is_empty());
        assert!(t.update(snapshot(&[("old.sgf", 100, 1), ("new.sgf", 80, 7)])).is_empty());
        assert_eq!(t.update(snapshot(&[("old.sgf", 100, 1), ("new.sgf", 80, 7)])), [PathBuf::from("new.sgf")]);
        // announced once
        assert!(t.update(snapshot(&[("old.sgf", 100, 1), ("new.sgf", 80, 7)])).is_empty());
    }

    #[test]
    fn announces_changed_and_recreated_records() {
        let mut t = Tracker::new(snapshot(&[("a.sgf", 100, 1)]));
        assert!(t.update(snapshot(&[("a.sgf", 120, 2)])).is_empty());
        assert_eq!(t.update(snapshot(&[("a.sgf", 120, 2)])), [PathBuf::from("a.sgf")]);
        assert!(t.update(snapshot(&[])).is_empty()); // deleted
        assert!(t.update(snapshot(&[("a.sgf", 120, 2)])).is_empty());
        assert_eq!(t.update(snapshot(&[("a.sgf", 120, 2)])), [PathBuf::from("a.sgf")]);
    }

    #[test]
    fn scans_game_records_in_subfolders() {
        let dir = std::env::temp_dir().join(format!("katraineo-watch-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        for sub in ["2026/11", ".hidden", "a/b/c/d"] {
            std::fs::create_dir_all(dir.join(sub)).unwrap();
        }
        for file in
            ["top.sgf", "2026/11/game.GIB", "notes.txt", ".hidden/secret.sgf", "a/b/c/deep.ngf", "a/b/c/d/too-deep.sgf"]
        {
            std::fs::write(dir.join(file), "(;)").unwrap();
        }
        let mut names: Vec<String> =
            scan(&dir).keys().map(|p| p.strip_prefix(&dir).unwrap().to_string_lossy().replace('\\', "/")).collect();
        names.sort();
        assert_eq!(names, ["2026/11/game.GIB", "a/b/c/deep.ngf", "top.sgf"]);
        let listed = |recursive| -> Vec<String> {
            list_game_files(dir.to_string_lossy().into_owned(), recursive)
                .unwrap()
                .iter()
                .map(|p| Path::new(p).strip_prefix(&dir).unwrap().to_string_lossy().replace('\\', "/"))
                .collect()
        };
        assert_eq!(listed(false), ["top.sgf"]);
        assert_eq!(listed(true), ["2026/11/game.GIB", "a/b/c/d/too-deep.sgf", "a/b/c/deep.ngf", "top.sgf"]);
        assert!(list_game_files(dir.join("top.sgf").to_string_lossy().into_owned(), true).is_err());
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
