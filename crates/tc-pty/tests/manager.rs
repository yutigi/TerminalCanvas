//! The terminal-manager tests from `tests/terminal-manager.test.cjs`, on a fake backend.
//!
//! Three JavaScript tests fed real folders through Windows `file://` decoding and were skipped off
//! Windows. These ports report the folders with OSC 9;9, which carries a plain path, so they run on
//! every OS.

use std::collections::BTreeMap;
use std::io;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde_json::{Value, json};
use tc_core::Platform;
use tc_core::workspace::create_card;
use tc_pty::integration::Integration;
use tc_pty::manager::{
    Backend, Config, DirectoryChoice, DirectoryRequest, EventSink, ExitStatus, Integrations, Process, SessionEvent,
    SessionKey, SpawnRequest, TerminalManager,
};

#[derive(Default)]
struct ProcessState {
    key: Option<SessionKey>,
    pid: u32,
    writes: Vec<String>,
    sizes: Vec<(u16, u16)>,
    pauses: u32,
    resumes: u32,
    acknowledged: usize,
    killed: bool,
    dropped: bool,
    fail_writes: bool,
}

struct Watcher {
    pid: u32,
    key: SessionKey,
    disposed: Arc<Mutex<bool>>,
}

#[derive(Default)]
struct BackendState {
    launches: Vec<SpawnRequest>,
    processes: Vec<Arc<Mutex<ProcessState>>>,
    watchers: Vec<Watcher>,
    fail_writes: bool,
}

struct FakeBackend(Arc<Mutex<BackendState>>);
struct FakeProcess(Arc<Mutex<ProcessState>>);
struct WatchGuard(Arc<Mutex<bool>>);

impl Drop for WatchGuard {
    fn drop(&mut self) {
        *self.0.lock().unwrap() = true;
    }
}

impl Backend for FakeBackend {
    fn spawn(&mut self, request: &SpawnRequest, key: SessionKey, _events: EventSink) -> io::Result<Box<dyn Process>> {
        let mut state = self.0.lock().unwrap();
        state.launches.push(request.clone());
        let process = Arc::new(Mutex::new(ProcessState {
            key: Some(key),
            pid: 100 + state.processes.len() as u32,
            fail_writes: state.fail_writes,
            ..ProcessState::default()
        }));
        state.processes.push(Arc::clone(&process));
        Ok(Box::new(FakeProcess(process)))
    }

    fn watch_directory(&mut self, pid: u32, _platform: Platform, key: SessionKey, _events: EventSink) -> Box<dyn Send> {
        let disposed = Arc::new(Mutex::new(false));
        self.0.lock().unwrap().watchers.push(Watcher {
            pid,
            key,
            disposed: Arc::clone(&disposed),
        });
        Box::new(WatchGuard(disposed))
    }
}

impl Process for FakeProcess {
    fn pid(&self) -> Option<u32> {
        Some(self.0.lock().unwrap().pid)
    }
    fn write(&mut self, data: &str) -> io::Result<()> {
        let mut state = self.0.lock().unwrap();
        if state.fail_writes {
            return Err(io::Error::other("write failed"));
        }
        state.writes.push(data.to_owned());
        Ok(())
    }
    fn resize(&mut self, cols: u16, rows: u16) -> io::Result<()> {
        self.0.lock().unwrap().sizes.push((cols, rows));
        Ok(())
    }
    fn pause(&mut self) {
        self.0.lock().unwrap().pauses += 1;
    }
    fn resume(&mut self) {
        self.0.lock().unwrap().resumes += 1;
    }
    fn acknowledge(&mut self, units: usize) {
        self.0.lock().unwrap().acknowledged += units;
    }
    fn kill(&mut self) {
        self.0.lock().unwrap().killed = true;
    }
}

impl Drop for FakeProcess {
    fn drop(&mut self) {
        self.0.lock().unwrap().dropped = true;
    }
}

struct Harness {
    manager: TerminalManager,
    state: Arc<Mutex<BackendState>>,
    events: Vec<Value>,
}

fn cwd() -> String {
    std::env::current_dir().unwrap().to_string_lossy().into_owned()
}

fn config(platform: Platform, env: &[(&str, &str)]) -> Config {
    Config {
        platform,
        env: env
            .iter()
            .map(|(k, v)| ((*k).to_owned(), (*v).to_owned()))
            .collect::<BTreeMap<_, _>>(),
        home: cwd(),
        hostname: "TC-Host".into(),
        process_cwd: cwd(),
        claude_accounts: None,
        current_path: None,
    }
}

const WINDOWS_ENV: &[(&str, &str)] = &[
    ("SystemRoot", "C:\\Windows"),
    ("ComSpec", "cmd.exe"),
    ("ELECTRON_RUN_AS_NODE", "1"),
    ("SAMPLE", "yes"),
];

fn harness_with(config: Config, integrations: Option<Integrations>) -> Harness {
    let state = Arc::new(Mutex::new(BackendState::default()));
    let sink: EventSink = Arc::new(|_, _| {});
    let manager = TerminalManager::new(config, Box::new(FakeBackend(Arc::clone(&state))), integrations, sink);
    Harness {
        manager,
        state,
        events: Vec::new(),
    }
}

fn harness() -> Harness {
    harness_with(config(Platform::Windows, WINDOWS_ENV), None)
}

impl Harness {
    fn process(&self, index: usize) -> Arc<Mutex<ProcessState>> {
        Arc::clone(&self.state.lock().unwrap().processes[index])
    }
    fn key(&self, index: usize) -> SessionKey {
        self.process(index).lock().unwrap().key.clone().unwrap()
    }
    fn launch(&self, index: usize) -> SpawnRequest {
        self.state.lock().unwrap().launches[index].clone()
    }
    fn launches(&self) -> usize {
        self.state.lock().unwrap().launches.len()
    }
    fn writes(&self, index: usize) -> Vec<String> {
        self.process(index).lock().unwrap().writes.clone()
    }
    fn data(&mut self, index: usize, text: &str) {
        let key = self.key(index);
        self.manager.handle(key, SessionEvent::Output(text.to_owned()));
    }
    fn exit(&mut self, index: usize, code: i64) {
        let key = self.key(index);
        self.manager
            .handle(key, SessionEvent::Exit(ExitStatus { code, signal: None }));
    }
    fn events(&mut self) -> &[Value] {
        for event in self.manager.take_events() {
            self.events.push(serde_json::to_value(event).unwrap());
        }
        &self.events
    }
    fn of_type(&mut self, kind: &str) -> Vec<Value> {
        self.events()
            .iter()
            .filter(|event| event["type"] == kind)
            .cloned()
            .collect()
    }
    fn start(&mut self, card: &Value) -> tc_core::Result<tc_pty::Started> {
        self.manager.start(card, None, None, None)
    }
    fn start_mode(&mut self, card: &Value, mode: &str) -> tc_core::Result<tc_pty::Started> {
        self.manager
            .start(card, Some(&json!(80)), Some(&json!(24)), Some(&json!(mode)))
    }
    fn directory(&mut self, card: &Value) -> DirectoryChoice {
        match self.manager.directory(card).unwrap() {
            DirectoryRequest::Ready(choice) => choice,
            DirectoryRequest::Lookup(lookup) => {
                let current = tc_pty::cwd::process_directory(lookup.pid, lookup.platform);
                self.manager.finish_directory(lookup, current)
            }
        }
    }
    fn snapshot(&mut self, id: &str) -> Value {
        let metadata = self.manager.snapshot().get(id).cloned().unwrap();
        json!({ "cwd": metadata.cwd, "session": metadata.session })
    }
}

fn card(options: Value) -> Value {
    serde_json::to_value(create_card(&options).unwrap()).unwrap()
}

