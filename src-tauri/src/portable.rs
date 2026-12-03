//! The app's side of portable updates (see `tc_core::portable` for the folder layout and the
//! sequence): checking and extracting a verified update into its version folder, confirming a
//! successful start, and handing over to the launcher at exit.

use std::fs::{self, File};
use std::io::{self, Cursor, Read, Write};
use std::path::Path;
use std::process::{Command, Stdio};
use std::time::Duration;

use tc_core::portable::{self, APP, Active, Entry, HOOK, Layout, MAX_ENTRY_BYTES};

/// How long a starting app waits for the launcher to release the folder.
const CONFIRM_WAIT: Duration = Duration::from_secs(5);

/// The portable folder this app runs from, and its version folder's name.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Portable {
    pub layout: Layout,
    pub version: String,
}

impl Portable {
    pub fn detect(exe: &Path) -> Option<Portable> {
        Layout::of_app(exe).map(|(layout, version)| Portable { layout, version })
    }

    /// Whether `version` failed its first start in this folder.
    pub fn failed(&self, version: &str) -> bool {
        self.layout
            .read_active()
            .is_some_and(|active| active.failed.as_deref() == Some(version))
    }

    /// Takes the folder and extracts the verified `bytes` of `version` into it. The returned lock
    /// must be held until the app exits: the launcher waits for it before switching versions,
    /// and no other copy can update the folder meanwhile.
    pub fn stage(&self, version: &str, bytes: &[u8]) -> Result<File, String> {
        if self.failed(version) {
            return Err(format!("Terminal Canvas {version} failed to start here before."));
        }
        let lock = self
            .layout
            .try_lock()
            .map_err(|error| format!("{} can't be updated: {error}", self.layout.root().display()))?
            .ok_or("Another copy of Terminal Canvas is updating this folder.")?;
        stage(&self.layout, version, bytes)?;
        Ok(lock)
    }

    /// Records that this version started, and deletes versions other than this one and the one it
    /// replaced. Called once the window has loaded the workspace.
    pub fn confirm_start(&self) -> io::Result<()> {
        let Some(_lock) = self.layout.lock_within(CONFIRM_WAIT)? else {
            // Another copy is updating the folder; the next start confirms instead.
            return Ok(());
        };
        let mut keep = vec![self.version.clone()];
        match self.layout.read_active() {
            Some(mut active) if active.version == self.version => {
                if !active.confirmed {
                    active.confirmed = true;
                    self.layout.write_active(&active)?;
                }
                keep.extend(active.previous);
            }
            // Started directly from a version folder: the launcher's choice stays as it is.
            Some(active) => keep.extend([active.version].into_iter().chain(active.previous)),
            // The state file is missing or damaged: record this version, and keep the newest
            // other one as the version to return to.
            None => {
                let previous = self
                    .layout
                    .installed()
                    .into_iter()
                    .filter(|version| *version != self.version)
                    .max_by(|a, b| portable::compare_versions(a, b));
                let active = Active {
                    previous: previous.clone(),
                    ..Active::confirmed(&self.version)
                };
                self.layout.write_active(&active)?;
                keep.extend(previous);
            }
        }
        let keep: Vec<&str> = keep.iter().map(String::as_str).collect();
        self.layout.prune(&keep);
        Ok(())
    }

    /// Whether the staged `version` and the launcher are still in place.
    pub fn ready(&self, version: &str) -> bool {
        self.layout.complete(version) && self.layout.launcher().is_file()
    }

    /// At exit: asks the launcher to switch to `version` once this process has ended.
    pub fn hand_over(&self, version: &str) -> io::Result<()> {
        Command::new(self.layout.launcher())
            .args([portable::ACTIVATE, version])
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .map(drop)
    }
}

fn text(error: impl std::fmt::Display) -> String {
    error.to_string()
}

