//! 前端调用的 Tauri 命令。所有文件读取都通过书架中的书籍 id 定位，不接受任意路径。

use crate::archive;
use crate::epub::{self, EpubInfo};
use crate::library::{
    is_safe_file_name, now_ms, Book, Bookmark, Library, Position, ReadingSettings, Settings, Shelf,
};
use crate::scan::{self, BookKind, Candidate, SourceFile};
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri::ipc::Response;
#[cfg(target_os = "android")]
use tauri::Manager;
use tauri::{AppHandle, Emitter, Runtime, State};

pub struct AppState {
    pub dir: PathBuf,
    pub lib: Mutex<Library>,
    pub warning: Mutex<Option<String>>,
    /// 书籍 id → 图片页列表（漫画包条目名或文件夹中的文件名）
    pub pages: Mutex<HashMap<String, Vec<String>>>,
}

impl AppState {
    pub fn new(dir: PathBuf) -> Self {
        let (lib, warning) = Library::load(&dir);
        let cache = dir.join("cache");
        let _ = std::fs::remove_dir_all(&cache);
        let _ = std::fs::create_dir_all(&cache);
        Self {
            dir,
            lib: Mutex::new(lib),
            warning: Mutex::new(warning),
            pages: Mutex::new(HashMap::new()),
        }
    }

