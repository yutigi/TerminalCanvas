//! Serve validated preview bytes from the app origin under the existing CSP.

use std::borrow::Cow;
use std::collections::VecDeque;
use std::ops::Range;
use std::sync::Mutex;

use tauri::http::{Method, Request, Response, StatusCode, header};
use uuid::Uuid;

pub const PATH: &str = "/terminal-preview-video/";

struct Clip {
    id: String,
    mime: &'static str,
    bytes: Vec<u8>,
}

#[derive(Default)]
pub struct VideoPreviews(Mutex<VecDeque<Clip>>);

impl VideoPreviews {
    pub fn insert(&self, mime: &'static str, bytes: Vec<u8>) -> String {
        let id = Uuid::new_v4().simple().to_string();
        let url = format!("{PATH}{id}");
        let mut clips = self.0.lock().unwrap();
        clips.truncate(1);
        clips.push_front(Clip { id, mime, bytes });
        url
    }

    pub fn respond(&self, request: &Request<Vec<u8>>, response: &mut Response<Cow<'static, [u8]>>) {
        let uri = request.uri();
        if !matches!(
            (uri.scheme_str(), uri.host()),
            (Some("tauri"), Some("localhost")) | (Some("http" | "https"), Some("tauri.localhost"))
        ) {
            return;
        }
        let Some(id) = uri.path().strip_prefix(PATH) else {
            return;
        };
        let builder = Response::builder()
            .header(header::CACHE_CONTROL, "no-store")
            .header(header::X_CONTENT_TYPE_OPTIONS, "nosniff")
            .header(header::CONTENT_SECURITY_POLICY, "default-src 'none'; sandbox");
        let clips = self.0.lock().unwrap();
        let result = match clips.iter().find(|clip| clip.id == id) {
            Some(clip) if matches!(*request.method(), Method::GET | Method::HEAD) => clip.respond(request, builder),
            Some(_) => builder
                .status(StatusCode::METHOD_NOT_ALLOWED)
                .header(header::ALLOW, "GET, HEAD")
                .body(Cow::Borrowed(&[][..])),
            None => builder.status(StatusCode::NOT_FOUND).body(Cow::Borrowed(&[][..])),
        };
        *response = result.expect("static video response headers");
    }
}

impl Clip {
    fn respond(
        &self,
        request: &Request<Vec<u8>>,
        mut response: tauri::http::response::Builder,
    ) -> tauri::http::Result<Response<Cow<'static, [u8]>>> {
        let size = self.bytes.len();
        let range = match request.headers().get(header::RANGE) {
            Some(value) if request.method() == Method::GET => {
                let Some(range) = value.to_str().ok().and_then(|value| byte_range(value, size)) else {
                    return response
                        .status(StatusCode::RANGE_NOT_SATISFIABLE)
                        .header(header::CONTENT_RANGE, format!("bytes */{size}"))
                        .body(Cow::Borrowed(&[][..]));
                };
                response = response.status(StatusCode::PARTIAL_CONTENT).header(
                    header::CONTENT_RANGE,
                    format!("bytes {}-{}/{size}", range.start, range.end - 1),
                );
                range
            }
            _ => 0..size,
        };
        let length = range.len();
        let body = if request.method() == Method::HEAD {
            Cow::Borrowed(&[][..])
        } else {
            Cow::Owned(self.bytes[range].to_vec())
        };
        response
            .header(header::CONTENT_TYPE, self.mime)
            .header(header::CONTENT_LENGTH, length)
            .header(header::ACCEPT_RANGES, "bytes")
            .body(body)
    }
}

fn byte_range(value: &str, size: usize) -> Option<Range<usize>> {
    let (start, end) = value.strip_prefix("bytes=")?.split_once('-')?;
    if start.is_empty() {
        let suffix = end.parse::<usize>().ok()?;
        return (suffix > 0).then_some(size.saturating_sub(suffix)..size);
    }
    let start = start.parse::<usize>().ok()?;
    let end = if end.is_empty() {
        size
    } else {
        end.parse::<usize>().ok()?.saturating_add(1).min(size)
    };
    (start < end).then_some(start..end)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn videos_support_byte_ranges_on_the_app_origin() {
        let clips = VideoPreviews::default();
        let url = clips.insert("video/mp4", b"video bytes".to_vec());
        for origin in ["tauri://localhost", "http://tauri.localhost"] {
            let mut response = Response::default();
            let request = Request::get(format!("{origin}{url}"))
                .header(header::RANGE, "bytes=1-3")
                .body(vec![])
                .unwrap();
            clips.respond(&request, &mut response);
            assert_eq!(response.status(), StatusCode::PARTIAL_CONTENT);
            assert_eq!(response.headers()[header::CONTENT_RANGE], "bytes 1-3/11");
            assert_eq!(response.headers()[header::CONTENT_TYPE], "video/mp4");
            assert_eq!(response.headers()[header::CACHE_CONTROL], "no-store");
            assert_eq!(response.body().as_ref(), b"ide");
        }
        assert_eq!(byte_range("bytes=2-", 11), Some(2..11));
        assert_eq!(byte_range("bytes=-2", 11), Some(9..11));
        assert_eq!(byte_range("bytes=11-", 11), None);
        assert_eq!(byte_range("bytes=0-3,5-", 11), None);

        for _ in 0..2 {
            clips.insert("video/webm", b"another clip".to_vec());
        }
        let request = Request::get(format!("tauri://localhost{url}")).body(vec![]).unwrap();
        let mut response = Response::default();
        clips.respond(&request, &mut response);
        assert_eq!(response.status(), StatusCode::NOT_FOUND);
    }
}
