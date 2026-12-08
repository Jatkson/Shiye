//! EPUB 解析：读取书名、阅读顺序（spine）、目录和封面。

use crate::archive;
use serde::Serialize;
use std::collections::HashMap;
use std::io::{Read, Seek};
use std::path::Path;

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TocItem {
    pub label: String,
    /// 压缩包内路径（不含 #片段）
    pub path: String,
    pub level: u32,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct EpubInfo {
    pub title: String,
    pub author: String,
    /// 正文章节（压缩包内路径），按阅读顺序
    pub spine: Vec<String>,
    pub toc: Vec<TocItem>,
    /// 封面图片路径
    pub cover: Option<String>,
}

/// 解码 URL 百分号编码（%20 等）。
pub fn percent_decode(s: &str) -> String {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            let hex = |b: u8| (b as char).to_digit(16);
            if let (Some(h), Some(l)) = (hex(bytes[i + 1]), hex(bytes[i + 2])) {
                out.push((h * 16 + l) as u8);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).to_string()
}

/// 以 `base`（某文件所在目录）为基准解析相对路径，处理 `./` 与 `../`，去掉 `#片段`。
pub fn resolve(base_dir: &str, href: &str) -> String {
    let href = href.split('#').next().unwrap_or("");
    let href = percent_decode(href);
    let mut parts: Vec<&str> = if href.starts_with('/') {
        Vec::new()
    } else {
        base_dir.split('/').filter(|p| !p.is_empty()).collect()
    };
    for seg in href.split('/') {
        match seg {
            "" | "." => {}
            ".." => {
                parts.pop();
            }
            s => parts.push(s),
        }
    }
    parts.join("/")
}

pub fn dir_of(path: &str) -> &str {
    match path.rfind('/') {
        Some(i) => &path[..i],
        None => "",
    }
}

fn read_text<R: Read + Seek>(zip: &mut zip::ZipArchive<R>, name: &str) -> Result<String, String> {
    let bytes = archive::read_entry(zip, name)?;
    let s = String::from_utf8_lossy(&bytes).to_string();
    Ok(s.trim_start_matches('\u{feff}').to_string())
}

/// XHTML 中常见的 HTML 实体，XML 解析器不认识，先替换掉。
fn xmlish(s: &str) -> String {
    let mut out = s.to_string();
    for (ent, rep) in [
        ("&nbsp;", "&#160;"),
        ("&mdash;", "&#8212;"),
        ("&ndash;", "&#8211;"),
        ("&hellip;", "&#8230;"),
        ("&ldquo;", "&#8220;"),
        ("&rdquo;", "&#8221;"),
        ("&lsquo;", "&#8216;"),
        ("&rsquo;", "&#8217;"),
        ("&middot;", "&#183;"),
        ("&copy;", "&#169;"),
    ] {
        out = out.replace(ent, rep);
    }
    // 去掉 DOCTYPE（roxmltree 不接受带实体声明的 DTD）
    if let Some(start) = out.find("<!DOCTYPE") {
        if let Some(end) = out[start..].find('>') {
            out.replace_range(start..start + end + 1, "");
        }
    }
    out
}

fn text_of(node: roxmltree::Node) -> String {
    node.descendants()
        .filter(|n| n.is_text())
        .filter_map(|n| n.text())
        .collect::<String>()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

pub fn parse<R: Read + Seek>(zip: &mut zip::ZipArchive<R>) -> Result<EpubInfo, String> {
    let container = read_text(zip, "META-INF/container.xml")
        .map_err(|_| "不是有效的 EPUB（缺少 container.xml）".to_string())?;
    let cdoc = roxmltree::Document::parse(&container).map_err(|e| format!("EPUB 结构错误：{e}"))?;
    let opf_path = cdoc
        .descendants()
        .find(|n| n.has_tag_name("rootfile"))
        .and_then(|n| n.attribute("full-path"))
        .ok_or("EPUB 缺少内容描述文件")?
        .to_string();
    let opf_text = read_text(zip, &opf_path)?;
    let opf_xml = xmlish(&opf_text);
    let opf = roxmltree::Document::parse(&opf_xml).map_err(|e| format!("EPUB 内容描述错误：{e}"))?;
    let base = dir_of(&opf_path).to_string();

    let title = opf
        .descendants()
        .find(|n| n.tag_name().name() == "title")
        .map(text_of)
        .unwrap_or_default();
    let author = opf
        .descendants()
        .find(|n| n.tag_name().name() == "creator")
        .map(text_of)
        .unwrap_or_default();

    struct Item {
        href: String,
        media: String,
        props: String,
    }
    let mut manifest: HashMap<String, Item> = HashMap::new();
    for n in opf.descendants().filter(|n| n.tag_name().name() == "item") {
        if let (Some(id), Some(href)) = (n.attribute("id"), n.attribute("href")) {
            manifest.insert(
                id.to_string(),
                Item {
                    href: resolve(&base, href),
                    media: n.attribute("media-type").unwrap_or("").to_string(),
                    props: n.attribute("properties").unwrap_or("").to_string(),
                },
            );
        }
    }

    let spine_node = opf.descendants().find(|n| n.tag_name().name() == "spine");
    let spine: Vec<String> = spine_node
        .map(|s| {
            s.children()
                .filter(|n| n.tag_name().name() == "itemref")
                .filter_map(|n| n.attribute("idref"))
                .filter_map(|id| manifest.get(id))
                .filter(|it| it.media.contains("html") || it.media.is_empty())
                .map(|it| it.href.clone())
                .collect()
        })
        .unwrap_or_default();
    if spine.is_empty() {
        return Err("EPUB 中没有可阅读的章节".into());
    }

    // 封面：EPUB3 properties=cover-image，或 EPUB2 <meta name="cover" content="id">
    let mut cover = manifest
        .values()
        .find(|it| it.props.split_whitespace().any(|p| p == "cover-image"))
        .map(|it| it.href.clone());
    if cover.is_none() {
        cover = opf
            .descendants()
            .find(|n| n.tag_name().name() == "meta" && n.attribute("name") == Some("cover"))
            .and_then(|n| n.attribute("content"))
            .and_then(|id| manifest.get(id))
            .filter(|it| it.media.starts_with("image/"))
            .map(|it| it.href.clone());
    }
    if cover.is_none() {
        cover = manifest
            .iter()
            .filter(|(id, it)| it.media.starts_with("image/") && id.to_lowercase().contains("cover"))
            .map(|(_, it)| it.href.clone())
            .next();
    }

    // 目录：优先 EPUB3 nav，其次 NCX
    let mut toc = Vec::new();
    if let Some(nav) = manifest
        .values()
        .find(|it| it.props.split_whitespace().any(|p| p == "nav"))
    {
        if let Ok(text) = read_text(zip, &nav.href) {
            toc = parse_nav(&text, dir_of(&nav.href));
        }
    }
    if toc.is_empty() {
        let ncx_id = spine_node.and_then(|s| s.attribute("toc"));
        let ncx = ncx_id
            .and_then(|id| manifest.get(id))
            .or_else(|| manifest.values().find(|it| it.media == "application/x-dtbncx+xml"));
        if let Some(ncx) = ncx {
            if let Ok(text) = read_text(zip, &ncx.href) {
                toc = parse_ncx(&text, dir_of(&ncx.href));
            }
        }
    }
    toc.retain(|t| !t.label.is_empty());

    Ok(EpubInfo {
        title,
        author,
        spine,
        toc,
        cover,
    })
}

fn parse_nav(text: &str, base: &str) -> Vec<TocItem> {
    let xml = xmlish(text);
    let Ok(doc) = roxmltree::Document::parse(&xml) else {
        return Vec::new();
    };
    let nav = doc
        .descendants()
        .filter(|n| n.tag_name().name() == "nav")
        .find(|n| n.attributes().any(|a| a.name() == "type" && a.value() == "toc"))
        .or_else(|| doc.descendants().find(|n| n.tag_name().name() == "nav"));
    let Some(nav) = nav else { return Vec::new() };
    let mut out = Vec::new();
    for a in nav.descendants().filter(|n| n.tag_name().name() == "a") {
        let Some(href) = a.attribute("href") else { continue };
        let level = a
            .ancestors()
            .filter(|n| n.tag_name().name() == "ol")
            .count()
            .max(1) as u32;
        out.push(TocItem {
            label: text_of(a),
            path: resolve(base, href),
            level,
        });
    }
    out
}

fn parse_ncx(text: &str, base: &str) -> Vec<TocItem> {
    let xml = xmlish(text);
    let Ok(doc) = roxmltree::Document::parse(&xml) else {
        return Vec::new();
    };
    let mut out = Vec::new();
    for np in doc.descendants().filter(|n| n.tag_name().name() == "navPoint") {
        let label = np
            .children()
            .find(|n| n.tag_name().name() == "navLabel")
            .map(text_of)
            .unwrap_or_default();
        let src = np
            .children()
            .find(|n| n.tag_name().name() == "content")
            .and_then(|n| n.attribute("src"));
        let Some(src) = src else { continue };
        let level = np
            .ancestors()
            .filter(|n| n.tag_name().name() == "navPoint")
            .count() as u32;
        out.push(TocItem {
            label,
            path: resolve(base, src),
            level,
        });
    }
    out
}

pub fn parse_file(path: &Path) -> Result<EpubInfo, String> {
    let mut zip = archive::open(path)?;
    parse(&mut zip)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::archive::tests::make_zip;

    const CONTAINER: &[u8] = br#"<?xml version="1.0"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles>
</container>"#;

    #[test]
    fn resolves_paths() {
        assert_eq!(resolve("OEBPS/text", "../images/a%20b.jpg"), "OEBPS/images/a b.jpg");
        assert_eq!(resolve("OEBPS", "./ch1.xhtml#p3"), "OEBPS/ch1.xhtml");
        assert_eq!(resolve("", "ch1.xhtml"), "ch1.xhtml");
        assert_eq!(dir_of("a/b/c.xhtml"), "a/b");
        assert_eq!(percent_decode("%E4%B8%AD"), "中");
        assert_eq!(percent_decode("100%"), "100%");
        assert_eq!(percent_decode("%中文"), "%中文");
    }

    #[test]
    fn parses_epub3_with_nav() {
        let opf = r#"<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0">
 <metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>  长夜  </dc:title><dc:creator>某作者</dc:creator></metadata>
 <manifest>
  <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
  <item id="c1" href="text/ch1.xhtml" media-type="application/xhtml+xml"/>
  <item id="c2" href="text/ch2.xhtml" media-type="application/xhtml+xml"/>
  <item id="img" href="img/cover.jpg" media-type="image/jpeg" properties="cover-image"/>
 </manifest>
 <spine><itemref idref="c1"/><itemref idref="c2"/></spine>
</package>"#;
        let nav = r#"<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><body>
<nav epub:type="toc"><ol><li><a href="text/ch1.xhtml">第一章&nbsp;起</a>
<ol><li><a href="text/ch1.xhtml#s2">第一节</a></li></ol></li>
<li><a href="text/ch2.xhtml">第二章</a></li></ol></nav></body></html>"#;
        let tmp = tempfile::tempdir().expect("tmp");
        let p = tmp.path().join("b.epub");
        make_zip(
            &p,
            &[
                ("mimetype", b"application/epub+zip"),
                ("META-INF/container.xml", CONTAINER),
                ("OEBPS/content.opf", opf.as_bytes()),
                ("OEBPS/nav.xhtml", nav.as_bytes()),
                ("OEBPS/text/ch1.xhtml", b"<html/>"),
                ("OEBPS/text/ch2.xhtml", b"<html/>"),
                ("OEBPS/img/cover.jpg", b"jpg"),
            ],
        );
        let info = parse_file(&p).expect("parse");
        assert_eq!(info.title, "长夜");
        assert_eq!(info.author, "某作者");
        assert_eq!(info.spine, vec!["OEBPS/text/ch1.xhtml", "OEBPS/text/ch2.xhtml"]);
        assert_eq!(info.cover.as_deref(), Some("OEBPS/img/cover.jpg"));
        assert_eq!(info.toc.len(), 3);
        assert_eq!(info.toc[0].label, "第一章 起");
        assert_eq!(info.toc[1].level, 2);
        assert_eq!(info.toc[1].path, "OEBPS/text/ch1.xhtml");
    }

    #[test]
    fn parses_epub2_with_ncx() {
        let opf = r#"<?xml version="1.0"?>
<package xmlns="http://www.idpf.org/2007/opf" version="2.0">
 <metadata><dc:title xmlns:dc="http://purl.org/dc/elements/1.1/">旧书</dc:title><meta name="cover" content="cov"/></metadata>
 <manifest>
  <item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>
  <item id="c1" href="c1.html" media-type="application/xhtml+xml"/>
  <item id="cov" href="cover.png" media-type="image/png"/>
 </manifest>
 <spine toc="ncx"><itemref idref="c1"/></spine>
</package>"#;
        let ncx = r#"<?xml version="1.0"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/"><navMap>
<navPoint id="n1"><navLabel><text>序</text></navLabel><content src="c1.html"/></navPoint>
</navMap></ncx>"#;
        let tmp = tempfile::tempdir().expect("tmp");
        let p = tmp.path().join("b.epub");
        make_zip(
            &p,
            &[
                ("META-INF/container.xml", CONTAINER),
                ("OEBPS/content.opf", opf.as_bytes()),
                ("OEBPS/toc.ncx", ncx.as_bytes()),
                ("OEBPS/c1.html", b"<html/>"),
            ],
        );
        let info = parse_file(&p).expect("parse");
        assert_eq!(info.title, "旧书");
        assert_eq!(info.cover.as_deref(), Some("OEBPS/cover.png"));
        assert_eq!(info.toc, vec![TocItem { label: "序".into(), path: "OEBPS/c1.html".into(), level: 1 }]);
    }

    #[test]
    fn rejects_invalid_epub() {
        let tmp = tempfile::tempdir().expect("tmp");
        let p = tmp.path().join("b.epub");
        make_zip(&p, &[("a.txt", b"x")]);
        assert!(parse_file(&p).is_err());
    }
}
