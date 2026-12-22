//! The native pages behind website cards on Windows: one WebView2 controller per open card.
//!
//! They are created with WebView2's own API instead of Tauri's child webviews. Tauri would inject
//! its IPC into every page and needs its `unstable` feature, which also changes how the main
//! webview is hosted. A page here has no message channel to the app at all.
//!
//! - All pages share one profile in their own data folder and browser process, so they never touch
//!   the app's profile. It keeps cookies until the user signs out (see `website_profile`).
//! - Each page sits in its own child window above the main webview. The renderer decides when a
//!   page may be live; otherwise its card shows a picture taken with `CapturePreview`.
//! - Everything runs on the main thread. WebView2 can call a handler while one of its methods is
//!   still running, so the state is never borrowed across a WebView2 call.
#![allow(unsafe_code)]

use std::cell::RefCell;
use std::collections::HashMap;
use std::sync::Arc;

use base64::Engine;
use serde_json::{Value, json};
use tauri::{AppHandle, Manager};
use tc_core::websites::{is_web_url, may_open};
use webview2_com::Microsoft::Web::WebView2::Win32::*;
use webview2_com::{
    AcceleratorKeyPressedEventHandler, CapturePreviewCompletedHandler, CoreWebView2EnvironmentOptions,
    CreateCoreWebView2ControllerCompletedHandler, CreateCoreWebView2EnvironmentCompletedHandler,
    DocumentTitleChangedEventHandler, DownloadStartingEventHandler, FocusChangedEventHandler,
    HistoryChangedEventHandler, LaunchingExternalUriSchemeEventHandler, MoveFocusRequestedEventHandler,
    NavigationCompletedEventHandler, NavigationStartingEventHandler, NewWindowRequestedEventHandler,
    PermissionRequestedEventHandler, ProcessFailedEventHandler, ScreenCaptureStartingEventHandler,
    ServerCertificateErrorDetectedEventHandler, SourceChangedEventHandler, take_pwstr,
};
use windows::Win32::Foundation::{HWND, RECT};
use windows::Win32::System::Com::{IStream, STATFLAG_NONAME, STATSTG, STREAM_SEEK_SET};
use windows::Win32::UI::Input::KeyboardAndMouse::{GetKeyState, VIRTUAL_KEY, VK_CONTROL, VK_MENU, VK_SHIFT};
use windows::Win32::UI::Shell::SHCreateMemStream;
use windows::Win32::UI::WindowsAndMessaging::{
    CreateWindowExW, DestroyWindow, HWND_TOP, SW_HIDE, SWP_NOACTIVATE, SWP_NOSIZE, SWP_NOZORDER, SWP_SHOWWINDOW,
    SetWindowPos, ShowWindow, WINDOW_EX_STYLE, WS_CHILD, WS_CLIPCHILDREN, WS_CLIPSIBLINGS,
};
use windows::core::{BOOL, HSTRING, Interface, PCWSTR, PWSTR, w};

use crate::host::Host;
use crate::website_profile;
use crate::websites::{Command, DEVTOOLS_KEY, Layout, View, shortcut};

/// Parks a page outside the window while its last picture is taken.
const OFFSCREEN: i32 = -32_000;
/// The largest picture sent to the renderer.
const SNAPSHOT_MAX: usize = 8 * 1024 * 1024;

struct Site {
    /// Tells a page from an earlier one with the same card ID.
    serial: u64,
    window: HWND,
    /// Set once the controller was requested, so another start does not create it twice.
    creating: bool,
    controller: Option<ICoreWebView2Controller>,
    url: String,
    view: Option<View>,
    shown: bool,
    zoom: f64,
    focused: bool,
    /// Counts show and hide requests, so a finished picture never hides a page shown again.
    epoch: u64,
}

/// Waits for the shared environment, or the reason there is none.
pub type Ready = Box<dyn FnOnce(Result<ICoreWebView2Environment, String>)>;

