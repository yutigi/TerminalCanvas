//! Per-terminal shell integration files, from `prepareIntegration` in `src/shell-integration.cjs`.
//!
//! Ordinary CLI launches are intercepted without changing global CLI settings: each terminal gets
//! its own script, Claude settings file, and session file, all removed when the terminal ends.

use std::fs::{self, OpenOptions};
use std::io::{self, Write};
use std::path::{Path, PathBuf};

use serde_json::{Value, json};
use tc_core::Platform;

use crate::shell::{bash_source, claude_settings, powershell_args, powershell_source, sh_quote};

/// Names `tc-hook`.
pub const HOOK_ENV: &str = "TC_HOOK";
/// Names the file the session-start hooks record a terminal's AI session in.
pub const SESSION_ENV: &str = "TC_SESSION_FILE";
/// Identifies one AI launch from an integrated terminal; the integration scripts set it.
pub const TOKEN_ENV: &str = "TC_LAUNCH_TOKEN";
/// Every variable a terminal's integration sets. They name one terminal's files, so a terminal never
/// inherits them from the app, which may itself run in a Terminal Canvas terminal.
pub const ENV_KEYS: [&str; 4] = [HOOK_ENV, SESSION_ENV, TOKEN_ENV, tc_core::launch::ENV];

/// What a terminal needs to load the integration.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Integration {
    /// Shell arguments, when the integration replaces them (PowerShell and Bash).
    pub args: Option<Vec<String>>,
    /// A command to type first, after login profiles have run (Bash).
    pub command: Option<String>,
    /// Where `tc-hook record <provider>` writes the session its SessionStart hook reported.
    pub session_file: PathBuf,
    /// The private folder `tc-hook new-terminal` writes launch requests to, named by
    /// `TC_LAUNCH_DIR` (see [`tc_core::launch`]).
    pub launch_dir: Option<PathBuf>,
    pub env: Vec<(String, String)>,
    files: Vec<PathBuf>,
}

impl Integration {
    /// An integration whose only file is `session_file`, for tests and other backends.
    pub fn new(
        args: Option<Vec<String>>,
        command: Option<String>,
        session_file: PathBuf,
        env: Vec<(String, String)>,
    ) -> Self {
        Integration {
            args,
            command,
            session_file,
            launch_dir: None,
            env,
            files: Vec::new(),
        }
    }

    /// Accepts launch requests from `folder`, which the caller has created.
    #[must_use]
    pub fn with_launch_dir(mut self, folder: PathBuf) -> Self {
        self.launch_dir = Some(folder);
        self
    }

    /// Also removes `files` on [`Self::cleanup`], for an integration restored with [`Self::restore`].
    #[must_use]
    pub fn with_files(mut self, files: Vec<PathBuf>) -> Self {
        self.files = files;
        self
    }

    /// The files [`Self::cleanup`] removes besides the session file.
    pub fn files(&self) -> &[PathBuf] {
        &self.files
    }

    /// What a terminal that outlives the app keeps of its integration, so a later attach can still
    /// read its AI session, take its launch requests, and remove its files (see [`Self::restore`]).
    pub fn saved(&self) -> Value {
        let path = |path: &Path| path.to_string_lossy().into_owned();
        json!({
            "session": path(&self.session_file),
            "launch": self.launch_dir.as_deref().map(path),
            "files": self.files.iter().map(|file| path(file)).collect::<Vec<_>>(),
        })
    }

    /// An integration from [`Self::saved`]. The shell already runs, so it has no arguments,
    /// command, or variables.
    pub fn restore(saved: &Value) -> Option<Integration> {
        let session = PathBuf::from(saved.get("session")?.as_str()?);
        let files = saved
            .get("files")?
            .as_array()?
            .iter()
            .map(|file| file.as_str().map(PathBuf::from))
            .collect::<Option<Vec<_>>>()?;
        let integration = Integration::new(None, None, session, Vec::new()).with_files(files);
        Some(match saved.get("launch").and_then(Value::as_str) {
            Some(launch) => integration.with_launch_dir(PathBuf::from(launch)),
            None => integration,
        })
    }

    /// Removes the integration's files and any requests it never handled. Missing files are fine.
    pub fn cleanup(&self) {
        for file in self.files.iter().chain([&self.session_file]) {
            let _ = fs::remove_file(file);
        }
        if let Some(folder) = &self.launch_dir {
            let _ = fs::remove_dir_all(folder);
        }
    }
}

