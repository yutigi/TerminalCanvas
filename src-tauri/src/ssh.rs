//! A desktop-owned OpenSSH forward to the target's existing loopback browser server.

use std::net::{Ipv4Addr, Ipv6Addr, SocketAddrV4};
use std::path::PathBuf;
use std::process::{ExitStatus, Stdio};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::Duration;

use serde::Deserialize;
use serde_json::{Value, json};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpStream;
use tokio::process::{Child, Command};
use tokio::task::JoinHandle;
use tokio::time::{sleep, timeout};
use uuid::Uuid;

const START_TIMEOUT: Duration = Duration::from_secs(15);
// A local socket can accept before the SSH server has opened the remote forwarding channel.
const PROBE_TIMEOUT: Duration = Duration::from_secs(3);
const ERROR_BYTES: usize = 2048;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Target {
    destination: String,
    canvas_port: u16,
    ssh_port: Option<u16>,
}

impl Target {
    fn parse(payload: Option<Value>) -> Result<Self, String> {
        let mut target: Self = serde_json::from_value(payload.unwrap_or_default())
            .map_err(|_| "Enter an SSH host and ports from 1 to 65535.")?;
        target.destination = target.destination.trim().to_owned();
        if !valid_destination(&target.destination) {
            return Err("Enter an SSH alias, hostname, or user@host.".into());
        }
        if target.canvas_port == 0 || target.ssh_port == Some(0) {
            return Err("Enter ports from 1 to 65535.".into());
        }
        Ok(target)
    }

    fn address(&self) -> SocketAddrV4 {
        SocketAddrV4::new(Ipv4Addr::LOCALHOST, self.canvas_port)
    }

    fn command(&self, program: PathBuf) -> Command {
        let address = self.address();
        let mut command = Command::new(program);
        // Keep the same port at both ends so the server's exact Host and Origin checks work.
        command.args([
            "-nNTax",
            "-S",
            "none",
            "-o",
            "BatchMode=yes",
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
            "-L",
            &format!("{address}:{address}"),
        ]);
        if let Some(port) = self.ssh_port {
            command.arg("-p").arg(port.to_string());
        }
        command
            .arg("--")
            .arg(&self.destination)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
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
    ready: bool,
    child: Child,
    errors: Arc<Mutex<Vec<u8>>>,
    drain: JoinHandle<()>,
}

impl Tunnel {
    fn spawn(target: Target) -> Result<Self, String> {
        let program = ssh_binary().ok_or("Install the OpenSSH client and make it available on PATH.")?;
        let mut child = target
            .command(program)
            .spawn()
            .map_err(|e| format!("Could not start OpenSSH: {e}"))?;
        let mut stderr = child.stderr.take().expect("piped SSH stderr");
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
        Ok(Self {
            id: Uuid::new_v4(),
            target,
            ready: false,
            child,
            errors,
            drain,
        })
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
            "running": self.ready,
            "connecting": !self.ready,
            "destination": self.target.destination,
            "url": format!("http://{}/", self.target.address()),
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
        let address = target.address();
        let id = {
            let mut active = self.active();
            if active.as_mut().is_some_and(|tunnel| tunnel.ended().is_none()) {
                return Err("Disconnect the current SSH tunnel first.".into());
            }
            active.take();
            std::net::TcpListener::bind(address).map_err(|error| {
                format!(
                    "Could not use local port {} ({error}). Choose a different Browser access port on the target.",
                    address.port()
                )
            })?;
            let tunnel = Tunnel::spawn(target)?;
            let id = tunnel.id;
            *active = Some(tunnel);
            id
        };
        let ready = timeout(START_TIMEOUT, async {
            loop {
                self.check_tunnel(id)?;
                if timeout(PROBE_TIMEOUT, probe(address)).await == Ok(true) {
                    return Ok(());
                }
                sleep(Duration::from_millis(150)).await;
            }
        })
        .await
        .unwrap_or_else(|_| {
            Err("Could not reach Browser access over SSH. Check that it is running in This computer mode on the target port and that SSH allows local forwarding.".into())
        });

        let mut active = self.active();
        let tunnel = find_tunnel(&mut active, id)?;
        if let Err(error) = ready.and_then(|_| tunnel.ended().map_or(Ok(()), Err)) {
            active.take();
            return Err(error);
        }
        tunnel.ready = true;
        Ok(tunnel.status())
    }

