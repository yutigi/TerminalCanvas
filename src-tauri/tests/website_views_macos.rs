//! Website cards on real `WKWebView` pages. Every page comes from the local server below.
//!
//! WebKit needs the main thread, so this runs without the standard test harness. On other
//! platforms it does nothing; Windows is covered by `tests/e2e/websites.test.cjs`.

#[cfg(not(target_os = "macos"))]
fn main() {}

#[cfg(target_os = "macos")]
fn main() {
    native::run();
}

#[cfg(target_os = "macos")]
#[allow(unsafe_code)]
mod native {
    use std::cell::RefCell;
    use std::io::{Read, Write};
    use std::net::{TcpListener, TcpStream};
    use std::rc::Rc;
    use std::sync::{Arc, Mutex};
    use std::time::{Duration, Instant};

    use block2::RcBlock;
    use objc2::rc::Retained;
    use objc2::runtime::AnyObject;
    use objc2::{MainThreadMarker, MainThreadOnly, sel};
    use objc2_app_kit::{
        NSApplication, NSApplicationActivationPolicy, NSBackingStoreType, NSEvent, NSEventModifierFlags, NSEventType,
        NSWindow, NSWindowStyleMask,
    };
    use objc2_foundation::{
        NSDate, NSDefaultRunLoopMode, NSError, NSObjectProtocol, NSPoint, NSRect, NSRunLoop, NSSize, NSString,
    };
    use objc2_web_kit::{WKWebView, WKWebViewConfiguration};
    use serde_json::{Value, json};
    use terminal_canvas::website_views as views;
    use terminal_canvas::websites::{parse_command, parse_layout};

    const HOME: &str = "<!doctype html><title>Fixture home</title><body style=\"margin:0;background:#2563eb\">\
        <h1>Live page</h1><script>window.clicks = 0; document.cookie = 'fixture=1'</script>";

    /// Answers each request with a page that refuses framing, and records its path.
    fn serve() -> (u16, Arc<Mutex<Vec<String>>>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let requests = Arc::new(Mutex::new(Vec::new()));
        let seen = Arc::clone(&requests);
        std::thread::spawn(move || {
            for stream in listener.incoming().flatten() {
                let seen = Arc::clone(&seen);
                std::thread::spawn(move || answer(stream, &seen));
            }
        });
        (port, requests)
    }

    fn answer(mut stream: TcpStream, seen: &Mutex<Vec<String>>) {
        let mut request = Vec::new();
        let mut buffer = [0; 4096];
        while !request.windows(4).any(|end| end == b"\r\n\r\n") {
            match stream.read(&mut buffer) {
                Ok(read) if read > 0 => request.extend_from_slice(&buffer[..read]),
                _ => return,
            }
        }
        let request = String::from_utf8_lossy(&request);
        let path = request.split(' ').nth(1).unwrap_or("/").to_owned();
        seen.lock().unwrap().push(path.clone());
        let body = match path.as_str() {
            "/" => HOME.to_owned(),
            _ => format!("<!doctype html><title>{path}</title><body>{path}"),
        };
        let disposition = match path.as_str() {
            "/file" => "Content-Disposition: attachment; filename=\"fixture.html\"\r\n",
            _ => "",
        };
        let _ = write!(
            stream,
            "HTTP/1.1 200 OK\r\nContent-Type: text/html\r\nContent-Length: {}\r\n{disposition}\
             X-Frame-Options: DENY\r\nConnection: close\r\n\r\n{body}",
            body.len()
        );
    }

    fn pump() {
        let until = NSDate::dateWithTimeIntervalSinceNow(0.02);
        // SAFETY: the main run loop on the main thread, in its default mode.
        NSRunLoop::mainRunLoop().runMode_beforeDate(unsafe { NSDefaultRunLoopMode }, &until);
        // Without an input source the call above returns at once.
        std::thread::sleep(Duration::from_millis(2));
    }

