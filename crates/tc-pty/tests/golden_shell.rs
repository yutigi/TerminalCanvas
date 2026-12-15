//! The generated shell integration text matches the JavaScript host's output byte for byte
//! (`tests/golden/shell/`), except for the intended hook changes: Bash runs `"$TC_HOOK"` directly,
//! Claude's hook runs `tc-hook record claude` instead of Electron as Node, and every terminal,
//! including cmd, gets a launch request inbox named by `TC_LAUNCH_DIR`. Codex also receives a
//! launch-only SessionStart hook, without changing the frozen Node fixtures.

use std::path::{Path, PathBuf};

use serde_json::Value;
use tc_core::Platform;
use tc_pty::integration::prepare;
use tc_pty::shell::{
    POWERSHELL_BOOTSTRAP, bash_source, claude_hook_command, claude_settings, encode_command, powershell_args,
    powershell_source,
};

fn golden(name: &str) -> String {
    let path = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../tests/golden/shell")
        .join(name);
    std::fs::read_to_string(&path).unwrap_or_else(|error| panic!("{}: {error}", path.display()))
}

fn golden_json(name: &str) -> Value {
    serde_json::from_str(&golden(name)).unwrap()
}

const WINDOWS_SETTINGS: &str = "C:\\Users\\tc\\AppData\\Roaming\\terminal-canvas\\shell-integration\\00000000-0000-4000-8000-000000000000.settings.json";
const UNIX_SETTINGS: &str =
    "/home/tc/.config/terminal-canvas/shell-integration/00000000-0000-4000-8000-000000000000.settings.json";
const JS_BASH_HOOK: &str = "ELECTRON_RUN_AS_NODE=1 \"$TC_NODE\" \"$TC_HOOK\" emit";

#[test]
fn powershell_text_adds_only_the_codex_start_hook() {
    assert_eq!(POWERSHELL_BOOTSTRAP, golden("powershell-bootstrap.ps1"));
    let args: Value = powershell_args(POWERSHELL_BOOTSTRAP).into_iter().collect();
    assert_eq!(args, golden_json("powershell-args.json"));
    assert_eq!(
        powershell_source(WINDOWS_SETTINGS),
        with_codex_hook(golden("powershell-source.ps1"), true)
    );
    assert_eq!(
        powershell_source("C:\\Users\\O'Brien\\it's.settings.json"),
        with_codex_hook(golden("powershell-source-quoted.ps1"), true)
    );
}

#[test]
fn bash_text_adds_the_codex_start_hook_and_runs_native_hooks() {
    for (settings, file) in [
        (UNIX_SETTINGS, "bash-source.bash"),
        ("/home/o'brien/it's.settings.json", "bash-source-quoted.bash"),
    ] {
        let javascript = golden(file);
        assert_eq!(javascript.matches(JS_BASH_HOOK).count(), 2);
        assert_eq!(
            bash_source(settings),
            with_codex_hook(javascript.replace(JS_BASH_HOOK, "\"$TC_HOOK\" emit"), false)
        );
    }
}

/// Claude's management commands run unwrapped: they start no session and reject `--settings`.
const POWERSHELL_CLAUDE_COMMANDS: &str = "    # Claude's management commands, such as `claude auth login`, start no session and reject --settings.\n    if ($provider -eq 'claude' -and $arguments.Count -gt 0 -and $arguments[0] -cin @('agents', 'attach', 'auth', 'auto-mode', 'doctor', 'gateway', 'import', 'install', 'logs', 'mcp', 'plugin', 'plugins', 'purge', 'respawn', 'rm', 'setup-token', 'stop', 'kill', 'ultrareview', 'update', 'upgrade')) { & $executable @arguments; return }\n";
const BASH_CLAUDE_COMMANDS: &str = "    # Claude's management commands, such as `claude auth login`, start no session and reject --settings.\n    if [ \"$provider\" = claude ]; then case \"$1\" in agents|attach|auth|auto-mode|doctor|gateway|import|install|logs|mcp|plugin|plugins|purge|respawn|rm|setup-token|stop|kill|ultrareview|update|upgrade) \"$executable\" \"$@\"; return;; esac; fi\n";

/// Keep the frozen Node oracle intact and make the new launch-only behavior explicit.
fn with_codex_hook(source: String, windows: bool) -> String {
    let source = with_claude_commands(with_codex_start_hook(source, windows), windows);
    if windows {
        source
    } else {
        source
            .replace("__tc_cwd() { printf", "__tc_cwd() { local tc_status=$?; printf")
            .replace(
                "; }\nif [[ $(declare -p PROMPT_COMMAND",
                "; printf '\\033]777;tc-ready;1\\007'; return \"$tc_status\"; }\nif [[ $(declare -p PROMPT_COMMAND",
            )
    }
}

