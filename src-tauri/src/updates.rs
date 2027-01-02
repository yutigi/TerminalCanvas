//! Automatic updates from the project's GitHub releases.
//!
//! A release build reads `latest.json` from the latest published GitHub release shortly after
//! startup and every 30 minutes while the app is running. The user can also check at once
//! from the Settings menu. Each `update` event carries the check's [`Status`], so the UI shows
//! checking, download progress, verification, and preparation as they happen, and the result.
//!
//! The publish workflow signs every package, and the updater accepts only packages signed by the
//! key in `tauri.conf.json` for the version the manifest names.
//!
//! An installed copy (the Windows NSIS install, a macOS `.app` bundle, a Linux AppImage or Debian
//! package) downloads and verifies the update in the background, then the UI offers to restart.
//! Restarting goes through the normal close handshake, so the workspace is saved and every
//! terminal is stopped first.
//!
//! The portable Windows folder (see [`crate::portable`]) reads its own manifest entry, the signed
//! portable zip. It extracts the verified app and hook into a new version folder beside the
//! running one, and at exit asks the folder's launcher to switch to it. Copies that cannot be
//! replaced in place, such as a read-only portable folder or the portable zip from before the
//! launcher, only link to the release page.
//!
//! Development, test, and E2E builds never contact the network.

use std::fs::File;
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime};

use base64::Engine;
use reqwest::{StatusCode, Url, header::LOCATION};
use serde::{Deserialize, Serialize};

use serde_json::{Value, json};
use tauri::utils::config::BundleType;
use tauri::{AppHandle, Manager};
use tauri_plugin_updater::{Update, UpdaterExt};
use tc_core::Platform as Os;

use crate::host::Host;
use crate::portable::Portable;

/// Release pages; the updater endpoint itself is in `tauri.conf.json`.
pub const RELEASES: &str = "https://github.com/yutigi/TerminalCanvas/releases";
/// Set to any value to turn off update checks.
pub const DISABLE_VARIABLE: &str = "TERMINAL_CANVAS_DISABLE_UPDATES";
/// The first check waits until startup work is done.
const FIRST_CHECK: Duration = Duration::from_secs(20);
const CHECK_INTERVAL: Duration = Duration::from_secs(30 * 60);
/// Wall time keeps counting through sleep. Wake periodically even if the window never lost focus.
const CLOCK_INTERVAL: Duration = Duration::from_secs(30);
const DEMO_LIMIT: usize = 2 * 1024 * 1024;
const CHECK_TIMEOUT: Duration = Duration::from_secs(30);
const DOWNLOAD_TIMEOUT: Duration = Duration::from_secs(15 * 60);

fn check_due(now: SystemTime, deadline: SystemTime) -> bool {
    // A clock adjustment can put the previous deadline more than one interval away.
    !deadline
        .duration_since(now)
        .is_ok_and(|wait| !wait.is_zero() && wait <= CHECK_INTERVAL)
}

/// How this copy of the app was installed, which decides whether an update can replace it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Package {
    /// The per-user NSIS install on Windows.
    WindowsInstaller,
    /// The portable Windows folder, started from its launcher.
    WindowsPortable,
    /// An `.app` bundle on macOS.
    MacBundle,
    /// A Linux AppImage.
    AppImage,
    /// The Linux Debian package. Installing asks for an administrator password.
    Debian,
    /// The portable Windows zip from before the launcher, a binary run from `target/`, or a
    /// package format we don't ship.
    Unpackaged,
}

impl Package {
    /// Identifies the running copy. `bundle` is the type the bundler recorded in the binary;
    /// copies outside a bundle (like the portable zip) have none. `portable` says whether the
    /// binary sits in a portable folder's version folder, beside its launcher.
    pub fn detect(os: Os, bundle: Option<BundleType>, exe: Option<&Path>, appimage: bool, portable: bool) -> Package {
        match (os, bundle) {
            (Os::Windows, Some(BundleType::Nsis)) => Package::WindowsInstaller,
            (Os::Windows, None) if portable => Package::WindowsPortable,
            // macOS binaries are never patched, so only the location identifies a bundle.
            (Os::MacOs, _) if exe.is_some_and(|exe| in_app_bundle(exe) && !translocated(exe)) => Package::MacBundle,
            (Os::Linux, Some(BundleType::AppImage)) if appimage => Package::AppImage,
            (Os::Linux, Some(BundleType::Deb)) => Package::Debian,
            _ => Package::Unpackaged,
        }
    }

