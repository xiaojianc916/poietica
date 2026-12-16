//! Local pseudo-terminal sessions backed by Windows ConPTY.
//!
//! The TS terminal runtime polls `poll(id)` and writes bytes to a real
//! pseudoconsole handle, so interactive programs see a console (not a pipe).

use nsh_core::prelude::*;

/// One poll of a PTY: output accumulated since the last poll, whether the
/// session ended, and its exit code once known.
#[derive(Debug, Clone, Default, PartialEq, JsObject)]
pub struct PtyPoll {
    /// UTF-8 output newly drained from the pseudoconsole.
    pub output: String,
    /// The process exited and its output pipe reached EOF.
    pub exited: bool,
    /// Exit code when `exited`; `null` before.
    pub exit_code: Option<i32>,
}

/// Local pseudoterminal sessions (Windows ConPTY).
#[module]
pub struct LocalPty;

#[module]
impl LocalPty {
    /// Opens a local shell in a ConPTY session; returns the session id.
    pub fn open(cwd: Option<String>, cols: u32, rows: u32) -> Result<String, String> {
        inner::open(cwd, cols, rows)
    }

    /// Writes UTF-8 input bytes to the session's pseudoconsole input pipe.
    pub fn write(id: String, data: String) -> Result<(), String> {
        inner::write(id, data)
    }

    /// Resizes the pseudoconsole grid.
    pub fn resize(id: String, cols: u32, rows: u32) -> Result<(), String> {
        inner::resize(id, cols, rows)
    }

    /// Drains new output and reports whether the process and output pipe ended.
    pub fn poll(id: String) -> Result<PtyPoll, String> {
        inner::poll(id)
    }

    /// Terminates the session and releases its handles.
    pub fn close(id: String) -> Result<(), String> {
        inner::close(id)
    }
}

#[cfg(windows)]
mod inner {
    use super::PtyPoll;
    use std::collections::HashMap;
    use std::ffi::{c_void, OsString};
    use std::os::windows::ffi::OsStrExt;
    use std::path::{Path, PathBuf};
    use std::ptr::{null, null_mut};
    use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
    use std::sync::{Arc, Mutex, OnceLock};
    use std::thread::{self, JoinHandle};
    use windows_sys::Win32::Foundation::{
        CloseHandle, GetLastError, HANDLE, WAIT_OBJECT_0,
    };
    use windows_sys::Win32::Storage::FileSystem::{ReadFile, WriteFile};
    use windows_sys::Win32::System::Console::{
        ClosePseudoConsole, CreatePseudoConsole, ResizePseudoConsole, COORD, HPCON,
    };
    use windows_sys::Win32::System::Pipes::CreatePipe;
    use windows_sys::Win32::System::Threading::{
        CreateProcessW, DeleteProcThreadAttributeList, GetExitCodeProcess,
        InitializeProcThreadAttributeList, TerminateProcess, UpdateProcThreadAttribute,
        WaitForSingleObject, CREATE_UNICODE_ENVIRONMENT, EXTENDED_STARTUPINFO_PRESENT, LPPROC_THREAD_ATTRIBUTE_LIST,
        PROCESS_INFORMATION, PROC_THREAD_ATTRIBUTE_PSEUDOCONSOLE, STARTF_USESTDHANDLES, STARTUPINFOEXW,
    };

    struct SharedState {
        output: String,
        pending: Vec<u8>,
    }

    struct Shared {
        state: Mutex<SharedState>,
        done: AtomicBool,
    }

    impl Shared {
        fn new() -> Self {
            Self {
                state: Mutex::new(SharedState {
                    output: String::new(),
                    pending: Vec::new(),
                }),
                done: AtomicBool::new(false),
            }
        }

        fn push(&self, bytes: &[u8]) {
            let mut state = self
                .state
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner());
            state.pending.extend_from_slice(bytes);
            loop {
                if state.pending.is_empty() {
                    break;
                }
                enum Step {
                    Valid(usize, String),
                    Invalid(usize),
                    Incomplete,
                }
                let step = match std::str::from_utf8(&state.pending) {
                    Ok(text) => Step::Valid(state.pending.len(), text.to_string()),
                    Err(error) => {
                        let valid = error.valid_up_to();
                        if valid > 0 {
                            let text = std::str::from_utf8(&state.pending[..valid])
                                .unwrap_or("")
                                .to_string();
                            Step::Valid(valid, text)
                        } else if let Some(length) = error.error_len() {
                            Step::Invalid(length)
                        } else {
                            Step::Incomplete
                        }
                    }
                };
                match step {
                    Step::Valid(length, text) => {
                        state.pending.drain(..length);
                        state.output.push_str(&text);
                        break;
                    }
                    Step::Invalid(length) => {
                        state.pending.drain(..length);
                        state.output.push('\u{fffd}');
                    }
                    Step::Incomplete => break,
                }
            }
        }

