//! Where this copy of unflub came from, which decides who updates it.
//!
//! The setup and the package managers leave a one-line `install-source` file beside
//! `unflub.exe`: the NSIS setup writes `installer`, or what `/SOURCE=` says (the winget
//! manifest passes `/SOURCE=winget`, the Chocolatey package `/SOURCE=chocolatey`); the MSI
//! writes `msi` (`windows/install-source.wxs`); the Scoop manifest writes `scoop`. Without the
//! file: an MSIX package is `store`, an NSIS install is `installer` (its uninstaller is beside
//! it), a copy under Program Files without one is `msi` (the setup installs per user, so only the
//! MSI puts unflub there), and anything else is `portable`.
//!
//! Only `installer` copies update themselves. The others show "Update with …" and leave it to
//! their tool: winget, Chocolatey, Scoop and the Store track the version they installed and
//! would be confused by a copy that changed under them, a per-user setup can't update a
//! per-machine MSI install (it would install a second copy, #46), and a portable copy has no
//! installer to run.

use crate::settings::Channel;
use serde::Serialize;
use std::path::{Path, PathBuf};

pub const MARKER: &str = "install-source";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum InstallSource {
    Installer,
    /// The per-machine MSI. Updated with the next `.msi`, by whoever installed it.
    Msi,
    Winget,
    Chocolatey,
    Scoop,
    Store,
    Portable,
}

impl InstallSource {
    fn parse(s: &str) -> Option<Self> {
        match s.trim().to_ascii_lowercase().as_str() {
            "installer" | "setup" => Some(Self::Installer),
            "msi" => Some(Self::Msi),
            "winget" => Some(Self::Winget),
            "chocolatey" | "choco" => Some(Self::Chocolatey),
            "scoop" => Some(Self::Scoop),
            "store" => Some(Self::Store),
            "portable" => Some(Self::Portable),
            _ => None,
        }
    }

    /// unflub may download and run its own installer.
    pub fn self_updates(self) -> bool {
        matches!(self, Self::Installer)
    }

    /// The release channel this copy follows. Betas ship only as the setup.exe (WiX can't put a
    /// pre-release version in an MSI), and package managers offer what they packaged, so those
    /// copies stay on stable whatever the setting says.
    pub fn channel(self, chosen: Channel) -> Channel {
        match self {
            Self::Installer | Self::Portable => chosen,
            Self::Msi | Self::Winget | Self::Chocolatey | Self::Scoop | Self::Store => {
                Channel::Stable
            }
        }
    }

    /// Where this copy of unflub came from.
    pub fn detect() -> Self {
        let Some(dir) = std::env::current_exe()
            .ok()
            .and_then(|exe| exe.parent().map(Path::to_path_buf))
        else {
            return Self::Portable;
        };
        detect_in(&dir, packaged(), &program_files())
    }
}

/// May this copy register itself to start at login? Only an installed copy, from where it was
/// installed: the setup's per-user folder (`%LOCALAPPDATA%\unflub`), the MSI's folder under
/// Program Files, or Scoop's stable `apps\unflub\current` path. Never a portable copy, a dev or
/// `target\release` build, or the Store (which has its own startup task).
pub fn login_allowed(source: InstallSource) -> bool {
    let Some(dir) = std::env::current_exe()
        .ok()
        .and_then(|exe| exe.parent().map(Path::to_path_buf))
    else {
        return false;
    };
    let local = std::env::var_os("LOCALAPPDATA").map(PathBuf::from);
    login_allowed_in(&dir, source, local.as_deref(), &program_files())
}

fn program_files() -> Vec<PathBuf> {
    ["ProgramFiles", "ProgramFiles(x86)", "ProgramW6432"]
        .iter()
        .filter_map(std::env::var_os)
        .map(PathBuf::from)
        .collect()
}

/// A path as Windows compares it: backslashes, no trailing one, any case.
fn norm(p: &Path) -> String {
    p.to_string_lossy()
        .replace('/', "\\")
        .trim_end_matches('\\')
        .to_lowercase()
}

/// Windows paths compare without regard to case.
fn same_path(a: &Path, b: &Path) -> bool {
    norm(a) == norm(b)
}