    #[track_caller]
    fn until(what: &str, events: &Events, mut check: impl FnMut() -> bool) {
        let started = Instant::now();
        while !check() {
            assert!(
                started.elapsed() < Duration::from_secs(20),
                "Timed out: {what}\nEvents: {}",
                events.describe()
            );
            pump();
        }
    }

    #[derive(Clone, Default)]
    struct Events(Rc<RefCell<Vec<Value>>>);

    impl Events {
        fn clear(&self) {
            self.0.borrow_mut().clear();
        }

        fn any(&self, check: impl Fn(&Value) -> bool) -> bool {
            self.0.borrow().iter().any(check)
        }

        fn last(&self, key: &str) -> Option<Value> {
            self.0.borrow().iter().rev().find_map(|event| event.get(key).cloned())
        }

        /// The events, without the pictures.
        fn describe(&self) -> String {
            let mut events = self.0.borrow().clone();
            for event in &mut events {
                if event.get("snapshot").is_some() {
                    event["snapshot"] = json!("…");
                }
            }
            json!(events).to_string()
        }
    }

    struct Page {
        id: &'static str,
        events: Events,
    }

    impl Page {
        fn view(&self) -> Retained<WKWebView> {
            views::page(self.id).expect("The page is open.")
        }

        /// Runs a script as if the user had started it, and returns its result as text.
        #[track_caller]
        fn script(&self, source: &str) -> String {
            let result = Rc::new(RefCell::new(None));
            let write = Rc::clone(&result);
            let done = RcBlock::new(move |value: *mut AnyObject, error: *mut NSError| {
                // SAFETY: WebKit passes live objects or null.
                let text = unsafe {
                    match (value.as_ref(), error.as_ref()) {
                        (_, Some(error)) => format!("error: {}", error.localizedDescription()),
                        (Some(value), None) => value
                            .downcast_ref::<NSString>()
                            .map_or_else(|| "not text".to_owned(), NSString::to_string),
                        (None, None) => String::new(),
                    }
                };
                *write.borrow_mut() = Some(text);
            });
            // SAFETY: main thread, live page.
            unsafe {
                self.view()
                    .evaluateJavaScript_completionHandler(&NSString::from_str(source), Some(&done));
            }
            until(source, &self.events, || result.borrow().is_some());
            result.take().unwrap()
        }

        #[track_caller]
        fn blocked(&self, source: &str, reason: &str) {
            self.events.clear();
            self.script(&format!("{source}; ''"));
            until(source, &self.events, || {
                self.events.any(|event| event["blocked"] == reason)
            });
        }

        /// Waits for a load that began after the events were last cleared. WebKit can change the address
        /// before the load starts, while the last event about loading is still the previous page's.
        #[track_caller]
        fn arrives(&self, url: &str) {
            until(url, &self.events, || {
                self.events.any(|event| event["loading"] == true)
                    && self.events.last("url") == Some(json!(url))
                    && self.events.last("loading") == Some(json!(false))
            });
        }
    }

    fn command(value: Value) {
        views::command(parse_command(&value).unwrap());
    }

