//! Window-region capture for the intelligent UI card's "copy as image": grabs
//! the pixels the app window shows at a rectangle (physical pixels relative to
//! the window client area) and returns a PNG data URL for the clipboard.

use nsh_core::prelude::*;

/// Screen-region capture that JS cannot reach (no canvas pixel readback of a
/// WebView, and no window capture API in nsh).
#[module]
pub struct NativeCapture;

#[module]
impl NativeCapture {
    /// Captures `width` × `height` physical pixels starting at (`x`, `y`) in
    /// the main window's client area and returns a PNG data URL.
    pub async fn capture_rect(x: i32, y: i32, width: u32, height: u32) -> Result<String, String> {
        blocking(move || inner::capture_rect(x, y, width, height))
            .await
            .map_err(|error| format!("capture task failed: {error}"))?
    }
}

#[cfg(windows)]
mod inner {
    use std::ffi::c_void;
    use std::mem::size_of;
    use std::ptr::null_mut;
    use std::slice;

    use windows_sys::Win32::Foundation::{HWND, LPARAM, POINT, RECT};
    use windows_sys::Win32::Graphics::Gdi::{
        BITMAPINFO, BITMAPINFOHEADER, BitBlt, CAPTUREBLT, ClientToScreen, CreateCompatibleDC,
        CreateDIBSection, DIB_RGB_COLORS, DeleteDC, DeleteObject, GetDC, HDC, ReleaseDC, SRCCOPY,
        SelectObject,
    };
    use windows_sys::Win32::Storage::Xps::{PW_CLIENTONLY, PrintWindow};
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        EnumWindows, GetClientRect, GetWindowThreadProcessId, IsWindowVisible, PW_RENDERFULLCONTENT,
    };
    use windows_sys::core::BOOL;

    struct WindowSearch {
        pid: u32,
        best: HWND,
        area: i64,
    }

    unsafe extern "system" fn visit_window(hwnd: HWND, lparam: LPARAM) -> BOOL {
        let search = unsafe { &mut *(lparam as *mut WindowSearch) };
        let mut pid = 0u32;
        unsafe { GetWindowThreadProcessId(hwnd, &mut pid) };
        if pid != search.pid || unsafe { IsWindowVisible(hwnd) } == 0 {
            return 1;
        }
        let mut rect = RECT::default();
        if unsafe { GetClientRect(hwnd, &mut rect) } == 0 {
            return 1;
        }
        let width = i64::from(rect.right - rect.left);
        let height = i64::from(rect.bottom - rect.top);
        let area = width * height;
        if area > search.area {
            search.best = hwnd;
            search.area = area;
        }
        1
    }

    fn main_window() -> Option<HWND> {
        let mut search = WindowSearch {
            pid: std::process::id(),
            best: null_mut(),
            area: 0,
        };
        let ok = unsafe {
            EnumWindows(
                Some(visit_window),
                (&mut search as *mut WindowSearch) as LPARAM,
            )
        };
        if ok == 0 || search.area == 0 {
            return None;
        }
        Some(search.best)
    }

    struct Bitmap {
        dc: HDC,
        bitmap: *mut c_void,
        bits: *mut c_void,
        width: i32,
        height: i32,
    }

    impl Bitmap {
        fn new(dc: HDC, width: i32, height: i32) -> Result<Self, String> {
            let mem = unsafe { CreateCompatibleDC(dc) };
            if mem.is_null() {
                return Err("could not create a capture device context".to_string());
            }
            let mut header = BITMAPINFO::default();
            header.bmiHeader = BITMAPINFOHEADER {
                biSize: size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: width,
                biHeight: -height,
                biPlanes: 1,
                biBitCount: 32,
                biCompression: 0,
                biSizeImage: 0,
                biXPelsPerMeter: 0,
                biYPelsPerMeter: 0,
                biClrUsed: 0,
                biClrImportant: 0,
            };
            let mut bits: *mut c_void = null_mut();
            let bitmap = unsafe {
                CreateDIBSection(mem, &header, DIB_RGB_COLORS, &mut bits, null_mut(), 0)
            };
            if bitmap.is_null() || bits.is_null() {
                unsafe {
                    DeleteDC(mem);
                }
                return Err("could not allocate the capture bitmap".to_string());
            }
            let previous = unsafe { SelectObject(mem, bitmap as _) };
            if previous.is_null() {
                unsafe {
                    DeleteObject(bitmap as _);
                    DeleteDC(mem);
                }
                return Err("could not select the capture bitmap".to_string());
            }
            Ok(Self {
                dc: mem,
                bitmap,
                bits,
                width,
                height,
            })
        }

        fn clear(&mut self) {
            let bytes = (self.width as usize) * (self.height as usize) * 4;
            unsafe { std::ptr::write_bytes(self.bits as *mut u8, 0, bytes) };
        }

        fn bytes(&self) -> &[u8] {
            let len = (self.width as usize) * (self.height as usize) * 4;
            unsafe { slice::from_raw_parts(self.bits as *const u8, len) }
        }
    }

    impl Drop for Bitmap {
        fn drop(&mut self) {
            unsafe {
                DeleteObject(self.bitmap as _);
                DeleteDC(self.dc);
            }
        }
    }

    fn crop_non_empty(bitmap: &Bitmap, x: usize, y: usize, width: usize, height: usize) -> Option<Vec<u8>> {
        let stride = bitmap.width as usize * 4;
        let bytes = bitmap.bytes();
        let mut rgb = Vec::with_capacity(width * height * 3);
        let mut non_empty = false;
        for row in 0..height {
            let start = (y + row) * stride + x * 4;
            for pixel in 0..width {
                let at = start + pixel * 4;
                let blue = *bytes.get(at).unwrap_or(&0);
                let green = *bytes.get(at + 1).unwrap_or(&0);
                let red = *bytes.get(at + 2).unwrap_or(&0);
                if red != 0 || green != 0 || blue != 0 {
                    non_empty = true;
                }
                rgb.push(red);
                rgb.push(green);
                rgb.push(blue);
            }
        }
        non_empty.then_some(rgb)
    }

    pub fn capture_rect(x: i32, y: i32, width: u32, height: u32) -> Result<String, String> {
        if x < 0 || y < 0 || width == 0 || height == 0 {
            return Err("capture rectangle is empty".to_string());
        }
        let hwnd = main_window().ok_or_else(|| "no visible app window".to_string())?;
        let mut rect = RECT::default();
        if unsafe { GetClientRect(hwnd, &mut rect) } == 0 {
            return Err("could not measure the app window".to_string());
        }
        let client_w = rect.right - rect.left;
        let client_h = rect.bottom - rect.top;
        if client_w <= 0 || client_h <= 0 {
            return Err("app window has no client area".to_string());
        }
        let width_i = i32::try_from(width).map_err(|_| "capture width is too large".to_string())?;
        let height_i = i32::try_from(height).map_err(|_| "capture height is too large".to_string())?;
        if x + width_i > client_w || y + height_i > client_h {
            return Err(format!(
                "capture rectangle {x},{y} {width}x{height} is outside the {client_w}x{client_h} window"
            ));
        }

        let screen_dc = unsafe { GetDC(null_mut()) };
        if screen_dc.is_null() {
            return Err("could not get the screen device context".to_string());
        }
        let mut bitmap = Bitmap::new(screen_dc, client_w, client_h)?;
        let flags = PW_CLIENTONLY | PW_RENDERFULLCONTENT;
        bitmap.clear();
        let mut painted = unsafe { PrintWindow(hwnd, bitmap.dc, flags) } != 0;
        if !painted {
            bitmap.clear();
            painted = unsafe { PrintWindow(hwnd, bitmap.dc, 0) } != 0;
        }
        let crop_x = x as usize;
        let crop_y = y as usize;
        let crop_w = width as usize;
        let crop_h = height as usize;
        let mut pixels = if painted {
            crop_non_empty(&bitmap, crop_x, crop_y, crop_w, crop_h)
        } else {
            None
        };
        if pixels.is_none() {
            bitmap.clear();
            let mut origin = POINT { x: 0, y: 0 };
            let ok = unsafe { ClientToScreen(hwnd, &mut origin) } != 0;
            if ok {
                unsafe {
                    BitBlt(
                        bitmap.dc,
                        0,
                        0,
                        client_w,
                        client_h,
                        screen_dc,
                        origin.x,
                        origin.y,
                        SRCCOPY | CAPTUREBLT,
                    );
                }
                pixels = crop_non_empty(&bitmap, crop_x, crop_y, crop_w, crop_h);
            }
        }
        drop(bitmap);
        unsafe {
            ReleaseDC(null_mut(), screen_dc);
        }
        let rgb = pixels.ok_or_else(|| "screen capture came back empty".to_string())?;
        let png = png_rgb(width, height, &rgb);
        Ok(format!(
            "data:image/png;base64,{}",
            crate::system::inner::base64_encode(&png)
        ))
    }

    fn crc32(bytes: &[u8]) -> u32 {
        let mut crc = 0xffff_ffffu32;
        for &byte in bytes {
            crc ^= u32::from(byte);
            for _ in 0..8 {
                crc = if crc & 1 != 0 {
                    (crc >> 1) ^ 0xedb8_8320
                } else {
                    crc >> 1
                };
            }
        }
        !crc
    }

    fn adler32(bytes: &[u8]) -> u32 {
        let mut a = 1u32;
        let mut b = 0u32;
        for &byte in bytes {
            a = (a + u32::from(byte)) % 65_521;
            b = (b + a) % 65_521;
        }
        (b << 16) | a
    }

    fn png_chunk(out: &mut Vec<u8>, kind: &[u8; 4], data: &[u8]) {
        out.extend_from_slice(&(data.len() as u32).to_be_bytes());
        let start = out.len();
        out.extend_from_slice(kind);
        out.extend_from_slice(data);
        let crc = crc32(&out[start..]);
        out.extend_from_slice(&crc.to_be_bytes());
    }

    fn zlib_stored(raw: &[u8]) -> Vec<u8> {
        let mut out = vec![0x78, 0x01];
        let mut offset = 0usize;
        while offset < raw.len() {
            let end = (offset + 65_535).min(raw.len());
            let last = end == raw.len();
            out.push(if last { 1 } else { 0 });
            let len = (end - offset) as u16;
            out.extend_from_slice(&len.to_le_bytes());
            out.extend_from_slice(&(!len).to_le_bytes());
            out.extend_from_slice(&raw[offset..end]);
            offset = end;
        }
        if raw.is_empty() {
            out.extend_from_slice(&[1, 0, 0, 0xff, 0xff]);
        }
        out.extend_from_slice(&adler32(raw).to_be_bytes());
        out
    }

    fn png_rgb(width: u32, height: u32, rgb: &[u8]) -> Vec<u8> {
        let stride = width as usize * 3;
        let mut raw = Vec::with_capacity((stride + 1) * height as usize);
        for row in 0..height as usize {
            raw.push(0);
            let start = row * stride;
            raw.extend_from_slice(&rgb[start..start + stride]);
        }
        let mut out = vec![137, 80, 78, 71, 13, 10, 26, 10];
        let mut ihdr = Vec::with_capacity(13);
        ihdr.extend_from_slice(&width.to_be_bytes());
        ihdr.extend_from_slice(&height.to_be_bytes());
        ihdr.extend_from_slice(&[8, 2, 0, 0, 0]);
        png_chunk(&mut out, b"IHDR", &ihdr);
        png_chunk(&mut out, b"IDAT", &zlib_stored(&raw));
        png_chunk(&mut out, b"IEND", &[]);
        out
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        #[test]
        fn png_has_signature_ihdr_and_iend() {
            let png = png_rgb(2, 1, &[255, 0, 0, 0, 255, 0]);
            assert_eq!(&png[..8], &[137, 80, 78, 71, 13, 10, 26, 10]);
            assert_eq!(&png[12..16], b"IHDR");
            assert_eq!(&png[16..20], &2u32.to_be_bytes());
            assert_eq!(&png[20..24], &1u32.to_be_bytes());
            assert_eq!(&png[png.len() - 8..png.len() - 4], b"IEND");
            assert_eq!(crc32(b"123456789"), 0xcbf4_3926);
            assert_eq!(adler32(b"Wikipedia"), 0x11e6_0398);
        }

        #[test]
        fn zlib_stored_equals_input_after_header() {
            let stream = zlib_stored(&[1, 2, 3]);
            assert_eq!(&stream[..2], &[0x78, 0x01]);
            assert_eq!(stream[2], 1);
            assert_eq!(stream[3..5], [3, 0]);
            assert_eq!(stream[5..7], [0xfc, 0xff]);
            assert_eq!(&stream[7..10], &[1, 2, 3]);
            assert_eq!(stream.len(), 2 + 1 + 2 + 2 + 3 + 4);
        }

    }
}

#[cfg(not(windows))]
mod inner {
    pub fn capture_rect(_x: i32, _y: i32, _width: u32, _height: u32) -> Result<String, String> {
        Err("screen capture is only available on Windows".to_string())
    }
}