/// The final path component, split on `/` and `\` like `path.win32.basename`.
fn windows_basename(shell: &str) -> &str {
    shell.rsplit(['/', '\\']).next().unwrap_or(shell)
}

/// Whether `shell` is cmd, which uses its native `PROMPT` reports; PowerShell functions cannot run there.
pub fn is_cmd(shell: &str) -> bool {
    let name = windows_basename(shell).to_ascii_lowercase();
    name == "cmd" || name == "cmd.exe"
}

/// Writes the integration files for one terminal in `folder`. `hook` is the `tc-hook` executable.
/// Every terminal gets a launch request inbox (see [`tc_core::launch`]). cmd runs no integration
/// script, so it gets only the inbox and `TC_HOOK`.
pub fn prepare(folder: &Path, hook: &Path, platform: Platform, shell: &str) -> io::Result<Option<Integration>> {
    let windows = platform.is_windows();
    let launch_dir = tc_core::launch::terminal_inbox();
    let launch_env = (
        tc_core::launch::ENV.to_owned(),
        launch_dir.to_string_lossy().into_owned(),
    );
    if windows && is_cmd(shell) {
        tc_core::launch::create_inbox(&launch_dir, true).map_err(at(&launch_dir))?;
        return Ok(Some(Integration {
            args: None,
            command: None,
            // Never written: cmd has no AI launch wrappers.
            session_file: folder.join(format!("{}.json", uuid::Uuid::new_v4())),
            launch_dir: Some(launch_dir),
            env: vec![(HOOK_ENV.to_owned(), hook.to_string_lossy().into_owned()), launch_env],
            files: Vec::new(),
        }));
    }
    create_private_dir(folder).map_err(at(folder))?;
    let stem = folder.join(uuid::Uuid::new_v4().to_string());
    let with_suffix = |suffix: &str| {
        let mut path = stem.clone().into_os_string();
        path.push(suffix);
        PathBuf::from(path)
    };
    let session_file = with_suffix(".json");
    let settings = with_suffix(".settings.json");
    let hook = hook.to_string_lossy();
    let settings_text = settings.to_string_lossy();
    let mut source = if windows {
        powershell_source(&settings_text)
    } else {
        bash_source(&settings_text)
    };
    if platform == Platform::MacOs {
        source.push_str(include_str!("../shell/codex-scroll.bash"));
    }
    let script = with_suffix(if windows { ".ps1" } else { ".bash" });
    let files = vec![settings.clone(), script.clone()];
    write_all_private(&[
        (&settings, claude_settings(&hook, windows).as_bytes()),
        (&script, source.as_bytes()),
    ])?;
    let (args, command) = if windows {
        (Some(powershell_args(&source)), None)
    } else if Path::new(shell).file_name().is_some_and(|name| name == "bash") {
        // Login profiles keep control of environment setup and whether .bashrc is sourced, so the
        // integration is queued as the first input command, after Bash finishes those profiles.
        let args = vec!["--login".to_owned(), "-i".to_owned()];
        (
            Some(args),
            Some(format!("source {}", sh_quote(&script.to_string_lossy()))),
        )
    } else {
        (None, None)
    };
    if let Err(error) = tc_core::launch::create_inbox(&launch_dir, true) {
        for file in &files {
            let _ = fs::remove_file(file);
        }
        return Err(at(&launch_dir)(error));
    }
    let mut env = vec![
        (SESSION_ENV.to_owned(), session_file.to_string_lossy().into_owned()),
        (HOOK_ENV.to_owned(), hook.into_owned()),
        launch_env,
    ];
    if platform == Platform::MacOs {
        // Only an addition: without it the terminal still starts, and typed `codex` is unwrapped.
        match codex_scroll_env(folder) {
            Ok(added) => env.extend(added),
            Err(error) => eprintln!("Could not set up Codex scrolling: {error}"),
        }
    }
    Ok(Some(Integration {
        args,
        command,
        session_file,
        launch_dir: Some(launch_dir),
        env,
        files,
    }))
}

