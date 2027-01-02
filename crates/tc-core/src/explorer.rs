//! Explorer cards: folder listings and `git status` output.
//!
//! An explorer card is stored like an editor card, as a sticky note whose text is the folder's path,
//! marked with an `explorer` field. Only the path and the folders left open are saved.

use std::fs;
use std::io;
use std::path::Path;
use std::time::UNIX_EPOCH;

use serde::Serialize;
use serde_json::Value;

use crate::js::utf16_len;
use crate::text_files::{PATH_MAX, is_path};

/// The most entries listed for one folder.
pub const ENTRY_LIMIT: usize = 2000;
/// The most open folders a card saves and lists.
pub const OPEN_LIMIT: usize = 200;

/// The folders a card shows open, relative to its own, with `/` between names.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
pub struct View {
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub open: Vec<String>,
}

impl View {
    /// Reads the `explorer` mark of a note whose text is `path`, or `None` when it is not one.
    /// Folders that cannot be inside it are left out.
    pub fn read(item: &Value, path: &str) -> Option<View> {
        let mark = item.get("explorer")?.as_object()?;
        let open = mark
            .get("open")
            .and_then(Value::as_array)
            .map_or_else(Vec::new, |open| {
                open.iter()
                    .filter_map(Value::as_str)
                    .filter(|folder| !folder.is_empty() && is_relative(folder))
                    .take(OPEN_LIMIT)
                    .map(str::to_owned)
                    .collect()
            });
        is_path(path).then_some(View { open })
    }
}

