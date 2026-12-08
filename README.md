# 拾页

<p align="center">
  <img src="./app-icon.png" width="128" alt="拾页图标" />
</p>

<p align="center">安静、离线、面向个人收藏的本地书籍阅读器</p>

拾页是一款使用 **Tauri 2 + TypeScript + Rust** 构建的本地阅读器。它直接读取用户选择的文件夹，支持 PDF、EPUB、CBZ/ZIP 漫画和图片书，重点优化扫描书的双页阅读、裁剪、书签和书架管理体验。

## 功能

### 多书架与文件夹直读

- 每个书架独立绑定一个源文件夹。
- 新建书架时先命名，再通过 Android 系统文件选择器授权文件夹。
- 书架之间互相独立：同名书籍或相同内容可以分别出现在不同书架中，各自保存进度、设置和书签。
- 导入后不会把整本书永久复制到应用数据目录。
- PDF、EPUB、CBZ 仅在实际打开时写入应用缓存；应用启动时会清空旧缓存。
- 图片书按页读取源文件，不复制整个图片目录。
- 源文件被移动、删除或授权失效时，书架记录和阅读进度仍会保留，并提示文件不可用。

### 内容去重

去重仅在当前书架内生效：

- PDF、EPUB、CBZ/ZIP：使用完整文件 SHA-256。
- 图片书：按自然排序后的各页名称和内容哈希生成组合指纹。
- 不同书架中的相同内容互不影响。

### 书架

- 封面网格、“上次读到”、搜索和多种排序方式。
- PDF 取第一页作为封面，EPUB 读取书内封面，漫画和图片书取第一张图。
- 没有可用封面图时生成稳定的文字封面，重新生成失败也不会覆盖真实封面。
- 支持重命名、重新生成封面和从书架删除；不会删除源文件。
- 当前书架按钮展示封面拼图和书架名称，可直接切换、新建或重命名书架。

### 阅读

- PDF 使用 PDF.js 按原始版面渲染，支持扫描版 PDF。
- EPUB 使用应用内排版，支持目录、章节进度、字号和行距。
- CBZ/ZIP 和图片文件夹按自然文件名顺序阅读。
- 自动、单页、双页三种显示方式。
- 双页模式支持封面单独显示，以及“左右页分别在各半屏居中”开关。
- 支持从右向左的日漫翻页方向。
- 仿真翻页、平移和无动画三种翻页效果。
- 两页跨页作为一个整体进行双指缩放，范围 100%–400%。
- 缩放后单指平移，双击或缩回 100% 恢复视图。
- 阅读页页码可按实际页面分别显示，不使用合并页码范围。
- 顶部栏隐藏后，右下角显示时间、电池图标与电量，左下角显示全书进度。
- 下滑为触点所在页面添加手势书签，上滑删除对应页面的手势书签。

### 裁剪与页面适应

- PDF、漫画和图片书支持按书上、下、左、右四边独立裁剪。
- 裁剪面板提供实时缩略图预览，可拖动滑块或直接输入百分比。
- “自动去白边”根据当前页内容估算四边留白。
- 只有页面比例与屏幕几乎完全一致时才自动铺满，轻微裁剪不会继续裁掉页面底部内容。
- 阅读区域和裁剪预览均移除了多余黑色边框。

### 数据与隐私

拾页当前不联网、不收集遥测数据。以下内容保存在应用私有数据目录：

- 书架与文件夹授权信息
- 书名、进度、书签和阅读设置
- 小尺寸封面
- 用户选择的背景图片

临时书籍缓存不属于永久数据，应用启动时会清理。

## 支持格式

| 格式 | 支持情况 | 说明 |
| --- | --- | --- |
| PDF | 支持 | 包括有文字层和扫描版 PDF |
| EPUB | 支持 | 应用内排版，不加载书内脚本 |
| CBZ / ZIP | 支持 | 读取压缩包中的图片 |
| 图片文件夹 | 支持 | JPG、JPEG、PNG、WebP、GIF、BMP、AVIF |
| CBR / RAR | 暂不支持 | 不会出现在导入结果中 |
| MOBI / AZW / AZW3 | 暂不支持 | 不会出现在导入结果中 |
| DjVu | 暂不支持 | 不会出现在导入结果中 |

