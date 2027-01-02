//! Terminal Canvas, the desktop app: a Tauri 2 host for the web UI in `src/`.
//!
//! The host logic is in [`host`], testable without a window. This module wires it to Tauri: one
//! command per renderer action, the `tc-asset` image scheme, the window, and the app lifecycle.

#[cfg(feature = "e2e")]
mod e2e;
mod editors;
mod endpoint_models;
mod explorer;
pub mod host;
mod http;
mod image_preview;
pub mod launches;
pub mod platform;
pub mod pointers;
pub mod portable;
pub mod protocol;
pub mod remote;
mod remote_mirror;
mod remote_tls;
mod ssh;
mod ssh_pair;
pub mod updates;
mod video_preview;
mod web_preview;
mod website_data;
mod website_suggest;
pub mod websites;
#[cfg(all(feature = "e2e", not(debug_assertions)))]
compile_error!("The e2e feature must never be enabled in release builds.");
#[cfg(windows)]
mod website_profile;
#[cfg(windows)]
mod website_views;
/// Public only for the native test in `tests/website_views_macos.rs`, which needs the main thread.
#[cfg(target_os = "macos")]
#[doc(hidden)]
#[path = "website_views_macos.rs"]
pub mod website_views;
#[cfg(windows)]
mod webview2;

use std::path::PathBuf;
use std::sync::Arc;

#[cfg(feature = "e2e")]
use e2e::{e2e_dialog, e2e_focus, e2e_open_ssh_window, e2e_request_close, e2e_state, e2e_websites};
use serde_json::Value;
use tauri::ipc::{Channel, InvokeBody, Request};
use tauri::utils::config::BackgroundThrottlingPolicy;
use tauri::webview::{NewWindowResponse, PermissionResponse};
use tauri::{LogicalSize, Manager, RunEvent, State, Url, Webview, WebviewUrl, WebviewWindowBuilder, WindowEvent};
use tc_pty::PtyBackend;
use tc_pty::manager::{Backend, Config};

use host::{AgentHome, Host, Paths};
use remote::Remote;
use updates::Updates;

const SSH_WINDOW: &str = "ssh-canvas";

/// Only the app's own pages: `tauri://localhost` on macOS and Linux, `http://tauri.localhost` on Windows.
pub fn is_app_url(url: &Url) -> bool {
    if !url.username().is_empty() || url.password().is_some() || url.port().is_some() {
        return false;
    }
    match url.scheme() {
        "tauri" => url.host_str() == Some("localhost"),
        "http" | "https" => url.host_str() == Some("tauri.localhost"),
        _ => false,
    }
}

/// Every command checks that it comes from the main window showing the app's own page.
fn authorized(webview: &Webview) -> Result<(), String> {
    let main = webview.label() == "main" && webview.url().is_ok_and(|url| is_app_url(&url));
    if main {
        Ok(())
    } else {
        Err("Unauthorized caller.".into())
    }
}

/// The `payload` argument, keeping the difference between an absent payload and `null`.
fn payload(request: &Request<'_>) -> Option<Value> {
    match request.body() {
        InvokeBody::Json(Value::Object(arguments)) => arguments.get("payload").cloned(),
        _ => None,
    }
}

macro_rules! actions {
    ($($name:ident => $action:literal),* $(,)?) => {
        $(
            #[tauri::command]
            async fn $name(webview: Webview, host: State<'_, Arc<Host>>, request: Request<'_>) -> Result<Value, String> {
                authorized(&webview)?;
                host.command($action, payload(&request).as_ref()).await
            }
        )*
    };
}

