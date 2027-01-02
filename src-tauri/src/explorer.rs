//! Explorer cards, and file links clicked in terminals. Like editor cards (see [`crate::editors`]),
//! a folder is listed only after the user opened it in this run of the app, and a file becomes
//! editable only after the user clicked it.

use std::collections::BTreeMap;
use std::path::{Component, Path, PathBuf};
use std::process::Stdio;
use std::time::Duration;

use serde_json::{Value, json};
use tc_core::explorer::{self, Status};
use tc_core::text_files;

use crate::host::Host;
use crate::image_preview::{local_file, local_path};

const NOT_OPENED: &str = "Open this folder in its card first.";
const NOT_FOUND: &str = "This file was not found from the terminal's folder.";
const NETWORK: &str = "Folders on a network path cannot be opened here.";
const GIT_TIMEOUT: Duration = Duration::from_secs(5);

fn text<'a>(payload: Option<&'a Value>, key: &str) -> Option<&'a str> {
    payload?.get(key)?.as_str()
}

async fn blocking<T: Send + 'static>(task: impl FnOnce() -> T + Send + 'static) -> Result<T, String> {
    tokio::task::spawn_blocking(task)
        .await
        .map_err(|error| error.to_string())
}

/// `path` with its `.` and `..` parts worked out, so one file has one spelling.
fn normalize(path: &Path) -> PathBuf {
    let mut result = PathBuf::new();
    for part in path.components() {
        match part {
            Component::CurDir => {}
            Component::ParentDir => {
                result.pop();
            }
            part => result.push(part),
        }
    }
    result
}

/// Git Bash and MSYS write `D:\code` as `/d/code`.
fn from_msys(reference: &str) -> Option<String> {
    let rest = reference.strip_prefix('/').filter(|_| cfg!(windows))?;
    let (drive, path) = rest.split_once('/')?;
    (drive.len() == 1 && drive.as_bytes()[0].is_ascii_alphabetic())
        .then(|| format!("{}:/{path}", drive.to_ascii_uppercase()))
}

/// The file or folder a terminal's output names. Tools often print paths from the top of a project,
/// so a relative one is also looked for above `cwd`, up to the repository's top.
fn resolve(reference: &str, cwd: &Path, home: &Path) -> Result<PathBuf, String> {
    let converted = from_msys(reference);
    let reference = converted.as_deref().unwrap_or(reference);
    let found = |candidate: &Path| {
        let path = normalize(candidate);
        path.exists().then_some(path)
    };
    let path = local_file(reference, cwd, home)?;
    if let Some(path) = found(&path) {
        return Ok(path);
    }
    let relative = !Path::new(reference).is_absolute() && path.starts_with(cwd);
    if relative {
        // `git diff` names files `a/…` and `b/…`.
        let plain = reference.strip_prefix("a/").or_else(|| reference.strip_prefix("b/"));
        for folder in cwd.ancestors() {
            for name in [Some(reference), plain].into_iter().flatten() {
                if let Some(path) = found(&folder.join(name)) {
                    return Ok(path);
                }
            }
            if folder.join(".git").exists() {
                break;
            }
        }
    }
    Err(NOT_FOUND.into())
}

/// Refuses a link that leads to another computer, as reading through it would sign in there.
fn stays_local(path: &Path) -> bool {
    std::fs::canonicalize(path).is_ok_and(|target| local_path(&target, true))
}

async fn git(folder: &Path, arguments: &[&str]) -> Option<String> {
    let mut command = tokio::process::Command::new("git");
    command
        // A repository's settings could otherwise name a program for Git to run.
        .args(["-c", "core.fsmonitor=false", "--no-optional-locks", "-C"])
        .arg(folder)
        .args(arguments)
        .env_remove("GIT_DIR")
        .env_remove("GIT_WORK_TREE")
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .kill_on_drop(true);
    #[cfg(windows)]
    command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    let output = tokio::time::timeout(GIT_TIMEOUT, command.output()).await.ok()?.ok()?;
    output
        .status
        .success()
        .then(|| String::from_utf8_lossy(&output.stdout).into_owned())
}

/// What Git says changed in `folder`, or `None` when it is not in a repository or Git is not here.
async fn git_status(folder: &Path) -> Option<Status> {
    let prefix = git(folder, &["rev-parse", "--show-prefix"]).await?;
    let output = git(
        folder,
        &[
            "status",
            "--porcelain=v1",
            "-z",
            "--branch",
            "--untracked-files=normal",
            "--",
            ".",
        ],
    )
    .await?;
    Some(explorer::parse_status(&output, prefix.trim_end_matches(['\r', '\n'])))
}

impl Host {
    /// A file a terminal printed, or a file of an explorer card, that the user clicked. It may be
    /// edited from now on. A folder is reported as one, for an explorer card.
    pub(crate) async fn open_file_link(&self, payload: Option<&Value>) -> Result<Value, String> {
        let reference = text(payload, "reference").ok_or("Missing file path.")?.to_owned();
        let cwd = match text(payload, "folder") {
            Some(folder) => self.explorer_folder(folder).await?,
            None => {
                let id = text(payload, "id").ok_or("Missing terminal ID.")?.to_owned();
                self.terminal_folder(id).await?
            }
        };
        let home = PathBuf::from(self.home());
        let (path, dir) = blocking(move || {
            let path = resolve(&reference, Path::new(&cwd), &home)?;
            if !stays_local(&path) {
                return Err(NOT_FOUND.to_owned());
            }
            let dir = path.is_dir();
            if !dir && !path.is_file() {
                return Err("Only files can be opened in an editor card.".into());
            }
            Ok((path, dir))
        })
        .await??;
        let name = path
            .to_str()
            .filter(|name| text_files::is_path(name))
            .ok_or("This file's path cannot be saved in a workspace.")?
            .to_owned();
        self.with_state(move |_, state| {
            if dir {
                state.opened_folders.insert(path);
            } else {
                state.opened_files.insert(path);
            }
        })
        .await;
        Ok(json!({ "path": name, "folder": dir }))
    }

