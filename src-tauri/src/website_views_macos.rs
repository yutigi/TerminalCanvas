//! The native pages behind website cards on macOS: one `WKWebView` per open card.
//!
//! The rules match `website_views.rs` on Windows. The pages are created with WebKit directly, so
//! they have no script message handler, custom scheme, or other path to the app.
//!
//! - All pages share one non-persistent data store, so cookies end with the app.
//! - Each page sits above the main webview in the same parent view. The renderer decides when a
//!   page may be live; otherwise its card shows a picture of it.
//! - Everything runs on the main thread. AppKit and WebKit can call back while one of their
//!   methods is still running, so the state is never borrowed across such a call.
#![allow(unsafe_code)]

use std::cell::{Cell, RefCell};
use std::collections::HashMap;
use std::ffi::c_void;
use std::ptr::null_mut;
use std::rc::Rc;
use std::sync::Arc;

use base64::Engine;
use block2::{DynBlock, RcBlock};
use objc2::rc::Retained;
use objc2::runtime::{AnyObject, Bool, NSObject, ProtocolObject};
use objc2::{
    ClassType, DefinedClass, MainThreadMarker, MainThreadOnly, Message, available, define_class, msg_send, sel,
};
use objc2_app_kit::{
    NSAutoresizingMaskOptions, NSBitmapImageFileType, NSBitmapImageRep, NSEvent, NSEventModifierFlags, NSImage, NSView,
    NSWindow, NSWindowOrderingMode,
};
use objc2_foundation::{
    NSDate, NSDictionary, NSError, NSHTTPURLResponse, NSKeyValueChangeKey, NSKeyValueObservingOptions,
    NSObjectNSKeyValueObserverRegistration, NSObjectProtocol, NSPoint, NSRect, NSSize, NSString, NSURL, NSURLRequest,
    NSUUID, ns_string,
};
use objc2_web_kit::{
    WKFrameInfo, WKMediaCaptureType, WKNavigation, WKNavigationAction, WKNavigationActionPolicy, WKNavigationDelegate,
    WKNavigationResponse, WKNavigationResponsePolicy, WKPermissionDecision, WKSecurityOrigin, WKUIDelegate, WKWebView,
    WKWebViewConfiguration, WKWebsiteDataStore, WKWindowFeatures,
};
use serde_json::{Value, json};
use tauri::{AppHandle, Manager};
use tc_core::websites::is_web_url;

use crate::host::Host;
use crate::websites::{Command, DEVTOOLS_KEY, Layout, View, mac_virtual_key, refusal, shortcut};

/// Parks a page outside the window while its last picture is taken.
const OFFSCREEN: f64 = -32_000.0;
/// The largest picture sent to the renderer.
const SNAPSHOT_MAX: usize = 8 * 1024 * 1024;
/// The page properties that change without a navigation, such as `history.pushState`.
const OBSERVED: [&str; 4] = ["URL", "title", "canGoBack", "canGoForward"];

type Emit = Rc<dyn Fn(Value)>;

struct Site {
    /// Tells a page from an earlier one with the same card ID.
    serial: u64,
    view: Retained<SiteView>,
    /// WebKit keeps only a weak reference to its delegates.
    delegate: Retained<SiteDelegate>,
    /// The address asked for last, for reloading a page that never opened.
    url: String,
    place: Option<View>,
    shown: bool,
    focused: bool,
    /// Whether a navigation started and has not replaced the page yet.
    provisional: bool,
    /// Counts show and hide requests, so a finished picture never hides a page shown again.
    epoch: u64,
}

struct Views {
    emit: Emit,
    window: Retained<NSWindow>,
    store: Retained<WKWebsiteDataStore>,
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
    let Some(emit) = with(|views| Rc::clone(&views.emit)) else {
        return;
    };
    event["type"] = json!("website");
    event["id"] = json!(id);
    emit(event);
}

struct Owner {
    id: String,
    serial: u64,
}