    fn lock(&self) -> Result<std::sync::MutexGuard<'_, Library>, String> {
        self.lib.lock().map_err(|_| "书架数据被占用，请重启应用".to_string())
    }

    /// 修改书架并立即保存。
    fn update<T>(&self, f: impl FnOnce(&mut Library) -> Result<T, String>) -> Result<T, String> {
        let mut lib = self.lock()?;
        let out = f(&mut lib)?;
        lib.save(&self.dir)?;
        Ok(out)
    }

    fn book(&self, id: &str) -> Result<Book, String> {
        self.lock()?.book(id).cloned()
    }

    #[allow(dead_code)]
    fn active_shelf(&self) -> Result<Shelf, String> {
        let lib = self.lock()?;
        lib.shelf(&lib.active_shelf_id).cloned()
    }

    fn covers_dir(&self) -> PathBuf {
        self.dir.join("covers")
    }
    fn books_dir(&self) -> PathBuf {
        self.dir.join("books")
    }
    fn bg_dir(&self) -> PathBuf {
        self.dir.join("backgrounds")
    }

    #[allow(dead_code)]
    fn cache_dir(&self) -> PathBuf {
        self.dir.join("cache")
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LibraryView {
    pub books: Vec<Book>,
    pub shelves: Vec<Shelf>,
    pub active_shelf_id: String,
    pub settings: Settings,
    pub warning: Option<String>,
}

#[tauri::command]
pub fn get_library(state: State<'_, AppState>) -> Result<LibraryView, String> {
    let lib = state.lock()?;
    let warning = state.warning.lock().ok().and_then(|mut w| w.take());
    cleanup_backgrounds(&state.bg_dir(), &lib);
    Ok(LibraryView {
        books: lib.books.clone(),
        shelves: lib.shelves.clone(),
        active_shelf_id: lib.active_shelf_id.clone(),
        settings: lib.settings.clone(),
        warning,
    })
}

#[tauri::command]
pub fn create_shelf(
    state: State<'_, AppState>,
    name: String,
    root: String,
    root_name: String,
) -> Result<Shelf, String> {
    let name = name.trim();
    if name.is_empty() {
        return Err("书架名称不能为空".into());
    }
    if root.trim().is_empty() {
        return Err("书架文件夹不能为空".into());
    }
    let shelf = Shelf {
        id: uuid::Uuid::new_v4().to_string(),
        name: name.chars().take(32).collect(),
        root,
        root_name: root_name.chars().take(80).collect(),
        added_at: now_ms(),
    };
    state.update(|lib| {
        if lib
            .shelves
            .iter()
            .any(|item| item.root == shelf.root && item.name == shelf.name)
        {
            return Err("已经有同名书架使用这个文件夹".into());
        }
        lib.shelves.push(shelf.clone());
        lib.active_shelf_id = shelf.id.clone();
        Ok(())
    })?;
    Ok(shelf)
}

#[tauri::command]
pub fn select_shelf(state: State<'_, AppState>, id: String) -> Result<(), String> {
    state.update(|lib| {
        lib.shelf(&id)?;
        lib.active_shelf_id = id.clone();
        Ok(())
    })
}

#[tauri::command]
pub fn rename_shelf(state: State<'_, AppState>, id: String, name: String) -> Result<Shelf, String> {
    let name = name.trim();
    if name.is_empty() {
        return Err("书架名称不能为空".into());
    }
    state.update(|lib| {
        let shelf = lib.shelf_mut(&id)?;
        shelf.name = name.chars().take(32).collect();
        Ok(shelf.clone())
    })
}

/// 删除不再被任何设置引用的背景图片。
fn cleanup_backgrounds(dir: &Path, lib: &Library) {
    let Ok(rd) = std::fs::read_dir(dir) else { return };
    let mut used: Vec<String> = Vec::new();
    let mut push = |kind: &str, v: &str| {
        if kind == "image" {
            used.push(v.to_string());
        }
    };
    push(&lib.settings.shelf_background.kind, &lib.settings.shelf_background.value);
    push(&lib.settings.reading.background.kind, &lib.settings.reading.background.value);
    for b in &lib.books {
        if let Some(s) = &b.settings {
            push(&s.background.kind, &s.background.value);
        }
    }
    for e in rd.flatten() {
        let name = e.file_name().to_string_lossy().to_string();
        if !used.contains(&name) {
            let _ = std::fs::remove_file(e.path());
        }
    }
}

#[tauri::command]
pub fn save_settings(state: State<'_, AppState>, settings: Settings) -> Result<Settings, String> {
    state.update(|lib| {
        lib.settings = settings.sanitized();
        Ok(lib.settings.clone())
    })
}

// ---------- 选择与扫描 ----------

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FolderRef {
    pub uri: String,
    pub name: String,
}

#[tauri::command]
pub async fn pick_folder<R: Runtime>(app: AppHandle<R>) -> Result<Option<FolderRef>, String> {
    #[cfg(target_os = "android")]
    {
        let fa = app.state::<tauri_plugin_folder_access::FolderAccess<R>>();
        Ok(fa
            .pick_folder()?
            .map(|f| FolderRef { uri: f.uri, name: f.name }))
    }
    #[cfg(not(target_os = "android"))]
    {
        use tauri_plugin_dialog::DialogExt;
        let picked = app.dialog().file().set_title("选择书籍所在的文件夹").blocking_pick_folder();
        Ok(picked.and_then(|p| p.into_path().ok()).map(|p| FolderRef {
            name: p
                .file_name()
                .map(|n| n.to_string_lossy().to_string())
                .unwrap_or_default(),
            uri: p.to_string_lossy().to_string(),
        }))
    }
}

/// 阅读时隐藏系统状态栏和导航条（仅 Android）。
#[tauri::command]
pub async fn set_immersive<R: Runtime>(app: AppHandle<R>, enabled: bool) -> Result<(), String> {
    #[cfg(target_os = "android")]
    {
        app.state::<tauri_plugin_folder_access::FolderAccess<R>>()
            .set_immersive(enabled)
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = (app, enabled);
        Ok(())
    }
}

#[derive(Serialize)]
pub struct BatteryInfo {
    pub percent: i32,
    pub charging: bool,
}

/// 电量；取不到时 percent 为 -1。
#[tauri::command]
pub async fn battery_info<R: Runtime>(app: AppHandle<R>) -> Result<BatteryInfo, String> {
    #[cfg(target_os = "android")]
    {
        let (percent, charging) = app
            .state::<tauri_plugin_folder_access::FolderAccess<R>>()
            .battery()?;
        Ok(BatteryInfo { percent, charging })
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = app;
        Ok(BatteryInfo {
            percent: -1,
            charging: false,
        })
    }
}

fn mark_imported(state: &AppState, mut c: Vec<Candidate>) -> Result<Vec<Candidate>, String> {
    let lib = state.lock()?;
    for cand in c.iter_mut() {
        cand.imported = lib.has_source_in_shelf(&lib.active_shelf_id, &cand.key);
    }
    Ok(c)
}

async fn scan_root<R: Runtime>(
    app: &AppHandle<R>,
    state: &AppState,
    root: &str,
    name: &str,
) -> Result<Vec<Candidate>, String> {
    let entries: Vec<SourceFile> = if root.contains("://") {
        #[cfg(target_os = "android")]
        {
            let fa = app.state::<tauri_plugin_folder_access::FolderAccess<R>>();
            fa.scan_folder(root)?
                .into_iter()
                .map(|e| SourceFile {
                    uri: e.uri,
                    name: e.name,
                    dir: e.dir,
                    size: e.size,
                })
                .collect()
        }
        #[cfg(not(target_os = "android"))]
        {
            let _ = (app, root);
            return Err("不支持的文件夹地址".into());
        }
    } else {
        let root = PathBuf::from(root);
        tauri::async_runtime::spawn_blocking(move || scan::walk_dir(&root, 6, 20000))
            .await
            .map_err(|e| e.to_string())?
            .map_err(|e| format!("无法读取文件夹：{e}"))?
    };
    mark_imported(state, scan::classify(root, name, &entries))
}

#[tauri::command]
pub async fn scan_folder<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, AppState>,
    uri: String,
    name: String,
) -> Result<Vec<Candidate>, String> {
    scan_root(&app, &state, &uri, &name).await
}