    fn current(app: &AppHandle, portable: Option<&Portable>) -> Package {
        #[cfg(target_os = "linux")]
        let appimage = app.env().appimage.is_some();
        #[cfg(not(target_os = "linux"))]
        let appimage = {
            let _ = app;
            false
        };
        let exe = std::env::current_exe().ok();
        Package::detect(
            Os::current(),
            tauri::utils::platform::bundle_type(),
            exe.as_deref(),
            appimage,
            portable.is_some(),
        )
    }
}

/// `…/Name.app/Contents/MacOS/binary`
fn in_app_bundle(exe: &Path) -> bool {
    let folders: Vec<&Path> = exe.ancestors().skip(1).take(3).collect();
    matches!(folders.as_slice(), [macos, contents, app]
        if macos.file_name() == Some("MacOS".as_ref())
            && contents.file_name() == Some("Contents".as_ref())
            && app.extension() == Some("app".as_ref()))
}

/// Gatekeeper runs a quarantined app that was never moved (for example, opened straight from the
/// downloaded disk image) from a read-only copy, which an update can't replace.
fn translocated(exe: &Path) -> bool {
    exe.components().any(|part| part.as_os_str() == "AppTranslocation")
}

/// What the app does about updates.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Mode {
    /// No checks: development and test builds, or turned off with [`DISABLE_VARIABLE`].
    Off,
    /// Download the update and replace this copy.
    Install,
    /// Link to the release; this copy can't be replaced in place.
    Notify,
}

impl Mode {
    pub fn choose(release_build: bool, disabled: bool, package: Package) -> Mode {
        if !release_build || disabled {
            Mode::Off
        } else if package == Package::Unpackaged {
            Mode::Notify
        } else {
            Mode::Install
        }
    }
}

/// Why a copy with [`Mode::Off`] never checks, as the UI shows it.
pub fn off_reason(release_build: bool) -> &'static str {
    if release_build {
        "Update checks are turned off by TERMINAL_CANVAS_DISABLE_UPDATES."
    } else {
        "Development and test builds don't check for updates."
    }
}

/// Where the update check is, for the UI.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Status {
    /// This copy never checks, for the given reason.
    Off(&'static str),
    /// No check has finished yet.
    Idle,
    Checking,
    /// The last check found no newer release.
    UpToDate,
    /// `total` is the size the server reported, if any.
    Downloading {
        version: String,
        downloaded: u64,
        total: Option<u64>,
    },
    /// Checking the package's signature.
    Verifying {
        version: String,
    },
    /// Extracting the update into the portable folder.
    Preparing {
        version: String,
    },
    /// An update is on offer: see [`Offer`].
    Found,
    /// The last check or download failed; the message says why.
    Failed(String),
}

impl Status {
    pub fn json(&self) -> Value {
        match self {
            Status::Off(reason) => json!({ "state": "off", "message": reason }),
            Status::Idle => json!({ "state": "idle" }),
            Status::Checking => json!({ "state": "checking" }),
            Status::UpToDate => json!({ "state": "up-to-date" }),
            Status::Downloading {
                version,
                downloaded,
                total,
            } => json!({
                "state": "downloading",
                "version": version,
                "downloaded": downloaded,
                "total": total,
                "percent": percent(*downloaded, *total),
            }),
            Status::Verifying { version } => json!({ "state": "verifying", "version": version }),
            Status::Preparing { version } => json!({ "state": "preparing", "version": version }),
            Status::Found => json!({ "state": "found" }),
            Status::Failed(message) => json!({ "state": "failed", "message": message }),
        }
    }
}

/// The whole percent downloaded, when the size is known.
pub fn percent(downloaded: u64, total: Option<u64>) -> Option<u64> {
    total
        .filter(|total| *total > 0)
        .map(|total| downloaded.min(total) * 100 / total)
}

/// Counts downloaded bytes and says which chunks are worth an event: each new whole percent, or
/// each MiB when the server doesn't report the size.
#[derive(Debug, Default)]
struct Progress {
    downloaded: u64,
    reported: Option<u64>,
}

impl Progress {
    fn add(&mut self, chunk: usize, total: Option<u64>) -> bool {
        self.downloaded += chunk as u64;
        let mark = percent(self.downloaded, total).unwrap_or(self.downloaded >> 20);
        let report = self.reported != Some(mark);
        self.reported = Some(mark);
        report
    }
}

/// An update the UI offers.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Offer {
    pub version: String,
    pub notes: Option<String>,
    /// The release page.
    pub url: String,
    /// Whether the downloaded update can replace this copy, or the UI only links to it.
    pub installable: bool,
    announcements: Vec<Announcement>,
}