impl Owner {
    /// Emits `event` unless the page was closed meanwhile.
    fn emit(&self, event: Value) {
        if with_site(&self.id, self.serial, |_| ()).is_some() {
            emit(&self.id, event);
        }
    }
}

define_class!(
    #[unsafe(super(WKWebView))]
    #[name = "TerminalCanvasWebsiteView"]
    #[ivars = Owner]
    struct SiteView;

    impl SiteView {
        /// The few app shortcuts that work while a page has the keyboard.
        #[unsafe(method(performKeyEquivalent:))]
        fn perform_key_equivalent(&self, event: &NSEvent) -> Bool {
            // AppKit offers a key to every view in the window, focused or not.
            let focused = with_site(&self.ivars().id, self.ivars().serial, |site| site.focused) == Some(true);
            if let Some(name) = focused.then(|| app_shortcut(event)).flatten() {
                if !event.isARepeat() {
                    if name != DEVTOOLS_KEY {
                        focus_app();
                    }
                    self.ivars().emit(json!({ "shortcut": name }));
                }
                return Bool::YES;
            }
            unsafe { msg_send![super(self), performKeyEquivalent: event] }
        }

        #[unsafe(method(becomeFirstResponder))]
        fn become_first_responder(&self) -> bool {
            let accepted: bool = unsafe { msg_send![super(self), becomeFirstResponder] };
            if accepted {
                self.set_focused(true);
            }
            accepted
        }

        #[unsafe(method(resignFirstResponder))]
        fn resign_first_responder(&self) -> bool {
            let accepted: bool = unsafe { msg_send![super(self), resignFirstResponder] };
            if accepted {
                self.set_focused(false);
            }
            accepted
        }
    }
);

impl SiteView {
    fn new(
        owner: Owner,
        configuration: &WKWebViewConfiguration,
        frame: NSRect,
        mtm: MainThreadMarker,
    ) -> Retained<Self> {
        let view = Self::alloc(mtm).set_ivars(owner);
        // SAFETY: the designated initializer of `WKWebView`.
        unsafe { msg_send![super(view), initWithFrame: frame, configuration: configuration] }
    }

    fn set_focused(&self, focused: bool) {
        let Owner { id, serial } = self.ivars();
        if with_site(id, *serial, |site| site.focused = focused).is_some() {
            emit(id, json!({ "focused": focused }));
        }
    }
}

fn app_shortcut(event: &NSEvent) -> Option<&'static str> {
    let flags = event.modifierFlags();
    let command = flags.contains(NSEventModifierFlags::Command);
    let control = flags.contains(NSEventModifierFlags::Control);
    let key = mac_virtual_key(&event.charactersIgnoringModifiers()?.to_string())?;
    shortcut(
        key,
        command != control,
        flags.contains(NSEventModifierFlags::Shift),
        flags.contains(NSEventModifierFlags::Option),
    )
}