#[tauri::command]
pub async fn scan_active_shelf<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, AppState>,
) -> Result<Vec<Candidate>, String> {
    let shelf = state.active_shelf()?;
    scan_root(&app, &state, &shelf.root, &shelf.name).await
}

#[tauri::command]
pub async fn pick_files<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, AppState>,
) -> Result<Vec<Candidate>, String> {
    use tauri_plugin_dialog::DialogExt;
    let builder = app.dialog().file().set_title("选择书籍或图片");
    #[cfg(not(target_os = "android"))]
    let builder = builder.add_filter(
        "书籍与图片",
        &["pdf", "epub", "cbz", "zip", "jpg", "jpeg", "png", "webp", "gif", "bmp", "avif"],
    );
    let Some(files) = builder.blocking_pick_files() else {
        return Ok(Vec::new());
    };
    let mut entries = Vec::new();
    for f in files {
        let uri = f.to_string();
        let (name, size) = match f.into_path() {
            Ok(p) if !uri.contains("://") || uri.starts_with("file://") => (
                p.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default(),
                std::fs::metadata(&p).map(|m| m.len()).unwrap_or(0),
            ),
            _ => (display_name(&app, &uri), 0),
        };
        entries.push(SourceFile { uri, name, dir: String::new(), size });
    }
    mark_imported(&state, scan::classify("picked", "所选图片", &entries))
}

#[allow(unused_variables)]
fn display_name<R: Runtime>(app: &AppHandle<R>, uri: &str) -> String {
    #[cfg(target_os = "android")]
    {
        let fa = app.state::<tauri_plugin_folder_access::FolderAccess<R>>();
        if let Ok(n) = fa.display_name(uri) {
            if !n.is_empty() {
                return n;
            }
        }
    }
    uri.rsplit('/').next().unwrap_or(uri).to_string()
}

/// 把来源文件复制到 dest（content:// 交给 Android 插件，普通路径直接复制）。
#[allow(unused_variables)]
fn copy_in<R: Runtime>(app: &AppHandle<R>, uri: &str, dest: &Path) -> Result<(), String> {
    if let Some(parent) = dest.parent() {
        std::fs::create_dir_all(parent).map_err(|e| format!("无法创建目录：{e}"))?;
    }
    if uri.contains("://") && !uri.starts_with("file://") {
        #[cfg(target_os = "android")]
        {
            let fa = app.state::<tauri_plugin_folder_access::FolderAccess<R>>();
            fa.copy_file(uri, &dest.to_string_lossy())?;
            return Ok(());
        }
        #[cfg(not(target_os = "android"))]
        return Err("不支持的文件地址".into());
    }
    let src = uri.strip_prefix("file://").unwrap_or(uri);
    std::fs::copy(src, dest).map_err(|e| format!("复制失败：{e}"))?;
    Ok(())
}

