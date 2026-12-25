//! Claude Code accounts a terminal can run as.
//!
//! Claude Code keeps its sign-in, settings, and sessions in the folder `CLAUDE_CONFIG_DIR` names
//! (`~/.claude` by default). Each named account is one such folder under the app's data folder, so
//! terminals on the same canvas can be signed in to different accounts. A card names its account
//! in `claudeAccount`; a card without one uses the shell's own setting.
//!
//! An account can use a custom [`Endpoint`] (a local model server, another provider, or a router)
//! instead of a Claude sign-in. It lives in the `env` block of the account's own `settings.json`,
//! which Claude Code applies over whatever the shell inherited.

use std::fs;
use std::io;
use std::path::{Path, PathBuf};

use ada_url::Url;
use serde_json::{Map, Value, json};

use crate::atomic::{self, Access};
use crate::js::utf16_len;
use crate::{Result, invalid};

/// The folder under the app's data folder that holds one folder per account.
pub const DIR: &str = "claude-accounts";
/// The variable Claude Code reads its configuration folder from.
pub const ENV: &str = "CLAUDE_CONFIG_DIR";
/// The longest account name, in UTF-16 units.
pub const NAME_MAX: usize = 40;
/// The most accounts the UI lists.
pub const LIMIT: usize = 100;

const RESERVED: [&str; 22] = [
    "con", "prn", "aux", "nul", "com1", "com2", "com3", "com4", "com5", "com6", "com7", "com8", "com9", "lpt1", "lpt2",
    "lpt3", "lpt4", "lpt5", "lpt6", "lpt7", "lpt8", "lpt9",
];

/// An account name, trimmed: letters, digits, spaces, `-` and `_`. It is also the account's
/// folder name, so it avoids every character and device name a file system could reject.
pub fn name(value: &str) -> Option<String> {
    let name = value.trim();
    let valid = !name.is_empty()
        && utf16_len(name) <= NAME_MAX
        && name
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, ' ' | '-' | '_'))
        && !RESERVED.contains(&name.to_ascii_lowercase().as_str());
    valid.then(|| name.to_owned())
}

/// [`name`] for a value from the UI, with the message it shows.
pub fn validate_name(value: Option<&Value>) -> Result<String> {
    match value.and_then(Value::as_str).and_then(name) {
        Some(name) => Ok(name),
        None => invalid(format!(
            "Account names use 1 to {NAME_MAX} letters, digits, spaces, hyphens, or underscores."
        )),
    }
}

/// The folder an account keeps its Claude Code configuration in.
pub fn folder(root: &Path, name: &str) -> PathBuf {
    root.join(name)
}

/// The accounts in `root`, sorted without regard to case. A missing `root` has none.
pub fn list(root: &Path) -> io::Result<Vec<String>> {
    let entries = match fs::read_dir(root) {
        Ok(entries) => entries,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(error) => return Err(error),
    };
    let mut names: Vec<String> = entries
        .filter_map(|entry| {
            let entry = entry.ok()?;
            entry.file_type().ok()?.is_dir().then_some(())?;
            let file_name = entry.file_name().into_string().ok()?;
            name(&file_name).filter(|name| *name == file_name)
        })
        .collect();
    names.sort_by_key(|name| name.to_ascii_lowercase());
    names.truncate(LIMIT);
    Ok(names)
}

/// The email address an account is signed in to Claude with, as Claude Code records it in the
/// account folder's `.claude.json`. `None` when not signed in or unreadable: this is display only.
pub fn signed_in(root: &Path, name: &str) -> Option<String> {
    let file = folder(root, name).join(".claude.json");
    if fs::metadata(&file).ok()?.len() > 16 * 1024 * 1024 {
        return None;
    }
    let config: Value = serde_json::from_slice(&fs::read(file).ok()?).ok()?;
    let email = config.get("oauthAccount")?.get("emailAddress")?.as_str()?.trim();
    (!email.is_empty() && utf16_len(email) <= 320 && !crate::js::has_c0_control(email)).then(|| email.to_owned())
}

/// Whether Claude Code keeps the conversation `session_id` in the configuration folder `config`.
/// Conversations are files under one folder per project, and only their own account can resume them.
pub fn has_conversation(config: &Path, session_id: &str) -> bool {
    let file = format!("{session_id}.jsonl");
    fs::read_dir(config.join("projects"))
        .is_ok_and(|projects| projects.flatten().any(|project| project.path().join(&file).is_file()))
}

