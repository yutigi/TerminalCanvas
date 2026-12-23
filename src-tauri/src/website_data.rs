//! What website cards take over from Chrome or Edge, and the sign-ins they keep themselves.
//!
//! The renderer names a browser profile by ID and never a path. The import reads bookmarks, the
//! search engine, and the 1Password extension's own files; it never reads cookies, passwords, or
//! an extension's data.

use std::path::{Path, PathBuf};
use std::sync::Arc;

use serde::Deserialize;
use serde_json::{Value, json};
use tauri::{AppHandle, Manager};
use tc_core::browsers::{self, Extension, Installed, Library, Profile};
use tokio::sync::Mutex;

use crate::host::Host;

#[derive(Debug, Deserialize, PartialEq)]
#[serde(tag = "action", rename_all = "kebab-case", rename_all_fields = "camelCase")]
enum Request {
    /// What was imported before.
    Library,
    /// The browser profiles on this computer and what each one offers.
    Profiles,
    Import {
        profile: String,
        bookmarks: bool,
        search: bool,
        one_password: bool,
    },
    /// Removes everything imported, 1Password included.
    Forget,
    SignOut,
    /// Google's suggestions for words typed in an address bar.
    Suggest {
        text: String,
    },
    /// Opens 1Password's own window.
    OnePassword,
}

/// 1Password's sign-in. Its toolbar page stays empty until an account was added there.
#[cfg(windows)]
const SETUP_FILE: &str = "app/app.html";
#[cfg(windows)]
const SETUP_ROUTE: &str = "#/page/welcome?language=en";

/// One change to the library at a time.
static CHANGES: Mutex<()> = Mutex::const_new(());

struct Files {
    root: PathBuf,
    library: PathBuf,
    extensions: PathBuf,
}

fn files(app: &AppHandle) -> Files {
    let data = app.state::<Arc<Host>>().data_folder().to_owned();
    // Test builds never look at the user's browsers.
    let root = if cfg!(feature = "e2e") {
        data.join("home").join("browsers")
    } else {
        browsers::root().unwrap_or_default()
    };
    Files {
        root,
        library: data.join("browser-import.json"),
        extensions: data.join("website-extensions"),
    }
}

async fn blocking<R: Send + 'static>(task: impl FnOnce() -> R + Send + 'static) -> Result<R, String> {
    tokio::task::spawn_blocking(task)
        .await
        .map_err(|error| error.to_string())
}

/// Extensions run on Windows only.
fn one_password(profile: &Profile) -> Option<Extension> {
    profile.one_password().filter(|_| cfg!(windows))
}

/// What the renderer starts with. A newer 1Password in the browser is copied in the background.
pub async fn start(app: &AppHandle) -> Result<Value, String> {
    let file = files(app).library;
    let library = blocking(move || Library::load(&file)).await?;
    if library.one_password.is_some() {
        let app = app.clone();
        tauri::async_runtime::spawn(async move {
            if let Err(error) = refresh(&app).await {
                eprintln!("Could not update 1Password for websites: {error}");
            }
        });
    }
    Ok(describe(&library))
}