#[test]
fn title_context_is_bound_to_the_current_launch_session_and_process_generation() {
    let mut h = harness();
    let card = card(json!({ "cwd": cwd() }));
    let id = card["id"].as_str().unwrap();
    h.start(&card).unwrap();
    assert!(h.manager.name_request(id).is_none());
    let launch = json!({"type":"launch","provider":"claude","token":"abcdef01-1234-4321-9876-123456789abc",
        "sessionId":"12345678-1234-4321-9876-123456789abc","cwd":cwd()});
    h.data(0, &osc(&launch));
    let first = h.manager.name_request(id).unwrap();
    assert_eq!(first.session.session_id, "12345678-1234-4321-9876-123456789abc");
    h.data(0, &osc(&json!({"type":"end","token":launch["token"],"exitCode":0})));
    assert!(h.manager.name_request(id).is_none());
    h.data(
        0,
        &osc(&json!({"type":"launch","provider":"claude","token":"abcdef02-1234-4321-9876-123456789abc","cwd":cwd()})),
    );
    assert!(
        h.manager.name_request(id).is_none(),
        "a new launch must not inherit the previous session name"
    );
    h.manager.stop(id);
    h.start(&card).unwrap();
    h.data(0, &osc(&launch));
    assert!(
        h.manager.name_request(id).is_none(),
        "late output from the old process is ignored"
    );
    h.data(1, &osc(&launch));
    let second = h.manager.name_request(id).unwrap();
    assert_ne!(first.key, second.key);
}

fn id(card: &Value) -> &str {
    card["id"].as_str().unwrap()
}

fn this_file() -> String {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("tests/manager.rs")
        .to_string_lossy()
        .into_owned()
}

const SAVED_ID: &str = "12345678-1234-4321-9876-123456789abc";

fn saved_session(provider: &str) -> Value {
    json!({ "provider": provider, "sessionId": SAVED_ID, "cwd": cwd() })
}

fn with_session(mut card: Value, session: Value) -> Value {
    card["session"] = session;
    card
}

fn metadata_event(event: Value) -> String {
    use base64::Engine;
    format!(
        "\x1b]633;TC;{}\x07",
        base64::engine::general_purpose::STANDARD.encode(event.to_string())
    )
}

#[test]
fn pointer_lifecycle_reports_are_bound_to_the_current_conversation_and_process_generation() {
    let mut h = harness();
    let c = card(json!({ "cwd": cwd() }));
    h.start(&c).unwrap();
    let launch = |session: &str| {
        metadata_event(
            json!({ "type":"launch", "provider":"claude", "token":SAVED_ID, "sessionId":session, "cwd":cwd() }),
        )
    };
    h.data(0, &launch(SAVED_ID));
    let mut report = tc_core::pointers::Report {
        kind: "stop".into(),
        provider: "claude".into(),
        token: SAVED_ID.into(),
        session_id: SAVED_ID.into(),
        message: String::new(),
        name: String::new(),
        exit_code: None,
        stop_hook_active: false,
        expires: tc_core::pointers::now_ms() + 2000,
    };
    let key = h.key(0);
    assert!(h.manager.pointer_report_current(id(&c), key.generation, &report));
    let next = "87654321-4321-4321-9876-123456789abc";
    h.data(0, &launch(next));
    assert!(
        !h.manager.pointer_report_current(id(&c), key.generation, &report),
        "old conversation within the same CLI process"
    );
    report.session_id = next.into();
    assert!(h.manager.pointer_report_current(id(&c), key.generation, &report));
    assert!(!h.manager.pointer_report_current(id(&c), key.generation + 1, &report));
    h.manager.stop(id(&c));
    assert!(!h.manager.pointer_report_current(id(&c), key.generation, &report));
}

fn osc(event: &Value) -> String {
    metadata_event(event.clone())
}

fn arg_after<'a>(args: &'a [String], flag: &str) -> Option<&'a str> {
    args.iter()
        .position(|arg| arg == flag)
        .and_then(|index| args.get(index + 1))
        .map(String::as_str)
}

#[test]
fn does_not_launch_until_started_and_sends_the_command_once() {
    let mut h = harness();
    let card = card(json!({ "profile": "codex" }));
    assert_eq!(h.launches(), 0);
    h.manager
        .start(&card, Some(&json!(100)), Some(&json!(30)), None)
        .unwrap();
    assert_eq!(h.writes(0), ["codex\r"]);
    let launch = h.launch(0);
    assert_eq!(
        launch.shell,
        "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe"
    );
    assert_eq!(
        launch.args[..5],
        [
            "-NoLogo",
            "-NoExit",
            "-ExecutionPolicy",
            "RemoteSigned",
            "-EncodedCommand"
        ]
    );
    assert_eq!(launch.env.get("ELECTRON_RUN_AS_NODE"), None);
    assert_eq!(launch.env["SAMPLE"], "yes");
    assert_eq!(launch.env["TERM"], "xterm-256color");
    assert_eq!(launch.env["COLORTERM"], "truecolor");
    assert_eq!(launch.env["TERMINAL_CANVAS"], "1");
    assert_eq!((launch.cols, launch.rows), (100, 30));
    assert_eq!(launch.cwd, cwd());
}

#[test]
fn a_card_with_a_claude_account_runs_with_that_accounts_folder() {
    let root = std::env::temp_dir().join(format!("tc-manager-accounts-{}", uuid::Uuid::new_v4()));
    let mut config = config(
        Platform::Windows,
        &[("SystemRoot", r"C:\Windows"), ("claude_config_dir", r"C:\inherited")],
    );
    config.claude_accounts = Some(root.clone());
    let mut h = harness_with(config, None);
    let mut work = card(json!({ "profile": "claude" }));
    work["claudeAccount"] = json!("Work");
    h.start(&work).unwrap();
    let env = h.launch(0).env;
    let folder = root.join("Work");
    assert_eq!(env["CLAUDE_CONFIG_DIR"], folder.to_string_lossy());
    assert_eq!(
        env.get("claude_config_dir"),
        None,
        "an inherited setting in any case is replaced"
    );
    assert!(folder.is_dir(), "the account folder is created on first use");
    // Without an account, the shell keeps the inherited setting.
    h.start(&card(json!({ "profile": "claude" }))).unwrap();
    assert_eq!(h.launch(1).env["claude_config_dir"], r"C:\inherited");
    assert_eq!(h.launch(1).env.get("CLAUDE_CONFIG_DIR"), None);
    std::fs::remove_dir_all(&root).unwrap();
}