actions! {
    create_card => "create-card",
    rename_title => "rename-title",
    claude_accounts => "claude-accounts",
    endpoint_models => "endpoint-models",
    agent_setup => "agent-setup",
    tmux_setup => "tmux-setup",
    keep_running => "keep-running",
    autosave => "autosave",
    pointer_check => "pointer-check",
    pointer_configure => "pointer-configure",
    save => "save",
    save_as => "save-as",
    export => "export",
    open => "open",
    new => "new",
    close => "close",
    duplicate_directory => "duplicate-directory",
    start => "start",
    scroll_output => "scroll-output",
    stop => "stop",
    pick_folder => "pick-folder",
    pick_image => "pick-image",
    editor_pick => "editor-pick",
    editor_open => "editor-open",
    editor_save => "editor-save",
    editor_check => "editor-check",
    editor_link => "editor-link",
    explorer_open => "explorer-open",
    explorer_list => "explorer-list",
    unused_images => "unused-images",
    delete_unused_images => "delete-unused-images",
    open_link => "open-link",
    clipboard_read => "clipboard-read",
    clipboard_write => "clipboard-write",
    launch_result => "launch-result",
    remote_terminal_reply => "remote-terminal-reply",
    remote_layout_save => "remote-layout-save",
    remote_workspace_open => "remote-workspace-open",
}

/// Connects the renderer's event channel and returns the restored workspace. The renderer also
/// learns the app version and any update found before it connected.
#[tauri::command]
async fn initialize(
    webview: Webview,
    host: State<'_, Arc<Host>>,
    updates: State<'_, Arc<Updates>>,
    events: Channel<Value>,
) -> Result<Value, String> {
    authorized(&webview)?;
    websites::reset(webview.app_handle());
    host.connect(Arc::new(move |event| {
        let _ = events.send(event);
    }));
    host.emit(updates.event());
    let mut restored = host.command("initialize", None).await?;
    restored["whatsNew"] = updates.whats_new();
    restored["websiteLibrary"] = website_data::start(webview.app_handle()).await?;
    // The window is up and the workspace loaded: a portable update has started successfully.
    updates.started();
    Ok(restored)
}

/// The pages website cards need now, and where the live ones are.
#[tauri::command]
async fn website_sync(webview: Webview, payload: Value) -> Result<(), String> {
    authorized(&webview)?;
    websites::sync(webview.app_handle(), &payload)
}

/// Navigation and keyboard focus for one website card.
#[tauri::command]
async fn website_command(webview: Webview, payload: Value) -> Result<(), String> {
    authorized(&webview)?;
    websites::command(webview.app_handle(), &payload)
}

/// What website cards took over from Chrome or Edge, and the sign-ins they keep.
#[tauri::command]
async fn website_settings(webview: Webview, payload: Value) -> Result<Value, String> {
    authorized(&webview)?;
    website_data::run(webview.app_handle(), &payload).await
}

/// The user asked to check for updates now. Returns at once; progress and the result follow as
/// `update` events.
#[tauri::command]
async fn update_check(webview: Webview, updates: State<'_, Arc<Updates>>) -> Result<Value, String> {
    authorized(&webview)?;
    Ok(updates.check_now())
}

/// Load a release demo on demand without giving the webview network access.
#[tauri::command]
async fn update_demo(
    webview: Webview,
    updates: State<'_, Arc<Updates>>,
    request: Request<'_>,
) -> Result<String, String> {
    authorized(&webview)?;
    let args = payload(&request);
    let args = args.as_ref().ok_or("An update version and demo are required.")?;
    let version = args["version"].as_str().ok_or("An update version is required.")?;
    let file = args["file"].as_str().ok_or("A demo filename is required.")?;
    updates.demo(version, file).await
}

/// The user agreed to restart into the downloaded update; the renderer closes the app next.
#[tauri::command]
async fn update_install(
    webview: Webview,
    updates: State<'_, Arc<Updates>>,
    request: Request<'_>,
) -> Result<Value, String> {
    authorized(&webview)?;
    let version = payload(&request)
        .and_then(|version| version.as_str().map(str::to_owned))
        .ok_or("An update version is required.")?;
    updates.install(&version).await
}

macro_rules! remote_actions {
    ($($name:ident => $action:literal),* $(,)?) => { $(
        #[tauri::command]
        async fn $name(webview: Webview, remote: State<'_, Remote>, request: Request<'_>) -> Result<Value, String> {
            authorized(&webview)?;
            remote.command($action, payload(&request).as_ref()).await
        }
    )* };
}

