//! A desktop-owned OpenSSH forward to the target's existing loopback browser server.

use std::net::{Ipv4Addr, Ipv6Addr, SocketAddrV4};
use std::path::PathBuf;
use std::process::{ExitStatus, Stdio};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::Duration;

use serde::Deserialize;
use serde_json::{Value, json};
use tokio::io::{AsyncBufReadExt, AsyncRead, AsyncReadExt, AsyncWriteExt, BufReader};
use tokio::net::TcpStream;
use tokio::process::{Child, ChildStdout, Command};
use tokio::task::JoinHandle;
use tokio::time::{sleep, timeout};
use uuid::Uuid;

const START_TIMEOUT: Duration = Duration::from_secs(25);
// A local socket can accept before the SSH server has opened the remote forwarding channel.
const PROBE_TIMEOUT: Duration = Duration::from_secs(3);
const ERROR_BYTES: usize = 2048;

#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Target {
    destination: String,
    ssh_port: Option<u16>,
}

impl Target {
    fn parse(payload: Option<Value>) -> Result<Self, String> {
        let mut target: Self = serde_json::from_value(payload.unwrap_or_default())
            .map_err(|_| "Enter an SSH host and an optional port from 1 to 65535.")?;
        target.destination = target.destination.trim().to_owned();
        if !valid_destination(&target.destination) {
            return Err("Enter an SSH alias, hostname, or user@host.".into());
        }
        if target.ssh_port == Some(0) {
            return Err("Enter an SSH port from 1 to 65535.".into());
        }
        Ok(target)
    }

    fn command(&self, program: PathBuf, forward: Option<SocketAddrV4>) -> Command {
        let mut command = Command::new(program);
        command.args([
            "-Tax",
            "-S",
            "none",
            "-o",
            "BatchMode=yes",
            "-o",
            "StdinNull=no",
            "-o",
            "SessionType=default",
            "-o",
            "StrictHostKeyChecking=yes",
            "-o",
            "UpdateHostKeys=no",
            "-o",
            "ExitOnForwardFailure=yes",
            "-o",
            "ForkAfterAuthentication=no",
            "-o",
            "PermitLocalCommand=no",
            "-o",
            "RemoteCommand=none",
            "-o",
            "GatewayPorts=no",
            "-o",
            "Tunnel=no",
            "-o",
            "ConnectTimeout=10",
            "-o",
            "ServerAliveInterval=15",
            "-o",
            "ServerAliveCountMax=3",
        ]);
        if let Some(address) = forward {
            // Keep both ports equal so the server's exact Host and Origin checks work.
            command.arg("-L").arg(format!("{address}:{address}"));
        } else {
            command.args(["-o", "ClearAllForwardings=yes"]);
        }
        if let Some(port) = self.ssh_port {
            command.arg("-p").arg(port.to_string());
        }
        command
            .arg("--")
            .arg(&self.destination)
            .args(["tc-hook", tc_core::ssh_pair::COMMAND])
            .arg(forward.map_or_else(|| "--port".to_owned(), |address| address.port().to_string()))
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .kill_on_drop(true);
        #[cfg(windows)]
        command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
        command
    }
}

fn valid_destination(destination: &str) -> bool {
    let name = |c: char| c.is_ascii_alphanumeric() || matches!(c, '_' | '-' | '.');
    if destination.is_empty() || destination.len() > 255 || destination.starts_with('-') {
        return false;
    }
    let host = if let Some((user, host)) = destination.rsplit_once('@') {
        if user.is_empty() || !user.chars().all(|c| name(c) || matches!(c, '@' | '+' | '\\')) {
            return false;
        }
        host
    } else {
        destination
    };
    let ipv6 = host.strip_prefix('[').and_then(|value| value.strip_suffix(']'));
    ipv6.unwrap_or(host).parse::<Ipv6Addr>().is_ok()
        || (host.starts_with(|c: char| c.is_ascii_alphanumeric() || c == '_') && host.chars().all(name))
}

fn ssh_binary() -> Option<PathBuf> {
    let binary = if cfg!(windows) { "ssh.exe" } else { "ssh" };
    #[cfg(windows)]
    if let Some(path) = std::env::var_os("SystemRoot")
        .map(|root| PathBuf::from(root).join("System32/OpenSSH").join(binary))
        .filter(|path| path.is_absolute() && path.is_file())
    {
        return Some(path);
    }
    std::env::split_paths(&std::env::var_os("PATH")?)
        .filter(|path| path.is_absolute())
        .map(|path| path.join(binary))
        .find(|path| path.is_file())
}

