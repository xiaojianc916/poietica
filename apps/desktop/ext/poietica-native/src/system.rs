//! Windows system services that JS cannot reach: DPAPI secret storage and
//! moving files to the Recycle Bin. These replace what Electron's
//! `safeStorage` and `shell.trashItem` did in the legacy Host.

use nsh_core::prelude::*;

/// OS-backed secret encryption (Windows DPAPI). Ciphertexts are base64 so
/// they can live in a JSON vault file.
#[module]
pub struct NativeCrypto;

#[module]
impl NativeCrypto {
    /// Whether the platform encryption is usable right now.
    pub fn available() -> bool {
        inner::available()
    }

    /// Encrypts UTF-8 text with the current Windows account's DPAPI key;
    /// returns base64 ciphertext.
    pub fn encrypt(plain: String) -> Result<String, String> {
        inner::encrypt(plain)
    }

    /// Decrypts base64 ciphertext produced by `encrypt`; fails when the file
    /// came from another machine or Windows account.
    pub fn decrypt(cipher: String) -> Result<String, String> {
        inner::decrypt(cipher)
    }
}

/// Filesystem operations that go through the Windows shell (Recycle Bin).
#[module]
pub struct NativeShell;

#[module]
impl NativeShell {
    /// Moves a file or folder to the Recycle Bin instead of deleting it
    /// permanently.
    pub fn trash(path: String) -> Result<(), String> {
        inner::trash(path)
    }

    /// Writes UTF-8 text to a file chosen by the user (e.g. an exported HTML
    /// view). Replaces an existing file.
    pub fn write_text(path: String, contents: String) -> Result<(), String> {
        inner::write_text(path, contents)
    }

    /// Opens Explorer with the file selected (platform equivalent of
    /// Electron's shell.showInFolder).
    pub fn show_in_folder(path: String) -> Result<(), String> {
        inner::show_in_folder(path)
    }

    /// Opens a folder in Explorer.
    pub fn open_folder(path: String) -> Result<(), String> {
        inner::open_folder(path)
    }

    /// The folder holding the running app executable: packaged builds keep
    /// the Core sidecars in its `core/` subdirectory.
    pub fn app_dir() -> Option<String> {
        std::env::current_exe()
            .ok()?
            .parent()
            .map(|dir| dir.to_string_lossy().into_owned())
    }
}

#[cfg(windows)]
pub(crate) mod inner {
    use std::ffi::c_void;
    use std::os::windows::ffi::OsStrExt;
    use std::path::Path;
    use std::ptr::{null, null_mut};
    use std::slice;

    use windows_sys::Win32::Foundation::{GetLastError, LocalFree};
    use windows_sys::Win32::Security::Cryptography::{
        CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB, CryptProtectData, CryptUnprotectData,
    };
    use windows_sys::Win32::UI::Shell::{
        FOF_ALLOWUNDO, FOF_NOCONFIRMATION, FOF_NOERRORUI, FOF_SILENT, FO_DELETE,
        SHFILEOPSTRUCTW, SHFileOperationW,
    };

    pub fn available() -> bool {
        true
    }

    fn blob(bytes: &[u8]) -> CRYPT_INTEGER_BLOB {
        CRYPT_INTEGER_BLOB {
            cbData: bytes.len() as u32,
            pbData: bytes.as_ptr() as *mut u8,
        }
    }

    fn take(out: CRYPT_INTEGER_BLOB) -> Vec<u8> {
        if out.cbData == 0 || out.pbData.is_null() {
            return Vec::new();
        }
        let bytes = unsafe { slice::from_raw_parts(out.pbData, out.cbData as usize) }.to_vec();
        unsafe {
            LocalFree(out.pbData as *mut c_void);
        }
        bytes
    }

    pub fn encrypt(plain: String) -> Result<String, String> {
        let input = plain.as_bytes();
        let mut out = CRYPT_INTEGER_BLOB::default();
        let ok = unsafe {
            CryptProtectData(
                &blob(input),
                null(),
                null(),
                null(),
                null(),
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut out,
            )
        };
        if ok == 0 {
            return Err(format!("DPAPI encrypt failed: Windows error {}", unsafe {
                GetLastError()
            }));
        }
        Ok(base64_encode(&take(out)))
    }

    pub fn decrypt(cipher: String) -> Result<String, String> {
        let bytes = base64_decode(&cipher).ok_or_else(|| "invalid base64 ciphertext".to_string())?;
        let mut out = CRYPT_INTEGER_BLOB::default();
        let ok = unsafe {
            CryptUnprotectData(
                &blob(&bytes),
                null_mut(),
                null(),
                null(),
                null(),
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut out,
            )
        };
        if ok == 0 {
            return Err(format!("DPAPI decrypt failed: Windows error {}", unsafe {
                GetLastError()
            }));
        }
        String::from_utf8(take(out)).map_err(|_| "decrypted secret is not UTF-8".to_string())
    }

