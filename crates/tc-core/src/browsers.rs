//! What website cards can take over from Chrome and Edge: bookmarks, the default search engine, and
//! an installed 1Password extension.
//!
//! Only plain files are read. Cookies and passwords are encrypted against other apps, and nothing
//! here looks at them: website cards keep sign-ins of their own.

use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::{fs, io};

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::atomic::{self, Access};
use crate::websites::is_web_url;

/// The most bookmarks one import keeps.
pub const BOOKMARK_LIMIT: usize = 5000;
const TITLE_MAX: usize = 200;
/// 1Password in the Chrome Web Store and in Edge Add-ons. Edge can use either.
const ONE_PASSWORD: [&str; 2] = ["aeblfdkhhhdcdjpifhhbdiojplfjncoa", "dppgmdbiimibapkepcbdbmkaabgiofem"];

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Browser {
    Chrome,
    Edge,
}

impl Browser {
    const ALL: [Browser; 2] = [Browser::Chrome, Browser::Edge];

    pub fn name(self) -> &'static str {
        match self {
            Browser::Chrome => "Chrome",
            Browser::Edge => "Edge",
        }
    }

    /// The user data folder below the folder that holds every app's data.
    fn folder(self) -> &'static str {
        match (self, cfg!(target_os = "macos")) {
            (Browser::Chrome, false) => "Google/Chrome/User Data",
            (Browser::Edge, false) => "Microsoft/Edge/User Data",
            (Browser::Chrome, true) => "Google/Chrome",
            (Browser::Edge, true) => "Microsoft Edge",
        }
    }

    /// The engine a browser uses until another is chosen, which its settings do not mention.
    fn default_search(self) -> Search {
        let (name, url) = match self {
            Browser::Chrome => ("Google", "https://www.google.com/search?q=%s"),
            Browser::Edge => ("Bing", "https://www.bing.com/search?q=%s"),
        };
        Search {
            name: name.into(),
            url: url.into(),
        }
    }
}

/// One browser profile on this computer.
#[derive(Debug, Clone, PartialEq)]
pub struct Profile {
    pub browser: Browser,
    /// The name the user sees in the browser.
    pub name: String,
    pub folder: PathBuf,
}

impl Profile {
    /// Names the profile to the renderer, which never sees or sends a path.
    pub fn id(&self) -> String {
        let folder = self.folder.file_name().unwrap_or_default().to_string_lossy();
        format!("{}:{folder}", self.browser.name())
    }

    pub fn bookmarks(&self) -> Vec<Bookmark> {
        read_json(&self.folder.join("Bookmarks")).map_or_else(Vec::new, |file| bookmarks(&file))
    }

    pub fn search(&self) -> Search {
        ["Secure Preferences", "Preferences"]
            .iter()
            .filter_map(|file| read_json(&self.folder.join(file)))
            .find_map(|preferences| search(&preferences))
            .unwrap_or_else(|| self.browser.default_search())
    }

    /// The newest installed 1Password extension.
    pub fn one_password(&self) -> Option<Extension> {
        ONE_PASSWORD
            .iter()
            .filter_map(|id| fs::read_dir(self.folder.join("Extensions").join(id)).ok())
            .flat_map(|versions| versions.flatten())
            .filter_map(|entry| Extension::read(&entry.path()))
            .max_by_key(|extension| version_key(&extension.version))
    }
}

/// An unpacked browser extension.
#[derive(Debug, Clone, PartialEq)]
pub struct Extension {
    pub folder: PathBuf,
    pub version: String,
    /// The page its toolbar button opens, relative to the extension.
    pub popup: String,
}

impl Extension {
    pub fn read(folder: &Path) -> Option<Extension> {
        let manifest = read_json(&folder.join("manifest.json"))?;
        let version = manifest.get("version")?.as_str()?;
        let popup = manifest.pointer("/action/default_popup")?.as_str()?;
        // The version becomes a folder name, and the popup part of an address.
        let valid = !version.is_empty()
            && version.len() <= 40
            && version.bytes().all(|b| b.is_ascii_digit() || b == b'.')
            && version.bytes().any(|b| b.is_ascii_digit())
            && popup.bytes().all(|b| b.is_ascii_alphanumeric() || b"/._-".contains(&b));
        valid.then(|| Extension {
            folder: folder.to_owned(),
            version: version.to_owned(),
            popup: popup.trim_start_matches('/').to_owned(),
        })
    }
}

/// Whether version `a` is later than `b`.
pub fn newer(a: &str, b: &str) -> bool {
    version_key(a) > version_key(b)
}

fn version_key(version: &str) -> Vec<u64> {
    version.split('.').map(|part| part.parse().unwrap_or(0)).collect()
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Bookmark {
    pub title: String,
    pub url: String,
}

/// A search engine; `%s` in its address stands for the words.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Search {
    pub name: String,
    pub url: String,
}

impl Search {
    fn valid(&self) -> bool {
        self.url.contains("%s") && is_web_url(&self.url.replace("%s", "x"))
    }
}

/// The extension copy website cards use.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Installed {
    /// The ID the web view gave it.
    pub id: String,
    pub version: String,
    pub popup: String,
    /// The browser profile it came from, which later versions are copied from.
    pub profile: String,
}