    pub fn run() {
        let mtm = MainThreadMarker::new().expect("This test runs on the main thread.");
        let app = NSApplication::sharedApplication(mtm);
        app.setActivationPolicy(NSApplicationActivationPolicy::Accessory);
        let (port, requests) = serve();
        let origin = format!("http://127.0.0.1:{port}");

        // The app's window: its own webview fills the content view.
        let area = NSRect::new(NSPoint::new(0.0, 0.0), NSSize::new(900.0, 700.0));
        // SAFETY: main thread; the window is kept until the process ends.
        let (window, main) = unsafe {
            let window = NSWindow::initWithContentRect_styleMask_backing_defer(
                NSWindow::alloc(mtm),
                area,
                NSWindowStyleMask::Titled,
                NSBackingStoreType::Buffered,
                false,
            );
            window.setReleasedWhenClosed(false);
            let main =
                WKWebView::initWithFrame_configuration(WKWebView::alloc(mtm), area, &WKWebViewConfiguration::new(mtm));
            window.contentView().unwrap().addSubview(&main);
            (window, main)
        };
        window.orderFrontRegardless();
        let scale = window.backingScaleFactor();

        let events = Events::default();
        let sink = events.clone();
        views::attach(window.clone(), move |event| sink.0.borrow_mut().push(event), mtm);
        let page = Page {
            id: "one",
            events: events.clone(),
        };
        let pixels = |points: f64| (points * scale) as i64;
        let layout = |seq: u64, live: bool, url: &str| {
            let view =
                json!({ "x": pixels(50.0), "y": pixels(80.0), "w": pixels(600.0), "h": pixels(400.0), "zoom": 1 });
            let page = json!({ "id": "one", "url": url, "view": if live { view } else { Value::Null } });
            parse_layout(&json!({ "seq": seq, "pages": [page] })).unwrap()
        };
        let home = format!("{origin}/");

        // A page that refuses framing opens where its card is, measured from the top left.
        views::apply(layout(1, true, &home), mtm);
        page.arrives(&home);
        until("the page title is reported", &events, || {
            events.last("title") == Some(json!("Fixture home"))
        });
        let frame = page.view().frame();
        assert_eq!(
            (frame.origin.x, frame.size.width, frame.size.height),
            (50.0, 600.0, 400.0)
        );
        let top = main.frame().size.height - frame.origin.y - frame.size.height;
        assert!((top - 80.0).abs() < 1.0, "The page is {top} points from the top.");
        until("a picture after loading", &events, || events.last("snapshot").is_some());
        let picture = events.last("snapshot").unwrap();
        assert!(picture.as_str().unwrap().starts_with("data:image/jpeg;base64,/9j/"));

        // Nothing of the app is reachable from the page.
        let reach = page.script(
            "JSON.stringify(['__TAURI__', '__TAURI_INTERNALS__', 'terminalCanvas', 'ipc'].filter(name => name in window)
                .concat(Object.keys(window.webkit?.messageHandlers || {})))",
        );
        assert_eq!(reach, "[]");

        // Hiding keeps the running page and takes a picture; showing brings the same page back.
        page.script("window.clicks = 7; ''");
        events.clear();
        views::apply(layout(2, false, &home), mtm);
        assert!(
            page.view().frame().origin.x < -1000.0,
            "The page leaves the window at once."
        );
        until("hidden with a picture", &events, || {
            page.view().isHidden() && events.last("snapshot").is_some()
        });
        views::apply(layout(1, true, &home), mtm);
        assert!(page.view().isHidden(), "A late layout is ignored.");
        views::apply(layout(3, true, &home), mtm);
        assert!(!page.view().isHidden());
        assert_eq!(page.script("String(window.clicks)"), "7");

        // The address follows links, script changes, and Back.
        page.script("history.pushState(null, '', '/pushed'); ''");
        let pushed = format!("{origin}/pushed");
        until("a script changed the address", &events, || {
            events.last("url") == Some(json!(pushed))
        });
        let next = format!("{origin}/next");
        events.clear();
        command(json!({ "id": "one", "action": "navigate", "url": next }));
        page.arrives(&next);
        assert_eq!(events.last("back"), Some(json!(true)));
        events.clear();
        command(json!({ "id": "one", "action": "back" }));
        page.arrives(&pushed);

