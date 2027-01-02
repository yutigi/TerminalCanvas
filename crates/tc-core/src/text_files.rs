//! Files edited in editor cards: decoding, conflict checks, and atomic saves.
//!
//! An editor card is stored as a sticky note whose text is the file's path, marked with an `editor`
//! field. Older versions drop the mark and show the note, so they still open the workspace (see
//! `docs/decisions/editor-cards.md`). Only the path and the view position are saved, never the text.

use std::collections::HashSet;
use std::fs::{self, File, Metadata, OpenOptions};
use std::io::{self, Read};
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

use serde::Serialize;
use serde_json::Value;
use sha2::{Digest, Sha256};

use crate::Platform;
use crate::js::utf16_len;
use crate::osc::is_absolute;

/// The largest file an editor card opens or saves.
pub const MAX_BYTES: usize = 5 * 1024 * 1024;
/// The longest path a card saves, in UTF-16 units.
pub const PATH_MAX: usize = 4096;
/// The version of a file that does not exist, so that saving creates it.
pub const MISSING: &str = "missing";

const NOT_FOUND: &str = "This file was not found. It may have been moved or deleted.";
const NOT_A_FILE: &str = "Only files can be opened in an editor card.";
const TOO_LARGE: &str = "This file is larger than 5 MB, so it cannot be opened in an editor card.";
const TOO_LARGE_TO_SAVE: &str = "The file would be larger than 5 MB, so it was not saved.";
const BINARY: &str = "This file is not text, so it cannot be opened in an editor card.";
const ENCODING: &str =
    "This file uses a text encoding that is not supported. Editor cards open UTF-8 and UTF-16 files.";
const READ_ONLY: &str = "This file is read-only, so your changes were not saved.";

string_enum! {
    /// How a file's text is stored. UTF-16 is recognized by its byte order mark only.
    pub enum Encoding {
        Utf8 = "UTF-8",
        Utf8Bom = "UTF-8 with BOM",
        Utf16Le = "UTF-16 LE",
        Utf16Be = "UTF-16 BE",
    }
}

const UTF8_BOM: &[u8] = b"\xef\xbb\xbf";
const UTF16_LE_BOM: &[u8] = b"\xff\xfe";
const UTF16_BE_BOM: &[u8] = b"\xfe\xff";

/// A file as an editor card shows it. `text` keeps its line endings.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TextFile {
    pub text: String,
    pub encoding: Encoding,
    /// Identifies the content on disk. A save names the version it replaces.
    pub version: String,
    pub read_only: bool,
}

/// What became of a file since it was read.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Change {
    Same,
    Changed,
    Missing,
}

/// The outcome of a save that did not fail.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Saved {
    /// Written; the file's new version.
    Written(String),
    /// Nothing was written, because the file is no longer the one that was read. Carries its
    /// version now, or [`MISSING`].
    Conflict(String),
}

/// Where a card's view was left: the first line in view, and the cursor. Lines count from one.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
pub struct View {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub top: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub line: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub column: Option<u32>,
}

impl View {
    /// Reads the `editor` mark of a note whose text is `path`, or `None` when it is not one. Positions
    /// that make no sense are left out.
    pub fn read(item: &Value, path: &str) -> Option<View> {
        let mark = item.get("editor")?.as_object()?;
        let number = |key: &str| mark.get(key)?.as_u64().and_then(|n| u32::try_from(n).ok());
        is_path(path).then(|| View {
            top: number("top"),
            line: number("line"),
            column: number("column"),
        })
    }
}

/// Whether `value` can name a file on any supported system, since workspaces move between them.
pub fn is_path(value: &str) -> bool {
    utf16_len(value) <= PATH_MAX
        && !value.chars().any(char::is_control)
        && (is_absolute(value, Platform::Windows) || is_absolute(value, Platform::current()))
}

