use nsh_core::prelude::*;

/// Windows DPAPI 凭据加解密。
#[module]
pub struct NativeCrypto;

#[module]
impl NativeCrypto {
    /// 当前平台是否支持系统凭据加密。
    pub fn available() -> bool {
        inner::available()
    }

    /// 用当前用户上下文加密明文，返回 base64 密文。
    pub fn encrypt(plain: String) -> Result<String, String> {
        inner::encrypt(plain)
    }

    /// 解密 base64 密文并还原 UTF-8 明文。
    pub fn decrypt(cipher: String) -> Result<String, String> {
        inner::decrypt(cipher)
    }
}

/// 外壳扩展：任意路径文本写入。
#[module]
pub struct NativeShell;

#[module]
impl NativeShell {
    /// 写入 UTF-8 文本；不经过 8 MiB 限制，用于用户选择路径的界面导出。
    pub fn write_text(path: String, contents: String) -> Result<(), String> {
        inner::write_text(path, contents)
    }
}

#[cfg(windows)]
pub(crate) mod inner {
    use std::ffi::c_void;
    use std::ptr::{null, null_mut};
    use std::slice;

    use base64::prelude::*;
    use windows_sys::Win32::Foundation::{GetLastError, LocalFree};
    use windows_sys::Win32::Security::Cryptography::{
        CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB, CryptProtectData, CryptUnprotectData,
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
        Ok(BASE64_STANDARD.encode(take(out)))
    }

    pub fn decrypt(cipher: String) -> Result<String, String> {
        let bytes = BASE64_STANDARD
            .decode(&cipher)
            .map_err(|_| "invalid base64 ciphertext".to_string())?;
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

    pub fn write_text(path: String, contents: String) -> Result<(), String> {
        std::fs::write(&path, contents.as_bytes()).map_err(|error| format!("write {path} failed: {error}"))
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

    pub fn write_text(_path: String, _contents: String) -> Result<(), String> {
        Err("writing files is unavailable on this platform".to_string())
    }
}