remote_actions! {
    remote_start => "remote-start",
    remote_certificate => "remote-certificate",
    remote_stop => "remote-stop",
    remote_status => "remote-status",
    remote_rotate => "remote-rotate",
    remote_revoke => "remote-revoke",
}

#[tauri::command]
async fn ssh_connect(webview: Webview, ssh: State<'_, ssh::Ssh>, request: Request<'_>) -> Result<Value, String> {
    authorized(&webview)?;
    ssh.connect(payload(&request)).await
}

#[tauri::command]
async fn ssh_disconnect(webview: Webview, ssh: State<'_, ssh::Ssh>) -> Result<(), String> {
    authorized(&webview)?;
    ssh.disconnect();
    close_ssh_window(webview.app_handle());
    Ok(())
}

#[tauri::command]
async fn ssh_status(webview: Webview, ssh: State<'_, ssh::Ssh>) -> Result<Value, String> {
    authorized(&webview)?;
    let status = ssh.status();
    if status["message"].is_string() {
        close_ssh_window(webview.app_handle());
    }
    Ok(status)
}

fn close_ssh_window(app: &tauri::AppHandle) {
    if let Some(window) = app.get_webview_window(SSH_WINDOW) {
        let _ = window.destroy();
    }
}

#[tauri::command]
async fn ssh_open(webview: Webview, ssh: State<'_, ssh::Ssh>) -> Result<(), String> {
    authorized(&webview)?;
    let status = ssh.status();
    if status["running"].as_bool() != Some(true) {
        close_ssh_window(webview.app_handle());
        return Err("Connect the SSH tunnel first.".into());
    }
    let url = Url::parse(status["url"].as_str().expect("connected tunnel URL")).map_err(|error| error.to_string())?;
    open_ssh_window(
        webview.app_handle(),
        url,
        status["destination"].as_str().unwrap_or_default(),
        &ssh.grant().ok_or("Connect the SSH tunnel first.")?,
    )
}

fn open_ssh_window(app: &tauri::AppHandle, url: Url, destination: &str, grant: &str) -> Result<(), String> {
    if let Some(window) = app.get_webview_window(SSH_WINDOW) {
        return window.set_focus().map_err(|error| error.to_string());
    }
    let origin = url.origin();
    let port = url
        .port_or_known_default()
        .ok_or("The SSH port forward is unavailable.")?;
    let name = tc_core::ssh_pair::cookie_name(port);
    let cookie = tauri::webview::Cookie::parse(format!(
        "{name}={grant}; Domain=127.0.0.1; Path=/; HttpOnly; SameSite=Strict"
    ))
    .map_err(|_| "Could not create the SSH canvas session.")?;
    let blank = Url::parse("about:blank").expect("valid blank webview URL");
    let initial = blank.clone();
    let builder = WebviewWindowBuilder::new(app, SSH_WINDOW, WebviewUrl::External(blank))
        .title(format!("Terminal Canvas · SSH · {destination}"))
        .inner_size(1350.0, 850.0)
        .visible(false)
        .incognito(true)
        // Use the same browser bridge as a standalone browser, including with older targets.
        .initialization_script("delete window.__TAURI__;")
        .on_navigation(move |url| {
            url == &initial
                || (url.scheme() == "http"
                    && url.origin() == origin
                    && url.username().is_empty()
                    && url.password().is_none())
        })
        .on_new_window(|_, _| NewWindowResponse::Deny)
        .on_permission_request(|_, _| PermissionResponse::Deny);
    // WebView2 requires environments sharing a data directory to use the same options.
    #[cfg(windows)]
    let builder = builder.data_directory(app.state::<Arc<Host>>().ssh_webview_folder());
    #[cfg(all(windows, feature = "e2e"))]
    // The isolated SSH profile runs in a separate WebView2 browser process.
    let builder = if let Ok(port) = std::env::var("TC_E2E_SSH_CDP_PORT").unwrap_or_default().parse::<u16>() {
        builder.additional_browser_args(&browser_arguments(Some(&format!("--remote-debugging-port={port}"))))
    } else {
        builder
    };
    let window = builder
        .build()
        .map_err(|error| format!("Could not open the remote canvas: {error}"))?;
    if let Err(error) = window
        .set_cookie(cookie)
        .and_then(|()| window.navigate(url))
        .and_then(|()| window.show())
        .and_then(|()| window.set_focus())
    {
        let _ = window.destroy();
        return Err(format!("Could not open the SSH canvas session: {error}"));
    }
    Ok(())
}