// ---------- 导入 ----------

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportFailure {
    pub title: String,
    pub reason: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportReport {
    pub added: Vec<Book>,
    pub failed: Vec<ImportFailure>,
    pub skipped: u32,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct ImportProgress {
    done: usize,
    total: usize,
    title: String,
}

/// 检查可读取的书籍文件，补全书名、页数等信息。
pub fn inspect(book: &mut Book, path: &Path) -> Result<(), String> {
    match book.kind {
        BookKind::Pdf => {
            let mut head = [0u8; 1024];
            use std::io::Read;
            let n = std::fs::File::open(path)
                .and_then(|mut f| f.read(&mut head))
                .map_err(|e| format!("无法读取文件：{e}"))?;
            if !head[..n].windows(5).any(|w| w == b"%PDF-") {
                return Err("不是有效的 PDF 文件".into());
            }
        }
        BookKind::Epub => {
            let info = epub::parse_file(path)?;
            if !info.title.trim().is_empty() {
                book.title = info.title.trim().to_string();
            }
            book.author = info.author;
            book.pages = info.spine.len() as u32;
        }
        BookKind::Comic => {
            let imgs = archive::list_images(path)?;
            if imgs.is_empty() {
                return Err("压缩包里没有图片".into());
            }
            book.pages = imgs.len() as u32;
        }
        BookKind::Images => {
            if book.parts.is_empty() {
                return Err("图片书没有可读取的页面".into());
            }
            book.pages = book.parts.len() as u32;
        }
    }
    Ok(())
}

fn is_remote_uri(uri: &str) -> bool {
    uri.contains("://") && !uri.starts_with("file://")
}

fn local_uri_path(uri: &str) -> &str {
    uri.strip_prefix("file://").unwrap_or(uri)
}

fn cached_source_path(state: &AppState, id: &str) -> PathBuf {
    state.cache_dir().join(id).join("source.bin")
}

fn materialized_uri<R: Runtime>(
    app: &AppHandle<R>,
    state: &AppState,
    book_id: &str,
    uri: &str,
    cache_name: &str,
) -> Result<PathBuf, String> {
    if !is_remote_uri(uri) {
        return Ok(PathBuf::from(local_uri_path(uri)));
    }
    let dest = state.cache_dir().join(book_id).join(cache_name);
    if dest.exists() && std::fs::metadata(&dest).map(|m| m.len() > 0).unwrap_or(false) {
        return Ok(dest);
    }
    copy_in(app, uri, &dest)?;
    Ok(dest)
}

fn materialized_book_path<R: Runtime>(
    app: &AppHandle<R>,
    state: &AppState,
    book: &Book,
) -> Result<PathBuf, String> {
    if !is_remote_uri(&book.path) {
        return Ok(PathBuf::from(local_uri_path(&book.path)));
    }
    let dest = cached_source_path(state, &book.id);
    if dest.exists() && std::fs::metadata(&dest).map(|m| m.len() > 0).unwrap_or(false) {
        return Ok(dest);
    }
    copy_in(app, &book.path, &dest)?;
    Ok(dest)
}

fn hash_file(path: &Path) -> Result<String, String> {
    let mut file = std::fs::File::open(path).map_err(|e| format!("无法校验文件：{e}"))?;
    let mut hasher = Sha256::new();
    let mut buffer = vec![0u8; 256 * 1024];
    loop {
        let n = file
            .read(&mut buffer)
            .map_err(|e| format!("无法校验文件：{e}"))?;
        if n == 0 {
            break;
        }
        hasher.update(&buffer[..n]);
    }
    Ok(hasher
        .finalize()
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect())
}

fn hash_uri<R: Runtime>(app: &AppHandle<R>, uri: &str) -> Result<String, String> {
    #[cfg(not(target_os = "android"))]
    let _ = app;
    if is_remote_uri(uri) {
        #[cfg(target_os = "android")]
        {
            return app
                .state::<tauri_plugin_folder_access::FolderAccess<R>>()
                .sha256(uri);
        }
        #[cfg(not(target_os = "android"))]
        return Err("不支持的文件地址".into());
    }
    hash_file(Path::new(local_uri_path(uri)))
}

fn fingerprint_candidate<R: Runtime>(
    app: &AppHandle<R>,
    cand: &Candidate,
) -> Result<String, String> {
    if cand.kind != BookKind::Images {
        let first = cand.files.first().ok_or("没有文件")?;
        return hash_uri(app, &first.uri);
    }

    let mut combined = Sha256::new();
    for file in &cand.files {
        let hash = hash_uri(app, &file.uri)?;
        combined.update(file.name.as_bytes());
        combined.update([0]);
        combined.update(hash.as_bytes());
        combined.update([0]);
    }
    let digest: String = combined
        .finalize()
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect();
    Ok(format!("images:{digest}"))
}

#[tauri::command]
pub async fn import_books<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, AppState>,
    candidates: Vec<Candidate>,
) -> Result<ImportReport, String> {
    let shelf = state.active_shelf()?;
    let total = candidates.len();
    let mut report = ImportReport { added: vec![], failed: vec![], skipped: 0 };
    for (i, cand) in candidates.iter().enumerate() {
        let _ = app.emit(
            "import-progress",
            ImportProgress { done: i, total, title: cand.title.clone() },
        );
        if state
            .lock()?
            .has_source_in_shelf(&shelf.id, &cand.key)
        {
            report.skipped += 1;
            continue;
        }
        let fingerprint = match fingerprint_candidate(&app, cand) {
            Ok(value) => value,
            Err(reason) => {
                report.failed.push(ImportFailure {
                    title: cand.title.clone(),
                    reason,
                });
                continue;
            }
        };
        if state
            .lock()?
            .has_fingerprint_in_shelf(&shelf.id, &fingerprint)
        {
            report.skipped += 1;
            continue;
        }
        let id = uuid::Uuid::new_v4().to_string();
        let first = match cand.files.first() {
            Some(file) => file,
            None => {
                report.failed.push(ImportFailure {
                    title: cand.title.clone(),
                    reason: "没有可导入的文件".into(),
                });
                continue;
            }
        };
        let path = if cand.kind == BookKind::Images {
            cand.folder_path.clone().unwrap_or_else(|| cand.key.clone())
        } else {
            first.uri.clone()
        };
        let parts = if cand.kind == BookKind::Images {
            cand.files.iter().map(|file| file.uri.clone()).collect()
        } else {
            Vec::new()
        };
        let result = (|| {
            let mut book = Book {
                id: id.clone(),
                title: cand.title.chars().take(120).collect(),
                author: String::new(),
                kind: cand.kind,
                path,
                source: cand.key.clone(),
                shelf_id: shelf.id.clone(),
                fingerprint: fingerprint.clone(),
                parts,
                owned: false,
                size: cand.size,
                pages: 0,
                cover: None,
                position: Position::default(),
                settings: None,
                bookmarks: vec![],
                added_at: now_ms(),
                last_read_at: 0,
            };
            let inspect_path = if book.kind == BookKind::Images {
                PathBuf::new()
            } else {
                materialized_book_path(&app, &state, &book)?
            };
            if !book.path.is_empty() {
                inspect(&mut book, &inspect_path)?;
            }
            Ok(book)
        })();
        match result {
            Ok(book) => {
                state.update(|lib| {
                    if lib.has_fingerprint_in_shelf(&shelf.id, &book.fingerprint) {
                        return Err("这本书已经导入过".into());
                    }
                    lib.books.push(book.clone());
                    Ok(())
                })?;
                report.added.push(book);
            }
            Err(reason) => {
                let _ = std::fs::remove_dir_all(state.cache_dir().join(&id));
                report.failed.push(ImportFailure { title: cand.title.clone(), reason });
            }
        }
    }
    let _ = app.emit("import-progress", ImportProgress { done: total, total, title: String::new() });
    Ok(report)
}

// ---------- 书籍维护 ----------

#[tauri::command]
pub fn delete_book(state: State<'_, AppState>, id: String) -> Result<(), String> {
    let removed = state.update(|lib| lib.remove(&id).ok_or_else(|| "书架上找不到这本书".to_string()))?;
    if removed.owned {
        let dir = state.books_dir().join(&removed.id);
        let _ = std::fs::remove_dir_all(dir);
    }
    if let Some(c) = removed.cover.filter(|c| is_safe_file_name(c)) {
        let _ = std::fs::remove_file(state.covers_dir().join(c));
    }
    if let Ok(mut p) = state.pages.lock() {
        p.remove(&id);
    }
    let _ = std::fs::remove_dir_all(state.cache_dir().join(&id));
    Ok(())
}

#[tauri::command]
pub fn rename_book(state: State<'_, AppState>, id: String, title: String) -> Result<Book, String> {
    let title = title.trim().to_string();
    if title.is_empty() {
        return Err("书名不能为空".into());
    }
    state.update(|lib| {
        let b = lib.book_mut(&id)?;
        b.title = title.chars().take(120).collect();
        Ok(b.clone())
    })
}

#[tauri::command]
pub fn save_position(state: State<'_, AppState>, id: String, position: Position) -> Result<(), String> {
    state.update(|lib| {
        let b = lib.book_mut(&id)?;
        b.position = position.sanitized();
        b.last_read_at = now_ms();
        Ok(())
    })
}

#[tauri::command]
pub fn save_book_settings(
    state: State<'_, AppState>,
    id: String,
    settings: Option<ReadingSettings>,
) -> Result<(), String> {
    state.update(|lib| {
        lib.book_mut(&id)?.settings = settings.map(|s| s.sanitized());
        Ok(())
    })
}

#[tauri::command]
pub fn set_book_pages(state: State<'_, AppState>, id: String, pages: u32) -> Result<(), String> {
    state.update(|lib| {
        lib.book_mut(&id)?.pages = pages;
        Ok(())
    })
}

#[tauri::command]
pub fn add_bookmark(
    state: State<'_, AppState>,
    id: String,
    position: Position,
    label: String,
) -> Result<Bookmark, String> {
    state.update(|lib| lib.add_bookmark(&id, position, &label))
}

#[tauri::command]
pub fn remove_bookmark(state: State<'_, AppState>, id: String, bookmark_id: String) -> Result<(), String> {
    state.update(|lib| lib.remove_bookmark(&id, &bookmark_id))
}

// ---------- 封面与背景 ----------

fn is_image_bytes(b: &[u8]) -> bool {
    b.starts_with(&[0xFF, 0xD8, 0xFF]) || b.starts_with(b"\x89PNG") || (b.len() > 12 && &b[8..12] == b"WEBP")
}

/// 保存前端生成的封面缩略图（JPEG/PNG 字节）。
#[tauri::command]
pub fn save_cover(state: State<'_, AppState>, id: String, bytes: Vec<u8>) -> Result<String, String> {
    if !is_image_bytes(&bytes) || bytes.len() > 8 * 1024 * 1024 {
        return Err("封面不是有效图片".into());
    }
    let old = state.book(&id)?.cover;
    let dir = state.covers_dir();
    std::fs::create_dir_all(&dir).map_err(|e| format!("无法保存封面：{e}"))?;
    let name = format!("{}-{}.jpg", id, now_ms());
    std::fs::write(dir.join(&name), bytes).map_err(|e| format!("无法保存封面：{e}"))?;
    state.update(|lib| {
        lib.book_mut(&id)?.cover = Some(name.clone());
        Ok(())
    })?;
    if let Some(old) = old.filter(|o| is_safe_file_name(o) && *o != name) {
        let _ = std::fs::remove_file(dir.join(old));
    }
    Ok(name)
}

#[tauri::command]
pub fn read_cover(state: State<'_, AppState>, name: String) -> Result<Response, String> {
    if !is_safe_file_name(&name) {
        return Err("封面文件名无效".into());
    }
    std::fs::read(state.covers_dir().join(&name))
        .map(Response::new)
        .map_err(|_| "封面文件丢失".to_string())
}

#[tauri::command]
pub async fn choose_background<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, AppState>,
    target: String,
) -> Result<Option<String>, String> {
    use tauri_plugin_dialog::DialogExt;
    if target != "shelf" && target != "reading" {
        return Err("背景类型无效".into());
    }
    let Some(file) = app
        .dialog()
        .file()
        .set_title("选择背景图片")
        .add_filter("图片", &["jpg", "jpeg", "png", "webp"])
        .blocking_pick_file()
    else {
        return Ok(None);
    };
    let uri = file.to_string();
    let local = file.into_path().ok().filter(|_| !uri.contains("://") || uri.starts_with("file://"));
    let name = format!("{target}-{}.img", now_ms());
    let dest = state.bg_dir().join(&name);
    match local {
        Some(p) => copy_in(&app, &p.to_string_lossy(), &dest)?,
        None => copy_in(&app, &uri, &dest)?,
    }
    let len = std::fs::metadata(&dest).map(|m| m.len()).unwrap_or(0);
    if len == 0 {
        let _ = std::fs::remove_file(&dest);
        return Err("所选图片为空".into());
    }
    Ok(Some(name))
}