define_class!(
    #[unsafe(super(NSObject))]
    #[thread_kind = MainThreadOnly]
    #[name = "TerminalCanvasWebsiteDelegate"]
    #[ivars = Owner]
    struct SiteDelegate;

    impl SiteDelegate {
        #[unsafe(method(observeValueForKeyPath:ofObject:change:context:))]
        fn observe_value(
            &self,
            _key: Option<&NSString>,
            _object: Option<&AnyObject>,
            _change: Option<&NSDictionary<NSKeyValueChangeKey, AnyObject>>,
            _context: *mut c_void,
        ) {
            report(self.ivars());
        }
    }

    unsafe impl NSObjectProtocol for SiteDelegate {}

    unsafe impl WKNavigationDelegate for SiteDelegate {
        #[unsafe(method(webView:decidePolicyForNavigationAction:decisionHandler:))]
        fn decide_action(
            &self,
            _view: &WKWebView,
            action: &WKNavigationAction,
            decide: &DynBlock<dyn Fn(WKNavigationActionPolicy)>,
        ) {
            // SAFETY: main thread; `shouldPerformDownload` is asked for only where it exists (macOS 11.3).
            let (url, main, download) = unsafe {
                (
                    request_url(&action.request()),
                    action.targetFrame().is_some_and(|frame| frame.isMainFrame()),
                    action.respondsToSelector(sel!(shouldPerformDownload)) && action.shouldPerformDownload(),
                )
            };
            // A link to a new window has no target frame. WebKit asks for the window next, and gets none.
            let blocked = refusal(&url, main).or(download.then_some("download"));
            decide.call((if blocked.is_some() {
                WKNavigationActionPolicy::Cancel
            } else {
                WKNavigationActionPolicy::Allow
            },));
            if let Some(blocked) = blocked {
                self.ivars().emit(json!({ "blocked": blocked }));
            }
        }

        #[unsafe(method(webView:decidePolicyForNavigationResponse:decisionHandler:))]
        fn decide_response(
            &self,
            _view: &WKWebView,
            response: &WKNavigationResponse,
            decide: &DynBlock<dyn Fn(WKNavigationResponsePolicy)>,
        ) {
            // SAFETY: main thread, live arguments.
            let download = unsafe { !response.canShowMIMEType() || is_attachment(response) };
            decide.call((if download {
                WKNavigationResponsePolicy::Cancel
            } else {
                WKNavigationResponsePolicy::Allow
            },));
            if download {
                self.ivars().emit(json!({ "blocked": "download" }));
            }
        }

        #[unsafe(method(webView:didStartProvisionalNavigation:))]
        fn started(&self, _view: &WKWebView, _navigation: Option<&WKNavigation>) {
            let Owner { id, serial } = self.ivars();
            with_site(id, *serial, |site| site.provisional = true);
            self.ivars().emit(json!({ "loading": true }));
        }

        #[unsafe(method(webView:didCommitNavigation:))]
        fn committed(&self, _view: &WKWebView, _navigation: Option<&WKNavigation>) {
            let Owner { id, serial } = self.ivars();
            with_site(id, *serial, |site| site.provisional = false);
            report(self.ivars());
        }

        #[unsafe(method(webView:didFinishNavigation:))]
        fn finished(&self, _view: &WKWebView, _navigation: Option<&WKNavigation>) {
            let Owner { id, serial } = self.ivars();
            self.ivars().emit(json!({ "loading": false }));
            report(self.ivars());
            if with_site(id, *serial, |site| site.shown) == Some(true) {
                capture(id, *serial, None);
            }
        }

        #[unsafe(method(webView:didFailNavigation:withError:))]
        fn failed(&self, _view: &WKWebView, _navigation: Option<&WKNavigation>, error: &NSError) {
            self.load_failed(error);
        }

        #[unsafe(method(webView:didFailProvisionalNavigation:withError:))]
        fn failed_provisional(&self, _view: &WKWebView, _navigation: Option<&WKNavigation>, error: &NSError) {
            self.load_failed(error);
        }

        #[unsafe(method(webViewWebContentProcessDidTerminate:))]
        fn terminated(&self, _view: &WKWebView) {
            let Owner { id, serial } = self.ivars();
            fail(id, *serial, "The page stopped working.");
        }
    }

    // A page's `alert`, `confirm`, `prompt`, and file inputs need panels from this delegate. It has
    // none, so WebKit dismisses them. `window.close()` is ignored; only the card's button closes a page.
    unsafe impl WKUIDelegate for SiteDelegate {
        #[unsafe(method_id(webView:createWebViewWithConfiguration:forNavigationAction:windowFeatures:))]
        fn create_window(
            &self,
            _view: &WKWebView,
            _configuration: &WKWebViewConfiguration,
            action: &WKNavigationAction,
            _features: &WKWindowFeatures,
        ) -> Option<Retained<WKWebView>> {
            // SAFETY: main thread, live argument.
            let request = unsafe { action.request() };
            let url = request_url(&request);
            self.ivars()
                .emit(json!({ "blocked": "popup", "target": is_web_url(&url).then_some(url) }));
            None
        }

        #[unsafe(method(webView:requestMediaCapturePermissionForOrigin:initiatedByFrame:type:decisionHandler:))]
        fn media_permission(
            &self,
            _view: &WKWebView,
            _origin: &WKSecurityOrigin,
            _frame: &WKFrameInfo,
            kind: WKMediaCaptureType,
            decide: &DynBlock<dyn Fn(WKPermissionDecision)>,
        ) {
            decide.call((WKPermissionDecision::Deny,));
            let detail = match kind {
                WKMediaCaptureType::Camera => "the camera",
                WKMediaCaptureType::Microphone => "the microphone",
                _ => "the camera and microphone",
            };
            self.ivars()
                .emit(json!({ "blocked": "permission", "detail": detail }));
        }
    }
);