/// Terminal screens or SSH scrollback requested from the desktop renderer.
#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct ScreenCapture {
    request_id: String,
    screens: std::collections::BTreeMap<String, String>,
}

#[tauri::command]
async fn remote_snapshot(webview: Webview, host: State<'_, Arc<Host>>, payload: ScreenCapture) -> Result<(), String> {
    authorized(&webview)?;
    host.remote_snapshot(payload.request_id, payload.screens).await;
    Ok(())
}

/// The image arrives as the raw IPC body, not as a JSON array of numbers.
#[tauri::command]
async fn import_image(webview: Webview, host: State<'_, Arc<Host>>, request: Request<'_>) -> Result<Value, String> {
    authorized(&webview)?;
    let bytes = match request.body() {
        InvokeBody::Raw(bytes) => Some(bytes.clone()),
        InvokeBody::Json(_) => None,
    };
    host.import_image(bytes).await
}

#[tauri::command]
async fn input(webview: Webview, host: State<'_, Arc<Host>>, id: String, data: String, seq: u64) -> Result<(), String> {
    authorized(&webview)?;
    host.input(&id, data, seq);
    Ok(())
}

#[tauri::command]
async fn resize(
    webview: Webview,
    host: State<'_, Arc<Host>>,
    id: String,
    cols: Value,
    rows: Value,
) -> Result<(), String> {
    authorized(&webview)?;
    host.resize(&id, &cols, &rows);
    Ok(())
}

#[tauri::command]
async fn ack(webview: Webview, host: State<'_, Arc<Host>>, id: String, amount: Value) -> Result<(), String> {
    authorized(&webview)?;
    host.acknowledge(&id, &amount);
    Ok(())
}

/// `tc-hook` ships next to the app's executable.
fn sidecar(name: &str) -> Option<PathBuf> {
    let file = format!("{name}{}", std::env::consts::EXE_SUFFIX);
    let hook = std::env::current_exe().ok()?.parent()?.join(file);
    if hook.is_file() {
        Some(hook)
    } else {
        eprintln!(
            "{} was not found, so AI sessions will not be captured and programs in terminals cannot open new ones. Build it with: cargo build -p tc-hook",
            hook.display()
        );
        None
    }
}

/// WebView2 switches. Supplying any replaces pinned Wry's defaults, so those come first. The rest
/// keep a minimized or covered window's timers running: xterm parses output on timers and output is
/// acknowledged once parsed, so throttled timers would pause every terminal at the high watermark.
#[cfg(any(windows, test))]
fn browser_arguments(additional: Option<&str>) -> String {
    let mut arguments = String::from(
        "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection,IntensiveWakeUpThrottling \
         --autoplay-policy=no-user-gesture-required --disable-background-timer-throttling \
         --disable-renderer-backgrounding --disable-backgrounding-occluded-windows",
    );
    if let Some(additional) = additional.map(str::trim).filter(|value| !value.is_empty()) {
        arguments.push(' ');
        arguments.push_str(additional);
    }
    arguments
}

