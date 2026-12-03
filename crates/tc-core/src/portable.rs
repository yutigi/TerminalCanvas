//! The self-updating portable Windows folder, shared by the app and its launcher.
//!
//! ```text
//! <folder>/Terminal Canvas.exe                  the launcher (tc-launcher), which users start
//! <folder>/versions/active.json                 which version starts, and the one to return to
//! <folder>/versions/<version>/Terminal Canvas.exe
//! <folder>/versions/<version>/tc-hook.exe       always beside the app of the same version
//! <folder>/versions/.lock                       held while a version is staged, switched or pruned
//! <folder>/versions/.stage-* and .remove-*      a version being extracted or deleted
//! ```
//!
//! The portable zip has exactly this layout, so a first install is a plain extraction. An update
//! is the same signed zip. The running app checks it, extracts only the new app and hook into a
//! staging folder, and renames that folder to `versions/<version>`. It keeps the lock until it
//! exits, then starts the launcher with [`ACTIVATE`]. The launcher waits for the lock, which means
//! the old app has exited, switches `active.json`, and starts the new version on trial. The new
//! app confirms its start once its window has loaded the workspace. If it exits before that, the
//! launcher switches back to the previous version and starts it. The previous version stays on
//! disk after a confirmed start: terminals kept running across the restart still use its hook.

use std::cmp::Ordering;
use std::fs::{self, File, OpenOptions};
use std::io;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};

use crate::atomic::{self, Access};

/// The app inside a version folder, and the launcher at the root of the portable folder.
pub const APP: &str = "Terminal Canvas.exe";
pub const HOOK: &str = "tc-hook.exe";
pub const VERSIONS: &str = "versions";
pub const ACTIVE: &str = "active.json";
const LOCK: &str = ".lock";
const STAGE: &str = ".stage-";
const REMOVE: &str = ".remove-";
/// `Terminal Canvas.exe --activate <version>`: the app's request to the launcher, at exit.
pub const ACTIVATE: &str = "--activate";
/// The update manifest's entry for the portable zip. Installed Windows copies keep reading
/// `windows-x86_64-nsis` and `windows-x86_64`, which point to the installer.
pub const UPDATER_TARGET: &str = "windows-x86_64-portable";
/// The largest app or hook an update may contain, which bounds what extraction writes.
pub const MAX_ENTRY_BYTES: u64 = 256 * 1024 * 1024;

/// A version folder's name: the release version, such as `0.3.0` or `1.0.0-beta.2`.
pub fn valid_version(name: &str) -> bool {
    name.len() <= 64
        && name.starts_with(|c: char| c.is_ascii_digit())
        && name.bytes().all(|b| b.is_ascii_alphanumeric() || b"._+-".contains(&b))
        && !name.contains("..")
}

/// Orders versions by their numeric release parts; a pre-release sorts before its release.
pub fn compare_versions(a: &str, b: &str) -> Ordering {
    fn parts(version: &str) -> (Vec<u64>, Option<&str>) {
        let version = version.split('+').next().unwrap_or(version);
        let (release, pre) = match version.split_once('-') {
            Some((release, pre)) => (release, Some(pre)),
            None => (version, None),
        };
        (release.split('.').map(|part| part.parse().unwrap_or(0)).collect(), pre)
    }
    let ((a_release, a_pre), (b_release, b_pre)) = (parts(a), parts(b));
    a_release.cmp(&b_release).then_with(|| match (a_pre, b_pre) {
        (None, None) => Ordering::Equal,
        (None, Some(_)) => Ordering::Greater,
        (Some(_), None) => Ordering::Less,
        (Some(a), Some(b)) => a.cmp(b),
    })
}

/// `versions/active.json`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Active {
    /// The version the launcher starts.
    pub version: String,
    /// The version that ran before this one: the fallback while this one is on trial, and the
    /// only other version kept on disk afterwards.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub previous: Option<String>,
    /// Whether `version` has started successfully. A new version is on trial until it does.
    #[serde(default = "confirmed")]
    pub confirmed: bool,
    /// A version that failed its first start here. The app links to its release page instead of
    /// installing it again.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub failed: Option<String>,
}

fn confirmed() -> bool {
    true
}