加密或带密码的 PDF、DRM 电子书无法打开。

## 技术栈

| 层 | 技术 |
| --- | --- |
| 桌面与 Android 容器 | Tauri 2 |
| 前端 | TypeScript、Vite、原生 DOM |
| 后端 | Rust |
| PDF | PDF.js |
| EPUB / ZIP | Rust `zip` + `roxmltree`，前端分页 |
| Android 文件夹访问 | SAF + 自定义 Kotlin Tauri 插件 |
| 数据保存 | 原子写入的应用私有 `library.json` |

## 项目结构

```text
.
├─ src/                         # TypeScript 前端
│  ├─ reader/                   # PDF、EPUB、图片页、翻页和缩放
│  ├─ views/                    # 书架、导入、阅读和设置页面
│  ├─ store.ts                  # 前端状态
│  ├─ api.ts                    # Tauri 命令封装
│  └─ styles.css
├─ src-tauri/
│  ├─ src/                      # Rust 后端与数据模型
│  ├─ plugins/folder-access/    # Android SAF 原生插件
│  ├─ icons/                    # 桌面与 Android 图标
│  └─ gen/android/              # Android 工程
├─ tests/                       # 排版、缩放与界面复现测试
├─ scripts/                     # 图标同步与 PDF.js 资源脚本
├─ docs/                        # 架构、开发与部署文档
└─ package.json
```

## 本地开发

### 环境要求

- Node.js 20+
- pnpm 9+
- Rust stable
- Tauri 2 所需的平台依赖
- Android 开发：JDK 17+、Android SDK、NDK、Rust Android targets

### 安装依赖

```bash
pnpm install
```

### 运行桌面端

```bash
pnpm tauri dev
```

### 运行前端和测试

```bash
pnpm build
pnpm test
cargo test --manifest-path src-tauri/Cargo.toml --features custom-protocol
```

### 构建 Android APK

常规 Tauri CLI 流程：

```bash
pnpm tauri android build --apk
```

手工离线构建时需要确保启用 Tauri 的生产特性，否则 WebView 会尝试连接 `http://localhost:1420`：

```bash
cargo build \
  --manifest-path src-tauri/Cargo.toml \
  --target aarch64-linux-android \
  --release \
  --features custom-protocol
```

然后使用 `src-tauri/gen/android` 中的 Gradle 工程执行 `assembleArm64Release`。

## 开发说明

- 书籍内容读取必须通过书架中的书籍 ID 完成，后端不暴露任意路径读取命令。
- Android `content://` 文件由文件夹访问插件按需复制到本次运行的缓存目录。
- 新增阅读设置时，应同时更新 Rust 数据模型、TypeScript 类型和设置界面。
- 页面缩放和裁剪的计算逻辑集中在 `src/reader/`，并配有 Node 测试。

更多文档：

- [架构说明](docs/ARCHITECTURE.md)
- [开发指南](docs/DEVELOPMENT.md)
- [部署说明](docs/DEPLOYMENT.md)

## 已知限制

- EPUB 是流式排版，裁剪只适用于 PDF、漫画和图片书。
- EPUB 进度按章节加章节内比例估算。
- 扫描 PDF 和图片书目前不提供文字选择、OCR 或翻译。
- 双页模式遇到页码无法对齐的扫描书时，可以关闭“封面单独显示”。
- Android 构建目前以 ARM64 为主。

## 参与贡献

提交问题前请尽量说明：

- 书籍格式和阅读模式（单页/双页）
- 是否使用裁剪、缩放或自定义背景
- Android 系统版本和 WebView 版本
- 可复现的操作步骤与截图

## 许可证

[MIT](LICENSE)
