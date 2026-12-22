//! The browser profile website cards share on Windows: its sign-ins, and the 1Password extension
//! the user imported, with a window for the extension's own pages.
//!
//! Like `website_views`, everything runs on the main thread, and no state stays borrowed across a
//! WebView2 call.
#![allow(unsafe_code)]

use std::cell::{Cell, RefCell};
use std::collections::HashMap;
use std::path::PathBuf;
use std::rc::Rc;
use std::time::Duration;

use tauri::{AppHandle, Manager};
use tc_core::websites::may_open;
use tokio::sync::oneshot;
use webview2_com::Microsoft::Web::WebView2::Win32::*;
use webview2_com::{
    BrowserExtensionRemoveCompletedHandler, ClearBrowsingDataCompletedHandler,
    CreateCoreWebView2ControllerCompletedHandler, DownloadStartingEventHandler, LaunchingExternalUriSchemeEventHandler,
    NavigationStartingEventHandler, NewWindowRequestedEventHandler, PermissionRequestedEventHandler,
    ProfileAddBrowserExtensionCompletedHandler, ProfileGetBrowserExtensionsCompletedHandler,
    ServerCertificateErrorDetectedEventHandler, SourceChangedEventHandler,
};
use windows::Win32::Foundation::{HWND, LPARAM, LRESULT, RECT, WPARAM};
use windows::Win32::UI::HiDpi::GetDpiForWindow;
use windows::Win32::UI::WindowsAndMessaging::{
    CW_USEDEFAULT, CreateWindowExW, DefWindowProcW, DestroyWindow, GetClientRect, HWND_MESSAGE, IDC_ARROW, IsIconic,
    LoadCursorW, RegisterClassW, SW_RESTORE, SW_SHOW, SWP_NOACTIVATE, SWP_NOZORDER, SetForegroundWindow, SetWindowPos,
    ShowWindow, WINDOW_EX_STYLE, WINDOW_STYLE, WM_DESTROY, WM_DPICHANGED, WM_MOVE, WM_SETFOCUS, WM_SIZE, WNDCLASSW,
    WS_OVERLAPPEDWINDOW,
};
use windows::core::{HSTRING, Interface, PCWSTR, w};

use crate::website_views::{environment, text};

/// 1Password's setup fails until its toolbar page has run for a moment, so that page opens first.
const STARTING: Duration = Duration::from_secs(2);
const NOT_READY: &str = "#/page/error";
const RETRIES: u32 = 5;

type Reply<R> = oneshot::Sender<Result<R, String>>;

/// Runs `task` on the main thread and waits until it replies.
async fn on_main<R: Send + 'static>(
    app: &AppHandle,
    task: impl FnOnce(AppHandle, Reply<R>) + Send + 'static,
) -> Result<R, String> {
    let (reply, result) = oneshot::channel();
    let handle = app.clone();
    app.run_on_main_thread(move || task(handle, reply))
        .map_err(|error| error.to_string())?;
    result.await.map_err(|_| "The website browser stopped.".to_owned())?
}

/// A page nobody sees, which only gives access to the profile.
struct Hidden {
    window: HWND,
    controller: ICoreWebView2Controller,
}

impl Drop for Hidden {
    fn drop(&mut self) {
        // SAFETY: main thread; both belong to this value.
        unsafe {
            let _ = self.controller.Close();
            let _ = DestroyWindow(self.window);
        }
    }
}