/// Whether `value` names something inside a folder, or the folder itself when empty.
pub fn is_relative(value: &str) -> bool {
    value.is_empty()
        || (utf16_len(value) <= PATH_MAX
            && !value
                .chars()
                .any(|c| c.is_control() || (cfg!(windows) && matches!(c, '\\' | ':')))
            && value.split('/').all(|name| !matches!(name, "" | "." | "..")))
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Entry {
    pub name: String,
    pub dir: bool,
    /// Milliseconds since 1970, or zero when unknown.
    pub modified: u64,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
pub struct Listing {
    pub entries: Vec<Entry>,
    /// How many entries were left out.
    pub more: usize,
}

/// A folder's entries, folders first, without Git's own folder.
pub fn list(folder: &Path) -> io::Result<Listing> {
    let mut entries: Vec<(bool, String, Entry)> = fs::read_dir(folder)?
        .filter_map(Result::ok)
        .filter_map(|found| {
            let name = found.file_name().into_string().ok()?;
            if name == ".git" {
                return None;
            }
            // A link shows as what it points to.
            let metadata = fs::metadata(found.path()).or_else(|_| found.metadata()).ok()?;
            let dir = metadata.is_dir();
            let modified = metadata
                .modified()
                .ok()
                .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
                .and_then(|time| u64::try_from(time.as_millis()).ok())
                .unwrap_or(0);
            Some((!dir, name.to_lowercase(), Entry { name, dir, modified }))
        })
        .collect();
    entries.sort_by(|a, b| (a.0, &a.1, &a.2.name).cmp(&(b.0, &b.1, &b.2.name)));
    let more = entries.len().saturating_sub(ENTRY_LIMIT);
    entries.truncate(ENTRY_LIMIT);
    Ok(Listing {
        entries: entries.into_iter().map(|(_, _, entry)| entry).collect(),
        more,
    })
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
pub struct Status {
    pub branch: String,
    /// Changed paths inside the listed folder, with a letter: `M`odified, `A`dded, `D`eleted,
    /// `R`enamed, `U`ntracked, or `C`onflict. A path ending in `/` covers everything in it.
    pub files: Vec<(String, char)>,
}

/// Reads `git status --porcelain=v1 -z --branch`. `prefix` is what `git rev-parse --show-prefix`
/// says for the listed folder, since the paths are relative to the top of the repository.
pub fn parse_status(output: &str, prefix: &str) -> Status {
    let mut status = Status::default();
    let mut records = output.split('\0').filter(|record| !record.is_empty());
    while let Some(record) = records.next() {
        if let Some(branch) = record.strip_prefix("## ") {
            let branch = branch.strip_prefix("No commits yet on ").unwrap_or(branch);
            status.branch = branch.split("...").next().unwrap_or_default().to_owned();
            continue;
        }
        let (Some(code), Some(path)) = (record.get(..2), record.get(3..)) else {
            continue;
        };
        // A rename or copy is followed by the path it came from.
        if code.contains(['R', 'C']) {
            records.next();
        }
        let letter = match code {
            "??" => 'U',
            "!!" => continue,
            "DD" | "AA" => 'C',
            _ if code.contains('U') => 'C',
            _ if code.contains('D') => 'D',
            _ if code.contains('A') => 'A',
            _ if code.contains(['R', 'C']) => 'R',
            _ => 'M',
        };
        if let Some(inside) = path.strip_prefix(prefix) {
            status.files.push((inside.to_owned(), letter));
        } else if path.ends_with('/') && prefix.starts_with(path) {
            // The listed folder is itself inside an untracked one.
            status.files.push((String::new(), letter));
        }
    }
    status
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn a_card_keeps_only_folders_inside_its_own() {
        let path = if cfg!(windows) { r"C:\code" } else { "/code" };
        let view = View::read(
            &json!({ "explorer": { "open": ["src", "a/b", "../up", "/root", "", "a//b", ".", 4] } }),
            path,
        );
        assert_eq!(view.unwrap().open, ["src", "a/b"]);
        assert_eq!(View::read(&json!({ "explorer": {} }), path), Some(View::default()));
        assert_eq!(View::read(&json!({ "explorer": {} }), "relative"), None);
        assert_eq!(View::read(&json!({}), path), None);
        assert!(!is_relative("a/../b"));
        assert_eq!(is_relative(r"..\up"), !cfg!(windows));
    }

    #[test]
    fn folders_list_before_files_without_gits_own_folder() {
        let folder = std::env::temp_dir().join(format!("tc explorer ไฟล์ {}", uuid::Uuid::new_v4()));
        for name in [".git", "zeta", "Alpha"] {
            fs::create_dir_all(folder.join(name)).unwrap();
        }
        for name in ["b.txt", "A.txt"] {
            fs::write(folder.join(name), "x").unwrap();
        }
        let listing = list(&folder).unwrap();
        let names: Vec<_> = listing
            .entries
            .iter()
            .map(|entry| (entry.name.as_str(), entry.dir))
            .collect();
        assert_eq!(
            names,
            [("Alpha", true), ("zeta", true), ("A.txt", false), ("b.txt", false)]
        );
        assert!(listing.entries.iter().all(|entry| entry.modified > 0));
        assert!(list(&folder.join("missing")).is_err());
        fs::remove_dir_all(folder).unwrap();
    }

    #[test]
    fn git_status_reports_changes_inside_the_listed_folder() {
        let output = "## main...origin/main [ahead 1]\0 M src/a.rs\0A  src/new.rs\0R  src/to.rs\0src/from.rs\0 D src/gone.rs\0UU src/both.rs\0?? src/fresh/\0 M other.rs\0";
        let status = parse_status(output, "src/");
        assert_eq!(status.branch, "main");
        let files: Vec<_> = status.files.iter().map(|(path, code)| (path.as_str(), *code)).collect();
        assert_eq!(
            files,
            [
                ("a.rs", 'M'),
                ("new.rs", 'A'),
                ("to.rs", 'R'),
                ("gone.rs", 'D'),
                ("both.rs", 'C'),
                ("fresh/", 'U')
            ]
        );
        assert_eq!(parse_status("?? src/\0", "src/deep/").files, [(String::new(), 'U')]);
        assert_eq!(parse_status("## No commits yet on trunk\0", "").branch, "trunk");
    }
}
