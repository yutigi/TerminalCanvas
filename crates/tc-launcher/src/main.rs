//! The portable folder's `Terminal Canvas.exe`. It starts the app of the active version from
//! `versions/<version>/`, where the app's hook sits beside it. See `tc_core::portable` for the
//! layout and the update sequence.
//!
//! ```text
//! Terminal Canvas.exe [arguments]               start the active version, passing the arguments on
//! Terminal Canvas.exe --activate <version>      the app's request at exit: once the app has exited,
//!                                               switch to the staged version and start it
//! ```
//!
//! A version that has not started here before runs on trial: the launcher waits until it
//! confirms its start. If it exits first, the launcher returns to the previous version and starts
//! that instead.

#![cfg_attr(windows, windows_subsystem = "windows")]

use std::ffi::OsString;
use std::io;
use std::process::{Child, Command, ExitCode};
use std::time::{Duration, Instant};

use tc_core::portable::{self, Active, Layout};

const RELEASES: &str = "https://github.com/yutigi/TerminalCanvas/releases";

/// How long the launcher waits for things to happen.
#[derive(Debug, Clone, Copy)]
struct Timing {
    /// For the app that staged an update to exit. It saved the workspace and stopped its
    /// terminals before asking, so this is generous.
    exit: Duration,
    /// For a version on trial to confirm its start. One still running after this keeps running
    /// and confirms whenever its window finishes loading; it is on trial again at the next start.
    trial: Duration,
    poll: Duration,
}

const TIMING: Timing = Timing {
    exit: Duration::from_secs(120),
    trial: Duration::from_secs(300),
    poll: Duration::from_millis(200),
};

/// A started app.
trait Process {
    /// Whether it has exited.
    fn exited(&mut self) -> bool;
}

impl Process for Child {
    fn exited(&mut self) -> bool {
        // An error means the launcher can no longer watch it; treat that as still running.
        matches!(self.try_wait(), Ok(Some(_)))
    }
}

fn main() -> ExitCode {
    let Some(layout) = std::env::current_exe()
        .ok()
        .and_then(|exe| exe.parent().map(Layout::new))
    else {
        report("Terminal Canvas could not find its own folder.");
        return ExitCode::FAILURE;
    };
    let mut arguments: Vec<OsString> = std::env::args_os().skip(1).collect();
    if arguments.first().is_some_and(|first| first == portable::ACTIVATE) {
        let version = arguments.get(1).and_then(|version| version.to_str()).map(str::to_owned);
        arguments.clear();
        let activated = match version {
            Some(version) => activate(&layout, &version, TIMING),
            None => Err("The update request named no version.".into()),
        };
        if let Err(message) = activated {
            report(&message);
        }
    }
    let spawn = |version: &str| -> io::Result<Child> { Command::new(layout.app(version)).args(&arguments).spawn() };
    match start(&layout, spawn, report, TIMING) {
        Ok(()) => ExitCode::SUCCESS,
        Err(message) => {
            report(&message);
            ExitCode::FAILURE
        }
    }
}

/// Puts the staged `version` on trial once the app that staged it has exited.
fn activate(layout: &Layout, version: &str, timing: Timing) -> Result<(), String> {
    if !portable::valid_version(version) {
        return Err(format!("The update request named an invalid version: {version:?}."));
    }
    // The app that staged the update holds the lock until its process ends.
    let _lock = layout
        .lock_within(timing.exit)
        .map_err(|error| format!("Could not apply the update in {}: {error}", layout.root().display()))?
        .ok_or("Terminal Canvas did not finish closing, so the update was not applied. It will be offered again.")?;
    if !layout.complete(version) {
        return Err(format!(
            "Terminal Canvas {version} is incomplete in {}, so the current version starts instead. The update will be offered again.",
            layout.versions().display()
        ));
    }
    let current = layout.read_active();
    if current.as_ref().is_some_and(|current| current.version == version) {
        return Ok(());
    }
    layout
        .write_active(&Active::trial(version, current.as_ref()))
        .map_err(|error| {
            format!(
                "Could not switch to Terminal Canvas {version} in {}: {error}. The current version starts instead.",
                layout.versions().display()
            )
        })
}

/// What happened to a version on trial.
#[derive(Debug, PartialEq, Eq)]
enum Trial {
    Confirmed,
    /// Still running when the launcher stopped watching.
    Running,
    Exited,
}

fn watch(layout: &Layout, version: &str, process: &mut dyn Process, timing: Timing) -> Trial {
    let confirmed = || {
        layout
            .read_active()
            .is_some_and(|active| active.version != version || active.confirmed)
    };
    let deadline = Instant::now() + timing.trial;
    loop {
        if confirmed() {
            return Trial::Confirmed;
        }
        if process.exited() {
            // It may have confirmed just before closing.
            return if confirmed() { Trial::Confirmed } else { Trial::Exited };
        }
        if Instant::now() >= deadline {
            return Trial::Running;
        }
        std::thread::sleep(timing.poll);
    }
}