fn create_window(app: &tauri::App, host: &Arc<Host>) -> tauri::Result<()> {
    let media_host = Arc::downgrade(host);
    let builder = WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
        .title("Terminal Canvas")
        .visible(false)
        .inner_size(1500.0, 960.0)
        .background_color(tauri::window::Color(0x11, 0x13, 0x18, 0xff))
        // OS file drops must reach the canvas as images.
        .disable_drag_drop_handler()
        // Ctrl+wheel and Ctrl+= belong to the canvas.
        .zoom_hotkeys_enabled(false)
        .on_navigation(|url| is_app_url(url) && !url.path().starts_with(video_preview::PATH))
        .on_web_resource_request(move |request, response| {
            if let Some(host) = media_host.upgrade() {
                host.video_previews.respond(&request, response);
            }
        })
        .on_new_window(|_, _| NewWindowResponse::Deny)
        .on_permission_request(|_, _| PermissionResponse::Deny)
        // Terminals keep running while the window is minimized or covered (macOS 14+; WebView2
        // gets the same through `browser_arguments`).
        .background_throttling(BackgroundThrottlingPolicy::Disabled);
    #[cfg(feature = "e2e")]
    let builder = if let Some(run) = app.try_state::<e2e::TestRun>() {
        builder.data_directory(run.profile.join("webview"))
    } else {
        builder
    };
    #[cfg(windows)]
    let builder = {
        // WebView2 150+ ignores environment overrides in an elevated host. The explicit API is
        // honored, so tests pass theirs here; this forwarding is absent from normal builds.
        #[cfg(feature = "e2e")]
        let test = std::env::var("TC_E2E_WEBVIEW_ARGUMENTS").ok();
        #[cfg(not(feature = "e2e"))]
        let test: Option<String> = None;
        builder.additional_browser_args(&browser_arguments(test.as_deref()))
    };
    let window = builder.build()?;
    // Electron's width/height (and minima) include native decorations. Tauri's sizing
    // methods address the content area. Measure the actual frame at this display's DPI
    // rather than making the canvas larger by a platform-specific title bar and border.
    let scale = window.scale_factor()?;
    let outer = window.outer_size()?.to_logical::<f64>(scale);
    let inner = window.inner_size()?.to_logical::<f64>(scale);
    let frame = LogicalSize::new(
        (outer.width - inner.width).max(0.0),
        (outer.height - inner.height).max(0.0),
    );
    let monitor = window.current_monitor()?.or(window.primary_monitor()?);
    let work_area = monitor.map(|monitor| monitor.work_area().size.to_logical::<f64>(scale));
    let outer = initial_outer_size(work_area);
    #[cfg(all(windows, feature = "e2e"))]
    let outer = e2e::outer_for_emulated_dpi(outer, scale, std::env::var("TC_E2E_WEBVIEW_ARGUMENTS").ok().as_deref());
    window.set_min_size(Some(content_size_for_outer(LogicalSize::new(1000.0, 680.0), frame)))?;
    window.set_size(content_size_for_outer(outer, frame))?;
    window.show()?;
    // The hidden sizing pass bypasses the builder's normal foreground activation.
    window.set_focus()?;
    let closing = Arc::clone(host);
    let updates = Arc::clone(&app.state::<Arc<Updates>>());
    window.on_window_event(move |event| match event {
        WindowEvent::CloseRequested { api, .. } if closing.close_requested() => api.prevent_close(),
        WindowEvent::Focused(true) => updates.check_if_due(),
        #[cfg(windows)]
        WindowEvent::Moved(_) => website_views::moved(),
        // Unexpected native destruction can skip the renderer handshake. macOS does not request
        // app exit automatically when its last window closes.
        WindowEvent::Destroyed if !closing.quitting() => {
            let host = Arc::clone(&closing);
            tauri::async_runtime::spawn(async move { host.renderer_crashed().await });
        }
        _ => {}
    });
    #[cfg(windows)]
    webview2::configure(&window, Arc::clone(host))?;
    Ok(())
}

fn content_size_for_outer(outer: LogicalSize<f64>, frame: LogicalSize<f64>) -> LogicalSize<f64> {
    LogicalSize::new(
        (outer.width - frame.width).max(1.0),
        (outer.height - frame.height).max(1.0),
    )
}