struct Views {
    app: AppHandle,
    environment: Option<ICoreWebView2Environment>,
    creating: bool,
    waiting: Vec<Ready>,
    sites: HashMap<String, Site>,
    seq: u64,
    serial: u64,
}

thread_local! {
    static VIEWS: RefCell<Option<Views>> = const { RefCell::new(None) };
}

fn with<R>(task: impl FnOnce(&mut Views) -> R) -> Option<R> {
    VIEWS.with_borrow_mut(|views| views.as_mut().map(task))
}

/// Runs `task` on the page `serial` of card `id`, if it is still open.
fn with_site<R>(id: &str, serial: u64, task: impl FnOnce(&mut Site) -> R) -> Option<R> {
    with(|views| views.sites.get_mut(id).filter(|site| site.serial == serial).map(task)).flatten()
}

fn emit(id: &str, mut event: Value) {
    let Some(host) = with(|views| Arc::clone(&views.app.state::<Arc<Host>>())) else {
        return;
    };
    event["type"] = json!("website");
    event["id"] = json!(id);
    host.emit(event);
}

/// Reports a page that could not open or stopped working, and closes it.
fn fail(id: &str, serial: u64, message: &str) {
    let site = with(|views| {
        let current = views.sites.get(id).is_some_and(|site| site.serial == serial);
        current.then(|| views.sites.remove(id)).flatten()
    })
    .flatten();
    if let Some(site) = site {
        close(site);
        emit(id, json!({ "failed": message }));
    }
}

fn close(site: Site) {
    // SAFETY: main thread; the window belongs to this page and is destroyed once.
    unsafe {
        if let Some(controller) = &site.controller {
            let _ = controller.Close();
        }
        let _ = DestroyWindow(site.window);
    }
    if site.focused {
        focus_app();
    }
}

/// Returns the keyboard to the canvas. Posted, because Tauri may be handling another event now.
fn focus_app() {
    let Some(window) = with(|views| views.app.get_webview_window("main")).flatten() else {
        return;
    };
    tauri::async_runtime::spawn(async move {
        let webview: &tauri::Webview = window.as_ref();
        let _ = webview.set_focus();
    });
}

pub fn reset() {
    let sites = with(|views| {
        views.seq = 0;
        std::mem::take(&mut views.sites)
    });
    for site in sites.into_iter().flat_map(HashMap::into_values) {
        close(site);
    }
}

/// Native popups such as drop-down lists follow the page when the window moves.
pub fn moved() {
    let controllers: Vec<_> = with(|views| {
        views
            .sites
            .values()
            .filter_map(|site| site.controller.clone())
            .collect()
    })
    .unwrap_or_default();
    for controller in controllers {
        // SAFETY: main thread, live controller.
        let _ = unsafe { controller.NotifyParentWindowPositionChanged() };
    }
}

/// Pages that exist now, for the end-to-end tests.
#[cfg(feature = "e2e")]
pub fn count() -> usize {
    with(|views| views.sites.len()).unwrap_or_default()
}

fn ensure(app: &AppHandle) {
    VIEWS.with_borrow_mut(|views| {
        views.get_or_insert_with(|| Views {
            app: app.clone(),
            environment: None,
            creating: false,
            waiting: Vec::new(),
            sites: HashMap::new(),
            seq: 0,
            serial: 0,
        });
    });
}

/// Passes the environment every page shares to `ready`, creating it first if needed.
pub fn environment(app: &AppHandle, ready: Ready) {
    ensure(app);
    if let Some(environment) = with(|views| views.environment.clone()).flatten() {
        return ready(Ok(environment));
    }
    let start = with(|views| {
        views.waiting.push(ready);
        !std::mem::replace(&mut views.creating, true)
    });
    if start == Some(true) {
        start_pages(app);
    }
}

