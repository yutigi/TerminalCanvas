# Terminal Canvas

A desktop canvas for managing multiple AI terminals, hosted by Tauri 2 and Rust with xterm.js.
Keep independent shells, Claude Code, Codex, Gemini CLI, and custom commands in movable cards.
On Windows and macOS, live websites can sit on the same canvas.

![Terminal Canvas desktop UI](docs/images/terminal-canvas.png)

## Run locally

Use Rust 1.95 (pinned by `rust-toolchain.toml`) and Node.js 22.12+ for development tools. The golden fixture check needs Node.js older than 22.24, which decodes malformed base64 differently.
Nothing in the shipped application requires Node, Electron, or node-pty.

Platform requirements:

- Windows 10 1809+ or Windows 11: MSVC Build Tools with a Windows SDK and C++20 support, plus the
  WebView2 Runtime. MSVC Spectre-mitigated libraries are not needed.
- macOS: Xcode Command Line Tools.
- Ubuntu/Debian: a C++20 compiler and `libwebkit2gtk-4.1-dev`, `libappindicator3-dev`,
  `librsvg2-dev`, and `patchelf`.

```sh
npm ci
cargo build -p tc-hook
cargo run -p terminal-canvas
```

`npm start` also launches the Rust application. Build the hook before the first launch so shell
integration can capture sessions. `build.rs` copies the pinned xterm files from `node_modules`
and the CodeMirror editor into ignored `src/vendor/`; if dependencies are missing, it asks you to run `npm ci`.
No Tauri CLI or browser preview server is needed for the development loop. AI tools must already
be installed on PATH and authenticated; Terminal Canvas does not install or sign in to them.
On Windows, a tool installed while the app is open is found by terminals started afterwards; stop
and start a terminal that was already running.

The browser-only layout preview has been retired. A normal launch uses the same `terminal-canvas`
configuration folder as the Electron build, preserving its autosave and content-addressed images.
For an isolated test workspace, build/run with `--features e2e`; it always uses a test profile,
even without command-line flags. Release builds reject the `e2e` feature.

## Use the workspace

