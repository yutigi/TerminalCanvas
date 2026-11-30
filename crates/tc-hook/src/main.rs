//! `tc-hook`, the sidecar the shell integration runs, from `src/session-hook.cjs`.
//!
//! ```text
//! tc-hook record <provider>                  Claude/Codex SessionStart hook: read the input on stdin
//!                                            and record the session for the host
//! tc-hook emit launch <provider> <session>   report an AI CLI launch to the host (OSC 633)
//! tc-hook emit end <exit code>               report that it ended
//! tc-hook new-terminal [options]             ask the app for a new terminal (see `new_terminal`)
//! tc-hook finish [exit code]                ask the app to end this terminal
//! tc-hook send-input [options]               write to a running terminal
//! tc-hook send-message [options]             deliver a message to another card's mailbox
//! tc-hook receive-messages [options]         receive messages for the current card
//! tc-hook trigger [name]                     send an explicit hook pointer event
//! tc-hook lifecycle <provider>               process an AI lifecycle hook for a pointer
//! tc-hook launch-prompt <request id>         start an AI CLI with a prompt in the current terminal
//! tc-hook ssh-pair --port | <port>           discover or pair with the running canvas via SSH
//! tc-hook terminal-daemon <state file>       keep terminals running after the app quits; the app
//!                                            starts it (see `tc_pty::daemon`)
//! ```
//!
//! CLI hook input can contain private fields; only recovery metadata is kept. A hook never blocks
//! the agent, so `record` always exits successfully.

use std::env;
use std::io::{self, Read, Write};
use std::path::Path;
use std::process::ExitCode;

use base64::Engine;
use serde_json::{Map, Value};
use tc_core::atomic::{self, Access};
use tc_core::js::{is_js_whitespace, utf16_len};
use tc_core::session::{is_session_id, session_metadata};

mod bridge;
mod new_terminal;
mod pointers;
mod prompt_launch;

/// The most hook input read, in UTF-16 units as the JavaScript hook counted it.
const INPUT_UNITS: usize = 65536;
const UTF8_PREAMBLE: &[u8] = b"\xef\xbb\xbf";
const INPUT_BYTES: usize = INPUT_UNITS * 3 + UTF8_PREAMBLE.len() + 1;

fn main() -> ExitCode {
    let args: Vec<String> = env::args_os()
        .skip(1)
        .map(|arg| arg.to_string_lossy().into_owned())
        .collect();
    let arg = |index: usize| args.get(index).map(String::as_str);
    match arg(0) {
        Some("emit") => emit(arg(1), arg(2), arg(3)),
        Some("trigger") => pointers::run(&args[1..], false),
        Some("lifecycle") => pointers::run(&args[1..], true),
        Some("launch-prompt") if args.len() == 2 => prompt_launch::run(&args[1]),
        Some(tc_core::ssh_pair::COMMAND) if args.len() == 2 => ssh_pair(&args[1]),
        Some("new-terminal") => new_terminal::run(&args[1..]),
        Some("finish") => finish(&args[1..]),
        Some("send-input") => bridge::run(bridge::Command::Input, &args[1..]),
        Some("send-message") => bridge::run(bridge::Command::Send, &args[1..]),
        Some("receive-messages") => bridge::run(bridge::Command::Receive, &args[1..]),
        Some(tc_pty::daemon::COMMAND) if args.len() == 2 => match tc_pty::daemon::serve(Path::new(&args[1])) {
            Ok(()) => ExitCode::SUCCESS,
            Err(error) => {
                eprintln!("tc-hook: the terminal helper failed: {error}");
                ExitCode::FAILURE
            }
        },
        Some("record") if arg(1).is_some() => {
            let _ = record(arg(1).unwrap_or_default());
            ExitCode::SUCCESS
        }
        _ => {
            eprintln!(
                "usage: tc-hook record <provider> | emit launch <provider> <session> | emit end <exit code> | new-terminal [options] | finish [exit code] | send-input [options] | send-message [options] | receive-messages [options] | trigger [name] | lifecycle <provider> | launch-prompt <request id> | terminal-daemon <state file>"
            );
            ExitCode::from(2)
        }
    }
}

