//! 拾页 — 本地 PDF / EPUB / 漫画 / 扫描书阅读器。

pub mod archive;
pub mod commands;
pub mod epub;
pub mod library;
pub mod scan;

use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let result = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_folder_access::init())
        .setup(|app| {
            let dir = app.path().app_data_dir()?;
            std::fs::create_dir_all(&dir)?;
            app.manage(commands::AppState::new(dir));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::get_library,
            commands::save_settings,
            commands::create_shelf,
            commands::select_shelf,
            commands::rename_shelf,
            commands::pick_folder,
            commands::set_immersive,
            commands::battery_info,
            commands::scan_folder,
            commands::scan_active_shelf,
            commands::pick_files,
            commands::import_books,
            commands::delete_book,
            commands::rename_book,
            commands::save_position,
            commands::save_book_settings,
            commands::set_book_pages,
            commands::add_bookmark,
            commands::remove_bookmark,
            commands::save_cover,
            commands::read_cover,
            commands::choose_background,
            commands::read_background,
            commands::read_book_file,
            commands::epub_info,
            commands::epub_resource,
            commands::image_page_count,
            commands::image_page,
            commands::cover_source,
        ])
        .run(tauri::generate_context!());
    if let Err(e) = result {
        eprintln!("拾页启动失败：{e}");
    }
}
