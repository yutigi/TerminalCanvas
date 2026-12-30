# Repository Guidelines

Terminal Canvas uses Tauri 2 and Rust. The migration plan records which validation gates have
passed; keep unverified Windows and manual results explicit.

## Layout

- `src/`: shared HTML/CSS/JavaScript renderer and `bridge.js`; no runtime CommonJS host files.
- `crates/tc-core/`: pure validation, recovery, session/OSC parsing, assets, and directories.
- `crates/tc-pty/`: PTYs, shell integration, process cleanup, backpressure, and cwd polling.
- `crates/tc-hook/`: standalone native hook shipped next to the desktop executable.
- `crates/tc-launcher/`: the portable Windows folder's `Terminal Canvas.exe`; it starts
  `versions/<version>/` and applies staged updates (layout and sequence in `tc_core::portable`).
- `src-tauri/`: commands, platform services, protocol, window/lifecycle, and one host actor.
- `xtask/`: syntax/check/icon/Windows packaging tasks.
- `skills/terminal-canvas/`: agent-neutral skill for linked terminals and agent handover via
  `tc-hook new-terminal`; keep it in step with `docs/agent-launch.md`. Its plugin manifest names the
  nested skill `terminal-canvas:watch-background-shells` in Claude Code. The app embeds every file
  (`tc_core::skills`) and installs it from the agent setup; e2e builds install only inside the profile.
- `tests/`: UI unit tests, golden fixtures, and Windows E2E tests. Frozen Node compatibility oracles
  in `tests/reference/node-host/` are dev-only and must never be imported by the app.
- `vendor/portable-pty/`: pinned, licensed upstream source with a documented three-file Windows patch.

## Commands

Rust 1.95 is pinned; use Node 22.12+ for dev-only packages, UI tests, and Windows Playwright.
Install with `npm ci`, build `cargo build -p tc-hook`, then `cargo run -p terminal-canvas` or
`npm start`. `cargo xtask check` runs required local checks; `npm test` runs UI tests.
`cargo xtask icons [--check]` regenerates/verifies native icons. Windows E2E requires the hook,
`cargo build -p terminal-canvas --features e2e`, PowerShell 7, then `npm run test:e2e`.
Locally, run it out of sight with `npm run test:e2e:headless`; `scripts/headless.ps1` does so for any command.
`cargo xtask package-windows` needs MSVC/Windows SDK and the pinned Tauri CLI in the README.
`cargo xtask package [--target <triple>] [--updater]` builds this platform's packages into `release/`;
`--updater` signs them with `TAURI_SIGNING_PRIVATE_KEY`. `cargo xtask release` verifies every signed
package against the committed key and writes `latest.json`. After CI passes on `main`,
`.github/workflows/publish.yml` reserves a patch version, builds signed packages, and publishes.
Complete required manual release checks before merging to `main`. A higher workspace version on
`main` requests a major or minor release. Include a GIF or PNG demo in
`docs/announcements/<feature>/` for each user-visible feature, with its announcement JSON and
instructions or sample files. See [Adding a feature demo](README.md#adding-a-feature-demo).

## Constraints

Keep workspace format 3 compatible with Electron-era files and migrations from formats 1/2.
Preserve validation order/messages, UTF-16 limits, serialized defaults, and the renderer API.
Use four spaces in JavaScript and standard Rust formatting/lints. Add meaningful behavior and
regression tests. Regenerate golden fixtures intentionally and review their diff.

The Rust actor owns mutable host state; OS operations stay behind host validation. Keep capabilities
limited to the local main webview and app commands; retain CSP/navigation/permission restrictions.
Test profiles, controlled CLI substitutes, and generated output must remain separate from user data.
The `e2e` feature defaults to an isolated profile and is forbidden in release builds.

Update checks (`src-tauri/src/updates.rs`) run only in release builds; debug, test, and `e2e` builds
must never contact the endpoint. The renderer uses the host's `update_check`, `update_install`
and `update_demo` commands. The host restricts demo requests to release assets named by the current
offer and the updater plugin's JavaScript commands stay ungranted. The workspace version comes from
the root `Cargo.toml`. The updater private key is a repository secret, never a file; `plugins.updater.pubkey`
is its public half, and changing it strands every installed copy.

Ignore `node_modules/`, `target/`, `.cache/`, `release/`, `src/vendor/`, and generated sidecars/schemas/command permission descriptors.
Never commit credentials or local configuration. Use concise imperative commit subjects; PRs should
state purpose, validation, limitations, and include visible-behavior evidence where applicable.
All three CI runners, ten native Windows E2E passes, manual desktop checks, and clean-machine
installer/portable checks remain required; local or source-only checks cannot substitute for them.

`npm run test:layout -- --verify-regression` compares the immutable JavaScript UI with current Chromium and native WebKit on macOS. It needs Xcode command line tools and an external Electron test executable (`--electron=...`); use `--reference-repo=...` for an exported tree without Git history. See `tests/visual/README.md`. Generated PNGs and geometry belong under `.cache/`.
