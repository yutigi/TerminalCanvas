//! Test-only profile isolation and diagnostics. None of this module is compiled in normal builds.
use std::collections::VecDeque;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};

use serde_json::{Value, json};
use tauri::{Manager, State, Webview};
use tc_pty::manager::{Backend, EventSink, Process, SessionKey, SpawnRequest};

use crate::host::Host;

#[cfg(any(windows, test))]
pub fn outer_for_emulated_dpi(
    outer: tauri::LogicalSize<f64>,
    os_scale: f64,
    arguments: Option<&str>,
) -> tauri::LogicalSize<f64> {
    let scale = arguments
        .and_then(|args| {
            args.split_whitespace()
                .find_map(|arg| arg.strip_prefix("--force-device-scale-factor="))
        })
        .and_then(|value| value.parse::<f64>().ok())
        .filter(|scale| scale.is_finite() && *scale > 0.0 && *scale <= 4.0);
    match scale {
        // The browser flag changes WebView DPI, not monitor DPI. Preserve the
        // same logical app minimum during that test-only emulation.
        Some(scale) => tauri::LogicalSize::new(
            outer.width.max(1000.0 * scale / os_scale),
            outer.height.max(680.0 * scale / os_scale),
        ),
        None => outer,
    }
}

// User PowerShell profiles can rebuild PATH after the harness prepends its controlled tools.
// Test shells skip those profiles, so an automatic resume can never fall through to a real CLI.
pub struct TestBackend(pub tc_pty::PtyBackend);

fn isolated_request(request: &SpawnRequest) -> SpawnRequest {
    let mut isolated = request.clone();
    let shell = request
        .shell
        .rsplit(['\\', '/'])
        .next()
        .unwrap_or("")
        .to_ascii_lowercase();
    if matches!(shell.as_str(), "powershell" | "powershell.exe" | "pwsh" | "pwsh.exe")
        && !isolated.args.iter().any(|arg| arg.eq_ignore_ascii_case("-NoProfile"))
    {
        isolated.args.insert(0, "-NoProfile".into());
    }
    if matches!(shell.as_str(), "powershell" | "powershell.exe" | "pwsh" | "pwsh.exe")
        && let Some(encoded) = isolated
            .args
            .iter()
            .position(|arg| arg.eq_ignore_ascii_case("-EncodedCommand"))
        && let Some(argument) = isolated.args.get_mut(encoded + 1)
    {
        let bytes = tc_core::node::base64_decode(argument);
        let units: Vec<u16> = bytes
            .chunks_exact(2)
            .map(|pair| u16::from_le_bytes([pair[0], pair[1]]))
            .collect();
        if bytes.len().is_multiple_of(2)
            && let Ok(script) = String::from_utf16(&units)
        {
            let prefix = include_str!("../../tests/fixtures/powershell-test-isolation.ps1");
            *argument = tc_pty::shell::powershell_args(&format!("{prefix}\n{script}"))
                .pop()
                .unwrap();
        }
    }
    isolated
}

impl Backend for TestBackend {
    fn spawn(
        &mut self,
        request: &SpawnRequest,
        key: SessionKey,
        events: EventSink,
    ) -> std::io::Result<Box<dyn Process>> {
        self.0.spawn(&isolated_request(request), key, events)
    }

    fn watch_directory(
        &mut self,
        pid: u32,
        platform: tc_core::Platform,
        key: SessionKey,
        events: EventSink,
    ) -> Box<dyn Send> {
        self.0.watch_directory(pid, platform, key, events)
    }
}

pub struct TestRun {
    pub profile: PathBuf,
    pub links: Mutex<Vec<String>>,
    pub choices: Mutex<VecDeque<Option<PathBuf>>>,
    pub dialogs: Mutex<Vec<Value>>,
}

impl TestRun {
    pub fn from_args(args: impl IntoIterator<Item = String>) -> Result<Self, String> {
        let root = std::env::var_os("TC_E2E_ROOT")
            .map(PathBuf::from)
            .unwrap_or_else(|| PathBuf::from(env!("CARGO_MANIFEST_DIR")).join(".."));
        if !root.is_absolute() {
            return Err("The test root must be absolute.".into());
        }
        Self::from_args_in(args, root)
    }

