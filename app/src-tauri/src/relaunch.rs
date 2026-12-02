//! Start unflub again after it panics (#137).
//!
//! Release builds abort on panic and the engine dies with the app (its Job Object closes), so
//! one panic would end autocorrect until the next login. The panic hook (`crash.rs`) calls
//! [`Relaunch::after_panic`] after writing the crash report: it starts a fresh `unflub.exe
//! --background --after-crash <pid>`, detached and outside any Job Object the dying process is
//! in, then the hook ends the process as before. No process stays running to watch.
//!
//! At most [`LIMIT`] relaunches in [`WINDOW_SECS`], counted in `relaunches.json` (local app data,
//! replaced atomically). At the cap unflub stays down; the next login starts it again. A relaunch
//! that can't be recorded doesn't happen, so a broken file can't let it loop.
//!
//! Only installed release copies relaunch ([`allowed`]): never a dev build, a `--perf-idle` run,
//! or a copy outside an installed location (`install::login_allowed`; a `target\release` build
//! once registered itself at login, and a relaunched one must not linger either), and never once
//! unflub is quitting.
//!
//! The new process waits for the old one to exit before the single-instance check
//! ([`wait_for_exit`]), stays in the tray like a login start (no window, so no tour), and finds
//! the crash report waiting as after any crash.

use std::{
    ffi::OsString,
    path::{Path, PathBuf},
    sync::atomic::{AtomicBool, Ordering},
    time::{Duration, SystemTime, UNIX_EPOCH},
};

/// Marks a crash relaunch; followed by the crashed process's id.
pub const AFTER_CRASH_ARG: &str = "--after-crash";
/// Hidden: panic a few seconds after startup, to try the crash report and the relaunch on an
/// installed copy. Like the engine's `--test-panic`.
pub const TEST_PANIC_ARG: &str = "--test-panic";
/// How long a relaunched copy waits for the crashed one to exit.
pub const WAIT_FOR_EXIT: Duration = Duration::from_secs(5);

/// Relaunches allowed within [`WINDOW_SECS`].
pub const LIMIT: usize = 3;
pub const WINDOW_SECS: u64 = 60 * 60;
const RECORD: &str = "relaunches.json";

// Process creation flags (`windows::Win32::System::Threading`).
const DETACHED_PROCESS: u32 = 0x0000_0008;
const CREATE_NEW_PROCESS_GROUP: u32 = 0x0000_0200;
const CREATE_BREAKAWAY_FROM_JOB: u32 = 0x0100_0000;
/// Tried in order. Leaving the dying process's Job Object fails when that job forbids it; then
/// the new copy lives as long as that job does, which is still better than not at all.
pub const CREATION_FLAGS: [u32; 2] = [
    DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP | CREATE_BREAKAWAY_FROM_JOB,
    DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP,
];

/// Set when unflub starts quitting: a panic while closing must not bring it back.
static QUITTING: AtomicBool = AtomicBool::new(false);
/// One relaunch per process, even if several threads panic at once.
static STARTED: AtomicBool = AtomicBool::new(false);

/// May this run relaunch itself after a panic? Only where a panic always ends the process.
pub fn allowed(perf_idle: bool, debug_build: bool, login_allowed: bool) -> bool {
    cfg!(all(windows, panic = "abort")) && gate(perf_idle, debug_build, login_allowed)
}

fn gate(perf_idle: bool, debug_build: bool, login_allowed: bool) -> bool {
    !perf_idle && !debug_build && login_allowed
}

/// Call when unflub starts quitting.
pub fn stop() {
    QUITTING.store(true, Ordering::SeqCst);
}

/// The id of the crashed process, if this is a crash relaunch.
pub fn after_crash_pid(args: impl IntoIterator<Item = String>) -> Option<u32> {
    let mut args = args.into_iter();
    args.find(|a| a == AFTER_CRASH_ARG)?;
    args.next()?.parse().ok().filter(|&pid| pid != 0)
}

/// The earlier relaunch times still inside the window, plus `now`; `None` at the cap. Times
/// more than a window away in either direction (the clock moved) are dropped.
pub fn admit(now: u64, earlier: &[u64]) -> Option<Vec<u64>> {
    let mut recent: Vec<u64> = earlier
        .iter()
        .copied()
        .filter(|&t| t.abs_diff(now) < WINDOW_SECS)
        .collect();
    if recent.len() >= LIMIT {
        return None;
    }
    recent.push(now);
    Some(recent)
}