/// Creates an account's folder unless an account with that name, in any case, already exists.
/// Returns the account's name as stored.
pub fn create(root: &Path, name: &str) -> Result<String> {
    let existing = list(root)?;
    if let Some(found) = existing.iter().find(|other| other.eq_ignore_ascii_case(name)) {
        return Ok(found.clone());
    }
    if existing.len() >= LIMIT {
        return invalid(format!("Terminal Canvas keeps at most {LIMIT} Claude accounts."));
    }
    fs::create_dir_all(folder(root, name))?;
    Ok(name.to_owned())
}

const URL: &str = "ANTHROPIC_BASE_URL";
const TOKEN: &str = "ANTHROPIC_AUTH_TOKEN";
const MODEL: &str = "ANTHROPIC_MODEL";
const FAST_MODEL: &str = "ANTHROPIC_DEFAULT_HAIKU_MODEL";
/// The aliases that run the main model, so `/model opus` and subagents also reach the endpoint.
const MODEL_ALIASES: [&str; 3] = [
    "ANTHROPIC_DEFAULT_OPUS_MODEL",
    "ANTHROPIC_DEFAULT_SONNET_MODEL",
    "ANTHROPIC_DEFAULT_FABLE_MODEL",
];
/// Inherited settings that would send requests or a real Anthropic key elsewhere; emptied, which
/// Claude Code reads as unset.
const CLEARED: [&str; 4] = [
    "ANTHROPIC_API_KEY",
    "CLAUDE_CODE_USE_BEDROCK",
    "CLAUDE_CODE_USE_VERTEX",
    "CLAUDE_CODE_USE_FOUNDRY",
];
/// The token for an endpoint without a key. Without any token, Claude Code would send the
/// account's Claude sign-in to the endpoint.
const NO_KEY: &str = "no-key";

/// The context window of a model Claude Code does not know; it assumes 1M tokens otherwise. Claude
/// Code ignores this for Claude model names, whose windows it knows.
const CONTEXT: &str = "CLAUDE_CODE_MAX_CONTEXT_TOKENS";
const OUTPUT: &str = "CLAUDE_CODE_MAX_OUTPUT_TOKENS";
/// Claude Code's own prompt takes about 18k tokens, so a smaller window compacts on every turn.
const CONTEXT_MIN: u64 = 32_000;
const CONTEXT_MAX: u64 = 10_000_000;
/// The output limit Claude Code uses for a model it does not know.
const OUTPUT_DEFAULT: u64 = 32_000;

const URL_MAX: usize = 2048;
const KEY_MAX: usize = 4096;
const MODEL_MAX: usize = 200;

/// The Anthropic-compatible server an account sends its requests to. An empty `url` is the usual
/// Claude service, and an empty model leaves the choice to Claude Code.
#[derive(Clone, Default, PartialEq, Eq)]
pub struct Endpoint {
    pub url: String,
    /// A new key. `None` keeps the saved one, which stays only while the address is the same.
    pub key: Option<String>,
    pub model: String,
    pub fast_model: String,
    /// The model's context window in tokens. `None` leaves it to Claude Code.
    pub context: Option<u64>,
}

/// An endpoint from the UI: `url`, `key`, `model`, `fastModel`, and `contextTokens`, with the
/// message it shows.
pub fn validate_endpoint(value: &Value) -> Result<Endpoint> {
    let text = |name: &str| match value.get(name) {
        None | Some(Value::Null) => Some(String::new()),
        Some(value) => value.as_str().map(|text| text.trim().to_owned()),
    };
    let Some(url) = text("url").and_then(|url| endpoint_url(&url)) else {
        return invalid(
            "Enter the endpoint as an http:// or https:// address without a user name, query, or fragment.".to_owned(),
        );
    };
    let Some(key) = text("key").filter(|key| key.len() <= KEY_MAX && key.chars().all(|c| c.is_ascii_graphic())) else {
        return invalid(format!(
            "An API key is at most {KEY_MAX} letters, digits, and symbols, without spaces."
        ));
    };
    let model = |name| text(name).filter(|model| is_model_name(model));
    let (Some(model), Some(fast_model)) = (model("model"), model("fastModel")) else {
        return invalid(format!("A model name is at most {MODEL_MAX} characters on one line."));
    };
    let Some(context) = text("contextTokens").and_then(|text| context_tokens(&text)) else {
        return invalid(format!(
            "The context limit is a whole number of tokens from {CONTEXT_MIN} to {CONTEXT_MAX}. Claude Code needs about 18000 for its own prompt."
        ));
    };
    if url.is_empty() && !(key.is_empty() && model.is_empty() && fast_model.is_empty() && context.is_none()) {
        return invalid("Enter the endpoint address, or clear its other fields too.".to_owned());
    }
    if context.is_some() && model.is_empty() {
        return invalid("Enter the model too: Claude Code ignores a context limit for its own model names.".to_owned());
    }
    Ok(Endpoint {
        url,
        key: (!key.is_empty()).then_some(key),
        model,
        fast_model,
        context,
    })
}

