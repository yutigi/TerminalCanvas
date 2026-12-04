//! The macOS `codex` wrappers, run in real shells against a stand-in. The `PATH` given to the
//! shells holds no other `codex`, so the real one cannot start.
#![cfg(unix)]

use std::io::Write;
use std::os::unix::fs::PermissionsExt;
use std::path::Path;
use std::process::{Command, Stdio};

use tc_core::Platform;

const INPUT: &str =
    "codex\ncodex resume abc\ncodex login\ncodex --no-alt-screen\ncodex -c tui.alternate_screen=never\nexit\n";
const EXPECTED: [&str; 5] = [
    "--no-alt-screen",
    "resume --no-alt-screen abc",
    "login",
    "--no-alt-screen",
    "-c tui.alternate_screen=never",
];

#[test]
fn typed_codex_commands_keep_scrollback_in_zsh_and_fish() {
    let root = std::env::temp_dir().join(format!("tc codex {}", uuid::Uuid::new_v4()));
    let (bin, home) = (root.join("bin"), root.join("home"));
    std::fs::create_dir_all(&bin).unwrap();
    std::fs::create_dir_all(&home).unwrap();
    let log = root.join("log");
    let fake = bin.join("codex");
    std::fs::write(&fake, "#!/bin/sh\nprintf '%s\\n' \"$*\" >> \"$TC_TEST_LOG\"\n").unwrap();
    std::fs::set_permissions(&fake, std::fs::Permissions::from_mode(0o755)).unwrap();
    let integration = tc_pty::integration::prepare(
        &root.join("integration"),
        Path::new("/unused/tc-hook"),
        Platform::MacOs,
        "/bin/zsh",
    )
    .unwrap()
    .unwrap();

    let fish = ["/opt/homebrew/bin/fish", "/usr/local/bin/fish", "/usr/bin/fish"];
    let shells = [("/bin/zsh", &["-d", "-i"][..])].into_iter().chain(
        fish.into_iter()
            .map(|shell| (shell, &["-i"][..]))
            .find(|(shell, _)| Path::new(shell).exists()),
    );
    for (shell, args) in shells.filter(|(shell, _)| Path::new(shell).exists()) {
        let _ = std::fs::remove_file(&log);
        let mut child = Command::new(shell)
            .args(args)
            .env_clear()
            .env("HOME", &home)
            .env("PATH", format!("{}:/usr/bin:/bin", bin.display()))
            .env("TC_TEST_LOG", &log)
            .envs(integration.env.iter().map(|(key, value)| (key, value)))
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .unwrap();
        child.stdin.take().unwrap().write_all(INPUT.as_bytes()).unwrap();
        child.wait().unwrap();
        let logged = std::fs::read_to_string(&log).unwrap_or_default();
        assert_eq!(logged.lines().collect::<Vec<_>>(), EXPECTED, "{shell}");
    }
    integration.cleanup();
    std::fs::remove_dir_all(root).unwrap();
}