    fn from_args_in(args: impl IntoIterator<Item = String>, root: PathBuf) -> Result<Self, String> {
        let mut profile = None;
        for arg in args {
            let name = if arg == "--smoke-test" {
                Some("tauri-smoke-profile")
            } else if let Some(phase) = arg.strip_prefix("--restoration-smoke=") {
                if !matches!(phase, "save" | "reopen") {
                    return Err("Restoration phase must be save or reopen.".into());
                }
                Some("tauri-restoration-profile")
            } else {
                None
            };
            if let Some(name) = name {
                if profile.is_some() {
                    return Err("Choose one test profile flag.".into());
                }
                profile = Some(root.join(".cache").join(name));
            }
        }
        // A test build must never fall back to the user's real workspace, even when launched
        // through a native app bundle that supplies no command-line arguments.
        let profile = profile.unwrap_or_else(|| root.join(".cache/tauri-smoke-profile"));
        Ok(Self {
            profile,
            links: Mutex::new(Vec::new()),
            choices: Mutex::new(VecDeque::new()),
            dialogs: Mutex::new(Vec::new()),
        })
    }
}

#[tauri::command]
pub async fn e2e_state(webview: Webview, host: State<'_, Arc<Host>>, run: State<'_, TestRun>) -> Result<Value, String> {
    crate::authorized(&webview)?;
    Ok(json!({
        "host": host.diagnostics().await,
        "profile": run.profile,
        "links": *run.links.lock().unwrap(),
        "dialogs": *run.dialogs.lock().unwrap(),
    }))
}

#[tauri::command]
pub fn e2e_dialog(webview: Webview, run: State<'_, TestRun>, path: Option<PathBuf>) -> Result<(), String> {
    crate::authorized(&webview)?;
    run.choices.lock().unwrap().push_back(path);
    Ok(())
}

