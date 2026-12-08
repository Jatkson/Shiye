# 开发指南

## 环境要求

| 工具 | 版本 |
|---|---|
| Node.js | 20 或更新（`pnpm test` 使用 Node 22.6+ 自带的 TypeScript 类型剥离；Node 20 可改用 `node --experimental-strip-types --test tests/*.test.ts`） |
| pnpm | 9 或更新 |
| Rust | stable（1.77+） |
| 安卓 | Android SDK（compileSdk 36）、NDK 27+、JDK 17；`rustup target add aarch64-linux-android armv7-linux-androideabi i686-linux-android x86_64-linux-android` |

环境变量：`ANDROID_HOME` 指向 SDK，`NDK_HOME` 指向 NDK 目录。

## 常用命令

```bash
pnpm install                 # 安装前端依赖（pnpm-workspace.yaml 已允许 esbuild 的安装脚本）
pnpm dev                     # 仅前端开发服务器（http://localhost:1420，需在 Tauri 中运行才能读书）
pnpm tauri dev               # 桌面端开发模式
pnpm build                   # 复制 pdf.js 资源 + TypeScript 检查 + 打包到 dist/
pnpm test                    # 前端纯逻辑测试

cd src-tauri
cargo build
cargo test                   # Rust 单元测试（扫描、EPUB、压缩包、书架数据、导入校验）
cargo clippy -- -D warnings

# 安卓
pnpm tauri android init      # 首次生成 src-tauri/gen/android
pnpm tauri android dev       # 连接手机或模拟器调试
pnpm tauri android build --apk --target aarch64
```

如果项目根目录有 `gradle-9.9.2-bin.zip`，`pnpm build` 会把 Gradle Wrapper 自动指向这个本地分发包。首次构建仍需补齐 Maven 依赖；全部缓存后才可给 Gradle 追加离线参数：

```powershell
pnpm tauri android build --apk --target aarch64 -- --offline
```

## 项目约定

- **新页面**：在 `src/views/` 加一个返回清理函数的视图函数，在 `src/main.ts` 的 `route()` 里加路由。
- **新命令**：在 `src-tauri/src/commands.rs` 写 `#[tauri::command]`，在 `lib.rs` 的 `generate_handler!` 注册，在 `src/api.ts` 加封装。命令只接受书籍 id，不接受任意路径。
- **新的书籍格式**：在 `scan.rs` 的 `kind_of_file` 识别，在 `commands.rs` 的 `inspect` 校验，在前端 `src/reader/` 实现一个 `PageSource`。
- **数据字段**：Rust 结构用 `#[serde(default)]`，旧数据才能继续读取；前端 `types.ts` 同步修改。
- **纯逻辑**放在 `src/reader/layout.ts` 并在 `tests/` 写测试。
- 安卓专用代码用 `#[cfg(target_os = "android")]`，桌面专用用 `#[cfg(not(target_os = "android"))]`。

## 修改图标、名称、版本

- 图标：替换根目录 `app-icon.png`（1024×1024），运行 `pnpm tauri icon app-icon.png`。
- `pnpm build` 会在 `src-tauri/gen/android` 存在时，把 `src-tauri/icons/android` 同步到生成的 Android 工程，避免安装包继续使用 Tauri 默认图标。
- 名称：`src-tauri/tauri.conf.json` 的 `productName` 和窗口标题，`app.json` 的 `name`。
- 版本：`src-tauri/tauri.conf.json`、`package.json`、`src-tauri/Cargo.toml`、`app.json` 中的 `version`。

## 常见问题

- **`ERR_PNPM_IGNORED_BUILDS`**：把提示里的包加到 `pnpm-workspace.yaml` 的 `onlyBuiltDependencies`。
- **中文 PDF 显示方块**：确认 `pnpm build` 已运行 `scripts/copy-pdfjs.mjs`，`dist/pdfjs/cmaps` 存在。
- **安卓构建找不到 NDK**：设置 `NDK_HOME`，并确认已 `rustup target add` 安卓目标。
- **安卓选择文件夹没反应**：需要 Android 5.0+ 的系统文件选择器；部分精简 ROM 去掉了“文件”应用，可改用“选择文件”导入。
