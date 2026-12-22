---
name: watch-background-shells
description: >-
  Show the background shells this agent session is running (dev servers, builds, test runs, log
  tails) in linked Terminal Canvas cards that follow their live output. Use when TERMINAL_CANVAS=1
  and the user asks to watch, follow, show, or see the output of your background shells, tasks, or
  jobs on the canvas. To watch a command or log the user names, use the terminal-canvas skill's
  "start watcher" instead.
---

# Watch background shells

A background shell you start writes to a file the user cannot easily see. This skill opens one
linked card per running background shell, and that card follows the shell's output file. It only
reads: the shells keep running, and closing a card stops nothing but the view.

Text after the invocation, if any, names which shells to watch (an ID, or words from the command or
description). Without it, watch every background shell of this session that is still running.

## 1. List the shells

Use what this session already knows. Your harness gave each background shell an ID and usually an
output file when it started; Claude Code reports it as "Output is being written to: <path>". Leave
out shells you were told have finished, subagents, and shells that already have a watcher card from
this session, unless the user closed that card.

- Use only paths your harness reported in this session. Do not guess a path or search the temporary
  folder: files there can belong to other sessions.
- Check that each file exists. If a shell has no output file, say it cannot be watched. Do not
  restart it to get one.
- If nothing is left, say so and open nothing.
- For more than three shells, list them and ask which to watch before opening any card.

## 2. Open one card per shell

Every card needs `TC_HOOK` and `TC_LAUNCH_DIR`. If either is empty, find the hook and pass
`--parent "$TC_CARD_ID"` as the `terminal-canvas` skill describes in its section 1. If
`TERMINAL_CANVAS` is empty, you are not in a card: say so and give the user the follow command.

The follow command is typed into the **new card's shell**: PowerShell on Windows, even when you
launch from Git Bash, and the login shell elsewhere. Use the absolute output path, in the form that
shell reads (`C:\...` on Windows). In PowerShell write a `'` in the path as `''`; in a POSIX shell
write it as `'\''`.

| Card's shell | Follow command |
| --- | --- |
| PowerShell | `Get-Content -LiteralPath '<output file>' -Encoding utf8 -Tail 200 -Wait` |
| POSIX | `tail -n 200 -f '<output file>'` |

Title the card `Watch: <what the shell does>`, for example `Watch: dev server`.

From Bash, including Git Bash on Windows:

```bash
"$TC_HOOK" new-terminal --profile shell --title "Watch: dev server" --command "<follow command>" --json
```

From PowerShell:

```powershell
& $env:TC_HOOK new-terminal --profile shell --title "Watch: dev server" --command "<follow command>" --json
```

Launch each card once. Leave out `--log`, because the output is already in a file.

## 3. Report

For each shell, give its ID, the card's title and `card` ID, and any `warning` word for word. Then
say once that a card keeps waiting after its shell ends, and that Ctrl+C in the card or closing it
stops only the view.

- `unconfirmed`: the card may still open. Ask the user to check the canvas; do not launch it again.
- Any other status than `opened`: that card did not open. Give `error` and the follow command to run
  by hand, and do not retry on your own.

Do not poll the output files or wait on the cards afterward; carry on with your work. Never type into
a watcher card, stop a background shell, or close a card unless the user asks.