/// Everything imported, kept on this device apart from workspaces.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Library {
    pub bookmarks: Vec<Bookmark>,
    pub search: Option<Search>,
    pub one_password: Option<Installed>,
}

impl Library {
    /// The saved import. A missing or damaged file is the same as none.
    pub fn load(file: &Path) -> Library {
        let mut library: Library = read_json(file)
            .and_then(|value| serde_json::from_value(value).ok())
            .unwrap_or_default();
        library.bookmarks.retain(|bookmark| is_web_url(&bookmark.url));
        library.bookmarks.truncate(BOOKMARK_LIMIT);
        library.search = library.search.filter(Search::valid);
        library
    }

    pub fn save(&self, file: &Path) -> io::Result<()> {
        atomic::write(file, &serde_json::to_vec(self)?, Access::Private)
    }
}

/// The folder that holds every app's data for this user.
pub fn root() -> Option<PathBuf> {
    ::dirs::data_local_dir()
}

/// The profiles of both browsers under `root`, such as `%LOCALAPPDATA%`.
pub fn profiles(root: &Path) -> Vec<Profile> {
    let mut found = Vec::new();
    for browser in Browser::ALL {
        let data = root.join(browser.folder());
        let state = read_json(&data.join("Local State")).unwrap_or_default();
        let Ok(entries) = fs::read_dir(&data) else { continue };
        let mut names: Vec<String> = entries
            .flatten()
            .filter_map(|entry| entry.file_name().into_string().ok())
            .filter(|name| name == "Default" || name.starts_with("Profile "))
            .filter(|name| data.join(name).join("Preferences").is_file())
            .collect();
        names.sort();
        found.extend(names.into_iter().map(|folder| {
            Profile {
                browser,
                name: state
                    .get("profile")
                    .and_then(|profile| profile.get("info_cache")?.get(&folder)?.get("name")?.as_str())
                    .filter(|name| !name.trim().is_empty())
                    .unwrap_or(&folder)
                    .to_owned(),
                folder: data.join(folder),
            }
        }));
    }
    found
}

fn read_json(file: &Path) -> Option<Value> {
    serde_json::from_slice(&fs::read(file).ok()?).ok()
}

/// Every web address in a `Bookmarks` file, once each, in the browser's order.
fn bookmarks(file: &Value) -> Vec<Bookmark> {
    let mut found = Vec::new();
    let mut seen = HashSet::new();
    let Some(roots) = file.get("roots").and_then(Value::as_object) else {
        return found;
    };
    // A stack instead of recursion, so a deeply nested file cannot exhaust the thread's own.
    let mut waiting: Vec<&Value> = roots.values().rev().collect();
    while let Some(node) = waiting.pop() {
        if let Some(children) = node.get("children").and_then(Value::as_array) {
            waiting.extend(children.iter().rev());
            continue;
        }
        let Some(url) = node.get("url").and_then(Value::as_str) else {
            continue;
        };
        if !is_web_url(url) || !seen.insert(url) {
            continue;
        }
        let title = node.get("name").and_then(Value::as_str).unwrap_or_default();
        found.push(Bookmark {
            title: title.chars().take(TITLE_MAX).collect(),
            url: url.to_owned(),
        });
        if found.len() == BOOKMARK_LIMIT {
            break;
        }
    }
    found
}

/// The search engine chosen in a preferences file.
fn search(preferences: &Value) -> Option<Search> {
    let data = preferences.get("default_search_provider_data")?;
    ["template_url_data", "mirrored_template_url_data"]
        .iter()
        .filter_map(|key| data.get(key))
        .find_map(|engine| {
            let search = Search {
                name: engine.get("short_name")?.as_str()?.chars().take(TITLE_MAX).collect(),
                url: template(engine.get("url")?.as_str()?),
            };
            search.valid().then_some(search)
        })
}

/// Turns Chromium's `{…}` placeholders into a plain address with `%s` for the words.
fn template(url: &str) -> String {
    let mut result = String::new();
    let mut rest = url;
    while let Some((before, after)) = rest.split_once('{') {
        result.push_str(before);
        let Some((name, after)) = after.split_once('}') else {
            return String::new();
        };
        result.push_str(match name {
            "searchTerms" => "%s",
            "google:baseURL" => "https://www.google.com/",
            "bing:baseURL" => "https://www.bing.com/",
            "inputEncoding" => "UTF-8",
            // The rest only adds statistics.
            _ => "",
        });
        rest = after;
    }
    result.push_str(rest);
    result
}

