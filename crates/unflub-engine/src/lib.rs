//! The contract between `unflub.exe` (tray app) and `unflub-engine.exe` (keyboard engine).
//!
//! The engine process sees every key, so it is built without any network code: this crate's
//! dependency tree has no HTTP, TLS, Sentry or Tauri crate and no `Win32_Networking` feature
//! (`tests/no_network.rs` fails otherwise). Everything it says goes to the app over one local
//! named pipe:
//!
//! - [`pipe`]: the app creates `\\.\pipe\unflub-engine-<pid>-<random>` with a DACL for the
//!   current user only and `PIPE_REJECT_REMOTE_CLIENTS`, spawns the engine with that name, and
//!   accepts exactly one client whose process id must be the one it spawned.
//! - [`frame`]: each message is a 4-byte little-endian length and a JSON body.
//! - [`protocol`]: the engine says [`Hello`](protocol::FromEngine::Hello) with its protocol
//!   version; the app answers [`Welcome`](protocol::ToEngine::Welcome) or ends the process.
//!
//! [`category`] turns the focused app's name into a coarse kind for the usage stats, here, so
//! the name never leaves this process. [`pill`] maps the pill settings and the current OS look ([`look`]) to the overlay's colours.
//! It lives here because the engine reads the OS look again before each pill.

pub mod category;
pub mod frame;
pub mod look;
pub mod pill;
pub mod protocol;

#[cfg(windows)]
pub mod clock;
#[cfg(windows)]
pub mod job;
#[cfg(windows)]
pub mod pipe;
#[cfg(windows)]
pub mod session;

/// File name of the engine executable, beside `unflub.exe` once installed.
pub const ENGINE_EXE: &str = if cfg!(windows) {
    "unflub-engine.exe"
} else {
    "unflub-engine"
};

/// Disable default Windows Error Reporting for this process, preserving other error-mode bits.
/// Call at startup, before creating worker threads. This changes no machine or user policy.
#[cfg(windows)]
pub fn disable_windows_crash_reporting() {
    use windows::Win32::System::Diagnostics::Debug::{
        GetErrorMode, SetErrorMode, SEM_NOGPFAULTERRORBOX, THREAD_ERROR_MODE,
    };

    // SAFETY: only reads and updates the calling process's error mode.
    unsafe {
        SetErrorMode(THREAD_ERROR_MODE(GetErrorMode()) | SEM_NOGPFAULTERRORBOX);
    }
}