#[test]
fn a_conversation_of_another_account_is_not_resumed_until_the_card_changes_back() {
    let root = std::env::temp_dir().join(format!("tc-manager-accounts-{}", uuid::Uuid::new_v4()));
    let default = root.join("default");
    let accounts = root.join("accounts");
    let hold = |folder: &Path, session: &str| {
        let project = folder.join("projects").join("project");
        std::fs::create_dir_all(&project).unwrap();
        std::fs::write(project.join(format!("{session}.jsonl")), "").unwrap();
    };
    let mut config = config(
        Platform::Windows,
        &[
            ("SystemRoot", r"C:\Windows"),
            ("CLAUDE_CONFIG_DIR", &default.to_string_lossy()),
        ],
    );
    config.claude_accounts = Some(accounts.clone());
    let mut h = harness_with(config, None);
    let resume = |h: &mut Harness, account: Option<&str>, provider: &str| {
        let mut card = with_session(card(json!({ "command": "echo do-not-rerun" })), saved_session(provider));
        if let Some(account) = account {
            card["claudeAccount"] = json!(account);
        }
        let index = h.launches();
        let started = h.start_mode(&card, "resume").unwrap();
        // The ID stays either way, so changing the account back can resume the conversation.
        assert_eq!(
            serde_json::to_value(started).unwrap()["session"],
            saved_session(provider)
        );
        assert_eq!(h.launch(index).cwd, cwd());
        let notice = h.of_type("error").pop().map(|event| event["message"].to_string());
        h.events.clear();
        (h.writes(index), notice)
    };
    let resumed = (vec![format!("claude --resume {SAVED_ID}\r")], None);

    // A conversation no known account holds is left for Claude Code to look up.
    assert_eq!(resume(&mut h, Some("Work"), "claude"), resumed);

    hold(&default, SAVED_ID);
    let (writes, notice) = resume(&mut h, Some("Work"), "claude");
    assert!(writes.is_empty(), "{writes:?}");
    assert!(notice.unwrap().contains("belongs to the default Claude sign-in"));
    assert_eq!(resume(&mut h, None, "claude"), resumed, "changing back resumes it");
    assert_eq!(
        resume(&mut h, Some("Work"), "codex").0,
        [format!("codex resume {SAVED_ID}\r")],
        "Claude accounts do not affect Codex"
    );

    std::fs::remove_dir_all(&default).unwrap();
    hold(&accounts.join("Work"), SAVED_ID);
    assert_eq!(resume(&mut h, Some("Work"), "claude"), resumed);
    let (writes, notice) = resume(&mut h, None, "claude");
    assert!(writes.is_empty(), "{writes:?}");
    assert!(notice.unwrap().contains("Work"));
    h.manager.stop_all();
    std::fs::remove_dir_all(&root).unwrap();
}

#[test]
fn shell_initialization_runs_before_a_saved_ai_command_or_resume() {
    let integrations: Integrations = Box::new(|_, _| {
        Ok(Some(Integration::new(
            Some(vec!["--login".into(), "-i".into()]),
            Some("source '/integration.bash'".into()),
            std::env::temp_dir().join("tc-unused-session.json"),
            Vec::new(),
        )))
    });
    let mut h = harness_with(config(Platform::Linux, &[("SHELL", "/bin/bash")]), Some(integrations));
    h.start(&card(json!({ "profile": "codex" }))).unwrap();
    assert_eq!(h.launch(0).args, ["--login", "-i"]);
    assert_eq!(h.writes(0), ["source '/integration.bash'\r", "codex\r"]);
    let resumable = with_session(
        card(json!({})),
        json!({ "provider": "codex", "sessionId": SAVED_ID, "cwd": cwd() }),
    );
    h.start_mode(&resumable, "resume").unwrap();
    assert_eq!(
        h.writes(1),
        [
            "source '/integration.bash'\r".to_owned(),
            format!("codex resume {SAVED_ID}\r")
        ]
    );
    h.manager.stop_all();
}

#[test]
fn a_terminal_whose_integration_cannot_be_prepared_starts_without_it_and_says_why() {
    // The app may itself run in a Terminal Canvas terminal; that terminal's variables must not leak.
    // Windows matches names case-insensitively, so other spellings must not leak either.
    let inherited = [
        ("TC_HOOK", "C:\\outer\\tc-hook.exe"),
        ("TC_LAUNCH_DIR", "C:\\outer\\tc-launch"),
        ("TC_SESSION_FILE", "C:\\outer\\session.json"),
        ("TC_LAUNCH_TOKEN", SAVED_ID),
        ("Tc_Hook", "C:\\outer\\tc-hook.exe"),
        ("tc_launch_dir", "C:\\outer\\tc-launch"),
        ("TC_CARD_ID", "outer-card"),
        ("Tc_Card_Id", "outer-card"),
        ("terminal_canvas", "1"),
    ];
    let env: Vec<_> = WINDOWS_ENV.iter().copied().chain(inherited).collect();
    // Fails twice, works once, then fails again.
    let mut calls = 0;
    let integrations: Integrations = Box::new(move |_, _| {
        calls += 1;
        if calls == 3 {
            return Ok(Some(Integration::new(
                None,
                None,
                std::env::temp_dir().join("tc-unused-session.json"),
                Vec::new(),
            )));
        }
        Err(io::Error::new(
            io::ErrorKind::PermissionDenied,
            "C:\\Users\\me\\AppData\\Local\\Temp\\tc-launch-1: Access is denied.",
        ))
    });
    let mut h = harness_with(config(Platform::Windows, &env), Some(integrations));
    let [second, third, fourth] = [(); 3].map(|()| card(json!({})));
    let card = card(json!({ "profile": "codex" }));
    h.start(&card).expect("the terminal still starts");
    assert_eq!(h.manager.integrated(id(&card)), Some(false));
    let launch = h.launch(0);
    assert_eq!(
        launch.args[..5],
        [
            "-NoLogo",
            "-NoExit",
            "-ExecutionPolicy",
            "RemoteSigned",
            "-EncodedCommand"
        ],
        "the plain PowerShell bootstrap runs instead"
    );
    let ours = |env: &BTreeMap<String, String>| -> Vec<(String, String)> {
        env.iter()
            .filter(|(key, _)| {
                let key = key.to_ascii_uppercase();
                key.starts_with("TC_") || key == "TERMINAL_CANVAS"
            })
            .map(|(key, value)| (key.clone(), value.clone()))
            .collect()
    };
    assert_eq!(
        ours(&launch.env),
        [
            ("TC_CARD_ID".to_owned(), id(&card).to_owned()),
            ("TERMINAL_CANVAS".to_owned(), "1".to_owned())
        ],
        "only this terminal's own values remain"
    );
    assert_eq!(h.writes(0), ["codex\r"]);
    let errors = h.of_type("error");
    assert_eq!(errors.len(), 1, "{errors:?}");
    assert_eq!(errors[0]["id"], id(&card));
    let message = errors[0]["message"].as_str().unwrap();
    assert!(
        message.starts_with("This terminal started without Terminal Canvas integration (C:\\Users\\me\\AppData\\Local\\Temp\\tc-launch-1: Access is denied.)"),
        "{message}"
    );
    assert!(message.contains("cannot open terminals on the canvas"), "{message}");
    assert!(
        message.contains("Make that location writable, then restart the terminal."),
        "{message}"
    );

    // A folder that stays broken fails every start; one notice covers them until a start works.
    h.start(&second).unwrap();
    assert_eq!(h.of_type("error").len(), 1, "no repeated notice");
    h.start(&third).unwrap();
    assert_eq!(h.manager.integrated(id(&third)), Some(true));
    h.start(&fourth).unwrap();
    let errors = h.of_type("error");
    assert_eq!(errors.len(), 2, "a new failure after a working start is reported");
    assert_eq!(errors[1]["id"], id(&fourth));
    assert_eq!(h.manager.integrated("not-running"), None);
    h.manager.stop_all();

    // Without any integration (no tc-hook), inherited variables are dropped as well, silently: the
    // app reports a missing hook once, when it starts.
    let mut h = harness_with(config(Platform::Windows, &env), None);
    h.start(&card).unwrap();
    assert_eq!(ours(&h.launch(0).env).len(), 2, "{:?}", h.launch(0).env);
    assert!(h.of_type("error").is_empty());
    h.manager.stop_all();

    // Elsewhere names are case-sensitive: `tc_hook` is another variable, and is kept.
    let unix = [
        ("SHELL", "/bin/bash"),
        ("TC_HOOK", "/outer/tc-hook"),
        ("tc_hook", "kept"),
    ];
    let mut h = harness_with(config(Platform::Linux, &unix), None);
    h.start(&card).unwrap();
    assert_eq!(h.launch(0).env.get("TC_HOOK"), None);
    assert_eq!(h.launch(0).env["tc_hook"], "kept");
    h.manager.stop_all();
}

