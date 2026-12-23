//! Website cards: what the renderer may ask for, checked before it reaches a native view.
//!
//! Websites run in their own native views (`website_views`), outside Tauri: they get no
//! IPC, no app commands, and no capability. Only the main webview can call these functions, and a
//! page only reports back through host events. Other platforms show a placeholder in the card.

use std::collections::HashSet;

use serde::Deserialize;
use serde_json::Value;
use tauri::AppHandle;
use tc_core::websites::{LIMIT, is_web_url};

/// Every open page. A page missing from the list is closed.
#[derive(Debug, Deserialize, PartialEq)]
pub struct Layout {
    /// Grows with every call, so one that arrives late is ignored.
    pub seq: u64,
    pub pages: Vec<Page>,
}

#[derive(Debug, Deserialize, PartialEq)]
pub struct Page {
    pub id: String,
    /// The address to open the page with. Later navigation uses [`Command`].
    pub url: String,
    /// Where the live page is, or `None` while its card shows a snapshot.
    pub view: Option<View>,
}

/// A live page's place in the window's client area, in physical pixels.
#[derive(Debug, Clone, Copy, Deserialize, PartialEq)]
pub struct View {
    pub x: i32,
    pub y: i32,
    pub w: i32,
    pub h: i32,
    pub zoom: f64,
}

#[derive(Debug, Deserialize, PartialEq)]
#[serde(tag = "action", rename_all = "lowercase")]
pub enum Command {
    Navigate { id: String, url: String },
    Back { id: String },
    Forward { id: String },
    Reload { id: String },
    Focus { id: String },
    Devtools { id: String },
}

impl Command {
    pub fn id(&self) -> &str {
        match self {
            Command::Navigate { id, .. }
            | Command::Back { id }
            | Command::Forward { id }
            | Command::Reload { id }
            | Command::Focus { id }
            | Command::Devtools { id } => id,
        }
    }
}

const INVALID: &str = "Invalid website request.";

fn valid_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 80 && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
}

pub fn parse_layout(payload: &Value) -> Result<Layout, String> {
    let layout = Layout::deserialize(payload).map_err(|_| INVALID)?;
    if layout.pages.len() > LIMIT {
        return Err(format!("Up to {LIMIT} websites can be open at once."));
    }
    let mut ids = HashSet::new();
    let valid = layout.pages.iter().all(|page| {
        valid_id(&page.id)
            && ids.insert(page.id.as_str())
            && is_web_url(&page.url)
            && page.view.is_none_or(|view| {
                (0..=32_000).contains(&view.x)
                    && (0..=32_000).contains(&view.y)
                    && (1..=16_384).contains(&view.w)
                    && (1..=16_384).contains(&view.h)
                    && (0.25..=5.0).contains(&view.zoom)
            })
    });
    if valid { Ok(layout) } else { Err(INVALID.into()) }
}

pub fn parse_command(payload: &Value) -> Result<Command, String> {
    let command = Command::deserialize(payload).map_err(|_| INVALID)?;
    let address = match &command {
        Command::Navigate { url, .. } => is_web_url(url),
        _ => true,
    };
    if address && valid_id(command.id()) {
        Ok(command)
    } else {
        Err(INVALID.into())
    }
}

/// The shortcut for a page's developer tools. Unlike the others, it leaves the keyboard with the page.
#[cfg(any(windows, target_os = "macos", test))]
pub const DEVTOOLS_KEY: &str = "F12";

/// The app shortcut a key press in a website runs instead of reaching the page. Everything else
/// belongs to the page. `Alt` never matches, because AltGr arrives as Ctrl+Alt.
#[cfg(any(windows, target_os = "macos", test))]
pub fn shortcut(virtual_key: u32, ctrl: bool, shift: bool, alt: bool) -> Option<&'static str> {
    match (virtual_key, ctrl, shift, alt) {
        (0x45, true, true, false) => Some("e"),
        (0x46, true, true, false) => Some("f"),
        (0x50, true, true, false) => Some("p"),
        (0x21, true, true, false) => Some("PageUp"),
        (0x22, true, true, false) => Some("PageDown"),
        (0x4c, true, false, false) => Some("l"),
        (0x54, true, false, false) => Some("t"),
        (0x57, true, false, false) => Some("w"),
        (0x09, true, false, false) => Some("NextTab"),
        (0x09, true, true, false) => Some("PreviousTab"),
        (0x7b, false, false, false) => Some(DEVTOOLS_KEY),
        _ => None,
    }
}

