//! Local files previewed inside desktop terminals.

use std::fs::{self, File};
use std::io::{self, Read};
use std::path::{Path, PathBuf};

use base64::Engine;
use tauri::Url;
use tc_core::assets::{IMAGE_BYTES, detect_image};

const INVALID_PATH: &str = "Only local file paths can be previewed.";
const INVALID_TYPE: &str = "Only PNG, JPEG, GIF, WebP, Markdown and supported video files can be previewed.";
pub const NEEDS_CLICK: &str = "Click the terminal path or URL to preview the file.";
const INVALID_SIZE: &str = "Images must be between 1 byte and 15 MB.";

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    Image,
    Markdown,
    Video,
}

#[derive(Debug)]
pub enum Preview {
    Image(String),
    Markdown(String),
    Video { mime: &'static str, bytes: Vec<u8> },
}

impl Kind {
    pub fn extension(extension: &str) -> Result<Self, String> {
        match extension.to_ascii_lowercase().as_str() {
            "png" | "jpg" | "jpeg" | "webp" | "gif" => Ok(Self::Image),
            "md" | "markdown" => Ok(Self::Markdown),
            "mp4" | "m4v" | "mov" | "webm" => Ok(Self::Video),
            _ => Err(INVALID_TYPE.into()),
        }
    }

    pub fn limit(self) -> usize {
        match self {
            Self::Image => IMAGE_BYTES,
            Self::Markdown => 512 * 1024,
            Self::Video => 32 * 1024 * 1024,
        }
    }

    pub fn size_error(self) -> &'static str {
        match self {
            Self::Image => INVALID_SIZE,
            Self::Markdown => "Markdown files must be between 1 byte and 512 KB.",
            Self::Video => "Video clips must be between 1 byte and 32 MB.",
        }
    }

    pub fn preview(self, bytes: Vec<u8>, from_web: bool) -> Result<Preview, String> {
        if bytes.is_empty() || bytes.len() > self.limit() {
            return Err(self.size_error().into());
        }
        match self {
            Self::Markdown => {
                let text = std::str::from_utf8(&bytes).map_err(|_| "Expected UTF-8 Markdown.")?;
                if text.contains('\0') {
                    return Err("Expected UTF-8 Markdown.".into());
                }
                Ok(Preview::Markdown(markdown(text)))
            }
            Self::Video => {
                let mime = if bytes.starts_with(b"\x1a\x45\xdf\xa3") {
                    "video/webm"
                } else if bytes.get(4..8) == Some(b"ftyp") {
                    if bytes.get(8..12) == Some(b"qt  ") {
                        "video/quicktime"
                    } else {
                        "video/mp4"
                    }
                } else {
                    return Err("Expected an MP4, MOV or WebM clip.".into());
                };
                Ok(Preview::Video { mime, bytes })
            }
            Self::Image => {
                let image = detect_image(&bytes).map_err(|error| error.to_string())?;
                if from_web && !decodes_cheaply(&bytes)? {
                    return Err("Web image previews must be no larger than 24 megapixels.".into());
                }
                Ok(Preview::Image(data_uri(image.mime(), &bytes)))
            }
        }
    }
}

/// Limits what the webview decodes from the web, and from local files nobody clicked.
fn decodes_cheaply(bytes: &[u8]) -> Result<bool, String> {
    let size = imagesize::blob_size(bytes).map_err(|_| INVALID_TYPE)?;
    Ok(size.width.saturating_mul(size.height) <= 24_000_000)
}

fn data_uri(mime: &str, bytes: &[u8]) -> String {
    format!(
        "data:{mime};base64,{}",
        base64::engine::general_purpose::STANDARD.encode(bytes)
    )
}

fn markdown(text: &str) -> String {
    use pulldown_cmark::{Event, Options, Parser, Tag, TagEnd, html};

    // Never pass through embedded HTML or destinations. Preserve labels and alt text
    // without creating links, loading nested images or exposing navigation to the webview.
    let options = Options::ENABLE_TABLES | Options::ENABLE_STRIKETHROUGH | Options::ENABLE_TASKLISTS;
    let events = Parser::new_ext(text, options).filter_map(|event| match event {
        Event::Html(raw) | Event::InlineHtml(raw) => Some(Event::Text(raw)),
        Event::Start(Tag::Link { .. } | Tag::Image { .. }) | Event::End(TagEnd::Link | TagEnd::Image) => None,
        other => Some(other),
    });
    let mut output = String::new();
    html::push_html(&mut output, events);
    output
}

fn kind(path: &Path) -> Result<Kind, String> {
    Kind::extension(path.extension().and_then(|ext| ext.to_str()).unwrap_or_default())
}