/// The command line of a crash relaunch, executable first and quoted.
pub fn command_line(exe: &Path, pid: u32) -> OsString {
    let mut line = OsString::from("\"");
    line.push(exe);
    line.push(format!(
        "\" {} {AFTER_CRASH_ARG} {pid}",
        crate::BACKGROUND_ARG
    ));
    line
}

/// Everything the panic hook needs, prepared at startup.
pub struct Relaunch {
    exe: PathBuf,
    command_line: OsString,
    record: PathBuf,
}

impl Relaunch {
    /// `None` if this run may not relaunch (see [`allowed`]) or the executable is unknown.
    pub fn new(allowed: bool, local_dir: &Path) -> Option<Self> {
        if !allowed {
            return None;
        }
        let exe = std::env::current_exe().ok()?;
        Some(Self {
            command_line: command_line(&exe, std::process::id()),
            exe,
            record: local_dir.join(RECORD),
        })
    }

    /// From the panic hook, after the crash report is written: start a new copy unless unflub
    /// is quitting or the cap is reached. Never prints anything.
    pub fn after_panic(&self) {
        if QUITTING.load(Ordering::SeqCst) || STARTED.swap(true, Ordering::SeqCst) {
            return;
        }
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_or(0, |d| d.as_secs());
        let earlier: Vec<u64> = std::fs::read(&self.record)
            .ok()
            .and_then(|bytes| serde_json::from_slice(&bytes).ok())
            .unwrap_or_default();
        let Some(times) = admit(now, &earlier) else {
            return;
        };
        let recorded = serde_json::to_vec(&times)
            .ok()
            .is_some_and(|bytes| crate::files::replace(&self.record, &bytes).is_ok());
        if recorded {
            spawn(&self.exe, &self.command_line);
        }
    }
}

/// Start `exe` detached, inheriting no handles from the dying process.
#[cfg(windows)]
fn spawn(exe: &Path, command_line: &OsString) {
    use std::os::windows::ffi::OsStrExt;
    use windows::core::{PCWSTR, PWSTR};
    use windows::Win32::Foundation::CloseHandle;
    use windows::Win32::System::Threading::{
        CreateProcessW, PROCESS_CREATION_FLAGS, PROCESS_INFORMATION, STARTUPINFOW,
    };

    let wide = |s: &std::ffi::OsStr| s.encode_wide().chain([0]).collect::<Vec<u16>>();
    let exe = wide(exe.as_os_str());
    for flags in CREATION_FLAGS {
        // CreateProcessW may write to the command line, so each attempt gets a fresh copy.
        let mut line = wide(command_line);
        let startup = STARTUPINFOW {
            cb: std::mem::size_of::<STARTUPINFOW>() as u32,
            ..Default::default()
        };
        let mut info = PROCESS_INFORMATION::default();
        // SAFETY: both strings are NUL-terminated and outlive the call; startup and info are
        // valid for it. The returned handles are closed here.
        let started = unsafe {
            CreateProcessW(
                PCWSTR(exe.as_ptr()),
                PWSTR(line.as_mut_ptr()),
                None,
                None,
                false,
                PROCESS_CREATION_FLAGS(flags),
                None,
                PCWSTR::null(),
                &startup,
                &mut info,
            )
        };
        if started.is_ok() {
            // SAFETY: handles from the successful CreateProcessW above, closed once.
            unsafe {
                let _ = CloseHandle(info.hThread);
                let _ = CloseHandle(info.hProcess);
            }
            return;
        }
    }
}

#[cfg(not(windows))]
fn spawn(_exe: &Path, _command_line: &OsString) {}