    pub fn trash(path: String) -> Result<(), String> {
        if !Path::new(&path).exists() {
            return Err(format!("path does not exist: {path}"));
        }
        let mut wide: Vec<u16> = Path::new(&path).as_os_str().encode_wide().collect();
        wide.push(0);
        wide.push(0);
        let flags = u16::try_from(FOF_ALLOWUNDO | FOF_NOCONFIRMATION | FOF_SILENT | FOF_NOERRORUI)
            .map_err(|_| "invalid SHFILEOPSTRUCTW flags".to_string())?;
        let mut op = SHFILEOPSTRUCTW {
            hwnd: null_mut(),
            wFunc: FO_DELETE,
            pFrom: wide.as_ptr(),
            pTo: null(),
            fFlags: flags,
            ..Default::default()
        };
        let code = unsafe { SHFileOperationW(&mut op) };
        if code != 0 {
            return Err(format!("SHFileOperationW failed with code {code}"));
        }
        if op.fAnyOperationsAborted != 0 {
            return Err("trash operation was aborted".to_string());
        }
        Ok(())
    }

    pub fn write_text(path: String, contents: String) -> Result<(), String> {
        std::fs::write(&path, contents.as_bytes()).map_err(|error| format!("write {path} failed: {error}"))
    }

    pub fn show_in_folder(path: String) -> Result<(), String> {
        std::process::Command::new("explorer.exe")
            .arg(format!("/select,{path}"))
            .spawn()
            .map(|_| ())
            .map_err(|error| format!("could not open Explorer: {error}"))
    }

    pub fn open_folder(path: String) -> Result<(), String> {
        if !Path::new(&path).is_dir() {
            return Err(format!("not a directory: {path}"));
        }
        std::process::Command::new("explorer.exe")
            .arg(&path)
            .spawn()
            .map(|_| ())
            .map_err(|error| format!("could not open Explorer: {error}"))
    }

    const BASE64: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

    pub(crate) fn base64_encode(bytes: &[u8]) -> String {
        let mut out = String::with_capacity(bytes.len().div_ceil(3) * 4);
        for chunk in bytes.chunks(3) {
            let b0 = chunk[0] as u32;
            let b1 = chunk.get(1).copied().unwrap_or(0) as u32;
            let b2 = chunk.get(2).copied().unwrap_or(0) as u32;
            let n = (b0 << 16) | (b1 << 8) | b2;
            out.push(BASE64[((n >> 18) & 63) as usize] as char);
            out.push(BASE64[((n >> 12) & 63) as usize] as char);
            out.push(if chunk.len() > 1 {
                BASE64[((n >> 6) & 63) as usize] as char
            } else {
                '='
            });
            out.push(if chunk.len() > 2 {
                BASE64[(n & 63) as usize] as char
            } else {
                '='
            });
        }
        out
    }

    pub(crate) fn base64_decode(text: &str) -> Option<Vec<u8>> {
        let bytes = text.as_bytes();
        if bytes.is_empty() || bytes.len() % 4 != 0 {
            return None;
        }
        let value = |byte: u8| -> Option<u32> {
            Some(match byte {
                b'A'..=b'Z' => (byte - b'A') as u32,
                b'a'..=b'z' => (byte - b'a' + 26) as u32,
                b'0'..=b'9' => (byte - b'0' + 52) as u32,
                b'+' => 62,
                b'/' => 63,
                _ => return None,
            })
        };
        let mut out = Vec::with_capacity(bytes.len() / 4 * 3);
        for (index, chunk) in bytes.chunks(4).enumerate() {
            let last = index + 1 == bytes.len() / 4;
            let pad = chunk[2] == b'=' as u8 || chunk[3] == b'=' as u8;
            if pad && !last {
                return None;
            }
            let a = value(chunk[0])?;
            let b = value(chunk[1])?;
            let c = if chunk[2] == b'=' { 0 } else { value(chunk[2])? };
            let d = if chunk[3] == b'=' { 0 } else { value(chunk[3])? };
            let n = (a << 18) | (b << 12) | (c << 6) | d;
            out.push(((n >> 16) & 0xff) as u8);
            if chunk[2] != b'=' {
                out.push(((n >> 8) & 0xff) as u8);
            }
            if chunk[3] != b'=' {
                out.push((n & 0xff) as u8);
            }
        }
        Some(out)
    }
}

#[cfg(not(windows))]
mod inner {
    pub fn available() -> bool {
        false
    }

    pub fn encrypt(_plain: String) -> Result<String, String> {
        Err("system encryption is unavailable on this platform".to_string())
    }

    pub fn decrypt(_cipher: String) -> Result<String, String> {
        Err("system encryption is unavailable on this platform".to_string())
    }

    pub fn trash(_path: String) -> Result<(), String> {
        Err("moving to the recycle bin is unavailable on this platform".to_string())
    }

    pub fn write_text(_path: String, _contents: String) -> Result<(), String> {
        Err("writing files is unavailable on this platform".to_string())
    }

    pub fn show_in_folder(_path: String) -> Result<(), String> {
        Err("opening the file manager is unavailable on this platform".to_string())
    }

    pub fn open_folder(_path: String) -> Result<(), String> {
        Err("opening the file manager is unavailable on this platform".to_string())
    }
}