/// Starts the active version. A version on trial that exits before confirming its start is
/// replaced by its fallback, which then starts.
fn start<P: Process>(
    layout: &Layout,
    mut spawn: impl FnMut(&str) -> io::Result<P>,
    report: impl Fn(&str),
    timing: Timing,
) -> Result<(), String> {
    // Each rollback removes a version from the choice, so this ends.
    loop {
        let installed = layout.installed();
        let choice = portable::choose(layout.read_active().as_ref(), &installed).ok_or_else(|| {
            format!(
                "No complete copy of Terminal Canvas was found in {}. Download it again from {RELEASES}.",
                layout.versions().display()
            )
        })?;
        let version = choice.version;
        let spawned = spawn(&version);
        if !choice.trial {
            return spawned
                .map(drop)
                .map_err(|error| format!("Could not start Terminal Canvas {version}: {error}"));
        }
        let outcome = match spawned {
            Ok(mut process) => watch(layout, &version, &mut process, timing),
            Err(error) => {
                eprintln!("Could not start Terminal Canvas {version}: {error}");
                Trial::Exited
            }
        };
        if outcome != Trial::Exited {
            return Ok(());
        }
        let Some(fallback) = choice.fallback else {
            return Err(format!(
                "Terminal Canvas {version} closed before it finished starting, and there is no earlier version in {} to return to. Download Terminal Canvas again from {RELEASES}.",
                layout.versions().display()
            ));
        };
        roll_back(layout, &version, &fallback, timing)?;
        report(&format!(
            "Terminal Canvas {version} closed before it finished starting, so Terminal Canvas {fallback} will start instead. The update will not be installed again; its release page stays available from the app."
        ));
    }
}

fn roll_back(layout: &Layout, failed: &str, fallback: &str, timing: Timing) -> Result<(), String> {
    let error = |error: io::Error| format!("Could not return to Terminal Canvas {fallback}: {error}");
    let _lock = layout.lock_within(timing.exit).map_err(error)?.ok_or_else(|| {
        format!("Could not return to Terminal Canvas {fallback}: another copy is updating this folder.")
    })?;
    // Another launcher may have handled it meanwhile.
    let still_on_trial = layout
        .read_active()
        .is_some_and(|active| active.version == failed && !active.confirmed);
    if still_on_trial {
        layout
            .write_active(&portable::rollback(failed, fallback))
            .map_err(error)?;
        if let Err(error) = layout.remove(failed) {
            eprintln!("Could not remove Terminal Canvas {failed}: {error}");
        }
    }
    Ok(())
}

#[cfg(windows)]
fn report(message: &str) {
    use windows_sys::Win32::UI::WindowsAndMessaging::{MB_ICONWARNING, MB_OK, MB_SETFOREGROUND, MessageBoxW};
    let wide = |text: &str| text.encode_utf16().chain([0]).collect::<Vec<u16>>();
    let (text, caption) = (wide(message), wide("Terminal Canvas"));
    // SAFETY: both strings are NUL-terminated UTF-16 buffers that outlive the call, and a null
    // owner window is allowed.
    #[allow(unsafe_code)]
    unsafe {
        MessageBoxW(
            std::ptr::null_mut(),
            text.as_ptr(),
            caption.as_ptr(),
            MB_OK | MB_ICONWARNING | MB_SETFOREGROUND,
        );
    }
}