#[test]
fn integration_warnings_say_how_to_fix_the_cause() {
    let warning = |kind: io::ErrorKind| {
        let integrations: Integrations = Box::new(move |_, _| {
            Err(io::Error::new(
                kind,
                "C:\\Users\\me\\AppData\\Local\\Temp\\tc-launch-1: failed",
            ))
        });
        let mut h = harness_with(config(Platform::Windows, WINDOWS_ENV), Some(integrations));
        h.start(&card(json!({}))).unwrap();
        let message = h.of_type("error")[0]["message"].as_str().unwrap().to_owned();
        h.manager.stop_all();
        message
    };
    assert!(warning(io::ErrorKind::PermissionDenied).contains("Make that location writable"));
    assert!(warning(io::ErrorKind::NotFound).contains("Make sure that folder exists"));
    assert!(warning(io::ErrorKind::StorageFull).contains("Free some disk space"));
    let other = warning(io::ErrorKind::InvalidData);
    assert!(other.contains("Fix the problem with that location"), "{other}");
    assert!(!other.contains("writable"), "{other}");
}

#[test]
fn uses_windows_powershell_from_system_root() {
    let mut h = harness_with(
        config(
            Platform::Windows,
            &[("SystemRoot", "D:\\Windows"), ("ComSpec", "cmd.exe")],
        ),
        None,
    );
    let started = h.start(&card(json!({}))).unwrap();
    assert_eq!(
        started.shell,
        "D:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe"
    );
    assert_eq!(h.launch(0).shell, started.shell);
    assert_eq!(
        h.launch(0).args[..5],
        [
            "-NoLogo",
            "-NoExit",
            "-ExecutionPolicy",
            "RemoteSigned",
            "-EncodedCommand"
        ]
    );
    assert!(h.writes(0).is_empty());
}

#[test]
fn falls_back_to_the_standard_powershell_path_without_system_root() {
    let mut h = harness_with(config(Platform::Windows, &[]), None);
    assert_eq!(
        h.start(&card(json!({}))).unwrap().shell,
        "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe"
    );
}

#[test]
fn powershell_cards_and_launchers_allow_local_scripts() {
    for command in ["", "powershell", "pwsh.exe"] {
        let mut h = harness();
        h.start(&card(json!({ "command": command }))).unwrap();
        assert_eq!(
            arg_after(&h.launch(0).args, "-ExecutionPolicy"),
            Some("RemoteSigned"),
            "{command}"
        );
    }
    let mut h = harness();
    h.start(&card(json!({ "command": "cmd.exe" }))).unwrap();
    assert!(!h.launch(0).args.iter().any(|arg| arg == "-ExecutionPolicy"));
}

#[test]
fn keeps_the_login_shell_and_bash_fallback_elsewhere() {
    for env in [&[("SHELL", "/bin/zsh")][..], &[][..], &[("SHELL", "")][..]] {
        let mut h = harness_with(config(Platform::Linux, env), None);
        let expected = env
            .first()
            .map(|(_, shell)| *shell)
            .filter(|shell| !shell.is_empty())
            .unwrap_or("/bin/bash");
        assert_eq!(h.start(&card(json!({}))).unwrap().shell, expected);
        assert_eq!(h.launch(0).args, ["-l"]);
    }
}

#[test]
fn routes_input_and_resize_to_the_right_pty() {
    let mut h = harness();
    let (a, b) = (card(json!({})), card(json!({})));
    h.start(&a).unwrap();
    h.start(&b).unwrap();
    h.manager.write(id(&b), "hello").unwrap();
    h.manager.resize(id(&a), &json!(120), &json!(40)).unwrap();
    h.data(0, "first");
    h.data(1, "second");
    assert!(h.writes(0).is_empty());
    assert_eq!(h.writes(1), ["hello"]);
    assert_eq!(h.process(0).lock().unwrap().sizes, [(120, 40)]);
    let ids: Vec<Value> = h.of_type("data").iter().map(|event| event["id"].clone()).collect();
    assert_eq!(ids, [a["id"].clone(), b["id"].clone()]);
}

#[test]
fn backpressure_pauses_at_the_high_watermark_and_resumes_after_acknowledgment() {
    let mut h = harness();
    let card = card(json!({}));
    h.start(&card).unwrap();
    h.data(0, &"a".repeat(260_000));
    h.data(0, "more");
    assert_eq!(h.process(0).lock().unwrap().pauses, 1);
    h.manager.acknowledge(id(&card), &json!(250_000));
    assert_eq!(h.process(0).lock().unwrap().resumes, 1);
    for ignored in [json!(-10), json!(1.5), json!("10"), json!(2_000_000)] {
        h.manager.acknowledge(id(&card), &ignored);
    }
    assert_eq!(h.manager.pending_output(id(&card)), Some(10_004));
    assert_eq!(
        h.process(0).lock().unwrap().acknowledged,
        250_000,
        "valid acknowledgments reach the process"
    );
}

#[test]
fn an_unexpected_exit_recovers_without_replaying_the_command_or_looping_on_failure() {
    let mut h = harness();
    let card = with_session(card(json!({ "command": "echo RUN_ONCE" })), saved_session("codex"));
    h.start(&card).unwrap();
    h.manager.resize(id(&card), &json!(100), &json!(30)).unwrap();
    h.exit(0, 0);
    assert_eq!(h.manager.running(), 1);
    assert!(h.process(0).lock().unwrap().dropped);
    assert_eq!((h.launch(1).cols, h.launch(1).rows), (100, 30));
    assert!(h.process(1).lock().unwrap().writes.is_empty());
    assert_eq!(h.snapshot(id(&card))["session"], saved_session("codex"));
    h.data(0, "stale");
    h.exit(0, 1);
    assert_eq!(h.manager.running(), 1);
    h.exit(1, 7);
    assert_eq!(h.manager.running(), 0);
    let others: Vec<Value> = h
        .events()
        .iter()
        .filter(|event| event["type"] != "metadata")
        .cloned()
        .collect();
    assert_eq!(
        others,
        [
            json!({ "type": "recovered", "id": card["id"], "exitCode": 0 }),
            json!({ "type": "exit", "id": card["id"], "exitCode": 7 }),
        ]
    );
}

#[test]
fn stop_and_stop_all_kill_each_child() {
    let mut h = harness();
    let (a, b) = (card(json!({})), card(json!({})));
    h.start(&a).unwrap();
    h.start(&b).unwrap();
    h.manager.stop(id(&a));
    h.manager.stop(id(&a));
    h.manager.stop_all();
    assert_eq!(h.manager.running(), 0);
    assert!((0..2).all(|index| h.process(index).lock().unwrap().killed));
    assert_eq!(h.manager.stopping(), 2);
}

#[test]
fn rejects_duplicate_starts_bad_dimensions_large_input_and_missing_folders() {
    let mut h = harness();
    let card = card(json!({}));
    h.start(&card).unwrap();
    let message = |result: tc_core::Result<tc_pty::Started>| result.unwrap_err().to_string();
    assert!(message(h.start(&card)).contains("already running"));
    assert!(
        h.manager
            .resize(id(&card), &json!(0), &json!(12))
            .unwrap_err()
            .to_string()
            .contains("dimensions")
    );
    let other = self::card(json!({}));
    assert!(message(h.manager.start(&other, Some(&json!(80.5)), Some(&json!(24)), None)).contains("dimensions"));
    assert!(
        message(
            h.manager
                .start(&other, Some(&json!(80)), Some(&json!(24)), Some(&Value::Null))
        )
        .contains("start mode")
    );
    assert_eq!(
        h.manager.write(id(&card), &"a".repeat(65_537)).unwrap_err().to_string(),
        "Input exceeds 64 KB."
    );
    h.manager.write(id(&card), &"🚀".repeat(32_768)).unwrap();
    assert!(
        h.manager.write(id(&card), &"🚀".repeat(32_769)).is_err(),
        "the limit counts UTF-16 units"
    );
    assert!(message(h.start(&self::card(json!({ "cwd": this_file() })))).contains("folder"));
}