impl SiteDelegate {
    fn new(owner: Owner, mtm: MainThreadMarker) -> Retained<Self> {
        let delegate = Self::alloc(mtm).set_ivars(owner);
        // SAFETY: the designated initializer of `NSObject`.
        unsafe { msg_send![super(delegate), init] }
    }

    fn load_failed(&self, error: &NSError) {
        let owner = self.ivars();
        with_site(&owner.id, owner.serial, |site| site.provisional = false);
        owner.emit(json!({ "loading": false }));
        // The page shown before is still there, at its own address.
        report(owner);
        // WebKit reports a canceled load, and one the policy above refused, as failures too.
        let code = error.code();
        let web = error.domain().to_string() == "NSURLErrorDomain";
        match code {
            -999 if web => {}
            // Expired, untrusted, unknown root, and not yet valid.
            -1204..=-1201 if web => owner.emit(json!({ "blocked": "certificate" })),
            _ if web => {
                owner.emit(json!({ "blocked": "load", "detail": error.localizedDescription().to_string() }));
            }
            _ => {}
        }
    }
}

fn request_url(request: &NSURLRequest) -> String {
    request
        .URL()
        .and_then(|url| url.absoluteString())
        .map(|url| url.to_string())
        .unwrap_or_default()
}

/// Whether the server asked for the response to be saved rather than shown.
unsafe fn is_attachment(response: &WKNavigationResponse) -> bool {
    // SAFETY: the caller passes a live response; the header getter exists since macOS 10.15.
    let response = unsafe { response.response() };
    response
        .downcast_ref::<NSHTTPURLResponse>()
        .filter(|response| response.respondsToSelector(sel!(valueForHTTPHeaderField:)))
        .and_then(|response| response.valueForHTTPHeaderField(ns_string!("Content-Disposition")))
        .is_some_and(|value| {
            value
                .to_string()
                .trim_start()
                .to_ascii_lowercase()
                .starts_with("attachment")
        })
}

/// The page's address, title, and history. Only addresses a card can save are reported, and only
/// once a navigation has replaced the page.
fn report(owner: &Owner) {
    let Some((view, provisional)) = with_site(&owner.id, owner.serial, |site| (site.view.clone(), site.provisional))
    else {
        return;
    };
    // SAFETY: main thread, live page.
    let (url, title, back, forward) = unsafe { (view.URL(), view.title(), view.canGoBack(), view.canGoForward()) };
    let title = title.map(|title| title.to_string()).unwrap_or_default();
    let mut event = json!({ "title": title, "back": back, "forward": forward });
    let url = url
        .and_then(|url| url.absoluteString())
        .map(|url| url.to_string())
        .unwrap_or_default();
    if !provisional && is_web_url(&url) {
        event["url"] = json!(url);
    }
    emit(&owner.id, event);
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
    if site.focused {
        focus_app();
    }
    // SAFETY: main thread; the observers were added in `open` and are removed once.
    unsafe {
        for key in OBSERVED {
            site.view
                .removeObserver_forKeyPath(&site.delegate, &NSString::from_str(key));
        }
        site.view.setNavigationDelegate(None);
        site.view.setUIDelegate(None);
        site.view.stopLoading();
    }
    site.view.removeFromSuperview();
}