/// Copies an extension's files, so a browser update cannot remove them while pages use them.
pub fn copy_extension(from: &Path, to: &Path) -> io::Result<()> {
    fs::create_dir_all(to)?;
    for entry in fs::read_dir(from)? {
        let entry = entry?;
        let kind = entry.file_type()?;
        let target = to.join(entry.file_name());
        if kind.is_dir() {
            copy_extension(&entry.path(), &target)?;
        } else if kind.is_file() {
            fs::copy(entry.path(), target)?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn bookmarks_keep_web_addresses_once_and_in_order() {
        let link = |name: &str, url: &str| json!({ "type": "url", "name": name, "url": url });
        let file = json!({ "roots": {
            "bookmark_bar": { "children": [
                link("One", "https://one.example/"),
                { "name": "Folder", "children": [link("Two", "http://two.example/"), link("Script", "javascript:alert(1)")] },
                link("Settings", "edge://settings"),
            ] },
            "other": { "children": [link("Again", "https://one.example/"), link("Secret", "https://a:b@c.example/"), link(&"x".repeat(500), "https://three.example/")] },
            "sync_transaction_version": "3",
        } });
        let found = bookmarks(&file);
        let titles: Vec<_> = found.iter().map(|bookmark| bookmark.title.len()).collect();
        let urls: Vec<_> = found.iter().map(|bookmark| bookmark.url.as_str()).collect();
        assert_eq!(
            urls,
            ["https://one.example/", "http://two.example/", "https://three.example/"]
        );
        assert_eq!(titles, [3, 3, TITLE_MAX]);
        assert!(bookmarks(&json!({ "roots": 1 })).is_empty());
    }

    #[test]
    fn search_engines_become_plain_addresses() {
        let engine = |url: &str| {
            search(
                &json!({ "default_search_provider_data": { "mirrored_template_url_data": { "short_name": "E", "url": url } } }),
            )
        };
        for (url, expected) in [
            (
                "{google:baseURL}search?q={searchTerms}&{google:RLZ}ie={inputEncoding}",
                "https://www.google.com/search?q=%s&ie=UTF-8",
            ),
            (
                "https://duckduckgo.com/?q={searchTerms}",
                "https://duckduckgo.com/?q=%s",
            ),
        ] {
            assert_eq!(engine(url).unwrap().url, expected);
        }
        for url in [
            "https://example.com/",
            "file:///{searchTerms}",
            "https://example.com/{searchTerms",
            "javascript:{searchTerms}",
        ] {
            assert_eq!(engine(url), None, "{url}");
        }
        assert_eq!(search(&json!({})), None);
    }

    #[test]
    fn profiles_are_found_with_their_names_engines_and_newest_extension() {
        let root = std::env::temp_dir().join(format!("tc-browsers-{}", uuid::Uuid::new_v4()));
        let data = root.join(Browser::Edge.folder());
        let write = |path: PathBuf, value: Value| {
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(path, value.to_string()).unwrap();
        };
        write(
            data.join("Local State"),
            json!({ "profile": { "info_cache": { "Profile 1": { "name": "Work" } } } }),
        );
        write(data.join("Profile 1/Preferences"), json!({}));
        write(data.join("Default/Preferences"), json!({}));
        fs::create_dir_all(data.join("Profile 2")).unwrap();
        for version in ["8.9.0", "8.12.1"] {
            let folder = data
                .join("Profile 1/Extensions")
                .join(ONE_PASSWORD[1])
                .join(format!("{version}_0"));
            write(
                folder.join("manifest.json"),
                json!({ "version": version, "action": { "default_popup": "popup/index.html" } }),
            );
            write(folder.join("popup/index.html"), json!(1));
        }
        let found = profiles(&root);
        let ids: Vec<_> = found
            .iter()
            .map(|profile| (profile.id(), profile.name.as_str()))
            .collect();
        assert_eq!(
            ids,
            [
                ("Edge:Default".to_owned(), "Default"),
                ("Edge:Profile 1".to_owned(), "Work")
            ]
        );
        assert_eq!(found[0].search().name, "Bing");
        assert!(found[0].one_password().is_none() && found[0].bookmarks().is_empty());
        let extension = found[1].one_password().unwrap();
        assert_eq!(
            (extension.version.as_str(), extension.popup.as_str()),
            ("8.12.1", "popup/index.html")
        );
        let copy = root.join("copy");
        copy_extension(&extension.folder, &copy).unwrap();
        assert!(copy.join("popup/index.html").is_file());
        write(
            copy.join("manifest.json"),
            json!({ "version": "..", "action": { "default_popup": "a" } }),
        );
        assert_eq!(Extension::read(&copy), None);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn a_library_survives_saving_and_drops_what_it_may_not_open() {
        let file = std::env::temp_dir().join(format!("tc-library-{}.json", uuid::Uuid::new_v4()));
        assert_eq!(Library::load(&file), Library::default());
        let bookmark = |url: &str| Bookmark {
            title: "T".into(),
            url: url.into(),
        };
        let mut library = Library {
            bookmarks: vec![bookmark("https://a.example/"), bookmark("file:///C:/")],
            search: Some(Browser::Edge.default_search()),
            one_password: None,
        };
        library.save(&file).unwrap();
        library.bookmarks.pop();
        assert_eq!(Library::load(&file), library);
        library.search = Some(Search {
            name: "Bad".into(),
            url: "javascript:%s".into(),
        });
        library.save(&file).unwrap();
        assert_eq!(Library::load(&file).search, None);
        fs::write(&file, "{").unwrap();
        assert_eq!(Library::load(&file), Library::default());
        fs::remove_file(file).unwrap();
    }
}
