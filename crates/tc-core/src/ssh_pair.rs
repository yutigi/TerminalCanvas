//! Address and wire format for same-account SSH pairing.

use std::path::{Path, PathBuf};

pub const COMMAND: &str = "ssh-pair";
pub const GRANT_BYTES: usize = 64;
pub const GRANT_PREFIX: &str = "TC-SSH ";
pub const PORT_PREFIX: &str = "TC-SSH-PORT ";
pub const DISCOVER_PORT: u8 = 0;
pub const REQUEST_GRANT: u8 = 1;

pub fn valid_grant(value: &str) -> bool {
    value.len() == GRANT_BYTES
        && value
            .bytes()
            .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte))
}

pub fn cookie_name(port: u16) -> String {
    format!("tc_remote_{port}")
}

pub fn endpoint(data: &Path) -> PathBuf {
    #[cfg(windows)]
    {
        use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
        use sha2::{Digest, Sha256};
        let profile = URL_SAFE_NO_PAD.encode(Sha256::digest(data.to_string_lossy().to_lowercase().as_bytes()));
        PathBuf::from(format!(r"\\.\pipe\terminal-canvas-ssh-{profile}"))
    }
    #[cfg(not(windows))]
    data.join("ssh").join("pair.sock")
}

fn request<const N: usize>(data: &Path, message: &[u8]) -> std::io::Result<[u8; N]> {
    use std::io::{Read, Write};

    let path = endpoint(data);
    #[cfg(windows)]
    let mut connection = {
        use std::time::{Duration, Instant};
        const ERROR_PIPE_BUSY: i32 = 231;
        let deadline = Instant::now() + Duration::from_secs(1);
        loop {
            match std::fs::OpenOptions::new().read(true).write(true).open(&path) {
                // The previous client may have finished reading while the server is
                // still disconnecting its single pipe instance.
                Err(error) if error.raw_os_error() == Some(ERROR_PIPE_BUSY) && Instant::now() < deadline => {
                    std::thread::sleep(Duration::from_millis(10));
                }
                result => break result?,
            }
        }
    };
    #[cfg(unix)]
    let mut connection = {
        let stream = std::os::unix::net::UnixStream::connect(path)?;
        stream.set_read_timeout(Some(std::time::Duration::from_secs(5)))?;
        stream.set_write_timeout(Some(std::time::Duration::from_secs(5)))?;
        stream
    };
    let mut bytes = [0; N];
    connection.write_all(message)?;
    connection.read_exact(&mut bytes)?;
    Ok(bytes)
}

pub fn discover_port(data: &Path) -> std::io::Result<u16> {
    let port = u16::from_be_bytes(request(data, &[DISCOVER_PORT])?);
    if port == 0 {
        return Err(std::io::Error::new(
            std::io::ErrorKind::InvalidData,
            "Invalid Browser access port",
        ));
    }
    Ok(port)
}

pub fn request_grant(data: &Path, port: u16) -> std::io::Result<String> {
    let [high, low] = port.to_be_bytes();
    let bytes = request::<GRANT_BYTES>(data, &[REQUEST_GRANT, high, low])?;
    let grant = String::from_utf8(bytes.to_vec())
        .ok()
        .filter(|value| valid_grant(value));
    grant.ok_or_else(|| std::io::Error::new(std::io::ErrorKind::InvalidData, "Invalid SSH pairing response"))
}