/// Wait up to `timeout` for the crashed process to exit, so the single-instance check doesn't
/// find it still holding the lock (it would hand over to a process about to end).
#[cfg(windows)]
pub fn wait_for_exit(pid: u32, timeout: Duration) {
    use windows::Win32::Foundation::CloseHandle;
    use windows::Win32::System::Threading::{
        OpenProcess, WaitForSingleObject, PROCESS_SYNCHRONIZE,
    };

    if pid == std::process::id() {
        return;
    }
    // SAFETY: a handle with only SYNCHRONIZE rights, waited on and closed once. A process that
    // already ended can't be opened, and there is nothing to wait for.
    unsafe {
        let Ok(process) = OpenProcess(PROCESS_SYNCHRONIZE, false, pid) else {
            return;
        };
        let millis = u32::try_from(timeout.as_millis()).unwrap_or(u32::MAX);
        let _ = WaitForSingleObject(process, millis);
        let _ = CloseHandle(process);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const HOUR: u64 = WINDOW_SECS;

    #[test]
    fn three_relaunches_an_hour_then_none() {
        let t0 = 1_800_000_000;
        let first = admit(t0, &[]).unwrap();
        assert_eq!(first, vec![t0]);
        let second = admit(t0 + 60, &first).unwrap();
        let third = admit(t0 + 120, &second).unwrap();
        assert_eq!(third, vec![t0, t0 + 60, t0 + 120]);
        assert_eq!(admit(t0 + 180, &third), None, "the fourth within the hour");
        assert_eq!(admit(t0 + HOUR - 1, &third), None);
        // An hour after the first, one slot is free again and the old time is dropped.
        assert_eq!(
            admit(t0 + HOUR, &third),
            Some(vec![t0 + 60, t0 + 120, t0 + HOUR])
        );
    }

    #[test]
    fn old_and_future_times_are_dropped() {
        let now = 1_800_000_000;
        let stale = [now - 3 * HOUR, now - 2 * HOUR, now - HOUR];
        assert_eq!(admit(now, &stale), Some(vec![now]));
        // The clock went back by a day: times from "tomorrow" don't block forever.
        let future = [now + 86_400, now + 86_401, now + 86_402];
        assert_eq!(admit(now, &future), Some(vec![now]));
        // Slightly ahead (clock nudged back a little) still counts.
        assert_eq!(admit(now, &[now + 10, now + 20, now + 30]), None);
    }

    #[test]
    fn only_installed_release_runs_relaunch() {
        assert!(gate(false, false, true));
        assert!(!gate(true, false, true), "--perf-idle");
        assert!(!gate(false, true, true), "dev build");
        assert!(!gate(false, false, false), "not an installed copy");
        // Tests unwind, so a caught panic can never start a second copy.
        assert!(!allowed(false, false, true));
    }

    fn args(list: &[&str]) -> Vec<String> {
        list.iter().map(|s| s.to_string()).collect()
    }

    #[test]
    fn after_crash_flag_carries_the_old_pid() {
        let parse = |list: &[&str]| after_crash_pid(args(list));
        assert_eq!(
            parse(&["unflub.exe", "--background", "--after-crash", "4242"]),
            Some(4242)
        );
        assert_eq!(parse(&["unflub.exe", "--background"]), None);
        assert_eq!(parse(&["unflub.exe", "--after-crash"]), None);
        assert_eq!(parse(&["unflub.exe", "--after-crash", "x"]), None);
        assert_eq!(parse(&["unflub.exe", "--after-crash", "0"]), None);
        assert_eq!(parse(&["unflub.exe", "--after-crash", "-1"]), None);
    }

    #[test]
    fn relaunch_command_is_a_quoted_background_start() {
        let exe = Path::new(r"C:\Users\a b\AppData\Local\unflub\unflub.exe");
        let line = command_line(exe, 4242);
        assert_eq!(
            line.to_str().unwrap(),
            r#""C:\Users\a b\AppData\Local\unflub\unflub.exe" --background --after-crash 4242"#
        );
        // What the new process sees is what startup and the CLI dispatcher accept.
        let seen = args(&["unflub.exe", "--background", "--after-crash", "4242"]);
        assert_eq!(after_crash_pid(seen), Some(4242));
    }

    #[test]
    fn spawn_is_detached_and_tries_to_leave_the_job_first() {
        let [first, fallback] = CREATION_FLAGS;
        for flags in CREATION_FLAGS {
            assert_ne!(flags & DETACHED_PROCESS, 0, "no console tie");
            assert_ne!(
                flags & CREATE_NEW_PROCESS_GROUP,
                0,
                "no Ctrl+C from a parent console"
            );
        }
        assert_ne!(first & CREATE_BREAKAWAY_FROM_JOB, 0);
        assert_eq!(fallback & CREATE_BREAKAWAY_FROM_JOB, 0);
        #[cfg(windows)]
        {
            use windows::Win32::System::Threading as t;
            assert_eq!(DETACHED_PROCESS, t::DETACHED_PROCESS.0);
            assert_eq!(CREATE_NEW_PROCESS_GROUP, t::CREATE_NEW_PROCESS_GROUP.0);
            assert_eq!(CREATE_BREAKAWAY_FROM_JOB, t::CREATE_BREAKAWAY_FROM_JOB.0);
        }
    }

    #[test]
    fn dev_runs_prepare_nothing() {
        assert!(Relaunch::new(false, Path::new("unused")).is_none());
    }
}
