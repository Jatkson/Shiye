//! 书架数据：书籍、阅读进度、阅读设置、书签和全局设置，保存为应用数据目录里的 JSON。

use crate::scan::BookKind;
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::path::{Path, PathBuf};

pub const LIBRARY_FILE: &str = "library.json";
pub const SCHEMA_VERSION: u32 = 2;

/// 背景：预设名、纯色（#rrggbb）或图片（应用数据目录 backgrounds/ 下的文件名）。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Background {
    pub kind: String,
    pub value: String,
}

impl Background {
    pub fn preset(name: &str) -> Self {
        Self {
            kind: "preset".into(),
            value: name.into(),
        }
    }

    fn sanitized(&self, fallback: &str) -> Self {
        match self.kind.as_str() {
            "preset" if !self.value.is_empty() && self.value.len() < 32 => self.clone(),
            "color" if is_hex_color(&self.value) => self.clone(),
            "image" if is_safe_file_name(&self.value) => self.clone(),
            _ => Background::preset(fallback),
        }
    }
}

pub fn is_hex_color(s: &str) -> bool {
    s.len() == 7 && s.starts_with('#') && s[1..].chars().all(|c| c.is_ascii_hexdigit())
}

/// 只允许简单文件名，防止路径穿越。
pub fn is_safe_file_name(s: &str) -> bool {
    !s.is_empty()
        && s.len() < 128
        && !s.starts_with('.')
        && s.chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_' || c == '.')
}

/// 四边裁剪比例（0 – 0.45）。
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct Crop {
    pub top: f64,
    pub bottom: f64,
    pub left: f64,
    pub right: f64,
}

impl Crop {
    pub fn sanitized(&self) -> Self {
        let c = |v: f64| {
            if v.is_finite() {
                v.clamp(0.0, 0.45)
            } else {
                0.0
            }
        };
        Self {
            top: c(self.top),
            bottom: c(self.bottom),
            left: c(self.left),
            right: c(self.right),
        }
    }
}

/// 阅读设置（全局默认值，也可以针对单本书保存）。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct ReadingSettings {
    /// auto | single | double
    pub display: String,
    pub crop: Crop,
    pub background: Background,
    /// ltr（左往右翻）| rtl（日漫，右往左翻）
    pub direction: String,
    /// 双页时封面单独显示
    pub cover_alone: bool,
    /// curl（仿真翻页）| slide（平移）| none（无动画）
    pub flip: String,
    /// EPUB 字号（px）
    pub font_size: u32,
    /// EPUB 行距（百分比）
    pub line_height: u32,
    /// 在每页正下方显示该页自己的页码
    pub show_page_number: bool,
    /// 双页时每页在各自半屏中居中，而不是靠向书脊
    pub center_pages: bool,
}

impl Default for ReadingSettings {
    fn default() -> Self {
        Self {
            display: "auto".into(),
            crop: Crop::default(),
            background: Background::preset("paper"),
            direction: "ltr".into(),
            cover_alone: true,
            flip: "curl".into(),
            font_size: 19,
            line_height: 175,
            show_page_number: true,
            center_pages: true,
        }
    }
}

impl ReadingSettings {
    pub fn sanitized(&self) -> Self {
        let d = Self::default();
        let pick = |v: &str, allowed: &[&str], def: &str| {
            if allowed.contains(&v) {
                v.to_string()
            } else {
                def.to_string()
            }
        };
        Self {
            display: pick(&self.display, &["auto", "single", "double"], &d.display),
            crop: self.crop.sanitized(),
            background: self.background.sanitized("paper"),
            direction: pick(&self.direction, &["ltr", "rtl"], &d.direction),
            cover_alone: self.cover_alone,
            flip: pick(&self.flip, &["curl", "slide", "none"], &d.flip),
            font_size: self.font_size.clamp(12, 40),
            line_height: self.line_height.clamp(120, 260),
            show_page_number: self.show_page_number,
            center_pages: self.center_pages,
        }
    }
}

/// 阅读位置。固定版式书用 page；EPUB 用 chapter + 章节内比例 fraction。
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Position {
    pub page: u32,
    pub chapter: u32,
    pub fraction: f64,
    /// 全书进度 0 – 1
    pub percent: f64,
}