/// Passes the profile to `task`, whether or not a website is open. `task` keeps `Hidden` until its
/// work is done.
fn with_profile<R: 'static>(
    app: &AppHandle,
    reply: Reply<R>,
    task: impl FnOnce(ICoreWebView2Profile7, Hidden, Reply<R>) -> windows::core::Result<()> + 'static,
) {
    environment(
        app,
        Box::new(move |environment| {
            let environment = match environment {
                Ok(environment) => environment,
                Err(message) => return drop(reply.send(Err(message))),
            };
            // SAFETY: main thread; a plain window that is never shown.
            let window = unsafe {
                CreateWindowExW(
                    WINDOW_EX_STYLE::default(),
                    w!("STATIC"),
                    PCWSTR::null(),
                    WINDOW_STYLE::default(),
                    0,
                    0,
                    1,
                    1,
                    Some(HWND_MESSAGE),
                    None,
                    None,
                    None,
                )
            };
            let window = match window {
                Ok(window) => window,
                Err(error) => return drop(reply.send(Err(error.message()))),
            };
            let handler = CreateCoreWebView2ControllerCompletedHandler::create(Box::new(move |result, controller| {
                let Some(controller) = controller.filter(|_| result.is_ok()) else {
                    // SAFETY: main thread; the window has no controller.
                    let _ = unsafe { DestroyWindow(window) };
                    let _ = reply.send(Err("The website browser could not be started.".into()));
                    return Ok(());
                };
                let hidden = Hidden { window, controller };
                // SAFETY: main thread, live controller.
                let profile = unsafe {
                    hidden
                        .controller
                        .CoreWebView2()
                        .and_then(|core| core.cast::<ICoreWebView2_13>()?.Profile()?.cast())
                };
                match profile {
                    // An error drops `reply`, which reports that the browser stopped.
                    Ok(profile) => task(profile, hidden, reply),
                    Err(_) => {
                        let _ = reply.send(Err("Update Microsoft Edge WebView2 to use this.".into()));
                        Ok(())
                    }
                }
            }));
            // SAFETY: main thread, live window. On failure the handler is dropped, and `reply` with it.
            if unsafe { environment.CreateCoreWebView2Controller(window, &handler) }.is_err() {
                let _ = unsafe { DestroyWindow(window) };
            }
        }),
    );
}

/// Adds the unpacked extension in `folder`, replacing an earlier version, and returns its ID. The
/// profile keeps it.
pub async fn add_extension(app: &AppHandle, folder: PathBuf) -> Result<String, String> {
    on_main(app, move |app, reply| {
        with_profile(&app, reply, move |profile, hidden, reply| {
            let handler = ProfileAddBrowserExtensionCompletedHandler::create(Box::new(move |result, extension| {
                let added = match (result, extension) {
                    // SAFETY: main thread, live extension.
                    (Ok(()), Some(extension)) => Ok(unsafe { text(|value| extension.Id(value)) }),
                    (Err(error), _) => Err(format!("1Password could not be added: {}", error.message())),
                    _ => Err("1Password could not be added.".into()),
                };
                let _ = reply.send(added);
                drop(hidden);
                Ok(())
            }));
            // SAFETY: main thread, live profile.
            unsafe { profile.AddBrowserExtension(&HSTRING::from(folder.as_os_str()), &handler) }
        });
    })
    .await
}

/// Removes the extension `id` with its data. One that is already gone is no error.
pub async fn remove_extension(app: &AppHandle, id: String) -> Result<(), String> {
    on_main(app, move |app, reply| {
        close_windows();
        with_profile(&app, reply, move |profile, hidden, reply| {
            let handler = ProfileGetBrowserExtensionsCompletedHandler::create(Box::new(move |result, list| {
                result?;
                // SAFETY: main thread, live list.
                let found = unsafe {
                    let mut count = 0;
                    if let Some(list) = &list {
                        list.Count(&mut count)?;
                    }
                    (0..count)
                        .filter_map(|index| list.as_ref()?.GetValueAtIndex(index).ok())
                        .find(|extension| text(|value| extension.Id(value)) == id)
                };
                let Some(extension) = found else {
                    let _ = reply.send(Ok(()));
                    return Ok(());
                };
                let handler = BrowserExtensionRemoveCompletedHandler::create(Box::new(move |result| {
                    let _ = reply.send(result.map_err(|error| error.message()));
                    drop(hidden);
                    Ok(())
                }));
                // SAFETY: main thread, live extension.
                unsafe { extension.Remove(&handler) }
            }));
            // SAFETY: main thread, live profile.
            unsafe { profile.GetBrowserExtensions(&handler) }
        });
    })
    .await
}

/// Removes every website's cookies and data.
pub async fn sign_out(app: &AppHandle) -> Result<(), String> {
    on_main(app, |app, reply| {
        with_profile(&app, reply, |profile, hidden, reply| {
            let handler = ClearBrowsingDataCompletedHandler::create(Box::new(move |result| {
                let _ = reply.send(result.map_err(|error| error.message()));
                drop(hidden);
                Ok(())
            }));
            // SAFETY: main thread, live profile.
            unsafe { profile.ClearBrowsingDataAll(&handler) }
        });
    })
    .await
}

