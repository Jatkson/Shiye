//! 文件夹扫描与书籍识别：把一组文件整理成“可导入的书籍”列表。

use serde::{Deserialize, Serialize};
use std::cmp::Ordering;
use std::collections::BTreeMap;
use std::path::Path;

/// 书籍类型。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum BookKind {
    /// PDF（含扫描版 PDF），按原版面渲染
    Pdf,
    /// EPUB 电子书
    Epub,
    /// 漫画压缩包（CBZ / ZIP）
    Comic,
    /// 图片文件夹（扫描书、画册）
    Images,
}

/// 扫描到的一个文件。`uri` 在桌面端是绝对路径，在 Android 上是 content:// 地址。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SourceFile {
    pub uri: String,
    pub name: String,
    /// 相对所选文件夹的目录，`/` 分隔
    #[serde(default)]
    pub dir: String,
    #[serde(default)]
    pub size: u64,
}

/// 一本可导入的书。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Candidate {
    /// 唯一来源标识（文件地址；图片文件夹为“文件夹地址#目录”）
    pub key: String,
    pub title: String,
    pub kind: BookKind,
    /// 书籍文件；图片书为按页排序的全部图片
    pub files: Vec<SourceFile>,
    pub size: u64,
    /// 所在目录（显示用）
    pub dir: String,
    /// 书架里已经有这本书
    #[serde(default)]
    pub imported: bool,
    /// 图片书所在文件夹的真实路径（仅桌面端），分隔符统一为 `/`
    #[serde(default)]
    pub folder_path: Option<String>,
}

pub const IMAGE_EXTS: &[&str] = &["jpg", "jpeg", "png", "webp", "gif", "bmp", "avif"];

pub fn extension(name: &str) -> String {
    Path::new(name)
        .extension()
        .map(|e| e.to_string_lossy().to_ascii_lowercase())
        .unwrap_or_default()
}

pub fn is_image_name(name: &str) -> bool {
    IMAGE_EXTS.contains(&extension(name).as_str())
}

/// 根据文件名判断单文件书籍类型。
pub fn kind_of_file(name: &str) -> Option<BookKind> {
    match extension(name).as_str() {
        "pdf" => Some(BookKind::Pdf),
        "epub" => Some(BookKind::Epub),
        "cbz" | "zip" => Some(BookKind::Comic),
        _ => None,
    }
}

/// 去掉扩展名，整理成书名。
pub fn title_from_name(name: &str) -> String {
    let stem = Path::new(name)
        .file_stem()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_else(|| name.to_string());
    let cleaned = stem.replace('_', " ");
    let t = cleaned.trim();
    if t.is_empty() {
        name.to_string()
    } else {
        t.to_string()
    }
}

/// 自然排序：“第2页”排在“第10页”之前。
pub fn natural_cmp(a: &str, b: &str) -> Ordering {
    let (ac, bc): (Vec<char>, Vec<char>) = (
        a.to_lowercase().chars().collect(),
        b.to_lowercase().chars().collect(),
    );
    let (mut i, mut j) = (0, 0);
    while i < ac.len() && j < bc.len() {
        if ac[i].is_ascii_digit() && bc[j].is_ascii_digit() {
            let si = i;
            while i < ac.len() && ac[i].is_ascii_digit() {
                i += 1;
            }
            let sj = j;
            while j < bc.len() && bc[j].is_ascii_digit() {
                j += 1;
            }
            let na: String = ac[si..i].iter().collect();
            let nb: String = bc[sj..j].iter().collect();
            let ta = na.trim_start_matches('0');
            let tb = nb.trim_start_matches('0');
            let ord = ta.len().cmp(&tb.len()).then_with(|| ta.cmp(tb));
            if ord != Ordering::Equal {
                return ord;
            }
        } else {
            let ord = ac[i].cmp(&bc[j]);
            if ord != Ordering::Equal {
                return ord;
            }
            i += 1;
            j += 1;
        }
    }
    (ac.len() - i).cmp(&(bc.len() - j)).then_with(|| a.cmp(b))
}