impl Offer {
    fn new(version: &str, notes: Option<String>, installable: bool) -> Offer {
        Offer {
            version: version.to_owned(),
            notes: notes.filter(|notes| !notes.trim().is_empty()),
            url: release_page(version),
            installable,
            announcements: Vec::new(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
struct Announcement {
    title: String,
    summary: String,
    caption: String,
    demo: String,
}

impl Announcement {
    fn valid(&self) -> bool {
        let extension = self
            .demo
            .strip_suffix(".gif")
            .or_else(|| self.demo.strip_suffix(".png"));
        extension.is_some_and(|slug| {
            !slug.is_empty()
                && slug.len() <= 64
                && slug
                    .bytes()
                    .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
        }) && !self.title.trim().is_empty()
            && self.title.len() <= 240
            && self.summary.len() <= 1500
            && self.caption.len() <= 500
    }
}

struct BundledDemo {
    file: &'static str,
    metadata: &'static str,
    bytes: &'static [u8],
}

const BUNDLED_DEMOS: &[BundledDemo] = include!(concat!(env!("OUT_DIR"), "/announcements.rs"));

fn bundled_announcements() -> Vec<Announcement> {
    BUNDLED_DEMOS
        .iter()
        .filter_map(|demo| {
            let mut metadata: Value = serde_json::from_str(demo.metadata).ok()?;
            metadata.as_object_mut()?.insert("demo".into(), json!(demo.file));
            let announcement = serde_json::from_value::<Announcement>(metadata).ok()?;
            announcement.valid().then_some(announcement)
        })
        .collect()
}

fn announcements(manifest: &Value) -> Vec<Announcement> {
    manifest["announcements"]
        .as_array()
        .into_iter()
        .flatten()
        .take(20)
        .filter_map(|entry| serde_json::from_value::<Announcement>(entry.clone()).ok())
        .filter(Announcement::valid)
        .collect()
}

/// The only redirect destinations used for GitHub release assets.
fn github_asset(url: &Url) -> bool {
    url.scheme() == "https"
        && url.port().is_none()
        && url.username().is_empty()
        && url.password().is_none()
        && matches!(
            url.host_str(),
            Some("github.com" | "release-assets.githubusercontent.com" | "objects.githubusercontent.com")
        )
}

fn demo_data_url(file: &str, bytes: &[u8]) -> Option<String> {
    if bytes.len() > DEMO_LIMIT {
        return None;
    }
    let mime = if file.ends_with(".gif") && (bytes.starts_with(b"GIF89a") || bytes.starts_with(b"GIF87a")) {
        "image/gif"
    } else if file.ends_with(".png") && bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        "image/png"
    } else {
        return None;
    };
    let base64 = base64::engine::general_purpose::STANDARD.encode(bytes);
    Some(format!("data:{mime};base64,{base64}"))
}

async fn demo_image(version: &str, file: &str) -> Option<String> {
    let mut url = Url::parse(&format!("{RELEASES}/download/v{version}/{file}")).ok()?;
    let client = crate::http::client().ok()?;
    for _ in 0..3 {
        if !github_asset(&url) {
            return None;
        }
        let response = client.get(url.clone()).send().await.ok()?;
        if response.status().is_redirection() {
            url = url.join(response.headers().get(LOCATION)?.to_str().ok()?).ok()?;
            continue;
        }
        if response.status() != StatusCode::OK {
            return None;
        }
        let bytes = crate::http::body(response, DEMO_LIMIT).await.ok()??;
        return demo_data_url(file, &bytes);
    }
    None
}

/// Releases are tagged `v<version>`.
pub fn release_page(version: &str) -> String {
    format!("{RELEASES}/tag/v{version}")
}

/// The renderer's `update` event: the running version, where the check is, and the update on
/// offer, if any.
pub fn event(current: &str, status: &Status, offer: Option<&Offer>) -> Value {
    json!({
        "type": "update",
        "current": current,
        "status": status.json(),
        "update": offer.map(|offer| json!({
            "version": offer.version,
            "notes": offer.notes,
            "url": offer.url,
            "installable": offer.installable,
            "announcements": offer.announcements,
        })),
    })
}

/// A verified update package.
type Downloaded = (Update, Arc<[u8]>);

/// A version extracted into the portable folder, and the folder's lock, held until exit.
struct Staged {
    version: String,
    lock: Arc<File>,
}

pub struct Updates {
    app: AppHandle,
    host: Arc<Host>,
    mode: Mode,
    current: String,
    status: Mutex<Status>,
    /// A check, with its download, is running.
    busy: AtomicBool,
    next_check: Mutex<SystemTime>,
    /// The portable folder this copy runs from.
    portable: Option<Portable>,
    offer: Mutex<Option<Offer>>,
    /// The verified package, kept until it is installed.
    package: Mutex<Option<Downloaded>>,
    /// The portable update, ready for the launcher.
    staged: Mutex<Option<Staged>>,
    /// Restart into the update when the app exits. On Windows the installer, or the portable
    /// folder's launcher, runs at exit.
    armed: AtomicBool,
    /// Whether this start was confirmed to the portable folder.
    confirmed: AtomicBool,
}

fn text(error: impl std::fmt::Display) -> String {
    error.to_string()
}

impl Updates {
    pub fn new(app: &AppHandle, host: Arc<Host>) -> Arc<Updates> {
        let portable = if cfg!(windows) {
            std::env::current_exe().ok().and_then(|exe| Portable::detect(&exe))
        } else {
            None
        };
        let package = Package::current(app, portable.as_ref());
        let release_build = !cfg!(any(debug_assertions, test, feature = "e2e"));
        let disabled = std::env::var_os(DISABLE_VARIABLE).is_some();
        let mode = Mode::choose(release_build, disabled, package);
        let status = match mode {
            Mode::Off => Status::Off(off_reason(release_build)),
            _ => Status::Idle,
        };
        Arc::new(Updates {
            app: app.clone(),
            host,
            mode,
            current: app.package_info().version.to_string(),
            status: Mutex::new(status),
            busy: AtomicBool::new(false),
            next_check: Mutex::new(SystemTime::now() + FIRST_CHECK),
            portable: portable.filter(|_| package == Package::WindowsPortable),
            offer: Mutex::new(None),
            package: Mutex::new(None),
            staged: Mutex::new(None),
            armed: AtomicBool::new(false),
            confirmed: AtomicBool::new(false),
        })
    }

    pub fn event(&self) -> Value {
        let status = self.status.lock().unwrap_or_else(|e| e.into_inner()).clone();
        event(
            &self.current,
            &status,
            self.offer.lock().unwrap_or_else(|e| e.into_inner()).as_ref(),
        )
    }

    pub fn whats_new(&self) -> Value {
        json!({ "version": self.current, "announcements": bundled_announcements() })
    }

    /// Records where the check is and tells the renderer.
    fn set(&self, status: Status) {
        *self.status.lock().unwrap_or_else(|e| e.into_inner()) = status;
        self.host.emit(self.event());
    }

    fn offered_version(&self) -> Option<String> {
        self.offer
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .as_ref()
            .map(|offer| offer.version.clone())
    }

    fn package(&self) -> Option<Downloaded> {
        self.package.lock().unwrap_or_else(|e| e.into_inner()).clone()
    }

    fn armed(&self) -> bool {
        self.armed.load(Ordering::SeqCst)
    }

    fn staged(&self) -> Option<String> {
        self.staged
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .as_ref()
            .map(|staged| staged.version.clone())
    }

    /// The window has loaded the workspace: a portable copy tells its launcher that this version
    /// starts, so it is kept rather than rolled back. This happens even with update checks off.
    pub fn started(&self) {
        let Some(portable) = self.portable.clone() else {
            return;
        };
        if self.confirmed.swap(true, Ordering::SeqCst) {
            return;
        }
        tauri::async_runtime::spawn_blocking(move || {
            if let Err(error) = portable.confirm_start() {
                eprintln!(
                    "Could not record a successful start in {}: {error}",
                    portable.layout.root().display()
                );
            }
        });
    }

    /// Checks in the background until a restart into an update is armed.
    pub fn start(self: &Arc<Self>) {
        if self.mode == Mode::Off {
            return;
        }
        let updates = Arc::clone(self);
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(FIRST_CHECK).await;
            // Offline, rate-limited, or no release with a manifest yet: try again later.
            while !updates.armed() {
                updates.check_if_due();
                tokio::time::sleep(CLOCK_INTERVAL).await;
            }
        });
    }

    /// Window activation and the timer share the same cooldown.
    pub fn check_if_due(self: &Arc<Self>) {
        self.spawn_check(false);
    }

    /// Reports results asynchronously. Manual checks bypass the cooldown.
    pub fn check_now(self: &Arc<Self>) -> Value {
        self.spawn_check(true);
        self.event()
    }

    fn spawn_check(self: &Arc<Self>, manual: bool) {
        if self.mode == Mode::Off || self.armed() {
            return;
        }
        {
            let mut next = self.next_check.lock().unwrap_or_else(|e| e.into_inner());
            let now = SystemTime::now();
            if !manual && !check_due(now, *next) {
                return;
            }
            if self.busy.swap(true, Ordering::SeqCst) {
                return;
            }
            // Installation may have finished while we waited for the lock.
            if self.armed() {
                self.busy.store(false, Ordering::SeqCst);
                return;
            }
            *next = now + CHECK_INTERVAL;
        }
        self.set(Status::Checking);
        let updates = Arc::clone(self);
        tauri::async_runtime::spawn(async move {
            let result = updates.check().await;
            if let Err(error) = &result {
                eprintln!("{error}");
            }
            let status = if updates.offered_version().is_some() {
                Status::Found
            } else {
                match result {
                    Ok(()) => Status::UpToDate,
                    Err(error) => Status::Failed(error),
                }
            };
            updates.set(status);
            updates.busy.store(false, Ordering::SeqCst);
        });
    }

    /// Downloads and verifies an installable update before replacing the current offer.
    async fn check(&self) -> Result<(), String> {
        let checking = |error: tauri_plugin_updater::Error| format!("Could not check for updates: {error}");
        let mut builder = self.app.updater_builder().timeout(CHECK_TIMEOUT);
        if self.portable.is_some() {
            builder = builder.target(tc_core::portable::UPDATER_TARGET);
        }
        if let Some(offered) = self.offered_version() {
            builder = builder.version_comparator(move |current, release| {
                let minimum = offered.parse().map_or(current.clone(), |offered| current.max(offered));
                release.version > minimum
            });
        }
        let Some(mut update) = builder.build().map_err(checking)?.check().await.map_err(checking)? else {
            return Ok(());
        };
        // A version that failed to start in this portable folder is only linked to.
        let failed = self
            .portable
            .as_ref()
            .is_some_and(|portable| portable.failed(&update.version));
        let mut installable = self.mode == Mode::Install && !failed;
        if installable {
            update.timeout = Some(DOWNLOAD_TIMEOUT);
            let version = update.version.clone();
            self.set(Status::Downloading {
                version: version.clone(),
                downloaded: 0,
                total: None,
            });
            let mut progress = Progress::default();
            // `download` verifies the signature and the signed version before returning.
            let bytes = update
                .download(
                    |chunk, total| {
                        if progress.add(chunk, total) {
                            self.set(Status::Downloading {
                                version: version.clone(),
                                downloaded: progress.downloaded,
                                total,
                            });
                        }
                    },
                    || {
                        self.set(Status::Verifying {
                            version: version.clone(),
                        })
                    },
                )
                .await
                .map_err(|error| format!("Could not download Terminal Canvas {version}: {error}"))?;
            match self.portable.clone() {
                Some(portable) => {
                    self.set(Status::Preparing {
                        version: version.clone(),
                    });
                    let lock = self
                        .staged
                        .lock()
                        .unwrap_or_else(|e| e.into_inner())
                        .as_ref()
                        .map(|staged| (staged.version.clone(), Arc::clone(&staged.lock)));
                    let staged = tauri::async_runtime::spawn_blocking(move || {
                        let lock = match lock {
                            Some((previous, lock)) => {
                                crate::portable::stage(&portable.layout, &version, &bytes)?;
                                if let Err(error) = portable.layout.remove(&previous) {
                                    eprintln!("Could not remove the superseded portable update {previous}: {error}");
                                }
                                Ok(lock)
                            }
                            None => portable.stage(&version, &bytes).map(Arc::new),
                        }?;
                        Ok::<_, String>(Staged { version, lock })
                    })
                    .await
                    .map_err(text)?;
                    match staged {
                        Ok(staged) => *self.staged.lock().unwrap_or_else(|e| e.into_inner()) = Some(staged),
                        Err(error) if self.staged().is_some() => return Err(error),
                        Err(error) => {
                            eprintln!(
                                "Could not prepare the update in this folder; offering its release page: {error}"
                            );
                            installable = false;
                        }
                    }
                }
                None => {
                    *self.package.lock().unwrap_or_else(|e| e.into_inner()) = Some((update.clone(), Arc::from(bytes)));
                }
            }
        }
        let mut offer = Offer::new(&update.version, update.body, installable);
        offer.announcements = announcements(&update.raw_json);
        *self.offer.lock().unwrap_or_else(|e| e.into_inner()) = Some(offer);
        Ok(())
    }

    /// Load only bundled demos or media named by the update currently on offer.
    pub async fn demo(&self, version: &str, file: &str) -> Result<String, String> {
        if version == self.current {
            return BUNDLED_DEMOS
                .iter()
                .find(|demo| demo.file == file)
                .and_then(|demo| demo_data_url(demo.file, demo.bytes))
                .ok_or_else(|| "This bundled demo is unavailable.".into());
        }
        let offered = self
            .offer
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .as_ref()
            .is_some_and(|offer| {
                offer.version == version && offer.announcements.iter().any(|entry| entry.demo == file)
            });
        if !offered {
            return Err("This update demo is unavailable.".into());
        }
        demo_image(version, file)
            .await
            .ok_or_else(|| "Could not load the demo. You can find it on the release page.".into())
    }

    /// The renderer's `update-install`, after the user agreed to restart. The renderer closes
    /// the app next; [`exit`] then restarts into the update.
    ///
    /// macOS and Linux replace the app on disk now, so a failure is reported while the app is
    /// still open. The running copy keeps working until the restart. Windows can't replace the
    /// running executable, so its installer, or the portable folder's launcher, starts at exit.
    pub async fn install(&self, version: &str) -> Result<Value, String> {
        if self.busy.swap(true, Ordering::SeqCst) {
            return Err("Terminal Canvas is checking for a newer update. Try again once it finishes.".into());
        }
        let result = self.install_offer(version).await;
        self.busy.store(false, Ordering::SeqCst);
        result
    }

    async fn install_offer(&self, version: &str) -> Result<Value, String> {
        let ready = self
            .offer
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .as_ref()
            .is_some_and(|offer| offer.installable && offer.version == version);
        if !ready {
            return Err("The available update changed. Review it again before restarting.".into());
        }
        if self.armed() {
            return Ok(json!({ "ok": true }));
        }
        if let Some(portable) = &self.portable {
            let version = self.staged().ok_or("No downloaded update is ready to install.")?;
            if !portable.ready(&version) {
                return Err(format!(
                    "Terminal Canvas {version} is no longer complete in {}. Download it from {}.",
                    portable.layout.root().display(),
                    release_page(&version)
                ));
            }
            self.armed.store(true, Ordering::SeqCst);
            return Ok(json!({ "ok": true }));
        }
        let (update, bytes) = self.package().ok_or("No downloaded update is ready to install.")?;
        if !cfg!(windows) {
            tauri::async_runtime::spawn_blocking(move || update.install(&bytes))
                .await
                .map_err(text)?
                .map_err(|error| format!("Could not install the update: {error}"))?;
        }
        self.armed.store(true, Ordering::SeqCst);
        Ok(json!({ "ok": true }))
    }
}

/// Finishes app exit once the host has saved and stopped everything, restarting into an update
/// the user accepted. Windows restarts from the installer [`apply_at_exit`] starts.
pub fn exit(app: &AppHandle) {
    let armed = app.try_state::<Arc<Updates>>().is_some_and(|updates| updates.armed());
    if armed && !cfg!(windows) {
        app.request_restart();
    } else {
        app.exit(0);
    }
}

/// `RunEvent::Exit`: on Windows, starts the installer of an accepted update. The installer
/// replaces the app once this process ends, then starts it again. A portable copy starts its
/// launcher instead, which waits for this process to end, switches to the staged version, and
/// starts it.
pub fn apply_at_exit(app: &AppHandle) {
    if !cfg!(windows) {
        return;
    }
    let Some(updates) = app.try_state::<Arc<Updates>>() else {
        return;
    };
    if !updates.armed() {
        return;
    }
    if let (Some(portable), Some(version)) = (&updates.portable, updates.staged()) {
        if let Err(error) = portable.hand_over(&version) {
            eprintln!("Could not start the launcher to apply the update: {error}");
        }
        return;
    }
    if let Some((update, bytes)) = updates.package() {
        // Exits the process once the installer has started.
        if let Err(error) = update.install(&bytes) {
            eprintln!("Could not start the update installer: {error}");
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    #[test]
    fn update_checks_wait_for_the_deadline_even_when_the_window_regains_focus() {
        let now = SystemTime::UNIX_EPOCH + CHECK_INTERVAL;
        assert!(!check_due(now, now + FIRST_CHECK));
        assert!(!check_due(now, now + CHECK_INTERVAL));
        assert!(check_due(now + CHECK_INTERVAL, now + CHECK_INTERVAL));
        assert!(check_due(now + 10 * CHECK_INTERVAL, now + FIRST_CHECK));
        assert!(check_due(now, now + 2 * CHECK_INTERVAL));
    }

    #[test]
    fn announcement_media_uses_only_release_files_and_github_asset_hosts() {
        let entry = |demo| {
            json!({
                "title": "Preview files",
                "summary": "Click a path.",
                "caption": "Clicking a PNG path.",
                "demo": demo
            })
        };
        let manifest = json!({
            "announcements": [
                entry("previews.gif"), entry("../elsewhere.gif"), entry("https://host/image.png"), entry("file.svg"),
                entry("charts.png"), {"broken": true}
            ]
        });
        let offers = announcements(&manifest);
        assert_eq!(
            offers.iter().map(|entry| entry.demo.as_str()).collect::<Vec<_>>(),
            ["previews.gif", "charts.png"]
        );
        assert!(github_asset(
            &Url::parse("https://release-assets.githubusercontent.com/demo").unwrap()
        ));
        assert!(!github_asset(&Url::parse("http://github.com/demo").unwrap()));
        assert!(!github_asset(
            &Url::parse("https://github.com.example.org/demo").unwrap()
        ));
        assert!(!github_asset(&Url::parse("https://github.com:9443/demo").unwrap()));
    }

    #[test]
    fn only_bundled_copies_install_updates() {
        let bundle_exe = PathBuf::from("/Applications/Terminal Canvas.app/Contents/MacOS/terminal-canvas");
        let translocated_exe = PathBuf::from(
            "/private/var/folders/x/T/AppTranslocation/1234/d/Terminal Canvas.app/Contents/MacOS/terminal-canvas",
        );
        let target_exe = PathBuf::from("/work/target/release/terminal-canvas");
        let cases = [
            (
                Os::Windows,
                Some(BundleType::Nsis),
                None,
                false,
                false,
                Package::WindowsInstaller,
            ),
            // The portable zip carries the binary from before the bundler patched it, in a
            // version folder beside the launcher.
            (Os::Windows, None, None, false, true, Package::WindowsPortable),
            // The portable zip from before the launcher: the app and hook at the top.
            (Os::Windows, None, None, false, false, Package::Unpackaged),
            (
                Os::Windows,
                Some(BundleType::Msi),
                None,
                false,
                false,
                Package::Unpackaged,
            ),
            (Os::MacOs, None, Some(&bundle_exe), false, false, Package::MacBundle),
            (Os::MacOs, None, Some(&target_exe), false, false, Package::Unpackaged),
            (
                Os::MacOs,
                None,
                Some(&translocated_exe),
                false,
                false,
                Package::Unpackaged,
            ),
            (
                Os::Linux,
                Some(BundleType::AppImage),
                None,
                true,
                false,
                Package::AppImage,
            ),
            // A binary extracted from an AppImage can't replace the AppImage.
            (
                Os::Linux,
                Some(BundleType::AppImage),
                None,
                false,
                false,
                Package::Unpackaged,
            ),
            (Os::Linux, Some(BundleType::Deb), None, false, false, Package::Debian),
            (
                Os::Linux,
                Some(BundleType::Rpm),
                None,
                false,
                false,
                Package::Unpackaged,
            ),
            (Os::Linux, None, None, false, false, Package::Unpackaged),
            (Os::Linux, None, None, false, true, Package::Unpackaged),
        ];
        for (os, bundle, exe, appimage, portable, expected) in cases {
            assert_eq!(
                Package::detect(os, bundle.clone(), exe.map(PathBuf::as_path), appimage, portable),
                expected,
                "{os:?} {bundle:?} {exe:?} {portable}"
            );
        }
    }

    #[test]
    fn app_bundles_are_recognized_by_their_layout() {
        assert!(in_app_bundle(Path::new(
            "/A/Terminal Canvas.app/Contents/MacOS/Terminal Canvas"
        )));
        assert!(!in_app_bundle(Path::new(
            "/A/Terminal Canvas/Contents/MacOS/Terminal Canvas"
        )));
        assert!(!in_app_bundle(Path::new(
            "/A/Terminal Canvas.app/MacOS/Terminal Canvas"
        )));
        assert!(!in_app_bundle(Path::new("terminal-canvas")));
    }

    #[test]
    fn development_builds_and_opted_out_users_never_check() {
        assert_eq!(Mode::choose(false, false, Package::WindowsInstaller), Mode::Off);
        assert_eq!(Mode::choose(true, true, Package::MacBundle), Mode::Off);
        assert_eq!(Mode::choose(true, false, Package::AppImage), Mode::Install);
        assert_eq!(Mode::choose(true, false, Package::Debian), Mode::Install);
        assert_eq!(Mode::choose(true, false, Package::WindowsPortable), Mode::Install);
        assert_eq!(Mode::choose(false, false, Package::WindowsPortable), Mode::Off);
        assert_eq!(Mode::choose(true, false, Package::Unpackaged), Mode::Notify);
    }

    #[test]
    fn the_event_names_the_running_version_and_the_offer() {
        assert_eq!(
            event("0.1.0", &Status::Idle, None),
            json!({ "type": "update", "current": "0.1.0", "status": { "state": "idle" }, "update": null })
        );
        let offer = Offer::new("0.2.0", Some("  ".into()), false);
        assert_eq!(
            event("0.1.0", &Status::Found, Some(&offer)),
            json!({
                "type": "update",
                "current": "0.1.0",
                "status": { "state": "found" },
                "update": {
                    "version": "0.2.0",
                    "notes": null,
                    "url": "https://github.com/yutigi/TerminalCanvas/releases/tag/v0.2.0",
                    "installable": false,
                    "announcements": [],
                },
            })
        );
        let offer = Offer::new("0.2.0", Some("Fixes".into()), true);
        let found = event("0.1.0", &Status::Found, Some(&offer));
        assert_eq!(found["update"]["installable"], true);
        assert_eq!(found["update"]["notes"], "Fixes");
    }

    #[test]
    fn the_status_reports_each_step_and_the_download_percentage() {
        let downloading = |downloaded, total| Status::Downloading {
            version: "0.2.0".into(),
            downloaded,
            total,
        };
        assert_eq!(
            downloading(512, Some(2048)).json(),
            json!({ "state": "downloading", "version": "0.2.0", "downloaded": 512, "total": 2048, "percent": 25 })
        );
        // Without a reported size there is no percentage, only the bytes so far.
        assert_eq!(downloading(512, None).json()["percent"], Value::Null);
        assert_eq!(downloading(512, Some(0)).json()["percent"], Value::Null);
        assert_eq!(downloading(4096, Some(2048)).json()["percent"], 100);
        assert_eq!(
            Status::Verifying {
                version: "0.2.0".into()
            }
            .json(),
            json!({ "state": "verifying", "version": "0.2.0" })
        );
        assert_eq!(
            Status::Preparing {
                version: "0.2.0".into()
            }
            .json(),
            json!({ "state": "preparing", "version": "0.2.0" })
        );
        assert_eq!(Status::UpToDate.json(), json!({ "state": "up-to-date" }));
        assert_eq!(Status::Checking.json(), json!({ "state": "checking" }));
        assert_eq!(
            Status::Failed("Could not check for updates: offline".into()).json(),
            json!({ "state": "failed", "message": "Could not check for updates: offline" })
        );
        assert_eq!(
            Status::Off(off_reason(false)).json(),
            json!({ "state": "off", "message": "Development and test builds don't check for updates." })
        );
        assert!(off_reason(true).contains(DISABLE_VARIABLE));
    }

    #[test]
    fn download_progress_is_reported_once_per_percent_or_mebibyte() {
        let mut progress = Progress::default();
        let total = Some(1000);
        assert!(progress.add(5, total), "the first chunk is reported");
        assert!(!progress.add(4, total), "still 0%");
        assert!(progress.add(1, total), "1%");
        assert!(!progress.add(9, total));
        assert!(progress.add(981, total), "100%");
        assert_eq!(progress.downloaded, 1000);

        let mut progress = Progress::default();
        assert!(progress.add(1000, None));
        assert!(!progress.add((1 << 20) - 1001, None), "under one MiB");
        assert!(progress.add(1, None), "one MiB");
        assert!(!progress.add(1000, None));
    }

    #[test]
    fn the_configuration_checks_signed_releases_over_https() {
        let config: Value = serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        let updater: tauri_plugin_updater::Config =
            serde_json::from_value(config["plugins"]["updater"].clone()).unwrap();
        assert!(updater.require_signed_version);
        assert!(!updater.allow_downgrades);
        assert!(!updater.dangerous_insecure_transport_protocol);
        assert_eq!(
            updater.endpoints.iter().map(|url| url.as_str()).collect::<Vec<_>>(),
            [format!("{RELEASES}/latest/download/latest.json")]
        );
        // A minisign public key, base64-encoded with its comment line.
        use base64::Engine;
        let key = base64::engine::general_purpose::STANDARD
            .decode(&updater.pubkey)
            .expect("base64 public key");
        let key = String::from_utf8(key).unwrap();
        assert!(key.starts_with("untrusted comment: minisign public key"), "{key}");
        // The version comes from Cargo.toml, so a release tag needs one change.
        assert!(config.get("version").is_none());
    }

    #[test]
    fn the_app_reads_the_manifest_the_release_task_writes() {
        // `cargo xtask release` must produce exactly this file for the same inputs.
        let release: tauri_plugin_updater::RemoteRelease =
            serde_json::from_str(include_str!("../../xtask/tests/fixtures/latest.json")).unwrap();
        assert_eq!(release.version.to_string(), "9.9.9");
        assert!(release.pub_date.is_some());
        // Bundled copies look up `<os>-<arch>-<bundle type>`; the others `<os>-<arch>`. The
        // portable folder names its own target.
        for target in [
            "windows-x86_64-nsis",
            tc_core::portable::UPDATER_TARGET,
            "windows-x86_64",
            "darwin-aarch64-app",
            "darwin-x86_64-app",
            "linux-x86_64-appimage",
            "linux-x86_64-deb",
            "linux-x86_64",
        ] {
            let url = release.download_url(target).unwrap();
            assert!(
                url.as_str()
                    .starts_with("https://github.com/o/r/releases/download/v9.9.9/")
            );
            assert!(!release.signature(target).unwrap().is_empty());
        }
    }
}