    /// Lets an explorer card list a folder: the one the user picks (`pick`), the one a terminal is in
    /// (`id` alone), or the one its card names once the user opens it there (`open`).
    pub(crate) async fn open_explorer(&self, payload: Option<&Value>) -> Result<Value, String> {
        let flag = |key: &str| payload.and_then(|payload| payload.get(key)) == Some(&Value::Bool(true));
        let terminal = match text(payload, "id") {
            Some(id) => Some(self.terminal_folder(id.to_owned()).await?),
            None => None,
        };
        let folder = if flag("pick") {
            let start = terminal.unwrap_or_else(|| self.home().to_owned());
            let start = blocking(move || tc_core::dirs::is_directory(&start).then(|| PathBuf::from(start))).await?;
            match self.platform().pick_folder(start).await {
                Some(folder) => folder,
                None => return Ok(json!({ "canceled": true })),
            }
        } else if let Some(folder) = terminal {
            normalize(Path::new(&folder))
        } else {
            let folder = PathBuf::from(
                text(payload, "path")
                    .filter(|path| text_files::is_path(path))
                    .ok_or("Invalid folder path.")?,
            );
            let known = folder.clone();
            if !self
                .with_state(move |_, state| state.opened_folders.contains(&known))
                .await
            {
                if !flag("open") {
                    return Ok(json!({ "locked": true }));
                }
                if !text_files::is_local(&folder) {
                    return Err(NETWORK.into());
                }
            }
            folder
        };
        let name = folder
            .to_str()
            .filter(|name| text_files::is_path(name))
            .ok_or("This folder's path cannot be saved in a workspace.")?
            .to_owned();
        let checked = folder.clone();
        if !blocking(move || checked.is_absolute() && checked.is_dir()).await? {
            return Err("This folder was not found. It may have been moved or deleted.".into());
        }
        self.with_state(move |_, state| state.opened_folders.insert(folder))
            .await;
        Ok(json!({ "path": name }))
    }

    /// `folder`, if an explorer card may read it.
    pub(crate) async fn explorer_folder(&self, folder: &str) -> Result<String, String> {
        let path = PathBuf::from(folder);
        if self
            .with_state(move |_, state| state.opened_folders.contains(&path))
            .await
        {
            Ok(folder.to_owned())
        } else {
            Err(NOT_OPENED.into())
        }
    }

    /// The card's folder and the folders it shows open, with what Git says changed in them.
    pub(crate) async fn list_explorer(&self, payload: Option<&Value>) -> Result<Value, String> {
        let root = self.explorer_folder(text(payload, "path").unwrap_or_default()).await?;
        let folders: Vec<String> = payload
            .and_then(|payload| payload.get("folders"))
            .and_then(Value::as_array)
            .filter(|folders| folders.len() <= explorer::OPEN_LIMIT + 1)
            .ok_or("Invalid list of folders.")?
            .iter()
            .map(|folder| {
                folder
                    .as_str()
                    .filter(|folder| explorer::is_relative(folder))
                    .map(str::to_owned)
                    .ok_or("Invalid folder path.")
            })
            .collect::<Result<_, _>>()?;
        let root = PathBuf::from(root);
        let top = root.clone();
        let listings = blocking(move || {
            folders
                .into_iter()
                .map(|name| {
                    let folder = if name.is_empty() { top.clone() } else { top.join(&name) };
                    let listing = if stays_local(&folder) {
                        explorer::list(&folder).ok()
                    } else {
                        None
                    };
                    (name, listing)
                })
                .collect::<BTreeMap<_, _>>()
        })
        .await?;
        let git = git_status(&root).await;
        Ok(json!({ "folders": listings, "git": git }))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn terminal_paths_resolve_from_the_folder_or_the_top_of_the_project() {
        let top = std::env::temp_dir().join(format!("tc links ไฟล์ {}", uuid::Uuid::new_v4()));
        let cwd = top.join("repo").join("crates");
        std::fs::create_dir_all(cwd.join(".cargo")).unwrap();
        std::fs::create_dir_all(top.join("repo").join(".git")).unwrap();
        for file in [
            top.join("repo").join("top.rs"),
            cwd.join("near.rs"),
            top.join("outside.rs"),
        ] {
            std::fs::write(file, "x").unwrap();
        }
        let home = top.clone();
        let find = |reference: &str| resolve(reference, &cwd, &home);
        assert_eq!(find("near.rs").unwrap(), cwd.join("near.rs"));
        assert_eq!(find("./.cargo/../near.rs").unwrap(), cwd.join("near.rs"));
        assert_eq!(find("top.rs").unwrap(), top.join("repo").join("top.rs"));
        assert_eq!(find("b/top.rs").unwrap(), top.join("repo").join("top.rs"));
        assert_eq!(find("~/outside.rs").unwrap(), top.join("outside.rs"));
        assert_eq!(
            find("outside.rs").unwrap_err(),
            NOT_FOUND,
            "the search stops at the repository"
        );
        assert!(find("https://example.com/near.rs").is_err());
        assert!(find(r"\\server\share\near.rs").is_err());
        std::fs::remove_dir_all(top).unwrap();
    }
}