#[tauri::command]
pub fn e2e_request_close(webview: Webview, _run: State<'_, TestRun>) -> Result<(), String> {
    crate::authorized(&webview)?;
    webview
        .app_handle()
        .get_webview_window("main")
        .ok_or("The main window is unavailable.")?
        .close()
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn e2e_open_ssh_window(
    webview: Webview,
    remote: State<'_, crate::remote::Remote>,
    host: State<'_, Arc<Host>>,
) -> Result<(), String> {
    crate::authorized(&webview)?;
    // Exercise the real window builder against the isolated app's own pairing page.
    let status = remote.command("remote-status", None).await?;
    let url = status["url"]
        .as_str()
        .and_then(|url| tauri::Url::parse(url).ok())
        .filter(|url| url.scheme() == "http" && url.host_str() == Some("127.0.0.1"))
        .ok_or("Start loopback Browser access first.")?;
    let port = url.port_or_known_default().expect("loopback HTTP port");
    let data = host.data_folder().to_owned();
    let grant = tokio::task::spawn_blocking(move || {
        let discovered = tc_core::ssh_pair::discover_port(&data)?;
        if discovered != port {
            return Err(std::io::Error::other(
                "SSH discovery returned the wrong Browser access port",
            ));
        }
        tc_core::ssh_pair::request_grant(&data, discovered)
    })
    .await
    .map_err(|error| error.to_string())?
    .map_err(|error| error.to_string())?;
    crate::open_ssh_window(webview.app_handle(), url, "Loopback test", &grant)
}

/// How many native website pages exist.
#[tauri::command]
pub async fn e2e_websites(webview: Webview, _run: State<'_, TestRun>) -> Result<usize, String> {
    crate::authorized(&webview)?;
    #[cfg(any(windows, target_os = "macos"))]
    {
        let (reply, count) = tokio::sync::oneshot::channel();
        webview
            .run_on_main_thread(move || {
                let _ = reply.send(crate::website_views::count());
            })
            .map_err(|error| error.to_string())?;
        count.await.map_err(|error| error.to_string())
    }
    #[cfg(not(any(windows, target_os = "macos")))]
    Ok(0)
}

#[tauri::command]
pub fn e2e_focus(webview: Webview, _run: State<'_, TestRun>) -> Result<(), String> {
    crate::authorized(&webview)?;
    let window = webview
        .app_handle()
        .get_webview_window("main")
        .ok_or("The main window is unavailable.")?;
    window.unminimize().map_err(|error| error.to_string())?;
    window.show().map_err(|error| error.to_string())?;
    window.set_focus().map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn relocated_test_binaries_keep_profiles_under_the_explicit_test_root() {
        let root = std::env::temp_dir().join("relocated kit ไทย 工作");
        let run = TestRun::from_args_in(["--restoration-smoke=save".into()], root.clone()).unwrap();
        assert_eq!(run.profile, root.join(".cache/tauri-restoration-profile"));
        assert_eq!(
            TestRun::from_args_in([], root.clone()).unwrap().profile,
            root.join(".cache/tauri-smoke-profile")
        );
    }

    #[test]
    fn emulated_browser_dpi_retains_the_logical_app_minimum() {
        let small = tauri::LogicalSize::new(1024.0, 720.0);
        assert_eq!(outer_for_emulated_dpi(small, 1.0, None), small);
        assert_eq!(
            outer_for_emulated_dpi(small, 1.0, Some("--force-device-scale-factor=1.5")),
            tauri::LogicalSize::new(1500.0, 1020.0)
        );
        assert_eq!(
            outer_for_emulated_dpi(small, 1.5, Some("--force-device-scale-factor=1.5")),
            small
        );
        assert_eq!(
            outer_for_emulated_dpi(small, 1.0, Some("--force-device-scale-factor=NaN")),
            small
        );
    }

    #[test]
    fn powershell_test_history_is_isolated_without_changing_the_integration_script() {
        let script = "Write-Output 'integration ไทย 工作 🚀'";
        let request = SpawnRequest {
            shell: "powershell.exe".into(),
            args: tc_pty::shell::powershell_args(script),
            cwd: "/test".into(),
            cols: 80,
            rows: 24,
            env: Default::default(),
        };
        let isolated = isolated_request(&request);
        let bytes = tc_core::node::base64_decode(isolated.args.last().unwrap());
        let units: Vec<u16> = bytes
            .chunks_exact(2)
            .map(|pair| u16::from_le_bytes([pair[0], pair[1]]))
            .collect();
        let actual = String::from_utf16(&units).unwrap();
        assert!(actual.contains("-HistorySaveStyle SaveNothing"));
        assert!(actual.contains("-PredictionSource None"));
        assert!(actual.ends_with(script));
        assert_eq!(isolated.args[0], "-NoProfile");
    }

    #[test]
    fn powershell_test_shells_cannot_replace_the_controlled_tool_path_from_a_profile() {
        for shell in [
            "powershell.exe",
            "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe",
            "pwsh",
            "PWSH.EXE",
            "cmd.exe",
            "/bin/bash",
        ] {
            let request = SpawnRequest {
                shell: shell.into(),
                args: vec!["-NoExit".into()],
                cwd: "/test".into(),
                cols: 80,
                rows: 24,
                env: [("Path".into(), "controlled-tools;system-tools".into())].into(),
            };
            let isolated = isolated_request(&request);
            assert_eq!(isolated.env, request.env);
            assert_eq!(isolated.cwd, request.cwd);
            let powershell =
                shell.to_ascii_lowercase().contains("powershell") || shell.to_ascii_lowercase().contains("pwsh");
            assert_eq!(
                isolated.args.first().unwrap(),
                if powershell { "-NoProfile" } else { "-NoExit" }
            );
        }
    }
    #[test]
    fn flags_use_only_isolated_profiles_and_restoration_phases_share_one() {
        let run = |args: &[&str]| TestRun::from_args(args.iter().map(|arg| (*arg).to_owned()));
        assert!(run(&[]).unwrap().profile.ends_with(".cache/tauri-smoke-profile"));
        let smoke = run(&["--smoke-test"]).unwrap();
        let save = run(&["--restoration-smoke=save"]).unwrap();
        let reopen = run(&["--restoration-smoke=reopen"]).unwrap();
        assert_ne!(smoke.profile, save.profile);
        assert_eq!(save.profile, reopen.profile);
        assert!(smoke.profile.ends_with(".cache/tauri-smoke-profile"));
        assert!(run(&["--restoration-smoke=unknown"]).is_err());
        assert!(run(&["--smoke-test", "--restoration-smoke=save"]).is_err());
    }
}