pub fn sync(app: &AppHandle, layout: Layout) {
    ensure(app);
    let closed = with(|views| {
        if layout.seq <= views.seq {
            return None;
        }
        views.seq = layout.seq;
        let gone: Vec<String> = views
            .sites
            .keys()
            .filter(|id| !layout.pages.iter().any(|page| page.id == **id))
            .cloned()
            .collect();
        Some(gone.iter().filter_map(|id| views.sites.remove(id)).collect::<Vec<_>>())
    })
    .flatten();
    let Some(closed) = closed else { return };
    closed.into_iter().for_each(close);
    for page in layout.pages {
        let known = with(|views| {
            views.sites.get_mut(&page.id).map(|site| {
                site.view = page.view;
                site.serial
            })
        })
        .flatten();
        match known {
            Some(serial) => place(&page.id, serial),
            None => open(app, page.id, page.url, page.view),
        }
    }
}

fn open(app: &AppHandle, id: String, url: String, view: Option<View>) {
    let Some(parent) = app.get_webview_window("main").and_then(|window| window.hwnd().ok()) else {
        return;
    };
    // SAFETY: main thread; a plain child window of the main window.
    let window = unsafe {
        CreateWindowExW(
            WINDOW_EX_STYLE::default(),
            w!("STATIC"),
            PCWSTR::null(),
            WS_CHILD | WS_CLIPCHILDREN | WS_CLIPSIBLINGS,
            OFFSCREEN,
            0,
            1,
            1,
            Some(parent),
            None,
            None,
            None,
        )
    };
    let window = match window {
        Ok(window) => window,
        Err(error) => return emit(&id, json!({ "failed": error.message() })),
    };
    let start = with(|views| {
        views.serial += 1;
        let site = Site {
            serial: views.serial,
            window,
            creating: false,
            controller: None,
            url,
            view,
            shown: false,
            zoom: 0.0,
            focused: false,
            epoch: 0,
        };
        views.sites.insert(id, site);
        // While the environment is being created, the page waits for it.
        views.environment.is_some() || !std::mem::replace(&mut views.creating, true)
    });
    if start == Some(true) {
        start_pages(app);
    }
}

/// Creates the shared environment if there is none, then a controller for each page without one.
fn start_pages(app: &AppHandle) {
    let ready = with(|views| {
        let environment = views.environment.clone()?;
        let waiting: Vec<(String, u64, HWND)> = views
            .sites
            .iter_mut()
            .filter(|(_, site)| !site.creating)
            .map(|(id, site)| {
                site.creating = true;
                (id.clone(), site.serial, site.window)
            })
            .collect();
        Some((environment, waiting))
    })
    .flatten();
    let Some((environment, waiting)) = ready else {
        if let Err(error) = create_environment(app) {
            environment_failed(&error.message());
        }
        return;
    };
    for (id, serial, window) in waiting {
        if let Err(error) = create_controller(&environment, id.clone(), serial, window) {
            fail(&id, serial, &error.message());
        }
    }
}

fn environment_failed(message: &str) {
    let waiting = with(|views| {
        views.creating = false;
        let ready = std::mem::take(&mut views.waiting);
        let waiting = views.sites.iter().filter(|(_, site)| !site.creating);
        let waiting: Vec<_> = waiting.map(|(id, site)| (id.clone(), site.serial)).collect();
        (ready, waiting)
    });
    let Some((ready, waiting)) = waiting else { return };
    for ready in ready {
        ready(Err(message.to_owned()));
    }
    for (id, serial) in waiting {
        fail(&id, serial, message);
    }
}

