//! Storage accounting and cleanup for the host side: directory scanning with
//! hard-link deduplication, best-effort recursive removal and the WebView2
//! profile paths the storage settings page reports.

use nsh_core::prelude::*;
use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};

/// Paths measured as one ledger entry. `skip` lists directories whose
/// subtrees belong to another entry.
#[derive(Debug, Clone, Default, PartialEq, JsObject)]
#[prop(exact)]
pub struct StorageScanRequest {
    /// Roots whose files are summed for this entry.
    pub paths: Vec<String>,
    /// Directories pruned from the walk (normalized by path key).
    pub skip: Vec<String>,
}

/// Host file measurement and cleanup the JS standard modules do not cover.
#[module]
pub struct NativeStorage;

#[module]
impl NativeStorage {
    /// Measures every request in order, sharing one file cap and hard-link
    /// table across the whole batch (the same accounting the Electron host
    /// did). Returns the byte total for each request.
    pub async fn measure(
        requests: Vec<StorageScanRequest>,
        max_files: u32,
    ) -> Result<Vec<u64>, String> {
        blocking(move || inner::measure(requests, u64::from(max_files)))
            .await
            .map_err(|error| format!("storage measure task failed: {error}"))?
    }

    /// Removes the given files or directories recursively. Missing entries and
    /// entries held open by another process are skipped so a partial cleanup
    /// does not fail the whole action.
    pub async fn remove_trees(paths: Vec<String>) -> Result<(), String> {
        blocking(move || inner::remove_trees(paths))
            .await
            .map_err(|error| format!("storage remove task failed: {error}"))?
    }

    /// The WebView2 user data folder of this app, or `null` when the host has
    /// no local app data directory.
    pub fn webview_profile_dir() -> Option<String> {
        nsh_core::cache_dir().map(|dir| dir.join("WebView2").to_string_lossy().into_owned())
    }
}

#[cfg(windows)]
mod inner {
    use super::*;
    use std::fs::File;
    use std::os::windows::io::AsRawHandle;
    use std::time::Duration;
    use windows_sys::Win32::Storage::FileSystem::{
        BY_HANDLE_FILE_INFORMATION, GetFileInformationByHandle,
    };

    struct Scan {
        files: u64,
        seen: HashSet<(u32, u64)>,
    }

    impl Scan {
        fn new() -> Self {
            Self {
                files: 0,
                seen: HashSet::new(),
            }
        }
    }

