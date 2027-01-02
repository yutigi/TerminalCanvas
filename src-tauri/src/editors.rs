//! Files shown in editor cards. The webview has no file access: it names a path, and the host reads
//! or writes it only when the user opened that file in this run of the app, with the file picker or
//! from a card. A path in a workspace file grants nothing, since workspaces come from other people.

use std::path::{Path, PathBuf};

use serde_json::{Value, json};
use tc_core::text_files::{self, Change, Encoding, Saved};

use crate::host::{FileKind, Host};

const NOT_OPENED: &str = "Open this file in its card first.";
const OTHER_SYSTEM: &str = "This file's path is from another operating system.";
const NETWORK: &str = "Files on a network path open from the file picker only. Choose the file again to open it.";
/// More files than a workspace has items.
const CHECK_LIMIT: usize = 1000;

fn text<'a>(payload: Option<&'a Value>, key: &str) -> Option<&'a str> {
    payload?.get(key)?.as_str()
}

/// The path a request names, if it can name a file on this system.
fn path(value: Option<&str>) -> Result<PathBuf, String> {
    let value = value
        .filter(|value| text_files::is_path(value))
        .ok_or("Invalid file path.")?;
    let path = PathBuf::from(value);
    if path.is_absolute() {
        Ok(path)
    } else {
        Err(OTHER_SYSTEM.into())
    }
}

async fn blocking<T: Send + 'static>(task: impl FnOnce() -> T + Send + 'static) -> Result<T, String> {
    tokio::task::spawn_blocking(task)
        .await
        .map_err(|error| error.to_string())
}

impl Host {
    /// Asks for a file, starting in the current folder of terminal `id`, and lets its card read it.
    pub(crate) async fn pick_editor_file(&self, payload: Option<&Value>) -> Result<Value, String> {
        let folder = match text(payload, "id") {
            Some(id) => self.terminal_folder(id.to_owned()).await?,
            None => self.home().to_owned(),
        };
        let folder = blocking(move || tc_core::dirs::is_directory(&folder).then(|| PathBuf::from(folder))).await?;
        let Some(file) = self.platform().open_file("Open a file", FileKind::Text, folder).await else {
            return Ok(json!({ "canceled": true }));
        };
        let name = file
            .to_str()
            .ok_or("This file's path contains characters that cannot be saved in a workspace.")?
            .to_owned();
        path(Some(&name))?;
        self.with_state(move |_, state| state.opened_files.insert(file)).await;
        Ok(json!({ "path": name }))
    }

    /// Reads a file for its card. One that was not opened yet is reported as `locked`, without
    /// touching the disk, until the user opens it from the card (`open`).
    pub(crate) async fn open_editor_file(&self, payload: Option<&Value>) -> Result<Value, String> {
        let file = path(text(payload, "path"))?;
        let open = payload.and_then(|payload| payload.get("open")) == Some(&Value::Bool(true));
        if !self.opened(&file).await {
            if !open {
                return Ok(json!({ "locked": true }));
            }
            if !text_files::is_local(&file) {
                return Err(NETWORK.into());
            }
            let opened = file.clone();
            self.with_state(move |_, state| state.opened_files.insert(opened)).await;
        }
        let read = blocking(move || text_files::read(&file)).await??;
        Ok(json!(read))
    }

    /// Writes a file its card shows, unless it is no longer the version the card last read.
    pub(crate) async fn save_editor_file(&self, payload: Option<&Value>) -> Result<Value, String> {
        let file = path(text(payload, "path"))?;
        let content = text(payload, "text").ok_or("Invalid file text.")?.to_owned();
        let encoding = text(payload, "encoding")
            .and_then(Encoding::parse)
            .ok_or("Invalid file encoding.")?;
        let version = text(payload, "version").ok_or("Invalid file version.")?.to_owned();
        if !self.opened(&file).await {
            return Err(NOT_OPENED.into());
        }
        // One at a time, so two cards with the same file cannot both pass the version check.
        let saved = self
            .editor_saves()
            .run(move || text_files::save(&file, &content, encoding, &version))
            .await
            .ok_or("The file was not saved.")??;
        Ok(match saved {
            Saved::Written(version) => json!({ "version": version }),
            Saved::Conflict(version) => json!({ "conflict": true, "version": version }),
        })
    }

    /// What changed on disk since the cards last read their files, in the order they were named.
    pub(crate) async fn check_editor_files(&self, payload: Option<&Value>) -> Result<Value, String> {
        let files = payload
            .and_then(|payload| payload.get("files"))
            .and_then(Value::as_array)
            .filter(|files| files.len() <= CHECK_LIMIT)
            .ok_or("Invalid list of files.")?;
        let mut known = Vec::with_capacity(files.len());
        for file in files {
            let version = text(Some(file), "version").ok_or("Invalid file version.")?.to_owned();
            known.push((path(text(Some(file), "path"))?, version));
        }
        let known = self
            .with_state(move |_, state| {
                known
                    .into_iter()
                    .map(|(path, version)| state.opened_files.contains(&path).then_some((path, version)))
                    .collect::<Vec<_>>()
            })
            .await;
        let changes: Vec<Change> = blocking(move || {
            known
                .iter()
                .map(|file| match file {
                    Some((path, version)) => text_files::check(path, version),
                    None => Change::Same,
                })
                .collect()
        })
        .await?;
        Ok(json!({ "changes": changes }))
    }

    async fn opened(&self, file: &Path) -> bool {
        let file = file.to_owned();
        self.with_state(move |_, state| state.opened_files.contains(&file))
            .await
    }
}