#[tauri::command]
pub fn read_background(state: State<'_, AppState>, name: String) -> Result<Response, String> {
    if !is_safe_file_name(&name) {
        return Err("背景文件名无效".into());
    }
    std::fs::read(state.bg_dir().join(&name))
        .map(Response::new)
        .map_err(|_| "背景图片丢失，请重新选择".to_string())
}

// ---------- 读取书籍内容 ----------

fn missing(book: &Book) -> String {
    format!("找不到书籍文件：{}。文件可能已被移动或删除，可以从书架删除后重新导入。", book.path)
}

#[tauri::command]
pub async fn read_book_file<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, AppState>,
    id: String,
) -> Result<Response, String> {
    let book = state.book(&id)?;
    let path = materialized_book_path(&app, &state, &book)?;
    tauri::async_runtime::spawn_blocking(move || std::fs::read(&path).map_err(|_| missing(&book)))
        .await
        .map_err(|e| e.to_string())?
        .map(Response::new)
}

#[tauri::command]
pub async fn epub_info<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, AppState>,
    id: String,
) -> Result<EpubInfo, String> {
    let book = state.book(&id)?;
    if book.kind != BookKind::Epub {
        return Err("这不是 EPUB 书籍".into());
    }
    let path = materialized_book_path(&app, &state, &book)?;
    if !path.exists() {
        return Err(missing(&book));
    }
    tauri::async_runtime::spawn_blocking(move || epub::parse_file(&path))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn epub_resource<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, AppState>,
    id: String,
    path: String,
) -> Result<Response, String> {
    let book = state.book(&id)?;
    if book.kind != BookKind::Epub {
        return Err("这不是 EPUB 书籍".into());
    }
    let file = materialized_book_path(&app, &state, &book)?;
    tauri::async_runtime::spawn_blocking(move || {
        let mut zip = archive::open(&file)?;
        archive::read_entry(&mut zip, &path)
    })
    .await
    .map_err(|e| e.to_string())?
    .map(Response::new)
}

