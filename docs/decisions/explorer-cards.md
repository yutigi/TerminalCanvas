# ADR: Open files from terminal links and folder cards, granting only what the user clicked

**Status:** Accepted for Windows. Not run on macOS or Linux yet
**Date:** 2027-01-02

## Decision

- **A click grants access,** as the file picker does for [editor cards](editor-cards.md). `editor-link` resolves a
  clicked path and adds that one file to the opened files. Terminal output alone opens nothing. Output can choose what a
  link points to, including a label over another address, so the editor card shows the whole path.
- **Folders are granted the same way:** picked in the dialog, taken from a terminal's current folder, or opened with the
  card's button. A workspace file that names a folder grants nothing. Only paths on a drive letter are accepted, mapped
  network drives included, and links that lead to a network path are listed but not followed. The host reads each link
  itself to find out, because letting Windows follow one would already sign in to the server it names.
- **Change marks come from `git status`,** run every two seconds for the cards on the current canvas, with
  `--no-optional-locks` so it never holds the index lock an agent needs. A repository's settings can name programs for
  Git to run, and an unpacked archive brings its own, so looking at a folder turns those off: `core.fsmonitor=false`,
  empty commands for every filter set in the repository, and no fetching of objects a partial clone left out. Filters
  from the user's own settings, such as Git LFS, still run. Without Git, files newer than the card are still highlighted.
- **Polling, not file system notifications,** for the reason editor cards poll.
- **It splits a card with terminals** by joining their bundle, on a side only. Versions without this reject a bundle
  with anything but terminals, so `bundles` keeps each bundle's terminals and `folderBundles` holds the whole of one
  with folder cards, as `websiteDock` does for the dock. Editor cards bundle in the same way, and both kinds can be
  pinned in the dock through `websiteDock`.
- **The card is a marked note:** `{ "type": "note", "text": "<folder>", "explorer": { "open": [...] } }`.
  Older versions show the path as a note.

## Consequences

- A file that only a repository's own filter would make equal, such as one from `git lfs install --local`, can be marked
  as modified. A repository whose filter has `=` in its name, and Git before 2.26, show no change marks.
- Changes inside a submodule are not marked, only a submodule that is at another commit. Finding them would use the
  submodule's own settings.
- A relative path printed by a program that changed folder without telling the shell may not be found. Outside a Git
  repository, only the terminal's own folder is searched.
- Path detection is a list of extensions, so a word such as `Node.js` is underlined on hover and reports that no file was found.
