# 部署说明

拾页是纯本地应用，没有服务器、数据库或网络服务，部署就是打包安装包。

## 安卓（主要目标）

1. 准备环境（见 [开发指南](DEVELOPMENT.md)），首次运行 `pnpm tauri android init`。
2. 打包：
   ```bash
   pnpm tauri android build --apk          # 所有架构
   pnpm tauri android build --apk --target aarch64   # 只要 64 位 ARM（绝大多数手机）
   pnpm tauri android build --aab          # 上架应用商店用 AAB
   ```
3. 输出位置：`src-tauri/gen/android/app/build/outputs/apk/universal/release/`（APK）和 `.../bundle/universalRelease/`（AAB）。
4. **签名**：发布版需要签名才能安装。
   - 生成密钥：`keytool -genkey -v -keystore shiye.jks -keyalg RSA -keysize 2048 -validity 10000 -alias shiye`
   - 在 `src-tauri/gen/android/keystore.properties` 写入 `storeFile`、`storePassword`、`keyAlias`、`keyPassword`，并按 Tauri 文档在 `app/build.gradle.kts` 的 `signingConfigs` 中引用；或用 `apksigner sign --ks shiye.jks app-universal-release-unsigned.apk` 手动签名。
   - 密钥文件不要提交到代码仓库。
5. 安装：`adb install app-universal-release.apk`，或把 APK 传到手机上打开安装。

应用不申请存储权限：读取书籍通过系统文件夹 / 文件选择器授权，导入的书复制到应用私有目录。

## 桌面端（可选）

同一份代码也能打包桌面版：

```bash
pnpm tauri build
```

- Windows：`src-tauri/target/release/bundle/msi/` 与 `nsis/`。正式发布建议用代码签名证书（`signtool`）签名，否则 SmartScreen 会提示。
- macOS：`src-tauri/target/release/bundle/dmg/` 与 `macos/`。分发需 Apple 开发者证书签名并公证（`tauri.conf.json` 的 `bundle.macOS.signingIdentity`，以及 `APPLE_ID` 等环境变量）。
- Linux：`bundle/deb/`、`bundle/appimage/`、`bundle/rpm/`。

## 数据与升级

- 数据保存在应用数据目录（见 [架构说明](ARCHITECTURE.md#数据存储)），升级安装包不会清除。
- `library.json` 带版本号，新增字段都有默认值，旧版本的数据可以直接读取。
- 卸载应用会删除全部数据（包括安卓上导入的书籍副本）。