/* ---------- The extension's own window ---------- */

struct Popup {
    controller: Option<ICoreWebView2Controller>,
    /// Opened by the card's button, which shows this window again instead of opening another.
    main: bool,
}

thread_local! {
    static POPUPS: RefCell<HashMap<isize, Popup>> = RefCell::default();
    static CLASS: Cell<bool> = const { Cell::new(false) };
}

fn controller(window: HWND) -> Option<ICoreWebView2Controller> {
    POPUPS.with_borrow(|popups| popups.get(&(window.0 as isize))?.controller.clone())
}

fn close_windows() {
    let windows: Vec<isize> = POPUPS.with_borrow(|popups| popups.keys().copied().collect());
    for window in windows {
        // SAFETY: main thread; `procedure` forgets the window as it is destroyed.
        let _ = unsafe { DestroyWindow(HWND(window as *mut _)) };
    }
}

unsafe extern "system" fn procedure(window: HWND, message: u32, w: WPARAM, l: LPARAM) -> LRESULT {
    // SAFETY: called by Windows on the main thread with a live window; `l` points to a rectangle
    // for `WM_DPICHANGED`.
    unsafe {
        match message {
            WM_SIZE => {
                let mut area = RECT::default();
                if let Some(controller) = controller(window)
                    && GetClientRect(window, &mut area).is_ok()
                {
                    let _ = controller.SetBounds(area);
                }
            }
            WM_MOVE => {
                if let Some(controller) = controller(window) {
                    let _ = controller.NotifyParentWindowPositionChanged();
                }
            }
            WM_SETFOCUS => {
                if let Some(controller) = controller(window) {
                    let _ = controller.MoveFocus(COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC);
                }
            }
            WM_DPICHANGED => {
                let area = *(l.0 as *const RECT);
                let (width, height) = (area.right - area.left, area.bottom - area.top);
                let flags = SWP_NOACTIVATE | SWP_NOZORDER;
                let _ = SetWindowPos(window, None, area.left, area.top, width, height, flags);
                return LRESULT(0);
            }
            WM_DESTROY => {
                let popup = POPUPS.with_borrow_mut(|popups| popups.remove(&(window.0 as isize)));
                if let Some(controller) = popup.and_then(|popup| popup.controller) {
                    let _ = controller.Close();
                }
            }
            _ => {}
        }
        DefWindowProcW(window, message, w, l)
    }
}

/// Opens the extension's toolbar page, or shows the window that has it. A new window then goes on to
/// `setup`, if given.
pub async fn open_window(app: &AppHandle, id: String, url: String, setup: Option<String>) -> Result<(), String> {
    on_main(app, move |app, reply| {
        if setup.is_some() {
            close_windows();
        }
        let open = POPUPS.with_borrow(|popups| popups.iter().find(|(_, popup)| popup.main).map(|(window, _)| *window));
        let Some(window) = open else {
            return popup(&app, id.into(), url, setup, true, Some(reply));
        };
        let window = HWND(window as *mut _);
        // SAFETY: main thread, live window.
        unsafe {
            if IsIconic(window).as_bool() {
                let _ = ShowWindow(window, SW_RESTORE);
            }
            let _ = SetForegroundWindow(window);
        }
        let _ = reply.send(Ok(()));
    })
    .await
}

/// Whether an extension asked for this window, not a website.
pub fn requested(args: &ICoreWebView2NewWindowRequestedEventArgs) -> bool {
    // SAFETY: main thread; the caller passes live arguments.
    unsafe {
        let extension = text(|value| args.Uri(value)).starts_with("chrome-extension://");
        let source = args
            .cast::<ICoreWebView2NewWindowRequestedEventArgs3>()
            .and_then(|args| args.OriginalSourceFrameInfo());
        extension && !source.is_ok_and(|frame| may_open(&text(|value| frame.Source(value))))
    }
}

/// Opens a page of the imported extension in a window. Any other extension address is ignored.
pub fn extension_page(app: AppHandle, url: String) {
    tauri::async_runtime::spawn(async move {
        let Some(id) = crate::website_data::extension_id(&app).await else {
            return;
        };
        if url.starts_with(&format!("chrome-extension://{id}/")) {
            let opened = on_main(&app, move |app, reply| {
                popup(&app, id.into(), url, None, false, Some(reply))
            })
            .await;
            if let Err(error) = opened {
                eprintln!("Could not open a 1Password page: {error}");
            }
        }
    });
}

