# 架构说明

## 技术栈

| 层 | 选型 | 理由 |
|---|---|---|
| 应用外壳 | Tauri 2（Rust） | 一套代码同时出安卓和桌面安装包，体积小；文件读取、压缩包解析、数据保存放在 Rust 里，可靠且可测试 |
| 前端 | Vite + TypeScript（无框架） | 阅读器以画布和少量 DOM 为主，不需要框架；包体小、启动快 |
| PDF 渲染 | pdf.js（`pdfjs-dist` legacy 版本，随应用打包） | 按原版面完整渲染；CMap 和标准字体一起打包，中文 PDF 离线可用 |
| EPUB | Rust 解析结构（`zip` + `roxmltree`），前端用 CSS 多栏分页 | 不依赖第三方阅读引擎，可控、安全 |
| 安卓文件夹访问 | 自带的小插件 `tauri-plugin-folder-access`（Kotlin，存储访问框架 SAF） | 官方对话框插件在安卓上不支持选择文件夹 |

## 目录结构

```
├── index.html                  入口页面
├── src/
│   ├── main.ts                 启动、哈希路由（#/ 书架，#/import，#/settings，#/read/<id>）
│   ├── api.ts                  对 Rust 命令的类型化封装
│   ├── store.ts                内存中的书架和设置
│   ├── types.ts                数据类型（与 Rust 的 serde 结构对应）
│   ├── ui.ts                   元素构建、图标、提示、对话框、底部面板
│   ├── backgrounds.ts          背景预设、对比度、背景图片加载
│   ├── covers.ts               封面生成（PDF 首页 / EPUB 封面 / 第一张图 / 文字封面）
│   ├── styles.css              全部样式（浅色 / 深色）
│   ├── views/
│   │   ├── shelf.ts            书架页
│   │   ├── importer.ts         导入页
│   │   ├── reader.ts           阅读页（翻页、手势、面板、进度保存）
│   │   ├── settings.ts         设置页
│   │   └── bgpicker.ts         背景选择组件
│   └── reader/
│       ├── layout.ts           纯计算：裁剪、等比缩放、单双页拼版、前后翻页、进度、自动去白边
│       ├── source.ts           页面来源接口 + LRU 缓存
│       ├── fixed.ts            固定版式书公共部分（显示画布缓存、预取、裁剪）
│       ├── pdf.ts              PDF 来源（pdf.js）
│       ├── images.ts           漫画包 / 图片文件夹来源
│       ├── epub.ts             EPUB 来源（清理 XHTML、多栏分页）
│       └── flip.ts             仿真翻页动画（3D 翻转、阴影、拖动、快速结束）
├── tests/layout.test.ts        前端纯逻辑测试（node --test）
├── scripts/copy-pdfjs.mjs      构建前把 pdf.js 的 cmaps / standard_fonts 复制到 public/
└── src-tauri/
    ├── tauri.conf.json         应用名、标识、窗口、CSP
    ├── capabilities/default.json  权限（核心、事件、对话框）
    ├── src/
    │   ├── lib.rs              注册插件和命令
    │   ├── commands.rs         所有命令：书架、导入、封面、背景、读取书页
    │   ├── library.rs          数据模型、校验、JSON 读写（原子写、损坏备份）
    │   ├── scan.rs             文件夹扫描、书籍识别、自然排序
    │   ├── epub.rs             EPUB 结构解析（container / OPF / nav / NCX / 封面）
    │   └── archive.rs          ZIP/CBZ 图片列表与读取
    └── plugins/folder-access/  安卓 SAF 插件（Rust 封装 + Kotlin 实现）
```

## 数据流

```
 导入页 ──pick_folder / scan_folder / pick_files──▶ Rust: scan::classify ──▶ 候选列表
        ──import_books──▶ Rust: 复制（安卓）或引用（桌面）+ inspect 校验 ──▶ library.json
                                                  │
 书架页 ◀──get_library── library.json ◀───────────┘
   │  └─ covers.ts：无封面的书 → 生成缩略图 → save_cover → covers/<id>-<时间>.jpg
   ▼
 阅读页 ──read_book_file / epub_info / epub_resource / image_page──▶ Rust 读取书籍内容
   │      PageSource（pdf/images/epub）→ 显示画布缓存 → 书页元素 → flip.ts 翻页
   └──save_position / save_book_settings / add_bookmark──▶ library.json
```

前端从不直接读文件，所有读取都通过书籍 id 交给 Rust，Rust 只读书架里登记过的路径。