#[test]
fn more_than_24_terminals_can_run_and_stop() {
    let mut h = harness();
    for _ in 0..32 {
        h.start(&card(json!({}))).unwrap();
    }
    assert_eq!(h.manager.running(), 32);
    assert_eq!(h.launches(), 32);
    h.manager.stop_all();
    assert_eq!(h.manager.running(), 0);
    assert!(
        h.state
            .lock()
            .unwrap()
            .processes
            .iter()
            .all(|process| process.lock().unwrap().killed)
    );
}

#[test]
fn failed_launch_commands_kill_the_new_terminal() {
    let mut h = harness();
    h.state.lock().unwrap().fail_writes = true;
    assert_eq!(
        h.start(&card(json!({ "command": "echo hi" }))).unwrap_err().to_string(),
        "write failed"
    );
    assert_eq!(h.manager.running(), 0);
    assert!(h.process(0).lock().unwrap().killed);
}

#[test]
fn resume_uses_only_the_saved_provider_id_and_folder() {
    for provider in ["codex", "claude"] {
        let mut h = harness();
        let card = with_session(card(json!({ "command": "echo do-not-rerun" })), saved_session(provider));
        h.start_mode(&card, "resume").unwrap();
        assert_eq!(h.launch(0).cwd, cwd());
        let expected = if provider == "codex" {
            "codex resume "
        } else {
            "claude --resume "
        };
        assert_eq!(h.writes(0), [format!("{expected}{SAVED_ID}\r")]);
        h.manager.stop_all();
    }
}

#[test]
fn fresh_shells_never_rerun_a_command_and_fall_back_from_a_missing_folder() {
    let mut h = harness();
    let card = with_session(
        card(json!({ "cwd": this_file(), "command": "claude" })),
        saved_session("codex"),
    );
    h.start_mode(&card, "fresh").unwrap();
    assert!(h.writes(0).is_empty());
    assert_eq!(h.launch(0).cwd, cwd());
    assert_eq!(h.snapshot(id(&card))["session"], saved_session("codex"));
    h.manager.stop_all();
}

#[test]
fn missing_or_unavailable_saved_sessions_keep_the_id_for_retry() {
    let mut h = harness();
    let error = h.start_mode(&card(json!({})), "resume").unwrap_err().to_string();
    assert!(error.contains("No valid saved session"), "{error}");
    let mut session = saved_session("codex");
    session["cwd"] = json!(this_file());
    let error = h
        .start_mode(&with_session(card(json!({})), session), "resume")
        .unwrap_err()
        .to_string();
    assert!(error.contains("unavailable"), "{error}");
    assert_eq!(h.launches(), 0);
}

#[test]
fn manual_launches_keep_ids_and_folders_separate_and_failed_resume_keeps_metadata() {
    let mut h = harness();
    let a = with_session(card(json!({})), saved_session("codex"));
    let b = card(json!({}));
    h.start_mode(&a, "resume").unwrap();
    h.start(&b).unwrap();
    let token = "87654321-4321-4321-9876-123456789abc";
    h.data(
        0,
        &metadata_event(json!({ "type": "launch", "token": token, "provider": "codex", "cwd": cwd() })),
    );
    h.data(
        0,
        &metadata_event(json!({ "type": "end", "token": token, "exitCode": 1 })),
    );
    assert_eq!(h.snapshot(id(&a))["session"], saved_session("codex"));
    assert_eq!(h.of_type("error").len(), 1);
    h.data(
        1,
        &metadata_event(
            json!({ "type": "launch", "token": token, "provider": "claude", "cwd": "/other", "sessionId": token }),
        ),
    );
    assert_eq!(h.snapshot(id(&b))["session"]["provider"], "claude");
    assert_eq!(h.snapshot(id(&b))["session"]["cwd"], "/other");
    assert_eq!(h.snapshot(id(&a))["session"], saved_session("codex"));
    h.manager.stop_all();
}

#[test]
fn shutdown_snapshots_read_the_final_hook_update_and_reject_other_launches() {
    for provider in ["claude", "codex"] {
        let folder = tempdir("manager");
        let file = folder.join("metadata.json");
        let session_file = file.clone();
        let integrations: Integrations =
            Box::new(move |_, _| Ok(Some(Integration::new(None, None, session_file.clone(), Vec::new()))));
        let mut h = harness_with(config(Platform::Windows, WINDOWS_ENV), Some(integrations));
        let card = card(json!({}));
        h.start(&card).unwrap();
        h.data(
            0,
            &metadata_event(json!({ "type": "launch", "provider": provider, "token": SAVED_ID, "cwd": cwd() })),
        );
        let mut saved = saved_session(provider);
        saved["token"] = json!("different-launch");
        std::fs::write(&file, saved.to_string()).unwrap();
        assert_eq!(h.snapshot(id(&card))["session"], Value::Null);
        saved["token"] = json!(SAVED_ID);
        std::fs::write(&file, saved.to_string()).unwrap();
        h.manager.stop_all();
        assert_eq!(h.snapshot(id(&card))["session"]["provider"], provider);
        assert!(!file.exists(), "stopping removes the integration files");
        assert_eq!(h.manager.running(), 0);
        let _ = std::fs::remove_dir_all(folder);
    }
}

#[test]
fn split_prompt_reports_never_change_pty_bytes_or_input() {
    let mut h = harness();
    let (a, b) = (card(json!({})), card(json!({})));
    h.start(&a).unwrap();
    h.start(&b).unwrap();
    let chunks = ["output\x1b]9;", "9;D:\\A folder\\子\x1b", "\\after"];
    for chunk in chunks {
        h.data(1, chunk);
    }
    assert_eq!(
        h.of_type("cwd"),
        [json!({ "type": "cwd", "id": b["id"], "cwd": "D:\\A folder\\子" })]
    );
    let data: Vec<Value> = h.of_type("data").iter().map(|event| event["data"].clone()).collect();
    assert_eq!(data, chunks.map(Value::from));
    assert_eq!(
        h.manager.pending_output(id(&b)),
        Some(tc_core::js::utf16_len(&chunks.concat()))
    );
    h.data(1, "\x1b]9;9;\x07");
    assert_eq!(h.events().last().unwrap()["cwd"], Value::Null);
    h.manager.write(id(&a), "cd \"ignored input\"\r").unwrap();
    assert_eq!(h.writes(0), ["cd \"ignored input\"\r"]);
    assert_eq!(h.of_type("cwd").len(), 2);
}

#[test]
fn plain_windows_shell_launchers_receive_the_matching_integration() {
    for command in ["pwsh", "powershell.exe", "cmd.exe"] {
        let mut h = harness();
        h.start(&card(json!({ "command": command }))).unwrap();
        let launch = h.launch(0);
        assert_eq!(launch.shell, if command == "pwsh" { "pwsh.exe" } else { command });
        assert_eq!(launch.env["PROMPT"], "$E]9;9;$P$E\\$P$G");
        assert!(h.writes(0).is_empty());
        assert_eq!(launch.args.iter().any(|arg| arg == "-NoExit"), command != "cmd.exe");
    }
}