/// The Windows key code [`shortcut`] expects for a macOS key, named by its unmodified character.
#[cfg(any(target_os = "macos", test))]
pub fn mac_virtual_key(characters: &str) -> Option<u32> {
    match characters {
        "e" | "E" => Some(0x45),
        "f" | "F" => Some(0x46),
        "l" | "L" => Some(0x4c),
        "p" | "P" => Some(0x50),
        "t" | "T" => Some(0x54),
        "w" | "W" => Some(0x57),
        // Shift turns Tab into a back tab.
        "\t" | "\u{19}" => Some(0x09),
        "\u{f70f}" => Some(0x7b),
        "\u{f72c}" => Some(0x21),
        "\u{f72d}" => Some(0x22),
        _ => None,
    }
}

/// Why a page may not go to `url`, or `None` when it may. Frames inside a page, and new windows,
/// may also use the addresses pages make for themselves.
#[cfg(any(target_os = "macos", test))]
pub fn refusal(url: &str, main_frame: bool) -> Option<&'static str> {
    if tc_core::websites::may_open(url) {
        return None;
    }
    let scheme = url.split(':').next().unwrap_or_default().to_ascii_lowercase();
    match scheme.as_str() {
        "" | "about" | "blob" | "data" if !main_frame => None,
        "" | "http" | "https" | "about" | "blob" | "data" | "file" | "javascript" => Some("address"),
        _ => Some("scheme"),
    }
}

#[cfg(not(any(windows, target_os = "macos")))]
const UNSUPPORTED: &str = "Live websites are available on Windows and macOS only.";

pub fn sync(app: &AppHandle, payload: &Value) -> Result<(), String> {
    let layout = parse_layout(payload)?;
    #[cfg(any(windows, target_os = "macos"))]
    return on_main(app, move |app| crate::website_views::sync(app, layout));
    #[cfg(not(any(windows, target_os = "macos")))]
    {
        let _ = (app, layout);
        Err(UNSUPPORTED.into())
    }
}

pub fn command(app: &AppHandle, payload: &Value) -> Result<(), String> {
    let command = parse_command(payload)?;
    #[cfg(any(windows, target_os = "macos"))]
    return on_main(app, move |_| crate::website_views::command(command));
    #[cfg(not(any(windows, target_os = "macos")))]
    {
        let _ = (app, command);
        Err(UNSUPPORTED.into())
    }
}

/// A renderer that starts again owns no pages yet.
pub fn reset(app: &AppHandle) {
    #[cfg(any(windows, target_os = "macos"))]
    let _ = on_main(app, |_| crate::website_views::reset());
    #[cfg(not(any(windows, target_os = "macos")))]
    let _ = app;
}