#[cfg(not(windows))]
fn report(message: &str) {
    eprintln!("{message}");
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::RefCell;
    use std::fs;
    use std::path::PathBuf;
    use tc_core::portable::{APP, VERSIONS};

    const FAST: Timing = Timing {
        exit: Duration::from_millis(300),
        trial: Duration::from_millis(500),
        poll: Duration::from_millis(10),
    };

    struct Folder(PathBuf);

    impl Folder {
        fn new() -> Folder {
            let root = std::env::temp_dir().join(format!("tc-launcher-{}-{}", std::process::id(), unique()));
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

    fn unique() -> u128 {
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    }

    /// A started app: `confirm` writes the confirmation the real app writes once its window has
    /// loaded; otherwise it exits at once, like a version that fails to start.
    struct Fake {
        layout: Layout,
        version: String,
        confirm: bool,
    }

    impl Process for Fake {
        fn exited(&mut self) -> bool {
            if self.confirm {
                let mut active = self.layout.read_active().unwrap();
                if active.version == self.version {
                    active.confirmed = true;
                    self.layout.write_active(&active).unwrap();
                }
                false
            } else {
                true
            }
        }
    }

    /// Runs the launcher where versions in `failing` exit before confirming; returns the versions
    /// it started and the messages it showed.
    fn run(folder: &Folder, failing: &[&str]) -> (Result<(), String>, Vec<String>, Vec<String>) {
        let started = RefCell::new(Vec::new());
        let messages = RefCell::new(Vec::new());
        let layout = folder.layout();
        let result = start(
            &layout,
            |version: &str| {
                started.borrow_mut().push(version.to_owned());
                Ok(Fake {
                    layout: layout.clone(),
                    version: version.to_owned(),
                    confirm: !failing.contains(&version),
                })
            },
            |message: &str| messages.borrow_mut().push(message.to_owned()),
            FAST,
        );
        (result, started.into_inner(), messages.into_inner())
    }

    #[test]
    fn a_confirmed_version_starts_without_waiting() {
        let folder = Folder::new();
        folder.install("0.3.0");
        folder.layout().write_active(&Active::confirmed("0.3.0")).unwrap();
        let (result, started, messages) = run(&folder, &["0.3.0"]);
        assert_eq!((result, started, messages.len()), (Ok(()), vec!["0.3.0".into()], 0));
    }

    #[test]
    fn activation_waits_for_the_old_app_and_puts_the_new_version_on_trial() {
        let folder = Folder::new();
        let layout = folder.layout();
        folder.install("0.3.0");
        folder.install("0.4.0");
        layout.write_active(&Active::confirmed("0.3.0")).unwrap();
        let old_app = layout.try_lock().unwrap().unwrap();
        let error = activate(&layout, "0.4.0", FAST).unwrap_err();
        assert!(error.contains("did not finish closing"), "{error}");
        assert_eq!(layout.read_active(), Some(Active::confirmed("0.3.0")));
        drop(old_app);
        activate(&layout, "0.4.0", FAST).unwrap();
        assert_eq!(
            layout.read_active(),
            Some(Active::trial("0.4.0", Some(&Active::confirmed("0.3.0"))))
        );
        let (result, started, _) = run(&folder, &[]);
        assert_eq!((result, started), (Ok(()), vec!["0.4.0".into()]));
        let active = layout.read_active().unwrap();
        assert_eq!((active.version.as_str(), active.confirmed), ("0.4.0", true));
        assert_eq!(active.previous.as_deref(), Some("0.3.0"));
    }

    #[test]
    fn an_incomplete_or_invalid_version_is_not_activated() {
        let folder = Folder::new();
        let layout = folder.layout();
        folder.install("0.3.0");
        folder.install("0.4.0");
        layout.write_active(&Active::confirmed("0.3.0")).unwrap();
        fs::remove_file(layout.hook("0.4.0")).unwrap();
        assert!(activate(&layout, "0.4.0", FAST).unwrap_err().contains("incomplete"));
        assert!(activate(&layout, "../0.4.0", FAST).unwrap_err().contains("invalid"));
        assert_eq!(layout.read_active(), Some(Active::confirmed("0.3.0")));
    }

    #[test]
    fn a_version_that_fails_its_first_start_is_replaced_by_the_previous_one() {
        let folder = Folder::new();
        let layout = folder.layout();
        folder.install("0.3.0");
        folder.install("0.4.0");
        layout
            .write_active(&Active::trial("0.4.0", Some(&Active::confirmed("0.3.0"))))
            .unwrap();
        let (result, started, messages) = run(&folder, &["0.4.0"]);
        assert_eq!(result, Ok(()));
        assert_eq!(started, ["0.4.0", "0.3.0"]);
        assert_eq!(messages.len(), 1);
        assert!(messages[0].contains("0.3.0 will start instead"), "{}", messages[0]);
        assert_eq!(layout.read_active(), Some(portable::rollback("0.4.0", "0.3.0")));
        assert!(!layout.folder("0.4.0").exists(), "the failed version is removed");
    }

    #[test]
    fn a_failed_start_with_nothing_to_return_to_says_where_to_download() {
        let folder = Folder::new();
        let layout = folder.layout();
        folder.install("0.4.0");
        layout
            .write_active(&Active::trial("0.4.0", Some(&Active::confirmed("0.3.0"))))
            .unwrap();
        let (result, started, _) = run(&folder, &["0.4.0"]);
        assert!(result.unwrap_err().contains(RELEASES));
        assert_eq!(started, ["0.4.0"]);
        let error = start(
            &Layout::new(folder.0.join("missing")),
            |_: &str| -> io::Result<Fake> { unreachable!() },
            |_: &str| {},
            FAST,
        )
        .unwrap_err();
        assert!(error.contains("No complete copy"), "{error}");
    }

    #[test]
    fn a_missing_state_file_starts_the_newest_complete_version() {
        let folder = Folder::new();
        folder.install("0.3.0");
        folder.install("0.4.0");
        fs::remove_file(folder.layout().app("0.4.0")).unwrap();
        let (result, started, _) = run(&folder, &[]);
        assert_eq!((result, started), (Ok(()), vec!["0.3.0".into()]));
    }
}
