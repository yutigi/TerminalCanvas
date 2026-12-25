//! Small requests the host makes for the renderer, whose CSP allows no other server.

use std::sync::OnceLock;
use std::time::Duration;

use reqwest::{Client, Response, redirect::Policy};

/// A client without cookies that follows no redirects, so a request, and any key it carries,
/// reaches only the server it names.
pub fn client() -> Result<&'static Client, String> {
    static CLIENT: OnceLock<Result<Client, String>> = OnceLock::new();
    CLIENT
        .get_or_init(|| {
            // Fails only when a provider is already set, which then serves as well.
            let _ = rustls::crypto::ring::default_provider().install_default();
            Client::builder()
                .timeout(Duration::from_secs(10))
                .redirect(Policy::none())
                .build()
                .map_err(|error| error.to_string())
        })
        .as_ref()
        .map_err(Clone::clone)
}

/// The whole answer, or `None` when it is longer than `limit` bytes.
pub async fn body(mut response: Response, limit: usize) -> reqwest::Result<Option<Vec<u8>>> {
    let mut answer = Vec::new();
    while let Some(chunk) = response.chunk().await? {
        if answer.len() + chunk.len() > limit {
            return Ok(None);
        }
        answer.extend_from_slice(&chunk);
    }
    Ok(Some(answer))
}