fn create_environment(app: &AppHandle) -> windows::core::Result<()> {
    let folder = HSTRING::from(app.state::<Arc<Host>>().website_folder().as_os_str());
    let options = CoreWebView2EnvironmentOptions::default();
    // Drops Edge's selection toolbar and PDF overlay. SmartScreen stays on, unlike in the app's own webview.
    let arguments = String::from("--disable-features=msWebOOUI,msPdfOOUI");
    #[cfg(feature = "e2e")]
    let arguments = match std::env::var("TC_E2E_WEBSITE_CDP_PORT")
        .unwrap_or_default()
        .parse::<u16>()
    {
        Ok(port) => format!("{arguments} --remote-debugging-port={port}"),
        Err(_) => arguments,
    };
    let handle = app.clone();
    // SAFETY: main thread; the handler runs once, on this thread.
    unsafe {
        options.set_additional_browser_arguments(arguments);
        // Only `website_profile` adds one: the copy of 1Password the user asked for.
        options.set_are_browser_extensions_enabled(true);
        CreateCoreWebView2EnvironmentWithOptions(
            PCWSTR::null(),
            &folder,
            &ICoreWebView2EnvironmentOptions::from(options),
            &CreateCoreWebView2EnvironmentCompletedHandler::create(Box::new(move |result, environment| {
                match (result, environment) {
                    (Ok(()), Some(environment)) => {
                        let ready = with(|views| {
                            views.creating = false;
                            views.environment = Some(environment.clone());
                            std::mem::take(&mut views.waiting)
                        });
                        for ready in ready.into_iter().flatten() {
                            ready(Ok(environment.clone()));
                        }
                        start_pages(&handle);
                    }
                    (Err(error), _) => environment_failed(&error.message()),
                    _ => environment_failed("WebView2 is unavailable."),
                }
                Ok(())
            })),
        )
    }
}

fn create_controller(
    environment: &ICoreWebView2Environment,
    id: String,
    serial: u64,
    window: HWND,
) -> windows::core::Result<()> {
    // SAFETY: main thread; `window` is live now, and a page closed meanwhile is detected by serial.
    unsafe {
        environment.CreateCoreWebView2Controller(
            window,
            &CreateCoreWebView2ControllerCompletedHandler::create(Box::new(move |result, controller| {
                let controller = match (result, controller) {
                    (Ok(()), Some(controller)) => controller,
                    (Err(error), _) => {
                        fail(&id, serial, &error.message());
                        return Ok(());
                    }
                    _ => {
                        fail(&id, serial, "The website view could not be created.");
                        return Ok(());
                    }
                };
                let url = with_site(&id, serial, |site| {
                    site.controller = Some(controller.clone());
                    site.url.clone()
                });
                let Some(url) = url else {
                    // The card was closed while its page was being created.
                    let _ = controller.Close();
                    return Ok(());
                };
                let opened = configure(&id, serial, &controller).and_then(|core| {
                    controller.SetIsVisible(false)?;
                    place(&id, serial);
                    core.Navigate(&HSTRING::from(url))
                });
                if let Err(error) = opened {
                    fail(&id, serial, &error.message());
                }
                Ok(())
            })),
        )
    }
}

/// Reads a string a WebView2 getter allocates.
pub(crate) fn text(get: impl FnOnce(*mut PWSTR) -> windows::core::Result<()>) -> String {
    let mut value = PWSTR::null();
    match get(&mut value) {
        Ok(()) => take_pwstr(value),
        Err(_) => String::new(),
    }
}

fn flag(get: impl FnOnce(*mut BOOL) -> windows::core::Result<()>) -> bool {
    let mut value = BOOL::default();
    get(&mut value).is_ok() && value.as_bool()
}

/// The page's address, title, and history. Only addresses a card can save are reported.
fn report(id: &str, core: Option<ICoreWebView2>) {
    let Some(core) = core else { return };
    // SAFETY: main thread, live page.
    let (url, title, back, forward) = unsafe {
        (
            text(|value| core.Source(value)),
            text(|value| core.DocumentTitle(value)),
            flag(|value| core.CanGoBack(value)),
            flag(|value| core.CanGoForward(value)),
        )
    };
    let mut event = json!({ "title": title, "back": back, "forward": forward });
    if is_web_url(&url) {
        event["url"] = json!(url);
    }
    emit(id, event);
}