#[derive(Default)]
pub struct Ssh {
    active: Mutex<Option<Tunnel>>,
}

struct Tunnel {
    id: Uuid,
    target: Target,
    address: Option<SocketAddrV4>,
    grant: Option<String>,
    child: Child,
    errors: Arc<Mutex<Vec<u8>>>,
    drain: JoinHandle<()>,
}

impl Tunnel {
    fn spawn(target: Target, address: Option<SocketAddrV4>) -> Result<(Self, ChildStdout), String> {
        let program = ssh_binary().ok_or("Install the OpenSSH client and make it available on PATH.")?;
        let mut child = target
            .command(program, address)
            .spawn()
            .map_err(|e| format!("Could not start OpenSSH: {e}"))?;
        let mut stderr = child.stderr.take().expect("piped SSH stderr");
        let stdout = child.stdout.take().expect("piped SSH stdout");
        let errors = Arc::new(Mutex::new(Vec::new()));
        let output = errors.clone();
        let drain = tokio::spawn(async move {
            let mut bytes = [0; 1024];
            while let Ok(n @ 1..) = stderr.read(&mut bytes).await {
                let mut output = output.lock().unwrap_or_else(|e| e.into_inner());
                let remaining = ERROR_BYTES - output.len();
                output.extend_from_slice(&bytes[..n.min(remaining)]);
            }
        });
        Ok((
            Self {
                id: Uuid::new_v4(),
                target,
                address,
                grant: None,
                child,
                errors,
                drain,
            },
            stdout,
        ))
    }

    fn ended(&mut self) -> Option<String> {
        match self.child.try_wait() {
            Ok(Some(status)) => Some(self.failure(status)),
            Ok(None) => None,
            Err(error) => Some(format!("Could not check the SSH tunnel: {error}")),
        }
    }

    fn failure(&self, status: ExitStatus) -> String {
        let bytes = self.errors.lock().unwrap_or_else(|e| e.into_inner());
        let detail = String::from_utf8_lossy(&bytes);
        let detail = detail
            .lines()
            .map(str::trim)
            .filter(|line| !line.is_empty())
            .collect::<Vec<_>>()
            .join(" ");
        let detail: String = detail.chars().filter(|c| !c.is_control()).collect();
        if detail.is_empty() {
            format!("SSH tunnel closed ({status}). Check the host, trusted host key, and SSH login.")
        } else {
            format!("SSH tunnel closed: {detail}")
        }
    }

    fn status(&self) -> Value {
        json!({
            "running": self.grant.is_some(),
            "connecting": self.grant.is_none(),
            "destination": self.target.destination,
            "url": self.address.map(|address| format!("http://{address}/")),
        })
    }
}

impl Drop for Tunnel {
    fn drop(&mut self) {
        self.drain.abort();
        // The child is also killed on drop, including when startup times out or the app exits.
    }
}

impl Ssh {
    fn active(&self) -> MutexGuard<'_, Option<Tunnel>> {
        self.active.lock().unwrap_or_else(|error| error.into_inner())
    }

    pub async fn connect(&self, payload: Option<Value>) -> Result<Value, String> {
        let target = Target::parse(payload)?;
        let (id, stdout) = {
            let mut active = self.active();
            if active.as_mut().is_some_and(|tunnel| tunnel.ended().is_none()) {
                return Err("Disconnect the current SSH tunnel first.".into());
            }
            active.take();
            let (tunnel, stdout) = Tunnel::spawn(target, None)?;
            let id = tunnel.id;
            *active = Some(tunnel);
            (id, stdout)
        };
        let ready = timeout(START_TIMEOUT, async {
            let port = read_port(stdout).await.map_err(|error| self.check_tunnel(id).err().unwrap_or(error))?;
            let address = SocketAddrV4::new(Ipv4Addr::LOCALHOST, port);
            let stdout = self.start_forward(id, address)?;
            let grant = read_grant(stdout).await.map_err(|error| self.check_tunnel(id).err().unwrap_or(error))?;
            loop {
                self.check_tunnel(id)?;
                if timeout(PROBE_TIMEOUT, probe(address, &grant)).await == Ok(true) {
                    return Ok(grant);
                }
                sleep(Duration::from_millis(150)).await;
            }
        })
        .await
        .unwrap_or_else(|_| {
            Err("Could not reach Browser access over SSH. Check that it is running in This computer mode on the target and that SSH allows local forwarding.".into())
        });

        let mut active = self.active();
        let tunnel = find_tunnel(&mut active, id)?;
        let result = ready.and_then(|grant| tunnel.ended().map_or(Ok(grant), Err));
        let grant = match result {
            Ok(grant) => grant,
            Err(error) => {
                active.take();
                return Err(error);
            }
        };
        tunnel.grant = Some(grant);
        Ok(tunnel.status())
    }

    fn start_forward(&self, id: Uuid, address: SocketAddrV4) -> Result<ChildStdout, String> {
        let mut active = self.active();
        let tunnel = find_tunnel(&mut active, id)?;
        check_local_port(address)?;
        let (mut forward, stdout) = Tunnel::spawn(tunnel.target.clone(), Some(address))?;
        forward.id = id;
        *tunnel = forward;
        Ok(stdout)
    }

    fn check_tunnel(&self, id: Uuid) -> Result<(), String> {
        find_tunnel(&mut self.active(), id)?.ended().map_or(Ok(()), Err)
    }

    pub fn status(&self) -> Value {
        let mut active = self.active();
        let Some(tunnel) = active.as_mut() else {
            return json!({ "running": false });
        };
        if tunnel.grant.is_none() {
            return json!({ "running": false, "connecting": true });
        }
        if let Some(message) = tunnel.ended() {
            active.take();
            json!({ "running": false, "message": message })
        } else {
            tunnel.status()
        }
    }

    pub fn disconnect(&self) {
        self.active().take();
    }

    pub fn grant(&self) -> Option<String> {
        self.active().as_ref()?.grant.clone()
    }
}