    fn path_key(path: &Path) -> String {
        let text = path.to_string_lossy();
        let text = text.strip_prefix(r"\\?\").unwrap_or(&text);
        text.trim_end_matches(['\\', '/']).to_lowercase()
    }

    fn skip_keys(paths: &[String]) -> HashSet<String> {
        paths.iter().map(|path| path_key(Path::new(path))).collect()
    }

    fn identity_of(file: &Path) -> Option<(u32, u64)> {
        let handle = File::open(file).ok()?;
        let mut info = unsafe { std::mem::zeroed::<BY_HANDLE_FILE_INFORMATION>() };
        let ok = unsafe { GetFileInformationByHandle(handle.as_raw_handle() as _, &mut info) };
        if ok == 0 || info.nNumberOfLinks <= 1 {
            return None;
        }
        let index = (u64::from(info.nFileIndexHigh) << 32) | u64::from(info.nFileIndexLow);
        Some((info.dwVolumeSerialNumber, index))
    }

    fn file_bytes(scan: &mut Scan, file: &Path) -> u64 {
        scan.files += 1;
        let Ok(info) = fs::metadata(file) else {
            return 0;
        };
        if let Some(identity) = identity_of(file) {
            if !scan.seen.insert(identity) {
                return 0;
            }
        }
        info.len()
    }

    fn size_of(scan: &mut Scan, dir: &Path, skip: &HashSet<String>, max_files: u64) -> u64 {
        if scan.files >= max_files || skip.contains(&path_key(dir)) {
            return 0;
        }
        let entries = match fs::read_dir(dir) {
            Ok(entries) => entries,
            Err(_) => return 0,
        };
        let mut total = 0_u64;
        for entry in entries.flatten() {
            if scan.files >= max_files {
                return total;
            }
            let path = entry.path();
            let is_dir = entry.file_type().is_ok_and(|kind| kind.is_dir());
            total += if is_dir {
                size_of(scan, &path, skip, max_files)
            } else {
                file_bytes(scan, &path)
            };
        }
        total
    }

    pub(super) fn measure(
        requests: Vec<StorageScanRequest>,
        max_files: u64,
    ) -> Result<Vec<u64>, String> {
        let mut scan = Scan::new();
        let mut out = Vec::with_capacity(requests.len());
        for request in requests {
            let skip = skip_keys(&request.skip);
            let mut total = 0_u64;
            for path in request.paths {
                total += size_of(&mut scan, Path::new(&path), &skip, max_files);
            }
            out.push(total);
        }
        Ok(out)
    }

    fn remove_file(path: &Path) {
        for attempt in 0..3 {
            match fs::remove_file(path) {
                Ok(()) => return,
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => return,
                Err(_) if attempt < 2 => std::thread::sleep(Duration::from_millis(30)),
                Err(_) => return,
            }
        }
    }

    fn remove_path(path: &Path) {
        let Ok(meta) = fs::symlink_metadata(path) else {
            return;
        };
        if meta.is_dir() && !meta.is_symlink() {
            if let Ok(entries) = fs::read_dir(path) {
                for entry in entries.flatten() {
                    remove_path(&entry.path());
                }
            }
            let _ = fs::remove_dir(path);
        } else {
            remove_file(path);
        }
    }

    pub(super) fn remove_trees(paths: Vec<String>) -> Result<(), String> {
        for path in paths {
            remove_path(PathBuf::from(path).as_path());
        }
        Ok(())
    }

    #[cfg(test)]
    mod tests {
        use super::*;
        use std::fs::File;
        use std::io::Write;

        fn temp_dir(name: &str) -> PathBuf {
            let dir = std::env::temp_dir().join(format!(
                "poietica-native-storage-{name}-{}",
                std::process::id()
            ));
            let _ = fs::remove_dir_all(&dir);
            fs::create_dir_all(&dir).expect("create temp dir");
            dir
        }

        fn write(path: &Path, bytes: usize) {
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            let mut file = File::create(path).unwrap();
            file.write_all(&vec![0_u8; bytes]).unwrap();
        }

        fn request(paths: &[&Path], skip: &[&Path]) -> StorageScanRequest {
            StorageScanRequest {
                paths: paths
                    .iter()
                    .map(|path| path.to_string_lossy().into_owned())
                    .collect(),
                skip: skip
                    .iter()
                    .map(|path| path.to_string_lossy().into_owned())
                    .collect(),
            }
        }

        #[test]
        fn measures_skips_and_dedupes_hard_links() {
            let root = temp_dir("measure");
            let sessions = root.join("omp").join("sessions");
            let blobs = root.join("omp").join("blobs");
            let other = root.join("omp").join("config.yml");
            write(&sessions.join("one.jsonl"), 3);
            write(&blobs.join("abc"), 4);
            fs::hard_link(blobs.join("abc"), blobs.join("abc.png")).unwrap();
            write(&other, 5);

            let requests = vec![
                request(&[&sessions, &blobs], &[]),
                request(&[root.join("omp").as_path()], &[sessions.as_path(), blobs.as_path()]),
            ];
            let bytes = measure(requests, 100).unwrap();
            assert_eq!(bytes, vec![7, 5]);
            let _ = fs::remove_dir_all(&root);
        }

        #[test]
        fn stops_at_max_files() {
            let root = temp_dir("cap");
            write(&root.join("a"), 1);
            write(&root.join("b"), 1);
            let bytes = measure(vec![request(&[root.as_path()], &[])], 1).unwrap();
            assert_eq!(bytes.len(), 1);
            assert!(bytes[0] <= 1);
            let _ = fs::remove_dir_all(&root);
        }

        #[test]
        fn removes_trees_best_effort() {
            let root = temp_dir("remove");
            write(&root.join("a").join("b").join("c.bin"), 4);
            remove_trees(vec![root.join("a").to_string_lossy().into_owned()]).unwrap();
            assert!(!root.join("a").exists());
            remove_trees(vec![root.join("missing").to_string_lossy().into_owned()]).unwrap();
            let _ = fs::remove_dir_all(&root);
        }
    }
}

#[cfg(not(windows))]
mod inner {
    use super::*;

    pub(super) fn measure(
        _requests: Vec<StorageScanRequest>,
        _max_files: u64,
    ) -> Result<Vec<u64>, String> {
        Err("storage measurement is implemented for Windows only".to_owned())
    }

    pub(super) fn remove_trees(_paths: Vec<String>) -> Result<(), String> {
        Err("storage cleanup is implemented for Windows only".to_owned())
    }
}
