//! Poietica's own Rust exports to TSX: the system save dialog that the JS
//! standard modules do not reach (nsh-core exposes it to native code only).

use nsh_core::file_dialog::{FileFilter, SaveDialog};
use nsh_core::prelude::*;

/// The nshm exports to TSX, imported from `poietica-native`.
#[native_module("poietica-native")]
fn native(registry: &mut Registry) {
    registry.module::<NativeDialog>();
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
}