    fn check_tunnel(&self, id: Uuid) -> Result<(), String> {
        find_tunnel(&mut self.active(), id)?.ended().map_or(Ok(()), Err)
    }

    pub fn status(&self) -> Value {
        let mut active = self.active();
        let Some(tunnel) = active.as_mut() else {
            return json!({ "running": false });
        };
        if !tunnel.ready {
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
}

fn find_tunnel(active: &mut Option<Tunnel>, id: Uuid) -> Result<&mut Tunnel, String> {
    active
        .as_mut()
        .filter(|tunnel| tunnel.id == id)
        .ok_or_else(|| "SSH connection cancelled.".into())
}

async fn probe(address: SocketAddrV4) -> bool {
    let Ok(mut stream) = TcpStream::connect(address).await else {
        return false;
    };
    let request = format!("GET / HTTP/1.1\r\nHost: {address}\r\nConnection: close\r\n\r\n");
    if stream.write_all(request.as_bytes()).await.is_err() {
        return false;
    }
    let mut response = Vec::new();
    if stream.take(8192).read_to_end(&mut response).await.is_err() {
        return false;
    }
    // An unauthenticated request uses the packaged pairing page, including on older targets.
    let Ok(response) = std::str::from_utf8(&response) else {
        return false;
    };
    response.split_once("\r\n\r\n").is_some_and(|(headers, body)| {
        headers.starts_with("HTTP/1.1 200 ")
            && body.contains("<title>Terminal Canvas · Browser access</title>")
            && body.contains("id=\"pair-form\"")
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::{Router, http::HeaderMap, response::Html, routing::get};

    fn target(destination: &str, canvas_port: u16) -> Option<Value> {
        Some(json!({ "destination": destination, "canvasPort": canvas_port }))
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
            assert!(Target::parse(target(destination, 41000)).is_ok(), "{destination}");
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
            assert!(Target::parse(target(destination, 41000)).is_err(), "{destination}");
        }
        assert!(Target::parse(target("host", 0)).is_err());
        assert!(
            Target::parse(Some(
                json!({ "destination": "host", "canvasPort": 41000, "sshPort": 65536 })
            ))
            .is_err()
        );
    }

    #[test]
    fn command_uses_a_loopback_forward_and_strict_configured_ssh_authentication() {
        let target = Target::parse(Some(
            json!({ "destination": " work-box ", "canvasPort": 41000, "sshPort": 2222 }),
        ))
        .unwrap();
        let command = target.command(PathBuf::from("ssh"));
        let args: Vec<_> = command.as_std().get_args().map(|arg| arg.to_str().unwrap()).collect();
        assert_eq!(args[0], "-nNTax");
        assert!(args.contains(&"BatchMode=yes"));
        assert!(args.contains(&"StrictHostKeyChecking=yes"));
        assert!(args.contains(&"ExitOnForwardFailure=yes"));
        assert!(args.ends_with(&["-L", "127.0.0.1:41000:127.0.0.1:41000", "-p", "2222", "--", "work-box"]));
    }

    #[tokio::test]
    async fn occupied_local_port_rejects_connect_before_launching_ssh() {
        let listener = std::net::TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
        let port = listener.local_addr().unwrap().port();
        let ssh = Ssh::default();
        assert!(
            ssh.connect(target("work-box", port))
                .await
                .unwrap_err()
                .contains("Could not use local port")
        );
        assert_eq!(ssh.status(), json!({ "running": false }));
    }

    #[tokio::test]
    async fn readiness_requires_the_target_pairing_page_even_over_a_slow_forward() {
        for body in ["A different web service", include_str!("../../src/remote-login.html")] {
            let listener = tokio::net::TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).await.unwrap();
            let std::net::SocketAddr::V4(address) = listener.local_addr().unwrap() else {
                unreachable!()
            };
            let router = Router::new().route(
                "/",
                get(move |headers: HeaderMap| async move {
                    assert_eq!(headers["host"], address.to_string());
                    if body.contains("pair-form") {
                        sleep(Duration::from_millis(900)).await;
                    }
                    Html(body)
                }),
            );
            let server = tokio::spawn(async move {
                axum::serve(listener, router).await.unwrap();
            });
            assert_eq!(
                timeout(PROBE_TIMEOUT, probe(address)).await.unwrap(),
                body.contains("pair-form")
            );
            server.abort();
        }
    }
}
