//! ZIP / CBZ 漫画包：列出图片页、读取单页。

use crate::scan::{is_image_name, natural_cmp};
use std::fs::File;
use std::io::Read;
use std::path::Path;

/// 单个条目最大 256 MB，防止异常压缩包耗尽内存。
pub const MAX_ENTRY_BYTES: u64 = 256 * 1024 * 1024;

pub fn open(path: &Path) -> Result<zip::ZipArchive<File>, String> {
    let file = File::open(path).map_err(|e| format!("无法打开文件：{e}"))?;
    zip::ZipArchive::new(file).map_err(|e| format!("不是有效的压缩包：{e}"))
}

/// 列出压缩包中的图片（自然排序，跳过 __MACOSX 和隐藏文件）。
pub fn list_images(path: &Path) -> Result<Vec<String>, String> {
    let zip = open(path)?;
    let mut names: Vec<String> = zip
        .file_names()
        .filter(|n| !n.ends_with('/'))
        .filter(|n| {
            !n.split('/')
                .any(|seg| seg.starts_with('.') || seg == "__MACOSX")
        })
        .filter(|n| is_image_name(n))
        .map(|s| s.to_string())
        .collect();
    names.sort_by(|a, b| natural_cmp(a, b));
    Ok(names)
}

/// 读取压缩包中的一个条目。
pub fn read_entry<R: std::io::Read + std::io::Seek>(
    zip: &mut zip::ZipArchive<R>,
    name: &str,
) -> Result<Vec<u8>, String> {
    let mut f = zip
        .by_name(name)
        .map_err(|_| format!("压缩包中找不到：{name}"))?;
    if f.size() > MAX_ENTRY_BYTES {
        return Err("文件过大".into());
    }
    let mut buf = Vec::with_capacity(f.size() as usize);
    f.by_ref()
        .take(MAX_ENTRY_BYTES)
        .read_to_end(&mut buf)
        .map_err(|e| format!("读取失败：{e}"))?;
    Ok(buf)
}

#[cfg(test)]
pub mod tests {
    use super::*;
    use std::io::Write;

    pub fn make_zip(path: &Path, files: &[(&str, &[u8])]) {
        let file = File::create(path).expect("create");
        let mut w = zip::ZipWriter::new(file);
        let opts: zip::write::SimpleFileOptions = zip::write::SimpleFileOptions::default()
            .compression_method(zip::CompressionMethod::Deflated);
        for (name, data) in files {
            w.start_file(*name, opts).expect("start");
            w.write_all(data).expect("write");
        }
        w.finish().expect("finish");
    }

    #[test]
    fn lists_and_reads_images() {
        let tmp = tempfile::tempdir().expect("tmp");
        let p = tmp.path().join("c.cbz");
        make_zip(
            &p,
            &[
                ("vol/10.jpg", b"ten"),
                ("vol/2.jpg", b"two"),
                ("__MACOSX/vol/._2.jpg", b"junk"),
                ("info.txt", b"x"),
            ],
        );
        let imgs = list_images(&p).expect("list");
        assert_eq!(imgs, vec!["vol/2.jpg", "vol/10.jpg"]);
        let mut z = open(&p).expect("open");
        assert_eq!(read_entry(&mut z, "vol/10.jpg").expect("read"), b"ten");
        assert!(read_entry(&mut z, "missing.jpg").is_err());
    }

    #[test]
    fn rejects_non_zip() {
        let tmp = tempfile::tempdir().expect("tmp");
        let p = tmp.path().join("bad.cbz");
        std::fs::write(&p, b"not a zip").expect("w");
        assert!(list_images(&p).is_err());
    }
}
