//! Copies the pinned xterm.js files into `src/vendor/` (Tauri cannot serve `../node_modules`), and
//! declares the app's commands so each needs a capability permission.

use std::fmt::Write as _;
use std::path::Path;

/// `node_modules` path → `src/vendor` name.
const XTERM: [(&str, &str); 4] = [
    ("@xterm/xterm/lib/xterm.js", "xterm.js"),
    ("@xterm/xterm/css/xterm.css", "xterm.css"),
    ("@xterm/addon-fit/lib/addon-fit.js", "addon-fit.js"),
    ("@xterm/addon-serialize/lib/addon-serialize.js", "addon-serialize.js"),
];

const COMMANDS: &[&str] = &[
    "initialize",
    "create_card",
    "rename_title",
    "claude_accounts",
    "endpoint_models",
    "agent_setup",
    "tmux_setup",
    "keep_running",
    "autosave",
    "pointer_check",
    "pointer_configure",
    "save",
    "save_as",
    "export",
    "open",
    "new",
    "close",
    "duplicate_directory",
    "start",
    "scroll_output",
    "stop",
    "pick_folder",
    "import_image",
    "pick_image",
    "unused_images",
    "delete_unused_images",
    "open_link",
    "website_sync",
    "website_command",
    "website_settings",
    "clipboard_read",
    "clipboard_write",
    "launch_result",
    "input",
    "resize",
    "ack",
    "update_check",
    "update_install",
    "update_demo",
    "remote_start",
    "remote_certificate",
    "remote_snapshot",
    "remote_terminal_reply",
    "remote_layout_save",
    "remote_workspace_open",
    "remote_stop",
    "remote_status",
    "remote_rotate",
    "remote_revoke",
    "ssh_connect",
    "ssh_disconnect",
    "ssh_open",
    "ssh_status",
    "e2e_state",
    "e2e_focus",
    "e2e_dialog",
    "e2e_request_close",
    "e2e_open_ssh_window",
    "e2e_websites",
];

fn vendor_xterm() {
    let root = Path::new(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .expect("src-tauri is in the repository");
    let vendor = root.join("src").join("vendor");
    std::fs::create_dir_all(&vendor).expect("src/vendor can be created");
    for (source, name) in XTERM {
        let source = root.join("node_modules").join(source);
        println!("cargo:rerun-if-changed={}", source.display());
        let bytes =
            std::fs::read(&source).unwrap_or_else(|_| panic!("{} is missing: run npm ci first", source.display()));
        let target = vendor.join(name);
        // Unchanged files keep their timestamps, so the embedded assets are not rebuilt.
        if std::fs::read(&target).ok().as_deref() != Some(&bytes[..]) {
            std::fs::write(&target, bytes).expect("src/vendor is writable");
        }
    }
}

fn bundle_announcements() {
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../docs/announcements");
    println!("cargo:rerun-if-changed={}", root.display());
    let mut entries = match std::fs::read_dir(&root) {
        Ok(entries) => entries
            .map(|entry| entry.expect("announcement directory entry").path())
            .collect::<Vec<_>>(),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Vec::new(),
        Err(error) => panic!("Could not read {}: {error}", root.display()),
    };
    entries.sort();
    let mut source = String::from("&[\n");
    for folder in entries {
        let metadata = folder.join("announcement.json");
        if !metadata.is_file() {
            continue;
        }
        let slug = folder
            .file_name()
            .and_then(|name| name.to_str())
            .expect("UTF-8 announcement name");
        for ext in ["gif", "png"] {
            let demo = folder.join(format!("demo.{ext}"));
            if demo.is_file() {
                writeln!(
                    source,
                    "    BundledDemo {{ file: {:?}, metadata: include_str!({:?}), bytes: include_bytes!({:?}) }},",
                    format!("{slug}.{ext}"),
                    metadata.to_str().expect("UTF-8 announcement path"),
                    demo.to_str().expect("UTF-8 demo path"),
                )
                .expect("write announcement source");
            }
        }
    }
    source.push(']');
    let out = std::env::var_os("OUT_DIR").expect("Cargo output directory");
    std::fs::write(Path::new(&out).join("announcements.rs"), source).expect("write bundled announcements");
}

fn main() {
    vendor_xterm();
    bundle_announcements();
    let manifest = tauri_build::AppManifest::new().commands(COMMANDS);
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(manifest)).expect("Tauri build steps");
}