impl Active {
    /// A version that is known to start, as in the zip a user extracts.
    pub fn confirmed(version: &str) -> Active {
        Active {
            version: version.to_owned(),
            previous: None,
            confirmed: true,
            failed: None,
        }
    }

    /// Puts `version` on trial, keeping `current` to return to.
    pub fn trial(version: &str, current: Option<&Active>) -> Active {
        Active {
            version: version.to_owned(),
            previous: current
                .map(|current| current.version.clone())
                .filter(|previous| previous != version),
            confirmed: false,
            failed: None,
        }
    }

    fn valid(&self) -> bool {
        valid_version(&self.version)
            && [&self.previous, &self.failed]
                .into_iter()
                .flatten()
                .all(|version| valid_version(version))
    }
}

/// What the launcher starts.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Start {
    pub version: String,
    /// The version is on trial: wait for it to confirm its start, and return to `fallback` if it
    /// exits first.
    pub trial: bool,
    pub fallback: Option<String>,
}

/// Decides what the launcher starts from the state file and the complete version folders. A
/// missing or damaged state file, or one naming a deleted version, falls back to the newest
/// complete version, so a folder with any matching app and hook still starts.
pub fn choose(active: Option<&Active>, installed: &[String]) -> Option<Start> {
    let present = |version: &str| installed.iter().any(|name| name == version);
    let newest = |except: &str| {
        installed
            .iter()
            .filter(|name| *name != except && active.and_then(|active| active.failed.as_deref()) != Some(name))
            .max_by(|a, b| compare_versions(a, b))
            .cloned()
    };
    match active {
        Some(active) if present(&active.version) => {
            let fallback = if active.confirmed {
                None
            } else {
                active
                    .previous
                    .clone()
                    .filter(|previous| present(previous))
                    .or_else(|| newest(&active.version))
            };
            Some(Start {
                version: active.version.clone(),
                trial: !active.confirmed,
                fallback,
            })
        }
        _ => {
            let version = newest("").or_else(|| installed.iter().max_by(|a, b| compare_versions(a, b)).cloned())?;
            Some(Start {
                version,
                trial: false,
                fallback: None,
            })
        }
    }
}

/// The state after `failed` exited before confirming its start: `fallback` runs again, and the
/// app won't install `failed` a second time.
pub fn rollback(failed: &str, fallback: &str) -> Active {
    Active {
        version: fallback.to_owned(),
        previous: None,
        confirmed: true,
        failed: Some(failed.to_owned()),
    }
}

/// What an entry of a portable zip is.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Entry {
    /// A folder, the launcher, or `active.json`: present in the zip for first installs, and left
    /// alone by an update.
    Skip,
    App,
    Hook,
}

/// Classifies an entry of the portable zip for `version`. Anything outside the known layout, or
/// a version folder other than the signed version, rejects the whole archive.
pub fn archive_entry(name: &str, version: &str) -> Result<Entry, String> {
    let folder = format!("{VERSIONS}/{version}/");
    let entry = if [APP, &format!("{VERSIONS}/"), &format!("{VERSIONS}/{ACTIVE}"), &folder].contains(&name) {
        Some(Entry::Skip)
    } else {
        match name.strip_prefix(&folder) {
            Some(APP) => Some(Entry::App),
            Some(HOOK) => Some(Entry::Hook),
            _ => None,
        }
    };
    entry.ok_or_else(|| format!("The update contains an unexpected file: {name:?}"))
}

/// A portable folder on disk.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Layout {
    root: PathBuf,
}

impl Layout {
    pub fn new(root: impl Into<PathBuf>) -> Layout {
        Layout { root: root.into() }
    }

    /// The portable folder an app runs from, if `exe` is `<folder>/versions/<version>/Terminal
    /// Canvas.exe` and the launcher is in place.
    pub fn of_app(exe: &Path) -> Option<(Layout, String)> {
        if exe.file_name()? != APP {
            return None;
        }
        let folder = exe.parent()?;
        let version = folder.file_name()?.to_str()?;
        let versions = folder.parent()?;
        if !valid_version(version) || versions.file_name()? != VERSIONS {
            return None;
        }
        let layout = Layout::new(versions.parent()?);
        layout.launcher().is_file().then(|| (layout, version.to_owned()))
    }

    pub fn root(&self) -> &Path {
        &self.root
    }

