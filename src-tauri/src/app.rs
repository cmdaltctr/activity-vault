//! GUI mode: builds and runs the Tauri app.

pub fn run() -> tauri::Result<()> {
    tauri::Builder::default()
        // Folder and zip picking happens in Rust commands, so the webview gets no dialog permission.
        .plugin(tauri_plugin_dialog::init())
        .run(tauri::generate_context!())
}