#[test]
fn process_lookups_are_scoped_to_sessions_and_disposed_on_exit() {
    let mut h = harness_with(config(Platform::Linux, &[]), None);
    let (a, b) = (card(json!({})), card(json!({})));
    h.start(&a).unwrap();
    h.start(&b).unwrap();
    let watcher = |h: &Harness, index: usize| {
        let state = h.state.lock().unwrap();
        let watcher = &state.watchers[index];
        (watcher.pid, watcher.key.clone(), Arc::clone(&watcher.disposed))
    };
    let (pid, key, _) = watcher(&h, 1);
    for _ in 0..2 {
        h.manager
            .handle(key.clone(), SessionEvent::Directory(Some("/folder with spaces".into())));
    }
    assert_eq!(
        h.of_type("cwd"),
        [json!({ "type": "cwd", "id": b["id"], "cwd": "/folder with spaces" })]
    );
    assert_eq!(h.snapshot(id(&b))["cwd"], "/folder with spaces");
    assert_eq!(pid, h.process(1).lock().unwrap().pid);
    h.exit(0, 0);
    assert!(h.manager.is_running(id(&a)));
    assert_ne!(watcher(&h, 2).1, watcher(&h, 0).1);
    let (_, old_key, old_disposed) = watcher(&h, 0);
    h.manager
        .handle(old_key, SessionEvent::Directory(Some("/stale".into())));
    assert_eq!(h.of_type("cwd").len(), 1);
    assert!(*old_disposed.lock().unwrap());
    h.manager.stop_all();
    assert!(
        h.state
            .lock()
            .unwrap()
            .watchers
            .iter()
            .all(|watcher| *watcher.disposed.lock().unwrap())
    );
}

#[test]
fn an_explicit_finish_request_ends_only_the_requesting_terminal() {
    use tc_core::launch::write_finish;

    let folder = tempdir("finish");
    let inbox = folder.join("inbox");
    std::fs::create_dir_all(&inbox).unwrap();
    let session_file = folder.join("session.json");
    let requests = inbox.clone();
    let mut next = Some(Integration::new(None, None, session_file, Vec::new()).with_launch_dir(requests));
    let integrations: Integrations = Box::new(move |_, _| Ok(next.take()));
    let mut h = harness_with(config(Platform::Windows, WINDOWS_ENV), Some(integrations));
    let (a, b) = (card(json!({})), card(json!({})));
    h.start(&a).unwrap();
    h.start(&b).unwrap();
    h.data(0, &metadata_event(json!({ "type": "end", "exitCode": 0 })));
    assert_eq!(h.manager.running(), 2);

    write_finish(&inbox, 7).unwrap();
    h.manager.poll_hooks();
    h.exit(0, 1);
    assert!(h.process(0).lock().unwrap().killed);
    assert!(h.manager.is_running(id(&b)));
    assert!(!h.manager.is_running(id(&a)));
    assert_eq!(h.launches(), 2);
    assert_eq!(
        h.of_type("exit"),
        [json!({ "type": "exit", "id": a["id"], "exitCode": 7 })]
    );
    assert!(!inbox.exists());
    std::fs::remove_dir_all(folder).unwrap();
}

/// A Windows prompt report: OSC 9;9 with the folder, then the readiness marker.
fn report(cwd: &str, ready: bool) -> String {
    format!("\x1b]9;9;{cwd}\x07\x1b]777;tc-ready;{}\x07", u8::from(ready))
}

fn tempdir(label: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("tc-pty-{label}-{}", uuid()));
    std::fs::create_dir_all(&dir).unwrap();
    dir.canonicalize().unwrap()
}

fn uuid() -> String {
    format!(
        "{:x}",
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    )
}

fn text(path: &Path) -> String {
    path.to_string_lossy().into_owned()
}

#[test]
fn tracks_directories_per_windows_session_without_typing_or_copying_ai_processes() {
    let root = tempdir("directory");
    let nested = root.join("nested space").join("project's 日本語");
    std::fs::create_dir_all(&nested).unwrap();
    let mut config = config(Platform::Windows, WINDOWS_ENV);
    config.home = text(&root);
    let mut h = harness_with(config, None);
    let a = card(json!({ "profile": "codex", "cwd": text(&root) }));
    let b = card(json!({ "cwd": text(&root) }));
    h.start(&a).unwrap();
    h.start(&b).unwrap();
    h.data(0, &report(&text(&root), false));
    assert!(
        h.directory(&a).warning.is_some(),
        "a queued AI launch must not reuse the startup prompt"
    );
    h.data(0, &report(&text(&nested), true));
    h.data(1, &report(&text(&root), true));
    assert_eq!(h.directory(&a).cwd, text(&nested));
    assert_eq!(h.directory(&b).cwd, text(&root));
    let duplicate = card(json!({ "profile": "shell", "command": "", "cwd": h.directory(&a).cwd }));
    h.start(&duplicate).unwrap();
    assert_eq!(h.launch(2).cwd, text(&nested));
    assert_eq!(h.writes(0), ["codex\r"]);
    assert!(h.writes(2).is_empty());
    assert!(!h.of_type("cwd").is_empty(), "the directory display keeps updating");
    h.manager.write(id(&a), "cd somewhere\r").unwrap();
    assert!(h.directory(&a).warning.unwrap().contains("could not be determined"));
    h.data(0, &report(&text(&root), true));
    assert_eq!(h.directory(&a).warning, None);
    h.manager.stop(id(&a));
    assert!(h.directory(&a).warning.unwrap().contains("stopped"));
    h.start(&a).unwrap();
    assert!(
        h.directory(&a).warning.unwrap().contains("could not be determined"),
        "a restart forgets the old folder"
    );
    let _ = std::fs::remove_dir_all(root);
}

#[test]
fn cmd_directory_reports_preserve_the_javascript_duplicate_review_fallback() {
    let root = tempdir("cmd-duplicate");
    let nested = root.join("changed folder");
    std::fs::create_dir(&nested).unwrap();
    let mut config = config(Platform::Windows, WINDOWS_ENV);
    config.home = text(&root);
    let mut h = harness_with(config, None);
    let original = card(json!({ "cwd": text(&root), "command": "cmd.exe" }));
    h.start(&original).unwrap();
    h.data(0, &format!("\x1b]9;9;{}\x1b\\", text(&nested)));
    assert_eq!(h.manager.snapshot().get(id(&original)).unwrap().cwd, text(&nested));
    assert_eq!(h.of_type("cwd").last().unwrap()["cwd"], text(&nested));
    let initial = h.directory(&original);
    assert_eq!(initial.cwd, text(&root));
    assert!(initial.warning.unwrap().contains("could not be determined"));
    let mut updated = original.clone();
    updated["cwd"] = text(&nested).into();
    let suggested = h.directory(&updated);
    assert_eq!(suggested.cwd, text(&nested));
    assert!(suggested.warning.unwrap().contains("Review the suggested folder"));
    assert!(h.writes(0).is_empty(), "Duplicate does not type queries into cmd");
    let _ = std::fs::remove_dir_all(root);
}

#[test]
fn missing_current_directories_offer_the_launch_folder_then_home() {
    let root = tempdir("fallback");
    let (launch, current) = (root.join("launch"), root.join("deleted directory"));
    std::fs::create_dir(&launch).unwrap();
    std::fs::create_dir(&current).unwrap();
    let mut config = config(Platform::Windows, WINDOWS_ENV);
    config.home = text(&root);
    let mut h = harness_with(config, None);
    let card = card(json!({ "cwd": text(&launch) }));
    h.start(&card).unwrap();
    h.data(0, &report(&text(&current), true));
    std::fs::remove_dir(&current).unwrap();
    assert_eq!(h.directory(&card).cwd, text(&launch));
    assert!(h.directory(&card).warning.unwrap().contains("no longer available"));
    std::fs::remove_dir(&launch).unwrap();
    assert_eq!(h.directory(&card).cwd, text(&root));
    h.data(0, &report("", true));
    assert!(h.directory(&card).warning.unwrap().contains("could not be determined"));
    let _ = std::fs::remove_dir_all(root);
}