        fn take_output(&self) -> String {
            let mut state = self
                .state
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner());
            std::mem::take(&mut state.output)
        }

        fn mark_closed(&self) {
            self.done.store(true, Ordering::SeqCst);
        }
    }

    struct Session {
        process: usize,
        pseudoconsole: isize,
        input_write: usize,
        shared: Arc<Shared>,
        reader: Option<JoinHandle<()>>,
        exited: bool,
        exit_code: Option<i32>,
        closed: bool,
    }

    impl Session {
        fn poll_status(&mut self) -> (bool, Option<i32>) {
            if !self.exited {
                let waited = unsafe { WaitForSingleObject(self.process as HANDLE, 0) };
                if waited == WAIT_OBJECT_0 {
                    let mut code: u32 = 0;
                    if unsafe { GetExitCodeProcess(self.process as HANDLE, &mut code) } != 0 {
                        self.exit_code = Some(code as i32);
                    } else {
                        self.exit_code = Some(-1);
                    }
                    self.exited = true;
                }
            }
            let output_closed = self.shared.done.load(Ordering::SeqCst);
            (self.exited && output_closed, self.exit_code)
        }

        fn shutdown(&mut self) {
            if self.closed {
                return;
            }
            self.closed = true;
            unsafe {
                let running = WaitForSingleObject(self.process as HANDLE, 0) != WAIT_OBJECT_0;
                if running {
                    TerminateProcess(self.process as HANDLE, 1);
                    WaitForSingleObject(self.process as HANDLE, 500);
                }
                ClosePseudoConsole(self.pseudoconsole as HPCON);
                CloseHandle(self.process as HANDLE);
                CloseHandle(self.input_write as HANDLE);
            }
            self.reader = None;
        }
    }

    impl Drop for Session {
        fn drop(&mut self) {
            self.shutdown();
        }
    }

    fn store() -> &'static Mutex<HashMap<String, Arc<Mutex<Session>>>> {
        static STORE: OnceLock<Mutex<HashMap<String, Arc<Mutex<Session>>>>> = OnceLock::new();
        STORE.get_or_init(|| Mutex::new(HashMap::new()))
    }

    fn next_id() -> String {
        static NEXT: AtomicU64 = AtomicU64::new(1);
        format!("pty-{}", NEXT.fetch_add(1, Ordering::SeqCst))
    }

    fn last_error(prefix: &str) -> String {
        format!("{prefix}: Windows error {}", unsafe { GetLastError() })
    }

    fn close_handle(raw: usize) {
        if raw != 0 {
            unsafe {
                CloseHandle(raw as HANDLE);
            }
        }
    }

    fn wide(text: &str) -> Vec<u16> {
        text.encode_utf16().chain(std::iter::once(0)).collect()
    }

    fn wide_os(text: &OsString) -> Vec<u16> {
        text.encode_wide().chain(std::iter::once(0)).collect()
    }

    fn find_on_path(name: &str) -> Option<PathBuf> {
        let path = std::env::var_os("PATH")?;
        for dir in std::env::split_paths(&path) {
            let candidate = dir.join(name);
            if candidate.is_file() {
                return Some(candidate);
            }
        }
        None
    }

    fn resolve_shell() -> (PathBuf, Vec<String>) {
        if let Some(path) = find_on_path("pwsh.exe") {
            return (path, vec!["-NoLogo".to_string()]);
        }
        if let Some(path) = find_on_path("powershell.exe") {
            return (path, vec!["-NoLogo".to_string()]);
        }
        if let Ok(comspec) = std::env::var("ComSpec") {
            if !comspec.is_empty() {
                return (PathBuf::from(comspec), Vec::new());
            }
        }
        let root = std::env::var("SystemRoot").unwrap_or_else(|_| "C:\\Windows".to_string());
        (Path::new(&root).join("System32").join("cmd.exe"), Vec::new())
    }

    fn quote_arg(arg: &str) -> String {
        if arg.is_empty() {
            return "\"\"".to_string();
        }
        if arg.contains([' ', '\t', '"']) {
            return format!("\"{}\"", arg.replace('"', "\\\""));
        }
        arg.to_string()
    }

    fn environment_block() -> Vec<u16> {
        let mut vars: Vec<(OsString, OsString)> = std::env::vars_os()
            .filter(|(key, _)| {
                let upper = key.to_string_lossy().to_ascii_uppercase();
                !upper.starts_with("ELECTRON_")
                    && !upper.starts_with("POIETICA_")
                    && upper != "NODE_OPTIONS"
                    && upper != "TERM"
                    && upper != "COLORTERM"
                    && upper != "TERM_PROGRAM"
            })
            .collect();
        vars.push(("TERM".into(), "xterm-256color".into()));
        vars.push(("COLORTERM".into(), "truecolor".into()));
        vars.push(("TERM_PROGRAM".into(), "Poietica".into()));
        vars.sort_by(|left, right| {
            left.0
                .to_string_lossy()
                .to_ascii_uppercase()
                .cmp(&right.0.to_string_lossy().to_ascii_uppercase())
        });
        let mut block = Vec::new();
        for (key, value) in vars {
            for unit in wide_os(&key) {
                if unit == 0 {
                    break;
                }
                block.push(unit);
            }
            block.push(b'=' as u16);
            for unit in wide_os(&value) {
                if unit == 0 {
                    break;
                }
                block.push(unit);
            }
            block.push(0);
        }
        block.push(0);
        block
    }

    fn create_pipe() -> Result<(usize, usize), String> {
        let mut read: HANDLE = null_mut();
        let mut write: HANDLE = null_mut();
        let ok = unsafe { CreatePipe(&mut read, &mut write, null(), 0) };
        if ok == 0 {
            return Err(last_error("CreatePipe failed"));
        }
        Ok((read as usize, write as usize))
    }

    fn reader_loop(handle: usize, shared: Arc<Shared>) {
        let mut buffer = [0u8; 8192];
        loop {
            let mut read: u32 = 0;
            let ok = unsafe {
                ReadFile(
                    handle as HANDLE,
                    buffer.as_mut_ptr(),
                    buffer.len() as u32,
                    &mut read,
                    null_mut(),
                )
            };
            if ok == 0 || read == 0 {
                break;
            }
            shared.push(&buffer[..read as usize]);
        }
        close_handle(handle);
        shared.mark_closed();
    }

    pub fn open(cwd: Option<String>, cols: u32, rows: u32) -> Result<String, String> {
        let cols = cols.clamp(2, 500) as i16;
        let rows = rows.clamp(2, 200) as i16;
        let (input_read, input_write) = create_pipe()?;
        let (output_read, output_write) = match create_pipe() {
            Ok(pair) => pair,
            Err(error) => {
                close_handle(input_read);
                close_handle(input_write);
                return Err(error);
            }
        };
        let mut pseudoconsole: HPCON = 0;
        let hr = unsafe {
            CreatePseudoConsole(
                COORD { X: cols, Y: rows },
                input_read as HANDLE,
                output_write as HANDLE,
                0,
                &mut pseudoconsole,
            )
        };
        if hr < 0 {
            close_handle(input_read);
            close_handle(input_write);
            close_handle(output_read);
            close_handle(output_write);
            return Err(format!("CreatePseudoConsole failed: 0x{:08X}", hr as u32));
        }
        let (shell, args) = resolve_shell();
        let shell_text = shell.to_string_lossy().into_owned();
        let mut command_line = quote_arg(&shell_text);
        for arg in &args {
            command_line.push(' ');
            command_line.push_str(&quote_arg(arg));
        }
        let mut shell_w = wide(&shell_text);
        let mut command_w = wide(&command_line);
        let cwd_text = cwd
            .filter(|value| !value.is_empty())
            .or_else(|| std::env::var("USERPROFILE").ok())
            .unwrap_or_else(|| ".".to_string());
        let cwd_w = wide(&cwd_text);
        let mut env_w = environment_block();

        let mut attr_size: usize = 0;
        unsafe {
            InitializeProcThreadAttributeList(null_mut(), 1, 0, &mut attr_size);
        }
        let mut attr_storage = vec![0usize; attr_size.div_ceil(std::mem::size_of::<usize>())];
        let attr_list = attr_storage.as_mut_ptr() as LPPROC_THREAD_ATTRIBUTE_LIST;
        let initialized =
            unsafe { InitializeProcThreadAttributeList(attr_list, 1, 0, &mut attr_size) };
        if initialized == 0 {
            close_handle(input_read);
            close_handle(input_write);
            close_handle(output_read);
            close_handle(output_write);
            close_handle(pseudoconsole as usize);
            return Err(last_error("InitializeProcThreadAttributeList failed"));
        }
        let updated = unsafe {
            UpdateProcThreadAttribute(
                attr_list,
                0,
                PROC_THREAD_ATTRIBUTE_PSEUDOCONSOLE as usize,
                pseudoconsole as *const c_void,
                std::mem::size_of::<HPCON>(),
                null_mut(),
                null(),
            )
        };
        if updated == 0 {
            let error = last_error("UpdateProcThreadAttribute failed");
            unsafe { DeleteProcThreadAttributeList(attr_list) };
            close_handle(input_read);
            close_handle(input_write);
            close_handle(output_read);
            close_handle(output_write);
            close_handle(pseudoconsole as usize);
            return Err(error);
        }

        let mut startup = STARTUPINFOEXW::default();
        startup.StartupInfo.cb = std::mem::size_of::<STARTUPINFOEXW>() as u32;
        startup.StartupInfo.dwFlags = STARTF_USESTDHANDLES;
        startup.StartupInfo.hStdInput = usize::MAX as HANDLE;
        startup.StartupInfo.hStdOutput = usize::MAX as HANDLE;
        startup.StartupInfo.hStdError = usize::MAX as HANDLE;
        startup.lpAttributeList = attr_list;
        let mut process_info = PROCESS_INFORMATION::default();
        let created = unsafe {
            CreateProcessW(
                shell_w.as_ptr(),
                command_w.as_mut_ptr(),
                null(),
                null(),
                0,
                EXTENDED_STARTUPINFO_PRESENT | CREATE_UNICODE_ENVIRONMENT,
                env_w.as_mut_ptr() as *const c_void,
                cwd_w.as_ptr(),
                &startup.StartupInfo,
                &mut process_info,
            )
        };
        unsafe { DeleteProcThreadAttributeList(attr_list) };
        shell_w.clear();
        command_w.clear();
        env_w.clear();
        // The handles handed to CreatePseudoConsole are closed after the child exists.
        close_handle(input_read);
        close_handle(output_write);
        if created == 0 {
            let error = last_error("CreateProcessW failed");
            close_handle(input_write);
            close_handle(output_read);
            close_handle(pseudoconsole as usize);
            return Err(error);
        }
        close_handle(process_info.hThread as usize);

        let shared = Arc::new(Shared::new());
        let reader_shared = Arc::clone(&shared);
        let reader = thread::Builder::new()
            .name("poietica-conpty-reader".to_string())
            .spawn(move || reader_loop(output_read, reader_shared))
            .map_err(|error| format!("ConPTY reader thread failed: {error}"))?;

        let session = Session {
            process: process_info.hProcess as usize,
            pseudoconsole,
            input_write,
            shared,
            reader: Some(reader),
            exited: false,
            exit_code: None,
            closed: false,
        };
        let id = next_id();
        store()
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .insert(id.clone(), Arc::new(Mutex::new(session)));
        Ok(id)
    }

    fn session_of(id: &str) -> Result<Arc<Mutex<Session>>, String> {
        store()
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .get(id)
            .cloned()
            .ok_or_else(|| "终端不存在或已关闭".to_string())
    }

    pub fn write(id: String, data: String) -> Result<(), String> {
        let session = session_of(&id)?;
        let locked = session
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        let bytes = data.as_bytes();
        let mut offset = 0usize;
        while offset < bytes.len() {
            let mut written: u32 = 0;
            let ok = unsafe {
                WriteFile(
                    locked.input_write as HANDLE,
                    bytes[offset..].as_ptr(),
                    (bytes.len() - offset) as u32,
                    &mut written,
                    null_mut(),
                )
            };
            if ok == 0 {
                return Err(last_error("WriteFile failed"));
            }
            if written == 0 {
                return Err("WriteFile wrote nothing".to_string());
            }
            offset += written as usize;
        }
        Ok(())
    }

    pub fn resize(id: String, cols: u32, rows: u32) -> Result<(), String> {
        let session = session_of(&id)?;
        let locked = session
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        let cols = cols.clamp(2, 500) as i16;
        let rows = rows.clamp(2, 200) as i16;
        let hr = unsafe {
            ResizePseudoConsole(locked.pseudoconsole as HPCON, COORD { X: cols, Y: rows })
        };
        if hr < 0 {
            return Err(format!("ResizePseudoConsole failed: 0x{:08X}", hr as u32));
        }
        Ok(())
    }

    pub fn poll(id: String) -> Result<PtyPoll, String> {
        let session = session_of(&id)?;
        let mut locked = session
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        let output = locked.shared.take_output();
        let (exited, exit_code) = locked.poll_status();
        Ok(PtyPoll {
            output,
            exited,
            exit_code,
        })
    }

    pub fn close(id: String) -> Result<(), String> {
        let removed = store()
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .remove(&id);
        if let Some(session) = removed {
            let mut locked = session
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner());
            locked.shutdown();
        }
        Ok(())
    }
}

#[cfg(not(windows))]
mod inner {
    use super::PtyPoll;

    pub fn open(_cwd: Option<String>, _cols: u32, _rows: u32) -> Result<String, String> {
        Err("ConPTY is only available on Windows".to_string())
    }
    pub fn write(_id: String, _data: String) -> Result<(), String> {
        Err("ConPTY is only available on Windows".to_string())
    }
    pub fn resize(_id: String, _cols: u32, _rows: u32) -> Result<(), String> {
        Err("ConPTY is only available on Windows".to_string())
    }
    pub fn poll(_id: String) -> Result<PtyPoll, String> {
        Err("ConPTY is only available on Windows".to_string())
    }
    pub fn close(_id: String) -> Result<(), String> {
        Err("ConPTY is only available on Windows".to_string())
    }
}
