//! Issue a controller session over a local OS endpoint restricted to the desktop account.

use std::io;
use std::path::Path;
use std::time::Duration;

use tokio::io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt};
use tokio::time::timeout;

const REQUEST_TIMEOUT: Duration = Duration::from_secs(4);

#[cfg(unix)]
pub struct Listener {
    socket: tokio::net::UnixListener,
    path: std::path::PathBuf,
    _lock: std::fs::File,
}

#[cfg(windows)]
pub struct Listener {
    pipe: tokio::net::windows::named_pipe::NamedPipeServer,
    path: std::path::PathBuf,
}

impl Listener {
    pub fn bind(data: &Path) -> io::Result<Self> {
        let path = tc_core::ssh_pair::endpoint(data);
        #[cfg(windows)]
        {
            let pipe = windows::listen(&path, true)?;
            Ok(Self { pipe, path })
        }
        #[cfg(unix)]
        {
            use std::fs;
            use std::os::unix::fs::{DirBuilderExt, FileTypeExt, OpenOptionsExt, PermissionsExt};

            let directory = path.parent().expect("SSH socket directory");
            match fs::DirBuilder::new().mode(0o700).create(directory) {
                Ok(()) => {}
                Err(error) if error.kind() == io::ErrorKind::AlreadyExists => {}
                Err(error) => return Err(error),
            }
            let info = fs::symlink_metadata(directory)?;
            if !info.is_dir() || info.permissions().mode() & 0o077 != 0 {
                return Err(io::Error::new(
                    io::ErrorKind::PermissionDenied,
                    "SSH pairing directory must be private",
                ));
            }
            let lock = fs::OpenOptions::new()
                .read(true)
                .write(true)
                .create(true)
                .truncate(false)
                .mode(0o600)
                .open(directory.join("pair.lock"))?;
            lock.try_lock().map_err(io::Error::from)?;
            // The lock serializes socket creation and cleanup across desktop processes.
            if fs::symlink_metadata(&path).is_ok_and(|info| info.file_type().is_socket()) {
                fs::remove_file(&path)?;
            }
            let socket = tokio::net::UnixListener::bind(&path)?;
            Ok(Self {
                socket,
                path,
                _lock: lock,
            })
        }
    }

    pub async fn serve(self, port: u16, issue: impl Fn() -> Option<String>) {
        #[cfg(unix)]
        while let Ok((mut connection, _)) = self.socket.accept().await {
            let _ = timeout(REQUEST_TIMEOUT, reply(&mut connection, port, &issue)).await;
        }
        #[cfg(windows)]
        {
            let mut pipe = self.pipe;
            while pipe.connect().await.is_ok() {
                // Keep a fresh instance available before replying to the current client.
                // Reusing a pipe that has reached EOF can carry its read state forward.
                let next = windows::listen(&self.path, false);
                let _ = timeout(REQUEST_TIMEOUT, reply(&mut pipe, port, &issue)).await;
                let Ok(next) = next else { break };
                pipe = next;
            }
        }
    }
}

#[cfg(unix)]
impl Drop for Listener {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.path);
    }
}

async fn reply(
    connection: &mut (impl AsyncRead + AsyncWrite + Unpin),
    port: u16,
    issue: &impl Fn() -> Option<String>,
) -> io::Result<()> {
    match connection.read_u8().await? {
        tc_core::ssh_pair::DISCOVER_PORT => connection.write_u16(port).await?,
        tc_core::ssh_pair::REQUEST_GRANT => {
            if connection.read_u16().await? != port {
                return Ok(());
            }
            let Some(grant) = issue() else {
                return Ok(());
            };
            connection.write_all(grant.as_bytes()).await?;
        }
        _ => return Ok(()),
    }
    // The client closes after reading. Disconnecting a Windows pipe sooner discards unread bytes.
    let _ = connection.read_u8().await;
    Ok(())
}

#[cfg(windows)]
#[allow(unsafe_code)]
mod windows {
    use super::*;
    use std::os::windows::io::{FromRawHandle, OwnedHandle};
    use std::ptr;
    use tokio::net::windows::named_pipe::{NamedPipeServer, ServerOptions};
    use windows_sys::Win32::Foundation::{HANDLE, LocalFree};
    use windows_sys::Win32::Security::Authorization::{
        ConvertSidToStringSidW, ConvertStringSecurityDescriptorToSecurityDescriptorW, SDDL_REVISION_1,
    };
    use windows_sys::Win32::Security::{GetTokenInformation, SECURITY_ATTRIBUTES, TOKEN_QUERY, TOKEN_USER, TokenUser};
    use windows_sys::Win32::System::Threading::{GetCurrentProcess, OpenProcessToken};

    pub fn listen(path: &Path, first: bool) -> io::Result<NamedPipeServer> {
        // SAFETY: all output pointers are valid and the Windows-allocated buffers live
        // through CreateNamedPipe, which copies the security descriptor.
        unsafe {
            let mut token: HANDLE = ptr::null_mut();
            if OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut token) == 0 {
                return Err(io::Error::last_os_error());
            }
            let _token = OwnedHandle::from_raw_handle(token);
            // Aligned storage for TOKEN_USER and the largest Windows SID (68 bytes).
            let mut buffer = [0usize; 32];
            let mut written = 0;
            if GetTokenInformation(
                token,
                TokenUser,
                buffer.as_mut_ptr().cast(),
                size_of_val(&buffer) as u32,
                &mut written,
            ) == 0
            {
                return Err(io::Error::last_os_error());
            }
            let user = &*buffer.as_ptr().cast::<TOKEN_USER>();
            let mut sid = ptr::null_mut();
            if ConvertSidToStringSidW(user.User.Sid, &mut sid) == 0 {
                return Err(io::Error::last_os_error());
            }
            let length = (0..).find(|&index| *sid.add(index) == 0).expect("null-terminated SID");
            let sid_string = String::from_utf16_lossy(std::slice::from_raw_parts(sid, length));
            LocalFree(sid.cast());
            let descriptor: Vec<u16> = format!("D:P(A;;GA;;;{sid_string})").encode_utf16().chain([0]).collect();
            let mut security = ptr::null_mut();
            if ConvertStringSecurityDescriptorToSecurityDescriptorW(
                descriptor.as_ptr(),
                SDDL_REVISION_1,
                &mut security,
                ptr::null_mut(),
            ) == 0
            {
                return Err(io::Error::last_os_error());
            }
            let mut attributes = SECURITY_ATTRIBUTES {
                nLength: size_of::<SECURITY_ATTRIBUTES>() as u32,
                lpSecurityDescriptor: security,
                bInheritHandle: 0,
            };
            let result = ServerOptions::new()
                .first_pipe_instance(first)
                .max_instances(2)
                .reject_remote_clients(true)
                .create_with_security_attributes_raw(path, (&raw mut attributes).cast());
            LocalFree(security);
            result
        }
    }
}
