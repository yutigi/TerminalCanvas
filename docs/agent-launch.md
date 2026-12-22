# Opening terminals from agents and scripts

Any program can ask Terminal Canvas for a new terminal: an AI agent in any harness (Claude Code,
Codex CLI, Gemini CLI, GitHub Copilot CLI, Aider, Cursor, and others), an editor task, a CI script,
or you. The request goes through `tc-hook new-terminal`, the sidecar installed next to the app. Nothing
in the protocol is specific to one agent.

- **Inside a Terminal Canvas terminal**, the new card opens beside the terminal that asked, joined to
  it by an arrow, and starts immediately.
- **Outside the canvas** (another terminal app, an editor, a background job), the request goes to the
  running app. The card opens beside the card named by `--parent`, joined by an arrow, or in view on
  its own when no parent is named or that card no longer exists.

The caller learns the new card's ID, or why nothing opened, and can follow the new terminal's output
through a log file.

The arrow is an ordinary board connector: move, restyle, delete, or undo it like any other. Undo
never closes the terminal. To set up an optional AI Workflow trigger, select an arrow and choose
**Add automation**, then choose when it should run and what it should do. Opening a worker creates
the parent-child arrow automatically. See [Hook pointers](../README.md#hook-pointers) for automation.

## Environment

Every terminal the app starts has:

| Variable | Meaning |
| --- | --- |
| `TERMINAL_CANVAS` | `1` inside any Terminal Canvas terminal |
| `TC_HOOK` | Full path to `tc-hook` |
| `TC_LAUNCH_DIR` | This terminal's private request folder |
| `TC_CARD_ID` | This terminal's card ID, for `--parent` |

All shells get them, including Command Prompt. `TC_HOOK` and `TC_LAUNCH_DIR` come from the
terminal's integration, so they are missing when the app cannot find `tc-hook` or cannot prepare that
terminal's integration; a notification then says why (see [When no terminal opens](#when-no-terminal-opens)).
A harness that filters the environment it passes to tool commands must let these through; otherwise
the request goes to the app inbox and opens without an arrow, unless you pass `--parent "$TC_CARD_ID"`
from a process that still has it.

Outside the canvas, `tc-hook` finds the running app through its data folder: `%APPDATA%\terminal-canvas`
on Windows, `~/Library/Application Support/terminal-canvas` on macOS, `~/.config/terminal-canvas` on
Linux. Set `TERMINAL_CANVAS_DATA` or pass `--data-dir` to use another one. `tc-hook` is next to the
app executable (`tc-hook.exe` beside `Terminal Canvas.exe` on Windows).

## Command

```text
tc-hook new-terminal [--profile <shell|claude|codex|gemini|custom>] [--title <title>]
                     [--cwd <folder>] [--command <command>] [--parent <card id>]
                     [--data-dir <folder>] [--log] [--timeout <seconds>] [--no-wait] [--json]
```

| Option | Meaning |
| --- | --- |
| `--profile` | Card profile; `shell` by default. It sets the card's mark and default command. |
| `--title` | Card name; defaults to the profile name |
| `--cwd` | Folder to start in, relative to the current directory; defaults to the current directory |
| `--command` | Command typed into the new terminal's shell; defaults to the profile's command (none for `shell`) |
| `--parent` | Card ID to open beside; sends the request to the app inbox even from inside a terminal |
| `--data-dir` | App data folder to use outside the canvas |
| `--log` | Ask the app to write the new terminal's output to a plain-text log, and print its path |
| `--timeout` | Seconds (1 to 600, default 10) to wait for the app to take the request, and again for its answer |
| `--no-wait` | Return once the request is written, without the app's answer |
| `--json` | Print one JSON object instead of text |

The command is typed into the new terminal's shell, so write it for that shell: PowerShell on Windows
by default, otherwise the login shell. Title, folder, and command follow the New terminal dialog's
limits (100, 4,096, and 2,000 characters).

## Result

`tc-hook` waits until the new terminal has started, or failed to, and reports what happened:

| Exit | `--json` status | Meaning |
| --- | --- | --- |
| 0 | `opened` | The card opened and its terminal started; `card` is its ID |
| 0 | `queued` | `--no-wait`: the request was written; nothing is known yet |
| 1 | `usage` / `unavailable` | Bad options, no running app to ask, or the request folder could not be written |
| 2 | `refused` | The request was invalid: unknown profile, missing folder, invalid parent, or a value over the limits |
| 2 | `failed` | The app could not open it, for example when its working directory is unavailable or the terminal failed to start |
| 3 | `timeout` | The app did not take the request in time; it was withdrawn and nothing opens |
| 4 | `unconfirmed` | The app took the request but its outcome is unknown: it did not answer in time, its answer could not be read, or the request folder disappeared. A terminal may still open |

With `--json`:

```json
{"status":"opened","id":"<request id>","card":"<new card id>","parent":"<parent card id>","via":"terminal",
 "log":"<path>","request":{"profile":"codex","title":"Reviewer","cwd":"D:\\repo","command":"codex","reply":true,"log":true}}
```

`via` is `terminal` for a terminal's own inbox and `app` for the app inbox. `request` echoes what was
sent; `reply` is `false` with `--no-wait`, and `parent` appears there when `--parent` named one.
The top-level `parent` is the card the new one actually opened beside, as the app reports it: it is
absent when the card opened on its own, including when the named parent no longer exists, and with
`--no-wait` from the app inbox, since nothing is known yet. An `opened` report may carry `warning`,
for example when the new terminal started without integration, so its AI session is not saved and
programs in it cannot open more terminals.

Failures carry `error` instead of `card`: what went wrong and what to do next. Once the request is
valid, a failure also carries `request` (and `id` and `via` once it was written), so the caller can
tell the user which folder and command to open by hand. Without `--json`, the same advice goes to
stderr, ending with a line such as
`To open it yourself, start a terminal in D:\repo and run: codex "Review this branch"`.
`unconfirmed` is different: a terminal may still open, so it keeps `log`, and the line reads
`If no new terminal appears on the canvas, open it yourself: ...`. Opening it by hand before
checking the canvas can leave two copies running.

The new card's ID can be passed as `--parent` later, so an orchestrating program can build chains of
terminals from outside the canvas.

## Communicating with running cards

Use the `card` returned by `new-terminal` to reach a running card. A child can use `--parent` to
reach the terminal that opened it. This works across agent providers and with custom CLI programs.
Each side uses its own `TC_HOOK` and `TC_LAUNCH_DIR`.

```bash
# Parent sends work to a child.
"$TC_HOOK" send-message --to "$CHILD_CARD_ID" --text 'Review the test results.' --json

# Child receives work, then replies to the parent.
"$TC_HOOK" receive-messages --wait 30 --json
"$TC_HOOK" send-message --parent --text 'Review complete. All tests passed.' --json

# Parent receives the reply.
"$TC_HOOK" receive-messages --wait 30 --json
```

```powershell
& $env:TC_HOOK send-message --to $childCardId --text 'Review the test results.' --json
& $env:TC_HOOK send-message --parent --text 'Review complete. All tests passed.' --json
& $env:TC_HOOK receive-messages --wait 30 --json
```

A `delivered` response confirms that the message reached the recipient's mailbox. The recipient
calls `receive-messages` to read and drain the queue. It returns a JSON object with status
`received` and a `messages` array. Each message has an `id`, a `from` card ID, and the original
`text`. Use `--to <from>` to reply to a sender. Without `--wait`, an empty queue returns immediately.
With `--wait <seconds>`, the hook checks for messages until one arrives or the wait ends, then
returns an empty array if none arrived. Agents and scripts should call the receiver during their
workflow. Mail arrives as data and leaves the recipient's CLI prompt and current turn alone.

Each mailbox holds 16 messages for the current terminal run. A full mailbox returns an error to the
sender. Mailboxes and automatic parent routing are held in memory by the app. Restarting a card
clears its mailbox, and restarting the app clears all mailboxes and automatic parent routing.
`--parent` addresses the original run of the parent. If that terminal restarted, use its card ID
explicitly when you want to address the new run.

Use `send-input` when you intend to type into the foreground program. It sends the supplied text,
including any trailing line breaks, as terminal input. Add `--enter` to press Enter afterward. To
press only Enter, omit `--text`.

```bash
"$TC_HOOK" send-input --to "$CHILD_CARD_ID" --text 'Continue with the review.' --enter --json
```

```powershell
& $env:TC_HOOK send-input --to $childCardId --text 'Continue with the review.' --enter --json
```

`sent` confirms the input was accepted for the terminal. What happens next depends on the foreground
program and its current prompt. For example, text submitted at a shell prompt runs as a shell
command. Send it only when you know what is waiting for input. Outside Terminal Canvas, use
`send-input --to <card ID>` with the running app's data folder if needed (`--data-dir <folder>`).

Both send commands accept `--text <text>` or `--stdin` for UTF-8 text, up to 8,192 UTF-16 units.
`--timeout <seconds>` sets the time allowed for the app to claim the request and then to answer it
(1 to 600 seconds, default 10). Bridge commands exit 0 on success, 1 on invalid options or an
unavailable request folder, 2 on refusal, 3 if a request was withdrawn before the app took it, and
4 if the result is unconfirmed. Check the target before retrying an unconfirmed send.

## When no terminal opens

| What you see | Cause | What to do |
| --- | --- | --- |
| `TERMINAL_CANVAS` is `1` but `TC_HOOK` is unset | This terminal has no integration: the app started without `tc-hook` next to it (a notification said so at startup), or this terminal's integration files could not be written (a notification named the folder and what to fix). A harness that filters the environment also drops it | Reinstall Terminal Canvas if `tc-hook` is missing (in a development build, run `cargo build -p tc-hook`), or fix the folder the notification named; then restart the terminal. For a harness, let `TC_*` variables through |
| `unavailable`: `... does not exist): start the app first` | No running app has used that data folder, for example when the command runs as another user | Start Terminal Canvas, or pass `--data-dir` with the running app's data folder |
| `unavailable`: `could not write the request ... If a sandbox blocks writes there` | A sandbox blocks the request folder | Run the command outside the sandbox (approve it), or allow writes to the folder |
| `unavailable`: `This terminal's request folder is not visible here` | A sandbox with its own temporary folder hides it, or the terminal that set `TC_LAUNCH_DIR` has ended | Run the command outside the sandbox (approve it); if the terminal ended, pass `--parent "$TC_CARD_ID"` to ask the app instead |
| `timeout` | The app is closed or not responding; the request was withdrawn | Check that the app is running, then retry, with a longer `--timeout` if it is busy |
| `unconfirmed` | The app took the request, but did not answer in time, sent an unreadable answer, or the requesting terminal ended | Check the canvas; open the terminal by hand only if none appeared |
| `refused` / `failed` | The request or the new terminal was rejected; `error` says why | Fix what `error` names, or open the terminal by hand |

Starting a terminal application from inside an agent sandbox often fails as well, so the dependable
fallback is to report `error` and give the user the folder and command from `request` to open
themselves.

## Following a terminal's output

With `--log`, the app writes everything the new terminal prints to the file named by `log`, as plain
text: colors and other escape sequences are removed, a line rewritten in place (by a backspace, a
carriage return, a progress meter, or a shell's line editor) keeps its final text, a line wider than
the terminal stays one line, and moves to another row become line breaks. The line being written is
added once it ends, once the output pauses for about a second and a half (so a prompt waiting for
input appears), or when the process exits. Text the log already holds is never changed, so a later
rewrite of it continues on a new line. The log starts with the terminal's first output and grows as
it runs. When the process ends, the app adds a
last line:

```text
[Terminal Canvas: the process exited with code 0]
```

So a program can wait for a result by reading the file until that line appears:

```bash
report=$("$TC_HOOK" new-terminal --title "Tests" --command 'npm test; "$TC_HOOK" finish "$?"' --log --json)
log=$(printf '%s' "$report" | sed -n 's/.*"log":"\([^"]*\)".*/\1/p')
# No log means nothing opened (or will): the report's error says why.
[ -n "$log" ] || { printf '%s\n' "$report"; exit 1; }
until grep -q '^\[Terminal Canvas: the process exited' "$log" 2>/dev/null; do sleep 2; done
tail -n 40 "$log"
```

The command runs in an interactive shell. If that shell exits, the log records its exit code
and Terminal Canvas tries to start a fresh shell on the same card.

A log keeps the first 16 MB of output; after that it notes that it stopped, and the terminal keeps
running. Logs live in the request folder: a log requested from inside a terminal is deleted when that
terminal ends, and logs in the app inbox are deleted when the app next starts. Copy anything you want
to keep. Output is only written to disk when a request asks for a log.

## Finish a terminal

Run `"$TC_HOOK" finish [exit-code]` from inside the terminal you want to end. In PowerShell use
`& $env:TC_HOOK finish`, or `& $env:TC_HOOK finish $LASTEXITCODE` after a command. The exit
code defaults to zero. The hook queues a request for the app and returns immediately. The card
stays visible with its output and shows **Exited**. If the card has an output log, the app
records the requested exit code there.

An agent should use this hook only when asked to end its own terminal or when it has finished a
worker that was explicitly set up to end. Routine AI lifecycle hooks and the AI tool returning to
its shell leave the terminal running.

## Examples

```bash
# Bash, zsh, or Git Bash (the shell Claude Code's Bash tool uses on Windows)
"$TC_HOOK" new-terminal --profile codex --title "API review" --cwd ../api --command "codex 'Acknowledge the API review with the TC_HOOK send-message --parent command, then review API error handling.'" --json
"$TC_HOOK" new-terminal --profile codex --title "UI review" --cwd ../web --command "codex 'Acknowledge the UI review with the TC_HOOK send-message --parent command, then review form validation.'" --json
"$TC_HOOK" receive-messages --wait 30 --json
```

```powershell
# PowerShell, for a requested background test with an output log
& $env:TC_HOOK new-terminal --title "API tests" --cwd ..\api --command 'npm test; & $env:TC_HOOK finish $LASTEXITCODE' --log --json
```

```bat
:: Command Prompt
"%TC_HOOK%" new-terminal --title "Build" --command "cargo build"
```

```bash
# Outside the canvas, beside a card whose ID a process inside it reported
"/path/to/tc-hook" new-terminal --parent "$PARENT_CARD_ID" --title "Worker" --json
```

## Teaching an agent about it

Agents only use the command if their instructions mention it. Paste this into the instruction file
your harness reads (`AGENTS.md` for Codex and many others, `CLAUDE.md`, `GEMINI.md`,
`.github/copilot-instructions.md`, or a skill):

```markdown
## Terminal Canvas

When `TERMINAL_CANVAS=1`, you run inside a Terminal Canvas terminal. To open another terminal on the
canvas (a fresh agent session, a long-running server, a parallel task), run
`"$TC_HOOK" new-terminal --title "<name>" --cwd "<folder>" --command "<command>" --json`.
Use `--profile claude|codex|gemini` to start that agent with its default command. The new terminal
opens beside yours, linked by an arrow, and starts immediately. Status `opened` (exit 0) gives the
new card's ID; pass on any `warning`. Status `unconfirmed` means one may still open: tell the user
to check the canvas, and to open it by hand only if none appeared. Any other status means nothing
opened: tell the user the `error`, which says what to do next, and the folder and command from
`request` so they can open the terminal themselves. If `TC_HOOK` is unset, this terminal has no
Terminal Canvas integration (the app showed why) or your harness dropped the variable: say so, and
give the folder and command the same way.
When delegating to Codex, open one linked, interactive card per worker with
`--profile codex --cwd "<folder>" --command "codex 'P'" --json`, where `P` is that worker's first
prompt. Verify each returned `card` is distinct and its `parent` is your `TC_CARD_ID`. Ask each
worker to acknowledge its task with `send-message --parent` and match its reply to the returned ID.
Report an unavailable or unconfirmed launch and check for an existing card before retrying. Use a
background job or watcher only when explicitly requested. For a script's output, add `--log` and
read the file named by `log`. To explicitly end your own terminal, use `"$TC_HOOK" finish [exit-code]`
when asked. The log's final line starts with
`[Terminal Canvas: the process exited`. Never open more terminals than the task needs.
Use `"$TC_HOOK" send-message --to <card ID> --text "<message>" --json` for agent messages,
`send-message --parent` to reply to the terminal that opened yours, and
`receive-messages --wait 30 --json` to read replies. Use `send-input --to <card ID>` when you intend
to type into the target terminal's foreground program.
```

For more than this snippet, install the [`terminal-canvas` skill](../skills/terminal-canvas/SKILL.md).
It follows the open Agent Skills format, so Claude Code, Codex, Gemini CLI, opencode, and other
harnesses that read `SKILL.md` can use it. It covers finding `tc-hook` when `TC_HOOK` is missing,
handing work over to a fresh session of the same or another agent through a briefing file,
running parallel workers in linked cards, and [starting a watcher](#start-a-watcher) on request.

Terminal Canvas installs it for you. The first launch offers **Set up AI agents**, and **Settings**
(the gear at the bottom right) offers it again at any time, for example after an update changes the
skill. It writes the `terminal-canvas` folder (the skill, the nested
[`watch-background-shells` skill](#watch-background-shells), and the plugin manifest that lets Claude
Code name it `terminal-canvas:watch-background-shells`), and nothing else, into:

- Claude Code: `~/.claude/skills/` (or `skills/` in `CLAUDE_CONFIG_DIR` when shells inherit it) and
  `skills/` in each Terminal Canvas Claude account folder;
- Codex, Gemini CLI, opencode, and other Agent Skills harnesses: `~/.agents/skills/`.

Agents load it in sessions started afterward. To install it by hand instead, copy the
`skills/terminal-canvas` folder into those folders. The app ships the skill built in, so a change
to its files reaches users with the next release.

## Delegate from Claude Code with Opus on Windows

1. Install or refresh the bundled skill using **Settings → Set up AI agents**. Start a fresh Claude
   Code session in a Terminal Canvas card and select **Opus**. Claude can load the skill when it sees
   a matching request, or you can invoke it directly with `/terminal-canvas`.
   [Claude Code skills](https://code.claude.com/docs/en/skills)
2. Give Claude a request in normal language with two independent tasks and their folders. For example,
   “Delegate two tasks to Codex. In `D:\projects\api`, review error handling. In `D:\projects\web`,
   review form validation.” The skill uses one `tc-hook new-terminal --profile codex` call per worker,
   with an interactive `codex` command and separate first prompt. Background jobs and watcher cards
   require an explicit request.
3. On the canvas, verify two distinct Codex cards with arrows from the lead. Switch to each card,
   confirm it shows the live Codex CLI, and send a follow-up to check that the CLI accepts input.
   Match the returned `card` and `parent` IDs to the launch and match each worker's task-specific
   acknowledgement to its `card` ID. An `opened` response confirms terminal startup. A reply from
   the worker confirms it received its task.
4. If launch is unavailable or unconfirmed, the lead should report the reason, requested folder,
   and intended interactive command. Check for an existing card before retrying. See
   [When no terminal opens](#when-no-terminal-opens).

See [the bundled skill's delegation instructions](../skills/terminal-canvas/SKILL.md#4-delegate-to-parallel-workers).

## Start a watcher

A watcher is one separate shell card that keeps an eye on a terminal's background work (a log, a
build, a test run) without typing into that terminal. The bundled skill starts one on a short request.

1. Install or refresh the skill with **Settings → Set up AI agents**, then start a fresh agent session
   in a Terminal Canvas card (any agent that reads Agent Skills: Claude Code, Codex, Gemini CLI,
   opencode, and others).
2. Ask for it in one line. Without a card ID the watcher watches the agent's own card; with one, that
   card. The command after the colon is typed into the watcher's shell, so write it for that shell
   (PowerShell on Windows):

   ```text
   start watcher: Get-Content -Wait logs\server.log
   start watcher <card id>: npm test -- --watch
   ```

3. The agent runs `tc-hook new-terminal --profile shell --title "Watcher: <target>" --command '<command>' --log --json`
   once (with `--parent <card id>` for another card) and reports the watcher's card ID, the card it
   watches, and the `log` file with its output. On `unconfirmed` or a failure it reports that instead
   of opening another. With no command, the watcher opens as a plain shell for you to type into.
4. Stop the watcher with Ctrl+C in its card, or close the card. An agent asked to stop it sends
   Ctrl+C with `send-input --to <watcher card id> --stdin`. Either way the watched terminal and its
   job keep running.

Watchers open only on an explicit request; delegation still opens interactive cards as above. See
[the bundled skill's watcher instructions](../skills/terminal-canvas/SKILL.md#6-start-a-watcher).

## Watch background shells

Agents run dev servers, builds, and test runs in background shells whose output stays in a file. The
`watch-background-shells` skill opens one linked card per running background shell of the session and
follows that file.

1. Install or refresh the skill with **Settings → Set up AI agents**, then start a fresh agent session
   in a Terminal Canvas card.
2. In Claude Code, run `/terminal-canvas:watch-background-shells`, optionally followed by the shells to
   watch. In other agents, ask to watch the background shells. An agent that does not report output
   files for its background shells cannot show them this way.
3. The cards only read the output, so Ctrl+C in a card or closing it leaves the shell running. A card
   does not close or stop by itself when its shell ends.

See [the skill](../skills/terminal-canvas/skills/watch-background-shells/SKILL.md).

## Sandboxes

Each terminal's request folder is in the system temporary folder, which agent sandboxes commonly allow
writing to. If a sandbox still blocks the write, `tc-hook` exits 1 (`unavailable`), names the
folder, and says to run the command outside the sandbox. Approve the command, or allow writes to
`TC_LAUNCH_DIR` (outside the canvas, to the app data folder's `launch-requests`).

A new terminal is an ordinary terminal: it does **not** inherit the requesting agent's sandbox,
approval rules, or permission mode. An agent allowed to run `tc-hook new-terminal` can therefore run
commands outside its sandbox. If you rely on a harness sandbox, make that harness ask before running
`tc-hook`, for example with a rule that requires approval for the command.

## Security

Requests travel only through owner-only folders, never through terminal output, so viewing a file or
a remote session cannot open a terminal or write to another card. Any program running as you can
write those folders, just as it could start processes itself. The app
validates each request again, takes each one once, opens at most four per inbox every half second,
and discards requests left while it was closed. Answers and logs are written only for requests the
app took from an inbox, into that same inbox; the UI never chooses a path. A terminal's request
folder is removed when that terminal ends.