/// 把扫描结果归类为候选书籍：PDF / EPUB / 漫画包各成一本，
/// 同一目录下的图片合成一本“图片书”（扫描书或画册），以目录名为书名。
pub fn classify(root_uri: &str, root_name: &str, entries: &[SourceFile]) -> Vec<Candidate> {
    let mut out = Vec::new();
    let mut image_groups: BTreeMap<String, Vec<SourceFile>> = BTreeMap::new();
    for e in entries {
        if e.name.starts_with('.') || e.dir.split('/').any(|p| p.starts_with('.') || p == "__MACOSX") {
            continue;
        }
        if let Some(kind) = kind_of_file(&e.name) {
            out.push(Candidate {
                key: e.uri.clone(),
                title: title_from_name(&e.name),
                kind,
                files: vec![e.clone()],
                size: e.size,
                dir: e.dir.clone(),
                imported: false,
                folder_path: None,
            });
        } else if is_image_name(&e.name) {
            image_groups.entry(e.dir.clone()).or_default().push(e.clone());
        }
    }
    for (dir, mut files) in image_groups {
        files.sort_by(|a, b| natural_cmp(&a.name, &b.name));
        let title = match dir.rsplit('/').next() {
            Some(last) if !last.is_empty() => last.to_string(),
            _ if !root_name.is_empty() => root_name.to_string(),
            _ => "图片书".to_string(),
        };
        let size = files.iter().map(|f| f.size).sum();
        let folder_path = if root_uri.contains("://") {
            None
        } else if dir.is_empty() {
            Some(root_uri.to_string())
        } else {
            Some(Path::new(root_uri).join(&dir).to_string_lossy().to_string())
        }
        .map(|path| path.replace('\\', "/"));
        out.push(Candidate {
            key: format!("{root_uri}#{dir}"),
            title,
            kind: BookKind::Images,
            files,
            size,
            dir,
            imported: false,
            folder_path,
        });
    }
    out.sort_by(|a, b| natural_cmp(&a.dir, &b.dir).then_with(|| natural_cmp(&a.title, &b.title)));
    out
}

/// 桌面端：递归列出文件夹中的文件（最多 6 层，跳过隐藏文件）。
pub fn walk_dir(root: &Path, max_depth: usize, limit: usize) -> std::io::Result<Vec<SourceFile>> {
    let mut out = Vec::new();
    walk_inner(root, "", 0, max_depth, limit, &mut out)?;
    Ok(out)
}

fn walk_inner(
    dir: &Path,
    rel: &str,
    depth: usize,
    max_depth: usize,
    limit: usize,
    out: &mut Vec<SourceFile>,
) -> std::io::Result<()> {
    let rd = std::fs::read_dir(dir)?;
    let mut subdirs = Vec::new();
    for entry in rd.flatten() {
        if out.len() >= limit {
            return Ok(());
        }
        let name = entry.file_name().to_string_lossy().to_string();
        if name.starts_with('.') {
            continue;
        }
        let Ok(ft) = entry.file_type() else { continue };
        if ft.is_dir() {
            let r = if rel.is_empty() {
                name.clone()
            } else {
                format!("{rel}/{name}")
            };
            subdirs.push((entry.path(), r));
        } else if ft.is_file() {
            let size = entry.metadata().map(|m| m.len()).unwrap_or(0);
            out.push(SourceFile {
                uri: entry.path().to_string_lossy().to_string(),
                name,
                dir: rel.to_string(),
                size,
            });
        }
    }
    if depth < max_depth {
        for (p, r) in subdirs {
            // 子文件夹无权限时跳过，不影响其它结果
            let _ = walk_inner(&p, &r, depth + 1, max_depth, limit, out);
        }
    }
    Ok(())
}