async fn page_list<R: Runtime>(
    app: &AppHandle<R>,
    state: &AppState,
    book: &Book,
) -> Result<Vec<String>, String> {
    if let Some(list) = state.pages.lock().ok().and_then(|p| p.get(&book.id).cloned()) {
        return Ok(list);
    }
    let list = match book.kind {
        BookKind::Comic => {
            let path = materialized_book_path(app, state, book)?;
            tauri::async_runtime::spawn_blocking(move || archive::list_images(&path))
                .await
                .map_err(|e| e.to_string())??
        }
        BookKind::Images if !book.parts.is_empty() => book.parts.clone(),
        BookKind::Images => {
            let path = PathBuf::from(local_uri_path(&book.path));
            let names = tauri::async_runtime::spawn_blocking(move || scan::list_images_in_dir(&path))
                .await
                .map_err(|e| e.to_string())?
                .map_err(|e| format!("无法读取文件夹：{e}"))?;
            let root = PathBuf::from(local_uri_path(&book.path));
            names
                .into_iter()
                .map(|name| root.join(name).to_string_lossy().to_string())
                .collect()
        }
        _ => return Err("这本书不是图片书".into()),
    };
    if list.is_empty() {
        return Err("没有找到图片页".into());
    }
    if let Ok(mut p) = state.pages.lock() {
        p.insert(book.id.clone(), list.clone());
    }
    Ok(list)
}