fn ssh_pair(argument: &str) -> ExitCode {
    let Some(data) = tc_core::dirs::app_data_dir() else {
        eprintln!("tc-hook: the Terminal Canvas data folder is unavailable.");
        return ExitCode::FAILURE;
    };
    if argument == "--port" {
        return match tc_core::ssh_pair::discover_port(&data) {
            Ok(port) => {
                println!("{}{port}", tc_core::ssh_pair::PORT_PREFIX);
                ExitCode::SUCCESS
            }
            Err(_) => {
                eprintln!("tc-hook: start Browser access in This computer mode on this account.");
                ExitCode::FAILURE
            }
        };
    }
    let Some(port) = argument.parse::<u16>().ok().filter(|port| *port != 0) else {
        return ExitCode::from(2);
    };
    let grant = match tc_core::ssh_pair::request_grant(&data, port) {
        Ok(grant) => grant,
        Err(_) => {
            eprintln!(
                "tc-hook: Browser access changed or a controller is already connected. Check the target app and reconnect."
            );
            return ExitCode::FAILURE;
        }
    };
    let mut stdout = io::stdout().lock();
    if writeln!(stdout, "{}{grant}", tc_core::ssh_pair::GRANT_PREFIX)
        .and_then(|()| stdout.flush())
        .is_err()
    {
        return ExitCode::FAILURE;
    }
    drop(stdout);
    // The SSH client keeps stdin open for the lifetime of the port forward.
    let _ = io::copy(&mut io::stdin().lock(), &mut io::sink());
    ExitCode::SUCCESS
}

fn finish(args: &[String]) -> ExitCode {
    let code = match args {
        [] => Some(0),
        [code] => code.parse::<i32>().ok(),
        _ => None,
    };
    let Some(code) = code else {
        eprintln!("usage: tc-hook finish [exit code]");
        return ExitCode::from(2);
    };
    let Some(inbox) = env::var_os(tc_core::launch::ENV).filter(|value| !value.is_empty()) else {
        eprintln!("tc-hook: finish must run inside the Terminal Canvas terminal it should end.");
        return ExitCode::FAILURE;
    };
    match tc_core::launch::write_finish(Path::new(&inbox), code) {
        Ok(()) => ExitCode::SUCCESS,
        Err(error) => {
            eprintln!("tc-hook: could not request a terminal finish: {error}");
            ExitCode::FAILURE
        }
    }
}

fn token() -> Option<String> {
    env::var("TC_LAUNCH_TOKEN").ok()
}

/// Writes `\x1b]633;TC;<base64 JSON>\x07`. Absent values are left out, as `JSON.stringify` drops
/// `undefined`.
fn emit(kind: Option<&str>, first: Option<&str>, second: Option<&str>) -> ExitCode {
    emit_with_token(kind, first, second, token().as_deref())
}

fn emit_with_token(kind: Option<&str>, first: Option<&str>, second: Option<&str>, token: Option<&str>) -> ExitCode {
    let mut event = Map::new();
    if let Some(kind) = kind {
        event.insert("type".into(), kind.into());
    }
    if kind == Some("launch") {
        if let Some(provider) = first {
            event.insert("provider".into(), provider.into());
        }
        if let Some(session) = second {
            event.insert("sessionId".into(), session.into());
        }
        let Ok(cwd) = env::current_dir() else {
            return ExitCode::FAILURE;
        };
        event.insert("cwd".into(), cwd.to_string_lossy().into_owned().into());
    } else {
        event.insert("exitCode".into(), js_number(first.unwrap_or("undefined")));
    }
    if let Some(token) = token {
        event.insert("token".into(), token.into());
    }
    let json = Value::Object(event).to_string();
    let encoded = base64::engine::general_purpose::STANDARD.encode(json);
    tmux_report(kind == Some("launch"), &encoded);
    let report = format!("\x1b]633;TC;{encoded}\x07");
    let mut stdout = io::stdout().lock();
    match stdout.write_all(report.as_bytes()).and_then(|()| stdout.flush()) {
        Ok(()) => ExitCode::SUCCESS,
        Err(_) => ExitCode::FAILURE,
    }
}

/// tmux does not pass OSC 633 on, so in a Terminal Canvas tmux pane the report also goes to a pane
/// option, which the host polls (see `tc_pty::tmux`). Failures are ignored, like a lost OSC.
fn tmux_report(launch: bool, encoded: &str) {
    let (Some(tmux), Some(pane)) = (env::var_os("TC_TMUX"), env::var_os("TMUX_PANE")) else {
        return;
    };
    let option = if launch { "@tc_launch" } else { "@tc_end" };
    let sequence = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |elapsed| elapsed.as_nanos());
    let _ = std::process::Command::new(tmux)
        .args(["set-option", "-p", "-t"])
        .arg(pane)
        .args([option, &format!("{sequence};{encoded}")])
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .status();
}