#[cfg(any(windows, target_os = "macos"))]
fn on_main(app: &AppHandle, task: impl FnOnce(&AppHandle) + Send + 'static) -> Result<(), String> {
    let handle = app.clone();
    app.run_on_main_thread(move || task(&handle))
        .map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn page(id: &str, url: &str) -> Value {
        json!({ "id": id, "url": url, "view": { "x": 10, "y": 20, "w": 600, "h": 400, "zoom": 1 } })
    }

    #[test]
    fn layouts_accept_only_bounded_pages_with_web_addresses() {
        let layout = parse_layout(&json!({ "seq": 3, "pages": [page("a", "https://example.com/"),
            { "id": "b", "url": "http://localhost:3000/", "view": null }] }))
        .unwrap();
        assert_eq!(layout.seq, 3);
        assert_eq!(layout.pages[0].view.unwrap().w, 600);
        assert_eq!(layout.pages[1].view, None);
        for url in [
            "file:///C:/",
            "javascript:alert(1)",
            "https://a:b@example.com/",
            "http://",
        ] {
            assert!(
                parse_layout(&json!({ "seq": 1, "pages": [page("a", url)] })).is_err(),
                "{url}"
            );
        }
        for (key, value) in [("x", -1), ("w", 0), ("h", 20_000), ("zoom", 9)] {
            let mut bad = page("a", "https://example.com/");
            bad["view"][key] = json!(value);
            assert!(parse_layout(&json!({ "seq": 1, "pages": [bad] })).is_err(), "{key}");
        }
        let twice = json!({ "seq": 1, "pages": [page("a", "https://a.example/"), page("a", "https://b.example/")] });
        assert!(parse_layout(&twice).is_err());
        let many: Vec<Value> = (0..=LIMIT)
            .map(|index| page(&format!("p{index}"), "https://example.com/"))
            .collect();
        assert!(parse_layout(&json!({ "seq": 1, "pages": many[..LIMIT] })).is_ok());
        assert_eq!(
            parse_layout(&json!({ "seq": 1, "pages": many })).unwrap_err(),
            "Up to 8 websites can be open at once."
        );
    }

    #[test]
    fn commands_are_a_closed_set() {
        assert_eq!(
            parse_command(&json!({ "id": "a", "action": "back" })).unwrap(),
            Command::Back { id: "a".into() }
        );
        assert_eq!(
            parse_command(&json!({ "id": "a", "action": "devtools" })).unwrap(),
            Command::Devtools { id: "a".into() }
        );
        assert!(parse_command(&json!({ "id": "a", "action": "navigate", "url": "https://example.com/" })).is_ok());
        for bad in [
            json!({ "id": "a", "action": "navigate", "url": "file:///C:/" }),
            json!({ "id": "a", "action": "navigate" }),
            json!({ "id": "a", "action": "script", "url": "https://example.com/" }),
            json!({ "id": "a b", "action": "back" }),
            json!(null),
        ] {
            assert!(parse_command(&bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn refused_addresses_say_whether_they_would_open_another_app() {
        for (url, main_frame, expected) in [
            ("https://example.com/", true, None),
            ("http://localhost:3000/", false, None),
            ("about:blank", false, None),
            ("about:srcdoc", false, None),
            ("blob:https://example.com/1", false, None),
            ("about:blank", true, Some("address")),
            ("data:text/html,hi", true, Some("address")),
            ("file:///etc/hosts", false, Some("address")),
            ("https://user:secret@example.com/", true, Some("address")),
            ("mailto:someone@example.com", true, Some("scheme")),
            ("ssh://example.com", false, Some("scheme")),
            ("tauri://localhost/index.html", true, Some("scheme")),
        ] {
            assert_eq!(refusal(url, main_frame), expected, "{url} {main_frame}");
        }
    }

    #[test]
    fn mac_keys_run_the_same_shortcuts() {
        let run = |characters: &str, shift| shortcut(mac_virtual_key(characters)?, true, shift, false);
        assert_eq!(run("E", true), Some("e"));
        assert_eq!(run("l", false), Some("l"));
        assert_eq!(run("\u{f72d}", true), Some("PageDown"));
        assert_eq!(run("t", false), Some("t"));
        assert_eq!(run("\u{19}", true), Some("PreviousTab"));
        assert_eq!(
            shortcut(mac_virtual_key("\u{f70f}").unwrap(), false, false, false),
            Some("F12")
        );
        assert_eq!(run("c", false), None);
        assert_eq!(run("", true), None);
    }

    #[test]
    fn pages_keep_every_key_except_the_listed_app_shortcuts() {
        assert_eq!(shortcut(0x45, true, true, false), Some("e"));
        assert_eq!(shortcut(0x22, true, true, false), Some("PageDown"));
        assert_eq!(shortcut(0x4c, true, false, false), Some("l"));
        assert_eq!(shortcut(0x7b, false, false, false), Some("F12"));
        assert_eq!(shortcut(0x54, true, false, false), Some("t"));
        assert_eq!(shortcut(0x57, true, false, false), Some("w"));
        assert_eq!(shortcut(0x09, true, false, false), Some("NextTab"));
        assert_eq!(shortcut(0x09, true, true, false), Some("PreviousTab"));
        for (key, ctrl, shift, alt) in [
            (0x45, true, false, false),
            (0x45, true, true, true),
            (0x4c, true, true, false),
            (0x43, true, false, false),
            (0x7b, false, true, false),
            (0x7b, true, false, false),
            (0x09, false, false, false),
            (0x09, false, true, false),
            (0x54, true, true, false),
            (0x57, true, true, false),
            (0x0d, false, false, false),
        ] {
            assert_eq!(shortcut(key, ctrl, shift, alt), None);
        }
    }
}