/// Checks every entry of the portable zip before writing anything, then extracts the app and its
/// hook into a staging folder and renames it to `versions/<version>`. The launcher, the state
/// file, and anything else already in the folder are left alone. Call it holding the lock.
pub fn stage(layout: &Layout, version: &str, bytes: &[u8]) -> Result<(), String> {
    let invalid = |reason: String| format!("The update package is not valid: {reason}");
    let mut archive = zip::ZipArchive::new(Cursor::new(bytes)).map_err(|error| invalid(text(error)))?;
    let (mut app, mut hook) = (None, None);
    for index in 0..archive.len() {
        let entry = archive.by_index_raw(index).map_err(|error| invalid(text(error)))?;
        let name = entry.name().map_err(|error| invalid(text(error)))?;
        let slot = match portable::archive_entry(&name, version).map_err(invalid)? {
            Entry::Skip => continue,
            Entry::App => &mut app,
            Entry::Hook => &mut hook,
        };
        if !entry.is_file() || entry.encrypted() || entry.size() > MAX_ENTRY_BYTES || slot.is_some() {
            return Err(invalid(format!(
                "{name:?} is not a single, plain file of a reasonable size"
            )));
        }
        *slot = Some(index);
    }
    let (Some(app), Some(hook)) = (app, hook) else {
        return Err(invalid(format!("it lacks {APP} or {HOOK} for version {version}")));
    };
    let stage = layout
        .stage()
        .map_err(|error| format!("{} can't be updated in place: {error}", layout.versions().display()))?;
    let result = (|| {
        for (index, name) in [(app, APP), (hook, HOOK)] {
            let mut entry = archive.by_index(index).map_err(|error| invalid(text(error)))?;
            let size = entry.size();
            let mut contents = Vec::with_capacity(usize::try_from(size).unwrap_or(0));
            // Reading to the end checks the entry's CRC.
            (&mut entry)
                .take(MAX_ENTRY_BYTES + 1)
                .read_to_end(&mut contents)
                .map_err(|error| invalid(format!("{name}: {error}")))?;
            if contents.len() as u64 != size || !contents.starts_with(b"MZ") {
                return Err(invalid(format!("{name} is not a Windows program")));
            }
            let mut file = File::create_new(stage.join(name)).map_err(text)?;
            file.write_all(&contents).and_then(|()| file.sync_all()).map_err(text)?;
        }
        // A version staged earlier but never started is replaced.
        layout.remove(version).map_err(text)?;
        fs::rename(&stage, layout.folder(version)).map_err(text)
    })();
    if result.is_err() {
        let _ = fs::remove_dir_all(&stage);
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;
    use tc_core::portable::VERSIONS;
    use zip::write::SimpleFileOptions;

    struct Folder(PathBuf);

    impl Folder {
        fn new() -> Folder {
            let root = std::env::temp_dir().join(format!("tc-portable-app-{}", uuid::Uuid::new_v4()));
            fs::create_dir_all(root.join(VERSIONS)).unwrap();
            fs::write(root.join(APP), "launcher").unwrap();
            Folder(root)
        }

        fn install(&self, version: &str) -> Portable {
            let layout = Layout::new(&self.0);
            fs::create_dir_all(layout.folder(version)).unwrap();
            fs::write(layout.app(version), "MZ app").unwrap();
            fs::write(layout.hook(version), "MZ hook").unwrap();
            Portable::detect(&layout.app(version)).unwrap()
        }
    }

    impl Drop for Folder {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn archive(entries: &[(&str, &[u8])]) -> Vec<u8> {
        let mut writer = zip::ZipWriter::new(Cursor::new(Vec::new()));
        let options = SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
        for (name, contents) in entries {
            if name.ends_with('/') {
                writer.add_directory(*name, options).unwrap();
            } else {
                writer.start_file(*name, options).unwrap();
                writer.write_all(contents).unwrap();
            }
        }
        writer.finish().unwrap().into_inner()
    }

    /// The zip `cargo xtask package` builds.
    fn release(version: &str) -> Vec<u8> {
        let app = format!("versions/{version}/Terminal Canvas.exe");
        let hook = format!("versions/{version}/tc-hook.exe");
        let folder = format!("versions/{version}/");
        let active = format!("{{\"version\":\"{version}\"}}\n");
        archive(&[
            ("Terminal Canvas.exe", b"MZ new launcher"),
            ("versions/", b""),
            ("versions/active.json", active.as_bytes()),
            (&folder, b""),
            (&app, b"MZ new app"),
            (&hook, b"MZ new hook"),
        ])
    }

    #[test]
    fn an_update_adds_only_its_version_folder() {
        let folder = Folder::new();
        let running = folder.install("0.3.0");
        let layout = &running.layout;
        layout.write_active(&Active::confirmed("0.3.0")).unwrap();
        let lock = running.stage("0.4.0", &release("0.4.0")).unwrap();
        assert_eq!(fs::read(layout.app("0.4.0")).unwrap(), b"MZ new app");
        assert_eq!(fs::read(layout.hook("0.4.0")).unwrap(), b"MZ new hook");
        // The launcher and the running version's state are untouched.
        assert_eq!(fs::read(layout.launcher()).unwrap(), b"launcher");
        assert_eq!(layout.read_active(), Some(Active::confirmed("0.3.0")));
        assert_eq!(layout.installed(), ["0.3.0", "0.4.0"]);
        assert!(running.ready("0.4.0"));
        // Until this app exits, no other copy can update the folder.
        let error = running.stage("0.4.0", &release("0.4.0")).unwrap_err();
        assert!(error.contains("Another copy"), "{error}");
        drop(lock);
        // Staging again replaces an earlier, never-started copy.
        fs::remove_file(layout.hook("0.4.0")).unwrap();
        let _lock = running.stage("0.4.0", &release("0.4.0")).unwrap();
        assert!(layout.complete("0.4.0"));
    }

    #[test]
    fn invalid_archives_leave_the_folder_unchanged() {
        let folder = Folder::new();
        let running = folder.install("0.3.0");
        let layout = running.layout.clone();
        let cases: Vec<(Vec<u8>, &str)> = vec![
            (b"not a zip".to_vec(), "not valid"),
            (release("0.5.0"), "unexpected file"),
            (archive(&[("versions/0.4.0/Terminal Canvas.exe", b"MZ app")]), "lacks"),
            (
                archive(&[
                    ("versions/0.4.0/Terminal Canvas.exe", b"MZ app"),
                    ("versions/0.4.0/tc-hook.exe", b"MZ hook"),
                    ("versions/0.4.0/../../x.exe", b"MZ"),
                ]),
                "unexpected file",
            ),
            (
                archive(&[
                    ("versions/0.4.0/Terminal Canvas.exe", b"#!/bin/sh"),
                    ("versions/0.4.0/tc-hook.exe", b"MZ hook"),
                ]),
                "not a Windows program",
            ),
        ];
        for (bytes, expected) in cases {
            let error = stage(&layout, "0.4.0", &bytes).unwrap_err();
            assert!(error.contains(expected), "{expected}: {error}");
            assert!(!layout.folder("0.4.0").exists());
            let leftovers = fs::read_dir(layout.versions()).unwrap().count();
            assert_eq!(leftovers, 1, "only 0.3.0 remains after {expected}");
        }
    }

    #[test]
    fn a_version_that_failed_here_is_not_installed_again() {
        let folder = Folder::new();
        let running = folder.install("0.3.0");
        running
            .layout
            .write_active(&portable::rollback("0.4.0", "0.3.0"))
            .unwrap();
        assert!(running.failed("0.4.0"));
        let error = running.stage("0.4.0", &release("0.4.0")).unwrap_err();
        assert!(error.contains("failed to start"), "{error}");
        assert!(!running.failed("0.5.0"));
    }

    #[test]
    fn a_successful_start_is_confirmed_and_older_versions_are_removed() {
        let folder = Folder::new();
        folder.install("0.2.0");
        folder.install("0.3.0");
        let new = folder.install("0.4.0");
        let layout = &new.layout;
        layout
            .write_active(&Active::trial("0.4.0", Some(&Active::confirmed("0.3.0"))))
            .unwrap();
        let stale = layout.stage().unwrap();
        new.confirm_start().unwrap();
        let active = layout.read_active().unwrap();
        assert!(active.confirmed);
        assert_eq!(active.previous.as_deref(), Some("0.3.0"));
        // The previous hook stays for terminals kept running across the restart.
        assert_eq!(layout.installed(), ["0.3.0", "0.4.0"]);
        assert!(!stale.exists());
    }

    #[test]
    fn a_start_without_a_state_file_records_one_and_keeps_the_newest_other_version() {
        let folder = Folder::new();
        folder.install("0.1.0");
        folder.install("0.2.0");
        let running = folder.install("0.3.0");
        running.confirm_start().unwrap();
        assert_eq!(
            running.layout.read_active(),
            Some(Active {
                previous: Some("0.2.0".into()),
                ..Active::confirmed("0.3.0")
            })
        );
        assert_eq!(running.layout.installed(), ["0.2.0", "0.3.0"]);
    }

    /// Feeds a portable zip from `cargo xtask package` through the update path:
    /// `TC_PORTABLE_ZIP=release/<zip> cargo test -p terminal-canvas --lib -- --ignored built_portable_zip`
    #[test]
    #[ignore = "needs a zip built by cargo xtask package"]
    fn a_built_portable_zip_stages_as_an_update() {
        let zip = std::env::var_os("TC_PORTABLE_ZIP").expect("set TC_PORTABLE_ZIP");
        let bytes = fs::read(zip).unwrap();
        let version = env!("CARGO_PKG_VERSION");
        let folder = Folder::new();
        let running = folder.install("0.0.1");
        let _lock = running.stage(version, &bytes).unwrap();
        let layout = &running.layout;
        assert!(layout.complete(version));
        assert_eq!(
            fs::read(layout.launcher()).unwrap(),
            b"launcher",
            "the launcher is kept"
        );
        let mut entries: Vec<String> = fs::read_dir(layout.folder(version))
            .unwrap()
            .map(|entry| entry.unwrap().file_name().into_string().unwrap())
            .collect();
        entries.sort();
        assert_eq!(entries, [APP, HOOK]);
    }

    #[test]
    fn a_copy_started_from_another_version_folder_leaves_the_state_alone() {
        let folder = Folder::new();
        let old = folder.install("0.3.0");
        folder.install("0.4.0");
        let trial = Active::trial("0.4.0", Some(&Active::confirmed("0.3.0")));
        old.layout.write_active(&trial).unwrap();
        old.confirm_start().unwrap();
        assert_eq!(old.layout.read_active(), Some(trial));
        assert_eq!(old.layout.installed(), ["0.3.0", "0.4.0"]);
    }

    #[test]
    fn the_app_hands_over_only_from_a_portable_folder() {
        let folder = Folder::new();
        let portable = folder.install("0.3.0");
        assert_eq!(portable.version, "0.3.0");
        assert!(!portable.ready("0.4.0"));
        assert_eq!(
            Portable::detect(Path::new("C:/Program Files/Terminal Canvas/Terminal Canvas.exe")),
            None
        );
    }
}