/// `Number(text)` as JSON: whole numbers as integers, and `NaN` or infinities as `null`.
fn js_number(text: &str) -> Value {
    let text = text.trim_matches(is_js_whitespace);
    let value = if text.is_empty() {
        Some(0.0)
    } else if let Some(digits) = text.strip_prefix("0x").or_else(|| text.strip_prefix("0X")) {
        radix(digits, 16)
    } else if let Some(digits) = text.strip_prefix("0o").or_else(|| text.strip_prefix("0O")) {
        radix(digits, 8)
    } else if let Some(digits) = text.strip_prefix("0b").or_else(|| text.strip_prefix("0B")) {
        radix(digits, 2)
    } else if decimal_literal(text) {
        text.parse::<f64>().ok()
    } else {
        None
    };
    match value.filter(|value| value.is_finite()) {
        Some(value) if value.fract() == 0.0 && value.abs() < 9_007_199_254_740_992.0 => Value::from(value as i64),
        Some(value) => Value::from(value),
        None => Value::Null,
    }
}

fn radix(digits: &str, radix: u32) -> Option<f64> {
    if digits.is_empty() || !digits.chars().all(|c| c.is_digit(radix)) {
        return None;
    }
    Some(digits.chars().fold(0.0, |value, c| {
        value * f64::from(radix) + f64::from(c.to_digit(radix).unwrap_or(0))
    }))
}

/// `StrDecimalLiteral`: an optional sign, digits with an optional fraction, and an optional exponent.
fn decimal_literal(text: &str) -> bool {
    let body = text.strip_prefix(['+', '-']).unwrap_or(text);
    if body == "Infinity" {
        return true;
    }
    let (mantissa, exponent) = match body.find(['e', 'E']) {
        Some(index) => (&body[..index], Some(&body[index + 1..])),
        None => (body, None),
    };
    let (whole, fraction) = mantissa.split_once('.').unwrap_or((mantissa, ""));
    let digits = |part: &str| part.bytes().all(|b| b.is_ascii_digit());
    let mantissa_ok = digits(whole) && digits(fraction) && !(whole.is_empty() && fraction.is_empty());
    let exponent_ok = exponent.is_none_or(|exponent| {
        let exponent = exponent.strip_prefix(['+', '-']).unwrap_or(exponent);
        !exponent.is_empty() && digits(exponent)
    });
    mantissa_ok && exponent_ok
}

/// Reads the hook input and writes the session file. Returns whether a session was recorded.
fn record(provider: &str) -> bool {
    let mut input = Vec::new();
    // PowerShell's native pipeline may add a UTF-8 encoding signature.
    // Allow its three transport bytes in addition to the UTF-16 document limit.
    if io::stdin()
        .lock()
        .take(INPUT_BYTES as u64)
        .read_to_end(&mut input)
        .is_err()
        || input.len() >= INPUT_BYTES
    {
        return false;
    }
    let input = input.strip_prefix(UTF8_PREAMBLE).unwrap_or(&input);
    let text = String::from_utf8_lossy(input);
    if utf16_len(&text) > INPUT_UNITS {
        return false;
    }
    let Ok(input) = serde_json::from_str::<Value>(&text) else {
        return false;
    };
    let (Some(file), Some(token)) = (env::var_os("TC_SESSION_FILE"), token()) else {
        return false;
    };
    record_session(&input, provider, Path::new(&file), &token)
}

fn record_session(input: &Value, provider: &str, file: &Path, token: &str) -> bool {
    let field = |key| input.get(key).cloned().unwrap_or(Value::Null);
    let raw = serde_json::json!({ "provider": provider, "sessionId": field("session_id"), "cwd": field("cwd") });
    let Some(session) = session_metadata(&raw) else {
        return false;
    };
    if input.get("hook_event_name").and_then(Value::as_str) != Some("SessionStart")
        || !is_session_id(token)
        || file.as_os_str().is_empty()
    {
        return false;
    }
    let mut saved = serde_json::to_value(&session).expect("sessions serialize");
    saved["token"] = token.into();
    atomic::write(file, saved.to_string().as_bytes(), Access::Private).is_ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn exit_codes_parse_like_number() {
        let cases = [
            ("0", "0"),
            ("127", "127"),
            ("", "0"),
            ("  12\n", "12"),
            ("abc", "null"),
            ("0x1f", "31"),
            ("1e3", "1000"),
            ("-1", "-1"),
            ("Infinity", "null"),
            ("undefined", "null"),
            ("1.5", "1.5"),
            (".5", "0.5"),
            ("5.", "5"),
            ("+3", "3"),
            ("1e", "null"),
            ("0b101", "5"),
            ("-0x1", "null"),
            ("inf", "null"),
            ("NaN", "null"),
        ];
        for (text, expected) in cases {
            assert_eq!(js_number(text).to_string(), expected, "{text:?}");
        }
    }
}