    pub fn launcher(&self) -> PathBuf {
        self.root.join(APP)
    }

    pub fn versions(&self) -> PathBuf {
        self.root.join(VERSIONS)
    }

    pub fn folder(&self, version: &str) -> PathBuf {
        self.versions().join(version)
    }

    pub fn app(&self, version: &str) -> PathBuf {
        self.folder(version).join(APP)
    }

    pub fn hook(&self, version: &str) -> PathBuf {
        self.folder(version).join(HOOK)
    }

    /// Whether `version` has both its app and its hook.
    pub fn complete(&self, version: &str) -> bool {
        valid_version(version) && self.app(version).is_file() && self.hook(version).is_file()
    }

    /// The complete version folders.
    pub fn installed(&self) -> Vec<String> {
        let Ok(entries) = fs::read_dir(self.versions()) else {
            return Vec::new();
        };
        let mut versions: Vec<String> = entries
            .filter_map(|entry| entry.ok()?.file_name().into_string().ok())
            .filter(|name| self.complete(name))
            .collect();
        versions.sort_by(|a, b| compare_versions(a, b));
        versions
    }

    /// The state file, or `None` if it is missing or damaged.
    pub fn read_active(&self) -> Option<Active> {
        let text = fs::read_to_string(self.versions().join(ACTIVE)).ok()?;
        serde_json::from_str::<Active>(&text).ok().filter(Active::valid)
    }

    /// Replaces the state file in one step.
    pub fn write_active(&self, active: &Active) -> io::Result<()> {
        let text = serde_json::to_string_pretty(active).map_err(io::Error::other)?;
        atomic::write(
            &self.versions().join(ACTIVE),
            format!("{text}\n").as_bytes(),
            Access::Default,
        )
    }

    /// Takes the folder's lock if no other process holds it. The lock lasts as long as the file.
    pub fn try_lock(&self) -> io::Result<Option<File>> {
        let file = OpenOptions::new()
            .read(true)
            .write(true)
            .create(true)
            .truncate(false)
            .open(self.versions().join(LOCK))?;
        match file.try_lock() {
            Ok(()) => Ok(Some(file)),
            Err(fs::TryLockError::WouldBlock) => Ok(None),
            Err(fs::TryLockError::Error(error)) => Err(error),
        }
    }

    /// Waits up to `timeout` for the lock.
    pub fn lock_within(&self, timeout: Duration) -> io::Result<Option<File>> {
        let deadline = Instant::now() + timeout;
        loop {
            if let Some(lock) = self.try_lock()? {
                return Ok(Some(lock));
            }
            if Instant::now() >= deadline {
                return Ok(None);
            }
            std::thread::sleep(Duration::from_millis(100));
        }
    }

    /// A new, empty folder to extract a version into, inside `versions/` so it can be renamed
    /// into place.
    pub fn stage(&self) -> io::Result<PathBuf> {
        let stage = self.versions().join(format!("{STAGE}{}", uuid::Uuid::new_v4()));
        fs::create_dir(&stage)?;
        Ok(stage)
    }

    /// Deletes a version folder, or leaves it whole if a program in it is running. Renaming first
    /// fails while Windows has one of its executables open, so a running app never loses its hook.
    pub fn remove(&self, version: &str) -> io::Result<()> {
        let folder = self.folder(version);
        if !folder.exists() {
            return Ok(());
        }
        let trash = self.versions().join(format!("{REMOVE}{}", uuid::Uuid::new_v4()));
        fs::rename(&folder, &trash)?;
        fs::remove_dir_all(&trash)
    }