/// Whether a path a workspace file lists may be opened from its card. On Windows, merely reading a
/// network path signs in to the server it names, so those are opened with the file picker only.
pub fn is_local(path: &Path) -> bool {
    #[cfg(windows)]
    {
        use std::path::{Component, Prefix};
        let mut components = path.components();
        let disk = matches!(components.next(), Some(Component::Prefix(prefix))
            if matches!(prefix.kind(), Prefix::Disk(_)));
        // `C:name` depends on the current folder, and `name:stream` is a hidden part of a file.
        disk && components.next() == Some(Component::RootDir)
            && !components.any(|part| part.as_os_str().to_string_lossy().contains(':'))
    }
    #[cfg(not(windows))]
    path.is_absolute()
}

/// Whether `path` exists and reading it stays on this computer's drives, mapped network drives included.
/// On Windows its links are followed by hand, because letting the system follow one to a network path
/// would already sign in to the server it names.
pub fn stays_local(path: &Path) -> bool {
    stays_local_past(path, &mut HashSet::new())
}

/// [`stays_local`] for many paths at once. `plain` collects what was found to be no link, so that the
/// folders they share are looked at once.
pub(crate) fn stays_local_past(path: &Path, plain: &mut HashSet<PathBuf>) -> bool {
    #[cfg(windows)]
    {
        is_local(path) && links_stay_local(path, plain)
    }
    #[cfg(not(windows))]
    {
        let _ = plain;
        path.is_absolute() && path.exists()
    }
}

#[cfg(windows)]
fn links_stay_local(path: &Path, plain: &mut HashSet<PathBuf>) -> bool {
    use std::path::{Component, Prefix};
    /// As many links as Windows itself follows in one path.
    const LINKS: usize = 63;
    let on_a_drive = |path: &Path| {
        path.is_absolute()
            && matches!(path.components().next(), Some(Component::Prefix(prefix)) if match prefix.kind() {
                Prefix::Disk(_) | Prefix::VerbatimDisk(_) => true,
                // A drive mounted in a folder, which has no letter.
                Prefix::Verbatim(name) => name.to_string_lossy().starts_with("Volume{"),
                _ => false,
            })
    };
    let mut path = path.to_owned();
    'links: for _ in 0..=LINKS {
        if !on_a_drive(&path) {
            return false;
        }
        let mut reached = PathBuf::new();
        let mut parts = path.components();
        while let Some(part) = parts.next() {
            match part {
                Component::CurDir => continue,
                Component::ParentDir => {
                    reached.pop();
                    continue;
                }
                Component::Prefix(_) | Component::RootDir => {
                    reached.push(part);
                    continue;
                }
                Component::Normal(_) => reached.push(part),
            }
            if plain.contains(&reached) {
                continue;
            }
            let Ok(metadata) = fs::symlink_metadata(&reached) else {
                return false;
            };
            if !metadata.is_symlink() {
                plain.insert(reached.clone());
            } else {
                let Ok(target) = fs::read_link(&reached) else {
                    return false;
                };
                reached.pop();
                path = reached.join(target).join(parts.as_path());
                continue 'links;
            }
        }
        return true;
    }
    false
}

/// Reads a text file, refusing what an editor card could not save back unchanged.
pub fn read(path: &Path) -> Result<TextFile, String> {
    let metadata = fs::metadata(path).map_err(|error| describe(&error))?;
    // Checked before opening: opening a pipe would wait for its other end.
    if !metadata.is_file() {
        return Err(NOT_A_FILE.into());
    }
    let (bytes, metadata) = contents(path).map_err(|error| describe(&error))?;
    let bytes = bytes.ok_or(TOO_LARGE)?;
    let (encoding, text) = decode(&bytes)?;
    Ok(TextFile {
        text,
        encoding,
        version: version(&metadata, Some(&bytes)),
        read_only: writable(path).is_err(),
    })
}

/// Compares a file with the `known` version of it. A file that cannot be read for now, such as one
/// another program is writing, counts as unchanged until the next check.
pub fn check(path: &Path, known: &str) -> Change {
    // Only news to a card that does not know it yet.
    let missing = if known == MISSING {
        Change::Same
    } else {
        Change::Missing
    };
    let metadata = match fs::metadata(path) {
        Ok(metadata) if metadata.is_file() => metadata,
        Ok(_) => return missing,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return missing,
        Err(_) => return Change::Same,
    };
    if stamp(known) == stamp(&version(&metadata, None)) {
        return Change::Same;
    }
    match contents(path) {
        Ok((bytes, metadata)) if same_content(known, &version(&metadata, bytes.as_deref())) => Change::Same,
        Ok(_) => Change::Changed,
        Err(_) => Change::Same,
    }
}