- Choose **New terminal**, or open the arrow beside it in the sidebar to start with a profile. Set a name, project folder, and optional shell command, then start it.
- Right-click empty canvas space for **New terminal here** and choose a profile. The usual launch form opens; after you press Start, the card appears where you right-clicked, at any zoom. **Find terminal…** opens the searchable terminal switcher; choosing a result highlights and brings the terminal into view. With the canvas focused, the Menu key or Shift + F10 opens the menu at the last background pointer position (or the center of the view). Use Up/Down, Home/End, and Enter to choose; Escape closes it. Clicking elsewhere, scrolling, zooming, or leaving the window also closes it. Right-clicks on terminals, board items, and canvas controls keep their existing behavior. On Windows, WebView2's own browser menu never opens, including its Cut/Copy/Paste menu over terminals and text fields; use the keyboard shortcuts to copy and paste.
- Drag a card's header to move it; drag its lower-right corner to resize. Drag empty canvas or middle-drag to pan.
- Moves and resizes **snap** to the grid and to other elements; the magnet in the canvas toolbar turns this off. See [Snapping](#snapping).
- Scroll a mouse wheel over empty space to zoom at the pointer. On Windows and Linux, two-finger scrolling there also zooms. On a Mac trackpad, two-finger scrolling pans over empty space, terminal cards, and bundles, and pinching zooms. Rest the pointer on the output of the focused terminal for half a second (**Settings › Hover delay** sets 0.1 to 2 seconds) and two-finger scrolling moves that output instead; the up/down arrow in its header lights up. A pan already under way keeps panning, title bars always pan, and so do full-screen programs with no output to scroll. **Settings › Scroll terminal on hover** turns this off on this device. For any terminal, turn on the up/down arrow in its header, or hold Option while scrolling with two fingers. All of these work in Focus view. On macOS, Terminal Canvas adds `--no-alt-screen` to Codex cards and to `codex` or `codex resume` typed in its zsh, fish, or bash terminals, so there is output to scroll. Your own `codex` alias or function takes precedence; add the flag yourself for other forms, such as `codex "a prompt"`. For a kept terminal using tmux, scrolling up opens its output history. Scroll back to the bottom to return to the live prompt. A two-finger pan in Focus view returns to the canvas and moves it. Mouse-wheel scrolling over terminals and scrolling over board items, the minimap, and controls keep their usual behavior. Horizontal-only scrolling and plain scrolling in Focus view do not zoom. A gesture stays with its starting area until you pause, so crossing a terminal does not change zooming into terminal scrolling. Ctrl + scroll (Command on macOS) also zooms the canvas elsewhere; over the selected terminal, it changes that terminal's text size instead.
- Hold Ctrl (Command on macOS) and scroll over the selected terminal to make its text larger or smaller. In **Focus** view this works anywhere. Each wheel notch changes the size by one pixel, from 8 to 32 (the default is 12), and the running program gets the new number of rows and columns. **Ctrl + 0** (Command + 0) in a terminal resets it; Ctrl + − and Ctrl + = still reach the shell. Each terminal keeps its own size, saved with the workspace. **Duplicate** copies it; other new terminals start at the default. Over a terminal that is not selected or has not started, Ctrl + scroll still zooms the canvas.
- Use **Arrange**, **Fit canvas**, and **Focus** to organize your terminals. The sidebar lists every canvas with its terminals: click one to go to it, on any canvas. Long names wrap so you can read them whole. Type in **Find on any canvas** to filter the list by name, profile, or folder.
- **Arrange** lays out terminals joined by lines or arrows as left-to-right flows in connector direction, with branches stacked below. Separate flows stack in order, and unconnected terminals follow in a grid. Terminals keep their sizes and connectors, and the layout starts at the terminals' current top-left corner. Other board items stay put: the terminals move down until they clear notes, text, shapes, and images, but may sit over frames. Arranging again changes nothing, and one undo restores the previous layout. Press **F** to arrange only the selected terminals, notes, text, shapes, and images the same way, keeping them clear of everything else; with nothing selected, F does nothing.
- Select two to four terminals and press **Focus** or **Ctrl + Shift + F** for a split view of them. See [Split view](#split-view).
- Pin terminals in a dock beside the canvas and arrange them in nested splits while you keep working on the canvas. See [Dock](#dock).
- Drop a terminal on another to **bundle** them: one card that holds several terminals in splits and tabs and moves as one. See [Bundles](#bundles).
- Press **Ctrl/Cmd + Shift + 1–9** to save the current view to a slot and **Ctrl/Cmd + 1–9** to jump back to it, on any canvas. See [Location snapshots](#location-snapshots).
- Click the palette (**Color & Theme**) button in a terminal's header to color its frame/title bar. The picker opens only from that button and closes with Escape or a click outside; selecting or typing in terminals never opens it. The same seven colors work across terminals and board items; **Default color** restores the original look. Profile badges keep identifying the terminal's tool. Card colors also appear in the sidebar and minimap.
- Choose **Default theme** above the canvas for all terminals, or **Theme** in that terminal's Color & Theme picker to override it. **Workspace default** clears an override; **Current** explicitly keeps the original theme. Current, Midnight (dark blue), Ocean (dark teal), Forest (dark green), Ember (warm dark), Plum (dark purple), Graphite (high-contrast black), Paper (light), Sand (warm light), and Mist (cool light) include complete ANSI palettes with readable text and colors. **Popular themes** adds ports of Dracula, One Dark and One Light, Monokai and Monokai Pro, Solarized Dark and Light, Nord, Gruvbox Dark and Light, Tokyo Night (Night, Storm, and Moon), Catppuccin (Mocha, Macchiato, Frappé, and Latte), GitHub Dark, Dark Dimmed, and Light, Rosé Pine (main, Moon, and Dawn), Ayu Dark and Mirage, Everforest Dark, Kanagawa Wave, Night Owl, Material Darker, Dark+ (VS Code), Cobalt2, Tomorrow Night and Tomorrow, Oceanic Next, Nightfox, Iceberg Dark, Shades of Purple, Poimandres, Horizon, and Snazzy with their published palettes unchanged, so some of their colors keep the low contrast their authors chose. Where a published palette selects text with the text color itself, selected text is drawn in the background color so it stays readable. **Dracula Official** pairs the same Dracula palette with the interface colors of the official Dracula theme for Visual Studio Code: its darker side, title, and status bars, gray buttons and selections, and pink highlights. **Custom** is your own theme: choosing it the first time opens an editor that starts from the colors shown now. Pick the background, text, cursor, selection, accent, and all 16 ANSI colors with color pickers or hex codes, copy any built-in theme with **Start from**, or paste a Windows Terminal color scheme, VS Code terminal colors, or an xterm.js theme as JSON under **Import colors**. A preview shows the result and warns when text contrast falls below 4.5:1. Each workspace keeps one custom palette, shared by every terminal set to Custom; **Edit** beside a Custom theme changes it for all of them. A theme other than Current also colors the terminal's whole card (title bar, folder row, border, and buttons), and the workspace's **Default theme** colors the whole app: sidebar, top bars, canvas, toolbars, menus, and dialogs. Current keeps the original look. Changes apply immediately, preserving running shells and scrollback. Themes and colors are saved in the workspace and support undo/redo. Duplicate copies the source card's color and theme override.
- Use **Hide sidebar** or **Show sidebar** in the top bar, or press **Ctrl/Cmd + Shift + B**, including while typing in a terminal. In compact windows, the button displays a sidebar icon. Click the arrow beside a canvas in the sidebar to fold its terminals away; its terminal count stays visible. Press **/** outside text fields and terminals to reveal the sidebar search. Folded canvases and the hidden sidebar are remembered on this device. Focus mode hides the sidebar automatically, and toggling it or opening sidebar search there only reveals it for that Focus visit.
- Move between terminals from the keyboard with **Ctrl + Alt + Shift + arrow keys**, even while typing in one. See [Keyboard navigation](#keyboard-navigation).
- Use the bottom-right **minimap** to locate terminals and see the current view. Click to recenter or drag the view rectangle to pan; with the minimap focused, use arrow keys (Shift for larger steps). Toggle it from the canvas toolbar. It hides when the canvas is empty or in Focus mode.
- Use **Duplicate** in a card header or **Ctrl + Shift + D** to start a fresh plain shell in that terminal's current directory. It gets a separate process and empty output; the source launch command and AI session are not copied. Ctrl + D keeps its normal terminal behavior.
- **Browse** opens at the valid folder displayed in the creation dialog. Invalid or unavailable paths fall back to home, then the app's working directory; canceling preserves the input.
- Use the card's stop/start controls to end or relaunch its shell. Closing a running card asks before stopping it.
- Click a terminal hyperlink or a plain `http://` or `https://` address to open it directly in your default browser. Dragging across it selects text instead. Unsupported schemes and URLs containing credentials are blocked. An address that a program splits across lines itself opens only up to the break. In terminals kept running through tmux, named hyperlinks need tmux 3.4 or later.
- Drag to select terminal text at any canvas zoom; dragging a terminal scrollbar thumb while zoomed away from 100% still moves at the wrong speed, so use the mouse wheel there.
- In a terminal, **Ctrl + C copies selected text**; with no text selected, it sends the shell interrupt. Click inside the terminal to clear a text selection before interrupting. **Ctrl + V pastes** clipboard text. Ctrl + Shift + C/V also copy/paste; explicit copy with no selection leaves the clipboard intact. These shortcuts work in both canvas and fullscreen **Focus** views and leave text fields and canvas shortcuts alone.

On macOS, Command + C/V also copy/paste; Ctrl + C still interrupts when no text is selected. Windows behavior is tested with real native key events, clipboard IPC, and PowerShell. On macOS, these shortcuts were checked by hand in the native app. Linux desktop behavior has not been validated.

### Browser access

View and control Terminal Canvas in a browser on this computer or another device on a private network.

1. Open **Browser** at the bottom of the desktop sidebar. Choose **This computer** for local access.
   To reach the app from another device, choose **Private network (HTTPS)** and enter this computer’s
   private IPv4 address. A fixed port makes it easier to allow inbound connections on the private network.
   Leave it at `0` to choose an available port automatically.
2. Click **Start**. For network access, click **Save browser certificate**, transfer the `.cer` to
   each device, and install and trust it as a root certificate. The certificate lasts until the desktop
   app restarts. On iPhone and iPad, enable full trust for the installed root in **Certificate Trust Settings**.
3. Open the exact address shown and enter one of the displayed tokens. The sidebar shows how many
   clients are connected.
4. Use the controller token to create a terminal on the current canvas, run a launch command, or
   type into a running shell, including paste and terminal interrupts. You can also start, resume,
   stop, and close terminals from their cards. Enter project folders as paths on the desktop computer.
   Only one remote controller can connect at once. The desktop can still type; simultaneous input
   reaches the shell in arrival order. Viewer tokens allow additional read-only windows, up to
   eight sessions in total. Use another browser or a private browser profile for a different token;
   tabs in one profile share their login cookie. Each client can switch canvases independently and
   keeps its own focus, selection, pan, and zoom on each canvas. Hidden terminals keep receiving output.
5. Controllers can also edit canvases and items, manage automations, and open or download workspace
   files. The **Browser access features** popup lists differences including the native folder picker,
   app updates, and browser clipboard permissions. Terminal size follows the desktop PTY.
6. **Revoke sessions** disconnects every browser without changing the tokens. **Rotate tokens**
   also invalidates both tokens. **Stop access** stops listening and disconnects everyone. Starting
   again generates fresh tokens. Reload a disconnected browser to reconnect or enter a new token.

Browser access is off by default on every launch, including debug, test, and E2E builds. It never
starts from an environment variable, saved setting, command-line argument, or remote request.
Tokens are generated from OS randomness and kept only in memory. Login uses a same-origin POST;
tokens never appear in URLs or browser storage. HttpOnly, SameSite=Strict cookies expire after
12 hours. At most five failed login attempts are allowed per rolling minute, across all browsers.
Stopping or revoking sessions invalidates queued shell input and unclaimed terminal requests, and
disconnects active connections.

Network mode binds one private IPv4 interface with HTTPS and secure session cookies, including a
Tailscale interface when you supply its `100.64.0.0/10` address. Both modes check the exact browser
address and origin. When you start Browser access, it shares the current screen of each running terminal, including
any text already on that screen. Earlier scrollback stays on the desktop. The screens and subsequent
output share a 2 MiB, memory-only replay buffer. If the buffer drops output, a new connection
requests fresh terminal screens from the desktop. Slow clients disconnect and can reload.
Browser clients never acknowledge or stall the desktop's PTY output. Full-screen programs may
need a redraw if the desktop cannot supply a fresh screen. Treat
controller tokens like access to your shells, and viewer tokens like access to terminal output and
the workspace.

Physical iPhone/iPad Safari validation, QR pairing, and a mobile extra-keys bar are tracked in
[issue #39](https://github.com/yutigi/TerminalCanvas/issues/39).

### Connect over SSH

Use an existing OpenSSH connection to work in the live Terminal Canvas workspace on another
computer. The target app must be running.

1. In Terminal Canvas on the target, start **Browser access** with **This computer** selected.
2. In Terminal Canvas on your computer, choose **SSH** at the bottom of the sidebar. Enter an SSH
   config alias, hostname, or `user@host`. Enter an SSH port only to override your OpenSSH config.
3. Click **Connect**. Terminal Canvas discovers the active Browser access port over SSH and opens
   the remote canvas with controller access. You can switch
   canvases, type in the target's running terminals, start or stop terminals, and edit the workspace.
   Scroll over a terminal to read its recent output. On connect, SSH restores up to 1,000 lines
   of existing scrollback per running terminal within a shared 2 MiB output snapshot.
4. Choose **Disconnect** in the local SSH dialog to close the tunnel and its remote window.
   Quitting the local app also disconnects. The target workspace and its terminals continue running.

Use an updated app on both computers. The target's SSH login must be the account running Terminal
Canvas, and its SSH command environment must be able to run the bundled `tc-hook` on PATH. The app
uses non-interactive OpenSSH authentication, including configured keys and agents. Trust the
destination's host key before connecting and allow local TCP forwarding to the target port.
The helper obtains a controller session over an account-restricted local endpoint. Browser
connections continue to use the Browser access tokens. If the discovered port is busy locally,
restart Browser access on the target with port `0` to choose another available port.

Paste accepts plain text up to 1 MB (1,048,576 UTF-16 code units), the same limit as copying, and uses xterm to normalize line endings and respect bracketed-paste mode. Long pastes are sent in ordered pieces, and keys pressed afterward, Ctrl + C included, follow the whole paste. The limit keeps that wait bounded when a program reads its input slowly; the card's stop control ends a program that stops reading. The shell or running program must enable bracketed paste; without it, pasted newlines can execute commands immediately. Oversized text and OS clipboard failures appear as a notification. Copying an empty selection does not erase existing clipboard text.

![The in-app shortcut guide explaining selection-aware copy, paste, and interrupt.](docs/images/terminal-clipboard-shortcuts.png)

### Multiple canvases

Use the tabs above the board to switch canvases, or press **+** to create one. With a tab focused,
use Left/Right or Home/End to switch. The sidebar lists every canvas too: click its name to switch,
**+** to create one, or **⋯** on the current canvas to rename, reorder, or delete it. There is no fixed canvas count limit. Each canvas keeps its
own terminals, items, groups, camera, selection, Focus view, and undo history. The last canvas
cannot be deleted; deleting another always asks for confirmation and stops only its terminals.

Drag a canvas tab to an edge of another visible canvas to split that pane. You can also open
**Arrange canvas panes**, choose a canvas, and use **Split right** or **Split below**. Repeat to
build a nested layout, and drag its dividers or use the arrow keys on a focused divider to resize
panes. All visible canvases show live output. A click or drag activates a pane, and dragging its
background pans it in the same gesture. Choosing a tab outside the split opens it in the active pane. Use **Single canvas**
to return to one visible canvas, or **Hide active pane** to take just that canvas out of the split.

Terminals keep running on hidden canvases. Their output is still parsed and acknowledged, with
the same backpressure, directory tracking, and 5,000-line scrollback limit as visible terminals.
Hidden canvases do not fit terminals or paint their board; terminals refit when shown. **New output**,
**Bell**, and **Exited** indicators appear beside a hidden canvas's name and clear when it is shown.

| Shortcut | Canvas action |
| --- | --- |
| Ctrl + Shift + K | Create a canvas |
| Ctrl + Shift + R | Rename the current canvas |
| Ctrl + Shift + PageUp / PageDown | Switch to the previous / next canvas |
| Ctrl + Alt + Shift + PageUp / PageDown | Move the current canvas earlier / later |
| Ctrl + Shift + Delete | Delete the current canvas, after confirmation |

Use Command in place of Ctrl on macOS. These shortcuts also work inside terminals. Finish a
drag, image import, terminal creation, or open dialog before changing canvases. Sidebar search covers
every canvas. Find terminal, Arrange, Fit, and Ctrl + Alt + Shift + arrow navigation apply to the current one. A terminal jump by ID
switches to its canvas first; an agent requesting a terminal beside a hidden parent also switches
to that parent's canvas. Moving terminals between canvases is a follow-up; board items can be
copied and pasted using the existing clipboard controls.

Save, portable export, autosave, and recovery include all canvases, the pane layout, and the last
active canvas. Each browser client can arrange its panes independently.
Restoring a workspace leaves every terminal stopped. Existing format 1/2/3 single-board files
open as one canvas. Canvas organization uses optional format-3 metadata; an unchanged legacy
workspace retains its original serialized defaults. Older format-3 apps can read the flat items
and terminals, but show them on a single board and discard canvas organization if they save.
The 1,000-item and 64 MB workspace limits still apply across all canvases.

### Split view

**Focus** shows one terminal across the canvas area. With two to four terminals selected (Shift + click, Shift + drag,
or a group), **Focus** or **Ctrl + Shift + F** shows all of them instead, side by side in their canvas order, left to
right. More than four are refused with a message; selected board items are ignored.

- **Side by side** and **Stacked**, at the top left, switch the layout.
- Drag a divider between two panes to share the room differently, or focus it with Tab and use the arrow keys
  (Shift for larger steps). Each pane keeps at least 120 pixels, and every terminal refits its rows and columns.
- Click a pane to type in it. Ctrl + Alt + Shift + arrow keys move between panes as they are laid out. A pane's own Focus button
  narrows the view to that terminal alone.
- Closing a pane's terminal removes it from the split view; the last one left stays in Focus.
- **Back to canvas** or **Ctrl + Shift + F** returns every terminal to its place on the canvas.

Each canvas saves its split view in the workspace file with its Focus terminal, so opening the workspace returns
to it. A single-canvas workspace starts saving canvas metadata when a split view opens, as it does when you rename
the canvas. Older versions of Terminal Canvas ignore the split view. In the browser, controllers and viewers keep
their own Focus and split view; the desktop keeps its own.

### Dock

The **Pin** button in a terminal's header moves it into a dock on the left of the canvas, where it stays in view
while you pan, zoom, and arrange the canvas beside it. A dashed outline keeps its place on the canvas, so its
connectors still lead somewhere, and **Pin** again (now **Unpin**) puts it back there.

- The dock arranges pinned terminals in nested splits, as many and as deep as you like. A new pin goes below the
  others. Drag a pinned terminal by its header (its profile mark or status dot; the title renames it) onto any edge
  of another one to split that terminal's room with it, side by side or stacked; a highlight shows where it will
  land. Drop it on the canvas instead to unpin it there. Narrow terminals hide their less-used header buttons, but
  always keep Pin and Close.
- Drag a terminal from the canvas onto the dock to pin it in the same way.
- Drag a divider between pinned terminals, or focus it with Tab and use the arrow keys (Shift for larger steps), to
  share the room differently. Drag the bar between the dock and the canvas to resize the dock; the canvas keeps at
  least 240 pixels. Every terminal refits its rows and columns.
- Pinned terminals keep running, typing, and resizing their text as usual. Focus, the split view, and Ctrl + Alt +
  Shift + arrow navigation apply to the terminals on the canvas; the sidebar and Find terminal select pinned ones in
  place.
- Closing a pinned terminal removes it from the dock, and its neighbours share its room.

To group related shells in one dock pane, select two or more terminals with Shift + click or
Shift + drag, then choose **Stack tabs**. Click a terminal tab to switch, or use Left/Right and
Home/End on the tab strip. Alt + Left/Right reorders a tab. Its dot shows running, output, bell,
or exit activity. Each tab keeps its shell and scrollback. Use the active terminal's header to
rename, close, or unpin it. Drag any tab to a dock pane edge to give it its own pane, or onto
the canvas to unpin it. Work tracked in [#69](https://github.com/yutigi/TerminalCanvas/issues/69).

Websites, editor cards, and folder cards can be pinned too, each in its own pane. Each canvas saves its dock in the workspace file, so opening the
workspace brings it back. Like the split view, it gives a single-canvas workspace canvas metadata, older versions ignore it, and in the browser every client keeps its
own dock. Pinning and arranging are not undo steps; unpinning a terminal onto a spot of the canvas moves it there as
one.

### Bundles

A bundle is one card on the canvas that holds several terminals, in nested splits and tabs like the dock's. [Folder
cards](#folder-cards) can take a side of one too. It is
separate from groups (**Ctrl + G**), which only select and move board elements together.

- Drag a terminal by its header onto another terminal on the canvas. Near an edge, a highlight shows the half it
  will take, side by side or stacked; in the middle, a dashed highlight means it joins that terminal as a tab.
  Release to bundle them. Hold Alt to move the card freely instead. Or select two or more terminals and choose
  **Bundle** to put them side by side.
- The bundle's own header bar moves the whole card, and its lower-right corner resizes it. It snaps, joins frames,
  arranges, and is selected as one card. Drag a divider between two terminals, or focus it with Tab and use the
  arrow keys (Shift for larger steps), to share the room differently.
- A terminal's own header drags that terminal alone: onto an edge or the middle of another pane, into another
  bundle, onto the dock, or out onto the canvas, where it lands under the pointer at the size of its pane. Released
  over its own bundle, it stays. Tabs work like the dock's, and dragging a tab moves its terminal the same way.
- **Unbundle** in the bundle's header returns every terminal to its own card where its pane was. A bundle left with
  one terminal, by closing, pinning, or dragging the others out, ends.
- Each terminal keeps running, typing, and resizing its text as usual. Connectors meet each terminal's pane, and
  Ctrl + Alt + Shift + arrow keys move between panes. Focus and the split view show bundled terminals on their own.

Each canvas saves its bundles in the workspace file. Everything in a bundle keeps the bundle's place and size,
so older versions show overlapping cards. Bundling, unbundling, moving terminals between panes, and
dividers are undo steps; undo never starts or stops a terminal. Bundles are shared layout, so the browser shows the
desktop's bundles. Work tracked in [#98](https://github.com/yutigi/TerminalCanvas/issues/98).

### Location snapshots

Save a view to one of nine slots and jump back to it later, like camera bookmarks in a strategy game.

- **Ctrl/Cmd + Shift + 1–9** saves the current canvas and its camera to that slot. Saving from inside a terminal also
  remembers that terminal. Saving over a slot replaces it; its name stays while it stays on the same canvas.
- **Ctrl/Cmd + 1–9** jumps to the slot: it switches to the slot's canvas, leaves Focus or the split view, and sets the
  camera. When the slot remembers a running terminal, the keyboard goes back into it. Pressing the same keys again
  while still at the slot goes back to where the jump started, and once more returns to the slot.
- **View** in the footer lists the saved slots. Click one to jump, or use its buttons to name or clear it.

The keys read the physical digit key, so they also work on layouts whose digits need Shift. They work while typing
in a terminal, so Ctrl + 1–9 and Ctrl + Shift + 1–9 no longer reach terminal programs. Alt is never part of the
chord, because Ctrl + Alt is AltGr on many layouts, and Ctrl + 0 still resets a terminal's text size.

Slots are saved in the workspace file as optional `locations`, each with its slot, canvas ID, camera, and optionally
a name and terminal. A slot whose canvas is deleted is dropped, as is a remembered terminal that has closed. Saving a
slot in a single-canvas workspace starts saving canvas metadata, because a slot names its canvas by ID. Slots are this
desktop's own navigation, like cameras: a browser's layout edits never change them. Work tracked in
[#99](https://github.com/yutigi/TerminalCanvas/issues/99).

### Board items

The left canvas toolbar adds items around your terminals. Click to place an item at its default size, or drag to draw it; the tool then returns to Select.

- **Text label** and **sticky note** open for typing immediately. Double-click a label, note, or shape to edit its plain text; press Esc or Ctrl + Enter, or click elsewhere, to finish. An empty text label is removed. Labels and notes hold up to 100,000 characters each, enough for a long message copied from an AI chat; a paste that would not fit is refused with a message instead of being cut off. A label or note at its default width widens for long text. A label follows the height of its text, and a note grows up to 800 pixels tall and then scrolls: use the wheel or the scrollbar over it, which neither zooms nor moves the canvas.
- **Rectangle** and **ellipse** shapes can hold centered text.
- **Line** and **arrow** draw free-standing lines. Start or end a line on any terminal or item to attach it as a connector; attached ends follow the item when it moves. Select a line to drag its end handles and reattach them. Deleting an attached item leaves the line in place with a free end.
- **Frame** draws a titled section. Drag it by its title, which you can double-click to rename. Everything fully inside a frame, including terminals, moves with it. Its empty area still pans the canvas.
- **Image** opens a file picker. You can also paste an image or drop image files onto the canvas. PNG, JPEG, GIF, and WebP files up to 15 MB are supported.
- Shift + click adds or removes elements from the selection; Shift + drag on empty canvas selects every element fully inside the rectangle. Drag any selected element to move the whole selection. Click empty canvas to clear the selection.
- **Ctrl + G** groups the selection so it selects and moves as one unit; **Ctrl + Shift + G** ungroups. Groups can include terminals and other groups, up to eight levels deep. Selecting any member selects the outermost group, and ungrouping removes one level at a time.
- The style bar at the top of the canvas appears when the selection includes terminals, text labels, notes, shapes, frames, or lines. Pick one of seven colors or the default look, and a small, medium, large, or extra-large text size for items that hold text. Terminals also offer a theme; their text size uses the terminal controls above. Images have no style options.
- **Ctrl + C**, **Ctrl + X**, **Ctrl + V**, and **Ctrl + D** copy, cut, paste, and duplicate the selected board items, including everything inside a selected frame. Each paste is offset from the last, or lands in the middle of the view if the original is out of sight. Connectors between copied items stay attached; other attached ends become free. Terminals are not copied. Copying also puts the items' text on the system clipboard; if you copy something else afterwards, Ctrl + V pastes that instead.
- **Ctrl + Z** undoes and **Ctrl + Shift + Z** or **Ctrl + Y** redoes board changes: creating, deleting, moving, resizing, and restyling items, editing text, connectors, grouping, and terminal moves, resizes, and Arrange. The canvas toolbar has matching buttons. Undo never creates or closes a terminal, because that would start or stop a process; a connector attached to a terminal you have since closed comes back with a free end. History keeps the last 100 changes and is cleared when you open or start a workspace.
- **Delete** or **Backspace** removes selected board items. Terminals are only removed with their close button, which stops running shells safely.

Line styles and fonts other than the size choices are not configurable.

### Editor cards

An editor card shows one text file, for reading and small edits beside the terminal or agent that works on it. Choose
**Open file** in the left toolbar, right-click empty canvas, or click the **Open file** button beside the folder in a
terminal's header, which starts in that terminal's current folder. Opening a file that is already open goes to its card.

- The editor has syntax highlighting, line numbers, its own undo history, and find and replace (**Ctrl + F**).
- **Focus** in the card's header, or **Ctrl + Shift + F**, shows the file across the canvas area; again returns to the
  canvas. **Pin** moves it into the [dock](#dock). Folder cards have both buttons too.
- Drag an editor card by its top bar onto an edge of a terminal, folder card, or another editor card to share one card
  between them, as with [bundled terminals](#bundles). Drag it out again, or choose **Unbundle**. It cannot be a tab.
- Suggestions appear as you type, or on **Ctrl + Space**: keywords, snippets, tags, or properties for the languages that
  have them, and words already in the file. **Enter** or **Tab** takes one, and **Escape** closes the list. Markdown and
  plain text files get no word suggestions.
- **Ctrl + S** (**Command + S** on macOS) saves the file while the keyboard is in its card. A dot after the name marks
  unsaved changes, or a file that was deleted on disk. Closing the card, its canvas, the workspace, or the app asks
  whether to save them first.
- If the file changes on disk, the card reloads it. If you have unsaved changes, it asks whether to keep your version
  or reload, and a save never replaces a version you have not seen. Undo brings back text that a reload you chose discarded.
- Saving keeps the file's encoding, byte order mark, and line endings, mixed ones included, and replaces the file in one step.
  UTF-8 files, and UTF-16 files with a byte order mark, up to 5 MB can be opened. Other files are refused with a message.
- The workspace saves the file's path and your place in it, never its text. After you open a workspace or restart the app, select **Open file**
  in the card to read the file again: a workspace from someone else cannot open files by itself.
- Keys typed in a file stay there, apart from the app's Ctrl + Shift shortcuts and Ctrl + O. **Ctrl + Shift + E** returns to the canvas,
  and **Enter** goes into the selected file.
- Cards move, resize, copy, group, and join frames and canvases like other items. In a browser and over SSH, a card shows its
  path only. Files on an SSH host cannot be opened.
- Unsaved changes are not kept if the app crashes or is ended by force, and Windows does not wait for an answer when you sign out.

### File links in terminals

Click a file path or file link printed in a terminal to open that file in an editor card beside the terminal. A line and
column written as `file:12:5`, `file(12,5)`, or `file#L12` put the cursor there. Images, videos, and Markdown open in a
preview, as before, and a link to a folder opens a folder card.

- A relative path is looked for in the terminal's current folder, then in the folders above it up to the top of the Git
  repository, where build tools often start their paths.
- **Settings › Single-click terminal file paths** turns single clicks off; then use **Ctrl + click** (**Command + click** on macOS).
- Paths are recognized for common source and text file types. Unquoted relative paths cannot contain spaces.

### Folder cards

A folder card shows one folder as a tree. Choose **Open folder** in the left toolbar, right-click empty canvas, or click
**Browse this folder** in a terminal's header. Click a file to edit it in an editor card, or an image or video to preview it.

- In a Git repository, files are marked **M** (modified), **A** (added), **D** (deleted), **R** (renamed), **U** (untracked),
  or **C** (conflict), folders that contain changes get a dot, and the card shows the branch. This needs Git 2.26 or later
  on your `PATH`. Changes inside a submodule are not marked.
- Files written since you opened the card are highlighted, with or without Git.
- The card updates every two seconds while its canvas is shown. A folder lists up to 2,000 entries. Mapped network drives
  work; `\\server\share` paths, and links to them, do not open.
- Drag a folder card by its top bar onto a terminal's edge to split one card between them, as with
  [bundled terminals](#bundles). Drag it out again, or choose **Unbundle**. A folder card cannot be a tab.
- **Pin** in the card's bar moves it into the [dock](#dock).
- The workspace saves the folder's path and which folders are open. After a restart, select **Open folder** in the card:
  a workspace from someone else cannot read your folders by itself.
- In a browser and over SSH, a card shows its path only.

### Website cards

Choose **Add website** in the left toolbar, or right-click empty canvas, and enter words to search for or an
HTTP or HTTPS address.
Live pages are available on Windows and macOS (not yet tested on a Mac). On Linux, in a browser, and over SSH, the
card shows a placeholder and keeps its place and address.

- The card's bar has Back, Forward, Reload, the address, New tab, Offload, Pin, Focus, and Close. Drag the bar to move the card. Cards
  resize, duplicate, group, and join frames and canvases like other items.
- Words typed in an address bar are searched with Google, or with an imported search engine. While you type, a list offers
  bookmarks and Google's suggestions (arrow keys and Enter choose one). Text that looks like an address opens as one: start
  with `?` to search for it instead, or add a slash, as in `intranet/`, to open a one-word address.
  For suggestions, the words you type are sent to Google, without cookies; what looks like an address is not. Turn this off in
  **Settings › Google search suggestions**. With another search engine there are no suggestions.
- **+** in the card's bar, or Ctrl + T, opens an empty tab in the same card: enter an address, or choose a suggestion. The tabs run along the top;
  the button at the end of the list moves them down the left side and back. Each tab keeps its running page, and
  middle-click closes one. The workspace saves up to 32 tabs per card and their side; a saved tab loads when you choose it.
  A card has one empty tab at a time, which is not saved.
- A page is live while its card rests fully in view at 50% zoom or more with nothing over it. Otherwise the card
  shows a picture of the page, marked **Snapshot**, and the page keeps its state.
- **Pin** in the card's bar moves the website into the [dock](#dock), where the page stays live at full size while
  you pan, zoom, or use Focus on the canvas. Drag its bar, or a card from the canvas, to arrange the dock.
- **Offload** closes the page to free its memory and keeps the card. The page stays closed until you select **Resume**
  or Reload, press Enter, use Focus, or enter an address. It then loads again, so unsaved input and its Back history
  are lost. Offloading is not saved: opening the workspace again loads the page.
- Up to eight pages can be open, counting each tab. Opening another closes the one unused longest in a tab or canvas that
  is not shown; it loads again when you return to it.
- Press Enter to type in the selected website and Ctrl + Shift + E to return to the canvas. Ctrl + L edits the
  address. Ctrl + T, Ctrl + W, Ctrl + Tab, and Ctrl + Shift + Tab open, close, and switch tabs; closing the only tab closes
  the card. Ctrl + Shift + F, Ctrl + Shift + P, and Ctrl + Shift + Page Up or Page Down also work while a page
  has the keyboard; every other key except F12 goes to the page.
- Press F12 in a website, or with its card selected, to inspect the page. On Windows its developer tools open in
  their own window. On macOS 13.3 or later the page is added to Safari's Develop menu. Terminals keep F12.
  The footer shows this shortcut while a website is selected.
- Pages run apart from Terminal Canvas and cannot reach its terminals or files. New windows, downloads, permission
  requests, links to other apps, and untrusted certificates are blocked, and the card says so.
- The workspace saves the current addresses only. Cookies and sign-ins stay on this device, in a browser profile only
  website cards use, until you choose **Settings › Sign out of all websites**. On macOS 13 and earlier they end with the app.
- **Settings › Import from Chrome or Edge** takes over a browser profile's settings:
  - *Bookmarks* are suggested while you type an address (arrow keys and Enter choose one).
  - *Search engine*: used instead of Google for words typed in an address bar.
  - *1Password* (Windows): website cards use a copy of the installed extension and follow its updates when the app starts.
    Sign in once in the window that opens after the import. The lock in a card's bar then opens 1Password; if it only
    shows "Loading…", no account was added yet: import it again. This copy has not been tested with a signed-in
    account or the 1Password desktop app.
  - Cookies and passwords are not imported, because browsers encrypt them against other apps. Sign in once in a card instead.
  - An import is a copy: later changes in the browser need another import. **Remove imported** in the same dialog undoes it.

Ordinary terminal web links open in your default browser. Direct media links open in the desktop preview. See the [decision record](docs/decisions/website-cards.md) for
how this works and what has not been tested.

### Preview files in a terminal

The desktop app shows up to three preview shortcuts as file paths and file links scroll into view. Local images
show a thumbnail. Click a shortcut or a path to open an image, read Markdown, or use video controls. **Esc**
returns to the terminal. The shortcuts float over the terminal without changing the shell's rows or columns.
Use **×** to hide them.

Try `echo docs/images/terminal-creation.png README.md docs/images/terminal-canvas.png` from the repository
root. Relative paths use the terminal's current working directory. Links that print only a label, such as
**Generated image** in Codex or **[Image #1]** in Claude Code, work the same way.

Thumbnails read an image from this computer without a click, because a terminal printed its path or a link to
it. Only local PNG, JPEG, GIF and WebP files qualify. Markdown, video and everything on the web still wait for a
click. To read files only when you click, turn off **Settings › Preview shortcuts › Show thumbnails of local
images**.

**Settings › Preview shortcuts** remembers these choices and the layout on this device.

| Layout | Placement |
| --- | --- |
| Smart (default) | Finds space near the paths |
| Filmstrip | A compact horizontal row near the bottom or top |
| Side rail | A vertical stack along a side |
| Spotlight | One large shortcut for the latest file with smaller shortcuts alongside |

Direct public HTTP and HTTPS media URLs open inside the desktop app when clicked. **Include web media
shortcuts** also lists those links alongside local file shortcuts. Opening a web preview contacts the
website and reveals your IP address. Requests use standard ports, omit cookies, and check redirects.
Private addresses, authenticated sites and streaming pages are unsupported.

Turn off **Settings › Show file preview shortcuts** to use the paths and links directly.
Turn off **Single-click terminal file paths** to require **Cmd-click** on macOS or **Ctrl-click** on Windows and Linux.

- PNG, JPEG, GIF and WebP images up to 15 MB. Thumbnails and web previews have a 24 megapixel limit.
- UTF-8 Markdown (`.md`, `.markdown`) up to 512 KB. HTML is escaped and embedded resources stay inactive.
- MP4, M4V, MOV and WebM clips up to 32 MB. Playback depends on system codecs.

### Snapping

The magnet in the canvas toolbar turns snapping on or off. It starts on, with a 24-pixel grid, and your choice
is remembered on this device, separately from workspace files.

- While snapping is on, moving a terminal or board item lines its edges or middle up with those of any other
  element in view that is within six screen pixels, at every zoom. Each axis snaps on its own; where nothing is
  that close, the left or top edge goes to the nearest grid line instead. A pink guide shows each line it shares.
  A whole selection, a group, or a frame with its contents snaps as one rectangle; lines move with it, and
  attached connectors follow.
- Resizing from the lower-right corner snaps the right and bottom edges the same way, and also matches the width
  or height of another element. Markers above or beside both elements show a matched size. Images keep their
  proportions, so only their width snaps. Terminals and items still keep their smallest and largest sizes.
- Choose the grid size beside the magnet: 8 to 64 pixels, or **No grid** to snap only to other elements. While
  snapping to a grid, the background dots mark its lines.
- Hold **Alt** while dragging to place freely; pressing or releasing it takes effect at once. On Linux desktops
  where Alt + drag moves the window, start dragging first, then press Alt.
- Each move or resize is still one undo step, and browser controllers save the result once the drag ends.

### Hook pointers

An arrow between two terminals can submit work when its source finishes. Agent-launched cards open
with a parent-child arrow. To configure an optional AI Workflow trigger, select the arrow and choose
**Add automation**. Pick **When** it should run and what to **Do**, then enter the prompt or
command. **Save disabled** saves the rule for later. **Save & enable** lets it run when its trigger
fires. **Check setup** reports what the host knows about both terminals without sending input.
For a manual trigger, choose the source shell and use **Copy command**. Remove the automation
before reconnecting its endpoints.

Both terminals and the arrow must belong to the same canvas; cross-canvas connectors
are rejected. Pointers keep running when their canvas is hidden. **Pause automations** applies to
every canvas and stays available when only hidden canvases contain pointers. A new-terminal
action reveals its source canvas before opening the new card. Configure and arm pointers
in the desktop app; remote browsers can view their saved configuration.

- **AI turn finished (Stop)** fires when Claude Code or Codex reports a completed turn through
  its lifecycle hook. Interrupts and failures do not count as successful completion.
- **AI CLI / terminal process exited** fires when an integrated Claude/Codex launch returns,
  or when the terminal process exits. Choose any exit, success (0), or failure (nonzero).
  An ordinary command returning to a shell prompt does not fire this event; scripts can use
  an explicit trigger after their command instead.
- **Explicit trigger** fires when a script or agent in the source terminal runs
  `"$TC_HOOK" trigger reviewed` (Bash) or `& $env:TC_HOOK trigger reviewed` (PowerShell).
  A configured name matches exactly; an empty name matches every trigger. The command returns
  JSON counts and exits nonzero if a pointer fails. It works from captured agent shell tools,
  and a user's own CLI hooks can call it. It cannot configure or arm pointers.

Target actions:

- **Run a shell command** submits one line and Enter to an idle integrated PowerShell or Bash
  shell. Unknown readiness, Command Prompt, unsupported shells, busy shells, and stopped targets
  fail without sending input.
- **Send a prompt** offers **Use the running session**, **Start Claude Code**, and **Start Codex**.
  Select a provider to start it with the prompt in the arrow's target terminal. Leave that terminal
  at an idle integrated PowerShell or Bash prompt. Choose or enter a model ID, or leave **Model**
  empty to use the CLI's configured default.
  **Use the running session** requires a running Claude or Codex session with lifecycle hooks.
  An idle session receives bracketed paste and Enter. A busy session queues the prompt until its
  next Stop hook, which returns `decision: "block"` with the prompt as its continuation reason;
  no keystrokes are sent into the busy agent. Outgoing Stop pointers wait until that continuation
  finishes before firing the next step. Optional context appends the source session ID,
  exit code when available, and up to 1,000 UTF-16 units of its last assistant message. Context
  is plain prompt data; it is never interpolated into a shell command.
- **Start a new terminal** uses the arrow target as a template for its profile, name, folder
  and Claude account, and runs the configured command in a fresh shell beside the source.
  The template can be stopped. The new terminal is independent; the template's session and
  output are not copied. Removing or disarming the pointer before startup cancels the action.

The per-terminal integration installs Claude `UserPromptSubmit`, `Stop`, `StopFailure` and
`SessionEnd` hooks, and Codex `UserPromptSubmit`, `Stop`, `Interrupt` and `SessionEnd` hooks,
alongside session capture. No global CLI settings are changed. On Codex, approve the new commands
once in **/hooks**, then restart the CLI. Existing trust checks remain in force. Custom Claude
`--settings`, disabled hooks, older CLIs, absolute executable paths and nested shells can prevent
integration; unknown readiness fails rather than guessing from output.

Each matching outgoing arrow fires independently. Incoming arrows also fire independently;
there is no wait-for-all join. Directed cycles, including disarmed cycles, are rejected.
Each pointer allows one firing per second and eight per minute; all pointers together allow
60 per minute. Busy AI queues hold at most 16 prompts per target and 256 total. Messages expire
after 60 seconds, and an agent receives at most eight consecutive hook continuations before a
user prompt must reset the count. Closed, restarted or changed sessions cannot receive old work.
Failures, interruptions and session end cancel that target's queue.

Use **Disable** on the selected arrow or **Pause automations** above the canvas to cancel pending
work immediately. Resuming does not replay canceled events. Editing/removing a pointer also cancels
its queued work. Closing either terminal removes its pointers. The arrow shows whether the rule is
disabled, paused, waiting, queued, delivered or failed. Delivery sends a pulse toward the target.
Reduced motion uses a static highlight. Select the arrow to see more detail.

Automation will not submit input after the host observes user typing at an idle target. Hooks
cannot detect text already entered outside the app's input path; avoid editing a target while
automation is armed. Bracketed paste and Enter constitute an automatic submission, so arm only
commands and prompts you intend to run. Configuration persists as optional format-3 fields;
old files remain valid. Runtime readiness, queues, source messages and rate counters are not
saved. Copy/paste and undo never restore deleted automation or change its arming.

Provider-specific native checks, all three CI platforms, ten consecutive Windows E2E passes,
manual desktop checks, and clean-machine installer/portable checks remain release gates.

On Windows, cards open the built-in Windows PowerShell (`powershell.exe`) by default. PowerShell cards start with a `RemoteSigned` execution policy for that shell only, so script shims such as `npm.ps1` run even when the system policy is `Restricted`. Policies set through Group Policy still take precedence, and no system setting is changed. Optional launch commands run inside PowerShell, except the plain shell launchers described below. Use `pwsh` as the launch command for PowerShell 7 if installed, or `cmd.exe` for Command Prompt. Other systems use the login shell selected by `SHELL`, falling back to Bash. macOS has been checked natively; Linux desktop behavior has not been validated.

### Terminals opened by agents

Any AI agent, harness, or script can open a terminal on the canvas, so an agent can hand its work
over to a fresh session or start a helper without you opening the New terminal dialog. Inside a
Terminal Canvas terminal, the new card opens beside that terminal, joined to it by an arrow, and
starts immediately. Programs outside the canvas can ask the running app too; their card opens beside
the card they name with `--parent`, or in view on its own. The caller gets the new card's ID, or why
nothing opened and what to do next, including the folder and command to open by hand, and with
`--log` can read the new terminal's output as it runs. If the app cannot find its `tc-hook` helper,
or cannot prepare a terminal's integration, a notification says so and the terminals still start
without it; a program whose new terminal started that way is told so.

```bash
# Inside a terminal: Bash, zsh, or Git Bash (Claude Code's Bash tool on Windows)
"$TC_HOOK" new-terminal --profile codex --title "Review" --cwd . --command "codex 'Acknowledge the branch review with the TC_HOOK send-message --parent command, then review this branch.'" --json
```

```powershell
# Inside a terminal: PowerShell
& $env:TC_HOOK new-terminal --title "API tests" --cwd ..\api --command "npm test" --log --json
```

Running cards can exchange messages with `tc-hook send-message` and `receive-messages`. A linked
child can reply with `send-message --parent`. Use `send-input --to <card ID>` to type into the
foreground program of a running terminal.

When Claude Code with Opus delegates to Codex, the bundled skill calls for one linked, interactive
Codex card per worker. Check the returned card and parent IDs, then wait for each worker to
acknowledge its task. See [skill setup and the Windows walkthrough](docs/agent-launch.md#delegate-from-claude-code-with-opus-on-windows).

Every terminal, including Command Prompt, has `TC_HOOK`, `TC_LAUNCH_DIR`, and `TC_CARD_ID` set,
except that a terminal started without integration (see above) has only `TC_CARD_ID`. See
[Opening terminals from agents and scripts](docs/agent-launch.md) for options, results, output logs,
an instruction snippet for `AGENTS.md`/`CLAUDE.md`/`GEMINI.md`, sandbox notes, and the security
model. A new terminal does not inherit the requesting agent's sandbox.

### Claude accounts and custom endpoints

The account button in a terminal's header or folder row chooses the Claude Code account it uses.
Each account has its own sign-in, settings, and session history. **Custom endpoint** points an
account at a local model server, another provider, or a router instead of Claude:

1. Add an account, for example `Local`, and open **Custom endpoint**.
2. Enter the address, such as `http://localhost:11434` (Ollama), `http://localhost:1234` (LM Studio),
   `http://localhost:4000` (LiteLLM), or `https://openrouter.ai/api` (OpenRouter). Leave out `/v1`,
   which Claude Code adds itself.
3. Enter an API key if the endpoint needs one, then choose a **Model**. The app lists what the
   endpoint offers at `/v1/models` when you open the account or change its address or key; **List
   models** asks again. If it offers no list, or not the model you want, type the name. **Fast
   model** handles background work and defaults to the same model.
4. For a local model, set **Context limit** to the context size the server loads it with.
5. Save, then start the terminal. If it is already running, choose **Restart now** when asked.

A terminal keeps the account it started with until it restarts. Conversations also stay with their
account: after a change, a terminal with a saved Claude conversation opens a fresh shell in the same
folder instead of resuming it. Change the account back to resume that conversation, as long as you
have not started a new one in the terminal.

The endpoint must accept the Anthropic Messages API; put a router in front of a server that only
offers the OpenAI API. It applies to Claude Code only, not Codex or Gemini CLI, and to every terminal
using the account. Clear all fields to return to the Claude sign-in.

Claude Code assumes a context window of 1M tokens for a model name it does not know. **Context limit**
sets the real size for the account (`CLAUDE_CODE_MAX_CONTEXT_TOKENS`), so conversations are compacted
before the model runs out of room. With different main and fast models, use the smaller size. The
minimum is 32,000 tokens, because Claude Code's own prompt takes about 18,000; MCP servers and long
instruction files need more. Below 128,000, a quarter of the window is also reserved for output
(`CLAUDE_CODE_MAX_OUTPUT_TOKENS`), unless you set that value yourself. The limit needs a model name,
and Claude Code ignores it for Claude model names, whose size it knows. It does not change the
server: Ollama, for example, has its own context length setting, which should be at least as large.

Settings are saved as `env` values in that account's `settings.json` in the app's data folder
(`claude-accounts/<name>/`), never in the workspace, and the rest of the file is kept. The key is
stored there unencrypted. The app never shows a saved key again and drops it when the address
changes. Without a key, Claude Code sends a placeholder, so your Claude sign-in or an inherited
`ANTHROPIC_API_KEY` does not go to the endpoint.

### Terminal titles

New terminals use automatic names when you leave the suggested launch name untouched. The initial
name uses the project folder and profile. Once the shell integration captures a Claude or Codex
session, Terminal Canvas reuses that CLI's locally stored session name. It never types `/status`
into your terminal, starts a second agent, or makes an additional model request.

Click a card's title to **Rename terminal**; the title is a keyboard-accessible button too. **Save
name** makes your choice manual immediately. Automatic updates cannot replace it. **Use automatic
title** returns to the project/profile fallback and then follows available session names again.
The header, sidebar search, and minimap share the effective title. Names and modes survive autosave,
Save, portable export/import, and restart; restored terminals stay stopped.

Existing workspace titles remain manual, even when equal to a profile's default. A duplicate gets
a fresh automatic name for its new shell. Program requests with an explicit title remain manual;
requests without a title use automatic naming. Workspace format stays at 3; formats 1 and 2 still
load. Optional `titleMode` and `titleRevision` fields carry naming intent and protect newer host
decisions from stale saves.

Naming reads only dedicated name fields: Codex's `thread_name` in `session_index.jsonl`, matched
by the captured session ID, and Claude's `customTitle` (preferred) or `aiTitle` in that captured
project/session's JSONL metadata. It uses the terminal's launch-time `CODEX_HOME` or
`CLAUDE_CONFIG_DIR`, including a selected Claude account, or their usual home-directory defaults.
No prompts, raw scrollback, credential files, or other sessions' conversation histories are used
as naming context. Nothing is sent to an external service, and this feature adds no token or
subscription cost. Selecting a manual name disables further metadata reads for that card.

Local metadata is checked at most once every five seconds per eligible card, with one background
read at a time. A changed name settles for five seconds; subsequent visible changes are at least
60 seconds apart during that launch. Unchanged context does not churn titles. Reads are bounded
to 64 KiB for Codex and the first/last 64 KiB for Claude. Names are plain text, limited to 100
UTF-16 units without splitting emoji. Missing, malformed, unavailable, or unsupported metadata
keeps the last useful name or initial fallback. CLI versions without these fields, names outside
the bounded windows, Claude project paths longer than 200 encoded characters, and config-home
changes made inside an already running shell can use the fallback; restart a terminal after
changing its config home. No shared history scan or new AI summary is performed. Metadata formats
can change across CLI releases; real installed CLI versions still require manual verification.

The adapters follow the public [Codex session index](https://github.com/openai/codex/blob/main/codex-rs/rollout/src/session_index.rs)
and [Claude SDK metadata reader](https://github.com/anthropics/claude-agent-sdk-python/blob/main/src/claude_agent_sdk/_internal/sessions.py).

### Live terminal folders

A running card shows its shell's last reported current folder, including changes made with `cd`, `Set-Location`, or directory-stack commands. The full path is available on hover. Each terminal tracks its own folder. The last valid folder is saved for reopening and fresh shell starts; AI resumes use the captured session folder. An unavailable live directory leaves the last valid saved folder intact.

- **Windows PowerShell 5.1** (default) and **PowerShell 7**: a session-local prompt wrapper emits an encoded file URI after commands finish. Profiles and the existing prompt load normally; no profile file is edited. For PowerShell 7, set the launch command to exactly `pwsh` or `pwsh.exe`. Plain `powershell` / `powershell.exe` launchers also receive integration.
- **Command Prompt**: set the launch command to exactly `cmd` or `cmd.exe`. Its process-local `PROMPT` includes a directory report while preserving the existing visible prompt. These plain Windows shell launchers start directly.
- **Linux / macOS**: the managed login shell's process directory is queried about once per second, using `/proc/<pid>/cwd` on Linux and `/usr/sbin/lsof` on macOS. This works with native shells such as Bash and Zsh without modifying their startup files. Permission failures or a missing `lsof` report an unavailable directory. Polling has been checked natively on macOS with zsh and Bash; on Linux it has run only in the CI Bash drive, not on a desktop.

Before the first report, after a failed lookup, or in a PowerShell non-filesystem location (such as `HKCU:`), the running card shows **Current directory unavailable**. Stopped/restored cards initially show their last saved folder. Windows updates occur when the prompt returns; a long-running command can leave the last reported folder visible until then. Replacing the PowerShell prompt or cmd `PROMPT` after startup can disable reporting. Nested/remote shells, WSL launched inside Windows, shell launch commands with extra arguments, and applications that maintain their own logical directory are not automatically integrated; Unix polling continues to describe the managed top-level shell. Reports are display metadata, never input or instructions to change a process directory.


| Shortcut | Action |
| --- | --- |
| Ctrl + Shift + N | New terminal |
| Ctrl + Shift + D | Duplicate selected terminal into a fresh shell |
| Ctrl + O, outside a terminal | Open workspace |
| Ctrl/Cmd + S, in an editor card | Save the file |
| Ctrl/Cmd + F, in an editor card | Find and replace |
| F12, with a website selected or in use | Inspect the page |
| Ctrl + T / Ctrl + W, with a website selected or in use | New tab / close the tab |
| Ctrl + Tab / Ctrl + Shift + Tab, with a website selected or in use | Next / previous tab |
| Ctrl + Shift + F | Toggle focus for the selected terminal, or a split view of 2 to 4 selected terminals |
| Ctrl + Shift + P / Command + Shift + P | Open the terminal switcher, including while typing in a terminal |
| Ctrl/Cmd + Shift + B | Hide / show sidebar, including inside terminals |
| Ctrl + Alt + Shift + arrow keys | Move to the nearest terminal in that direction; from a terminal, type in it |
| Enter, outside a terminal | Type in the selected terminal (a stopped one gets its Start button) or file |
| Ctrl + Shift + E | Leave the terminal or file you are typing in, keeping it selected |
| Scroll / two-finger scroll over empty canvas | Zoom at the pointer |
| Ctrl + scroll (Command on macOS), outside the selected terminal | Zoom at the pointer outside Focus view |
| Ctrl + scroll over the selected terminal, or in Focus | Change that terminal's text size |
| Ctrl + 0 in a terminal | Reset its text size |
| Ctrl + C in a terminal | Copy selected text, or interrupt with no selection |
| Ctrl + V / Ctrl + Shift + V in a terminal | Paste clipboard text |
| Ctrl + Shift + C in a terminal | Copy selected text; no selection leaves clipboard intact |
| / outside a terminal or input | Reveal sidebar search and search the terminals on every canvas |
| V / H | Select / hand tool |
| T / N / R / O / L / A / Shift + F | Text, sticky note, rectangle, ellipse, line, arrow, frame tool |
| F | Arrange the selected terminals and board items |
| Esc | Return to the Select tool, then clear the selection |
| Ctrl + G / Ctrl + Shift + G | Group / ungroup the selection |
| Ctrl + Z / Ctrl + Shift + Z or Ctrl + Y | Undo / redo board changes |
| Ctrl + C / X / V / D | Copy, cut, paste, or duplicate board items |
| Alt while dragging, with snapping on | Place freely without snapping |
| Delete / Backspace | Delete selected board items |

Single-key and board shortcuts apply only when focus is outside a terminal or text field, so they never reach a running shell.

### Keyboard navigation

The keyboard is either on the canvas or typing in one terminal. A terminal you type in receives
every key except the app's Ctrl + Shift shortcuts, Ctrl + Alt + Shift + arrow keys among them, so
shells and full-screen programs keep Alt + arrow keys and Ctrl + Shift + arrow keys.

Ctrl + S and Ctrl + O go to the terminal you type in. In an editor card, Ctrl + S saves that card's file. Ctrl + S never saves the workspace: use the **Save workspace** button. In Claude Code,
**Ctrl + X** then **Ctrl + S** sends your message now instead of leaving it in the queue, and
**Ctrl + O** shows the transcript.

**Find terminal:** press **Ctrl + Shift + P** (**Command + Shift + P** on macOS), or right-click empty
canvas space and choose **Find terminal…**. The dialog focuses its query. Search by the displayed title,
folder, or profile; words match together without regard to case. An empty query shows all terminals
in sidebar order, initially highlighting the selected terminal. Folder/profile details and stable
card IDs distinguish duplicate titles. Title, folder, creation, and removal updates keep the query
and active terminal where possible; a removed result falls back to its next surviving row.

Use **↑/↓** to choose a result, then **Enter** to reveal and highlight it at the current zoom.
The keyboard stays on the canvas; press **Enter again** to type, or to focus a stopped terminal's
Start/Resume button. In Focus view, confirmation changes the focused terminal and reveals it on
the canvas when Focus ends. **Esc** or the dialog's close button cancels without changing selection
or camera, restoring the previous input/button (or the canvas if it is gone or hidden). Dialog
keystrokes stay out of shells. **Ctrl + P** remains available to terminal programs; **/** still
focuses sidebar search and **Ctrl + Shift + F** still toggles Focus. Search works locally without AI.

- **Ctrl + Alt + Shift + ←/→/↑/↓** (Command + Option + Shift on macOS) moves to the nearest
  terminal that way. On the canvas, the sidebar, and the toolbars it selects that terminal
  without typing in it. While you type in a terminal, it moves your typing straight into the next
  one, as Enter would; a terminal that is not running gets its Start or Resume button instead,
  and with no terminal that way you keep typing where you are. It does not apply while you edit
  board text. With the minimap focused, plain arrow keys still pan the view.
- **Enter** types in the selected terminal. If the terminal is not running, Enter moves to its
  Start or Resume button instead, so a command never starts without a second Enter.
- **Ctrl + Shift + E** (Command + Shift + E on macOS) leaves the terminal you are typing in and
  selects it on the canvas. Clicking a terminal still types in it straight away.

Which terminal is nearest:

- A terminal is a candidate when its center lies past the current one's center in that direction
  and it either overlaps the current one's span across that direction or lies within 45 degrees of
  it. A terminal one column over but several rows down is reached with the arrow that points down.
- Candidates are ranked by the gap in that direction plus twice the sideways gap. Overlapping or
  oversized cards have no gap, so a card partly under another is still reachable. Ties go to the
  candidate whose center is closest to the line of travel, then the nearer one, then the one
  nearest the top left, then the lower terminal ID. The same layout always gives the same answer.
- Navigation starts from the terminal you are typing in, otherwise from the selected element. A selected group starts from the element you
  selected in it, and a selected note, shape, or other item starts from that item. Reaching a
  grouped terminal selects its group, as clicking it does, and highlights that terminal.
- With nothing selected, any arrow selects the terminal nearest the middle of the view. With no
  terminals on the canvas, a notification says so. When no terminal lies that way, the selection
  stays and the selected terminal is brought back into view.

The selected terminal gets a bright outline while the canvas has the keyboard. The canvas pans as
little as needed to show it clear of the toolbars and keeps its zoom; a terminal larger than the
view is aligned by its top-left corner so its header shows. In **Focus** view, Ctrl + Alt + Shift + arrow keys
switch the focused terminal using the canvas layout, typing in it when you started in a terminal, and the canvas is panned so the terminal is
in view when you return.

### Directory tracking and fallback

Windows PowerShell and PowerShell 7 report their FileSystem location at each prompt, including after `cd`, `Set-Location`, and `Push-Location`. Duplicate uses the same directory reports as the live folder display and requires an idle shell. The session wraps the existing `PSConsoleHostReadLine` function, preserving its reader and key bindings, to clear readiness before each accepted line executes. This also covers pasted commands buffered inside PSReadLine, which a console key-queue check cannot detect. The final idle prompt restores duplication. Missing or subsequently replaced readers require folder review. Custom prompt output, `$?`, strict mode, and native exit status are preserved.

While a command/AI CLI or nested shell is running, before the first prompt, in a non-filesystem provider such as `HKCU:`, or when the console cannot confirm idle input, Duplicate opens the New terminal dialog with an explanation and the first available folder: the source last saved directory, home, then the app's working directory. Review or browse before starting. Deleted/inaccessible directories and stopped cards follow the same flow. Command Prompt updates its live folder label but cannot confirm idle input, so Duplicate uses the review dialog there as well.

On Linux and macOS, Duplicate queries the managed shell's process directory afresh rather than reusing the display's polling cache (`/proc/<pid>/cwd` on Linux, `/usr/sbin/lsof` on macOS). A missing tool or failed lookup opens fallback review. Native macOS duplication/polling and the Linux controlled Bash drive passed; Linux desktop behavior remains unverified. Directories belonging to independently launched child shells are not tracked; native folder-picker behavior outside Windows remains unvalidated.

## Persistence and process lifecycle

Layouts autosave to `workspace.terminalcanvas` in the app's data folder: `%APPDATA%/terminal-canvas/` on Windows, `~/Library/Application Support/terminal-canvas/` on macOS, and `~/.config/terminal-canvas/` on Linux. It is the same folder the Electron build used. **Save workspace** exports a portable `.terminalcanvas` JSON file. A workspace contains names, geometry, profile IDs, project paths, launch commands, terminal text sizes, optional AI session metadata (provider, UUID, and session folder), and board items with their text, colors, text sizes, groups, and connectors. It does not save terminal output, credentials, or process IDs. Keep secrets out of launch commands because those commands are saved in plain text. Session IDs identify local conversation history; they do not transfer that history or authentication to another computer.

Images are copied into `%APPDATA%/terminal-canvas/assets/` under a SHA-256 content name; workspace files store only that name, so a regular saved workspace opened on another computer shows *Image unavailable*. Click the workspace name at the top of the sidebar and choose **Export portable copy** to write a separate file with every referenced image embedded. Opening that file copies the images back into the local assets folder, re-hashing each one; the file must be smaller than 64 MB. Image bytes are validated by signature, never by file name, and SVG is not accepted.

Images stay in the assets folder after you remove them from the board. Choose **Clean up images** in the same menu to delete the ones that the current workspace, its undo history, and copied items no longer use; it shows how many and how much space first, and asks before deleting. Workspace files you saved earlier that are not portable copies show deleted images as *Image unavailable*, so export portable copies of layouts you want to keep before cleaning up.

Workspace format version 3 stores nested groups, item colors, and text sizes. Files in format 1 (version 0.1) and format 2 open unchanged and are saved as format 3. Earlier versions of Terminal Canvas cannot open format 3 files. Website cards are stored as sticky notes with a `website` mark, so format 3 versions without website cards show the address as a note, and drop the mark if they save the workspace. Editor cards are stored the same way, with an `editor` mark and the file's path as the text. The part of a note or label past 10,000 characters is stored in a separate `moreText` field. Versions without it open the workspace and show the first 10,000 characters, and drop the rest if they save the workspace.

Restored cards are stopped until explicitly started, both on reopening the app and when importing a workspace. Cards with a captured AI session ID offer **Resume session**, which starts a new shell in the session folder and runs `codex resume <UUID>` or `claude --resume <UUID>`. **Start fresh shell** opens a plain shell without running the saved command, retaining the last captured AI ID for a later retry. For a new AI conversation, launch the tool in that shell. Without an ID, **Start terminal** runs the configured launch command. The header also offers a fresh-shell button after a process exits; stop a running shell before using it.

### Keep terminals running

If a shell exits while the workspace is open, Terminal Canvas tries to start a fresh shell on the same card. If a kept terminal is still running, the app reconnects to it first. A fresh shell keeps the card's last known folder and saved AI session ID. The app stops retrying if recovery fails or the replacement exits again within 10 seconds.

Use **Stop** or the card's close button to end a terminal yourself. An AI agent can explicitly end its own terminal with [`tc-hook finish`](docs/agent-launch.md#finish-a-terminal).

Turn on **Keep running** in the footer, next to the Settings gear (or **Settings → Keep terminals running**), to keep terminals running after you quit. Quitting the app, opening another workspace, or reloading then leaves the terminals you start afterwards running, programs and output included. When their workspace opens again, the cards attach to them automatically; **Start** on such a card attaches too, and **Start fresh shell** replaces the terminal. **Stop** and closing a card end it. Terminals that were already running when you turned the setting on are unchanged until you restart them.

A kept terminal is not told when you switch to another app, so programs that dim while unfocused, such as Claude Code, stay active while you work elsewhere. Moving to another card or control inside Terminal Canvas still reports the focus change.

On Windows, Terminal Canvas's own helper keeps the terminals: `tc-hook` runs in the background from a copy in the app's data folder (`terminal-helper`), outside the app, and exits on its own once no kept terminals remain. Kept terminals type, redraw, and report folders and AI sessions exactly like other terminals. Reattaching replays up to 1 MB of recent output as scrollback and redraws the screen. Ending the helper process ends its terminals.

On macOS and Linux, each kept terminal runs in its own tmux session, named `tc-<card ID>`, on a separate tmux server (`tmux -L terminal-canvas ls` lists them). tmux is found on `PATH` or in the usual install folders (`/opt/homebrew/bin`, `/usr/local/bin`, `/usr/bin`); to use another copy, add `"tmuxProgram": "<path>"` to `settings.json` in the app's data folder. Your own tmux configuration applies, including the prefix key, except that Terminal Canvas hides the status bar in its own sessions. tmux does not pass escape sequences through, so in a tmux terminal the folder and AI launches are read from tmux once a second instead: folder changes appear up to a second late, and a Codex session is recorded from Codex's own hook rather than its printed header.

### What can be recovered

- **Shell folders:** the integrated Windows PowerShell prompt reports the latest filesystem directory after each command. Bash also has a prompt integration, installed after its normal login profiles finish so their environment and prompt setup remain available. Command Prompt uses its process-local PROMPT reports. Linux and macOS also poll the managed shell directory, including shells without prompt integration; OSC 7 reports are supported on Windows. Starting a fresh shell falls back to Home if the saved folder has disappeared. An AI resume with a missing session folder reports the problem and retains its ID.
- **Claude Code:** ordinary `claude` launches, including those typed manually in a terminal, are wrapped with a per-terminal `SessionStart` hook. An argument-free launch also receives an explicit `--session-id`. The hook reports UUID changes on startup, resume, and clear, without reading transcripts. If you supply your own `--settings`, Terminal Canvas leaves that launch's settings alone and cannot install its hook. Disabled hooks, overridden shell functions, nested shells, and absolute executable paths can prevent automatic capture.
- **Codex:** ordinary `codex` launches through the integrated shell receive a per-launch `SessionStart` hook. On Codex versions with lifecycle hooks enabled, it reports the exact ID on startup, resume, and clear, before an exit hint is printed. If Codex asks you to review the hook, open `/hooks`, trust the Terminal Canvas command, then restart Codex so its startup hook runs. Terminal Canvas preserves Codex's hook trust checks. Other configuration layers' hooks remain in place, and no global CLI configuration is edited. Explicit CLI overrides of `hooks.SessionStart`, disabled hooks, older Codex versions without lifecycle hooks, nested shells, and absolute executable paths can prevent automatic capture. Explicit UUIDs passed to `codex resume` and active-launch output beginning with `session id:` or `To continue this session, run codex resume <UUID>` remain fallbacks. Without a hook or explicit ID, closing the app before an exit hint is printed cannot recover that new conversation. Ordinary shell output is ignored, and Terminal Canvas never guesses the latest conversation from a shared history folder.
- **Failed resumes:** missing tools and nonzero tool exits leave a usable shell and the saved metadata available. The tool displays authentication, expired/deleted-session, and other provider errors in the terminal. There is no automatic retry or substitution with a different conversation. Install/authenticate the tool, stop the shell, then retry Resume, or choose Start fresh shell. A syntactically valid UUID cannot prove the provider still has the conversation.
- **Unexpected shutdowns:** host-observed folder and ID changes queue an immediate atomic recovery write, independently of the renderer's 500 ms layout debounce. Hook files are polled every 500 ms and read again on tool exit, terminal stop, save/export, and app close. A normal close flushes the final snapshot before exiting; a renderer crash preserves the last host-known layout. A forced process kill or power loss can still lose changes not yet observed or written. Orphaned integration files may remain in the app's data folder after a crash; they contain no terminal output or credentials.

Shell variables, activated environments, terminal scrollback, running commands, and process memory are not recovered. Closing the app stops its managed terminals. Gemini and arbitrary custom tools retain their shell folder and configured command but have no provider-specific resume integration. Terminal cards have no fixed count limit; capacity depends on available system resources. Workspaces remain limited to 1,000 board items, 64 MB per workspace file, and 5,000 scrollback lines per terminal.

The supported resume commands and Claude hook input are described in the [Codex CLI reference](https://developers.openai.com/codex/cli/reference), [Claude CLI reference](https://code.claude.com/docs/en/cli-reference), and [Claude hooks reference](https://code.claude.com/docs/en/hooks). Only per-launch settings and files under the app's user-data directory are created; global CLI configuration is not edited.

## tmux protocol spike (issue #35, phase 1)

`crates/tc-tmux` is a protocol spike; terminals do not run in tmux yet. Closing Terminal Canvas
still stops its terminals; no background-running toggle or session attachment UI is shipped in this
phase. The app uses the crate only to detect and install tmux, and it never contacts the default server.

| Platform | Phase 1 |
| --- | --- |
| macOS / Linux | Native tmux protocol probes on an explicit private socket |
| Windows (MSYS2 tmux) | Experimental; probes pass locally against MSYS2 tmux 3.8, not in CI |
| Remote tmux over WSL / SSH | Deferred |

The minimum is **tmux 3.3+**, because 3.2 lacks per-window control-client sizing. Discovery checks
`PATH`, then `/opt/homebrew/bin`, `/usr/local/bin`, and `/usr/bin`, or `C:\msys64\usr\bin` on
Windows; library callers may supply `Options.binary`. The native test override is `TC_TMUX_BINARY`.
CI probes both the runner's current tmux and a checksum-pinned 3.3a build.

**Installing tmux from the app.** On launch, if tmux 3.3+ is missing and a supported package
manager is found, Terminal Canvas offers to install it (after the agent setup, if that is offered).
Declining is remembered in `tmux-setup.json`; **Settings → Install tmux…** checks again and offers the
install at any time. The install runs in a new terminal on the canvas, so you follow its progress and
answer any UAC, `sudo`, or package-manager prompt there:

| Platform | Command |
| --- | --- |
| Windows | `winget install MSYS2.MSYS2` (skipped when MSYS2's `pacman` is found), then `pacman -Sy --needed tmux util-linux` in MSYS2 |
| macOS | `brew install tmux` (Homebrew is required) |
| Linux | `sudo` with the first of `apt-get`, `dnf`, `pacman`, `zypper`, `apk` |

Test (`e2e`) builds never detect, offer, or run the install.

Windows tmux comes from MSYS2, a POSIX layer. Its control clients cannot hand their stdin/stdout to
the server over MSYS2's emulated Unix socket, so the client runs `tmux -C` on an MSYS2 pty created by
`script`, in raw mode, and sets `MSYS=noglob` so `#{...}` arguments are not brace-expanded.

```sh
cargo test -p tc-tmux
# Creates and cleans up disposable private servers, never the default:
cargo test -p tc-tmux --test native -- --ignored --nocapture --test-threads=1
# Windows, against MSYS2 tmux (PowerShell):
$env:TC_TMUX_BINARY = 'C:\msys64\usr\bin\tmux.exe'; cargo test -p tc-tmux --test native -- --ignored --nocapture --test-threads=1
```

The probes check raw OSC 7/777 and UTF-8 output, literal hex input, subscriptions, independent
window sizes, reply correlation, pause/continue, and shell PID/history survival after detaching
and reattaching the library client. They do not establish desktop recovery or lossless flood
handling. tmux's pause discards protocol output; continuing starts at the current offset, so a
future backend must resynchronize from pane history. See [the process-layer findings](docs/architecture.md#tmux-control-mode-spike).

## Development and validation

| Command | Purpose |
| --- | --- |
| `npm ci` | Install the three pinned development dependencies; no native Node install scripts run |
| `cargo run -p terminal-canvas` / `npm start` | Run the Rust desktop host; build `tc-hook` first |
| `cargo xtask check` | rustfmt, clippy, Rust and JavaScript tests, syntax, native icons, and golden parity |
| `cargo test --workspace` | Host/process tests and every golden fixture; the style parity test needs Node on PATH |
| `npm test` | Renderer, geometry, pointer, minimap, bridge, and E2E-helper unit tests |
| `cargo xtask syntax` / `npm run check` | Parse JavaScript and the package manifest without executing scripts |
| `node scripts/capture-golden.cjs --check` | Reproduce frozen Electron-era behavior fixtures from the test-only oracle |
| `cargo xtask icons [--check]` | Generate/verify native icons with pinned resvg, without Electron or a display |
| `npm run test:e2e` | Windows WebView2 desktop/restoration suite after building the E2E app and hook |
| `cargo xtask package-windows` / `npm run build` | Windows NSIS installer and portable zip preparation |
| `npm run test:layout` | macOS rendered-layout comparison with the pre-migration UI; run `npm ci --prefix tests/visual` first (see [tests/visual](tests/visual/README.md)) |

For Windows E2E, install PowerShell 7 as well as the built-in Windows shells, build with
`cargo build -p tc-hook` and `cargo build -p terminal-canvas --features e2e`, then run
`node tests/e2e/preflight.cjs` and `npm run test:e2e`. Playwright connects to WebView2 over a debugging port set only in the child test
process; the test build supplies it through the native API on elevated Windows. Test workspace/webview files stay under `.cache/tauri-smoke-profile` or
`.cache/tauri-restoration-profile`. Controlled local CLI substitutes do not contact providers.
Clipboard tests preserve native formats, and test-only PowerShell shells skip user profiles and disable file history/predictions to keep the fixtures isolated. Native screenshots are saved as `.cache/tauri-*.png`.

The browser-access E2E test also requires Microsoft Edge. After building the isolated app and hook,
run `node --test tests/e2e/remote-browser.test.cjs` for its focused controller/viewer check. It saves
screenshots of the initial browser view, the controller, and the desktop under
`.cache/tauri-remote-browser-*.png`. The Windows CI screenshot artifact includes these. A local pass
does not replace the ten complete native E2E runs.

`tests/reference/node-host/` contains frozen, standalone compatibility oracles, not an application
host. They use Node built-ins only, are invoked only by the golden capture, and are excluded from
Tauri's frontend and distribution. Rust tests replay all captured fixtures; UI tests read JSON
factory fixtures. Golden updates must be intentional and reviewed.

Windows cleanup uses the documented local `portable-pty` patch in `vendor/portable-pty/PATCH.md`.
A mandatory kill-on-close Job Object is attached in process creation before startup children can
escape. Unix Stop signals process groups. The PTY backend has a reader, writer, and exit waiter;
output pauses at 256,000 unacknowledged UTF-16 units and resumes below 32,000. The UI acknowledges
output once xterm parses it. While the window is minimized or covered, it acknowledges output on
arrival (up to 4,000,000 unparsed units), and the webview's background timer throttling is turned
off, so terminals keep running when the app is not in front. Input is applied in
per-terminal sequence order, and the host actor owns all mutable terminal/recovery state.

## Windows distribution

Rust builds have not been published as a GitHub release yet. CI builds an NSIS installer and a
portable ZIP for each validated change and keeps them as workflow artifacts.

- **Installer:** installs the WebView2 Runtime if it is missing.
- **Portable ZIP:** extract the whole ZIP into a folder you can write to and start
  `Terminal Canvas.exe` at its top. That file is a small launcher; each version's app and its
  `tc-hook.exe` live together in `versions/<version>/`, and `versions/active.json` names the one
  that starts. Move or copy the folder as a whole. It needs the WebView2 Runtime, which Windows 11
  already includes.

Neither package is code-signed, so Windows SmartScreen may warn on first launch.

To build the packages yourself, install the pinned CLI with
`cargo install tauri-cli --version 2.12.4 --locked`, then run `cargo xtask package-windows` on
Windows. It builds the release hook and runs `cargo tauri build` with `src-tauri/bundle.windows.json`,
writing both packages to `release/`. The manual release-artifact workflow validates the source and
ten consecutive Windows E2E runs before uploading; it does not publish a release.

## Releases and automatic updates

Release builds check GitHub 20 seconds after startup and every 30 minutes while the app stays open. Returning to the window also checks if the interval has elapsed. **Check for updates** in Settings checks immediately and reports the result. The top bar shows download, verification and preparation progress. The sidebar shows the running version.

When a newer release is ready, **What’s new** shows its version, highlights and any feature demos. Play a GIF or show an image in the announcement, or download its demo ZIP to try the sample files. Dismiss the announcement to keep working. **Update available** in the top bar and **Check for updates** reopen it, and a newer release can show a fresh announcement. If the app is up to date, there’s no announcement.

- **Installed copies** download and verify the update in the background. **Restart to update** saves your layout and asks before stopping running terminals. This covers the Windows NSIS installer, the portable Windows folder, the macOS app bundle, and Linux AppImage and Debian packages. Debian may ask for an administrator password.
- **Portable Windows copies** download the signed portable ZIP and prepare it beside the running version. At restart the launcher switches versions. If the update fails to start, the launcher restores the previous version and the app offers the release as a download.
- **Copies that need a manual install** show **Get the update**, which opens the release page. This covers older portable ZIPs, folders that cannot be written to, standalone binaries, and macOS copies launched from their downloaded disk image.

**Moving to the self-updating portable folder.** Portable copies from before the launcher can't update themselves. Download the portable ZIP of the first release that has the launcher once, and extract it into a new folder; later updates use **Restart to update**. Your layout, settings, and images are in the app's data folder, not the portable folder, so they carry over. A shortcut or taskbar pin should point to the launcher at the folder's top rather than to a version folder, which an update replaces.

Debug, test, and E2E builds never check for updates. To turn checks off in a release build, set `TERMINAL_CANVAS_DISABLE_UPDATES=1`. The sidebar shows the running version.

Click **What’s new** in the workspace header to open the bundled feature demos, including in source builds and offline. When a newer release is ready, **Update available** opens its release highlights and update actions.

Every updater package is signed with the key whose public half is `plugins.updater.pubkey` in `src-tauri/tauri.conf.json`. The app rejects any package that this key didn't sign, or that was signed for a different version than `latest.json` announces (`requireSignedVersion`). The private key must never be committed. Store it as the `TAURI_SIGNING_PRIVATE_KEY` repository secret, and add `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` if the key has a password. If the key is lost, installed copies can't update automatically: publish a new public key in a release that users install by hand.

### Publishing

After CI passes for a push to `main`, GitHub Actions builds and publishes the next patch release. If the latest tag is `v0.2.2`, the next release uses `v0.2.3`. The workflow records the version in `Cargo.toml` and `Cargo.lock` on a release commit tagged directly above the tested commit. A higher workspace version merged to `main` requests a major or minor release. Retries reuse the same tag. The **Publish release** workflow can also retry an existing tag.

The workflow builds signed Windows x64, macOS Apple silicon (M1 and newer), and Linux x64 packages. `cargo xtask release` verifies every expected package and creates the updater manifest and checksums. The workflow adds notes and demos to the manifest, uploads the files to a draft GitHub release, then publishes it. Apps read `releases/latest/download/latest.json`. Complete required manual release checks before merging to `main`, since successful CI starts publication automatically.

### Adding a feature demo

Include an entry in `docs/announcements/<feature>/` with each user-visible feature PR. Add an `announcement.json` with `title`, `summary` and `caption`, plus one `demo.gif` or `demo.png` up to 2 MiB. Include short instructions and any sample files that help users try the feature. Use a new folder for a new announcement. CI validates the folder, and the release workflow attaches the image and a ZIP of the folder to the release. For a working example, see [the terminal preview demo](docs/announcements/terminal-previews/README.md).

To build this platform's packages locally, run `cargo xtask package [--target <triple>] [--updater]`. Supported targets are `x86_64-pc-windows-msvc`, `aarch64-apple-darwin`, and `x86_64-unknown-linux-gnu`. Packages go to `release/`: the Windows installer and portable zip; a macOS `.dmg` (plus `.app.tar.gz` with `--updater`); or a Linux `.AppImage` and `.deb`. With `--updater`, each updatable package also gets a `.sig`; the Tauri CLI signs the portable zip with `cargo tauri signer sign --app-version`, since the bundler doesn't make it. macOS packages are ad-hoc signed, not notarized. The first launch from a downloaded disk image needs Control-click → **Open**, or approval under System Settings → Privacy & Security; updates the app downloads itself are not quarantined. Windows packages are not Authenticode-signed, so SmartScreen may warn on the first install.

## Upgrading from the Electron build

Version 0.2.0 replaces the Electron host (0.1.0) with Rust and Tauri. The interface and features
are unchanged.

- **Your data carries over.** Both versions use the same data folder, so the autosave, images, and
  saved AI session IDs are picked up with no migration step. Workspace files open in either version.
- **Run one version at a time.** They share recovery data, so running both at once can overwrite
  each other's autosave.
- **Smaller download.** The installer is about 3 MB and the portable ZIP about 4.5 MB, compared with
  114 MB for the Electron portable app. The Rust app uses the system WebView2 instead of bundling
  Chromium; that runtime is not counted in these sizes.
- **Rolling back.** The last Electron app is attached to the
  [`electron-final` release](https://github.com/yutigi/TerminalCanvas/releases/tag/electron-final).
  Its tag marks the last source where Electron was the default.

## Validation status

The Rust-only code passed [CI run 42901548863](https://github.com/yutigi/TerminalCanvas/actions/runs/42901548863)
as candidate `27e8774`:

- Windows, macOS, and Ubuntu builds and tests, including 18 golden files that compare Rust output
  with the original JavaScript host
- ten consecutive 22-case Windows desktop suites (220 passes, zero skips) and the same suite from a
  relocated PowerShell 5.1 test kit
- Windows packaging, with import checks on both shipping executables

On macOS, the native app was checked by hand: shells, live folders, Duplicate, Stop and close, Save,
Export, and Open with images, Claude and Codex session capture and resume (using local stand-ins),
clipboard shortcuts, board tools, and file drop. Rendered layout is compared with the pre-migration
UI in the [visual parity check](tests/visual/README.md).

Still open before the cutover merges:

- the [Windows 11 checklist](tests/manual/windows11-checklist.md): installer and portable app on a
  clean machine, opening an Electron autosave with images, and the 22-case suite
- the [portable update checks](tests/manual/portable-updates.md): signed upgrades of an installed and
  a relocated portable copy, and recovery from interrupted or failed updates
- selecting and cancelling the native folder picker on macOS

Linux desktop behavior has not been validated. Details, measurements, and limits are in the
[migration plan](docs/rust-migration-plan.md#progress) and the
[Windows baseline](docs/windows-migration-baseline.md). Source lives in `src/`, `crates/`, and
`src-tauri/`; see [the architecture](docs/architecture.md) and `AGENTS.md` for layout and constraints.
