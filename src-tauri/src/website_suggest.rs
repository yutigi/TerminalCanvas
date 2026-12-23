//! Google's suggestions for words typed in a website card's address bar, as Chrome shows them.
//!
//! The renderer asks only while the setting is on and Google is the search engine, and never sends
//! what looks like an address. A request carries the words alone: no cookies, and nothing about the
//! app or the workspace. Test builds ask only a server that the test names.

use std::sync::OnceLock;
use std::time::Duration;

use reqwest::{Client, Url, redirect::Policy};
use serde_json::Value;

const ENDPOINT: &str = "https://www.google.com/complete/search";
const TIMEOUT: Duration = Duration::from_secs(3);
const TEXT_LIMIT: usize = 200;
const ANSWER_LIMIT: usize = 64 * 1024;
const SUGGESTION_LIMIT: usize = 10;

fn endpoint() -> Option<String> {
    if cfg!(feature = "e2e") {
        std::env::var("TC_E2E_SUGGEST_URL").ok()
    } else {
        Some(ENDPOINT.into())
    }
}

fn client() -> Result<&'static Client, String> {
    static CLIENT: OnceLock<Result<Client, String>> = OnceLock::new();
    CLIENT
        .get_or_init(|| {
            // Fails only when a provider is already set, which then serves as well.
            let _ = rustls::crypto::ring::default_provider().install_default();
            Client::builder()
                .timeout(TIMEOUT)
                .redirect(Policy::none())
                .build()
                .map_err(|error| error.to_string())
        })
        .as_ref()
        .map_err(Clone::clone)
}

/// Searches that start with or relate to `text`. Long text is not worth completing.
pub async fn suggest(text: &str) -> Result<Vec<String>, String> {
    let text = text.trim();
    let Some(endpoint) = endpoint().filter(|_| !text.is_empty() && text.chars().count() <= TEXT_LIMIT) else {
        return Ok(Vec::new());
    };
    let query = [("client", "firefox"), ("ie", "utf-8"), ("oe", "utf-8"), ("q", text)];
    let url = Url::parse_with_params(&endpoint, query).map_err(|error| error.to_string())?;
    let failed = |error: reqwest::Error| error.without_url().to_string();
    let mut response = client()?.get(url).send().await.map_err(failed)?;
    if !response.status().is_success() {
        return Err(format!("Search suggestions are not available ({}).", response.status()));
    }
    let mut answer = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(failed)? {
        if answer.len() + chunk.len() > ANSWER_LIMIT {
            return Err("The search suggestions are too long.".into());
        }
        answer.extend_from_slice(&chunk);
    }
    Ok(parse(&answer))
}

/// Reads `["typed", ["suggestion", …], …]`. Anything else has no suggestions.
fn parse(answer: &[u8]) -> Vec<String> {
    let answer: Value = serde_json::from_slice(answer).unwrap_or_default();
    let found = answer.get(1).and_then(Value::as_array).into_iter().flatten();
    found
        .filter_map(Value::as_str)
        .map(str::trim)
        .filter(|text| !text.is_empty() && text.chars().count() <= TEXT_LIMIT && !text.contains(char::is_control))
        .map(String::from)
        .take(SUGGESTION_LIMIT)
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn answers_are_read_and_limited() {
        let answer = r#"["อา",["อากาศวันนี้"," rust lang ","",7,"a\nb"],[],{"google:suggestsubtypes":[[512]]}]"#;
        assert_eq!(parse(answer.as_bytes()), ["อากาศวันนี้", "rust lang"]);
        let many = serde_json::to_vec(&("a", vec!["ab"; 50])).unwrap();
        assert_eq!(parse(&many).len(), SUGGESTION_LIMIT);
        let long = serde_json::to_vec(&("a", ["a".repeat(TEXT_LIMIT + 1)])).unwrap();
        for bad in [&long[..], b"<html>", b"{}", b"[]", br#"["a","b"]"#] {
            assert!(parse(bad).is_empty());
        }
    }
}
