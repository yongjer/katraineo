//! Shares a file with another app, through Android's share sheet (android/src/main/java/SharePlugin.kt). The webview of
//! Android has no `navigator.share`, with which the page does this on iOS.
#![cfg(target_os = "android")]

use std::path::Path;

use serde::Serialize;
use tauri::plugin::{Builder, PluginHandle, TauriPlugin};
use tauri::{AppHandle, Manager, Runtime};

struct Share<R: Runtime>(PluginHandle<R>);

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ShareFileArgs<'a> {
    path: &'a Path,
    mime_type: &'a str,
}

pub fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("katraineo-share")
        .setup(|app, api| {
            let handle = api.register_android_plugin("io.github.yongjer.katraineo.share", "SharePlugin")?;
            app.manage(Share(handle));
            Ok(())
        })
        .build()
}

/// Let the user choose an app to give a file to, which has to be in the app's cache folder (the one that the
/// FileProvider of Tauri's Android template hands files out of).
pub fn share_file<R: Runtime>(app: &AppHandle<R>, path: &Path, mime_type: &str) -> tauri::Result<()> {
    let share = app.state::<Share<R>>();
    share.0.run_mobile_plugin::<()>("shareFile", ShareFileArgs { path, mime_type })?;
    Ok(())
}