/// Writes the zsh and fish startup files that make a typed `codex` keep its scrollback, and
/// returns the variables that load them. All terminals share these files, which kept shells may
/// read long after they started, so they are not removed with a terminal.
fn codex_scroll_env(folder: &Path) -> io::Result<Vec<(String, String)>> {
    let root = folder.join("codex-scroll");
    let zsh = root.join("zsh");
    let fish = root.join("fish").join("vendor_conf.d");
    create_private_dir(&zsh).map_err(at(&zsh))?;
    create_private_dir(&fish).map_err(at(&fish))?;
    for (path, text) in [
        (zsh.join(".zshenv"), include_str!("../shell/codex-scroll.zshenv")),
        (fish.join("tc-codex.fish"), include_str!("../shell/codex-scroll.fish")),
    ] {
        write_private(&path, text.as_bytes()).map_err(at(&path))?;
    }
    let data = std::env::var("XDG_DATA_DIRS")
        .ok()
        .filter(|value| !value.is_empty())
        .unwrap_or_else(|| "/usr/local/share:/usr/share".to_owned());
    let mut env = vec![
        ("ZDOTDIR".to_owned(), zsh.to_string_lossy().into_owned()),
        ("XDG_DATA_DIRS".to_owned(), format!("{}:{data}", root.to_string_lossy())),
    ];
    if let Ok(user) = std::env::var("ZDOTDIR") {
        env.push(("TC_USER_ZDOTDIR".to_owned(), user));
    }
    Ok(env)
}

/// Names `path` in an error, so a failed setup says which file or folder to fix.
fn at(path: &Path) -> impl FnOnce(io::Error) -> io::Error + '_ {
    move |error| io::Error::new(error.kind(), format!("{}: {error}", path.display()))
}

fn create_private_dir(folder: &Path) -> io::Result<()> {
    let mut builder = fs::DirBuilder::new();
    builder.recursive(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::DirBuilderExt;
        builder.mode(0o700);
    }
    builder.create(folder)
}

/// Writes each file, owner-only. If any write fails, every file is removed, including one written
/// part-way, and the error names the file: a terminal then starts without integration, and repeated
/// starts must not pile up broken files.
fn write_all_private(files: &[(&Path, &[u8])]) -> io::Result<()> {
    for (index, (path, bytes)) in files.iter().enumerate() {
        if let Err(error) = write_private(path, bytes) {
            for (written, _) in &files[..=index] {
                let _ = fs::remove_file(written);
            }
            return Err(at(path)(error));
        }
    }
    Ok(())
}

fn write_private(path: &Path, bytes: &[u8]) -> io::Result<()> {
    let mut options = OpenOptions::new();
    options.write(true).create(true).truncate(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    options.open(path)?.write_all(bytes)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cmd_detection_uses_the_windows_basename() {
        for shell in [
            "cmd",
            "cmd.exe",
            "CMD.EXE",
            "C:\\Windows\\System32\\cmd.exe",
            "C:/Windows/cmd",
        ] {
            assert!(is_cmd(shell), "{shell}");
        }
        for shell in ["powershell.exe", "cmdx.exe", "C:\\cmd\\pwsh.exe"] {
            assert!(!is_cmd(shell), "{shell}");
        }
    }

    #[test]
    fn a_failed_write_leaves_no_integration_files() {
        let folder = std::env::temp_dir().join(format!("tc-integration-{}", uuid::Uuid::new_v4()));
        let blocked = folder.join("blocked.ps1");
        fs::create_dir_all(&blocked).unwrap();
        let settings = folder.join("a.settings.json");
        let error = write_all_private(&[(&settings, b"{}"), (&blocked, b"script")]).unwrap_err();
        assert!(error.to_string().starts_with(&blocked.display().to_string()), "{error}");
        assert!(!settings.exists(), "the file written before the failure is removed");
        assert!(blocked.is_dir(), "a folder in the way is never removed");
        write_all_private(&[(&settings, b"{}")]).unwrap();
        assert_eq!(fs::read_to_string(&settings).unwrap(), "{}");
        fs::remove_dir_all(folder).unwrap();
    }

    #[test]
    fn a_saved_integration_restores_its_files_for_a_later_attach() {
        let integration = Integration::new(None, None, PathBuf::from("C:\\tc\\a.json"), Vec::new())
            .with_files(vec![
                PathBuf::from("C:\\tc\\a.settings.json"),
                PathBuf::from("C:\\tc\\a.ps1"),
            ])
            .with_launch_dir(PathBuf::from("C:\\Temp\\tc-launch-1"));
        let restored = Integration::restore(&integration.saved()).unwrap();
        assert_eq!(restored.session_file, integration.session_file);
        assert_eq!(restored.launch_dir, integration.launch_dir);
        assert_eq!(restored.files(), integration.files());
        assert!(Integration::restore(&json!({ "session": 1 })).is_none());
        assert!(Integration::restore(&Value::Null).is_none());
    }
}