fn with_claude_commands(source: String, windows: bool) -> String {
    if windows {
        source.replacen(
            "    $env:TC_LAUNCH_TOKEN = [guid]",
            &format!("{POWERSHELL_CLAUDE_COMMANDS}    $env:TC_LAUNCH_TOKEN = [guid]"),
            1,
        )
    } else {
        source.replacen(
            "    token=$(cat /proc",
            &format!("{BASH_CLAUDE_COMMANDS}    token=$(cat /proc"),
            1,
        )
    }
}

fn with_codex_start_hook(source: String, windows: bool) -> String {
    if windows {
        source
            .replace("    $extra = @()", "    $prefix = @()\n    $extra = @()")
            .replace(
                "    __tc_emit @{ type = 'launch';",
                &format!(
                    "    if ($provider -eq 'codex') {{ $prefix = @('-c', {}) }}\n    __tc_emit @{{ type = 'launch';",
                    tc_pty::shell::codex_hook_arguments(true)
                        .iter()
                        .map(|arg| tc_pty::shell::ps_quote(arg))
                        .collect::<Vec<_>>()
                        .join(", '-c', ")
                ),
            )
            .replace(
                "& $executable @arguments @extra",
                "& $executable @prefix @arguments @extra",
            )
    } else {
        source
            .replace("local extra=()", "local prefix=() extra=()")
            .replace(
                "    \"$TC_HOOK\" emit launch",
                &format!(
                    "    if [ \"$provider\" = codex ]; then prefix=(-c {}); fi\n    \"$TC_HOOK\" emit launch",
                    tc_pty::shell::codex_hook_arguments(false)
                        .iter()
                        .map(|arg| tc_pty::shell::sh_quote(arg))
                        .collect::<Vec<_>>()
                        .join(" -c ")
                ),
            )
            .replace("\"$executable\" \"$@\"", "\"$executable\" \"${prefix[@]}\" \"$@\"")
    }
}

fn hook_command(settings: &Value) -> &str {
    settings["hooks"]["SessionStart"][0]["hooks"][0]["command"]
        .as_str()
        .unwrap()
}

#[test]
fn claude_settings_keep_the_utf8_bridge_and_run_tc_hook() {
    let javascript = golden_json("claude-settings.json");
    let hook = "{{HOOK}}";
    for (platform, windows) in [("win32", true), ("linux", false), ("darwin", false)] {
        let expected = &javascript[platform]["settings"];
        let mut rust: Value = serde_json::from_str(&claude_settings(hook, windows)).unwrap();
        let command = hook_command(&rust).to_owned();
        if windows {
            let (prefix, encoded) = command.split_once(" -EncodedCommand ").unwrap();
            assert_eq!(encoded, encode_command(&decode_command(encoded)));
            let js_script = javascript[platform]["encodedCommand"].as_str().unwrap();
            let electron = format!(
                " $env:ELECTRON_RUN_AS_NODE = '1'; $payload | & '{}' '{hook}' claude",
                executable(platform)
            );
            assert!(js_script.ends_with(&electron), "{js_script}");
            let rust_script = js_script.replace(&electron, &format!(" $payload | & '{hook}' record claude"));
            assert_eq!(decode_command(encoded), rust_script);
            rust["hooks"]["SessionStart"][0]["hooks"][0]["command"] =
                format!("{prefix} -EncodedCommand {{{{ENCODED_COMMAND}}}}").into();
        } else {
            let electron = format!("ELECTRON_RUN_AS_NODE=1 '{}' '{hook}' claude", executable(platform));
            assert_eq!(hook_command(expected), electron);
            assert_eq!(command, format!("'{hook}' record claude"));
            rust["hooks"]["SessionStart"][0]["hooks"][0]["command"] = electron.into();
        }
        for event in ["UserPromptSubmit", "Stop", "StopFailure", "SessionEnd"] {
            let hook = rust["hooks"]
                .as_object_mut()
                .unwrap()
                .remove(event)
                .expect("lifecycle hook installed");
            assert_eq!(
                hook[0]["hooks"][0]["command"],
                tc_pty::shell::lifecycle_command("claude", windows)
            );
            assert_eq!(hook[0]["hooks"][0]["timeout"], 5);
        }
        assert_eq!(&rust, expected, "{platform}: everything but the command is unchanged");
    }
    assert_eq!(
        claude_hook_command("/opt/it's/tc-hook", false),
        "'/opt/it'\\''s/tc-hook' record claude"
    );
}

/// The Electron executable the capture script passed to `prepareIntegration`.
fn executable(platform: &str) -> String {
    golden_json("integration.json")["executables"][platform]
        .as_str()
        .unwrap()
        .to_owned()
}

fn decode_command(encoded: &str) -> String {
    let bytes = tc_core::node::base64_decode(encoded);
    let units: Vec<u16> = bytes
        .chunks(2)
        .map(|pair| u16::from_le_bytes([pair[0], pair[1]]))
        .collect();
    String::from_utf16(&units).unwrap()
}

fn temp_folder() -> PathBuf {
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_nanos();
    std::env::temp_dir().join(format!("tc-integration-{nanos}"))
}

