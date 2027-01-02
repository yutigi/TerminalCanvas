//! Explorer cards: folder listings and `git status` output.
//!
//! An explorer card is stored like an editor card, as a sticky note whose text is the folder's path,
//! marked with an `explorer` field. Only the path and the folders left open are saved.

use std::collections::HashSet;
use std::fs;
use std::io;
use std::path::Path;
use std::time::UNIX_EPOCH;

use serde::Serialize;
use serde_json::Value;

use crate::js::utf16_len;
use crate::text_files::{PATH_MAX, is_path, stays_local_past};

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
    // Whether an entry is a folder comes with its name. The rest takes a read of each, so that waits
    // until the entries past the limit are gone.
    let mut plain = HashSet::new();
    let mut found: Vec<(bool, String, String, bool)> = fs::read_dir(folder)?
        .filter_map(Result::ok)
        .filter_map(|found| {
            let name = found.file_name().into_string().ok()?;
            if name == ".git" {
                return None;
            }
            let kind = found.file_type().ok()?;
            // A link shows as what it points to, unless that is on another computer or gone.
            let link = kind.is_symlink();
            let follow = link && stays_local_past(&found.path(), &mut plain);
            let dir = if follow { found.path().is_dir() } else { kind.is_dir() };
            Some((!dir, name.to_lowercase(), name, link && !follow))
        })
        .collect();
    found.sort();
    let more = found.len().saturating_sub(ENTRY_LIMIT);
    found.truncate(ENTRY_LIMIT);
    let entries = found.into_iter().map(|(file, _, name, unfollowed)| {
        let path = folder.join(&name);
        let metadata = if unfollowed {
            fs::symlink_metadata(path)
        } else {
            fs::metadata(path)
        };
        let modified = metadata
            .and_then(|metadata| metadata.modified())
            .ok()
            .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
            .and_then(|time| u64::try_from(time.as_millis()).ok())
            .unwrap_or(0);
        Entry {
            name,
            dir: !file,
            modified,
        }
    });
    Ok(Listing {
        entries: entries.collect(),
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

        // A link to a folder here shows as a folder. One to another computer is listed, not followed.
        #[cfg(windows)]
        let linked = std::os::windows::fs::symlink_dir(folder.join("zeta"), folder.join("near")).is_ok()
            && std::os::windows::fs::symlink_dir(r"\\server.invalid\share", folder.join("far")).is_ok();
        #[cfg(unix)]
        let linked = std::os::unix::fs::symlink(folder.join("zeta"), folder.join("near")).is_ok()
            && std::os::unix::fs::symlink(folder.join("gone"), folder.join("far")).is_ok();
        // Windows lets only some accounts make symbolic links.
        if linked {
            let listing = list(&folder).unwrap();
            let dir = |name: &str| listing.entries.iter().find(|entry| entry.name == name).unwrap().dir;
            assert!(dir("near") && !dir("far"));
        }
        fs::remove_dir_all(folder).unwrap();
    }

    #[test]
    fn a_large_folder_lists_its_first_entries_and_counts_the_rest() {
        let folder = std::env::temp_dir().join(format!("tc explorer many {}", uuid::Uuid::new_v4()));
        fs::create_dir_all(folder.join("zz last folder")).unwrap();
        for index in 0..ENTRY_LIMIT + 5 {
            fs::write(folder.join(format!("f{index:05}")), "").unwrap();
        }
        let listing = list(&folder).unwrap();
        assert_eq!((listing.entries.len(), listing.more), (ENTRY_LIMIT, 6));
        assert!(listing.entries[0].dir, "folders come before the limit applies");
        assert_eq!(listing.entries[1].name, "f00000");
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