/// Whether an account can save this model name as it is. An empty name is no choice.
pub fn is_model_name(value: &str) -> bool {
    utf16_len(value) <= MODEL_MAX && !crate::js::has_c0_control(value) && value.trim() == value
}

/// A context limit as typed, where commas may group digits. Outer `None` when it is not usable.
fn context_tokens(value: &str) -> Option<Option<u64>> {
    if value.is_empty() {
        return Some(None);
    }
    let digits = value.replace(',', "");
    if !digits.bytes().all(|byte| byte.is_ascii_digit()) {
        return None;
    }
    let tokens = digits.parse().ok()?;
    (CONTEXT_MIN..=CONTEXT_MAX).contains(&tokens).then_some(Some(tokens))
}

/// The output limit saved with a context limit, or an empty string when the default fits. Claude
/// Code reserves its output inside the window, so the default would leave a small window no room
/// for the conversation; servers also refuse a prompt and output that exceed the window together.
fn output_limit(context: &str) -> String {
    match context.parse::<u64>() {
        Ok(context) if context / 4 < OUTPUT_DEFAULT => (context / 4).to_string(),
        _ => String::new(),
    }
}

/// The address Claude Code appends `/v1/messages` to, so a pasted trailing `/v1` is dropped.
fn endpoint_url(value: &str) -> Option<String> {
    if value.is_empty() {
        return Some(String::new());
    }
    if value.len() > URL_MAX || value.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return None;
    }
    let url = Url::parse(value, None).ok()?;
    let valid = matches!(url.protocol(), "http:" | "https:")
        && !url.hostname().is_empty()
        && url.username().is_empty()
        && url.password().is_empty()
        && !value.contains(['?', '#']);
    let href = url.href().trim_end_matches('/');
    valid.then(|| {
        href.strip_suffix("/v1")
            .unwrap_or(href)
            .trim_end_matches('/')
            .to_owned()
    })
}

/// An account's `settings.json`; a missing or empty file has no settings.
fn settings(root: &Path, name: &str) -> Result<Map<String, Value>> {
    let bytes = match fs::read(folder(root, name).join("settings.json")) {
        Ok(bytes) => bytes,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(Map::new()),
        Err(error) => return Err(error.into()),
    };
    if bytes.iter().all(u8::is_ascii_whitespace) {
        return Ok(Map::new());
    }
    match serde_json::from_slice(&bytes) {
        Ok(Value::Object(settings)) if settings.get("env").is_none_or(Value::is_object) => Ok(settings),
        _ => invalid("The account's settings.json is not valid. Fix or remove it, then try again.".to_owned()),
    }
}

fn env_text<'a>(settings: &'a Map<String, Value>, name: &str) -> &'a str {
    settings
        .get("env")
        .and_then(|env| env.get(name))
        .and_then(Value::as_str)
        .unwrap_or_default()
}

/// The saved `(model, fast model)`. A fast model equal to the main one was not chosen separately.
fn models(settings: &Map<String, Value>) -> (&str, &str) {
    let (model, fast) = (env_text(settings, MODEL), env_text(settings, FAST_MODEL));
    (model, if fast == model { "" } else { fast })
}

/// The account's endpoint for the UI, or `None` without one. The key itself is never returned.
pub fn endpoint(root: &Path, name: &str) -> Option<Value> {
    let settings = settings(root, name).ok()?;
    let url = env_text(&settings, URL);
    if url.is_empty() {
        return None;
    }
    let (model, fast_model) = models(&settings);
    let key = env_text(&settings, TOKEN);
    Some(json!({
        "url": url,
        "model": model,
        "fastModel": fast_model,
        "contextTokens": env_text(&settings, CONTEXT),
        "hasKey": !key.is_empty() && key != NO_KEY,
    }))
}

