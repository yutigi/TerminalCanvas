//! Direct public media requests. The desktop webview itself has no Internet access.
use std::net::IpAddr;
use std::time::Duration;

use reqwest::{Client, Url, header::LOCATION, redirect::Policy};
use tokio::{net::lookup_host, sync::Semaphore, time::timeout};

use crate::image_preview::{Kind, Preview};

const BLOCKED: &str = "Only public HTTP and HTTPS media URLs on standard ports are supported.";
const FAILED: &str = "Could not load this preview from the Internet.";

fn public(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => {
            let [a, b, c, _] = v4.octets();
            !v4.is_private()
                && !v4.is_loopback()
                && !v4.is_link_local()
                && !v4.is_documentation()
                && a != 0
                && a < 224
                && !matches!(
                    (a, b, c),
                    (100, 64..=127, _) | (192, 0, 0) | (192, 88, 99) | (198, 18..=19, _)
                )
        }
        IpAddr::V6(v6) => {
            let [a, b, ..] = v6.segments();
            (0x2000..=0x3fff).contains(&a)
                && !matches!((a, b), (0x2001, 0..=0x1ff | 0xdb8) | (0x2002, _) | (0x3fff, 0..=0xfff))
        }
    }
}

fn validate(url: &Url) -> Result<&str, String> {
    let host = url.host_str().ok_or(BLOCKED)?;
    if !matches!(url.scheme(), "https" | "http")
        || url.port().is_some()
        || !url.username().is_empty()
        || url.password().is_some()
        || url.as_str().len() > 4096
        || host.ends_with('.')
        || !host.contains('.')
        || host.ends_with(".local")
        || host.ends_with(".localhost")
    {
        return Err(BLOCKED.into());
    }
    Ok(host)
}

fn kind(url: &Url) -> Result<Kind, String> {
    if let Some((_, ext)) = url.path().rsplit_once('.')
        && let Ok(format) = Kind::extension(ext)
    {
        return Ok(format);
    }
    if url
        .query_pairs()
        .any(|(key, value)| key == "format" && Kind::extension(&value) == Ok(Kind::Image))
    {
        return Ok(Kind::Image);
    }
    Err("Use a direct image, Markdown or video URL.".into())
}

async fn download(mut url: Url, format: Kind) -> Result<Vec<u8>, String> {
    let _ = rustls::crypto::ring::default_provider().install_default();
    for _ in 0..=3 {
        let host = validate(&url)?;
        // Pin the validated answers for exactly this request, including on every redirect.
        let addresses: Vec<_> = lookup_host((host, url.port_or_known_default().ok_or(BLOCKED)?))
            .await
            .map_err(|_| FAILED)?
            .collect();
        if addresses.is_empty() || addresses.iter().any(|addr| !public(addr.ip())) {
            return Err(BLOCKED.into());
        }
        let client = Client::builder()
            .no_proxy()
            .redirect(Policy::none())
            .resolve_to_addrs(host, &addresses)
            .build()
            .map_err(|_| FAILED)?;
        let response = client.get(url.clone()).send().await.map_err(|_| FAILED)?;
        if response.status().is_redirection() {
            let location = response
                .headers()
                .get(LOCATION)
                .and_then(|v| v.to_str().ok())
                .ok_or(FAILED)?;
            let next = url.join(location).map_err(|_| BLOCKED)?;
            if url.scheme() == "https" && next.scheme() != "https" {
                return Err(BLOCKED.into());
            }
            url = next;
            continue;
        }
        if !response.status().is_success() {
            return Err(format!("Preview unavailable (HTTP {}).", response.status().as_u16()));
        }
        if response
            .content_length()
            .is_some_and(|size| size > format.limit() as u64)
        {
            return Err(format.size_error().into());
        }
        return crate::http::body(response, format.limit())
            .await
            .map_err(|_| FAILED)?
            .ok_or_else(|| format.size_error().into());
    }
    Err("Too many redirects.".into())
}

pub async fn fetch(reference: &str) -> Result<Preview, String> {
    static SLOTS: Semaphore = Semaphore::const_new(3);
    let url = Url::parse(reference).map_err(|_| BLOCKED)?;
    validate(&url)?;
    let format = kind(&url)?;
    let _permit = SLOTS.acquire().await.map_err(|_| FAILED)?;
    let bytes = timeout(Duration::from_secs(15), download(url, format))
        .await
        .map_err(|_| "Preview request timed out.")??;
    tokio::task::spawn_blocking(move || format.preview(bytes, true))
        .await
        .map_err(|_| FAILED)?
}

#[cfg(test)]
#[tokio::test]
#[ignore = "requires a public Internet connection"]
async fn live_web_preview() {
    let result = fetch("https://www.rust-lang.org/logos/rust-logo-256x256.png")
        .await
        .unwrap();
    assert!(matches!(result, Preview::Image(data) if data.starts_with("data:image/png;base64,")));
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_public_destinations_are_allowed() {
        for ip in [
            "127.0.0.1",
            "10.0.2.5",
            "172.20.0.1",
            "169.254.169.254",
            "100.64.0.1",
            "198.18.0.1",
            "192.168.0.1",
            "0.0.0.0",
            "::1",
            "::ffff:127.0.0.1",
            "fe80::1",
            "fd00::1",
            "2001:db8::1",
        ] {
            assert!(!public(ip.parse().unwrap()), "{ip}");
        }
        assert!(public("1.1.1.1".parse().unwrap()));
        assert!(public("2606:4700:4700::1111".parse().unwrap()));
        for url in [
            "file:///tmp/a.png",
            "https://localhost/a.jpg",
            "http://host.local/a.png",
            "https://user:password@example.org/b.png",
            "http://example.org:8080/a.gif",
        ] {
            assert!(validate(&Url::parse(url).unwrap()).is_err());
        }
        assert!(kind(&Url::parse("https://example.org/readme").unwrap()).is_err());
        assert!(kind(&Url::parse("https://example.org/file?format=jpg").unwrap()) == Ok(Kind::Image));
    }

    #[tokio::test]
    async fn refuses_private_ips_before_connecting() {
        for url in [
            "http://127.0.0.1/x.jpg",
            "http://2130706433/sample.mp4",
            "http://[::1]/readme.md",
        ] {
            assert_eq!(fetch(url).await.unwrap_err(), BLOCKED);
        }
    }
}
