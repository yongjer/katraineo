fn main() {
    // no commands for the page: the app calls it from Rust
    tauri_plugin::Builder::new(&[]).android_path("android").build();
}