/// The app's own webview: the one in the window that is not a website.
fn main_view(window: &NSWindow) -> Option<Retained<WKWebView>> {
    let mut views: Vec<Retained<NSView>> = window.contentView().into_iter().collect();
    while let Some(view) = views.pop() {
        if !view.isKindOfClass(SiteView::class())
            && let Some(main) = view.downcast_ref::<WKWebView>()
        {
            return Some(main.retain());
        }
        views.extend(view.subviews().to_vec());
    }
    None
}

/// Returns the keyboard to the canvas.
fn focus_app() {
    let Some(window) = with(|views| views.window.clone()) else {
        return;
    };
    if let Some(main) = main_view(&window) {
        window.makeFirstResponder(Some(&main));
    }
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

/// Pages that exist now, for the tests.
#[doc(hidden)]
pub fn count() -> usize {
    with(|views| views.sites.len()).unwrap_or_default()
}

/// The native view of a card's page, for the tests.
#[doc(hidden)]
pub fn page(id: &str) -> Option<Retained<WKWebView>> {
    with(|views| views.sites.get(id).map(|site| Retained::into_super(site.view.clone()))).flatten()
}

pub fn sync(app: &AppHandle, layout: Layout) {
    let Some(mtm) = MainThreadMarker::new() else { return };
    if VIEWS.with_borrow(Option::is_none) {
        let Some(window) = app
            .get_webview_window("main")
            .and_then(|window| window.ns_window().ok())
        else {
            return;
        };
        // SAFETY: Tauri returns its live `NSWindow`, and this is the main thread.
        let Some(window) = (unsafe { Retained::retain(window.cast::<NSWindow>()) }) else {
            return;
        };
        let host = Arc::clone(&app.state::<Arc<Host>>());
        attach(window, move |event| host.emit(event), mtm);
        let store = profile(mtm);
        with(|views| views.store = store);
    }
    apply(layout, mtm);
}

/// Shows pages in `window`, above its webview, and reports to `emit`.
#[doc(hidden)]
pub fn attach(window: Retained<NSWindow>, emit: impl Fn(Value) + 'static, mtm: MainThreadMarker) {
    // SAFETY: main thread.
    let store = unsafe { WKWebsiteDataStore::nonPersistentDataStore(mtm) };
    let views = Views {
        emit: Rc::new(emit),
        window,
        store,
        sites: HashMap::new(),
        seq: 0,
        serial: 0,
    };
    VIEWS.with_borrow_mut(|current| *current = Some(views));
}

/// The websites' own store, which keeps sign-ins. Older systems can only share the app's, so their
/// sign-ins end with the app.
fn profile(mtm: MainThreadMarker) -> Retained<WKWebsiteDataStore> {
    // SAFETY: main thread; the identifier is not zero.
    unsafe {
        if available!(macos = 14.0) {
            // Changing this would sign everyone out.
            let id = NSUUID::from_bytes(*b"TerminalCanvasWS");
            WKWebsiteDataStore::dataStoreForIdentifier(&id, mtm)
        } else {
            WKWebsiteDataStore::nonPersistentDataStore(mtm)
        }
    }
}

/// Removes every website's cookies and data, then calls `done`.
pub fn sign_out(done: impl FnOnce() + 'static, mtm: MainThreadMarker) {
    let store = with(|views| views.store.clone()).unwrap_or_else(|| profile(mtm));
    let done = Cell::new(Some(done));
    let finished = RcBlock::new(move || {
        if let Some(done) = done.take() {
            done();
        }
    });
    // SAFETY: main thread; WebKit calls the block once.
    unsafe {
        let types = WKWebsiteDataStore::allWebsiteDataTypes(mtm);
        store.removeDataOfTypes_modifiedSince_completionHandler(&types, &NSDate::distantPast(), &finished);
    }
}

#[doc(hidden)]
pub fn apply(layout: Layout, mtm: MainThreadMarker) {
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
                site.place = page.view;
                site.serial
            })
        })
        .flatten();
        match known {
            Some(serial) => place(&page.id, serial),
            None => open(page.id, page.url, page.view, mtm),
        }
    }
}