fn popup(app: &AppHandle, id: Rc<str>, url: String, setup: Option<String>, main: bool, reply: Option<Reply<()>>) {
    let owner = app.get_webview_window("main").and_then(|window| window.hwnd().ok());
    // SAFETY: main thread. The class lives as long as the app, and its procedure is the one above.
    let window = unsafe {
        let class = w!("TerminalCanvasExtension");
        if !CLASS.replace(true) {
            RegisterClassW(&WNDCLASSW {
                lpfnWndProc: Some(procedure),
                hCursor: LoadCursorW(None, IDC_ARROW).unwrap_or_default(),
                lpszClassName: class,
                ..Default::default()
            });
        }
        let scale = |size: i32| size * owner.map_or(96, |owner| GetDpiForWindow(owner) as i32) / 96;
        CreateWindowExW(
            WINDOW_EX_STYLE::default(),
            class,
            w!("1Password"),
            WS_OVERLAPPEDWINDOW,
            CW_USEDEFAULT,
            CW_USEDEFAULT,
            scale(900),
            scale(680),
            owner,
            None,
            None,
            None,
        )
    };
    let window = match window {
        Ok(window) => window,
        Err(error) => {
            if let Some(reply) = reply {
                let _ = reply.send(Err(error.message()));
            }
            return;
        }
    };
    POPUPS.with_borrow_mut(|popups| popups.insert(window.0 as isize, Popup { controller: None, main }));
    let handle = app.clone();
    let finish = move |result: Result<(), String>| {
        if result.is_err() {
            // SAFETY: main thread; destroying a window that is already gone only fails.
            let _ = unsafe { DestroyWindow(window) };
        }
        if let Some(reply) = reply {
            let _ = reply.send(result);
        }
    };
    environment(
        app,
        Box::new(move |environment| {
            let environment = match environment {
                Ok(environment) => environment,
                Err(message) => return finish(Err(message)),
            };
            let handler = CreateCoreWebView2ControllerCompletedHandler::create(Box::new(move |result, controller| {
                let Some(controller) = controller.filter(|_| result.is_ok()) else {
                    finish(Err("The 1Password window could not be opened.".into()));
                    return Ok(());
                };
                let kept = POPUPS.with_borrow_mut(|popups| {
                    let popup = popups.get_mut(&(window.0 as isize));
                    popup.map(|popup| popup.controller = Some(controller.clone())).is_some()
                });
                if !kept {
                    // SAFETY: main thread; the window was closed meanwhile.
                    let _ = unsafe { controller.Close() };
                    finish(Ok(()));
                    return Ok(());
                }
                // SAFETY: main thread; the window and its controller are live.
                let shown = unsafe {
                    let mut area = RECT::default();
                    GetClientRect(window, &mut area)
                        .and_then(|()| controller.SetBounds(area))
                        .and_then(|()| restrict(&handle, &controller, id))
                        .and_then(|core| {
                            if let Some(setup) = setup {
                                set_up(&handle, &core, window, &url, setup)?;
                            }
                            core.Navigate(&HSTRING::from(url))
                        })
                        .map(|()| {
                            let _ = ShowWindow(window, SW_SHOW);
                            let _ = SetForegroundWindow(window);
                        })
                };
                finish(shown.map_err(|error| error.message()));
                Ok(())
            }));
            // SAFETY: main thread, live window.
            if unsafe { environment.CreateCoreWebView2Controller(window, &handler) }.is_err() {
                let _ = unsafe { DestroyWindow(window) };
            }
        }),
    );
}

