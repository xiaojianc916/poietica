use nsh_core::element::pick_paths;
use nsh_core::file_dialog::{FileFilter, OpenDialog, SaveDialog};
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

#[module]
pub struct NativeDialog;

#[module]
impl NativeDialog {
    pub async fn pick_markdown_path(
        title: String,
        default_name: String,
    ) -> Result<Option<String>, String> {
        let dialog = SaveDialog::new()
            .file_name(default_name)
            .filter(FileFilter::new("Markdown", ["md"]))
            .title(title);
        let path = pick_save_path(dialog).await?;
        Ok(path.map(|path| path.to_string_lossy().into_owned()))
    }

    pub async fn pick_folder(title: String) -> Result<Option<String>, String> {
        let paths = pick_paths(OpenDialog::folders().title(title)).await?;
        Ok(first_path(paths))
    }

    pub async fn pick_html_path(
        title: String,
        default_name: String,
    ) -> Result<Option<String>, String> {
        let dialog = SaveDialog::new()
            .file_name(default_name)
            .filter(FileFilter::new("HTML", ["html"]))
            .title(title);
        let path = pick_save_path(dialog).await?;
        Ok(path.map(|path| path.to_string_lossy().into_owned()))
    }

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