fn open(id: String, url: String, view: Option<View>, mtm: MainThreadMarker) {
    let opened = with(|views| {
        views.serial += 1;
        (views.serial, views.window.clone(), views.store.clone())
    });
    let Some((serial, window, store)) = opened else { return };
    let parent = main_view(&window).and_then(|main| Some((main.clone(), unsafe { main.superview() }?)));
    let Some((main, parent)) = parent else {
        return emit(&id, json!({ "failed": "The website view could not be created." }));
    };
    let owner = || Owner { id: id.clone(), serial };
    let frame = NSRect::new(NSPoint::new(OFFSCREEN, 0.0), NSSize::new(1.0, 1.0));
    let delegate = SiteDelegate::new(owner(), mtm);
    // SAFETY: main thread. A new configuration has no script handlers or custom schemes; developer
    // tools, element fullscreen, magnification, and swipe navigation are off unless enabled.
    let page = unsafe {
        let configuration = WKWebViewConfiguration::new(mtm);
        configuration.setWebsiteDataStore(&store);
        let page = SiteView::new(owner(), &configuration, frame, mtm);
        page.setNavigationDelegate(Some(ProtocolObject::from_ref(&*delegate)));
        page.setUIDelegate(Some(ProtocolObject::from_ref(&*delegate)));
        for key in OBSERVED {
            page.addObserver_forKeyPath_options_context(
                &delegate,
                &NSString::from_str(key),
                NSKeyValueObservingOptions::New,
                null_mut(),
            );
        }
        page
    };
    page.setHidden(true);
    if !parent.isFlipped() {
        // Stays the same distance from the top while the window resizes, until the renderer moves it.
        page.setAutoresizingMask(NSAutoresizingMaskOptions::ViewMinYMargin);
    }
    parent.addSubview_positioned_relativeTo(&page, NSWindowOrderingMode::Above, Some(&main));
    with(|views| {
        views.sites.insert(
            id.clone(),
            Site {
                serial,
                view: page.clone(),
                delegate,
                url: url.clone(),
                place: view,
                shown: false,
                focused: false,
                provisional: false,
                epoch: 0,
            },
        )
    });
    place(&id, serial);
    load(&page, &url);
}

fn load(page: &WKWebView, url: &str) {
    if let Some(url) = NSURL::URLWithString(&NSString::from_str(url)) {
        // SAFETY: main thread, live page.
        unsafe { page.loadRequest(&NSURLRequest::requestWithURL(&url)) };
    }
}

/// Where `view` is in the coordinates of the main webview's parent, in points.
fn frame(window: &NSWindow, view: View) -> Option<NSRect> {
    let main = main_view(window)?;
    // SAFETY: main thread, live view.
    let parent = unsafe { main.superview() }?;
    let scale = window.backingScaleFactor();
    let area = main.frame();
    let [x, y, w, h] = [view.x, view.y, view.w, view.h].map(|value| f64::from(value) / scale);
    let top = if parent.isFlipped() {
        area.origin.y + y
    } else {
        area.origin.y + area.size.height - y - h
    };
    Some(NSRect::new(NSPoint::new(area.origin.x + x, top), NSSize::new(w, h)))
}

