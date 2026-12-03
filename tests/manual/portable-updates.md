# Portable and installed update checks

These checks cover issue #81 and need two signed releases: an older version `A` and a newer
version `B`, both built by `.github/workflows/publish.yml` with the real signing key. Publish `B`
as the latest release only after `A` is installed and running. Use a clean Windows 11 account
without administrator rights. Record each result, with the versions and the release URLs, in the
pull request or the migration plan. Local unit tests and the scripted launcher run below do not
replace these checks.

Before you start, note the app data folder `%APPDATA%\terminal-canvas\`. Open a workspace in `A`
with an image, a note, and two plain shells, and leave one shell running.

## Installed copy (NSIS)

1. Install `A` with `Terminal-Canvas_A_x64-setup.exe`, start it, and set up the workspace.
2. Publish `B`. Within a minute of restarting `A` (the first check runs after 20 seconds), the top
   bar shows **Restart to update**.
3. Click it. Confirm that it asks before stopping the running shell, then accept.
4. `B` starts on its own. Check the sidebar version, the layout, the image, and the settings.
5. Start a shell, run `tc-hook new-terminal` (see `docs/agent-launch.md`), and check that a linked
   terminal opens.
6. In `B`, choose **Check for updates** in the Settings menu. The top bar briefly shows
   **Checking for updates…**, then a message says `B` is up to date. Disconnect from the network
   and check again: the message says the check failed and why, and the Settings item keeps it.

## Manual check and progress

1. With `B` published, start a fresh install of `A` and, before the automatic check at 20 seconds,
   choose **Check for updates** in the Settings menu.
2. The top bar shows
   **Checking for updates…**, then **Downloading B · N%** counting up, **Verifying B…**, and for
   the portable folder **Preparing B…**, then **Restart to update**, with a message that `B` is
   ready. The Settings item shows the same step while it runs and cannot start a second check.

## Relocated portable folder

1. Extract `Terminal-Canvas_A_x64_portable.zip` into a new folder whose path has spaces and
   non-ASCII characters, start the top-level `Terminal Canvas.exe`, then close it.
2. Move the whole folder somewhere else and start it from there. Check that it contains only the
   launcher and `versions\active.json` and `versions\A\`.
3. Publish `B`. Wait for **Restart to update**; check that `versions\B\` now holds exactly
   `Terminal Canvas.exe` and `tc-hook.exe`, and that `active.json` still names `A`.
4. Restart. Check that `B` opens with the workspace, the image, and the settings; that
   `active.json` names `B` with `"previous": "A"` and `"confirmed": true`; and that `versions\A\`
   is still present.
5. Check agent hooks in `B`: start a shell and run `tc-hook new-terminal`. In a Claude or Codex
   session, check that the session ID is recorded (the card shows its AI session).

## Recovery

Repeat from a fresh copy of the portable folder at `A` for each case.

- **Interrupted download.** Disconnect the network while the update downloads. Nothing is written
  to `versions\`, and the app offers the update after reconnecting and restarting.
- **Interrupted staging.** End `Terminal Canvas.exe` (version `A`) in Task Manager while
  `versions\.stage-*` exists. Start the launcher: `A` starts, and the staging folder is gone after
  it opens.
- **Interrupted activation.** Click **Restart to update**, and end the launcher process as soon as
  it appears. Start the launcher again: it either starts `A` (no switch yet) or puts `B` on trial;
  in both cases a matching app and hook start.
- **Failed first start.** Replace `versions\B\Terminal Canvas.exe` with a copy of
  `versions\B\tc-hook.exe` after staging and before restarting. Restart: a message says that `B`
  closed before it finished starting and that `A` will start; `A` starts, `active.json` records
  `"failed": "B"`, `versions\B\` is gone, and the top bar only offers **Update available**.
- **Read-only folder.** Deny your account write access to `versions\` (Properties → Security). The
  top bar shows **Update available**, which opens the release page; `A` keeps working.
- **Invalid signature.** Serve a `latest.json` whose `windows-x86_64-portable` signature belongs to
  another file (for example through a local HTTPS proxy). The update is not offered, and nothing is
  written to `versions\`.
- **Mismatched version.** Point `windows-x86_64-portable` at the portable ZIP of another release.
  The signed-version check rejects it, and nothing is written to `versions\`.

## Scripted launcher run (development only)

This exercises the real launcher and an `e2e` app with an isolated profile; it never touches user
data or the network. Build `cargo build -p terminal-canvas -p tc-hook -p tc-launcher --features
terminal-canvas/e2e`, copy `tc-launcher.exe` to `<folder>\Terminal Canvas.exe`, put
`terminal-canvas.exe` (renamed `Terminal Canvas.exe`) and `tc-hook.exe` in
`<folder>\versions\<version>\`, set `TC_E2E_ROOT=<folder>`, and start the launcher. A version on
trial is confirmed once the window loads; `Terminal Canvas.exe --activate <version>` waits for
`versions\.lock` before switching; a version whose app exits at once is rolled back.

To check a portable ZIP from `cargo xtask package` against the app's update checks and
extraction, run `TC_PORTABLE_ZIP=release/<zip> cargo test -p terminal-canvas --lib -- --ignored
built_portable_zip`.