/// Replaces the `known` version of a file with `text`. The file keeps its permissions, and a link
/// stays a link. Nothing is written when the file is no longer that version.
pub fn save(path: &Path, text: &str, encoding: Encoding, known: &str) -> Result<Saved, String> {
    let bytes = encode(text, encoding);
    if bytes.len() > MAX_BYTES {
        return Err(TOO_LARGE_TO_SAVE.into());
    }
    let failed = |error: io::Error| match error.kind() {
        io::ErrorKind::PermissionDenied | io::ErrorKind::ReadOnlyFilesystem => READ_ONLY.to_owned(),
        _ => format!("The file was not saved: {error}"),
    };
    let current = match fs::metadata(path) {
        Ok(metadata) if !metadata.is_file() => return Err(NOT_A_FILE.into()),
        Ok(_) => {
            let (bytes, metadata) = contents(path).map_err(failed)?;
            version(&metadata, bytes.as_deref())
        }
        Err(error) if error.kind() == io::ErrorKind::NotFound => MISSING.to_owned(),
        Err(error) => return Err(failed(error)),
    };
    if !same_content(known, &current) {
        return Ok(Saved::Conflict(current));
    }
    let target = if current == MISSING {
        crate::atomic::write(path, &bytes, crate::atomic::Access::Default).map_err(failed)?;
        path.to_owned()
    } else {
        // Replacing a file needs only its folder to be writable, so ask the file itself.
        writable(path).map_err(failed)?;
        let target = resolve(path).map_err(failed)?;
        crate::atomic::replace(&target, &bytes).map_err(failed)?;
        target
    };
    let metadata = fs::metadata(&target).map_err(failed)?;
    Ok(Saved::Written(version(&metadata, Some(&bytes))))
}

/// The file a link points to, since renaming over a link would replace the link.
fn resolve(path: &Path) -> io::Result<PathBuf> {
    if fs::symlink_metadata(path)?.is_symlink() {
        return fs::canonicalize(path);
    }
    Ok(path.to_owned())
}

fn writable(path: &Path) -> io::Result<()> {
    OpenOptions::new().write(true).open(path).map(drop)
}

/// A file's bytes, or `None` when it is too large, with the metadata of the file that was read.
fn contents(path: &Path) -> io::Result<(Option<Vec<u8>>, Metadata)> {
    let file = File::open(path)?;
    let metadata = file.metadata()?;
    let mut bytes = Vec::new();
    file.take(MAX_BYTES as u64 + 1).read_to_end(&mut bytes)?;
    Ok(((bytes.len() <= MAX_BYTES).then_some(bytes), metadata))
}

/// `<size>-<modified>-<content hash>`. A file too large to read has no hash.
fn version(metadata: &Metadata, bytes: Option<&[u8]>) -> String {
    let modified = metadata
        .modified()
        .ok()
        .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
        .map_or(0, |time| time.as_nanos());
    let hash = bytes.map_or_else(String::new, |bytes| {
        Sha256::digest(bytes).iter().map(|byte| format!("{byte:02x}")).collect()
    });
    format!("{}-{modified}-{hash}", metadata.len())
}

/// The size and time of a version, which are cheap to compare.
fn stamp(version: &str) -> Option<&str> {
    version.rsplit_once('-').map(|(stamp, _)| stamp)
}

/// Whether two versions have the same content. Saving the same text again is not a change.
fn same_content(known: &str, current: &str) -> bool {
    let hash = |version: &str| {
        version
            .rsplit_once('-')
            .map_or(String::new(), |(_, hash)| hash.to_owned())
    };
    known == current || (!hash(known).is_empty() && hash(known) == hash(current))
}

fn describe(error: &io::Error) -> String {
    match error.kind() {
        io::ErrorKind::NotFound => NOT_FOUND.into(),
        io::ErrorKind::PermissionDenied => "You do not have permission to open this file.".into(),
        _ => format!("This file could not be opened: {error}"),
    }
}

