//! Explorer cards, and file links clicked in terminals. Like editor cards (see [`crate::editors`]),
//! a folder is listed only after the user opened it in this run of the app, and a file becomes
//! editable only after the user clicked it.

use std::collections::BTreeMap;
use std::path::{Component, Path, PathBuf};
use std::process::Stdio;
use std::time::Duration;

use serde_json::{Value, json};
use tc_core::explorer::{self, Status};
use tc_core::text_files::{self, stays_local};

use crate::host::Host;
use crate::image_preview::local_file;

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
/// so a relative one is also looked for above `cwd`, up to the repository's top. Links that lead to
/// another computer are not followed, as reading through one would sign in there.
fn resolve(reference: &str, cwd: &Path, home: &Path) -> Result<PathBuf, String> {
    let converted = from_msys(reference);
    let reference = converted.as_deref().unwrap_or(reference);
    let found = |candidate: &Path| {
        let path = normalize(candidate);
        stays_local(&path).then_some(path)
    };
    let path = local_file(reference, cwd, home)?;
    if let Some(path) = found(&path) {
        return Ok(path);
    }
    let relative = !Path::new(reference).is_absolute() && path.starts_with(cwd);
    if relative {
        // `git diff` names files `a/…` and `b/…`.
        let plain = reference.strip_prefix("a/").or_else(|| reference.strip_prefix("b/"));
        // Outside a repository nothing says where the project ends, so only `cwd` itself counts.
        let top = cwd
            .ancestors()
            .find(|folder| folder.join(".git").exists())
            .unwrap_or(cwd);
        for folder in cwd.ancestors().take_while(|folder| folder.starts_with(top)) {
            for name in [Some(reference), plain].into_iter().flatten() {
                if let Some(path) = found(&folder.join(name)) {
                    return Ok(path);
                }
            }
        }
    }
    Err(NOT_FOUND.into())
}

/// Runs Git in `folder`, and returns its exit code and output.
async fn git(folder: &Path, settings: &[String], arguments: &[&str]) -> Option<(i32, String)> {
    let mut command = tokio::process::Command::new("git");
    command
        // A repository's settings could otherwise name a program for Git to run.
        .args(["-c", "core.fsmonitor=false"])
        .args(settings.iter().flat_map(|setting| ["-c", setting]))
        .args(["--no-optional-locks", "-C"])
        .arg(folder)
        .args(arguments)
        .env_remove("GIT_DIR")
        .env_remove("GIT_WORK_TREE")
        // Fetching objects a partial clone left out would run what its remote names.
        .env("GIT_NO_LAZY_FETCH", "1")
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .kill_on_drop(true);
    #[cfg(windows)]
    command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    let output = tokio::time::timeout(GIT_TIMEOUT, command.output()).await.ok()?.ok()?;
    Some((
        output.status.code()?,
        String::from_utf8_lossy(&output.stdout).into_owned(),
    ))
}

/// Settings that turn off the filters a repository defines itself. Git runs those programs to compare
/// files, and a folder from someone else may bring its own. Filters from the user's own settings, such as
/// Git LFS, keep working. `None` when a filter cannot be turned off this way.
fn without_filters(output: &str) -> Option<Vec<String>> {
    let mut settings = std::collections::BTreeSet::new();
    let mut fields = output.split('\0');
    while let (Some(scope), Some(key)) = (fields.next(), fields.next()) {
        if matches!(scope, "system" | "global") {
            continue;
        }
        // `-c` ends a name at its first `=`.
        let (filter, _) = key.rsplit_once('.').filter(|_| !key.contains('='))?;
        for setting in ["clean=", "process=", "required=false"] {
            settings.insert(format!("{filter}.{setting}"));
        }
    }
    Some(settings.into_iter().collect())
}