impl Position {
    pub fn sanitized(&self) -> Self {
        let unit = |v: f64| if v.is_finite() { v.clamp(0.0, 1.0) } else { 0.0 };
        Self {
            page: self.page,
            chapter: self.chapter,
            fraction: unit(self.fraction),
            percent: unit(self.percent),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Bookmark {
    pub id: String,
    pub position: Position,
    pub label: String,
    pub created_at: u64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Shelf {
    pub id: String,
    pub name: String,
    /// Android content:// 树地址或桌面端绝对目录
    pub root: String,
    #[serde(default)]
    pub root_name: String,
    pub added_at: u64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Book {
    pub id: String,
    pub title: String,
    #[serde(default)]
    pub author: String,
    pub kind: BookKind,
    /// 书籍文件路径；图片书为图片所在文件夹
    pub path: String,
    /// 导入来源（用于识别重复导入）
    pub source: String,
    #[serde(default)]
    pub shelf_id: String,
    /// 书内内容族指纹；不同书架可分别保存相同指纹
    #[serde(default)]
    pub fingerprint: String,
    /// 图片书成员 URI（Android SAF 直接读取时使用）
    #[serde(default)]
    pub parts: Vec<String>,
    /// 文件是否复制在应用目录里（删除书籍时一并删除）
    #[serde(default)]
    pub owned: bool,
    #[serde(default)]
    pub size: u64,
    /// 总页数（EPUB 为章节数），0 表示尚未统计
    #[serde(default)]
    pub pages: u32,
    /// 封面文件名（covers/ 目录下）
    #[serde(default)]
    pub cover: Option<String>,
    #[serde(default)]
    pub position: Position,
    /// 本书专属阅读设置；None 时使用全局默认
    #[serde(default)]
    pub settings: Option<ReadingSettings>,
    #[serde(default)]
    pub bookmarks: Vec<Bookmark>,
    pub added_at: u64,
    #[serde(default)]
    pub last_read_at: u64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Settings {
    pub shelf_background: Background,
    pub reading: ReadingSettings,
    /// recent | title | added | progress
    pub sort: String,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            shelf_background: Background::preset("slate"),
            reading: ReadingSettings::default(),
            sort: "recent".into(),
        }
    }
}

impl Settings {
    pub fn sanitized(&self) -> Self {
        Self {
            shelf_background: self.shelf_background.sanitized("slate"),
            reading: self.reading.sanitized(),
            sort: if ["recent", "title", "added", "progress"].contains(&self.sort.as_str()) {
                self.sort.clone()
            } else {
                "recent".into()
            },
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Library {
    #[serde(default)]
    pub version: u32,
    #[serde(default)]
    pub books: Vec<Book>,
    #[serde(default)]
    pub shelves: Vec<Shelf>,
    #[serde(default)]
    pub active_shelf_id: String,
    #[serde(default)]
    pub settings: Settings,
}

impl Default for Library {
    fn default() -> Self {
        Self {
            version: SCHEMA_VERSION,
            books: Vec::new(),
            shelves: Vec::new(),
            active_shelf_id: String::new(),
            settings: Settings::default(),
        }
    }
}

pub fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

impl Library {
    /// 读取书架文件。文件损坏时把它改名备份，再从空书架开始，避免数据被覆盖丢失。
    pub fn load(dir: &Path) -> (Self, Option<String>) {
        let path = dir.join(LIBRARY_FILE);
        let text = match std::fs::read_to_string(&path) {
            Ok(t) => t,
            Err(_) => return (Self::default(), None),
        };
        match serde_json::from_str::<Library>(&text) {
            Ok(mut lib) => {
                lib.version = SCHEMA_VERSION;
                lib.settings = lib.settings.sanitized();
                lib.shelves.retain(|shelf| {
                    !shelf.id.is_empty() && !shelf.name.trim().is_empty() && !shelf.root.is_empty()
                });
                let mut seen = HashSet::new();
                lib.shelves.retain(|shelf| seen.insert(shelf.id.clone()));
                if !lib.shelves.iter().any(|shelf| shelf.id == lib.active_shelf_id) {
                    lib.active_shelf_id = lib
                        .shelves
                        .first()
                        .map(|shelf| shelf.id.clone())
                        .unwrap_or_default();
                }
                lib.books.retain(|book| {
                    !book.shelf_id.is_empty()
                        && lib.shelves.iter().any(|shelf| shelf.id == book.shelf_id)
                });
                (lib, None)
            }
            Err(e) => {
                let backup = dir.join(format!("library.broken-{}.json", now_ms()));
                let _ = std::fs::rename(&path, &backup);
                (
                    Self::default(),
                    Some(format!(
                        "书架数据无法读取（{e}），已备份为 {}",
                        backup.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default()
                    )),
                )
            }
        }
    }

    /// 原子写入：先写临时文件再改名。
    pub fn save(&self, dir: &Path) -> Result<(), String> {
        std::fs::create_dir_all(dir).map_err(|e| format!("无法创建数据目录：{e}"))?;
        let path = dir.join(LIBRARY_FILE);
        let tmp: PathBuf = dir.join(format!("{LIBRARY_FILE}.tmp"));
        let json = serde_json::to_vec_pretty(self).map_err(|e| e.to_string())?;
        std::fs::write(&tmp, json).map_err(|e| format!("保存失败：{e}"))?;
        std::fs::rename(&tmp, &path).map_err(|e| format!("保存失败：{e}"))
    }

    pub fn book(&self, id: &str) -> Result<&Book, String> {
        self.books
            .iter()
            .find(|b| b.id == id)
            .ok_or_else(|| "书架上找不到这本书".to_string())
    }

    pub fn book_mut(&mut self, id: &str) -> Result<&mut Book, String> {
        self.books
            .iter_mut()
            .find(|b| b.id == id)
            .ok_or_else(|| "书架上找不到这本书".to_string())
    }

    pub fn has_source(&self, source: &str) -> bool {
        self.books.iter().any(|b| b.source == source)
    }

    pub fn has_source_in_shelf(&self, shelf_id: &str, source: &str) -> bool {
        self.books
            .iter()
            .any(|book| book.shelf_id == shelf_id && book.source == source)
    }

    pub fn has_fingerprint_in_shelf(&self, shelf_id: &str, fingerprint: &str) -> bool {
        if fingerprint.is_empty() {
            return false;
        }
        self.books
            .iter()
            .any(|book| book.shelf_id == shelf_id && book.fingerprint == fingerprint)
    }

    pub fn shelf(&self, id: &str) -> Result<&Shelf, String> {
        self.shelves
            .iter()
            .find(|shelf| shelf.id == id)
            .ok_or_else(|| "找不到这个书架".to_string())
    }

    pub fn shelf_mut(&mut self, id: &str) -> Result<&mut Shelf, String> {
        self.shelves
            .iter_mut()
            .find(|shelf| shelf.id == id)
            .ok_or_else(|| "找不到这个书架".to_string())
    }

    pub fn remove(&mut self, id: &str) -> Option<Book> {
        let idx = self.books.iter().position(|b| b.id == id)?;
        Some(self.books.remove(idx))
    }

    pub fn add_bookmark(&mut self, id: &str, position: Position, label: &str) -> Result<Bookmark, String> {
        let book = self.book_mut(id)?;
        let position = position.sanitized();
        let label = label.trim();
        let label: String = if label.is_empty() {
            "书签".to_string()
        } else {
            label.chars().take(60).collect()
        };
        let bm = Bookmark {
            id: uuid::Uuid::new_v4().to_string(),
            position,
            label,
            created_at: now_ms(),
        };
        book.bookmarks.push(bm.clone());
        book.bookmarks.sort_by(|a, b| {
            (a.position.chapter, a.position.page)
                .cmp(&(b.position.chapter, b.position.page))
                .then(a.position.percent.total_cmp(&b.position.percent))
        });
        Ok(bm)
    }

    pub fn remove_bookmark(&mut self, id: &str, bookmark_id: &str) -> Result<(), String> {
        let book = self.book_mut(id)?;
        let before = book.bookmarks.len();
        book.bookmarks.retain(|b| b.id != bookmark_id);
        if book.bookmarks.len() == before {
            return Err("书签不存在".into());
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn book(id: &str) -> Book {
        Book {
            id: id.into(),
            title: "书".into(),
            author: String::new(),
            kind: BookKind::Pdf,
            path: "/a.pdf".into(),
            source: "/a.pdf".into(),
            shelf_id: "shelf-a".into(),
            fingerprint: String::new(),
            parts: vec![],
            owned: false,
            size: 1,
            pages: 10,
            cover: None,
            position: Position::default(),
            settings: None,
            bookmarks: vec![],
            added_at: 1,
            last_read_at: 0,
        }
    }

    #[test]
    fn save_and_load_roundtrip() {
        let tmp = tempfile::tempdir().expect("tmp");
        let mut lib = Library::default();
        lib.shelves.push(Shelf {
            id: "shelf-a".into(),
            name: "书架 A".into(),
            root: "/books".into(),
            root_name: "books".into(),
            added_at: 1,
        });
        lib.active_shelf_id = "shelf-a".into();
        lib.books.push(book("a"));
        lib.save(tmp.path()).expect("save");
        let (loaded, warn) = Library::load(tmp.path());
        assert!(warn.is_none());
        assert_eq!(loaded, lib);
    }

    #[test]
    fn corrupted_file_is_backed_up() {
        let tmp = tempfile::tempdir().expect("tmp");
        std::fs::write(tmp.path().join(LIBRARY_FILE), b"{broken").expect("w");
        let (lib, warn) = Library::load(tmp.path());
        assert!(lib.books.is_empty());
        assert!(warn.is_some());
        let backups = std::fs::read_dir(tmp.path())
            .expect("dir")
            .flatten()
            .filter(|e| e.file_name().to_string_lossy().starts_with("library.broken-"))
            .count();
        assert_eq!(backups, 1);
    }

    #[test]
    fn missing_fields_get_defaults() {
        let json = r#"{"books":[{"id":"x","title":"t","kind":"epub","path":"p","source":"s","addedAt":5}]}"#;
        let lib: Library = serde_json::from_str(json).expect("parse");
        assert_eq!(lib.books[0].pages, 0);
        assert_eq!(lib.settings.reading.display, "auto");
        assert!(lib.settings.reading.show_page_number);
    }

    #[test]
    fn settings_are_sanitized() {
        let mut s = ReadingSettings {
            display: "triple".into(),
            direction: "up".into(),
            flip: "zoom".into(),
            font_size: 99,
            line_height: 10,
            ..Default::default()
        };
        s.crop = Crop { top: 0.9, bottom: -1.0, left: f64::NAN, right: 0.1 };
        s.background = Background { kind: "image".into(), value: "../../etc/passwd".into() };
        let c = s.sanitized();
        assert_eq!(c.display, "auto");
        assert_eq!(c.direction, "ltr");
        assert_eq!(c.flip, "curl");
        assert_eq!(c.font_size, 40);
        assert_eq!(c.line_height, 120);
        assert!(c.show_page_number);
        assert_eq!(c.crop, Crop { top: 0.45, bottom: 0.0, left: 0.0, right: 0.1 });
        assert_eq!(c.background, Background::preset("paper"));
        assert!(is_hex_color("#a0B1c2"));
        assert!(!is_hex_color("red"));
    }

    #[test]
    fn bookmarks_add_sort_remove() {
        let mut lib = Library::default();
        lib.books.push(book("a"));
        let b2 = lib
            .add_bookmark("a", Position { page: 5, ..Default::default() }, "  ")
            .expect("add");
        lib.add_bookmark("a", Position { page: 2, ..Default::default() }, "开头")
            .expect("add");
        let marks = &lib.book("a").expect("book").bookmarks;
        assert_eq!(marks[0].position.page, 2);
        assert_eq!(marks[1].label, "书签");
        lib.remove_bookmark("a", &b2.id).expect("remove");
        assert_eq!(lib.book("a").expect("book").bookmarks.len(), 1);
        assert!(lib.remove_bookmark("a", "nope").is_err());
        assert!(lib.add_bookmark("zz", Position::default(), "x").is_err());
    }

    #[test]
    fn remove_and_sources() {
        let mut lib = Library::default();
        lib.books.push(book("a"));
        assert!(lib.has_source("/a.pdf"));
        assert!(lib.remove("a").is_some());
        assert!(lib.remove("a").is_none());
        assert!(!lib.has_source("/a.pdf"));
    }

    #[test]
    fn content_fingerprints_are_scoped_to_one_shelf() {
        let mut lib = Library::default();
        let mut first = book("a");
        first.shelf_id = "shelf-a".into();
        first.fingerprint = "same-content".into();
        lib.books.push(first);
        assert!(lib.has_fingerprint_in_shelf("shelf-a", "same-content"));
        assert!(!lib.has_fingerprint_in_shelf("shelf-b", "same-content"));
        assert!(!lib.has_fingerprint_in_shelf("shelf-a", ""));
    }
}