/// `dir` is `root` or inside it, in any case.
fn is_under(dir: &Path, root: &Path) -> bool {
    let (dir, root) = (norm(dir), norm(root));
    !root.is_empty()
        && dir
            .strip_prefix(&root)
            .is_some_and(|rest| rest.is_empty() || rest.starts_with('\\'))
}

fn login_allowed_in(
    dir: &Path,
    source: InstallSource,
    local_appdata: Option<&Path>,
    program_files: &[PathBuf],
) -> bool {
    match source {
        InstallSource::Installer
        | InstallSource::Msi
        | InstallSource::Winget
        | InstallSource::Chocolatey => {
            local_appdata.is_some_and(|l| same_path(dir, &l.join("unflub")))
                || program_files
                    .iter()
                    .any(|pf| same_path(dir, &pf.join("unflub")))
        }
        InstallSource::Scoop => {
            // Compared as text so the Windows separators hold on every host the tests run on.
            let dir = dir.to_string_lossy().replace('/', "\\").to_lowercase();
            dir.trim_end_matches('\\')
                .ends_with(r"\apps\unflub\current")
        }
        InstallSource::Store | InstallSource::Portable => false,
    }
}

fn detect_in(dir: &Path, packaged: bool, program_files: &[PathBuf]) -> InstallSource {
    if let Some(source) = std::fs::read_to_string(dir.join(MARKER))
        .ok()
        .and_then(|s| InstallSource::parse(&s))
    {
        return source;
    }
    if packaged {
        return InstallSource::Store;
    }
    if dir.join("uninstall.exe").exists() {
        InstallSource::Installer
    } else if program_files.iter().any(|pf| is_under(dir, pf)) {
        InstallSource::Msi
    } else {
        InstallSource::Portable
    }
}