/// What Git says changed in `folder`, or `None` when it is not in a repository or Git is not here.
async fn git_status(folder: &Path) -> Option<Status> {
    let (prefix, filters) = tokio::join!(
        git(folder, &[], &["rev-parse", "--show-prefix"]),
        git(
            folder,
            &[],
            &[
                "config",
                "-z",
                "--show-scope",
                "--name-only",
                "--get-regexp",
                r"^filter\."
            ],
        )
    );
    let (0, prefix) = prefix? else { return None };
    // It ends with 1 when there are none, and with another code when this Git is too old to ask.
    let settings = match filters? {
        (0, output) => without_filters(&output)?,
        (1, _) => Vec::new(),
        _ => return None,
    };
    let (0, output) = git(
        folder,
        &settings,
        &[
            "status",
            "--porcelain=v1",
            "-z",
            "--branch",
            "--untracked-files=normal",
            // Looking for changes inside a submodule would use that one's own settings.
            "--ignore-submodules=dirty",
            "--",
            ".",
        ],
    )
    .await?
    else {
        return None;
    };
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
            let dir = path.is_dir();
            if !dir && !path.is_file() {
                return Err("Only files can be opened in an editor card.".to_owned());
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
                && !flag("open")
            {
                return Ok(json!({ "locked": true }));
            }
            folder
        };
        if !text_files::is_local(&folder) {
            return Err(NETWORK.into());
        }
        let name = folder
            .to_str()
            .filter(|name| text_files::is_path(name))
            .ok_or("This folder's path cannot be saved in a workspace.")?
            .to_owned();
        let checked = folder.clone();
        if !blocking(move || stays_local(&checked) && checked.is_dir()).await? {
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
        let git = match listings.get("") {
            Some(None) => None,
            _ => git_status(&root).await,
        };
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
        // Without a repository, only the terminal's own folder is searched.
        let loose = top.join("loose").join("deep");
        std::fs::create_dir_all(&loose).unwrap();
        std::fs::write(loose.join("here.rs"), "x").unwrap();
        assert_eq!(resolve("b/here.rs", &loose, &home).unwrap(), loose.join("here.rs"));
        assert_eq!(resolve("outside.rs", &loose, &home).unwrap_err(), NOT_FOUND);
        assert!(find("https://example.com/near.rs").is_err());
        assert!(find(r"\\server\share\near.rs").is_err());
        std::fs::remove_dir_all(top).unwrap();
    }

    #[test]
    fn only_filters_a_repository_brings_are_turned_off() {
        let output = "system\0filter.lfs.clean\0global\0filter.lfs.process\0local\0filter.My.Own.clean\0worktree\0filter.My.Own.smudge\0";
        assert_eq!(
            without_filters(output).unwrap(),
            [
                "filter.My.Own.clean=",
                "filter.My.Own.process=",
                "filter.My.Own.required=false"
            ]
        );
        assert_eq!(without_filters("").unwrap(), [""; 0]);
        assert_eq!(without_filters("local\0filter.a=b.clean\0"), None);
    }

    #[tokio::test]
    async fn looking_at_a_folder_runs_no_program_its_repository_names() {
        let top = std::env::temp_dir().join(format!("tc filter {}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&top).unwrap();
        let run = async |arguments: &[&str]| assert_eq!(git(&top, &[], arguments).await.unwrap().0, 0, "{arguments:?}");
        run(&["init", "--quiet"]).await;
        std::fs::write(top.join("a.txt"), "one").unwrap();
        run(&["add", "a.txt"]).await;
        // The same size as before, so that Git has to read the file through its filter to compare it.
        std::fs::write(top.join("a.txt"), "two").unwrap();
        std::fs::write(top.join(".gitattributes"), "* filter=theirs\n").unwrap();
        run(&["config", "filter.theirs.clean", "echo ran > ran.log; cat"]).await;

        let status = git_status(&top).await.unwrap();
        assert!(!top.join("ran.log").exists(), "the repository's filter ran");
        assert_eq!(
            status.files,
            [("a.txt".to_owned(), 'A'), (".gitattributes".to_owned(), 'U')]
        );
        // The same folder does run it when Git is asked without the settings above.
        run(&["status", "--porcelain"]).await;
        assert!(
            top.join("ran.log").exists(),
            "the check above would pass without a filter to run"
        );
        std::fs::remove_dir_all(top).unwrap();
    }
}
