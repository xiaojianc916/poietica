use nsh_core::prelude::*;

mod capture;
mod pty;
mod storage;
mod system;

#[native_module("poietica-native")]
fn native(registry: &mut Registry) {
    registry
        .module::<capture::NativeCapture>()
        .module::<pty::LocalPty>()
        .module::<storage::NativeStorage>()
        .module::<system::NativeCrypto>()
        .module::<system::NativeShell>();
}