pub(crate) fn local_file(reference: &str, cwd: &Path, home: &Path) -> Result<PathBuf, String> {
    if reference.is_empty() || reference.len() > 4096 || reference.chars().any(char::is_control) {
        return Err(INVALID_PATH.into());
    }
    let path = if reference
        .get(..5)
        .is_some_and(|scheme| scheme.eq_ignore_ascii_case("file:"))
    {
        if !reference[5..].starts_with('/') || reference.contains('\\') {
            return Err(INVALID_PATH.into());
        }
        let url = Url::parse(reference).map_err(|_| INVALID_PATH)?;
        if url.host_str().is_some() || url.query().is_some() || url.fragment().is_some() {
            return Err(INVALID_PATH.into());
        }
        url.to_file_path().map_err(|_| INVALID_PATH)?
    } else if let Some(relative) = reference.strip_prefix("~/").or_else(|| reference.strip_prefix("~\\")) {
        if relative.starts_with(['/', '\\']) || relative.contains(':') {
            return Err(INVALID_PATH.into());
        }
        home.join(relative)
    } else if Path::new(reference).is_absolute() {
        PathBuf::from(reference)
    } else {
        // Reject URLs, Windows drive-relative paths, and Windows rooted paths without a drive.
        if reference.contains(':') || reference.starts_with('\\') || Path::new(reference).has_root() {
            return Err(INVALID_PATH.into());
        }
        cwd.join(reference)
    };
    if !local_path(&path, false) || path.to_string_lossy().chars().any(char::is_control) {
        return Err(INVALID_PATH.into());
    }
    Ok(path)
}

#[cfg(windows)]
pub(crate) fn local_path(path: &Path, canonical: bool) -> bool {
    use std::path::{Component, Prefix};

    let mut parts = path.components();
    // Only drive-letter paths. Reject UNC shares, device namespaces, and alternate data streams.
    let disk = matches!(parts.next(), Some(Component::Prefix(prefix)) if match prefix.kind() {
        Prefix::Disk(_) => true,
        Prefix::VerbatimDisk(_) => canonical,
        _ => false,
    });
    disk && path.is_absolute()
        && parts.all(|part| !matches!(part, Component::Normal(name) if name.to_string_lossy().contains(':')))
}

#[cfg(not(windows))]
pub(crate) fn local_path(path: &Path, _: bool) -> bool {
    path.is_absolute() && !path.as_os_str().as_encoded_bytes().starts_with(b"//")
}

#[cfg(unix)]
fn open(path: &Path) -> io::Result<File> {
    use rustix::fs::{Mode, OFlags};

    // Even if the file is swapped after the metadata check, opening a FIFO cannot block.
    Ok(rustix::fs::open(
        path,
        OFlags::RDONLY | OFlags::CLOEXEC | OFlags::NONBLOCK | OFlags::NOFOLLOW,
        Mode::empty(),
    )?
    .into())
}

#[cfg(not(unix))]
fn open(path: &Path) -> io::Result<File> {
    File::open(path)
}

fn read_error(error: io::Error) -> String {
    match error.kind() {
        io::ErrorKind::NotFound => "Image file not found.".into(),
        io::ErrorKind::PermissionDenied => "Permission denied reading the image.".into(),
        _ => format!("Could not read the image: {error}"),
    }
}

/// Reads a local file to preview. Terminal output alone can ask for an `automatic` preview, so those
/// are limited to images small enough to decode as a thumbnail; everything else needs a click.
pub fn read(reference: &str, cwd: &Path, home: &Path, automatic: bool) -> Result<Preview, String> {
    let path = local_file(reference, cwd, home)?;
    let format = kind(&path)?;
    if automatic && format != Kind::Image {
        return Err(NEEDS_CLICK.into());
    }
    let path = fs::canonicalize(path).map_err(read_error)?;
    if !local_path(&path, true) || kind(&path)? != format {
        return Err(INVALID_PATH.into());
    }
    if !fs::metadata(&path).map_err(read_error)?.is_file() {
        return Err("The path must point to a regular file.".into());
    }
    let file = open(&path).map_err(read_error)?;
    let metadata = file.metadata().map_err(read_error)?;
    if !metadata.is_file() {
        return Err("The path must point to a regular file.".into());
    }
    if metadata.len() == 0 || metadata.len() > format.limit() as u64 {
        return Err(format.size_error().into());
    }
    let mut bytes = Vec::new();
    file.take(format.limit() as u64 + 1)
        .read_to_end(&mut bytes)
        .map_err(read_error)?;
    if automatic && !decodes_cheaply(&bytes)? {
        return Err("Click the path to preview this large image.".into());
    }
    format.preview(bytes, false)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn markdown_formats_text_without_active_elements() {
        let html = markdown(
            "# Test\n\n**bold** and [text](javascript:bad) ![alt](https://example.org/i.png)\n\n<img src=x onerror=bad>\n\n| A | B |\n|---|---|\n| 1 | 2 |",
        );
        assert!(html.contains("<h1>Test</h1>"));
        assert!(html.contains("<strong>bold</strong>"));
        assert!(html.contains("<table>"));
        assert!(html.contains("alt") && html.contains("text"));
        assert!(!html.contains("javascript:") && !html.contains("<img") && !html.contains("https:"));
        assert!(Kind::Markdown.preview(b"text\0data".to_vec(), true).is_err());
        assert!(Kind::Markdown.preview(vec![b'a'; 512 * 1024 + 1], false).is_err());
    }

    #[test]
    fn video_previews_require_a_matching_container() {
        assert!(Kind::Video.preview(b"<html>".to_vec(), false).is_err());
        let clip = b"\0\0\0\x18ftypisom";
        assert!(matches!(Kind::Video.preview(clip.to_vec(), false),
            Ok(Preview::Video { mime: "video/mp4", bytes }) if bytes == clip));
    }
}