#[tauri::command]
pub async fn image_page_count<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, AppState>,
    id: String,
) -> Result<u32, String> {
    let book = state.book(&id)?;
    let n = page_list(&app, &state, &book).await?.len() as u32;
    if n != book.pages {
        let _ = state.update(|lib| {
            lib.book_mut(&id)?.pages = n;
            Ok(())
        });
    }
    Ok(n)
}

async fn read_image_page<R: Runtime>(
    app: &AppHandle<R>,
    state: &AppState,
    book: &Book,
    list: &[String],
    index: usize,
) -> Result<Vec<u8>, String> {
    let name = list.get(index).ok_or("页码超出范围")?;
    match book.kind {
        BookKind::Comic => {
            let path = materialized_book_path(app, state, book)?;
            let entry = name.clone();
            tauri::async_runtime::spawn_blocking(move || {
                let mut zip = archive::open(&path)?;
                archive::read_entry(&mut zip, &entry)
            })
            .await
            .map_err(|e| e.to_string())?
        }
        BookKind::Images => {
            let path = materialized_uri(
                app,
                state,
                &book.id,
                name,
                &format!("pages/{index:08}.bin"),
            )?;
            tauri::async_runtime::spawn_blocking(move || {
                std::fs::read(&path).map_err(|e| format!("读取图片失败：{e}"))
            })
            .await
            .map_err(|e| e.to_string())?
        }
        _ => Err("这本书不是图片书".into()),
    }
}

