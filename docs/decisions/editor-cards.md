# ADR: Edit files in CodeMirror cards, through a host that opens only what the user chose

**Status:** Accepted for Windows. Not run on macOS or Linux yet
**Date:** 2027-01-02
**Issue:** [#108](https://github.com/yutigi/TerminalCanvas/issues/108)

## Context

Issue #108 asks for a light code editor on the canvas, beside the terminal or agent that works on the file.
The renderer has no file access and a strict CSP (`script-src 'self'`), the canvas is zoomed with CSS transforms,
there is no bundler, and older versions reject unknown item types in a format 3 workspace.

## Decision

- **CodeMirror 6.** `src-tauri/build.rs` joins the CommonJS builds of 24 pinned npm packages into
  `src/vendor/codemirror.js`, behind a small `require`. The file loads with the first editor card.
- **The host owns files.** `src-tauri/src/editors.rs` has four commands: pick, open, save, and check. The actor keeps
  the paths the user opened in this run of the app, through the file dialog or a card's **Open file** button.
  Every other path is refused, so a workspace from someone else can list files but not read or write them.
- **A save names the version it replaces.** A version is the file's size, modification time, and
  SHA-256 hash. Before it writes, the host reads the file again, and if the content differs it writes nothing and the card
  asks. Writes go to a temporary file that then replaces the original. `tc_core::text_files` holds these rules.
- **Bytes stay as they were.** The card keeps the encoding, the byte order mark, and each line ending, so a mixed file only changes where it was edited.
- **Checks poll.** Every two seconds, and when the window gets the focus, the renderer asks whether its open files changed.
  The host compares the size and time first, and the content only if those differ.
- **The card is a marked note,** like website cards: `{ "type": "note", "text": "<path>", "editor": { "top", "line", "column" } }`.
  Versions without editor cards open the workspace, show the path as a note, and drop the mark if they save.

## Options considered

| Option | Result |
| --- | --- |
| CodeMirror 6 | Chosen. It passed the three checks in the issue (below). |
| Monaco | Not tried. It is several times larger and runs its language services in web workers, which a light editor does not need. |
| A bundler for the renderer | Rejected. One generated file does not justify a build step for all of `src/`. |
| An `editor` item type, or format 4 | Rejected. Older versions could not open the workspace. |
| File system notifications | Left out. They need a watcher per folder and miss changes on some network drives. Asking for the size and time of a few files is cheap. |

## Checks from the issue

Run in the real app on one Windows 11 machine with WebView2, and kept in `tests/e2e/editors.test.cjs`.

| Question | Result |
| --- | --- |
| CSP | No violations, and `tauri.conf.json` is unchanged. |
| Zoom | Clicks, drag selection, and the drawn cursor match the text at 35%, 60%, 100%, 125%, and 150%. |
| IME | Composition and its commit land at the cursor at the same zoom levels. The test drives it through the debugging protocol, not an installed input method. |
| Bundling | `build.rs` joins the packages without a bundler. |

**Not verified:** macOS and Linux, a real input method (Windows or macOS), and display scales other than 100%.

## Answers to the open questions

- **Tabs:** no. One file per card, because cards are what the canvas arranges.
- **Unsaved changes after a crash:** not kept. Storing them means writing file contents to the app's data folder,
  which the workspace rules avoid. The app asks before every normal way to lose them.
- **Agents opening files through `tc-hook`:** no. It would let a program grant itself what the user should choose.
- **Click on a path in a terminal:** added later. See [file links and folder cards](explorer-cards.md).

## Consequences

- After a restart, each card needs one click on **Open file** before it shows its text.
- In a browser and over SSH, a card shows its path. The remote server has no file commands.
- Undo, and layout changes from a browser, are refused while they would remove a card with unsaved changes. A card whose
  file was deleted counts as unsaved, because it holds the only copy of the text.
- Windows does not wait for the app's question when the user signs out, so unsaved changes are lost then.
- A change that keeps both a file's size and its modification time is noticed only when the card saves.
- Other encodings, such as Windows-1252 or UTF-16 without a byte order mark, are refused instead of guessed.
