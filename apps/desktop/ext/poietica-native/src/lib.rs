//! Poietica's own Rust exports to TSX: system file/folder dialogs that the JS
//! standard modules do not reach (nsh-core exposes them to native code only).

use nsh_core::element::pick_paths;
use nsh_core::file_dialog::{FileFilter, OpenDialog, SaveDialog};
use nsh_core::prelude::*;

mod capture;
mod pty;
mod storage;
mod system;

/// The nshm exports to TSX, imported from `poietica-native`.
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

/// Native dialogs and other system edges the JS side cannot open.
#[module]
pub struct NativeDialog;

#[module]
impl NativeDialog {
    /// Shows the system save dialog for a Markdown file; resolves with the
    /// chosen absolute path, or null when the user cancels. The file is not
    /// created here.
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

    /// Shows the system folder picker; resolves with the chosen folder's absolute
    /// path, or null when the user cancels. No files are read or created here.
    pub async fn pick_folder(title: String) -> Result<Option<String>, String> {
        let paths = pick_paths(OpenDialog::folders().title(title)).await?;
        Ok(first_path(paths))
    }

    /// Shows the system save dialog for an HTML file; resolves with the
    /// chosen absolute path, or null when the user cancels.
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

    /// Shows the system open dialog limited to zip archives; resolves with the
    /// chosen file's absolute path, or null when the user cancels.
    pub async fn pick_zip(title: String) -> Result<Option<String>, String> {
        let dialog = OpenDialog::files()
            .title(title)
            .filter(FileFilter::new("Zip archive", ["zip"]));
        let paths = pick_paths(dialog).await?;
        Ok(first_path(paths))
    }
}

/// Native dialogs may report an empty selection; only the first path is the
/// single-folder / single-archive answer these two commands promise.
fn first_path(paths: Option<Vec<std::path::PathBuf>>) -> Option<String> {
    paths
        .and_then(|mut paths| paths.drain(..).next())
        .map(|path| path.to_string_lossy().into_owned())
}