fn decode(bytes: &[u8]) -> Result<(Encoding, String), String> {
    let wide = |bytes: &[u8], unit: fn([u8; 2]) -> u16| {
        let (pairs, rest) = bytes.as_chunks::<2>();
        if !rest.is_empty() {
            return Err(ENCODING);
        }
        char::decode_utf16(pairs.iter().map(|pair| unit(*pair)))
            .collect::<Result<String, _>>()
            .map_err(|_| ENCODING)
    };
    let (encoding, text) = if let Some(rest) = bytes.strip_prefix(UTF16_LE_BOM) {
        (Encoding::Utf16Le, wide(rest, u16::from_le_bytes)?)
    } else if let Some(rest) = bytes.strip_prefix(UTF16_BE_BOM) {
        (Encoding::Utf16Be, wide(rest, u16::from_be_bytes)?)
    } else {
        // Text has no null characters in any encoding read here, and most other files do.
        if bytes.contains(&0) {
            return Err(BINARY.into());
        }
        let (encoding, rest) = match bytes.strip_prefix(UTF8_BOM) {
            Some(rest) => (Encoding::Utf8Bom, rest),
            None => (Encoding::Utf8, bytes),
        };
        (encoding, str::from_utf8(rest).map_err(|_| ENCODING)?.to_owned())
    };
    if text.contains('\0') {
        return Err(BINARY.into());
    }
    Ok((encoding, text))
}