fn permission_name(kind: COREWEBVIEW2_PERMISSION_KIND) -> &'static str {
    match kind {
        COREWEBVIEW2_PERMISSION_KIND_MICROPHONE => "the microphone",
        COREWEBVIEW2_PERMISSION_KIND_CAMERA => "the camera",
        COREWEBVIEW2_PERMISSION_KIND_GEOLOCATION => "your location",
        COREWEBVIEW2_PERMISSION_KIND_NOTIFICATIONS => "notifications",
        COREWEBVIEW2_PERMISSION_KIND_CLIPBOARD_READ => "the clipboard",
        COREWEBVIEW2_PERMISSION_KIND_FILE_READ_WRITE => "files on this computer",
        COREWEBVIEW2_PERMISSION_KIND_MULTIPLE_AUTOMATIC_DOWNLOADS => "automatic downloads",
        _ => "a browser permission",
    }
}

/// Locks a page down and connects its events. Every request is denied; the card explains why.
fn configure(id: &str, serial: u64, controller: &ICoreWebView2Controller) -> windows::core::Result<ICoreWebView2> {
    let mut token = 0;
    let id: Arc<str> = Arc::from(id);
    // SAFETY: main thread; the caller passes a live controller, and handlers only use live arguments.
    unsafe {
        let core = controller.CoreWebView2()?;
        let settings: ICoreWebView2Settings6 = core.Settings()?.cast()?;
        settings.SetIsWebMessageEnabled(false)?;
        settings.SetAreHostObjectsAllowed(false)?;
        // Only the browser's own shortcuts and menu item; `Command::Devtools` still opens the window.
        settings.SetAreDevToolsEnabled(false)?;
        settings.SetIsStatusBarEnabled(false)?;
        settings.SetIsPasswordAutosaveEnabled(false)?;
        settings.SetIsGeneralAutofillEnabled(false)?;
        // The canvas sets the zoom and moves cards; the page must not compete for those gestures.
        settings.SetIsZoomControlEnabled(false)?;
        settings.SetIsPinchZoomEnabled(false)?;
        settings.SetIsSwipeNavigationEnabled(false)?;

        let site = Arc::clone(&id);
        core.add_NavigationStarting(
            &NavigationStartingEventHandler::create(Box::new(move |_, args| {
                let Some(args) = args else { return Ok(()) };
                if may_open(&text(|value| args.Uri(value))) {
                    emit(&site, json!({ "loading": true }));
                } else {
                    args.SetCancel(true)?;
                    emit(&site, json!({ "blocked": "address" }));
                }
                Ok(())
            })),
            &mut token,
        )?;
        let site = Arc::clone(&id);
        core.add_NavigationCompleted(
            &NavigationCompletedEventHandler::create(Box::new(move |core, _| {
                emit(&site, json!({ "loading": false }));
                report(&site, core);
                if with_site(&site, serial, |site| site.shown) == Some(true) {
                    capture(&site, serial, None);
                }
                Ok(())
            })),
            &mut token,
        )?;
        let site = Arc::clone(&id);
        core.add_SourceChanged(
            &SourceChangedEventHandler::create(Box::new(move |core, _| {
                report(&site, core);
                Ok(())
            })),
            &mut token,
        )?;
        let site = Arc::clone(&id);
        core.add_HistoryChanged(
            &HistoryChangedEventHandler::create(Box::new(move |core, _| {
                report(&site, core);
                Ok(())
            })),
            &mut token,
        )?;
        let site = Arc::clone(&id);
        core.add_DocumentTitleChanged(
            &DocumentTitleChangedEventHandler::create(Box::new(move |core, _| {
                report(&site, core);
                Ok(())
            })),
            &mut token,
        )?;
        let site = Arc::clone(&id);
        core.add_NewWindowRequested(
            &NewWindowRequestedEventHandler::create(Box::new(move |_, args| {
                let Some(args) = args else { return Ok(()) };
                args.SetHandled(true)?;
                let url = text(|value| args.Uri(value));
                if website_profile::requested(&args) {
                    if let Some(app) = with(|views| views.app.clone()) {
                        website_profile::extension_page(app, url);
                    }
                    return Ok(());
                }
                emit(
                    &site,
                    json!({ "blocked": "popup", "target": is_web_url(&url).then_some(url) }),
                );
                Ok(())
            })),
            &mut token,
        )?;
        let site = Arc::clone(&id);
        core.add_PermissionRequested(
            &PermissionRequestedEventHandler::create(Box::new(move |_, args| {
                let Some(args) = args else { return Ok(()) };
                args.SetState(COREWEBVIEW2_PERMISSION_STATE_DENY)?;
                let mut kind = COREWEBVIEW2_PERMISSION_KIND::default();
                args.PermissionKind(&mut kind)?;
                emit(
                    &site,
                    json!({ "blocked": "permission", "detail": permission_name(kind) }),
                );
                Ok(())
            })),
            &mut token,
        )?;
        // `window.close()` does nothing; WebView2 leaves it to the app, and only the card's button closes it.
        let site = Arc::clone(&id);
        core.cast::<ICoreWebView2_4>()?.add_DownloadStarting(
            &DownloadStartingEventHandler::create(Box::new(move |_, args| {
                let Some(args) = args else { return Ok(()) };
                args.SetCancel(true)?;
                args.SetHandled(true)?;
                emit(&site, json!({ "blocked": "download" }));
                Ok(())
            })),
            &mut token,
        )?;
        // Edge's certificate page offers a way past the error, so the request is canceled instead.
        let site = Arc::clone(&id);
        core.cast::<ICoreWebView2_14>()?.add_ServerCertificateErrorDetected(
            &ServerCertificateErrorDetectedEventHandler::create(Box::new(move |_, args| {
                let Some(args) = args else { return Ok(()) };
                args.SetAction(COREWEBVIEW2_SERVER_CERTIFICATE_ERROR_ACTION_CANCEL)?;
                emit(&site, json!({ "blocked": "certificate" }));
                Ok(())
            })),
            &mut token,
        )?;
        let site = Arc::clone(&id);
        core.cast::<ICoreWebView2_18>()?.add_LaunchingExternalUriScheme(
            &LaunchingExternalUriSchemeEventHandler::create(Box::new(move |_, args| {
                let Some(args) = args else { return Ok(()) };
                args.SetCancel(true)?;
                emit(&site, json!({ "blocked": "scheme" }));
                Ok(())
            })),
            &mut token,
        )?;
        // Older runtimes lack this event; their own screen picker still asks the user first.
        if let Ok(core) = core.cast::<ICoreWebView2_27>() {
            let site = Arc::clone(&id);
            core.add_ScreenCaptureStarting(
                &ScreenCaptureStartingEventHandler::create(Box::new(move |_, args| {
                    let Some(args) = args else { return Ok(()) };
                    args.SetCancel(true)?;
                    emit(&site, json!({ "blocked": "permission", "detail": "the screen" }));
                    Ok(())
                })),
                &mut token,
            )?;
        }
        let site = Arc::clone(&id);
        core.add_ProcessFailed(
            &ProcessFailedEventHandler::create(Box::new(move |_, args| {
                let Some(args) = args else { return Ok(()) };
                let mut kind = COREWEBVIEW2_PROCESS_FAILED_KIND::default();
                args.ProcessFailedKind(&mut kind)?;
                let browser = kind == COREWEBVIEW2_PROCESS_FAILED_KIND_BROWSER_PROCESS_EXITED;
                if browser {
                    // The next page starts a new browser process.
                    with(|views| views.environment = None);
                }
                if browser || kind == COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_EXITED {
                    fail(&site, serial, "The page stopped working.");
                }
                Ok(())
            })),
            &mut token,
        )?;

        for focused in [true, false] {
            let site = Arc::clone(&id);
            let handler = FocusChangedEventHandler::create(Box::new(move |_, _| {
                with_site(&site, serial, |site| site.focused = focused);
                emit(&site, json!({ "focused": focused }));
                Ok(())
            }));
            if focused {
                controller.add_GotFocus(&handler, &mut token)?;
            } else {
                controller.add_LostFocus(&handler, &mut token)?;
            }
        }
        // Tab past the page's last control, or Shift+Tab past its first, returns to the card.
        let site = Arc::clone(&id);
        controller.add_MoveFocusRequested(
            &MoveFocusRequestedEventHandler::create(Box::new(move |_, args| {
                if let Some(args) = args {
                    args.SetHandled(true)?;
                }
                focus_app();
                emit(&site, json!({ "shortcut": "e" }));
                Ok(())
            })),
            &mut token,
        )?;
        let site = Arc::clone(&id);
        controller.add_AcceleratorKeyPressed(
            &AcceleratorKeyPressedEventHandler::create(Box::new(move |_, args| {
                let Some(args) = args else { return Ok(()) };
                let mut kind = COREWEBVIEW2_KEY_EVENT_KIND::default();
                args.KeyEventKind(&mut kind)?;
                if kind != COREWEBVIEW2_KEY_EVENT_KIND_KEY_DOWN {
                    return Ok(());
                }
                let mut key = 0;
                args.VirtualKey(&mut key)?;
                let down = |key: VIRTUAL_KEY| GetKeyState(i32::from(key.0)) < 0;
                let Some(name) = shortcut(key, down(VK_CONTROL), down(VK_SHIFT), down(VK_MENU)) else {
                    return Ok(());
                };
                args.SetHandled(true)?;
                let mut status = COREWEBVIEW2_PHYSICAL_KEY_STATUS::default();
                args.PhysicalKeyStatus(&mut status)?;
                if !status.WasKeyDown.as_bool() {
                    if name != DEVTOOLS_KEY {
                        focus_app();
                    }
                    emit(&site, json!({ "shortcut": name }));
                }
                Ok(())
            })),
            &mut token,
        )?;
        Ok(core)
    }
}