/// The key a request to `endpoint` carries: a newly typed one, or the saved one while the address
/// is still its own.
pub fn request_key(root: &Path, name: &str, endpoint: &Endpoint) -> Option<String> {
    if endpoint.key.is_some() {
        return endpoint.key.clone();
    }
    let settings = settings(root, name).ok()?;
    let key = env_text(&settings, TOKEN);
    (env_text(&settings, URL) == endpoint.url && !key.is_empty() && key != NO_KEY).then(|| key.to_owned())
}

/// Saves the account's endpoint, or removes it when its address is empty, and keeps every other
/// setting in the file.
pub fn set_endpoint(root: &Path, name: &str, endpoint: &Endpoint) -> Result<()> {
    let mut settings = settings(root, name)?;
    let old_url = env_text(&settings, URL).to_owned();
    if endpoint.url.is_empty() && old_url.is_empty() {
        return Ok(());
    }
    // A saved key belongs to its address: it must not follow the account to another server.
    let saved_key = env_text(&settings, TOKEN).to_owned();
    let key = match &endpoint.key {
        Some(key) => key.clone(),
        None if old_url == endpoint.url && !saved_key.is_empty() => saved_key,
        None => NO_KEY.to_owned(),
    };
    // Unchanged models keep aliases someone mapped by hand in the file.
    let same_models = models(&settings) == (endpoint.model.as_str(), endpoint.fast_model.as_str());

    let old_context = env_text(&settings, CONTEXT).to_owned();
    let context = endpoint.context.map(|tokens| tokens.to_string()).unwrap_or_default();
    // An output limit that is not the one saved with the old context limit was set by hand.
    let old_output = env_text(&settings, OUTPUT);
    let own_output = old_output.is_empty() || old_output == output_limit(&old_context);

    let mut env = match settings.get("env") {
        Some(Value::Object(env)) => env.clone(),
        _ => Map::new(),
    };
    let mut put = |name: &str, value: &str| {
        if value.is_empty() {
            env.shift_remove(name);
        } else {
            env.insert(name.to_owned(), json!(value));
        }
    };
    if context != old_context {
        put(CONTEXT, &context);
        if own_output {
            put(OUTPUT, &output_limit(&context));
        }
    }
    if endpoint.url.is_empty() {
        for name in [URL, TOKEN, MODEL, FAST_MODEL]
            .into_iter()
            .chain(MODEL_ALIASES)
            .chain(CLEARED)
        {
            put(name, "");
        }
    } else {
        put(URL, &endpoint.url);
        put(TOKEN, &key);
        if !same_models {
            let fast = if endpoint.fast_model.is_empty() {
                &endpoint.model
            } else {
                &endpoint.fast_model
            };
            put(MODEL, &endpoint.model);
            put(FAST_MODEL, fast);
            for name in MODEL_ALIASES {
                put(name, &endpoint.model);
            }
        }
        for name in CLEARED {
            env.insert(name.to_owned(), json!(""));
        }
    }
    if env.is_empty() {
        settings.shift_remove("env");
    } else {
        settings.insert("env".to_owned(), Value::Object(env));
    }
    let mut text = serde_json::to_string_pretty(&settings).map_err(io::Error::from)?;
    text.push('\n');
    fs::create_dir_all(folder(root, name))?;
    atomic::write(
        &folder(root, name).join("settings.json"),
        text.as_bytes(),
        Access::Private,
    )?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_are_safe_folder_names() {
        assert_eq!(name("  Work account "), Some("Work account".into()));
        assert_eq!(name("personal_2-b"), Some("personal_2-b".into()));
        for bad in [
            "",
            "   ",
            "a/b",
            "a\\b",
            "..",
            "a.b",
            "con",
            "COM1",
            "x:y",
            "née",
            &"a".repeat(41),
        ] {
            assert_eq!(name(bad), None, "{bad}");
        }
        assert!(name(&"a".repeat(40)).is_some());
        assert_eq!(
            validate_name(Some(&json!(5))).unwrap_err().to_string(),
            "Account names use 1 to 40 letters, digits, spaces, hyphens, or underscores."
        );
    }

    #[test]
    fn a_conversation_is_found_in_any_project_of_its_own_folder() {
        let root = std::env::temp_dir().join(format!("tc-accounts-{}", uuid::Uuid::new_v4()));
        let (work, personal) = (folder(&root, "Work"), folder(&root, "Personal"));
        fs::create_dir_all(work.join("projects/C--one")).unwrap();
        fs::create_dir_all(work.join("projects/C--two")).unwrap();
        fs::create_dir_all(&personal).unwrap();
        fs::write(work.join("projects/C--two/saved.jsonl"), "").unwrap();
        assert!(has_conversation(&work, "saved"));
        assert!(!has_conversation(&work, "other"));
        assert!(!has_conversation(&personal, "saved"));
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn accounts_are_the_named_folders() {
        let root = std::env::temp_dir().join(format!("tc-accounts-{}", uuid::Uuid::new_v4()));
        assert_eq!(list(&root).unwrap(), Vec::<String>::new());
        assert_eq!(create(&root, "work").unwrap(), "work");
        assert_eq!(create(&root, "Personal").unwrap(), "Personal");
        assert_eq!(create(&root, "WORK").unwrap(), "work");
        fs::write(root.join("notes"), "").unwrap();
        fs::create_dir_all(root.join("bad.name")).unwrap();
        assert_eq!(list(&root).unwrap(), ["Personal", "work"]);
        assert!(folder(&root, "work").is_dir());
        assert_eq!(signed_in(&root, "work"), None);
        fs::write(
            folder(&root, "work").join(".claude.json"),
            r#"{"oauthAccount":{"emailAddress":"me@example.com"}}"#,
        )
        .unwrap();
        assert_eq!(signed_in(&root, "work").as_deref(), Some("me@example.com"));
        fs::write(folder(&root, "Personal").join(".claude.json"), "not json").unwrap();
        assert_eq!(signed_in(&root, "Personal"), None);
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn endpoints_are_checked_and_normalized() {
        let url = |url: &str| validate_endpoint(&json!({ "url": url })).map(|endpoint| endpoint.url);
        assert_eq!(url(" http://localhost:11434/ ").unwrap(), "http://localhost:11434");
        assert_eq!(url("http://127.0.0.1:4000/v1/").unwrap(), "http://127.0.0.1:4000");
        assert_eq!(url("https://openrouter.ai/api").unwrap(), "https://openrouter.ai/api");
        assert_eq!(url("").unwrap(), "");
        for bad in [
            "localhost:11434",
            "ftp://host",
            "file:///etc",
            "http://me:secret@host",
            "http://host/?key=1",
            "http://host/#a",
            "http://ho st",
            "nope",
        ] {
            assert!(url(bad).is_err(), "{bad}");
        }
        assert!(validate_endpoint(&json!({ "url": "http://h", "key": "a b" })).is_err());
        assert!(validate_endpoint(&json!({ "url": "http://h", "model": "a\nb" })).is_err());
        assert!(validate_endpoint(&json!({ "url": 5 })).is_err());
        assert!(
            validate_endpoint(&json!({ "key": "k" })).is_err(),
            "a key needs an address"
        );
    }

    #[test]
    fn a_context_limit_is_saved_with_an_output_limit_that_fits_it() {
        let check = |context: &str| {
            validate_endpoint(&json!({ "url": "http://h", "model": "m", "contextTokens": context }))
                .map(|endpoint| endpoint.context)
        };
        assert_eq!(check("").unwrap(), None);
        assert_eq!(check(" 65,536 ").unwrap(), Some(65_536));
        assert_eq!(check("32000").unwrap(), Some(32_000));
        for bad in [
            "31999",
            "10000001",
            "-40000",
            "+40000",
            "64k",
            "4e5",
            "40000.5",
            ",",
            "99999999999999999999999",
        ] {
            assert!(check(bad).is_err(), "{bad}");
        }
        assert!(validate_endpoint(&json!({ "url": "http://h", "contextTokens": "65536" })).is_err());
        assert!(validate_endpoint(&json!({ "contextTokens": "65536" })).is_err());

        let root = std::env::temp_dir().join(format!("tc-context-{}", uuid::Uuid::new_v4()));
        create(&root, "Local").unwrap();
        let file = folder(&root, "Local").join("settings.json");
        let env = || -> Value { serde_json::from_slice::<Value>(&fs::read(&file).unwrap()).unwrap()["env"].clone() };
        let set = |context: &str| {
            let value = json!({ "url": "http://h", "model": "m", "contextTokens": context });
            set_endpoint(&root, "Local", &validate_endpoint(&value).unwrap()).unwrap();
        };
        set("32768");
        assert_eq!((&env()[CONTEXT], &env()[OUTPUT]), (&json!("32768"), &json!("8192")));
        assert_eq!(endpoint(&root, "Local").unwrap()["contextTokens"], "32768");
        set("200000");
        assert_eq!((&env()[CONTEXT], &env()[OUTPUT]), (&json!("200000"), &Value::Null));
        set("");
        assert_eq!((&env()[CONTEXT], &env()[OUTPUT]), (&Value::Null, &Value::Null));

        // An output limit set by hand stays.
        let mut value: Value = serde_json::from_slice(&fs::read(&file).unwrap()).unwrap();
        value["env"][OUTPUT] = json!("5000");
        fs::write(&file, value.to_string()).unwrap();
        set("65536");
        assert_eq!((&env()[CONTEXT], &env()[OUTPUT]), (&json!("65536"), &json!("5000")));
        set_endpoint(&root, "Local", &Endpoint::default()).unwrap();
        assert_eq!(env(), json!({ OUTPUT: "5000" }));
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn an_endpoint_lives_in_the_accounts_settings_and_leaves_the_rest_alone() {
        let root = std::env::temp_dir().join(format!("tc-endpoints-{}", uuid::Uuid::new_v4()));
        create(&root, "Local").unwrap();
        let file = folder(&root, "Local").join("settings.json");
        let read = || -> Value { serde_json::from_slice(&fs::read(&file).unwrap()).unwrap() };
        let set = |value: Value| set_endpoint(&root, "Local", &validate_endpoint(&value).unwrap());
        set(json!({})).unwrap();
        assert!(!file.exists(), "no endpoint writes nothing");
        assert_eq!(endpoint(&root, "Local"), None);

        let original = json!({ "theme": "dark", "env": { "MINE": "1" } });
        fs::write(&file, original.to_string()).unwrap();
        // Without a key, a placeholder keeps the Claude sign-in from being sent to the endpoint.
        set(json!({ "url": "http://localhost:11434", "model": "qwen" })).unwrap();
        let env = read()["env"].clone();
        assert_eq!(read()["theme"], "dark");
        assert_eq!(env["MINE"], "1");
        assert_eq!(env[URL], "http://localhost:11434");
        assert_eq!(env[TOKEN], NO_KEY);
        for name in [MODEL, FAST_MODEL].into_iter().chain(MODEL_ALIASES) {
            assert_eq!(env[name], "qwen", "{name}");
        }
        for name in CLEARED {
            assert_eq!(env[name], "", "{name}");
        }
        assert_eq!(
            endpoint(&root, "Local").unwrap(),
            json!({ "url": "http://localhost:11434", "model": "qwen", "fastModel": "", "contextTokens": "", "hasKey": false })
        );

        // A saved key stays with its address and is never reported.
        set(json!({ "url": "https://a.example", "key": "secret", "model": "big", "fastModel": "small" })).unwrap();
        set(json!({ "url": "https://a.example", "model": "bigger", "fastModel": "small" })).unwrap();
        assert_eq!(read()["env"][TOKEN], "secret");
        assert_eq!(read()["env"][FAST_MODEL], "small");
        let key = |value: Value| request_key(&root, "Local", &validate_endpoint(&value).unwrap());
        assert_eq!(
            key(json!({ "url": "https://a.example/v1/" })).as_deref(),
            Some("secret")
        );
        assert_eq!(
            key(json!({ "url": "https://a.example", "key": "new" })).as_deref(),
            Some("new")
        );
        assert_eq!(
            key(json!({ "url": "https://b.example" })),
            None,
            "a saved key stays with its address"
        );
        assert_eq!(
            endpoint(&root, "Local").unwrap(),
            json!({ "url": "https://a.example", "model": "bigger", "fastModel": "small", "contextTokens": "", "hasKey": true })
        );
        set(json!({ "url": "https://b.example", "model": "bigger" })).unwrap();
        assert_eq!(read()["env"][TOKEN], NO_KEY);
        let same = validate_endpoint(&json!({ "url": "https://b.example" })).unwrap();
        assert_eq!(request_key(&root, "Local", &same), None, "the placeholder is not a key");

        set(json!({})).unwrap();
        assert_eq!(read(), original);

        fs::write(&file, "{ broken").unwrap();
        assert_eq!(endpoint(&root, "Local"), None);
        assert!(set(json!({ "url": "http://localhost:1234" })).is_err());
        assert_eq!(fs::read_to_string(&file).unwrap(), "{ broken");
        fs::remove_dir_all(&root).unwrap();
    }
}