/// Running from an MSIX package (the Microsoft Store).
fn packaged() -> bool {
    #[cfg(windows)]
    {
        use windows::Win32::Storage::Packaging::Appx::GetCurrentPackageFullName;
        let mut len = 0u32;
        // SAFETY: a size query with no buffer. APPMODEL_ERROR_NO_PACKAGE (15700) means unpackaged;
        // ERROR_INSUFFICIENT_BUFFER (122) means there is a package name to read.
        let status = unsafe { GetCurrentPackageFullName(&mut len, windows::core::PWSTR::null()) };
        status.0 == 122
    }
    #[cfg(not(windows))]
    {
        false
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp(name: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!("unflub-src-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn the_marker_wins() {
        for (text, want) in [
            ("scoop\n", InstallSource::Scoop),
            ("winget", InstallSource::Winget),
            (" Installer ", InstallSource::Installer),
            ("chocolatey", InstallSource::Chocolatey),
            ("portable", InstallSource::Portable),
            ("msi", InstallSource::Msi),
            ("MSI\r\n", InstallSource::Msi),
        ] {
            let dir = temp("marker");
            std::fs::write(dir.join(MARKER), text).unwrap();
            std::fs::write(dir.join("uninstall.exe"), "").unwrap();
            assert_eq!(detect_in(&dir, true, &[]), want, "{text:?}");
            let _ = std::fs::remove_dir_all(dir);
        }
    }

    #[test]
    fn without_a_marker() {
        let dir = temp("plain");
        assert_eq!(detect_in(&dir, false, &[]), InstallSource::Portable);
        assert_eq!(detect_in(&dir, true, &[]), InstallSource::Store);
        std::fs::write(dir.join("uninstall.exe"), "").unwrap();
        assert_eq!(detect_in(&dir, false, &[]), InstallSource::Installer);
        std::fs::write(dir.join(MARKER), "something new").unwrap();
        assert_eq!(
            detect_in(&dir, false, &[]),
            InstallSource::Installer,
            "unknown text is ignored"
        );
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn under_program_files_without_a_marker_is_the_msi() {
        // The setup installs per user, so only the MSI puts unflub under Program Files (#46).
        let root = temp("pf");
        let dir = root.join("unflub");
        std::fs::create_dir_all(&dir).unwrap();
        let pf = [root.clone()];
        assert_eq!(detect_in(&dir, false, &pf), InstallSource::Msi);
        assert_eq!(
            detect_in(&dir, false, &[]),
            InstallSource::Portable,
            "the same folder outside Program Files"
        );
        // The setup's uninstaller beside it still means the setup.
        std::fs::write(dir.join("uninstall.exe"), "").unwrap();
        assert_eq!(detect_in(&dir, false, &pf), InstallSource::Installer);
        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn program_files_is_matched_in_any_case() {
        let pf = Path::new(r"C:\Program Files");
        assert!(is_under(Path::new(r"c:\program files\UNFLUB"), pf));
        assert!(is_under(Path::new(r"C:/Program Files/unflub/"), pf));
        assert!(!is_under(Path::new(r"C:\Program Files (x86)\unflub"), pf));
        assert!(!is_under(Path::new(r"C:\Program Filesx\unflub"), pf));
        assert!(!is_under(Path::new(r"D:\unflub"), Path::new("")));

        let root = temp("pf-case");
        let dir = root.join("unflub");
        std::fs::create_dir_all(&dir).unwrap();
        let upper = [PathBuf::from(root.to_string_lossy().to_uppercase())];
        assert_eq!(detect_in(&dir, false, &upper), InstallSource::Msi);
        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn only_setup_and_portable_copies_follow_beta() {
        use InstallSource::*;
        for s in [Installer, Portable] {
            assert_eq!(s.channel(Channel::Beta), Channel::Beta, "{s:?}");
        }
        for s in [Msi, Winget, Chocolatey, Scoop, Store] {
            assert_eq!(s.channel(Channel::Beta), Channel::Stable, "{s:?}");
            assert_eq!(s.channel(Channel::Stable), Channel::Stable, "{s:?}");
        }
    }

    #[test]
    fn who_updates() {
        assert!(InstallSource::Installer.self_updates());
        // Package managers own their copies (review: packaging), and a per-user setup can't
        // update a per-machine MSI install: it adds a second copy (#46).
        for s in [
            InstallSource::Msi,
            InstallSource::Winget,
            InstallSource::Chocolatey,
            InstallSource::Scoop,
            InstallSource::Store,
            InstallSource::Portable,
        ] {
            assert!(!s.self_updates(), "{s:?}");
        }
    }

    #[test]
    fn login_only_from_an_installed_location() {
        let local = Path::new(r"C:\Users\a\AppData\Local");
        let pf = vec![PathBuf::from(r"C:\Program Files")];
        let ok = |dir: &str, source| login_allowed_in(Path::new(dir), source, Some(local), &pf);
        use InstallSource::*;
        // The setup's per-user folder and the MSI's folder, any case or trailing slash.
        assert!(ok(r"C:\Users\a\AppData\Local\unflub", Installer));
        assert!(ok(r"c:\users\A\appdata\local\UNFLUB\", Winget));
        assert!(ok(r"C:\Program Files\unflub", Installer));
        assert!(ok(r"C:\Program Files\unflub", Msi));
        assert!(ok(r"C:\Users\a\AppData\Local\unflub", Chocolatey));
        // Dev and release builds in a checkout, even if something calls them "installer".
        assert!(!ok(
            r"D:\Code\unflub-wt\api-updates\target\release",
            Installer
        ));
        assert!(!ok(r"D:\Code\unflub\target\debug", Installer));
        assert!(!ok(r"C:\Users\a\AppData\Local\unflub\sub", Installer));
        assert!(!ok(r"C:\Users\a\AppData\Local\unflub-old", Installer));
        // Scoop's stable path only, never a versioned folder.
        assert!(ok(r"C:\Users\a\scoop\apps\unflub\current", Scoop));
        assert!(!ok(r"C:\Users\a\scoop\apps\unflub\0.1.0", Scoop));
        // Portable and Store copies never write the entry.
        assert!(!ok(r"C:\Users\a\AppData\Local\unflub", Portable));
        assert!(!ok(r"C:\Users\a\AppData\Local\unflub", Store));
        assert!(!login_allowed_in(
            Path::new(r"C:\Users\a\AppData\Local\unflub"),
            Installer,
            None,
            &[]
        ));
    }

    #[test]
    fn json_names() {
        assert_eq!(
            serde_json::to_string(&InstallSource::Winget).unwrap(),
            "\"winget\""
        );
        assert_eq!(
            serde_json::to_string(&InstallSource::Msi).unwrap(),
            "\"msi\""
        );
    }
}
