# ADR: Show websites in native views owned by the host

**Status:** Accepted for Windows. The macOS code is written and type-checked but has not run yet. Linux shows a placeholder
**Date:** 2026-12-21
**Issue:** [#107](https://github.com/yutigi/TerminalCanvas/issues/107)

## Context

Issue #107 asks for live website cards, based on WebCanvas. An `iframe` cannot do it: many sites
refuse framing, and the app's CSP allows none. Each site therefore needs a native view, which sits
above the whole renderer and ignores CSS, z-order, and dialogs. The issue asked for a spike first.

## Decision

- `src-tauri/src/website_views.rs` creates one WebView2 controller per open page through
  `webview2-com`, each in its own child window of the main window.
- `src-tauri/src/website_views_macos.rs` does the same on macOS with one `WKWebView` per page, placed above
  the main webview in its parent view. Pages share one data store of their own, which is persistent on macOS 14 or later.
- On Windows, all pages share one profile, with a separate data folder (`website-webview`) and browser
  process. It keeps cookies and sign-ins; the first version used an InPrivate session, which ended them with the app.
- `src/websites.js` decides which pages may be live and sends the host the complete list with a
  sequence number (`website-sync`). The host closes pages missing from it and ignores a late list.
- A card that is not live shows a JPEG from `CapturePreview` or `takeSnapshot`. Pictures stay in memory only.

## Options considered

| Option | Result |
| --- | --- |
| Tauri child webviews (2.12.5) | Rejected. `Window::add_child` needs the `unstable` feature, which also changes how the main webview is hosted, and Tauri injects its IPC script into every page. |
| `wry` child webviews | Rejected. Dropping any child removes the parent's subclass that the main webview uses for resizing and focus, and creation runs a nested message loop inside the actor's callbacks. |
| WebView2 directly | Chosen. No bridge exists to remove, and every request event is available. It needs its own code per platform. |

The first two rows come from reading the pinned sources, not from a prototype.

## Spike results

Measured on one Windows 11 machine at 100% display scale with WebView2 159, in a debug build.

| Question | Result |
| --- | --- |
| Framing | A page with `X-Frame-Options: DENY` and `frame-ancestors 'none'` loads and takes input. |
| Position and zoom | The page matches its card within 2 CSS pixels, and its layout width stays the same when the canvas zooms. |
| Layering | A capture of the window shows the page over its card, and the picture beneath a dialog. |
| Snapshots | `CapturePreview` works while the page is parked outside the window; the page then stops rendering. |
| Memory | About 170 MB for one page and 320 MB for eight small ones, on top of the app's own webview. |
| CPU | An animated page used up to 91% of one core while live and 0.4% once hidden. |
| Idle canvas | No measurable cost with one page open. Checking on every frame cost 9% of a core, so checks run only after a change and stop when cards rest. |

**macOS has not been run.** The code was written on Windows and checked with `cargo clippy --target
x86_64-apple-darwin`, which does not link or start it. `src-tauri/tests/website_views_macos.rs` tests it on
real `WKWebView` pages and runs with `cargo test` on macOS. Layering under dialogs, memory, CPU, Retina
scale, Stage Manager, and full screen still need a manual check on a Mac.

**Not verified on Windows:** display scales other than 100%, moving between displays
of different scale, IME input, and physical key presses for the shortcuts below. The test tools send
keys through the debugging protocol, which bypasses WebView2's accelerator event.

## When a page is live

The whole content area must be inside the canvas, at rest for 150 ms, at 50% zoom or more, on the
active canvas, with no dialog open and no drag or drawing tool active. No toolbar, menu, minimap, message,
card, item, or line may overlap it. Nine points in the card are also hit-tested, which catches
controls added later that nobody listed.

A pinned page only has to fit the dock: canvas position, zoom, items, and Focus do not hide it.

Eight pages can be open, counting each tab. Another one closes the page unused longest in a tab or canvas that is not shown;
if there is none, the card says so. The host enforces the same limit.

Offload in the card's bar leaves the page out of the list sent to the host, which closes it, until the user
resumes it. This lasts for the session only and is not saved.

## Tabs

A card can hold up to 32 tabs, listed along the top or down the left side. Each tab is a page of its own to the host, which
knows nothing about tabs: the first uses the card's ID and the others add a number to it. Only the tab in front can be live;
the others stay open and hidden. The list is ordinary HTML beside the page, never over it. A blocked new window can be
opened in a new tab, which loads its address without a link to the page that asked for it. Undo does not reopen a closed tab.
A new tab stays empty until an address is entered. It exists in the renderer only: a card is saved by its address, so an empty tab is not saved and cannot be a card's only one.

## Import from Chrome and Edge

`tc_core::browsers` reads a chosen profile's `Bookmarks`, the default search engine in its preferences, and the files of its 1Password
extension. The result is `browser-import.json` in the app's data folder; workspaces do not contain it. The renderer names a
profile by ID and never sees or sends a path.

- **Sign-ins are not imported.** Both browsers encrypt cookies and passwords for themselves only, and getting around that is what
  password stealers do. Website cards keep their own sign-ins instead, and **Sign out of all websites** clears them.
- **1Password** runs from a copy in `website-extensions/`, because a browser update deletes the folder it came from. A newer version in
  the browser is copied when the app starts; WebView2 keeps the extension's data, since its ID stays the same.
- WebView2 has no extension toolbar, so `website_profile.rs` opens the extension's pages in a window of their own. It allows only that
  extension and HTTP(S), with the same denials as a card. Only the app and the extension can open it, not a website.
- Bookmark suggestions are ordinary HTML over the page, so the card shows its picture while the list is open.

Checked with the real extension 8.12 in WebView2 159: it installs and shows its setup. A stand-in
extension covers the rest in the end-to-end tests. **Not verified:** signing in to an account, the menu in login fields, filling a login, passkeys, and unlocking through the 1Password desktop app. `WKWebView` runs no Chrome extensions.

## Search and suggestions

Words in an address bar are searched with Google unless another engine was imported. As in Chrome, Google's suggestions show while
typing. `website_suggest.rs` asks for them, since the renderer's CSP allows no other server. The request holds the typed words only: no
cookies, and no sign-in from the cards. The renderer asks only when Google is the engine, the setting is on (it is by default), and the text is a search and
not an address. End-to-end builds ask only a server that the test names. The endpoint is undocumented; without an answer, the list
shows bookmarks and the search itself.

## Security


Websites get no Tauri IPC, app command, capability, or host object, and web messages are off. The
main window's checks, capability, and CSP are unchanged; two commands were added for the main webview.

| Request | Result |
| --- | --- |
| Navigation other than HTTP(S), or with credentials in the address | Canceled |
| New window | Canceled, with **Open here** and **Open in new tab** in the card |
| Permission, screen capture, download, external app link | Denied or canceled |
| Invalid certificate | Canceled, with no way past it |
| The browser's own password saving, autofill | Off on Windows; `WKWebView` offers neither by default |
| Developer tools | Only when the user presses F12; the browser's own shortcuts and menu item stay off on Windows |

Each denial is explained in the card. SmartScreen stays on in Windows. A page can still reach servers on this
computer and the local network, as in any browser.

On macOS, `src-tauri/Info.plist` sets `NSAllowsArbitraryLoadsInWebContent`, because App Transport Security
otherwise blocks plain HTTP pages. It applies to web views only. `WKWebView` gives no event for location or
notification requests, so those are refused without a message. JavaScript dialogs and file inputs do nothing.

## Workspace format

A website is saved as a sticky note whose text is the address, with `website: true`. Format 3 does
not change. A new item type would have made older versions reject the whole file.

- Older versions show the address as a note, and drop the mark if they save the workspace.
- A mark on anything but a note holding a valid address is ignored, and the item opens as it is.
- A canvas with a pinned website saves its whole dock as `websiteDock`, and `dock` with the terminals only,
  because older versions reject a dock with anything else in it. A `websiteDock` that does not match is ignored.
- Tabs are saved as `tabs` (ID and address each), `tab` (the ID in front), and `tabSide: "left"`. The note's text is always
  the address in front, so versions without tabs keep that one. Tabs that do not match the text are ignored.
- The address follows the page. Undo never moves an open page back to an earlier address.

## Keyboard

Enter types in the selected website. A page keeps every key except these (Cmd also works on macOS):

| Shortcut | Action |
| --- | --- |
| Ctrl + Shift + E | Return to the canvas |
| Ctrl + L | Edit the address |
| Ctrl + Shift + F | Focus on or off |
| Ctrl + Shift + P | Find a terminal |
| Ctrl + Shift + Page Up / Page Down | Switch canvas |
| Ctrl + T / Ctrl + W | New tab / close the tab, and the card with its only tab |
| Ctrl + Tab / Ctrl + Shift + Tab | Next / previous tab |
| F12 | Open the page's developer tools |

F12 also works with the card selected, and the footer then shows a hint for it. On Windows the host calls `OpenDevToolsWindow`. WebKit has no public way
to open its inspector, and the private one can dock over the app, so on macOS F12 sets `inspectable` (13.3 or
later) and the card points to Safari's Develop menu. The app's own webview is not affected.

## Consequences

- Each platform has its own module, so a change to the rules must be made in both. Linux needs a layout that allows overlapping views.
- Sign-ins on disk are protected by the user's account on the computer only, as in a browser.
- 1Password can read and change every page in a card, as in the browser it came from.
- OAuth pop-ups, other extensions, and agent access to pages stay out of scope.
