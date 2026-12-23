//! The address rules for website cards.
//!
//! A website card is stored as a sticky note whose text is the page's address, marked with
//! `website: true`. Older versions drop the mark and show the note, so they still open the
//! workspace (see `docs/decisions/website-cards.md`).

use std::collections::HashSet;

use ada_url::Url;
use serde::{Deserialize, Serialize};
use serde_json::Value;

/// The longest address a card saves, in bytes.
pub const URL_MAX: usize = 4096;
/// The most pages open at once.
pub const LIMIT: usize = 8;
/// The most tabs one website card saves.
pub const TAB_LIMIT: usize = 32;

/// One tab of a website card. Its ID is unique within the card and names the tab's page.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Tab {
    pub id: u32,
    pub url: String,
}

/// The tabs of a website card. A card that never had a second tab saves none.
#[derive(Debug, Clone, PartialEq)]
pub struct Tabs {
    pub tabs: Vec<Tab>,
    /// The ID of the tab in front, whose address is also the card's text.
    pub active: u32,
    /// Listed down the left side instead of along the top.
    pub vertical: bool,
}

impl Tabs {
    /// Reads the tabs of a card whose text is `address`, or `None` when they do not fit it.
    pub fn read(item: &Value, address: &str) -> Option<Tabs> {
        let tabs = Vec::<Tab>::deserialize(item.get("tabs")?).ok()?;
        let active = u32::try_from(item.get("tab")?.as_u64()?).ok()?;
        let mut ids = HashSet::new();
        let valid = tabs.len() <= TAB_LIMIT
            && tabs.iter().all(|tab| ids.insert(tab.id) && is_web_url(&tab.url))
            && tabs.iter().any(|tab| tab.id == active && tab.url == address);
        valid.then(|| Tabs {
            tabs,
            active,
            vertical: item.get("tabSide").and_then(Value::as_str) == Some("left"),
        })
    }
}

/// Whether a website card may navigate to `url`: HTTP or HTTPS with a host, without credentials.
pub fn may_open(url: &str) -> bool {
    if url.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return false;
    }
    Url::parse(url, None).is_ok_and(|url| {
        matches!(url.protocol(), "http:" | "https:")
            && !url.hostname().is_empty()
            && url.username().is_empty()
            && url.password().is_empty()
    })
}

/// Whether `url` can be the saved address of a website card.
pub fn is_web_url(url: &str) -> bool {
    url.len() <= URL_MAX && may_open(url)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_plain_http_and_https_addresses_open() {
        for url in [
            "https://example.com/",
            "http://localhost:3000/app?x=1#y",
            "http://[::1]:8080/",
        ] {
            assert!(is_web_url(url), "{url}");
        }
        for url in [
            "",
            "example.com",
            "https://",
            "https://exa mple.com/",
            "https://example.com/\nhttps://other.example/",
            "https://user@example.com/",
            "https://user:secret@example.com/",
            "file:///C:/Windows/win.ini",
            "javascript:alert(1)",
            "data:text/html,hi",
            "blob:https://example.com/1",
            "about:blank",
            "edge://settings",
            "tauri://localhost/index.html",
            "tc-asset://images/a.png",
            "mailto:someone@example.com",
        ] {
            assert!(!may_open(url), "{url}");
        }
        let long = format!("https://example.com/{}", "a".repeat(URL_MAX));
        assert!(may_open(&long) && !is_web_url(&long));
    }
}