fn initial_outer_size(work_area: Option<LogicalSize<f64>>) -> LogicalSize<f64> {
    // Electron constrains initial bounds to the work area. An explicit Tauri
    // resize would otherwise enlarge a window past a small monitor's bounds.
    let work = work_area.unwrap_or(LogicalSize::new(1500.0, 960.0));
    LogicalSize::new(work.width.clamp(1000.0, 1500.0), work.height.clamp(680.0, 960.0))
}

pub fn run() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(
            tauri_plugin_opener::Builder::new()
                .open_js_links_on_click(false)
                .build(),
        )
        // No updater permission reaches JavaScript; `updates` drives it from Rust.
        .plugin(tauri_plugin_updater::Builder::new().build())
        .register_asynchronous_uri_scheme_protocol("tc-asset", |context, request, responder| {
            if context.webview_label() != "main" {
                responder.respond(tauri::http::Response::builder().status(403).body(Vec::new()).unwrap());
                return;
            }
            let assets = context.app_handle().state::<Arc<Host>>().assets_folder();
            let uri = request.uri().to_string();
            std::thread::spawn(move || {
                let response = protocol::asset_response(&assets, &uri);
                #[cfg(feature = "e2e")]
                eprintln!("tc-asset {uri} -> {} (assets: {})", response.status(), assets.display());
                responder.respond(response);
            });
        })
        .invoke_handler(tauri::generate_handler![
            initialize,
            create_card,
            rename_title,
            claude_accounts,
            endpoint_models,
            agent_setup,
            tmux_setup,
            keep_running,
            autosave,
            pointer_check,
            pointer_configure,
            save,
            save_as,
            export,
            open,
            new,
            close,
            duplicate_directory,
            start,
            scroll_output,
            stop,
            pick_folder,
            import_image,
            pick_image,
            editor_pick,
            editor_open,
            editor_save,
            editor_check,
            editor_link,
            explorer_open,
            explorer_list,
            unused_images,
            delete_unused_images,
            open_link,
            website_sync,
            website_command,
            website_settings,
            clipboard_read,
            clipboard_write,
            launch_result,
            input,
            resize,
            ack,
            update_check,
            update_install,
            update_demo,
            remote_start,
            remote_certificate,
            remote_snapshot,
            remote_terminal_reply,
            remote_layout_save,
            remote_workspace_open,
            remote_stop,
            remote_status,
            remote_rotate,
            remote_revoke,
            ssh_connect,
            ssh_disconnect,
            ssh_open,
            ssh_status,
            #[cfg(feature = "e2e")]
            e2e_state,
            #[cfg(feature = "e2e")]
            e2e_focus,
            #[cfg(feature = "e2e")]
            e2e_dialog,
            #[cfg(feature = "e2e")]
            e2e_request_close,
            #[cfg(feature = "e2e")]
            e2e_open_ssh_window,
            #[cfg(feature = "e2e")]
            e2e_websites,
        ])
        .setup(|app| {
            #[cfg(not(feature = "e2e"))]
            let data = tc_core::dirs::app_data_dir().ok_or("The app data folder is unavailable.")?;
            #[cfg(feature = "e2e")]
            let data = {
                let run = e2e::TestRun::from_args(std::env::args())?;
                let profile = run.profile.clone();
                eprintln!("Using isolated test profile: {}", profile.display());
                app.manage(run);
                app.add_capability(
                    tauri::ipc::CapabilityBuilder::new("e2e")
                        .window("main")
                        .permission("allow-e2e-state")
                        .permission("allow-e2e-focus")
                        .permission("allow-e2e-dialog")
                        .permission("allow-e2e-request-close")
                        .permission("allow-e2e-open-ssh-window")
                        .permission("allow-e2e-websites"),
                )?;
                profile
            };
            // Test runs install the skill only inside their profile and never offer the setup.
            let config = Config::from_environment();
            // Test runs keep the PATH they were given, without this machine's own tools added.
            #[cfg(feature = "e2e")]
            let config = Config {
                current_path: None,
                ..config
            };
            // The setup installs where shells' agents look: the shells' home and CLAUDE_CONFIG_DIR.
            #[cfg(not(feature = "e2e"))]
            let agents = (!config.home.is_empty()).then(|| AgentHome {
                home: PathBuf::from(&config.home),
                claude_config: config
                    .env
                    .get(tc_core::accounts::ENV)
                    .filter(|value| !value.is_empty())
                    .map(PathBuf::from),
                first_launch: true,
            });
            #[cfg(feature = "e2e")]
            let agents = Some(AgentHome {
                home: data.join("home"),
                claude_config: None,
                first_launch: false,
            });
            let paths = Paths {
                data,
                hook: sidecar("tc-hook"),
                agents,
                // Test builds never offer or run the install.
                tmux: (!cfg!(feature = "e2e")).then_some(host::detect_tmux as host::TmuxProbe),
            };
            let platform = Arc::new(platform::TauriPlatform::new(app.handle().clone()));
            #[cfg(not(feature = "e2e"))]
            let backend: Box<dyn Backend> = Box::new(PtyBackend);
            #[cfg(feature = "e2e")]
            let backend: Box<dyn Backend> = Box::new(e2e::TestBackend(PtyBackend));
            let host = Host::new(paths, platform, backend, config);
            app.manage(Arc::clone(&host));
            let resolver = app.asset_resolver();
            app.manage(Remote::new(
                Arc::clone(&host),
                Arc::new(move |path| {
                    resolver
                        .get(path.to_owned())
                        .map(|asset| (asset.bytes, asset.mime_type))
                }),
            ));
            app.manage(ssh::Ssh::default());
            let updates = Updates::new(app.handle(), Arc::clone(&host));
            app.manage(Arc::clone(&updates));
            create_window(app, &host)?;
            updates.start();
            Ok(())
        })
        .build(tauri::generate_context!());
    let app = match app {
        Ok(app) => app,
        Err(error) => {
            eprintln!("Terminal Canvas could not start: {error}");
            std::process::exit(1);
        }
    };
    app.run(|app, event| match event {
        // Quitting asks the renderer to confirm first, like closing the window.
        RunEvent::ExitRequested { api, .. }
            if app.try_state::<Arc<Host>>().is_some_and(|host| host.exit_requested()) =>
        {
            api.prevent_exit();
        }
        RunEvent::Exit => {
            if let Some(ssh) = app.try_state::<ssh::Ssh>() {
                ssh.disconnect();
            }
            if let Some(host) = app.try_state::<Arc<Host>>() {
                host.stop_all();
            }
            updates::apply_at_exit(app);
        }
        _ => {}
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn webview2_arguments_keep_wry_defaults_and_stop_background_throttling() {
        let defaults = browser_arguments(None);
        assert_eq!(browser_arguments(Some("  ")), defaults);
        assert!(defaults.starts_with("--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection,"));
        assert_eq!(
            defaults.matches("--disable-features=").count(),
            1,
            "a second list would replace the first"
        );
        for switch in [
            "--autoplay-policy=no-user-gesture-required",
            "--disable-background-timer-throttling",
            "--disable-renderer-backgrounding",
            "--disable-backgrounding-occluded-windows",
        ] {
            assert!(
                defaults.split_whitespace().any(|argument| argument == switch),
                "{switch}"
            );
        }
        assert!(defaults.contains("IntensiveWakeUpThrottling"));
        let test = browser_arguments(Some("--remote-debugging-port=9234 --force-device-scale-factor=1.25"));
        assert_eq!(
            test,
            format!("{defaults} --remote-debugging-port=9234 --force-device-scale-factor=1.25")
        );
    }

    #[test]
    fn initial_window_matches_the_reference_work_area_and_minimum() {
        assert_eq!(initial_outer_size(None), LogicalSize::new(1500.0, 960.0));
        assert_eq!(
            initial_outer_size(Some(LogicalSize::new(1920.0, 1040.0))),
            LogicalSize::new(1500.0, 960.0)
        );
        assert_eq!(
            initial_outer_size(Some(LogicalSize::new(1024.0, 720.0))),
            LogicalSize::new(1024.0, 720.0)
        );
        assert_eq!(
            initial_outer_size(Some(LogicalSize::new(800.0, 600.0))),
            LogicalSize::new(1000.0, 680.0)
        );
    }

    #[test]
    fn window_content_preserves_the_electron_outer_dimensions_at_each_display_scale() {
        for scale in [1.0, 1.25, 1.5, 2.0] {
            // A Windows frame: 16 logical pixels across and 39 including its title bar.
            let physical_frame = tauri::PhysicalSize::new(16.0 * scale, 39.0 * scale);
            let frame = physical_frame.to_logical::<f64>(scale);
            assert_eq!(
                content_size_for_outer(LogicalSize::new(1500.0, 960.0), frame),
                LogicalSize::new(1484.0, 921.0)
            );
            assert_eq!(
                content_size_for_outer(LogicalSize::new(1000.0, 680.0), frame),
                LogicalSize::new(984.0, 641.0)
            );
        }
        let mac_frame = LogicalSize::new(0.0, 22.0);
        assert_eq!(
            content_size_for_outer(LogicalSize::new(1500.0, 960.0), mac_frame),
            LogicalSize::new(1500.0, 938.0)
        );
    }

    #[test]
    fn windows_bundle_overlay_is_valid_and_ships_the_hook_with_webview_installation() {
        let mut base: Value = serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        let overlay: Value = serde_json::from_str(include_str!("../bundle.windows.json")).unwrap();
        base["mainBinaryName"] = overlay["mainBinaryName"].clone();
        base["bundle"] = overlay["bundle"].clone();
        let config: tauri::Config = serde_json::from_value(base).unwrap();
        assert_eq!(config.main_binary_name.as_deref(), Some("Terminal Canvas"));
        assert_eq!(config.bundle.external_bin.unwrap(), ["binaries/tc-hook"]);
        assert_eq!(overlay["bundle"]["targets"], serde_json::json!(["nsis"]));
        assert_eq!(
            overlay["bundle"]["windows"]["webviewInstallMode"]["type"],
            "downloadBootstrapper"
        );
        assert_eq!(overlay["bundle"]["windows"]["nsis"]["installMode"], "currentUser");
    }

    #[test]
    fn macos_and_linux_bundle_overlays_ship_the_hook_in_updatable_formats() {
        for (overlay, targets) in [
            (include_str!("../bundle.macos.json"), serde_json::json!(["app", "dmg"])),
            (
                include_str!("../bundle.linux.json"),
                serde_json::json!(["appimage", "deb"]),
            ),
        ] {
            let mut base: Value = serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
            let overlay: Value = serde_json::from_str(overlay).unwrap();
            base["bundle"] = overlay["bundle"].clone();
            let config: tauri::Config = serde_json::from_value(base).unwrap();
            assert!(config.bundle.active);
            assert_eq!(config.bundle.external_bin.unwrap(), ["binaries/tc-hook"]);
            assert_eq!(overlay["bundle"]["targets"], targets);
        }
    }

    #[test]
    fn navigation_accepts_only_the_local_app_origins() {
        for url in [
            "tauri://localhost/index.html",
            "http://tauri.localhost/index.html",
            "https://tauri.localhost/",
        ] {
            assert!(is_app_url(&Url::parse(url).unwrap()), "{url}");
        }
        for url in [
            "https://example.com/",
            "file:///index.html",
            "javascript:alert(1)",
            "http://localhost/",
            "http://tauri.localhost:4174/",
            "http://user:password@tauri.localhost/",
            "tauri://other/index.html",
        ] {
            assert!(!is_app_url(&Url::parse(url).unwrap()), "{url}");
        }
    }
}