pub async fn run(app: &AppHandle, payload: &Value) -> Result<Value, String> {
    let request = Request::deserialize(payload).map_err(|_| "Invalid website request.")?;
    let files = files(app);
    match request {
        Request::Library => {
            let library = blocking(move || Library::load(&files.library)).await?;
            Ok(describe(&library))
        }
        Request::Profiles => {
            let found = blocking(move || browsers::profiles(&files.root).iter().map(offer).collect::<Vec<_>>()).await?;
            Ok(json!({ "profiles": found }))
        }
        Request::Import {
            profile,
            bookmarks,
            search,
            one_password: wanted,
        } => {
            let _change = CHANGES.lock().await;
            let (root, file) = (files.root.clone(), files.library.clone());
            let (mut library, extension) = blocking(move || {
                let source = browsers::profiles(&root)
                    .into_iter()
                    .find(|found| found.id() == profile)?;
                let mut library = Library::load(&file);
                if bookmarks {
                    library.bookmarks = source.bookmarks();
                }
                if search {
                    library.search = Some(source.search());
                }
                Some((library, wanted.then(|| (one_password(&source), profile))))
            })
            .await?
            .ok_or("This browser profile is no longer available.")?;
            // Saved first, so a failing extension does not lose the rest.
            save(&files.library, &library).await?;
            if let Some((extension, profile)) = extension {
                let extension = extension.ok_or("1Password is not installed in this browser profile.")?;
                let installed = install(app, &files, extension, profile).await?;
                library.one_password = Some(installed.clone());
                save(&files.library, &library).await?;
                #[cfg(windows)]
                if files.extensions.join(&installed.version).join(SETUP_FILE).is_file() {
                    let page = |path: &str| format!("chrome-extension://{}/{path}", installed.id);
                    let (toolbar, setup) = (page(&installed.popup), page(&format!("{SETUP_FILE}{SETUP_ROUTE}")));
                    crate::website_profile::open_window(app, installed.id.clone(), toolbar, Some(setup)).await?;
                }
            }
            Ok(describe(&library))
        }
        Request::Forget => {
            let _change = CHANGES.lock().await;
            let file = files.library.clone();
            let library = blocking(move || Library::load(&file)).await?;
            #[cfg(windows)]
            if let Some(installed) = library.one_password {
                crate::website_profile::remove_extension(app, installed.id).await?;
            }
            #[cfg(not(windows))]
            drop(library);
            save(&files.library, &Library::default()).await?;
            // Files still in use are removed by the next import.
            let _ = blocking(move || std::fs::remove_dir_all(files.extensions)).await?;
            Ok(describe(&Library::default()))
        }
        Request::SignOut => {
            sign_out(app).await?;
            Ok(Value::Null)
        }
        Request::Suggest { text } => Ok(json!({ "suggestions": crate::website_suggest::suggest(&text).await? })),
        Request::OnePassword => {
            #[cfg(windows)]
            {
                let library = blocking(move || Library::load(&files.library)).await?;
                let installed = library.one_password.ok_or("Import 1Password from a browser first.")?;
                let url = format!("chrome-extension://{}/{}", installed.id, installed.popup);
                crate::website_profile::open_window(app, installed.id, url, None).await?;
                Ok(Value::Null)
            }
            #[cfg(not(windows))]
            Err("1Password works in website cards on Windows only.".into())
        }
    }
}

/// The ID of the imported 1Password extension.
#[cfg(windows)]
pub async fn extension_id(app: &AppHandle) -> Option<String> {
    let file = files(app).library;
    let library = blocking(move || Library::load(&file)).await.ok()?;
    library.one_password.map(|installed| installed.id)
}

async fn save(file: &Path, library: &Library) -> Result<(), String> {
    let (file, library) = (file.to_owned(), library.clone());
    blocking(move || library.save(&file))
        .await?
        .map_err(|error| format!("The import could not be saved: {error}"))
}

/// The library as the renderer sees it.
fn describe(library: &Library) -> Value {
    json!({
        "bookmarks": library.bookmarks,
        "search": library.search,
        "onePassword": library.one_password.as_ref().map(|installed| &installed.version),
    })
}

fn offer(profile: &Profile) -> Value {
    json!({
        "id": profile.id(),
        "browser": profile.browser.name(),
        "name": profile.name,
        "bookmarks": profile.bookmarks().len(),
        "search": profile.search().name,
        "onePassword": one_password(profile).map(|extension| extension.version),
    })
}

