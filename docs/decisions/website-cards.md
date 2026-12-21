# ADR: Show websites in native WebView2 views owned by the host

**Status:** Accepted for Windows; macOS and Linux show a placeholder
**Date:** 2026-12-21
**Issue:** [#107](https://github.com/yutigi/TerminalCanvas/issues/107)

## Context

Issue #107 asks for live website cards, based on WebCanvas. An `iframe` cannot do it: many sites
refuse framing, and the app's CSP allows none. Each site therefore needs a native view, which sits
above the whole renderer and ignores CSS, z-order, and dialogs. The issue asked for a spike first.

## Decision

- `src-tauri/src/website_views.rs` creates one WebView2 controller per open page through
  `webview2-com`, each in its own child window of the main window.
- All pages share one InPrivate session, with a separate data folder (`website-webview`) and browser
  process. Cookies and sign-ins end with the app.
- `src/websites.js` decides which pages may be live and sends the host the complete list with a
  sequence number (`website-sync`). The host closes pages missing from it and ignores a late list.
- A card that is not live shows a JPEG from `CapturePreview`. Pictures stay in memory only.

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

**Not verified:** macOS (`WKWebView`), Linux, display scales other than 100%, moving between displays
of different scale, IME input, and physical key presses for the shortcuts below. The test tools send
keys through the debugging protocol, which bypasses WebView2's accelerator event.

## When a page is live

The whole content area must be inside the canvas, at rest for 150 ms, at 50% zoom or more, on the
active canvas, with no dialog open and no drag or drawing tool active. No toolbar, menu, minimap, message,
card, item, or line may overlap it. Nine points in the card are also hit-tested, which catches
controls added later that nobody listed.

Eight pages can be open. Another one closes the page unused longest on a canvas that is not shown;
if there is none, the card says so. The host enforces the same limit.

## Security

Websites get no Tauri IPC, app command, capability, or host object, and web messages are off. The
main window's checks, capability, and CSP are unchanged; two commands were added for the main webview.

| Request | Result |
| --- | --- |
| Navigation other than HTTP(S), or with credentials in the address | Canceled |
| New window | Canceled, with **Open here** in the card |
| Permission, screen capture, download, external app link | Denied or canceled |
| Invalid certificate | Canceled, with no way past it |
| Password saving, autofill, developer tools | Off |

Each denial is explained in the card. SmartScreen stays on. A page can still reach servers on this
computer and the local network, as in any browser.

## Workspace format

A website is saved as a sticky note whose text is the address, with `website: true`. Format 3 does
not change. A new item type would have made older versions reject the whole file.

- Older versions show the address as a note, and drop the mark if they save the workspace.
- A mark on anything but a note holding a valid address is ignored, and the item opens as it is.
- The address follows the page. Undo never moves an open page back to an earlier address.

## Keyboard

Enter types in the selected website. A page keeps every key except these:

| Shortcut | Action |
| --- | --- |
| Ctrl + Shift + E | Return to the canvas |
| Ctrl + L | Edit the address |
| Ctrl + Shift + F | Focus on or off |
| Ctrl + Shift + P | Find a terminal |
| Ctrl + Shift + Page Up / Page Down | Switch canvas |

## Consequences

- macOS needs its own `WKWebView` module and spike. Linux needs a layout that allows overlapping views.
- Persistent sign-ins, OAuth pop-ups, extensions, and agent access to pages stay out of scope.
