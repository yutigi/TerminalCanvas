//! Website cards: what the renderer may ask for, checked before it reaches a native view.
//!
//! Websites run in their own WebView2 views (`website_views`), outside Tauri: they get no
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
}

impl Command {
    pub fn id(&self) -> &str {
        match self {
            Command::Navigate { id, .. }
            | Command::Back { id }
            | Command::Forward { id }
            | Command::Reload { id }
            | Command::Focus { id } => id,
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

/// The app shortcut a key press in a website runs instead of reaching the page. Everything else
/// belongs to the page. `Alt` never matches, because AltGr arrives as Ctrl+Alt.
#[cfg(any(windows, test))]
pub fn shortcut(virtual_key: u32, ctrl: bool, shift: bool, alt: bool) -> Option<&'static str> {
    match (virtual_key, ctrl, shift, alt) {
        (0x45, true, true, false) => Some("e"),
        (0x46, true, true, false) => Some("f"),
        (0x50, true, true, false) => Some("p"),
        (0x21, true, true, false) => Some("PageUp"),
        (0x22, true, true, false) => Some("PageDown"),
        (0x4c, true, false, false) => Some("l"),
        _ => None,
    }
}

#[cfg(not(windows))]
const UNSUPPORTED: &str = "Live websites are available on Windows only.";

pub fn sync(app: &AppHandle, payload: &Value) -> Result<(), String> {
    let layout = parse_layout(payload)?;
    #[cfg(windows)]
    return on_main(app, move |app| crate::website_views::sync(app, layout));
    #[cfg(not(windows))]
    {
        let _ = (app, layout);
        Err(UNSUPPORTED.into())
    }
}

pub fn command(app: &AppHandle, payload: &Value) -> Result<(), String> {
    let command = parse_command(payload)?;
    #[cfg(windows)]
    return on_main(app, move |_| crate::website_views::command(command));
    #[cfg(not(windows))]
    {
        let _ = (app, command);
        Err(UNSUPPORTED.into())
    }
}

/// A renderer that starts again owns no pages yet.
pub fn reset(app: &AppHandle) {
    #[cfg(windows)]
    let _ = on_main(app, |_| crate::website_views::reset());
    #[cfg(not(windows))]
    let _ = app;
}

#[cfg(windows)]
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
    fn pages_keep_every_key_except_the_listed_app_shortcuts() {
        assert_eq!(shortcut(0x45, true, true, false), Some("e"));
        assert_eq!(shortcut(0x22, true, true, false), Some("PageDown"));
        assert_eq!(shortcut(0x4c, true, false, false), Some("l"));
        for (key, ctrl, shift, alt) in [
            (0x45, true, false, false),
            (0x45, true, true, true),
            (0x4c, true, true, false),
            (0x43, true, false, false),
            (0x0d, false, false, false),
        ] {
            assert_eq!(shortcut(key, ctrl, shift, alt), None);
        }
    }
}