### 翻页与流畅度

- 每一屏（单页或左右两页）由 `layout.ts` 的 `spreadFor` 计算；翻页前把目标页渲染到离屏元素，再同步换上，因此不会闪白。
- 固定版式书的每页按“当前屏幕尺寸 × 设备像素比 × 裁剪”渲染一次后放入 LRU 缓存（8 页），并预取后两屏、前一屏。
- 快速连续翻页：新的翻页请求会让正在进行的动画立即结束（`Turn.finish`），然后以更短的时长翻下一页；最多排队 3 次。
- 3D 翻转用 `rotateY` + `backface-visibility`，阴影由角度计算；从右往左（日漫）模式把整本书镜像，再把页面内容镜像回来。

## 数据存储

应用数据目录（安卓：`/data/data/dev.prompt2app.shiye_reader/`；桌面：系统的 AppData 目录下 `dev.prompt2app.shiye-reader`）：

| 路径 | 内容 |
|---|---|
| `library.json` | 书架（书籍、全局设置），原子写入；损坏时改名为 `library.broken-<时间>.json` 备份 |
| `covers/` | 封面缩略图 JPEG（360px 宽） |
| `books/<id>/` | 安卓导入时复制进来的书（`book.pdf` 等），图片书为 `00001.jpg`… |
| `backgrounds/` | 自选的书架 / 阅读背景图片；没有被任何设置引用的会在启动时清理 |

`library.json` 结构（字段为 camelCase）：

- `version`：数据版本（1）
- `books[]`：`id`、`title`、`author`、`kind`（pdf / epub / comic / images）、`path`（书籍文件或图片文件夹）、`source`（导入来源，用于去重）、`owned`（是否为应用内副本）、`size`、`pages`（页数；EPUB 为章节数）、`cover`（封面文件名）、`position`（`page`、`chapter`、`fraction` 章内比例、`percent` 全书进度）、`settings`（本书阅读设置，空表示用默认）、`bookmarks[]`（`id`、`position`、`label`、`createdAt`）、`addedAt`、`lastReadAt`
- `settings`：`shelfBackground`、`reading`（默认阅读设置：`display`、`crop{top,bottom,left,right}`、`background{kind,value}`、`direction`、`coverAlone`、`flip`、`fontSize`、`lineHeight`）、`sort`

所有设置在 Rust 端做校验和范围限制（裁剪 0–0.45、字号 12–40、背景文件名只允许安全字符等）。
全局 `reading.crop` 仅保留用于兼容旧数据；没有单本书设置的书籍在实际阅读时使用四边 0% 裁切。

## Rust 命令

| 命令 | 说明 |
|---|---|
| `get_library` | 返回书架、设置和一次性警告 |
| `save_settings(settings)` | 保存全局设置 |
| `set_immersive(enabled)` / `battery_info()` | Android 阅读沉浸模式与电量 HUD |
| `pick_folder` | 选择文件夹（安卓用 SAF 插件，桌面用对话框） |
| `scan_folder(uri, name)` | 扫描并识别书籍 |
| `pick_files` | 选择文件并识别 |
| `import_books(candidates)` | 导入，过程中发送 `import-progress` 事件 |
| `delete_book(id)` / `rename_book(id, title)` | 删除（副本一起删）/ 重命名 |
| `save_position` / `save_book_settings` / `set_book_pages` | 进度、本书设置、页数 |
| `add_bookmark` / `remove_bookmark` | 书签 |
| `save_cover`（二进制请求体 + `x-book-id` 头） / `read_cover(name)` | 封面 |
| `choose_background(target)` / `read_background(name)` | 背景图片 |
| `read_book_file(id)` | 读取整本 PDF（二进制） |
| `epub_info(id)` / `epub_resource(id, path)` | EPUB 结构 / 章节与图片 |
| `image_page_count(id)` / `image_page(id, index)` | 图片书页数 / 单页 |
| `cover_source(id)` | 生成封面用的原图 |

二进制数据通过 `tauri::ipc::Response` 直接传输，不经过 JSON。

## 已知限制

- 不支持 CBR/RAR、DjVu、MOBI；加密 PDF 和 DRM 电子书无法打开。
- EPUB 不加载书内 CSS，复杂排版（竖排、固定版式 EPUB）按普通流式文本显示。
- EPUB 全书进度按章节估算。
- 超大页面会限制在约 1600 万像素以内渲染，以免移动设备显存不足。