fn check_local_port(address: SocketAddrV4) -> Result<(), String> {
    std::net::TcpListener::bind(address).map(|_| ()).map_err(|error| format!(
        "The target’s Browser access port {} is already in use locally ({error}). Restart Browser access on the target to choose a free port.",
        address.port()
    ))
}

fn find_tunnel(active: &mut Option<Tunnel>, id: Uuid) -> Result<&mut Tunnel, String> {
    active
        .as_mut()
        .filter(|tunnel| tunnel.id == id)
        .ok_or_else(|| "SSH connection cancelled.".into())
}

async fn read_reply<T>(stdout: impl AsyncRead + Unpin, decode: impl Fn(&str) -> Option<T>) -> Option<T> {
    let mut lines = BufReader::new(stdout.take(4096)).lines();
    while let Ok(Some(line)) = lines.next_line().await {
        if let Some(value) = decode(&line) {
            return Some(value);
        }
    }
    None
}

async fn read_port(stdout: impl AsyncRead + Unpin) -> Result<u16, String> {
    read_reply(stdout, |line| {
        line.strip_prefix(tc_core::ssh_pair::PORT_PREFIX)?.parse::<u16>().ok().filter(|port| *port > 0)
    }).await.ok_or_else(|| "Could not discover Browser access over SSH. Use the same account as the target app, make the updated tc-hook available on the SSH PATH, and start Browser access in This computer mode.".into())
}

async fn read_grant(stdout: impl AsyncRead + Unpin) -> Result<String, String> {
    read_reply(stdout, |line| {
        let grant = line.strip_prefix(tc_core::ssh_pair::GRANT_PREFIX)?;
        tc_core::ssh_pair::valid_grant(grant).then(|| grant.to_owned())
    }).await.ok_or_else(|| "Could not pair over SSH. Check that Browser access is running and the target has an available controller session.".into())
}