/// Shows a page where its card is, or replaces it with a fresh picture and hides it.
fn place(id: &str, serial: u64) {
    enum Step {
        Show(View),
        Hide(u64, bool),
    }
    let Some(window) = with(|views| views.window.clone()) else {
        return;
    };
    let step = with_site(id, serial, |site| {
        let step = match site.place {
            Some(view) => {
                site.epoch += 1;
                site.shown = true;
                Step::Show(view)
            }
            None if site.shown => {
                site.epoch += 1;
                site.shown = false;
                Step::Hide(site.epoch, site.focused)
            }
            None => return None,
        };
        Some((site.view.clone(), step))
    })
    .flatten();
    match step {
        Some((page, Step::Show(view))) => {
            let Some(frame) = frame(&window, view) else { return };
            page.setFrame(frame);
            // Page zoom needs macOS 11; before it, the page keeps its own size inside the card.
            if page.respondsToSelector(sel!(setPageZoom:)) {
                // SAFETY: main thread, live page.
                unsafe { page.setPageZoom(view.zoom) };
            }
            page.setHidden(false);
        }
        Some((page, Step::Hide(epoch, focused))) => {
            // Off the window at once, but not hidden until its picture is taken.
            page.setFrameOrigin(NSPoint::new(OFFSCREEN, 0.0));
            if focused {
                focus_app();
            }
            capture(id, serial, Some(epoch));
        }
        None => {}
    }
}

/// Sends the renderer a picture of the page, then hides it if `hide` still applies. A page that
/// cannot be captured keeps its earlier picture.
fn capture(id: &str, serial: u64, hide: Option<u64>) {
    let Some(page) = with_site(id, serial, |site| site.view.clone()) else {
        return;
    };
    let owner = id.to_owned();
    let finished = RcBlock::new(move |image: *mut NSImage, _error: *mut NSError| {
        // SAFETY: WebKit passes a live image or null, on the main thread.
        let picture = unsafe { image.as_ref() }.and_then(jpeg).unwrap_or_default();
        if !picture.is_empty() && with_site(&owner, serial, |_| ()).is_some() {
            let encoded = base64::engine::general_purpose::STANDARD.encode(picture);
            emit(
                &owner,
                json!({ "snapshot": format!("data:image/jpeg;base64,{encoded}") }),
            );
        }
        let parked = with_site(&owner, serial, |site| {
            (Some(site.epoch) == hide).then(|| site.view.clone())
        });
        if let Some(Some(page)) = parked {
            page.setHidden(true);
        }
    });
    // SAFETY: main thread, live page; WebKit copies the block.
    unsafe { page.takeSnapshotWithConfiguration_completionHandler(None, &finished) };
}

fn jpeg(image: &NSImage) -> Option<Vec<u8>> {
    let bitmap = NSBitmapImageRep::imageRepWithData(&*image.TIFFRepresentation()?)?;
    // SAFETY: no properties are passed.
    let data = unsafe { bitmap.representationUsingType_properties(NSBitmapImageFileType::JPEG, &NSDictionary::new()) }?;
    (data.len() <= SNAPSHOT_MAX).then(|| data.to_vec())
}

pub fn command(command: Command) {
    let page = with(|views| {
        let window = views.window.clone();
        let site = views.sites.get_mut(command.id())?;
        if let Command::Navigate { url, .. } = &command {
            site.url.clone_from(url);
        }
        Some((window, site.view.clone(), site.url.clone(), site.shown))
    })
    .flatten();
    let Some((window, page, url, shown)) = page else { return };
    // SAFETY: main thread, live page.
    unsafe {
        match command {
            Command::Navigate { .. } => load(&page, &url),
            Command::Back { .. } => drop(page.goBack()),
            Command::Forward { .. } => drop(page.goForward()),
            Command::Reload { .. } if page.URL().is_none() => load(&page, &url),
            Command::Reload { .. } => drop(page.reload()),
            Command::Focus { .. } => {
                if shown {
                    window.makeFirstResponder(Some(&page));
                }
            }
            // WebKit has no public way to open its inspector, and the private one can dock it over the
            // app. The page is offered to Safari's Develop menu instead, from macOS 13.3.
            Command::Devtools { id } => {
                let inspectable = page.respondsToSelector(sel!(setInspectable:));
                if inspectable {
                    page.setInspectable(true);
                }
                emit(&id, json!({ "inspectable": inspectable }));
            }
        }
    }
}
