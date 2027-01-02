//! Atomic file replacement: write a temporary file next to the target, then rename it over the target.

use std::fs::{self, OpenOptions};
use std::io::{self, Write};
use std::path::{Path, PathBuf};

/// Who may read the written file.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Access {
    /// The process default.
    Default,
    /// Owner only (mode 0600 on Unix). Used for hook and session files.
    Private,
}

/// Replaces `path` with `bytes`, so readers see the old file or the new one, never a partial write.
/// The temporary file is named `<path>.<uuid>.tmp` and is removed if anything fails. On Windows the
/// rename replaces an existing file.
pub fn write(path: &Path, bytes: &[u8], access: Access) -> io::Result<()> {
    let mut temporary = path.as_os_str().to_owned();
    temporary.push(format!(".{}.tmp", uuid::Uuid::new_v4()));
    let temporary = PathBuf::from(temporary);
    let result = write_new(&temporary, bytes, access).and_then(|()| fs::rename(&temporary, path));
    if result.is_err() {
        let _ = fs::remove_file(&temporary);
    }
    result
}

/// Replaces an existing file with `bytes` as [`write`] does, keeping who may read, change, and run it.
/// `path` must not be a link, which would be replaced itself.
pub fn replace(path: &Path, bytes: &[u8]) -> io::Result<()> {
    let mut temporary = path.as_os_str().to_owned();
    temporary.push(format!(".{}.tmp", uuid::Uuid::new_v4()));
    let temporary = PathBuf::from(temporary);
    // Nobody else may read it until it has the permissions of the file it replaces.
    let result = write_new(&temporary, bytes, Access::Private).and_then(|()| swap(&temporary, path));
    // Should the original be gone, the temporary file is the only copy left on disk.
    if result.is_err() && path.exists() {
        let _ = fs::remove_file(&temporary);
    }
    result
}

#[cfg(unix)]
fn swap(temporary: &Path, path: &Path) -> io::Result<()> {
    use std::os::unix::fs::{MetadataExt, chown};
    let (old, new) = (fs::metadata(path)?, fs::metadata(temporary)?);
    if (old.uid(), old.gid()) != (new.uid(), new.gid()) {
        // Only an administrator can give a file away; others keep at least its group, if they are in it.
        let _ = chown(temporary, Some(old.uid()), Some(old.gid())).or_else(|_| chown(temporary, None, Some(old.gid())));
    }
    fs::set_permissions(temporary, old.permissions())?;
    fs::rename(temporary, path)
}

/// `ReplaceFileW` keeps the replaced file's access list, attributes, and named streams.
#[cfg(windows)]
#[allow(unsafe_code)]
fn swap(temporary: &Path, path: &Path) -> io::Result<()> {
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::Storage::FileSystem::ReplaceFileW;
    let wide = |path: &Path| path.as_os_str().encode_wide().chain([0]).collect::<Vec<u16>>();
    let (target, source) = (wide(path), wide(temporary));
    // SAFETY: both names are null-terminated and outlive the call, and the other pointers are optional.
    let replaced = unsafe {
        ReplaceFileW(
            target.as_ptr(),
            source.as_ptr(),
            std::ptr::null(),
            0,
            std::ptr::null(),
            std::ptr::null(),
        )
    };
    if replaced != 0 {
        return Ok(());
    }
    finish_swap(io::Error::last_os_error(), temporary, path)
}

/// Completes a replacement that `ReplaceFileW` gave up on. It can fail after it removed or renamed the
/// original (errors 1176 and 1177), and then the temporary file has to take the free name. It also fails
/// on network drives that do not support it, where a plain rename does the same without the access list.
#[cfg(windows)]
fn finish_swap(error: io::Error, temporary: &Path, path: &Path) -> io::Result<()> {
    if path.exists() && error.kind() == io::ErrorKind::PermissionDenied {
        return Err(error);
    }
    fs::rename(temporary, path)
}

fn write_new(path: &Path, bytes: &[u8], access: Access) -> io::Result<()> {
    let mut options = OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    if access == Access::Private {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    #[cfg(not(unix))]
    let _ = access;
    options.open(path)?.write_all(bytes)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn replaces_existing_files_and_leaves_no_temporary_files() {
        let dir = std::env::temp_dir().join(format!("tc-atomic-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        let file = dir.join("workspace.terminalcanvas");
        write(&file, b"one", Access::Default).unwrap();
        write(&file, b"two", Access::Private).unwrap();
        assert_eq!(fs::read(&file).unwrap(), b"two");
        assert_eq!(fs::read_dir(&dir).unwrap().count(), 1);
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(fs::metadata(&file).unwrap().permissions().mode() & 0o777, 0o600);
        }
        assert!(write(&dir.join("missing").join("file"), b"x", Access::Default).is_err());
        assert_eq!(fs::read_dir(&dir).unwrap().count(), 1);
        fs::remove_dir_all(&dir).unwrap();
    }

    #[cfg(windows)]
    #[test]
    fn a_replacement_that_fails_halfway_never_loses_both_files() {
        let dir = std::env::temp_dir().join(format!("tc-swap-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        let (file, temporary) = (dir.join("file.txt"), dir.join("file.txt.tmp"));
        // ERROR_UNABLE_TO_MOVE_REPLACEMENT and its second form leave nothing under the file's name.
        for code in [1176, 1177] {
            let _ = fs::remove_file(&file);
            fs::write(&temporary, b"new").unwrap();
            finish_swap(io::Error::from_raw_os_error(code), &temporary, &file).unwrap();
            assert_eq!(fs::read(&file).unwrap(), b"new", "{code}");
            assert!(!temporary.exists());
        }
        // ERROR_ACCESS_DENIED changed nothing, so the file stays as it was.
        fs::write(&temporary, b"refused").unwrap();
        assert!(finish_swap(io::Error::from_raw_os_error(5), &temporary, &file).is_err());
        assert_eq!(fs::read(&file).unwrap(), b"new");
        fs::remove_dir_all(&dir).unwrap();
    }
}