        // Every other way out is refused and reported.
        page.blocked("location.href = 'tc-fixture-app:open'", "scheme");
        // WebKit can drop a local file, and an address with a password, before it asks the app.
        // Either way the page stays.
        for address in ["http://user:secret@127.0.0.1:1/", "file:///etc/hosts"] {
            events.clear();
            page.script(&format!("location.href = '{address}'; ''"));
            let started = Instant::now();
            while started.elapsed() < Duration::from_secs(2) && !events.any(|event| event["blocked"] == "address") {
                pump();
            }
            assert!(
                !events
                    .any(|event| event["loading"] == true || event.get("url").is_some_and(|url| *url != json!(pushed))),
                "The page left for {address}: {}",
                events.describe()
            );
            assert_eq!(page.script("location.href"), pushed);
        }
        page.blocked("location.href = '/file'", "download");
        page.blocked("window.open('/popup')", "popup");
        assert_eq!(events.last("target"), Some(json!(format!("{origin}/popup"))));
        assert!(!requests.lock().unwrap().iter().any(|path| path == "/popup"));
        // A port that was just free has no server. WebKit refuses well-known ones, such as 9, by itself.
        let closed = TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap();
        events.clear();
        command(json!({ "id": "one", "action": "navigate", "url": format!("http://{closed}/") }));
        until("a page that cannot load", &events, || {
            events.any(|event| {
                event["blocked"] == "load" && event["detail"].as_str().is_some_and(|text| !text.is_empty())
            })
        });
        assert_eq!(views::count(), 1);

        // The page takes the keyboard, gives app shortcuts back, and returns it when hidden.
        let focused = |expected: bool| events.last("focused") == Some(json!(expected));
        command(json!({ "id": "one", "action": "focus" }));
        assert!(focused(true), "{}", events.describe());
        let press = |characters: &str, flags: NSEventModifierFlags| {
            let characters = NSString::from_str(characters);
            let event = NSEvent::keyEventWithType_location_modifierFlags_timestamp_windowNumber_context_characters_charactersIgnoringModifiers_isARepeat_keyCode(
                NSEventType::KeyDown, NSPoint::new(0.0, 0.0), flags, 0.0, window.windowNumber(), None, &characters, &characters, false, 0,
            )
            .unwrap();
            page.view().performKeyEquivalent(&event)
        };
        events.clear();
        assert!(press("E", NSEventModifierFlags::Command | NSEventModifierFlags::Shift));
        assert_eq!(events.last("shortcut"), Some(json!("e")));
        assert!(focused(false), "The shortcut returns the keyboard to the app.");
        events.clear();
        press("E", NSEventModifierFlags::Command | NSEventModifierFlags::Shift);
        assert_eq!(
            events.last("shortcut"),
            None,
            "Only the page with the keyboard runs shortcuts."
        );
        command(json!({ "id": "one", "action": "focus" }));
        events.clear();
        assert!(press("\u{f70f}", NSEventModifierFlags::Function));
        assert_eq!(events.last("shortcut"), Some(json!("F12")));
        assert_eq!(events.last("focused"), None, "F12 leaves the keyboard with the page.");
        command(json!({ "id": "one", "action": "devtools" }));
        let inspectable = page.view().respondsToSelector(sel!(setInspectable:));
        assert_eq!(events.last("inspectable"), Some(json!(inspectable)));
        // SAFETY: main thread, live page, and the property exists.
        assert!(!inspectable || unsafe { page.view().isInspectable() });
        views::apply(layout(4, false, &home), mtm);
        assert!(focused(false), "Hiding the page returns the keyboard to the app.");

        // Pages share one session that the app's own webview does not.
        let two = json!({ "id": "two", "url": next, "view": { "x": 0, "y": 0, "w": 300, "h": 300, "zoom": 0.6 } });
        let one = json!({ "id": "one", "url": home, "view": null });
        events.clear();
        views::apply(parse_layout(&json!({ "seq": 5, "pages": [one, two] })).unwrap(), mtm);
        page.arrives(&next);
        let second = Page {
            id: "two",
            events: events.clone(),
        };
        assert_eq!(second.script("document.cookie"), "fixture=1");
        // SAFETY: main thread, live views.
        unsafe {
            assert!(!second.view().configuration().websiteDataStore().isPersistent());
            assert!((second.view().pageZoom() - 0.6).abs() < 0.001);
        }

        // Closing a card frees its page.
        let closing = second.view();
        views::apply(parse_layout(&json!({ "seq": 6, "pages": [] })).unwrap(), mtm);
        assert_eq!(views::count(), 0);
        // SAFETY: main thread, live view.
        assert!(unsafe { closing.superview() }.is_none());
        println!("Website cards work on WKWebView at {scale}x.");
    }
}
