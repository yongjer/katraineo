// Phones and tablets (Android, iOS) connect to KataGo on another computer and are updated by their app store, so
// running KataGo, its models, the app's own updates and watching folders are for the desktop only.
#[cfg(desktop)]
mod appimage;
#[cfg(desktop)]
mod contribute;
#[cfg(desktop)]
mod docker;
mod engine;
mod files;
#[cfg(desktop)]
mod models;
#[cfg(desktop)]
mod paths;
#[cfg(desktop)]
mod updates;
#[cfg(desktop)]
mod watch;

use tauri::{AppHandle, Emitter, Manager, RunEvent};

/// Held by the tests that start programs. Starting one takes hold of the files that are being written at that moment, and
/// a program that another test has just written cannot start until they are let go.
#[cfg(all(test, unix))]
static STARTS_PROGRAMS: std::sync::Mutex<()> = std::sync::Mutex::new(());

/// Queue a game record passed from the OS and notify the UI, which takes it from the queue: its path (a double-click, a
/// command line argument, or a second instance), or on phones and tablets the URI of what another app opened or shared
/// with this one.
fn queue_open_file(app: &AppHandle, path: String) {
    app.state::<files::PendingOpenFiles>().push(path.clone());
    #[cfg(desktop)]
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
    let _ = app.emit("open-game-file", path);
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let initial_files = files::game_file_args(std::env::args().skip(1));
    let mut builder = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_opener::init())
        .manage(engine::EngineState::default())
        .manage(files::PendingOpenFiles::new(initial_files));

    #[cfg(desktop)]
    {
        builder = builder
            .plugin(tauri_plugin_updater::Builder::new().build())
            .plugin(tauri_plugin_window_state::Builder::default().build())
            .plugin(tauri_plugin_single_instance::init(|app, argv, _cwd| {
                let paths = files::game_file_args(argv.into_iter().skip(1));
                if !paths.is_empty() {
                    for path in paths {
                        queue_open_file(app, path);
                    }
                } else if let Some(window) = app.get_webview_window("main") {
                    let _ = window.unminimize();
                    let _ = window.set_focus();
                }
            }))
            .manage(contribute::ContributeState::default())
            .manage(models::Downloads::default())
            .manage(updates::PendingUpdate::default())
            .manage(watch::FolderWatch::default());
    }
    #[cfg(mobile)]
    {
        builder = builder.plugin(tauri_plugin_fs::init());
    }
    #[cfg(target_os = "android")]
    {
        builder = builder.plugin(tauri_plugin_katraineo_android::init());
    }

    let app = builder
        .invoke_handler(tauri::generate_handler![
            engine::engine_start,
            engine::engine_send,
            engine::engine_stop,
            files::read_game_file,
            files::write_text_file,
            files::write_binary_file,
            files::load_config,
            files::save_config,
            files::keep_unreadable_config,
            files::save_autosave,
            files::load_autosave,
            files::clear_autosave,
            files::load_data,
            files::save_data,
            files::list_themes,
            files::read_theme_file,
            files::fetch_text,
            files::take_pending_open_file,
            files::decode_game_data,
            #[cfg(mobile)]
            files::write_document,
            #[cfg(mobile)]
            files::read_document,
            #[cfg(target_os = "android")]
            files::share_document,
            #[cfg(desktop)]
            contribute::contribute_start,
            #[cfg(desktop)]
            contribute::contribute_send,
            #[cfg(desktop)]
            contribute::contribute_stop,
            #[cfg(desktop)]
            contribute::contribute_password_saved,
            #[cfg(desktop)]
            contribute::contribute_save_password,
            #[cfg(desktop)]
            contribute::contribute_forget_password,
            #[cfg(desktop)]
            models::list_models,
            #[cfg(desktop)]
            models::resolve_model_endpoint,
            #[cfg(desktop)]
            models::download_model,
            #[cfg(desktop)]
            models::cancel_model_download,
            #[cfg(desktop)]
            models::katago_builds,
            #[cfg(desktop)]
            models::download_katago,
            #[cfg(desktop)]
            models::downloaded_katago,
            #[cfg(desktop)]
            updates::update_check,
            #[cfg(desktop)]
            updates::update_install,
            #[cfg(desktop)]
            watch::watch_game_folder,
            #[cfg(desktop)]
            watch::list_game_files,
        ])
        .build(tauri::generate_context!())
        .expect("error while building Katraineo");

    app.run(|handle, event| match event {
        RunEvent::Exit => {
            engine::shutdown(handle);
            #[cfg(desktop)]
            contribute::shutdown(handle);
        }
        #[cfg(target_os = "macos")]
        RunEvent::Opened { urls } => {
            for url in urls {
                if let Ok(path) = url.to_file_path() {
                    let s = path.to_string_lossy().into_owned();
                    if files::is_game_record_path(&s) {
                        queue_open_file(handle, s);
                    }
                }
            }
        }
        #[cfg(mobile)]
        RunEvent::Opened { urls } => {
            if let Some(uri) = files::shared_item(&urls) {
                queue_open_file(handle, uri);
            }
        }
        _ => {}
    });
}