/// The files and arguments `prepareIntegration` produced, with the documented differences:
/// no `TC_NODE`, because `tc-hook` is a native executable, and on macOS the `codex` wrappers that
/// keep scrollback (tested in `codex_scroll.rs`).
#[test]
fn integration_files_match_prepare_integration() {
    let golden = golden_json("integration.json");
    for case in golden["integration"].as_array().unwrap() {
        let platform = Platform::from_node(case["platform"].as_str().unwrap());
        let shell = case["shell"].as_str().unwrap();
        let folder = temp_folder();
        let hook = Path::new("/opt/terminal-canvas/tc-hook");
        let prepared = prepare(&folder, hook, platform, shell).unwrap();
        let expected = &case["result"];
        let integration = prepared.expect("every shell gets a launch inbox");
        if expected.is_null() {
            // The JavaScript host skipped cmd entirely; it now gets only the launch inbox.
            assert_eq!((&integration.args, &integration.command), (&None, &None), "{shell}");
            let env: Vec<&str> = integration.env.iter().map(|(name, _)| name.as_str()).collect();
            assert_eq!(env, ["TC_HOOK", "TC_LAUNCH_DIR"], "{shell}");
            let inbox = integration.launch_dir.clone().unwrap();
            assert!(inbox.is_dir());
            assert!(
                !folder.exists() || std::fs::read_dir(&folder).unwrap().count() == 0,
                "cmd writes no files"
            );
            integration.cleanup();
            assert!(!inbox.exists());
            continue;
        }
        let stem = integration
            .session_file
            .file_stem()
            .unwrap()
            .to_string_lossy()
            .into_owned();
        let mut files: Vec<String> = std::fs::read_dir(&folder)
            .unwrap()
            .map(|entry| entry.unwrap().file_name().to_string_lossy().into_owned())
            .filter(|name| platform != Platform::MacOs || name != "codex-scroll")
            .map(|name| name[stem.len()..].to_owned())
            .collect();
        files.sort();
        // The launch request inbox is new in the Rust host; the JavaScript host had no such folder.
        assert_eq!(Value::from(files), expected["files"], "{shell}");
        let script = folder.join(format!(
            "{stem}{}",
            if platform.is_windows() { ".ps1" } else { ".bash" }
        ));
        let settings = folder.join(format!("{stem}.settings.json"));
        let source = std::fs::read_to_string(&script).unwrap();
        let settings_text = settings.to_string_lossy();
        let mut expected_source = if platform.is_windows() {
            powershell_source(&settings_text)
        } else {
            bash_source(&settings_text)
        };
        if platform == Platform::MacOs {
            expected_source.push_str(include_str!("../shell/codex-scroll.bash"));
        }
        assert_eq!(source, expected_source);
        let args = integration.args.clone().map(|mut args| {
            if platform.is_windows() {
                assert_eq!(args.last().map(|encoded| decode_command(encoded)), Some(source.clone()));
                *args.last_mut().unwrap() = "{{ENCODED_SCRIPT}}".into();
            }
            args
        });
        assert_eq!(serde_json::to_value(&args).unwrap(), expected["args"], "{shell}");
        let command = integration
            .command
            .as_deref()
            .map(|command| command.replace(&*script.to_string_lossy(), "{{SCRIPT}}"));
        assert_eq!(serde_json::to_value(command).unwrap(), expected["command"], "{shell}");
        let env: Vec<&str> = integration
            .env
            .iter()
            .map(|(name, _)| name.as_str())
            .filter(|name| !["ZDOTDIR", "XDG_DATA_DIRS", "TC_USER_ZDOTDIR"].contains(name))
            .collect();
        assert_eq!(env, ["TC_SESSION_FILE", "TC_HOOK", "TC_LAUNCH_DIR"]);
        assert_eq!(integration.env[1].1, hook.to_string_lossy());
        let launch_dir = integration
            .launch_dir
            .clone()
            .expect("integrated shells accept launch requests");
        assert_eq!(integration.env[2].1, launch_dir.to_string_lossy());
        assert!(launch_dir.is_dir());
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            for file in [&script, &settings] {
                assert_eq!(std::fs::metadata(file).unwrap().permissions().mode() & 0o777, 0o600);
            }
            assert_eq!(std::fs::metadata(&folder).unwrap().permissions().mode() & 0o777, 0o700);
            assert_eq!(
                std::fs::metadata(&launch_dir).unwrap().permissions().mode() & 0o777,
                0o700
            );
        }
        std::fs::write(&integration.session_file, "{}").unwrap();
        integration.cleanup();
        assert_eq!(
            std::fs::read_dir(&folder)
                .unwrap()
                .filter(|entry| entry.as_ref().unwrap().file_name() != "codex-scroll")
                .count(),
            0,
            "cleanup removes every file"
        );
        assert!(!launch_dir.exists(), "cleanup removes the launch inbox");
        // The shared `codex` startup files outlive a terminal on macOS.
        std::fs::remove_dir_all(&folder).unwrap();
    }
}
