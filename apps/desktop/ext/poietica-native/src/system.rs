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

/// 外壳扩展：任意路径文本写入与应用安装目录查询。
#[module]
pub struct NativeShell;

#[module]
impl NativeShell {
    /// 写入 UTF-8 文本；不经过 8 MiB 限制，用于用户选择路径的界面导出。
    pub fn write_text(path: String, contents: String) -> Result<(), String> {
        inner::write_text(path, contents)
    }

    /// 当前可执行文件所在目录，用于定位随包 Core。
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
    use std::ptr::{null, null_mut};
    use std::slice;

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

    pub fn write_text(path: String, contents: String) -> Result<(), String> {
        std::fs::write(&path, contents.as_bytes()).map_err(|error| format!("write {path} failed: {error}"))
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

    pub fn write_text(_path: String, _contents: String) -> Result<(), String> {
        Err("writing files is unavailable on this platform".to_string())
    }
}