#[test]
fn unix_duplicates_ask_the_shell_process_and_unknown_folders_need_review() {
    let mut h = harness_with(config(Platform::current(), &[]), None);
    if Platform::current().is_windows() {
        return;
    }
    let card = card(json!({}));
    h.start(&card).unwrap();
    h.process(0).lock().unwrap().pid = std::process::id();
    let choice = h.directory(&card);
    if matches!(Platform::current(), Platform::Linux | Platform::MacOs) {
        assert_eq!(
            Path::new(&choice.cwd).canonicalize().unwrap(),
            Path::new(&cwd()).canonicalize().unwrap()
        );
        assert_eq!(choice.warning, None);
    }
    let mut mac = harness_with(config(Platform::MacOs, &[]), None);
    mac.start(&card).unwrap();
    let DirectoryRequest::Lookup(lookup) = mac.manager.directory(&card).unwrap() else {
        panic!("macOS asks the process")
    };
    assert!(mac.manager.finish_directory(lookup, None).warning.is_some());
}

#[test]
fn queued_windows_input_requires_an_idle_prompt() {
    let mut h = harness();
    let card = card(json!({ "cwd": cwd() }));
    h.start(&card).unwrap();
    h.data(0, &report(&cwd(), true));
    assert_eq!(h.directory(&card).warning, None);
    h.manager
        .write(id(&card), "cd first\rcd second; Start-Sleep 2\r")
        .unwrap();
    h.data(0, &report(&cwd(), false));
    assert_eq!(
        h.manager.live_directory(id(&card)),
        Some(Some(cwd())),
        "the live display keeps its last report"
    );
    assert!(h.directory(&card).warning.unwrap().contains("could not be determined"));
    h.data(0, &report(&cwd(), true));
    assert_eq!(
        h.directory(&card).warning,
        None,
        "the final idle prompt restores duplication"
    );
}

#[test]
fn lookups_discard_results_from_a_stopped_or_restarted_session() {
    let mut h = harness_with(config(Platform::Linux, &[]), None);
    let card = card(json!({}));
    h.start(&card).unwrap();
    let DirectoryRequest::Lookup(lookup) = h.manager.directory(&card).unwrap() else {
        panic!("Linux asks the process")
    };
    h.manager.stop(id(&card));
    h.start(&card).unwrap();
    let choice = h.manager.finish_directory(lookup, Some(cwd()));
    assert!(choice.warning.unwrap().contains("could not be determined"));
    h.manager.stop_all();
}

#[test]
fn shutdown_waits_for_every_killed_pty_to_exit() {
    let mut h = harness();
    h.start(&card(json!({}))).unwrap();
    h.start(&card(json!({}))).unwrap();
    h.manager.begin_shutdown(Duration::from_secs(5));
    assert!((0..2).all(|index| h.process(index).lock().unwrap().killed));
    assert_eq!(h.manager.running(), 0);
    assert_eq!(h.manager.stopping(), 2);
    h.exit(0, 0);
    assert_eq!(h.manager.stopping(), 1, "the second PTY still owns native resources");
    h.exit(1, 0);
    assert_eq!(h.manager.stopping(), 0);
    assert!(
        h.of_type("exit").is_empty(),
        "stopped terminals report no exit to the UI"
    );
}

#[test]
fn shutdown_gives_up_on_a_pty_that_never_exits() {
    let mut h = harness();
    h.start(&card(json!({}))).unwrap();
    h.manager.begin_shutdown(Duration::from_millis(10));
    assert!(h.manager.next_stop_deadline().is_some());
    std::thread::sleep(Duration::from_millis(30));
    assert_eq!(h.manager.stopping(), 0);
    assert_eq!(h.manager.running(), 0);
}

#[test]
fn shutdown_also_waits_for_terminals_stopped_earlier() {
    let mut h = harness();
    let card = card(json!({}));
    h.start(&card).unwrap();
    h.manager.stop(id(&card));
    h.manager.begin_shutdown(Duration::from_secs(5));
    assert_eq!(h.manager.stopping(), 1);
    h.exit(0, 0);
    assert_eq!(h.manager.stopping(), 0);
}

#[test]
fn windows_reports_keep_the_last_valid_recovery_folder_and_conversation() {
    let mut h = harness();
    let card = with_session(card(json!({})), saved_session("codex"));
    h.start(&card).unwrap();
    h.data(0, "\x1b]9;9;D:\\changed folder\\子\x07");
    assert_eq!(
        h.snapshot(id(&card)),
        json!({ "cwd": "D:\\changed folder\\子", "session": saved_session("codex") })
    );
    h.data(0, "\x1b]7;\x07");
    assert_eq!(h.snapshot(id(&card))["cwd"], "D:\\changed folder\\子");
    h.manager.stop_all();
}

#[test]
fn events_serialize_like_the_javascript_host() {
    let mut h = harness();
    let card = card(json!({ "cwd": cwd() }));
    let started = h.start(&card).unwrap();
    assert_eq!(
        serde_json::to_value(&started).unwrap(),
        json!({ "id": card["id"], "pid": 100, "cwd": cwd(), "shell": started.shell, "session": null })
    );
    assert_eq!(
        h.events()[0],
        json!({ "type": "metadata", "id": card["id"], "cwd": cwd(), "session": null, "initial": true })
    );
    h.data(0, &metadata_event(json!({ "type": "warning", "message": "careful" })));
    assert_eq!(
        h.of_type("error"),
        [json!({ "type": "error", "id": card["id"], "message": "careful" })]
    );
}

#[test]
fn launch_requests_open_beside_their_terminal_once_and_report_refusals() {
    use tc_core::launch::{validate_request, write_request};
    let folder = tempdir("launch");
    let inbox = folder.join("inbox");
    std::fs::create_dir_all(&inbox).unwrap();
    let session_file = folder.join("session.json");
    let requests = inbox.clone();
    let integrations: Integrations = Box::new(move |_, _| {
        Ok(Some(
            Integration::new(None, None, session_file.clone(), Vec::new()).with_launch_dir(requests.clone()),
        ))
    });
    let mut h = harness_with(config(Platform::Windows, WINDOWS_ENV), Some(integrations));
    let parent = card(json!({}));
    h.start(&parent).unwrap();
    assert_eq!(h.launch(0).env["TC_CARD_ID"], id(&parent));
    let request = validate_request(
        &json!({ "profile": "claude", "title": "Handover", "cwd": cwd(), "command": "claude \"go\"" }),
        Platform::current(),
    )
    .unwrap();
    let (request_id, _) = write_request(&inbox, &request).unwrap();
    let mut missing = request.clone();
    missing.cwd = folder.join("gone").to_string_lossy().into_owned();
    let (refused, _) = write_request(&inbox, &missing).unwrap();
    h.manager.poll_hooks();
    let launches = h.of_type("launch");
    assert_eq!(
        launches,
        [
            json!({ "type": "launch", "id": id(&parent), "request": request_id, "profile": "claude", "title": "Handover", "cwd": cwd(), "command": "claude \"go\"" })
        ]
    );
    // The sender of a refused request hears why.
    let answer: Value =
        serde_json::from_str(&std::fs::read_to_string(tc_core::launch::result_path(&inbox, &refused)).unwrap())
            .unwrap();
    assert_eq!(
        answer,
        json!({ "status": "refused", "error": "Working directory is unavailable." })
    );
    std::fs::remove_file(tc_core::launch::result_path(&inbox, &refused)).unwrap();
    let errors = h.of_type("error");
    assert_eq!(errors.len(), 1);
    assert_eq!(errors[0]["id"], id(&parent));
    assert_eq!(
        errors[0]["message"],
        "Could not open the requested terminal: Working directory is unavailable."
    );
    h.manager.poll_hooks();
    assert_eq!(h.of_type("launch").len(), 1, "each request opens one terminal");
    assert_eq!(std::fs::read_dir(&inbox).unwrap().count(), 0);

    // A request written just before the shell exits still opens, and exiting removes the inbox.
    write_request(&inbox, &request).unwrap();
    h.exit(0, 0);
    assert_eq!(h.of_type("launch").len(), 2);
    assert!(!inbox.exists(), "the inbox goes with the terminal");
    let _ = std::fs::remove_dir_all(folder);
}