    /// Deletes every version except `keep`, and leftovers of interrupted staging or deletion.
    /// Call it while holding the lock. Folders still in use stay and are retried next time.
    pub fn prune(&self, keep: &[&str]) {
        let Ok(entries) = fs::read_dir(self.versions()) else {
            return;
        };
        for entry in entries.flatten() {
            let Ok(name) = entry.file_name().into_string() else {
                continue;
            };
            if !entry.path().is_dir() || keep.contains(&name.as_str()) {
                continue;
            }
            let result = if name.starts_with(STAGE) || name.starts_with(REMOVE) {
                fs::remove_dir_all(entry.path())
            } else if valid_version(&name) {
                self.remove(&name)
            } else {
                continue;
            };
            if let Err(error) = result {
                eprintln!("Could not remove {}: {error}", entry.path().display());
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn names(list: &[&str]) -> Vec<String> {
        list.iter().map(|name| (*name).to_owned()).collect()
    }

    struct Folder(PathBuf);

    impl Folder {
        fn new() -> Folder {
            let root = std::env::temp_dir().join(format!("tc-portable-{}", uuid::Uuid::new_v4()));
            fs::create_dir_all(root.join(VERSIONS)).unwrap();
            fs::write(root.join(APP), "launcher").unwrap();
            Folder(root)
        }

        fn layout(&self) -> Layout {
            Layout::new(&self.0)
        }

        fn install(&self, version: &str) {
            let layout = self.layout();
            fs::create_dir_all(layout.folder(version)).unwrap();
            fs::write(layout.app(version), "app").unwrap();
            fs::write(layout.hook(version), "hook").unwrap();
        }
    }

    impl Drop for Folder {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn version_folders_are_release_versions() {
        for name in ["0.2.0", "10.0.1", "1.0.0-beta.2", "1.0.0+build.5"] {
            assert!(valid_version(name), "{name}");
        }
        for name in [
            "",
            ".stage-1",
            "..",
            "v1.0.0",
            "1/2",
            "1\\2",
            "1..2",
            "1.0 ",
            &"1".repeat(65),
        ] {
            assert!(!valid_version(name), "{name:?}");
        }
        assert_eq!(compare_versions("0.10.0", "0.9.9"), Ordering::Greater);
        assert_eq!(compare_versions("1.0.0-beta", "1.0.0"), Ordering::Less);
        assert_eq!(compare_versions("1.0.0+a", "1.0.0"), Ordering::Equal);
    }

    #[test]
    fn the_state_file_defaults_to_a_confirmed_version() {
        let active: Active = serde_json::from_str(r#"{"version":"0.3.0"}"#).unwrap();
        assert_eq!(active, Active::confirmed("0.3.0"));
        assert_eq!(
            serde_json::to_string(&active).unwrap(),
            r#"{"version":"0.3.0","confirmed":true}"#
        );
        let trial = Active::trial("0.4.0", Some(&active));
        assert_eq!(
            serde_json::to_value(&trial).unwrap(),
            serde_json::json!({ "version": "0.4.0", "previous": "0.3.0", "confirmed": false })
        );
        assert_eq!(Active::trial("0.4.0", Some(&Active::confirmed("0.4.0"))).previous, None);
    }

    #[test]
    fn a_confirmed_version_starts_directly() {
        let active = Active::confirmed("0.3.0");
        assert_eq!(
            choose(Some(&active), &names(&["0.2.0", "0.3.0"])),
            Some(Start {
                version: "0.3.0".into(),
                trial: false,
                fallback: None
            })
        );
    }

    #[test]
    fn a_new_version_starts_on_trial_with_the_previous_one_to_return_to() {
        let trial = Active::trial("0.4.0", Some(&Active::confirmed("0.3.0")));
        let start = choose(Some(&trial), &names(&["0.3.0", "0.4.0"])).unwrap();
        assert_eq!((start.trial, start.fallback.as_deref()), (true, Some("0.3.0")));
        // The previous version was deleted by hand: any other complete version will do.
        let start = choose(Some(&trial), &names(&["0.2.0", "0.4.0"])).unwrap();
        assert_eq!(start.fallback.as_deref(), Some("0.2.0"));
        let start = choose(Some(&trial), &names(&["0.4.0"])).unwrap();
        assert_eq!((start.trial, start.fallback), (true, None));
    }

    #[test]
    fn a_missing_or_damaged_state_starts_the_newest_complete_version() {
        let installed = names(&["0.2.0", "0.10.0", "0.9.0"]);
        assert_eq!(choose(None, &installed).unwrap().version, "0.10.0");
        let gone = Active::confirmed("1.0.0");
        assert_eq!(choose(Some(&gone), &installed).unwrap().version, "0.10.0");
        // A version that failed its trial is the last resort.
        let state = Active {
            failed: Some("0.10.0".into()),
            ..Active::confirmed("1.0.0")
        };
        assert_eq!(choose(Some(&state), &installed).unwrap().version, "0.9.0");
        assert_eq!(choose(Some(&state), &names(&["0.10.0"])).unwrap().version, "0.10.0");
        assert_eq!(choose(None, &[]), None);
    }

    #[test]
    fn a_failed_trial_returns_to_the_fallback_and_remembers_the_failure() {
        assert_eq!(
            rollback("0.4.0", "0.3.0"),
            Active {
                version: "0.3.0".into(),
                previous: None,
                confirmed: true,
                failed: Some("0.4.0".into())
            }
        );
    }

    #[test]
    fn an_update_archive_holds_only_the_launcher_state_and_one_matching_version() {
        assert_eq!(archive_entry("Terminal Canvas.exe", "0.4.0"), Ok(Entry::Skip));
        assert_eq!(archive_entry("versions/", "0.4.0"), Ok(Entry::Skip));
        assert_eq!(archive_entry("versions/active.json", "0.4.0"), Ok(Entry::Skip));
        assert_eq!(archive_entry("versions/0.4.0/", "0.4.0"), Ok(Entry::Skip));
        assert_eq!(
            archive_entry("versions/0.4.0/Terminal Canvas.exe", "0.4.0"),
            Ok(Entry::App)
        );
        assert_eq!(archive_entry("versions/0.4.0/tc-hook.exe", "0.4.0"), Ok(Entry::Hook));
        for name in [
            "versions/0.3.0/Terminal Canvas.exe",
            "versions\\0.4.0\\tc-hook.exe",
            "versions/0.4.0/../../evil.exe",
            "versions/0.4.0/other.dll",
            "/versions/0.4.0/tc-hook.exe",
            "tc-hook.exe",
            "README.txt",
        ] {
            assert!(archive_entry(name, "0.4.0").is_err(), "{name}");
        }
    }

    #[test]
    fn the_app_finds_its_portable_folder_only_beside_a_launcher() {
        let folder = Folder::new();
        folder.install("0.3.0");
        let layout = folder.layout();
        assert_eq!(
            Layout::of_app(&layout.app("0.3.0")),
            Some((layout.clone(), "0.3.0".into()))
        );
        assert_eq!(Layout::of_app(&layout.hook("0.3.0")), None);
        assert_eq!(Layout::of_app(&folder.0.join(APP)), None);
        fs::remove_file(layout.launcher()).unwrap();
        assert_eq!(Layout::of_app(&layout.app("0.3.0")), None);
    }

    #[test]
    fn only_complete_versions_count_and_pruning_keeps_the_named_ones() {
        let folder = Folder::new();
        let layout = folder.layout();
        for version in ["0.2.0", "0.3.0", "0.4.0"] {
            folder.install(version);
        }
        fs::remove_file(layout.hook("0.2.0")).unwrap();
        fs::create_dir(layout.versions().join("notes")).unwrap();
        let stage = layout.stage().unwrap();
        assert_eq!(layout.installed(), ["0.3.0", "0.4.0"]);
        layout.prune(&["0.4.0", "0.3.0"]);
        assert!(!stage.exists());
        assert!(!layout.folder("0.2.0").exists());
        assert!(layout.versions().join("notes").exists(), "unrelated folders stay");
        assert_eq!(layout.installed(), ["0.3.0", "0.4.0"]);
    }

    #[test]
    fn the_state_file_round_trips_and_damage_reads_as_missing() {
        let folder = Folder::new();
        let layout = folder.layout();
        assert_eq!(layout.read_active(), None);
        let trial = Active::trial("0.4.0", Some(&Active::confirmed("0.3.0")));
        layout.write_active(&trial).unwrap();
        assert_eq!(layout.read_active(), Some(trial));
        fs::write(layout.versions().join(ACTIVE), r#"{"version":"../x"}"#).unwrap();
        assert_eq!(layout.read_active(), None);
        fs::write(layout.versions().join(ACTIVE), "{").unwrap();
        assert_eq!(layout.read_active(), None);
    }

    #[test]
    fn one_process_at_a_time_holds_the_folder_lock() {
        let folder = Folder::new();
        let layout = folder.layout();
        let lock = layout.try_lock().unwrap().expect("free");
        assert!(layout.try_lock().unwrap().is_none());
        assert!(layout.lock_within(Duration::from_millis(150)).unwrap().is_none());
        drop(lock);
        assert!(layout.try_lock().unwrap().is_some());
    }
}