#[tauri::command]
pub async fn image_page<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, AppState>,
    id: String,
    index: u32,
) -> Result<Response, String> {
    let book = state.book(&id)?;
    let list = page_list(&app, &state, &book).await?;
    read_image_page(&app, &state, &book, &list, index as usize)
        .await
        .map(Response::new)
}

/// 用于生成封面缩略图的原始图片（EPUB 封面或图片书第一页）。
#[tauri::command]
pub async fn cover_source<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, AppState>,
    id: String,
) -> Result<Response, String> {
    let book = state.book(&id)?;
    match book.kind {
        BookKind::Epub => {
            let path = materialized_book_path(&app, &state, &book)?;
            tauri::async_runtime::spawn_blocking(move || {
                let mut zip = archive::open(&path)?;
                let info = epub::parse(&mut zip)?;
                let cover = info.cover.ok_or("这本 EPUB 没有封面图片")?;
                archive::read_entry(&mut zip, &cover)
            })
            .await
            .map_err(|e| e.to_string())?
            .map(Response::new)
        }
        BookKind::Comic | BookKind::Images => {
            let list = page_list(&app, &state, &book).await?;
            read_image_page(&app, &state, &book, &list, 0)
                .await
                .map(Response::new)
        }
        BookKind::Pdf => Err("PDF 封面由阅读器渲染".into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::archive::tests::make_zip;

    fn book(kind: BookKind, path: &Path) -> Book {
        Book {
            id: "x".into(),
            title: "原名".into(),
            author: String::new(),
            kind,
            path: path.to_string_lossy().to_string(),
            source: "s".into(),
            shelf_id: "shelf-a".into(),
            fingerprint: "fingerprint".into(),
            parts: vec![],
            owned: false,
            size: 0,
            pages: 0,
            cover: None,
            position: Position::default(),
            settings: None,
            bookmarks: vec![],
            added_at: 0,
            last_read_at: 0,
        }
    }

    #[test]
    fn inspect_validates_files() {
        let tmp = tempfile::tempdir().expect("tmp");
        let pdf = tmp.path().join("a.pdf");
        std::fs::write(&pdf, b"%PDF-1.7\n...").expect("w");
        assert!(inspect(&mut book(BookKind::Pdf, &pdf), &pdf).is_ok());
        let fake = tmp.path().join("b.pdf");
        std::fs::write(&fake, b"hello").expect("w");
        assert!(inspect(&mut book(BookKind::Pdf, &fake), &fake).is_err());

        let cbz = tmp.path().join("c.cbz");
        make_zip(&cbz, &[("1.jpg", b"a"), ("2.jpg", b"b")]);
        let mut b = book(BookKind::Comic, &cbz);
        inspect(&mut b, &cbz).expect("cbz");
        assert_eq!(b.pages, 2);

        let empty = tmp.path().join("d.zip");
        make_zip(&empty, &[("readme.txt", b"a")]);
        assert!(inspect(&mut book(BookKind::Comic, &empty), &empty).is_err());

        let album = tmp.path().join("album");
        std::fs::create_dir(&album).expect("mkdir");
        std::fs::write(album.join("1.png"), b"x").expect("w");
        let mut b = book(BookKind::Images, &album);
        b.parts = vec![album.join("1.png").to_string_lossy().to_string()];
        inspect(&mut b, &album).expect("album");
        assert_eq!(b.pages, 1);
    }

    #[test]
    fn image_magic() {
        assert!(is_image_bytes(&[0xFF, 0xD8, 0xFF, 0xE0]));
        assert!(is_image_bytes(b"\x89PNG\r\n"));
        assert!(!is_image_bytes(b"GIF89a"));
    }

    #[test]
    fn unused_backgrounds_are_removed() {
        let tmp = tempfile::tempdir().expect("tmp");
        std::fs::write(tmp.path().join("shelf-1.img"), b"x").expect("w");
        std::fs::write(tmp.path().join("shelf-2.img"), b"x").expect("w");
        let mut lib = Library::default();
        lib.settings.shelf_background = crate::library::Background {
            kind: "image".into(),
            value: "shelf-2.img".into(),
        };
        cleanup_backgrounds(tmp.path(), &lib);
        assert!(!tmp.path().join("shelf-1.img").exists());
        assert!(tmp.path().join("shelf-2.img").exists());
    }
}