/// Shows a page where its card is, or replaces it with a fresh picture and hides it.
fn place(id: &str, serial: u64) {
    enum Step {
        Show(View, bool),
        Hide(u64, bool),
    }
    let step = with_site(id, serial, |site| {
        let controller = site.controller.clone()?;
        let step = match site.view {
            Some(view) => {
                site.epoch += 1;
                site.shown = true;
                Step::Show(view, std::mem::replace(&mut site.zoom, view.zoom) != view.zoom)
            }
            None if site.shown => {
                site.epoch += 1;
                site.shown = false;
                Step::Hide(site.epoch, site.focused)
            }
            None => return None,
        };
        Some((controller, site.window, step))
    })
    .flatten();
    let Some((controller, window, step)) = step else { return };
    // SAFETY: main thread; the controller and its window are live.
    unsafe {
        match step {
            Step::Show(view, zoomed) => {
                if zoomed {
                    let _ = controller.SetZoomFactor(view.zoom);
                }
                let _ = controller.SetBounds(RECT {
                    left: 0,
                    top: 0,
                    right: view.w,
                    bottom: view.h,
                });
                let flags = SWP_NOACTIVATE | SWP_SHOWWINDOW;
                let _ = SetWindowPos(window, Some(HWND_TOP), view.x, view.y, view.w, view.h, flags);
                let _ = controller.SetIsVisible(true);
                let _ = controller.NotifyParentWindowPositionChanged();
            }
            Step::Hide(epoch, focused) => {
                // Off the window at once, but still rendering until its picture is taken.
                let flags = SWP_NOACTIVATE | SWP_NOSIZE | SWP_NOZORDER;
                let _ = SetWindowPos(window, None, OFFSCREEN, 0, 0, 0, flags);
                if focused {
                    focus_app();
                }
                capture(id, serial, Some(epoch));
            }
        }
    }
}

