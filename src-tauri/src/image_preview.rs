//! Local raster images explicitly opened from terminal links.

use std::fs::{self, File};
use std::io::{self, Read};
use std::path::{Path, PathBuf};

use base64::Engine;
use tauri::Url;
use tc_core::assets::{IMAGE_BYTES, ImageType, detect_image};

const INVALID_PATH: &str = "Only local image file paths can be previewed.";
const INVALID_TYPE: &str = "Only PNG, JPEG, GIF, and WebP images are supported.";
const INVALID_SIZE: &str = "Images must be between 1 byte and 15 MB.";

fn image_path(reference: &str, cwd: &Path, home: &Path) -> Result<PathBuf, String> {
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
    let extension = path
        .extension()
        .and_then(|ext| ext.to_str())
        .map(str::to_ascii_lowercase);
    if !extension
        .as_deref()
        .is_some_and(|ext| ext == "jpeg" || ImageType::parse(ext).is_some())
    {
        return Err(INVALID_TYPE.into());
    }
    Ok(path)
}

#[cfg(windows)]
fn local_path(path: &Path, canonical: bool) -> bool {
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
fn local_path(path: &Path, _: bool) -> bool {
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

pub fn read(reference: &str, cwd: &Path, home: &Path) -> Result<String, String> {
    let path = image_path(reference, cwd, home)?;
    let path = fs::canonicalize(path).map_err(read_error)?;
    if !local_path(&path, true) {
        return Err(INVALID_PATH.into());
    }
    if !fs::metadata(&path).map_err(read_error)?.is_file() {
        return Err("The image path must point to a regular file.".into());
    }
    let file = open(&path).map_err(read_error)?;
    let metadata = file.metadata().map_err(read_error)?;
    if !metadata.is_file() {
        return Err("The image path must point to a regular file.".into());
    }
    if metadata.len() == 0 || metadata.len() > IMAGE_BYTES as u64 {
        return Err(INVALID_SIZE.into());
    }
    let mut bytes = Vec::new();
    file.take(IMAGE_BYTES as u64 + 1)
        .read_to_end(&mut bytes)
        .map_err(read_error)?;
    let image = detect_image(&bytes).map_err(|error| error.to_string())?;
    Ok(format!(
        "data:{};base64,{}",
        image.mime(),
        base64::engine::general_purpose::STANDARD.encode(bytes)
    ))
}