fn encode(text: &str, encoding: Encoding) -> Vec<u8> {
    match encoding {
        Encoding::Utf8 => text.as_bytes().to_vec(),
        Encoding::Utf8Bom => [UTF8_BOM, text.as_bytes()].concat(),
        Encoding::Utf16Le => [
            UTF16_LE_BOM.to_vec(),
            text.encode_utf16().flat_map(u16::to_le_bytes).collect(),
        ]
        .concat(),
        Encoding::Utf16Be => [
            UTF16_BE_BOM.to_vec(),
            text.encode_utf16().flat_map(u16::to_be_bytes).collect(),
        ]
        .concat(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Folder(PathBuf);
    impl Folder {
        fn new() -> Folder {
            // A space and non-ASCII letters, as paths have them.
            let path = std::env::temp_dir().join(format!("tc files ไฟล์ {}", uuid::Uuid::new_v4()));
            fs::create_dir_all(&path).unwrap();
            Folder(path)
        }
        fn file(&self, name: &str, bytes: &[u8]) -> PathBuf {
            let path = self.0.join(name);
            fs::write(&path, bytes).unwrap();
            path
        }
    }
    impl Drop for Folder {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn written(saved: Result<Saved, String>) -> String {
        match saved.unwrap() {
            Saved::Written(version) => version,
            Saved::Conflict(version) => panic!("conflict with {version}"),
        }
    }

    #[test]
    fn saving_keeps_the_encoding_and_line_endings() {
        let folder = Folder::new();
        let text = "// Grüße\r\nไทย 🎉\nlast\rend";
        for (name, encoding) in [
            ("plain.txt", Encoding::Utf8),
            ("bom.txt", Encoding::Utf8Bom),
            ("little.txt", Encoding::Utf16Le),
            ("big ไฟล์.txt", Encoding::Utf16Be),
        ] {
            let bytes = encode(text, encoding);
            let path = folder.file(name, &bytes);
            let file = read(&path).unwrap();
            assert_eq!(
                (file.text.as_str(), file.encoding, file.read_only),
                (text, encoding, false)
            );
            let version = written(save(&path, &file.text, file.encoding, &file.version));
            assert_eq!(fs::read(&path).unwrap(), bytes, "{name}");
            written(save(&path, "changed\r\n", file.encoding, &version));
            assert_eq!(read(&path).unwrap().text, "changed\r\n");
            assert_eq!(read(&path).unwrap().encoding, encoding);
        }
        let empty = folder.file("empty", b"");
        assert_eq!(read(&empty).unwrap().text, "");
        assert_eq!(
            fs::read_dir(&folder.0).unwrap().count(),
            5,
            "no temporary files are left"
        );
    }

    #[test]
    fn what_cannot_be_edited_is_refused_with_a_reason() {
        let folder = Folder::new();
        let refused = |path: &Path| read(path).unwrap_err();
        assert_eq!(refused(&folder.0.join("gone.txt")), NOT_FOUND);
        assert_eq!(refused(&folder.0), NOT_A_FILE);
        assert_eq!(refused(&folder.file("image", b"\x89PNG\r\n\x1a\n\0\0")), BINARY);
        assert_eq!(refused(&folder.file("wide-null", b"\xff\xfea\0\0\0")), BINARY);
        // Windows-1252, half of a UTF-16 unit, and half of a surrogate pair.
        for bytes in [&b"caf\xe9"[..], b"\xff\xfea", b"\xff\xfe\x3d\xd8"] {
            assert_eq!(refused(&folder.file("encoding", bytes)), ENCODING);
        }
        let largest = folder.file("large", &vec![b'a'; MAX_BYTES]);
        let version = read(&largest).unwrap().version;
        let text = "a".repeat(MAX_BYTES + 1);
        assert_eq!(
            save(&largest, &text, Encoding::Utf8, &version).unwrap_err(),
            TOO_LARGE_TO_SAVE
        );
        assert_eq!(refused(&folder.file("large", text.as_bytes())), TOO_LARGE);
    }

    #[test]
    fn a_file_that_changed_since_it_was_read_is_not_overwritten() {
        let folder = Folder::new();
        let path = folder.file("shared.txt", b"one");
        let opened = read(&path).unwrap().version;
        assert_eq!(check(&path, &opened), Change::Same);

        fs::write(&path, b"two").unwrap();
        assert_eq!(check(&path, &opened), Change::Changed);
        let Saved::Conflict(now) = save(&path, "mine", Encoding::Utf8, &opened).unwrap() else {
            panic!("the change on disk was overwritten")
        };
        assert_eq!(fs::read(&path).unwrap(), b"two");
        // Naming the version on disk is how the user's choice to keep their text arrives.
        let mine = written(save(&path, "mine", Encoding::Utf8, &now));
        assert_eq!(fs::read(&path).unwrap(), b"mine");

        // The same content written again is no change, even at another time.
        fs::write(&path, b"mine").unwrap();
        let later = File::options().write(true).open(&path).unwrap();
        later
            .set_modified(UNIX_EPOCH + std::time::Duration::from_secs(5))
            .unwrap();
        drop(later);
        assert_eq!(check(&path, &mine), Change::Same);
        let mine = written(save(&path, "mine again", Encoding::Utf8, &mine));

        fs::remove_file(&path).unwrap();
        assert_eq!(check(&path, &mine), Change::Missing);
        assert_eq!(check(&path, MISSING), Change::Same);
        assert_eq!(
            save(&path, "text", Encoding::Utf8, &mine).unwrap(),
            Saved::Conflict(MISSING.into())
        );
        assert!(!path.exists());
        written(save(&path, "text", Encoding::Utf8, MISSING));
        assert_eq!(fs::read(&path).unwrap(), b"text");
        assert_eq!(check(&path, MISSING), Change::Changed);
        // Another program may have created it first.
        assert!(matches!(
            save(&path, "other", Encoding::Utf8, MISSING).unwrap(),
            Saved::Conflict(_)
        ));
        assert_eq!(fs::read(&path).unwrap(), b"text");

        // A file that grew past the limit can still be told apart, and replaced on request.
        let version = read(&path).unwrap().version;
        fs::write(&path, vec![b'a'; MAX_BYTES + 1]).unwrap();
        assert_eq!(check(&path, &version), Change::Changed);
        let Saved::Conflict(large) = save(&path, "small", Encoding::Utf8, &version).unwrap() else {
            panic!("the change on disk was overwritten")
        };
        written(save(&path, "small", Encoding::Utf8, &large));
        assert_eq!(fs::read(&path).unwrap(), b"small");
    }

    #[test]
    fn read_only_files_open_but_are_not_saved() {
        let folder = Folder::new();
        let path = folder.file("locked.txt", b"fixed");
        let mut permissions = fs::metadata(&path).unwrap().permissions();
        permissions.set_readonly(true);
        fs::set_permissions(&path, permissions.clone()).unwrap();
        // An administrator on Unix may write to any file.
        if writable(&path).is_err() {
            let file = read(&path).unwrap();
            assert!(file.read_only);
            assert_eq!(
                save(&path, "changed", Encoding::Utf8, &file.version).unwrap_err(),
                READ_ONLY
            );
            assert_eq!(fs::read(&path).unwrap(), b"fixed");
        }
        #[allow(clippy::permissions_set_readonly_false)]
        permissions.set_readonly(false);
        fs::set_permissions(&path, permissions).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn saving_keeps_permissions_and_links() {
        use std::os::unix::fs::PermissionsExt;
        let folder = Folder::new();
        let script = folder.file("script.sh", b"#!/bin/sh\n");
        fs::set_permissions(&script, fs::Permissions::from_mode(0o750)).unwrap();
        let link = folder.0.join("link.sh");
        std::os::unix::fs::symlink(&script, &link).unwrap();
        let file = read(&link).unwrap();
        written(save(&link, "#!/bin/sh\necho\n", file.encoding, &file.version));
        assert!(fs::symlink_metadata(&link).unwrap().is_symlink());
        assert_eq!(fs::read(&script).unwrap(), b"#!/bin/sh\necho\n");
        assert_eq!(fs::metadata(&script).unwrap().permissions().mode() & 0o777, 0o750);
    }

    #[test]
    fn links_are_followed_on_this_computer_only() {
        let folder = Folder::new();
        let inside = folder.0.join("inside");
        fs::create_dir(&inside).unwrap();
        fs::write(inside.join("a.txt"), b"x").unwrap();
        assert!(stays_local(&inside.join("a.txt")));
        assert!(!stays_local(&inside.join("gone.txt")));
        assert!(!stays_local(Path::new("a.txt")));
        #[cfg(windows)]
        {
            use std::os::windows::fs::{symlink_dir, symlink_file};
            // A junction needs no special rights, unlike the symbolic links below.
            let junction = folder.0.join("junction");
            let made = std::process::Command::new("cmd")
                .args(["/d", "/c", "mklink", "/J"])
                .args([&junction, &inside])
                .output()
                .unwrap();
            assert!(made.status.success());
            assert!(stays_local(&junction.join("a.txt")));
            assert!(!stays_local(Path::new(r"\\server.invalid\share\a.txt")));
            let remote = folder.0.join("remote.txt");
            if symlink_file(r"\\server.invalid\share\a.txt", &remote).is_err() {
                return;
            }
            assert!(!stays_local(&remote));
            symlink_dir(r"\\server.invalid\share", folder.0.join("share")).unwrap();
            assert!(!stays_local(&folder.0.join("share").join("a.txt")));
            symlink_file(r"..\inside\a.txt", inside.join("relative.txt")).unwrap();
            assert!(stays_local(&junction.join("relative.txt")));
            symlink_file("loop.txt", folder.0.join("loop.txt")).unwrap();
            assert!(!stays_local(&folder.0.join("loop.txt")));
        }
    }

    #[test]
    fn paths_from_any_system_are_kept_but_only_local_ones_open_from_a_card() {
        for path in [
            r"C:\Users\me\my file.rs",
            "D:/code/ไฟล์.txt",
            r"\\server\share\a.txt",
            "/home/me/a b.txt",
        ] {
            assert!(is_path(path), "{path}");
        }
        let long = format!("/{}", "a".repeat(PATH_MAX));
        for path in [
            "",
            "notes.txt",
            "./a",
            "C:a",
            "~/a",
            "https://example.com/",
            "/a\nb",
            &long,
        ] {
            assert!(!is_path(path), "{path}");
        }
        #[cfg(windows)]
        {
            assert!(is_local(Path::new(r"C:\code\a.txt")));
            for path in [
                r"\\server\share\a.txt",
                r"\\?\UNC\server\share\a",
                r"\\.\pipe\a",
                r"\\?\C:\a",
                r"\a.txt",
                r"C:a",
                r"C:\a.txt:hidden",
            ] {
                assert!(!is_local(Path::new(path)), "{path}");
            }
        }
        #[cfg(unix)]
        assert!(is_local(Path::new("/tmp/a")) && !is_local(Path::new("a")));
    }
}