/// Stops rendering a parked page, unless it was shown again since `epoch`.
fn stop_rendering(id: &str, serial: u64, epoch: u64) {
    let parked = with_site(id, serial, |site| {
        (site.epoch == epoch).then(|| (site.controller.clone(), site.window))
    });
    if let Some(Some((Some(controller), window))) = parked {
        // SAFETY: main thread, live page.
        unsafe {
            let _ = ShowWindow(window, SW_HIDE);
            let _ = controller.SetIsVisible(false);
        }
    }
}

/// Sends the renderer a picture of the page, then stops rendering it if `hide` still applies. A
/// page that cannot be captured keeps its earlier picture.
fn capture(id: &str, serial: u64, hide: Option<u64>) {
    let Some(controller) = with_site(id, serial, |site| site.controller.clone()).flatten() else {
        return;
    };
    let owner = id.to_owned();
    // SAFETY: main thread; the handler owns the stream until it has read it.
    let started = unsafe {
        SHCreateMemStream(None).is_some_and(|stream| {
            let read = stream.clone();
            let handler = CapturePreviewCompletedHandler::create(Box::new(move |result| {
                let picture = result.and_then(|()| stream_bytes(&read)).unwrap_or_default();
                if !picture.is_empty() && with_site(&owner, serial, |_| ()).is_some() {
                    let encoded = base64::engine::general_purpose::STANDARD.encode(picture);
                    emit(
                        &owner,
                        json!({ "snapshot": format!("data:image/jpeg;base64,{encoded}") }),
                    );
                }
                if let Some(epoch) = hide {
                    stop_rendering(&owner, serial, epoch);
                }
                Ok(())
            }));
            controller
                .CoreWebView2()
                .and_then(|core| core.CapturePreview(COREWEBVIEW2_CAPTURE_PREVIEW_IMAGE_FORMAT_JPEG, &stream, &handler))
                .is_ok()
        })
    };
    if let Some(epoch) = hide.filter(|_| !started) {
        stop_rendering(id, serial, epoch);
    }
}