#[test]
fn a_terminal_does_not_inherit_the_cargo_run_that_started_the_app() {
    // `cargo run` through rustup: shells must use each project's own `rust-toolchain.toml`.
    let path = [
        r"D:\TerminalCanvas\target\debug\build\ring-1\out",
        r"D:\TerminalCanvas\target\debug",
        r"d:/terminalcanvas/target/debug/deps",
        r"C:\Users\me\.rustup\toolchains\1.95-x86_64-pc-windows-msvc\lib\rustlib\x86_64-pc-windows-msvc\lib",
        r"C:\Users\me\.cargo\bin",
        r"C:\Users\me\.rustup\toolchains\1.95-x86_64-pc-windows-msvc\bin",
        r"C:\Users\me\.rustup\toolchains\1.95-x86_64-pc-windows-msvc-other\bin",
        r"D:\TerminalCanvas\targets",
        r"C:\Windows\system32",
    ]
    .join(";");
    let launched = [
        ("RUSTUP_HOME", r"C:\Users\me\.rustup"),
        ("CARGO_HOME", r"C:\Users\me\.cargo"),
        ("RUSTUP_TOOLCHAIN", "1.95-x86_64-pc-windows-msvc"),
        ("RUSTUP_TOOLCHAIN_SOURCE", "toolchain-file"),
        ("RUST_RECURSION_COUNT", "1"),
        (
            "CARGO",
            r"C:\Users\me\.rustup\toolchains\1.95-x86_64-pc-windows-msvc\bin\cargo.exe",
        ),
        ("CARGO_MANIFEST_DIR", r"D:\TerminalCanvas\src-tauri"),
        ("CARGO_MANIFEST_PATH", r"D:\TerminalCanvas\src-tauri\Cargo.toml"),
        ("CARGO_PKG_NAME", "terminal-canvas"),
        ("Cargo_Pkg_Version", "0.2.0"),
        ("Path", path.as_str()),
    ];
    let env: Vec<_> = WINDOWS_ENV.iter().copied().chain(launched).collect();
    let mut h = harness_with(config(Platform::Windows, &env), None);
    let card = card(json!({}));
    h.start(&card).unwrap();
    let env = h.launch(0).env;
    let rust: Vec<_> = env
        .keys()
        .map(String::as_str)
        .filter(|key| {
            let key = key.to_ascii_uppercase();
            key.starts_with("CARGO") || key.starts_with("RUST")
        })
        .collect();
    assert_eq!(
        rust,
        ["CARGO_HOME", "RUSTUP_HOME"],
        "the launch's variables are gone; the user's Rust folders stay"
    );
    assert_eq!(env["SAMPLE"], "yes");
    assert_eq!(
        env["Path"],
        [
            r"C:\Users\me\.cargo\bin",
            r"C:\Users\me\.rustup\toolchains\1.95-x86_64-pc-windows-msvc-other\bin",
            r"D:\TerminalCanvas\targets",
            r"C:\Windows\system32",
        ]
        .join(";"),
        "only the toolchain's and the build's folders leave the path"
    );
    h.manager.stop_all();

    // Started some other way, a toolchain the user chose is theirs to keep.
    let chosen = [("RUSTUP_TOOLCHAIN", "nightly"), ("Path", r"C:\Users\me\.cargo\bin")];
    let env: Vec<_> = WINDOWS_ENV.iter().copied().chain(chosen).collect();
    let mut h = harness_with(config(Platform::Windows, &env), None);
    h.start(&card).unwrap();
    assert_eq!(h.launch(0).env["RUSTUP_TOOLCHAIN"], "nightly");
    assert_eq!(h.launch(0).env["Path"], r"C:\Users\me\.cargo\bin");
    h.manager.stop_all();

    // Elsewhere names and paths are case-sensitive.
    let unix = [
        ("SHELL", "/bin/bash"),
        ("RUST_RECURSION_COUNT", "1"),
        ("RUSTUP_HOME", "/home/me/.rustup"),
        ("RUSTUP_TOOLCHAIN", "1.95-x86_64-unknown-linux-gnu"),
        ("CARGO_MANIFEST_DIR", "/src/canvas/src-tauri"),
        ("cargo_pkg_name", "kept"),
        (
            "PATH",
            "/src/canvas/target/debug:/home/me/.rustup/toolchains/1.95-x86_64-unknown-linux-gnu/bin:/SRC/canvas/target:/usr/bin",
        ),
    ];
    let mut h = harness_with(config(Platform::Linux, &unix), None);
    h.start(&card).unwrap();
    let env = h.launch(0).env;
    assert_eq!(env.get("RUSTUP_TOOLCHAIN"), None);
    assert_eq!(env.get("CARGO_MANIFEST_DIR"), None);
    assert_eq!(env["cargo_pkg_name"], "kept");
    assert_eq!(env["PATH"], "/SRC/canvas/target:/usr/bin");
    h.manager.stop_all();
}

// An installer changes the PATH in the registry, not in an app that is already running.
#[test]
fn windows_terminals_get_folders_added_to_the_path_while_the_app_runs() {
    static CURRENT: Mutex<Option<&str>> = Mutex::new(None);
    let read: fn() -> Option<String> = || CURRENT.lock().unwrap().map(str::to_owned);
    let env: Vec<_> = WINDOWS_ENV
        .iter()
        .copied()
        .chain([("Path", r"C:\app-only;C:\Windows\system32")])
        .collect();
    let card = card(json!({}));
    let start = |h: &mut Harness, index: usize| {
        h.start(&card).unwrap();
        h.manager.stop_all();
        h.launch(index).env
    };

    let mut h = harness_with(
        Config {
            current_path: Some(read),
            ..config(Platform::Windows, &env)
        },
        None,
    );
    assert_eq!(
        start(&mut h, 0)["Path"],
        r"C:\app-only;C:\Windows\system32",
        "a failed read keeps the inherited path"
    );
    *CURRENT.lock().unwrap() = Some(r"C:\WINDOWS\system32;C:\Users\me\claude");
    let launched = start(&mut h, 1);
    assert_eq!(launched["Path"], r"C:\app-only;C:\Windows\system32;C:\Users\me\claude");
    assert_eq!(launched.get("PATH"), None, "the inherited spelling is kept");
    *CURRENT.lock().unwrap() = Some(r"C:\Windows\system32");
    assert_eq!(
        start(&mut h, 2)["Path"],
        r"C:\app-only;C:\Windows\system32",
        "each start reads it again"
    );

    // Elsewhere the inherited path is used as it is.
    let mut h = harness_with(
        Config {
            current_path: Some(read),
            ..config(Platform::Linux, &[("SHELL", "/bin/bash"), ("PATH", "/usr/bin")])
        },
        None,
    );
    assert_eq!(start(&mut h, 0)["PATH"], "/usr/bin");
}

// Codex's alternate screen keeps no scrollback, so a trackpad has nothing to scroll on macOS.
#[test]
fn codex_starts_without_the_alternate_screen_on_macos_only() {
    for (platform, flag) in [(Platform::MacOs, " --no-alt-screen"), (Platform::Linux, "")] {
        let mut h = harness_with(config(platform, &[("SHELL", "/bin/zsh")]), None);
        let card = card(json!({ "profile": "codex" }));
        h.start(&card).unwrap();
        assert_eq!(h.writes(0), [format!("codex{flag}\r")]);
        let saved = with_session(card, saved_session("codex"));
        h.manager.stop(id(&saved));
        h.start_mode(&saved, "resume").unwrap();
        assert_eq!(h.writes(1), [format!("codex resume {SAVED_ID}{flag}\r")]);
    }
}