/// 列出文件夹（不递归）中的图片，按自然顺序排序。
pub fn list_images_in_dir(dir: &Path) -> std::io::Result<Vec<String>> {
    let mut names: Vec<String> = std::fs::read_dir(dir)?
        .flatten()
        .filter(|e| e.file_type().map(|t| t.is_file()).unwrap_or(false))
        .map(|e| e.file_name().to_string_lossy().to_string())
        .filter(|n| !n.starts_with('.') && is_image_name(n))
        .collect();
    names.sort_by(|a, b| natural_cmp(a, b));
    Ok(names)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn f(dir: &str, name: &str) -> SourceFile {
        SourceFile {
            uri: format!("/root/{dir}/{name}"),
            name: name.into(),
            dir: dir.into(),
            size: 10,
        }
    }

    #[test]
    fn natural_order() {
        let mut v = vec!["p10.jpg", "p2.jpg", "p1.jpg", "P03.jpg"];
        v.sort_by(|a, b| natural_cmp(a, b));
        assert_eq!(v, vec!["p1.jpg", "p2.jpg", "P03.jpg", "p10.jpg"]);
        assert_eq!(natural_cmp("a", "a"), Ordering::Equal);
        assert_eq!(natural_cmp("第9话", "第10话"), Ordering::Less);
    }

    #[test]
    fn kinds_and_titles() {
        assert_eq!(kind_of_file("A.PDF"), Some(BookKind::Pdf));
        assert_eq!(kind_of_file("b.epub"), Some(BookKind::Epub));
        assert_eq!(kind_of_file("c.cbz"), Some(BookKind::Comic));
        assert_eq!(kind_of_file("c.txt"), None);
        assert_eq!(title_from_name("三体_第一部.epub"), "三体 第一部");
        assert!(is_image_name("x.JPEG"));
    }

    #[test]
    fn classify_groups_images_by_folder() {
        let entries = vec![
            f("", "book.pdf"),
            f("漫画/卷一", "10.jpg"),
            f("漫画/卷一", "2.jpg"),
            f("漫画/卷一", "1.jpg"),
            f("", "note.txt"),
            f("扫描", "001.png"),
            f(".hidden", "x.pdf"),
            f("__MACOSX", "y.jpg"),
            f("", "comic.cbz"),
        ];
        let c = classify("/root", "根目录", &entries);
        assert_eq!(c.len(), 4);
        let album = c.iter().find(|c| c.title == "卷一").expect("album");
        assert_eq!(album.kind, BookKind::Images);
        let names: Vec<_> = album.files.iter().map(|f| f.name.as_str()).collect();
        assert_eq!(names, vec!["1.jpg", "2.jpg", "10.jpg"]);
        assert_eq!(album.size, 30);
        assert_eq!(album.folder_path.as_deref(), Some("/root/漫画/卷一"));
        assert!(c.iter().any(|c| c.kind == BookKind::Pdf && c.title == "book"));
        assert!(c.iter().any(|c| c.kind == BookKind::Comic));
    }

    #[test]
    fn root_images_use_root_name_and_content_uris_have_no_folder_path() {
        let entries = vec![SourceFile {
            uri: "content://x/1".into(),
            name: "a.jpg".into(),
            dir: "".into(),
            size: 1,
        }];
        let c = classify("content://tree/abc", "我的画册", &entries);
        assert_eq!(c[0].title, "我的画册");
        assert_eq!(c[0].folder_path, None);
    }

    #[test]
    fn walk_and_list_images() {
        let tmp = tempfile::tempdir().expect("tmp");
        let sub = tmp.path().join("相册");
        std::fs::create_dir_all(&sub).expect("mkdir");
        std::fs::write(sub.join("2.png"), b"x").expect("w");
        std::fs::write(sub.join("10.png"), b"x").expect("w");
        std::fs::write(sub.join("readme.txt"), b"x").expect("w");
        std::fs::write(tmp.path().join("a.pdf"), b"%PDF").expect("w");
        let entries = walk_dir(tmp.path(), 6, 1000).expect("walk");
        assert_eq!(entries.len(), 4);
        let imgs = list_images_in_dir(&sub).expect("list");
        assert_eq!(imgs, vec!["2.png", "10.png"]);
    }
}