/// The picture written to `stream`, or nothing when it is too large to send.
fn stream_bytes(stream: &IStream) -> windows::core::Result<Vec<u8>> {
    // SAFETY: the buffer is as long as the size passed with it.
    unsafe {
        let mut stat = STATSTG::default();
        stream.Stat(&mut stat, STATFLAG_NONAME)?;
        let size = usize::try_from(stat.cbSize).unwrap_or(usize::MAX);
        if size > SNAPSHOT_MAX {
            return Ok(Vec::new());
        }
        stream.Seek(0, STREAM_SEEK_SET, None)?;
        let mut bytes = vec![0u8; size];
        let mut read = 0;
        stream
            .Read(bytes.as_mut_ptr().cast(), size as u32, Some(&mut read))
            .ok()?;
        bytes.truncate(read as usize);
        Ok(bytes)
    }
}

pub fn command(command: Command) {
    let page = with(|views| {
        let site = views.sites.get_mut(command.id())?;
        if let Command::Navigate { url, .. } = &command {
            // A page still being created opens the new address.
            site.url.clone_from(url);
        }
        Some((site.controller.clone()?, site.shown))
    })
    .flatten();
    let Some((controller, shown)) = page else { return };
    // SAFETY: main thread, live page.
    let result = unsafe {
        controller.CoreWebView2().and_then(|core| match &command {
            Command::Navigate { url, .. } => core.Navigate(&HSTRING::from(url.as_str())),
            Command::Back { .. } => core.GoBack(),
            Command::Forward { .. } => core.GoForward(),
            Command::Reload { .. } => core.Reload(),
            Command::Focus { .. } if shown => controller.MoveFocus(COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC),
            Command::Focus { .. } => Ok(()),
            Command::Devtools { .. } => core.OpenDevToolsWindow(),
        })
    };
    if let Err(error) = result {
        eprintln!("A website command failed: {error}");
    }
}
