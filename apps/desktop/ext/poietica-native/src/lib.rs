use nsh_core::element::pick_paths;
use nsh_core::file_dialog::{FileFilter, OpenDialog};
use nsh_core::prelude::*;

mod capture;
mod pty;
mod storage;
mod system;

#[native_module("poietica-native")]
fn native(registry: &mut Registry) {
    registry
        .module::<capture::NativeCapture>()
        .module::<NativeDialog>()
        .module::<pty::LocalPty>()
        .module::<storage::NativeStorage>()
        .module::<system::NativeCrypto>()
        .module::<system::NativeShell>();
}

/// 选择目录与 zip 路径的系统对话框；官方 Picker 只返回文件内容，不暴露路径。
#[module]
pub struct NativeDialog;

#[module]
impl NativeDialog {
    /// 选择单个目录，取消时返回空。
    pub async fn pick_folder(title: String) -> Result<Option<String>, String> {
        let paths = pick_paths(OpenDialog::folders().title(title)).await?;
        Ok(first_path(paths))
    }

    /// 选择单个 zip 文件，取消时返回空。
    pub async fn pick_zip(title: String) -> Result<Option<String>, String> {
        let dialog = OpenDialog::files()
            .title(title)
            .filter(FileFilter::new("Zip archive", ["zip"]));
        let paths = pick_paths(dialog).await?;
        Ok(first_path(paths))
    }
}

fn first_path(paths: Option<Vec<std::path::PathBuf>>) -> Option<String> {
    paths
        .and_then(|mut paths| paths.drain(..).next())
        .map(|path| path.to_string_lossy().into_owned())
}