#[cfg(windows)]
async fn install(app: &AppHandle, files: &Files, extension: Extension, profile: String) -> Result<Installed, String> {
    let (version, popup) = (extension.version.clone(), extension.popup.clone());
    let (extensions, name) = (files.extensions.clone(), version.clone());
    // Renamed into place, so a folder with this name is always complete.
    let folder = blocking(move || {
        let folder = extensions.join(&name);
        if !folder.is_dir() {
            let copying = extensions.join("copying");
            let _ = std::fs::remove_dir_all(&copying);
            browsers::copy_extension(&extension.folder, &copying)?;
            std::fs::rename(&copying, &folder)?;
        }
        Ok::<_, std::io::Error>(folder)
    })
    .await?
    .map_err(|error| format!("1Password could not be copied: {error}"))?;
    let id = crate::website_profile::add_extension(app, folder).await?;
    let (extensions, current) = (files.extensions.clone(), version.clone());
    blocking(move || {
        let others = std::fs::read_dir(extensions).into_iter().flatten().flatten();
        for other in others.filter(|entry| entry.file_name() != current.as_str()) {
            let _ = std::fs::remove_dir_all(other.path());
        }
    })
    .await?;
    Ok(Installed {
        id,
        version,
        popup,
        profile,
    })
}

#[cfg(not(windows))]
async fn install(_: &AppHandle, _: &Files, _: Extension, _: String) -> Result<Installed, String> {
    Err("1Password works in website cards on Windows only.".into())
}

/// Follows the browser's own update of the extension, which this copy does not receive.
async fn refresh(app: &AppHandle) -> Result<(), String> {
    let _change = CHANGES.lock().await;
    let files = files(app);
    let (root, file) = (files.root.clone(), files.library.clone());
    let found = blocking(move || {
        let library = Library::load(&file);
        let installed = library.one_password.as_ref()?;
        let source = browsers::profiles(&root)
            .into_iter()
            .find(|found| found.id() == installed.profile)?;
        let extension = one_password(&source).filter(|found| browsers::newer(&found.version, &installed.version))?;
        Some((extension, source.id(), library))
    })
    .await?;
    if let Some((extension, profile, mut library)) = found {
        library.one_password = Some(install(app, &files, extension, profile).await?);
        save(&files.library, &library).await?;
    }
    Ok(())
}

#[cfg(windows)]
async fn sign_out(app: &AppHandle) -> Result<(), String> {
    crate::website_profile::sign_out(app).await
}

#[cfg(target_os = "macos")]
async fn sign_out(app: &AppHandle) -> Result<(), String> {
    let (reply, done) = tokio::sync::oneshot::channel();
    app.run_on_main_thread(move || {
        if let Some(mtm) = objc2::MainThreadMarker::new() {
            let finished = move || {
                let _ = reply.send(());
            };
            crate::website_views::sign_out(finished, mtm);
        }
    })
    .map_err(|error| error.to_string())?;
    done.await.map_err(|error| error.to_string())
}

#[cfg(not(any(windows, target_os = "macos")))]
async fn sign_out(_: &AppHandle) -> Result<(), String> {
    Err("Live websites are available on Windows and macOS only.".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn requests_are_a_closed_set() {
        let import = json!({ "action": "import", "profile": "Edge:Default", "bookmarks": true, "search": false, "onePassword": true });
        assert_eq!(
            Request::deserialize(&import).unwrap(),
            Request::Import {
                profile: "Edge:Default".into(),
                bookmarks: true,
                search: false,
                one_password: true
            }
        );
        for (action, expected) in [
            ("library", Request::Library),
            ("sign-out", Request::SignOut),
            ("one-password", Request::OnePassword),
        ] {
            assert_eq!(Request::deserialize(&json!({ "action": action })).unwrap(), expected);
        }
        for bad in [
            json!(null),
            json!({ "action": "cookies" }),
            json!({ "action": "suggest" }),
            json!({ "action": "import", "profile": "Edge:Default" }),
        ] {
            assert!(Request::deserialize(&bad).is_err(), "{bad}");
        }
    }
}
