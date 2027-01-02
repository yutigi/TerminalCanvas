# ADR: Open files from terminal links and folder cards, granting only what the user clicked

**Status:** Accepted for Windows. Not run on macOS or Linux yet
**Date:** 2027-01-02

## Decision

- **A click grants access,** as the file picker does for [editor cards](editor-cards.md). `editor-link` resolves a
  clicked path and adds that one file to the opened files. Terminal output alone opens nothing. Output can choose what a
  link points to, including a label over another address, so the editor card shows the whole path.
- **Folders are granted the same way:** picked in the dialog, taken from a terminal's current folder, or opened with the
  card's button. A workspace file that names a folder grants nothing. Only disk paths are accepted, and links that lead
  to a network path are not followed.
- **Change marks come from `git status`,** run every two seconds for the cards on the current canvas, with
  `--no-optional-locks` so it never holds the index lock an agent needs, and `core.fsmonitor=false` so a repository's
  settings cannot name a program to run. Without Git, files newer than the card are still highlighted.
- **Polling, not file system notifications,** for the reason editor cards poll.
- **It splits a card with terminals** by joining their bundle, on a side only. Versions without this reject a bundle
  with anything but terminals, so `bundles` keeps each bundle's terminals and `folderBundles` holds the whole of one
  with folder cards, as `websiteDock` does for the dock. Editor cards bundle in the same way, and both kinds can be
  pinned in the dock through `websiteDock`.
- **The card is a marked note:** `{ "type": "note", "text": "<folder>", "explorer": { "open": [...] } }`.
  Older versions show the path as a note.

## Consequences

- Other Git settings that run programs, such as a clean filter in `.git/config`, still apply, as they do in any Git tool.
  Cloning a repository does not copy them, but unpacking an archive of one does.
- A relative path printed by a program that changed folder without telling the shell may not be found.
- Path detection is a list of extensions, so a word such as `Node.js` is underlined on hover and reports that no file was found.
