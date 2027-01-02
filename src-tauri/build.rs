//! Copies the pinned xterm.js files into `src/vendor/` (Tauri cannot serve `../node_modules`), joins
//! the pinned CodeMirror packages into one script there, and declares the app's commands so each needs a capability permission.

use std::fmt::Write as _;
use std::path::Path;

/// `node_modules` path → `src/vendor` name.
const XTERM: [(&str, &str); 4] = [
    ("@xterm/xterm/lib/xterm.js", "xterm.js"),
    ("@xterm/xterm/css/xterm.css", "xterm.css"),
    ("@xterm/addon-fit/lib/addon-fit.js", "addon-fit.js"),
    ("@xterm/addon-serialize/lib/addon-serialize.js", "addon-serialize.js"),
];

/// The CodeMirror packages editor cards use and everything those need, each with the path of its
/// CommonJS build. Every build is one file, so joining them needs no bundler.
const CODEMIRROR: [(&str, &str); 24] = [
    ("style-mod", "dist/style-mod.cjs"),
    ("w3c-keyname", "index.cjs"),
    ("crelt", "dist/index.cjs"),
    ("@marijn/find-cluster-break", "dist/index.cjs"),
    ("@lezer/common", "dist/index.cjs"),
    ("@lezer/highlight", "dist/index.cjs"),
    ("@lezer/lr", "dist/index.cjs"),
    ("@lezer/css", "dist/index.cjs"),
    ("@lezer/html", "dist/index.cjs"),
    ("@lezer/javascript", "dist/index.cjs"),
    ("@lezer/markdown", "dist/index.cjs"),
    ("@codemirror/state", "dist/index.cjs"),
    ("@codemirror/view", "dist/index.cjs"),
    ("@codemirror/streamparser", "dist/index.cjs"),
    ("@codemirror/language", "dist/index.cjs"),
    ("@codemirror/commands", "dist/index.cjs"),
    ("@codemirror/search", "dist/index.cjs"),
    ("@codemirror/autocomplete", "dist/index.cjs"),
    ("@codemirror/lint", "dist/index.cjs"),
    ("@codemirror/lang-css", "dist/index.cjs"),
    ("@codemirror/lang-html", "dist/index.cjs"),
    ("@codemirror/lang-javascript", "dist/index.cjs"),
    ("@codemirror/lang-markdown", "dist/index.cjs"),
    ("@codemirror/legacy-modes", ""),
];

/// The languages taken from `@codemirror/legacy-modes/mode/`, as `src/code-editor.js` names them.
const MODES: [&str; 23] = [
    "clike",
    "cmake",
    "css",
    "diff",
    "dockerfile",
    "go",
    "groovy",
    "haskell",
    "javascript",
    "lua",
    "perl",
    "powershell",
    "properties",
    "protobuf",
    "python",
    "r",
    "ruby",
    "rust",
    "shell",
    "sql",
    "swift",
    "toml",
    "xml",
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
    "editor_pick",
    "editor_open",
    "editor_save",
    "editor_check",
    "editor_link",
    "explorer_open",
    "explorer_list",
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

fn repository() -> &'static Path {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .expect("src-tauri is in the repository")
}

fn npm_file(path: &str) -> Vec<u8> {
    let source = repository().join("node_modules").join(path);
    println!("cargo:rerun-if-changed={}", source.display());
    std::fs::read(&source).unwrap_or_else(|_| panic!("{} is missing: run npm ci first", source.display()))
}

fn vendor(name: &str, bytes: &[u8]) {
    let vendor = repository().join("src").join("vendor");
    std::fs::create_dir_all(&vendor).expect("src/vendor can be created");
    let target = vendor.join(name);
    // Unchanged files keep their timestamps, so the embedded assets are not rebuilt.
    if std::fs::read(&target).ok().as_deref() != Some(bytes) {
        std::fs::write(&target, bytes).expect("src/vendor is writable");
    }
}

fn vendor_xterm() {
    for (source, name) in XTERM {
        vendor(name, &npm_file(source));
    }
}

/// Writes `src/vendor/codemirror.js`: one plain script, allowed by `script-src 'self'`, that sets
/// `window.CodeMirrorModules` to a `require` for the packages inside it.
fn vendor_codemirror() {
    let text = |path: &str| String::from_utf8(npm_file(path)).expect("npm packages are UTF-8");
    let mut licenses: Vec<(String, String)> = Vec::new();
    let mut modules: Vec<(String, String)> = Vec::new();
    for (package, file) in CODEMIRROR {
        let license = text(&format!("{package}/LICENSE"));
        match licenses.iter_mut().find(|(known, _)| *known == license) {
            Some((_, packages)) => packages.extend([", ", package]),
            None => licenses.push((license, package.to_owned())),
        }
        if !file.is_empty() {
            modules.push((package.to_owned(), text(&format!("{package}/{file}"))));
        }
    }
    for mode in MODES {
        let name = format!("@codemirror/legacy-modes/mode/{mode}");
        let source = text(&format!("{name}.cjs"));
        modules.push((name, source));
    }
    let mut script = String::from("/* Generated by src-tauri/build.rs from the pinned npm packages.\n");
    for (license, packages) in &licenses {
        write!(script, "\n{packages}:\n\n{}\n", license.trim().replace("*/", "* /")).expect("write license");
    }
    script.push_str(
        "*/\n(function () {\n'use strict';\nconst modules = Object.create(null), loaded = Object.create(null);\n",
    );
    script.push_str("function require(name) {\n    if (!loaded[name]) { const module = loaded[name] = { exports: {} }; modules[name](module, module.exports); }\n    return loaded[name].exports;\n}\n");
    for (name, source) in &modules {
        for needed in source
            .split("require('")
            .skip(1)
            .filter_map(|rest| rest.split('\'').next())
        {
            assert!(
                modules.iter().any(|(name, _)| name == needed),
                "{name} needs {needed}: add it to CODEMIRROR and package.json"
            );
        }
        write!(
            script,
            "modules['{name}'] = function (module, exports) {{\n{source}\n}};\n"
        )
        .expect("write module");
    }
    script.push_str("window.CodeMirrorModules = require;\n})();\n");
    vendor("codemirror.js", script.as_bytes());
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
    vendor_codemirror();
    bundle_announcements();
    let manifest = tauri_build::AppManifest::new().commands(COMMANDS);
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(manifest)).expect("Tauri build steps");
}
