//! Android 存储访问框架（SAF）桥接：选择文件夹、列出文件夹内容、把 content:// 文件复制到应用目录。
//! 在桌面端这些能力由标准库和对话框插件直接提供，因此本插件只在 Android 上注册原生代码。

use serde::{Deserialize, Serialize};
use tauri::{
    plugin::{Builder, TauriPlugin},
    Runtime,
};

/// 文件夹中扫描到的一个文件。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DocEntry {
    /// content:// 地址
    pub uri: String,
    /// 文件名
    pub name: String,
    /// 相对于所选文件夹的上级目录（用 / 分隔，根目录为空字符串）
    pub dir: String,
    /// 字节数
    pub size: u64,
}

/// 选中的文件夹。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PickedFolder {
    pub uri: String,
    pub name: String,
}

#[cfg(target_os = "android")]
mod android {
    use super::*;
    use tauri::plugin::PluginHandle;

    #[derive(Debug, Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct PickResponse {
        uri: Option<String>,
        name: Option<String>,
    }

    #[derive(Debug, Deserialize)]
    struct ScanResponse {
        entries: Vec<DocEntry>,
    }

    #[derive(Debug, Deserialize)]
    struct CopyResponse {
        size: u64,
    }

    #[derive(Debug, Deserialize)]
    struct Empty {}

    #[derive(Serialize)]
    struct ImmersiveArgs {
        enabled: bool,
    }

    #[derive(Debug, Deserialize)]
    struct BatteryResponse {
        percent: i32,
        charging: bool,
    }

    #[derive(Debug, Deserialize)]
    struct HashResponse {
        hex: String,
    }

    #[derive(Serialize)]
    struct UriArgs<'a> {
        uri: &'a str,
    }

    #[derive(Serialize)]
    struct CopyArgs<'a> {
        uri: &'a str,
        dest: &'a str,
    }

    pub struct FolderAccess<R: Runtime>(pub PluginHandle<R>);

    impl<R: Runtime> FolderAccess<R> {
        pub fn pick_folder(&self) -> Result<Option<PickedFolder>, String> {
            let res: PickResponse = self
                .0
                .run_mobile_plugin("pickFolder", ())
                .map_err(|e| e.to_string())?;
            Ok(res.uri.map(|uri| PickedFolder {
                name: res.name.unwrap_or_default(),
                uri,
            }))
        }

        pub fn scan_folder(&self, uri: &str) -> Result<Vec<DocEntry>, String> {
            let res: ScanResponse = self
                .0
                .run_mobile_plugin("scanFolder", UriArgs { uri })
                .map_err(|e| e.to_string())?;
            Ok(res.entries)
        }

        pub fn copy_file(&self, uri: &str, dest: &str) -> Result<u64, String> {
            let res: CopyResponse = self
                .0
                .run_mobile_plugin("copyFile", CopyArgs { uri, dest })
                .map_err(|e| e.to_string())?;
            Ok(res.size)
        }

        pub fn sha256(&self, uri: &str) -> Result<String, String> {
            let res: HashResponse = self
                .0
                .run_mobile_plugin("sha256", UriArgs { uri })
                .map_err(|e| e.to_string())?;
            Ok(res.hex)
        }

        pub fn set_immersive(&self, enabled: bool) -> Result<(), String> {
            self.0
                .run_mobile_plugin::<Empty>("setImmersive", ImmersiveArgs { enabled })
                .map(|_| ())
                .map_err(|e| e.to_string())
        }

        /// (电量百分比，-1 表示未知；是否充电)
        pub fn battery(&self) -> Result<(i32, bool), String> {
            let res: BatteryResponse = self
                .0
                .run_mobile_plugin("battery", ())
                .map_err(|e| e.to_string())?;
            Ok((res.percent, res.charging))
        }

        pub fn display_name(&self, uri: &str) -> Result<String, String> {
            let res: PickResponse = self
                .0
                .run_mobile_plugin("displayName", UriArgs { uri })
                .map_err(|e| e.to_string())?;
            Ok(res.name.unwrap_or_default())
        }
    }
}

#[cfg(target_os = "android")]
pub use android::FolderAccess;

/// 初始化插件。Android 上注册 Kotlin 实现，并把句柄放入 app 状态。
pub fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("folder-access")
        .setup(|_app, _api| {
            #[cfg(target_os = "android")]
            {
                use tauri::Manager;
                let handle =
                    _api.register_android_plugin("dev.prompt2app.shiye.folder", "FolderAccessPlugin")?;
                _app.manage(android::FolderAccess(handle));
            }
            Ok(())
        })
        .build()
}