async fn probe(address: SocketAddrV4, grant: &str) -> bool {
    let Ok(mut stream) = TcpStream::connect(address).await else {
        return false;
    };
    let cookie = tc_core::ssh_pair::cookie_name(address.port());
    let request = format!("GET / HTTP/1.1\r\nHost: {address}\r\nCookie: {cookie}={grant}\r\nConnection: close\r\n\r\n");
    if stream.write_all(request.as_bytes()).await.is_err() {
        return false;
    }
    let mut response = Vec::new();
    if stream.take(8192).read_to_end(&mut response).await.is_err() {
        return false;
    }
    response.starts_with(b"HTTP/1.1 200 ")
        && response
            .windows(b"<title>Terminal Canvas</title>".len())
            .any(|part| part == b"<title>Terminal Canvas</title>")
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::{Router, http::HeaderMap, response::Html, routing::get};

    fn target(destination: &str) -> Option<Value> {
        Some(json!({ "destination": destination }))
    }

    #[test]
    fn target_accepts_ssh_aliases_and_hosts_but_rejects_options_and_shell_syntax() {
        for destination in [
            "work-box",
            "alice@192.168.1.4",
            "user@[::1]",
            "2001:db8::1",
            "DOMAIN\\user@host",
            "user@realm@host",
        ] {
            assert!(Target::parse(target(destination)).is_ok(), "{destination}");
        }
        for destination in [
            "--help",
            "alice@-o",
            "host -L other",
            "host;cmd",
            "$(cmd)",
            "%h",
            "host\nother",
            "ssh://host",
            "user@",
            "user@host:22",
        ] {
            assert!(Target::parse(target(destination)).is_err(), "{destination}");
        }
        assert!(Target::parse(Some(json!({ "destination": "host", "sshPort": 0 }))).is_err());
        assert!(Target::parse(Some(json!({ "destination": "host", "sshPort": 65536 }))).is_err());
    }

    #[test]
    fn command_uses_a_loopback_forward_and_strict_configured_ssh_authentication() {
        let target = Target::parse(Some(json!({ "destination": " work-box ", "sshPort": 2222 }))).unwrap();
        let address = SocketAddrV4::new(Ipv4Addr::LOCALHOST, 41000);
        let command = target.command(PathBuf::from("ssh"), Some(address));
        let args: Vec<_> = command.as_std().get_args().map(|arg| arg.to_str().unwrap()).collect();
        assert_eq!(args[0], "-Tax");
        assert!(args.contains(&"BatchMode=yes"));
        assert!(args.contains(&"StrictHostKeyChecking=yes"));
        assert!(args.contains(&"ExitOnForwardFailure=yes"));
        assert!(args.ends_with(&[
            "-L",
            "127.0.0.1:41000:127.0.0.1:41000",
            "-p",
            "2222",
            "--",
            "work-box",
            "tc-hook",
            "ssh-pair",
            "41000"
        ]));
        let discovery = target.command(PathBuf::from("ssh"), None);
        let args: Vec<_> = discovery.as_std().get_args().map(|arg| arg.to_str().unwrap()).collect();
        assert!(args.ends_with(&["-p", "2222", "--", "work-box", "tc-hook", "ssh-pair", "--port"]));
        assert!(!args.contains(&"-L"));
    }

    #[test]
    fn occupied_local_port_rejects_the_forward() {
        let listener = std::net::TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
        let port = listener.local_addr().unwrap().port();
        assert!(
            check_local_port(SocketAddrV4::new(Ipv4Addr::LOCALHOST, port))
                .unwrap_err()
                .contains("already in use locally")
        );
    }

    #[tokio::test]
    async fn port_reader_accepts_only_a_valid_discovery_frame() {
        let response = b"shell banner\r\nTC-SSH-PORT 0\r\nTC-SSH-PORT 65536\r\nTC-SSH-PORT 59803\r\n";
        assert_eq!(read_port(response.as_slice()).await.unwrap(), 59803);
        assert!(read_port(b"59803\nTC-SSH-PORT -1\n".as_slice()).await.is_err());
    }

    #[tokio::test]
    async fn grant_reader_accepts_only_the_helper_frame() {
        let grant = "ab".repeat(32);
        let response = format!("shell banner\r\nTC-SSH invalid\r\nTC-SSH {grant}\r\n");
        assert_eq!(read_grant(response.as_bytes()).await.unwrap(), grant);
        let response = format!("TC-SSH {grant}; a=b\n");
        assert!(read_grant(response.as_bytes()).await.is_err());
    }

    #[tokio::test]
    async fn readiness_requires_the_authenticated_canvas_even_over_a_slow_forward() {
        const GRANT: &str = "71d5ca92587f472caac5b214027ca83471d5ca92587f472caac5b214027ca834";
        for (body, expected) in [
            (include_str!("../../src/remote-login.html"), false),
            (include_str!("../../src/index.html"), true),
        ] {
            let listener = tokio::net::TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).await.unwrap();
            let std::net::SocketAddr::V4(address) = listener.local_addr().unwrap() else {
                unreachable!()
            };
            let router = Router::new().route(
                "/",
                get(move |headers: HeaderMap| async move {
                    assert_eq!(headers["host"], address.to_string());
                    assert_eq!(headers["cookie"], format!("tc_remote_{}={GRANT}", address.port()));
                    if expected {
                        sleep(Duration::from_millis(900)).await;
                    }
                    Html(body)
                }),
            );
            let server = tokio::spawn(async move {
                axum::serve(listener, router).await.unwrap();
            });
            assert_eq!(timeout(PROBE_TIMEOUT, probe(address, GRANT)).await.unwrap(), expected);
            server.abort();
        }
    }
}