/// Moves on from the toolbar page `url` to `setup`, starting over when the extension was not ready.
fn set_up(app: &AppHandle, core: &ICoreWebView2, window: HWND, url: &str, setup: String) -> windows::core::Result<()> {
    let window = window.0 as isize;
    let go = {
        let app = app.clone();
        move || {
            let (app, setup) = (app.clone(), setup.clone());
            tauri::async_runtime::spawn(async move {
                tokio::time::sleep(STARTING).await;
                let _ = app.run_on_main_thread(move || {
                    // The window may have been closed meanwhile.
                    if let Some(controller) = controller(HWND(window as *mut _)) {
                        // SAFETY: main thread, live controller.
                        let _ = unsafe {
                            controller
                                .CoreWebView2()
                                .and_then(|core| core.Navigate(&HSTRING::from(setup)))
                        };
                    }
                });
            });
        }
    };
    go();
    let toolbar = HSTRING::from(url);
    let tries = Cell::new(0);
    let handler = SourceChangedEventHandler::create(Box::new(move |core, _| {
        let Some(core) = core else { return Ok(()) };
        // SAFETY: main thread, live page.
        let failed = unsafe { text(|value| core.Source(value)) }.ends_with(NOT_READY);
        if failed && tries.replace(tries.get() + 1) < RETRIES {
            // SAFETY: as above.
            unsafe { core.Navigate(&toolbar)? };
            go();
        }
        Ok(())
    }));
    // SAFETY: main thread, live page.
    unsafe { core.add_SourceChanged(&handler, &mut 0) }
}

/// The same limits as a website card's page, plus the extension's own pages.
fn restrict(
    app: &AppHandle,
    controller: &ICoreWebView2Controller,
    id: Rc<str>,
) -> windows::core::Result<ICoreWebView2> {
    let mut token = 0;
    let own = format!("chrome-extension://{id}/");
    // SAFETY: main thread; the controller is live, and handlers only use live arguments.
    unsafe {
        let core = controller.CoreWebView2()?;
        let settings: ICoreWebView2Settings6 = core.Settings()?.cast()?;
        settings.SetIsWebMessageEnabled(false)?;
        settings.SetAreHostObjectsAllowed(false)?;
        settings.SetAreDevToolsEnabled(false)?;
        settings.SetIsStatusBarEnabled(false)?;
        settings.SetIsPasswordAutosaveEnabled(false)?;
        settings.SetIsGeneralAutofillEnabled(false)?;
        let allowed = own.clone();
        core.add_NavigationStarting(
            &NavigationStartingEventHandler::create(Box::new(move |_, args| {
                let Some(args) = args else { return Ok(()) };
                let url = text(|value| args.Uri(value));
                if !may_open(&url) && !url.starts_with(&allowed) {
                    args.SetCancel(true)?;
                }
                Ok(())
            })),
            &mut token,
        )?;
        // Its sign-in opens further pages, on 1Password's website or its own.
        let app = app.clone();
        core.add_NewWindowRequested(
            &NewWindowRequestedEventHandler::create(Box::new(move |_, args| {
                let Some(args) = args else { return Ok(()) };
                args.SetHandled(true)?;
                let url = text(|value| args.Uri(value));
                if may_open(&url) || (url.starts_with(&own) && requested(&args)) {
                    let id = Rc::clone(&id);
                    popup(&app, id, url, None, false, None);
                }
                Ok(())
            })),
            &mut token,
        )?;
        core.add_PermissionRequested(
            &PermissionRequestedEventHandler::create(Box::new(|_, args| {
                args.map_or(Ok(()), |args| args.SetState(COREWEBVIEW2_PERMISSION_STATE_DENY))
            })),
            &mut token,
        )?;
        core.cast::<ICoreWebView2_4>()?.add_DownloadStarting(
            &DownloadStartingEventHandler::create(Box::new(|_, args| args.map_or(Ok(()), |args| args.SetCancel(true)))),
            &mut token,
        )?;
        core.cast::<ICoreWebView2_14>()?.add_ServerCertificateErrorDetected(
            &ServerCertificateErrorDetectedEventHandler::create(Box::new(|_, args| {
                args.map_or(Ok(()), |args| {
                    args.SetAction(COREWEBVIEW2_SERVER_CERTIFICATE_ERROR_ACTION_CANCEL)
                })
            })),
            &mut token,
        )?;
        core.cast::<ICoreWebView2_18>()?.add_LaunchingExternalUriScheme(
            &LaunchingExternalUriSchemeEventHandler::create(Box::new(|_, args| {
                args.map_or(Ok(()), |args| args.SetCancel(true))
            })),
            &mut token,
        )?;
        Ok(core)
    }
}
