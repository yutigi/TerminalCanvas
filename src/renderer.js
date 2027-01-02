/* The renderer owns layout and terminal emulation. All OS access goes through preload. */
'use strict';
const $ = selector => document.querySelector(selector);
const paths = {
    canvas: '<rect x="3" y="3" width="18" height="18" rx="3"/><path d="M3 9h18M9 9v12"/>',
    sidebar: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16"/>',
    layout: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18"/>',
    'chevrons-up': '<path d="m7 11 5-5 5 5M7 18l5-5 5 5"/>',
    terminal: '<rect x="2" y="4" width="20" height="16" rx="3"/><path d="m6 9 4 3-4 3m7 0h5"/>',
    folder: '<path d="M3 7V5a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Z"/>',
    copy: '<rect x="8" y="8" width="13" height="13" rx="2"/><path d="M16 8V3H3v13h5"/>',
    plus: '<path d="M12 5v14M5 12h14"/>', minus: '<path d="M5 12h14"/>',
    search: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 5 5"/>',
    'chevron-down': '<path d="m6 9 6 6 6-6"/>',
    'arrow-up': '<path d="M12 19V5m-6 6 6-6 6 6"/>', 'arrow-down': '<path d="M12 5v14m-6-6 6 6 6-6"/>',
    more: '<path d="M5 12h.01M12 12h.01M19 12h.01" stroke-width="3"/>',
    pencil: '<path d="M4 20h4L19 9l-4-4L4 16v4Zm9-13 4 4"/>',
    'file-plus': '<path d="M6 3h8l5 5v13H6V3Z"/><path d="M14 3v5h5M12 12v5m-2.5-2.5h5"/>',
    code: '<path d="m8 7-5 5 5 5M16 7l5 5-5 5"/>',
    monitor: '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M12 16v4m-4 0h8"/>',
    help: '<circle cx="12" cy="12" r="9"/><path d="M9.5 8.5a2.5 2.5 0 0 1 5 0c0 2-2.5 2-2.5 4M12 16h.01"/>',
    save: '<path d="M20 21H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h13l4 4v13a1 1 0 0 1-1 1Z"/><path d="M7 3v6h9V3M7 21v-8h10v8"/>',
    grid: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',
    maximize: '<path d="M8 3H3v5m13-5h5v5M3 16v5h5m13-5v5h-5"/>',
    minimize: '<path d="M3 8h5V3m13 5h-5V3M8 21v-5H3m13 5v-5h5"/>',
    scroll: '<path d="m8 7 4-4 4 4m-4-4v18m-4-4 4 4 4-4"/>',
    scan: '<path d="M8 3H3v5m13-5h5v5M3 16v5h5m13-5v5h-5M8 12h8m-4-4v8"/>',
    move: '<path d="M12 2v20M2 12h20M9 5l3-3 3 3M9 19l3 3 3-3M5 9l-3 3 3 3m14-6 3 3-3 3"/>',
    lock: '<rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3m-4 4v3"/>',
    pointer: '<path d="m5 3 14 9-7 1-3 7-4-17Z"/>',
    hand: '<path d="M8 13V6a2 2 0 0 1 4 0v6-7a2 2 0 0 1 4 0v7-4a2 2 0 0 1 4 0v7c0 5-3 7-7 7-3 0-5-2-7-4l-3-4a2 2 0 0 1 3-2l2 2Z"/>',
    play: '<path d="m8 4 12 8-12 8V4Z"/>', stop: '<rect x="6" y="6" width="12" height="12" rx="1"/>',
    x: '<path d="m6 6 12 12M6 18 18 6"/>',
    type: '<path d="M5 7V5h14v2M12 5v14m-3 0h6"/>',
    note: '<path d="M4 4h16v10l-6 6H4V4Z"/><path d="M14 20v-6h6"/>',
    square: '<rect x="4" y="5" width="16" height="14" rx="2"/>',
    circle: '<ellipse cx="12" cy="12" rx="9" ry="8"/>',
    line: '<path d="M5 19 19 5"/>',
    arrow: '<path d="M5 19 19 5M10 5h9v9"/>',
    frame: '<path d="M7 3v18M17 3v18M3 7h18M3 17h18"/>',
    image: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="2"/><path d="m21 16-5-5-9 9"/>',
    globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18"/>',
    back: '<path d="M19 12H5m6-6-6 6 6 6"/>', forward: '<path d="M5 12h14m-6-6 6 6-6 6"/>',
    package: '<path d="M12 3 3 8l9 5 9-5-9-5Z"/><path d="M3 8v8l9 5 9-5V8m-9 5v8"/>',
    power: '<path d="M12 3v9m5.7-6.7a8 8 0 1 1-11.4 0"/>',
    refresh: '<path d="M20 11a8 8 0 1 0-2.3 5.7"/><path d="M20 4v7h-7"/>',
    undo: '<path d="M9 14 4 9l5-5"/><path d="M4 9h10a6 6 0 0 1 0 12h-3"/>',
    redo: '<path d="m15 14 5-5-5-5"/><path d="M20 9H10a6 6 0 0 0 0 12h3"/>',
    trash: '<path d="M4 7h16M10 11v6m4-6v6M6 7l1 13h10l1-13M9 7V4h6v3"/>',
    user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
    settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z"/>',
    spark: '<path d="M12 3l1.9 5.6L19.5 10l-5.6 1.9L12 17.5l-1.9-5.6L4.5 10l5.6-1.4Z"/><path d="M19 15v4m-2-2h4"/>',
    columns: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M12 4v16"/>',
    rows: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 12h18"/>',
    pin: '<path d="M9 3h6l-1 6 4 3v2H6v-2l4-3-1-6Z"/><path d="M12 14v7"/>',
    palette: '<path d="M12 3a9 9 0 0 0 0 18c1.1 0 2-.9 2-2 0-.5-.2-1-.5-1.3-.3-.4-.5-.8-.5-1.3 0-1.1.9-2 2-2h2.4A4.6 4.6 0 0 0 21 9.8C21 6 17 3 12 3Z"/><circle cx="7.5" cy="11.5" r="1"/><circle cx="10" cy="7.5" r="1"/><circle cx="14.5" cy="7.5" r="1"/>',
    magnet: '<path d="M6 3v9a6 6 0 0 0 12 0V3h-4v9a2 2 0 0 1-4 0V3H6Z"/><path d="M6 8h4m4 0h4"/>',
    grip: '<circle cx="9" cy="6" r="1"/><circle cx="15" cy="6" r="1"/><circle cx="9" cy="12" r="1"/><circle cx="15" cy="12" r="1"/><circle cx="9" cy="18" r="1"/><circle cx="15" cy="18" r="1"/>',
    shapes: '<rect x="3" y="3" width="8" height="8" rx="1"/><circle cx="17" cy="7" r="4"/><path d="m7 14 4 7H3l4-7Z"/><rect x="13" y="14" width="8" height="7" rx="1"/>'
};
function icon(name) { return `<svg viewBox="0 0 24 24" aria-hidden="true">${paths[name] || paths.terminal}</svg>`; }
document.querySelectorAll('[data-icon]').forEach(el => { el.innerHTML = icon(el.dataset.icon); });
const bridge = window.terminalCanvas;
const viewport = $('#viewport');
const world = $('#world');
const minimap = $('#minimap');
const minimapMap = $('#minimap-map');
const sessions = new Map();
// Whole CSS pixels; a card leaves out its `fontSize` at the default. The host validates the same range.
const TERMINAL_FONT = window.TerminalCanvasItemStyles.TERMINAL_FONT_SIZE;
// Terminals sit inside the zoomed world; xterm needs mouse coordinates without that scale.
window.TerminalCanvasPointer?.install(window);
let workspace, profiles = [], selected, focused, hand = false, autosaveTimer, toastTimer, saveRevision = 0, confirmation;
let ready = false, formBusy = false, duplicateBusy = false, activeDrags = 0;
let topCardZIndex = 0;
let minimapVisible = true, minimapLayout, minimapDrag;
// UI preferences belong to this webview profile, never to a workspace or its undo history.
const SIDEBAR_PREFERENCE_KEY = 'terminal-canvas.sidebar.v1';
const MAX_FOLDED_CANVASES = 200;
const sidebarPreferences = { collapsed: false, folded: [] };
try {
    const saved = JSON.parse(window.localStorage.getItem(SIDEBAR_PREFERENCE_KEY));
    if (typeof saved?.collapsed === 'boolean') sidebarPreferences.collapsed = saved.collapsed;
    if (Array.isArray(saved?.folded)) sidebarPreferences.folded = saved.folded.filter(id => typeof id === 'string').slice(-MAX_FOLDED_CANVASES);
} catch { /* Missing, malformed, or unavailable storage keeps the expanded defaults. */ }
// Focus hides the sidebar temporarily; the toggle and search can reveal it for this Focus visit.
let focusSidebarRevealed = false;
// A Focus view of several terminals: `{ cardIds, orientation: 'row' | 'column', sizes }`, saved with its canvas.
let split = null;
function saveSidebarPreferences() {
    try { window.localStorage.setItem(SIDEBAR_PREFERENCE_KEY, JSON.stringify(sidebarPreferences)); }
    catch { /* A blocked or full store must not prevent using the sidebar. */ }
}
// The top bar (workspace header and canvas tabs) can be hidden on its own, independent of the
// sidebar and Focus: by its own button or Ctrl/Cmd+Shift+H. That shortcut and the footer's View
// menu restore it.
const VIEW_PREFERENCE_KEY = 'terminal-canvas.view.v1';
// Terminal title bars (each card's title and folder rows) can be hidden too, so terminals fill their cards.
// The Add to canvas toolbar can be hidden and moved; `createToolbarPosition` is null at its default spot.
const viewPreferences = { topBarHidden: false, terminalTitlesHidden: false, createToolbarHidden: false, createToolbarPosition: null };
try {
    const saved = JSON.parse(window.localStorage.getItem(VIEW_PREFERENCE_KEY));
    for (const key of Object.keys(viewPreferences)) {
        if (typeof viewPreferences[key] === 'boolean' && typeof saved?.[key] === 'boolean') viewPreferences[key] = saved[key];
    }
    viewPreferences.createToolbarPosition = toolbarPosition(saved?.createToolbarPosition);
} catch { /* Missing, malformed, or unavailable storage keeps every bar visible. */ }
// A saved toolbar place is a fraction from 0 to 1 on each axis, or nothing.
function toolbarPosition(value) {
    const fraction = n => typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 1;
    return value && typeof value === 'object' && fraction(value.x) && fraction(value.y) ? { x: value.x, y: value.y } : null;
}
// Where keyboard focus goes when the control holding it is hidden: the sidebar's own toggle while
// the top bar shows it, otherwise the footer's View button.
const chromeFocusTarget = () => viewPreferences.topBarHidden ? $('#view-menu-button') : $('#sidebar-toggle');
// Showing or hiding chrome changes the viewport size; the board itself never moves. Keep the world
// point at the viewport's center where it was, then lay out panes, the dock, and terminals again.
function relayoutViewport(width, height, preserveCenter) {
    if (!ready) return;
    renderCanvasPanes();
    if (preserveCenter) {
        workspace.camera.x = Math.max(-100000, Math.min(100000, workspace.camera.x + (viewport.clientWidth - width) / 2));
        workspace.camera.y = Math.max(-100000, Math.min(100000, workspace.camera.y + (viewport.clientHeight - height) / 2));
    }
    renderDock();
}
function renderSidebar({ preserveCenter = true } = {}) {
    const width = viewport.clientWidth, height = viewport.clientHeight;
    const sidebar = $('#sidebar'), toggle = $('#sidebar-toggle');
    const collapsed = focused ? !focusSidebarRevealed : sidebarPreferences.collapsed;
    const label = collapsed ? 'Show sidebar' : 'Hide sidebar';
    if (collapsed) closeSidebarMenu();
    if (collapsed && sidebar.contains(document.activeElement)) chromeFocusTarget().focus();
    sidebar.hidden = collapsed;
    toggle.setAttribute('aria-expanded', String(!collapsed));
    toggle.setAttribute('aria-label', label);
    toggle.title = `${label} (Ctrl/Cmd+Shift+B)`;
    $('#sidebar-toggle-label').textContent = label;
    $('#view-sidebar-toggle-label').textContent = label;
    $('#view-sidebar-toggle').setAttribute('aria-expanded', String(!collapsed));
    relayoutViewport(width, height, preserveCenter);
}
function setSidebarCollapsed(collapsed) {
    if (focused) focusSidebarRevealed = !collapsed;
    else {
        sidebarPreferences.collapsed = collapsed;
        saveSidebarPreferences();
    }
    renderSidebar();
}
$('#sidebar-toggle').onclick = () => setSidebarCollapsed(!$('#sidebar').hidden);
// The sidebar's menus: the workspace's file actions, what to launch, and the current canvas's actions.
// One is open at a time. The arrow keys move through it; Escape, Tab, a click elsewhere, or choosing
// an item closes it.
let sidebarMenu = null;
const sidebarMenuItems = menu => [...menu.children].filter(item => item.getAttribute('role') === 'menuitem' && !item.disabled);
function closeSidebarMenu({ restoreFocus = false } = {}) {
    if (!sidebarMenu) return;
    const { menu, button } = sidebarMenu;
    sidebarMenu = null;
    menu.hidden = true; button.setAttribute('aria-expanded', 'false');
    if (restoreFocus) button.focus({ preventScroll: true });
}
function toggleSidebarMenu(menu, button) {
    const reopen = sidebarMenu?.menu !== menu;
    closeSidebarMenu();
    if (!reopen) return;
    setSettingsMenu(false); setViewMenu(false);
    sidebarMenu = { menu, button };
    menu.hidden = false; button.setAttribute('aria-expanded', 'true');
    // Below its button, or above it when the sidebar ends first.
    const frame = $('#sidebar').getBoundingClientRect(), from = button.getBoundingClientRect(), { height } = menu.getBoundingClientRect();
    const below = from.top - frame.top + from.height + 4, above = from.top - frame.top - height - 4;
    menu.style.top = `${Math.max(8, below + height + 8 <= frame.height ? below : above)}px`;
    sidebarMenuItems(menu)[0]?.focus({ preventScroll: true });
}
for (const [menu, toggle] of [['#workspace-menu', '#workspace-toggle'], ['#profile-list', '#profiles-toggle'], ['#canvas-actions']]) {
    if (toggle) $(toggle).onclick = () => toggleSidebarMenu($(menu), $(toggle));
    // Close first: an item's dialog then returns the keyboard to the button that opened the menu.
    $(menu).addEventListener('click', event => {
        if (event.target.closest?.('[role="menuitem"]')) closeSidebarMenu({ restoreFocus: true });
    }, true);
    $(menu).addEventListener('keydown', event => {
        event.stopPropagation();
        if (event.key === 'Tab') { closeSidebarMenu({ restoreFocus: true }); return; }
        const items = sidebarMenuItems($(menu)), at = items.indexOf(document.activeElement);
        const next = { ArrowDown: at + 1, ArrowUp: Math.max(at, 0) - 1, Home: 0, End: -1 }[event.key];
        if (event.key !== 'Escape' && next === undefined) return;
        event.preventDefault();
        if (event.key === 'Escape') closeSidebarMenu({ restoreFocus: true });
        else items[(next + items.length) % items.length]?.focus({ preventScroll: true });
    });
}
document.addEventListener('pointerdown', event => {
    if (sidebarMenu && !sidebarMenu.menu.contains(event.target) && !sidebarMenu.button.contains(event.target)) closeSidebarMenu();
}, true);
// The list scrolls under the canvas menu, and a resize moves every button.
$('#outline').addEventListener('scroll', () => closeSidebarMenu());
window.addEventListener('resize', () => closeSidebarMenu());
renderSidebar();
function saveViewPreferences() {
    try { window.localStorage.setItem(VIEW_PREFERENCE_KEY, JSON.stringify(viewPreferences)); }
    catch { /* A blocked or full store must not prevent hiding the top bar. */ }
}
function renderTopBar({ preserveCenter = true } = {}) {
    const width = viewport.clientWidth, height = viewport.clientHeight;
    const hidden = viewPreferences.topBarHidden, bars = [$('#topbar'), $('#canvas-bar')];
    if (hidden && bars.some(bar => bar.contains(document.activeElement))) $('#view-menu-button').focus();
    for (const bar of bars) bar.hidden = hidden;
    $('#topbar-toggle-label').textContent = hidden ? 'Show top bar' : 'Hide top bar';
    $('#topbar-toggle').setAttribute('aria-expanded', String(!hidden));
    relayoutViewport(width, height, preserveCenter);
}
function setTopBarHidden(hidden) {
    viewPreferences.topBarHidden = hidden;
    saveViewPreferences();
    renderTopBar();
}
renderTopBar();
$('#topbar-hide').onclick = () => setTopBarHidden(true);
// Ctrl/Cmd+Shift+T, the footer button, and the View menu toggle terminal title bars.
// Hidden title bars leave a thin grip along each card's top edge. Hovering it, or moving focus into
// the card's controls, shows the title bar over the terminal, so cards still move, start, and close.
function renderTerminalTitles() {
    const hidden = viewPreferences.terminalTitlesHidden, label = hidden ? 'Show terminal title bars' : 'Hide terminal title bars';
    document.body.classList.toggle('terminal-titles-hidden', hidden);
    const button = $('#titlebars-toggle');
    button.title = `${label} (Ctrl/Cmd+Shift+T)`;
    button.setAttribute('aria-label', label);
    $('#titlebars-toggle-label').textContent = hidden ? 'Show title bars' : 'Hide title bars';
    $('#titlebars-menu-label').textContent = label;
    $('#titlebars-menu').setAttribute('aria-checked', String(hidden));
    // The terminal area changes height; running terminals take the rows it gains or loses.
    requestAnimationFrame(() => { for (const s of sessions.values()) fitTerminal(s); });
}
function setTerminalTitlesHidden(hidden) {
    viewPreferences.terminalTitlesHidden = hidden;
    saveViewPreferences();
    renderTerminalTitles();
}
renderTerminalTitles();
$('#titlebars-toggle').onclick = () => setTerminalTitlesHidden(!viewPreferences.terminalTitlesHidden);
// The Add to canvas toolbar (#86) can be dragged by the grip on its tab, or moved with the arrow keys
// there, and hidden by the tab's other button; the View menu shows it again. Its place is kept as a
// fraction of the room around it (0 at the left or top edge, 1 at the right or bottom), so no window or
// pane size leaves it out of view. Moving or hiding it never changes the board, its history, or terminals.
const createToolbar = $('#create-toolbar'), createToolbarGrip = $('#create-toolbar-grip');
// The toolbar keeps this far from the canvas edges; the tab above it needs this much more at the top.
const TOOLBAR_EDGE = 8, TOOLBAR_TAB = 27;
function renderCreateToolbar() {
    const hidden = viewPreferences.createToolbarHidden, place = viewPreferences.createToolbarPosition;
    if (hidden && createToolbar.contains(document.activeElement)) $('#view-menu-button').focus();
    createToolbar.hidden = hidden;
    createToolbar.classList.toggle('placed', !!place);
    createToolbar.style.setProperty('--toolbar-x', String(place?.x ?? 0));
    createToolbar.style.setProperty('--toolbar-y', String(place?.y ?? 0));
    $('#create-toolbar-menu-label').textContent = hidden ? 'Show Add to canvas toolbar' : 'Hide Add to canvas toolbar';
    $('#create-toolbar-menu').setAttribute('aria-checked', String(hidden));
}
function setCreateToolbarHidden(hidden) {
    viewPreferences.createToolbarHidden = hidden;
    saveViewPreferences();
    // A drawing tool left on with its button out of sight would turn the next canvas click into an item.
    if (hidden && CREATION_TOOLS.includes(activeTool)) setTool('select');
    renderCreateToolbar();
}
// Where the toolbar is now, in view pixels, and the range its left and top edges may take.
function createToolbarRoom() {
    const box = createToolbar.getBoundingClientRect(), area = viewport.getBoundingClientRect();
    return {
        left: box.left - area.left, top: box.top - area.top,
        x: { min: TOOLBAR_EDGE, max: viewport.clientWidth - box.width - TOOLBAR_EDGE },
        y: { min: TOOLBAR_EDGE + TOOLBAR_TAB, max: viewport.clientHeight - box.height - TOOLBAR_EDGE }
    };
}
const toolbarFraction = (value, { min, max }) => max > min ? Math.round(Math.max(0, Math.min(1, (value - min) / (max - min))) * 10000) / 10000 : 0;
function placeCreateToolbar(room, left, top) {
    viewPreferences.createToolbarPosition = { x: toolbarFraction(left, room.x), y: toolbarFraction(top, room.y) };
    renderCreateToolbar();
}
function resetCreateToolbar() {
    viewPreferences.createToolbarPosition = null;
    saveViewPreferences(); renderCreateToolbar();
}
renderCreateToolbar();
createToolbarGrip.addEventListener('pointerdown', event => {
    if (event.button !== 0) return;
    // The toolbar alone moves: never the canvas under it, a selection, or a terminal.
    event.stopPropagation();
    const room = createToolbarRoom();
    let started = false;
    createToolbar.classList.add('moving');
    beginDrag(createToolbarGrip, event, (dx, dy) => {
        if (!started && Math.abs(dx) + Math.abs(dy) <= 3) return;
        started = true;
        placeCreateToolbar(room, room.left + dx, room.top + dy);
    }, () => {
        createToolbar.classList.remove('moving');
        if (started) saveViewPreferences();
    });
});
createToolbarGrip.addEventListener('dblclick', resetCreateToolbar);
const TOOLBAR_KEYS = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
createToolbarGrip.addEventListener('keydown', event => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const direction = TOOLBAR_KEYS[event.key];
    if (!direction && event.key !== 'Home') return;
    event.preventDefault(); event.stopPropagation();
    if (!direction) { resetCreateToolbar(); return; }
    const room = createToolbarRoom(), step = event.shiftKey ? 64 : 16;
    placeCreateToolbar(room, room.left + direction[0] * step, room.top + direction[1] * step);
    saveViewPreferences();
});
$('#create-toolbar-hide').onclick = () => {
    setCreateToolbarHidden(true);
    toast('Toolbar hidden. Show it again from View in the footer.');
};
// The footer's View menu stays reachable whatever chrome is hidden: it toggles the top bar and the
// sidebar and lists the canvases, so canvas navigation never depends on the hidden tab strip.
function renderViewMenuCanvases() {
    const list = $('#view-canvases');
    if ($('#view-menu').hidden) return;
    const ids = canvasStates.map(canvas => canvas.id);
    if (list.children.length !== ids.length || ids.some((id, index) => list.children[index].dataset.id !== id)) {
        list.replaceChildren(...ids.map(id => {
            const item = document.createElement('button');
            item.type = 'button'; item.dataset.id = id; item.className = 'view-canvas';
            item.setAttribute('role', 'menuitemradio');
            item.onclick = () => chooseViewCanvas(id);
            return item;
        }));
    }
    canvasStates.forEach((canvas, index) => {
        const item = list.children[index], text = canvas.name + (canvas.activity ? ` · ${canvas.activity}` : '');
        if (item.textContent !== text) item.textContent = text;
        item.setAttribute('aria-checked', String(canvas === activeCanvas));
    });
}
function setViewMenu(open) {
    $('#view-menu').hidden = !open;
    $('#view-menu-button').setAttribute('aria-expanded', String(open));
    if (open) { setSettingsMenu(false); closeSidebarMenu(); renderViewMenuCanvases(); renderLocations(); $('#topbar-toggle').focus(); }
}
function closeViewMenu() {
    setViewMenu(false); $('#view-menu-button').focus();
}
function chooseViewCanvas(id) {
    const menu = $('#view-menu'), wasInMenu = menu.contains(document.activeElement);
    const switched = switchCanvas(id);
    setViewMenu(false);
    if (!switched) { renderCanvases(); $('#view-menu-button').focus(); return; }
    // Switching may hand the keyboard back to a terminal; otherwise return it to the board.
    const active = document.activeElement;
    if (wasInMenu && (!active || active === document.body || menu.contains(active))) viewport.focus({ preventScroll: true });
}
$('#view-menu-button').onclick = () => setViewMenu($('#view-menu').hidden);
$('#topbar-toggle').onclick = () => { setTopBarHidden(!viewPreferences.topBarHidden); closeViewMenu(); };
$('#view-sidebar-toggle').onclick = () => { setSidebarCollapsed(!$('#sidebar').hidden); closeViewMenu(); };
$('#titlebars-menu').onclick = () => { setTerminalTitlesHidden(!viewPreferences.terminalTitlesHidden); closeViewMenu(); };
$('#create-toolbar-menu').onclick = () => { setCreateToolbarHidden(!viewPreferences.createToolbarHidden); closeViewMenu(); };
$('#view-menu').addEventListener('keydown', event => {
    if (event.key !== 'Escape') return;
    event.preventDefault(); event.stopPropagation();
    closeViewMenu();
});
document.addEventListener('pointerdown', event => {
    if (!$('#view-menu').hidden && !event.target.closest?.('#view-menu,#view-menu-button')) setViewMenu(false);
}, true);
// Snapping is also a preference of this webview profile. It starts on, with the 24-pixel grid the
// canvas dots already show. `grid` is the grid size in world pixels, or 0 to snap only to other elements.
const SNAP_PREFERENCE_KEY = 'terminal-canvas.snapping.v1';
const SNAP_GRIDS = Object.freeze([0, 8, 12, 16, 24, 32, 48, 64]);
const snapPreferences = { enabled: true, grid: 24 };
try {
    const saved = JSON.parse(window.localStorage.getItem(SNAP_PREFERENCE_KEY));
    if (typeof saved?.enabled === 'boolean') snapPreferences.enabled = saved.enabled;
    if (SNAP_GRIDS.includes(saved?.grid)) snapPreferences.grid = saved.grid;
} catch { /* Missing, malformed, or unavailable storage keeps the defaults. */ }
function setSnapPreferences(change) {
    Object.assign(snapPreferences, change);
    try { window.localStorage.setItem(SNAP_PREFERENCE_KEY, JSON.stringify(snapPreferences)); }
    catch { /* A blocked or full store must not prevent snapping. */ }
    renderSnapControls();
    if (ready) renderGrid();
}
function renderSnapControls() {
    const toggle = $('#snap-toggle'), grid = $('#snap-grid');
    toggle.setAttribute('aria-pressed', String(snapPreferences.enabled));
    toggle.title = `Snapping ${snapPreferences.enabled ? 'on' : 'off'}: align moves and resizes with the grid and other items. Hold Alt while dragging to place freely, also out of a frame.`;
    grid.value = String(snapPreferences.grid);
    grid.hidden = !snapPreferences.enabled;
}
$('#snap-toggle').onclick = () => setSnapPreferences({ enabled: !snapPreferences.enabled });
$('#snap-grid').onchange = () => {
    const grid = Number($('#snap-grid').value);
    if (SNAP_GRIDS.includes(grid)) setSnapPreferences({ grid });
    else renderSnapControls();
};
renderSnapControls();
// On macOS, resting the pointer on the focused terminal makes two-finger scrolling move its output
// instead of the canvas. This is a preference of this webview profile too, and starts on.
const SCROLL_PREFERENCE_KEY = 'terminal-canvas.scrolling.v1';
const HOVER_SCROLL_DELAYS = [100, 250, 500, 1000, 1500, 2000];
const scrollPreferences = { hover: true, delay: 500 };
try {
    const saved = JSON.parse(window.localStorage.getItem(SCROLL_PREFERENCE_KEY));
    if (typeof saved?.hover === 'boolean') scrollPreferences.hover = saved.hover;
    if (HOVER_SCROLL_DELAYS.includes(saved?.delay)) scrollPreferences.delay = saved.delay;
} catch { /* Missing, malformed, or unavailable storage keeps the default. */ }
function renderHoverScrollSetting() {
    $('#hover-scroll-setting').setAttribute('aria-checked', String(scrollPreferences.hover));
    $('#hover-scroll-state').textContent = scrollPreferences.hover ? 'On' : 'Off';
    $('#hover-scroll-delay').value = String(scrollPreferences.delay);
    $('#hover-scroll-delay').disabled = !scrollPreferences.hover;
}
function saveScrollPreferences() {
    try { window.localStorage.setItem(SCROLL_PREFERENCE_KEY, JSON.stringify(scrollPreferences)); }
    catch { /* A blocked or full store must not prevent changing the setting. */ }
}
renderHoverScrollSetting();
// `selection` holds every selected terminal and item; `selected` is the primary one.
let selection = new Set(), activeTool = 'select', editing = null;
// The terminal reached with the keyboard, highlighted while the keyboard is on the board rather than in it.
let keyboardCurrent = null;
const mark = profile => {
    const el = document.createElement('span');
    el.className = 'profile-mark';
    el.style.setProperty('--profile-color', profile.color);
    el.textContent = profile.initials;
    return el;
};
// A longer message, such as a startup warning with its fix, stays up long enough to read.
function toast(message) {
    $('#toast').textContent = message;
    $('#toast').hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { $('#toast').hidden = true; }, Math.max(6000, (message?.length || 0) * 60));
}
async function invoke(action, payload) {
    if (!bridge) throw new Error('Open Terminal Canvas with npm start.');
    if (bridge.remote && browserWorkspaceActions.has(action)) {
        if (action === 'pointer-configure') payload = { ...payload, workspace: undefined };
        return controlTerminal({ action: 'workspace-action', name: action, payload });
    }
    if (payload === workspace && ['autosave', 'save', 'export', 'close'].includes(action)) payload = workspaceSnapshot();
    const result = await bridge.invoke(action, payload);
    if (result?.error) throw new Error(result.error);
    return result;
}
function run(task) { Promise.resolve().then(task).catch(error => toast(error.message)); }
const remoteController = () => bridge?.remote && bridge.role === 'control' && !bridge.disconnected;
const browserWorkspaceActions = new Set(['agent-setup', 'claude-accounts', 'delete-unused-images', 'keep-running', 'pointer-check', 'pointer-configure', 'tmux-setup', 'unused-images']);
async function controlTerminal(command) {
    if (remoteController()) await saveRemoteLayout();
    return invoke('remote-terminal', { epoch: titleEpoch, command });
}
function changed() {
    if (!ready) return;
    if (bridge?.remote) {
        if (!remoteController()) return;
        clearTimeout(autosaveTimer);
        autosaveTimer = setTimeout(() => run(saveRemoteLayout), 500);
        return;
    }
    const revision = ++saveRevision;
    $('#save-state').lastChild.textContent = 'Saving…';
    clearTimeout(autosaveTimer);
    autosaveTimer = setTimeout(() => run(async () => {
        await invoke('autosave', workspace);
        if (revision === saveRevision) $('#save-state').lastChild.textContent = 'Saved locally';
    }), 500);
}
function renderCamera() {
    closeCanvasMenu();
    const { x, y, z } = workspace.camera;
    world.style.transform = `translate(${x}px, ${y}px) scale(${z})`;
    renderGrid();
    viewport.style.setProperty('--viewport-width', `${viewport.clientWidth}px`);
    viewport.style.setProperty('--viewport-height', `${viewport.clientHeight}px`);
    viewport.style.setProperty('--camera-zoom', String(z));
    $('#zoom-reset').textContent = `${Math.round(z * 100)}%`;
    renderMinimap();
}
// The background dots. While snapping to a grid they mark its lines, skipping lines when the zoom
// would crowd them; otherwise they keep the canvas's usual 24-pixel pattern.
function renderGrid() {
    paintCanvasGrid(viewport, workspace.camera);
}
function paintCanvasGrid(view, { x, y, z }) {
    const grid = snapPreferences.enabled ? snapPreferences.grid : 0;
    if (!grid) {
        view.style.backgroundSize = `${24 * z}px ${24 * z}px`;
        view.style.backgroundPosition = `${x}px ${y}px`;
        return;
    }
    let tile = grid * z;
    while (tile < 12) tile *= 2;
    // Each dot is drawn in the middle of its tile.
    view.style.backgroundSize = `${tile}px ${tile}px`;
    view.style.backgroundPosition = `${x - tile / 2}px ${y - tile / 2}px`;
}
function positionMinimapElement(element, rect) {
    Object.assign(element.style, { left: `${rect.x}px`, top: `${rect.y}px`, width: `${rect.w}px`, height: `${rect.h}px` });
}
function renderMinimap() {
    const hasElements = workspace.cards.length + workspace.items.length > 0;
    $('#minimap-toggle').disabled = !hasElements;
    $('#minimap-toggle').setAttribute('aria-pressed', String(minimapVisible));
    minimap.hidden = !minimapVisible || !hasElements || !!focused;
    if (minimap.hidden || minimapMap.clientWidth <= 20 || minimapMap.clientHeight <= 20) return;
    const boardItems = workspace.items.filter(item => item.type !== 'line');
    const { layout, project } = window.TerminalCanvasMinimap;
    minimapLayout = minimapDrag?.layout || layout([...workspace.cards, ...boardItems], workspace.camera,
        { width: viewport.clientWidth, height: viewport.clientHeight }, minimapMap.clientWidth, minimapMap.clientHeight);
    // New terminals can arrive while the minimap's coordinate projection is frozen by a drag.
    const nodes = workspace.cards.map(card => {
        const node = document.createElement('div');
        const status = sessions.get(card.id)?.status;
        node.className = `minimap-card${selection.has(card.id) ? ' selected' : ''}${['running', 'starting'].includes(status) ? ' running' : ''}`;
        node.style.setProperty('--profile-color', profiles.find(profile => profile.id === card.profile).color);
        applyItemStyle(card, node);
        node.title = terminalDisplayTitle(card);
        positionMinimapElement(node, project(card, minimapLayout));
        return node;
    }).concat(boardItems.map(item => {
        const node = document.createElement('div');
        node.className = `minimap-item minimap-${item.type === 'note' ? itemKind(item) : item.type}${selection.has(item.id) ? ' selected' : ''}`;
        positionMinimapElement(node, project(item, minimapLayout));
        return node;
    }));
    $('#minimap-cards').replaceChildren(...nodes);
    positionMinimapElement($('#minimap-viewport'), project(visibleWorld(), minimapLayout));
}
$('#minimap-toggle').onclick = () => { minimapVisible = !minimapVisible; renderMinimap(); };
minimap.addEventListener('pointerdown', event => event.stopPropagation());
minimap.addEventListener('wheel', event => event.stopPropagation());
minimapMap.addEventListener('pointerdown', event => {
    if (!ready || minimap.hidden || event.button !== 0 || minimapDrag || !minimapLayout) return;
    event.preventDefault(); minimapMap.focus(); minimapMap.setPointerCapture(event.pointerId);
    // Freeze the projection during navigation so changing bounds cannot move the target under the pointer.
    const map = minimapLayout, rect = minimapMap.getBoundingClientRect(), frame = map.viewport;
    const point = { x: event.clientX - rect.left, y: event.clientY - rect.top };
    const inside = point.x >= frame.x && point.x <= frame.x + frame.w && point.y >= frame.y && point.y <= frame.y + frame.h;
    const offset = inside ? { x: frame.x + frame.w / 2 - point.x, y: frame.y + frame.h / 2 - point.y } : { x: 0, y: 0 };
    minimapDrag = { layout: map };
    const move = e => {
        if (e.pointerId !== event.pointerId) return;
        workspace.camera = window.TerminalCanvasMinimap.cameraAtPoint(
            { x: e.clientX - rect.left + offset.x, y: e.clientY - rect.top + offset.y }, map,
            { width: viewport.clientWidth, height: viewport.clientHeight }, workspace.camera.z);
        renderCamera();
    };
    const end = e => {
        if (e.pointerId !== event.pointerId) return;
        minimapMap.removeEventListener('pointermove', move);
        minimapMap.removeEventListener('pointerup', end);
        minimapMap.removeEventListener('pointercancel', end);
        minimapMap.removeEventListener('lostpointercapture', end);
        minimapDrag = null;
        if (minimapMap.hasPointerCapture(event.pointerId)) minimapMap.releasePointerCapture(event.pointerId);
        renderMinimap(); changed();
    };
    minimapMap.addEventListener('pointermove', move);
    minimapMap.addEventListener('pointerup', end);
    minimapMap.addEventListener('pointercancel', end);
    minimapMap.addEventListener('lostpointercapture', end);
    move(event);
});
minimapMap.addEventListener('keydown', event => {
    if (!ready || minimap.hidden || !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key) || navigationDirection(event)) return;
    event.preventDefault(); event.stopPropagation();
    const amount = event.shiftKey ? .5 : .1;
    const dx = event.key === 'ArrowLeft' ? 1 : event.key === 'ArrowRight' ? -1 : 0;
    const dy = event.key === 'ArrowUp' ? 1 : event.key === 'ArrowDown' ? -1 : 0;
    workspace.camera.x = Math.max(-100000, Math.min(100000, workspace.camera.x + dx * viewport.clientWidth * amount));
    workspace.camera.y = Math.max(-100000, Math.min(100000, workspace.camera.y + dy * viewport.clientHeight * amount));
    renderCamera(); changed();
});
function renderCardGeometry(card) {
    const s = sessions.get(card.id), el = s?.element;
    if (!el) return;
    const place = { left: `${card.x}px`, top: `${card.y}px`, width: `${card.w}px`, height: `${card.h}px` };
    // A bundled terminal shows in its pane of the bundle; one in a hidden tab is not shown.
    const pane = bundlePane(card.id, s.canvas.board), box = pane && bundleCardBox(pane);
    Object.assign(el.style, box ? { left: `${box.x}px`, top: `${box.y}px`, width: `${box.w}px`, height: `${box.h}px` } : place);
    el.classList.toggle('bundled', !!pane);
    el.classList.toggle('bundle-tab-hidden', !!pane && !pane.shown);
    if (pane && s.canvas === activeCanvas) placeBundleFrame(pane.bundle);
    // A pinned terminal's outline marks its canvas place.
    placeDockGhost(card);
}
function renderGeometry(card) {
    renderCardGeometry(card); renderLines(); renderSelectionBox(); renderMinimap();
}
// card.title is the effective title after automatic/manual precedence has been applied.
// Title updates call refresh() so both searches update without losing focus.
function terminalDisplayTitle(card) { return card.title; }
function matchingTerminals(query, cards = workspace.cards) {
    const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return cards.filter(card => {
        const profile = profiles.find(p => p.id === card.profile);
        const text = [terminalDisplayTitle(card), card.cwd, sessions.get(card.id)?.cwd, card.profile, profile?.name].join(' ').toLowerCase();
        return terms.every(term => text.includes(term));
    });
}
function refresh() {
    for (const card of workspace.cards) {
        const title = sessions.get(card.id)?.element.querySelector('.card-title');
        if (title) {
            title.textContent = terminalDisplayTitle(card);
            title.title = `${terminalDisplayTitle(card)} · Click to rename`;
            title.setAttribute('aria-label', `Rename terminal: ${terminalDisplayTitle(card)}`);
        }
    }
    renderMinimap();
    refreshDockTabs(); refreshBundleTabs();
    renderCanvases();
    const running = [...sessions.values()].filter(s => ['running', 'starting'].includes(s.status)).length;
    $('#running-count').textContent = `${running} running`;
    $('#terminal-total').textContent = `${workspace.cards.length} terminal${workspace.cards.length === 1 ? '' : 's'}`;
    renderFooterHint();
    $('#empty-state').hidden = workspace.cards.length + workspace.items.length > 0;
    const terminals = [...selection].filter(id => findCard(id)).length;
    $('#terminal-stack').hidden = terminals < 2;
    const canvasTerminals = [...selection].filter(id => findCard(id) && !isPinned(id)), bundle = bundleOf(canvasTerminals[0]);
    $('#terminal-bundle').hidden = canvasTerminals.length < 2 || (!!bundle && canvasTerminals.every(id => bundleOf(id) === bundle));
    $('#focus-toggle').disabled = !findCard(selected) && !terminals && !(canFocus(findItem(selected)) && !isPinned(selected));
    $('#focus-toggle').title = terminals > 1 ? 'Show the selected terminals in a split view (Ctrl+Shift+F)' : 'Focus the selected terminal (Ctrl+Shift+F)';
    renderWorkspaceName();
    renderTerminalSwitcher();
}
function renderWorkspaceName() {
    setText($('#sidebar-workspace-name'), workspace.name);
    $('#sidebar-workspace-name').title = workspace.name;
}
// Says how to move around the canvas, or how to inspect the website F12 would open.
function renderFooterHint() {
    const website = websitesLive() && isWebsite(findItem(focused || selected));
    const text = website ? 'Press F12 to inspect this website'
        : hostPlatform === 'darwin' ? 'Drag or two-finger scroll to explore · Pinch to zoom' : 'Drag to explore · Scroll empty space to zoom';
    if ($('#footer-hint').textContent !== text) $('#footer-hint').textContent = text;
}
// Selecting one element selects its whole group. Shift toggles the group in or out of the selection.
// `type: false` selects a terminal without moving the keyboard into it.
function select(id, { additive = false, type = true } = {}) {
    if (!additive) { revealDockTab(id); revealBundleTab(id); }
    const ids = id ? expandSelection([id]) : new Set();
    if (additive) {
        const present = [...ids].every(key => selection.has(key));
        for (const key of ids) present ? selection.delete(key) : selection.add(key);
    } else selection = ids;
    selected = selection.has(id) ? id : [...selection].at(-1) ?? null;
    applySelection(true, !additive && type);
}
function setSelection(ids) {
    selection = new Set(ids);
    if (!selection.has(selected)) selected = [...selection].at(-1) ?? null;
    applySelection(false);
}
// A plain click on a terminal focuses it even inside a group; Shift additions leave the keyboard to the board.
function applySelection(raise, focusTerminal = raise) {
    if (keyboardCurrent !== selected) keyboardCurrent = null;
    for (const { id: key } of workspace.cards) {
        const s = sessions.get(key);
        if (!s) continue;
        s.element.classList.toggle('selected', selection.has(key));
        s.element.classList.toggle('keyboard-current', key === keyboardCurrent);
    }
    for (const item of workspace.items) itemViews.get(item.id)?.element.classList.toggle('selected', selection.has(item.id));
    viewport.classList.toggle('single-selection', selection.size === 1);
    renderHoverScroll();
    const s = sessions.get(selected), item = findItem(selected);
    if (raise && s) {
        // Reparenting during pointerdown interrupts the browser's terminal focus handling.
        const bundle = bundleOf(selected);
        if (bundle) raiseBundle(bundle);
        s.element.style.zIndex = String(++topCardZIndex);
        if (s.status === 'running' && focusTerminal) s.terminal?.focus();
    }
    if (raise && item && !['frame', 'line'].includes(item.type)) itemViews.get(item.id).element.style.zIndex = String(++topCardZIndex);
    // Board shortcuts need focus outside a terminal or a file, which would otherwise receive Delete and Ctrl+G.
    const typing = document.activeElement?.closest?.('.xterm,.file-content');
    if (selected && typing && !(s && focusTerminal) && typing.closest('.canvas-item')?.dataset.id !== selected) viewport.focus({ preventScroll: true });
    renderBundleSelection(); renderSelectionBox(); renderStyleToolbar(); refresh();
}
function renderSelectionBox() {
    const box = $('#selection-box');
    const chosen = [...selection].map(findElement).filter(Boolean);
    const outer = chosen.length ? Geometry.outerGroup(chosen[0]) : null;
    const grouped = !!outer && chosen.every(e => Geometry.outerGroup(e) === outer);
    // A bundle's own frame shows that it is selected.
    const bundle = bundleOf(chosen[0]?.id), oneBundle = !!bundle && chosen.every(e => bundleOf(e.id) === bundle);
    if ((chosen.length < 2 && !grouped) || (oneBundle && !grouped)) { box.hidden = true; return; }
    const b = Geometry.unionBounds(chosen.map(boundsOf));
    Object.assign(box.style, { left: `${b.x - 8}px`, top: `${b.y - 8}px`, width: `${b.w + 16}px`, height: `${b.h + 16}px` });
    box.classList.toggle('grouped', grouped);
    box.hidden = false;
}
function pointerOnElement(event, id, handle) {
    if (event.button !== 0 || editing === id) return;
    if (isPinned(id) && !event.shiftKey) return dragPinned(event, id, handle);
    if (focused) return;
    if (event.shiftKey) { event.preventDefault(); select(id, { additive: true }); return; }
    // A bundled folder or editor card moves like a bundled terminal: within its bundle or out of it.
    if (isBundled(id) && bundlesAsItem(findItem(id))) return dragBundled(event, id, handle);
    startMove(event, id, handle);
}
// What moves with the selection: grouped elements, everything inside a moved frame, and free line ends.
function movingElements() {
    const records = elementRecords();
    let ids = new Set(selection);
    for (const id of selection) {
        const frame = findItem(id);
        if (frame?.type === 'frame') Geometry.frameContents({ id, bounds: boundsOf(frame) }, records).forEach(key => ids.add(key));
    }
    ids = expandSelection(ids, records);
    const elements = [...ids].map(findElement).filter(Boolean);
    return { rects: elements.filter(e => e.type !== 'line'), lines: elements.filter(e => e.type === 'line') };
}
function startMove(event, id, handle, onMoved) {
    if (bridge?.remote && (!remoteController() || remoteLayoutSave)) return;
    if (event.button !== 0 || focused || event.shiftKey) return;
    if (!selection.has(id)) select(id);
    const { rects, lines } = movingElements(), z = workspace.camera.z;
    const origins = rects.map(e => ({ e, x: e.x, y: e.y }));
    const ends = lines.map(line => ({ line, start: line.start.id ? null : { ...line.start }, end: line.end.id ? null : { ...line.end } }));
    // The selection snaps as one rectangle; lines alone do not snap.
    const bounds = Geometry.unionBounds(rects.map(boundsOf)), targets = bounds ? snapTargets([...rects, ...lines].map(e => e.id)) : [];
    // A lone terminal or website dropped on the dock is pinned there instead of moved.
    const lone = rects.length === 1 && !lines.length ? rects[0] : null;
    const docking = lone && (lone.type === 'terminal' || pinsAsItem(lone)) ? lone.id : null;
    const joining = lone && (lone.type === 'terminal' || bundlesAsItem(lone)) ? lone.id : null;
    const frames = frameFitter(rects.map(e => e.id));
    // A terminal, folder card, or editor card dropped on another joins that one's bundle, or starts one with it.
    let drop = null, join = null;
    beginDrag(handle, event, (dx, dy, e) => {
        const snap = bounds ? snapMoveOffset({ ...bounds, x: bounds.x + dx / z, y: bounds.y + dy / z }, targets, e) : { x: 0, y: 0 };
        const shift = point => ({ x: clampCoordinate(point.x + dx / z + snap.x), y: clampCoordinate(point.y + dy / z + snap.y) });
        for (const o of origins) { Object.assign(o.e, shift(o)); placeElement(o.e); }
        for (const o of ends) { if (o.start) o.line.start = shift(o.start); if (o.end) o.line.end = shift(o.end); }
        frames.fit(e.altKey);
        renderLines(); renderSelectionBox();
        if (docking || joining) {
            const over = dockDropTarget(e, docking || joining);
            join = joining && over?.canvas ? bundleDropTarget(e, joining) : null;
            drop = docking && !over?.canvas ? over : null;
            showDockDrop(drop); showBundleDrop(join);
        }
    }, moved => {
        showDockDrop(null); showBundleDrop(null);
        if (moved) onMoved?.();
        if (moved && (drop || join)) {
            // The drag's undo step only moved the terminal: put it back, drop the step, and pin or bundle it.
            for (const o of origins) { Object.assign(o.e, { x: o.x, y: o.y }); placeElement(o.e); }
            frames.reset();
            discardHistory(boardHistory.undo.at(-1));
            renderLines(); renderSelectionBox();
            if (drop) pinTerminal(docking, drop.target, drop.side);
            else bundleTerminal(joining, join.target, join.zone);
            return;
        }
        if (moved) { renderMinimap(); changed(); }
    }, { history: true });
}
// Grouping wraps whole groups in a new outer group; ungrouping removes only the outermost level.
function groupSelection() {
    if (boardBusy()) return;
    const chosen = [...selection].map(findElement).filter(Boolean);
    if (Geometry.selectionUnits(chosen).size < 2) return toast('Select two or more items or groups to group them.');
    if (chosen.some(e => (e.groups?.length || 0) >= GROUP_DEPTH)) return toast(`Groups can be nested up to ${GROUP_DEPTH} levels deep.`);
    recordHistory();
    const paths = Geometry.groupPaths(chosen, newId());
    chosen.forEach((e, index) => setGroups(e, paths[index]));
    renderSelectionBox(); changed();
}
function ungroupSelection() {
    if (boardBusy()) return;
    const chosen = [...selection].map(findElement).filter(e => e?.groups);
    if (!chosen.length) return;
    recordHistory();
    const paths = Geometry.ungroupPaths(chosen);
    chosen.forEach((e, index) => setGroups(e, paths[index]));
    pruneGroups();
    renderSelectionBox(); changed();
}
// Keyboard deletion never closes terminals; their close button handles running processes.
function deleteSelection() {
    if (boardBusy()) return;
    const ids = [...selection].filter(id => findItem(id));
    const remove = () => { recordHistory(); removeItems(ids); };
    if (ids.some(id => isUnsaved(findItem(id)))) {
        run(async () => {
            if (!await releaseEditors(ids.map(findItem))) return;
            await whenBoardIdle();
            if (ids.every(id => findItem(id))) remove();
        });
    } else if (ids.length) remove();
    else if (selection.size) toast('Use a terminal\'s close button to remove it.');
}
function centerCard(card) {
    const z = workspace.camera.z;
    workspace.camera.x = Math.max(-100000, Math.min(100000, (viewport.clientWidth - card.w * z) / 2 - card.x * z));
    workspace.camera.y = Math.max(-100000, Math.min(100000, (viewport.clientHeight - card.h * z) / 2 - card.y * z));
    renderCamera(); changed();
}
// Keyboard navigation. The keyboard is either on the board or typing in one terminal, where every key
// except the app's Ctrl+Shift shortcuts reaches the program, Alt+Arrow included. Ctrl+Alt+Shift+Arrow
// (Command in place of Ctrl on macOS) moves to the nearest terminal that way from either place: on the
// board it selects that terminal without typing in it, and from a terminal it types in that one, as Enter
// does. Enter moves the keyboard into the selected terminal; Ctrl+Shift+E moves it back out to the board.
// All of them work in Focus mode, where moving changes the focused terminal.
const NAV_DIRECTIONS = Object.freeze({ ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down' });
// The direction of a Ctrl+Alt+Shift+Arrow press, or null. Shells and editors leave this chord unbound,
// unlike Ctrl+Shift+Arrow (word selection) and Ctrl+Alt+Arrow (AltGr+Arrow, and display rotation on
// some Intel drivers), and it sits beside Ctrl+Alt+Shift+PageUp/PageDown.
function navigationDirection(event) {
    if (!(event.ctrlKey || event.metaKey) || !event.altKey || !event.shiftKey) return null;
    return NAV_DIRECTIONS[event.key] || null;
}
// A revealed terminal keeps this far from the view's edges, and this far from the toolbars and minimap.
const REVEAL_INSET = Object.freeze({ left: 24, top: 24, right: 24, bottom: 24 });
const REVEAL_GAP = 16;
// The toolbars and minimap over the canvas, measured as currently laid out, in view coordinates.
// Hidden ones measure empty and are left out.
function canvasOverlays() {
    const area = viewport.getBoundingClientRect();
    return [$('.create-toolbar'), $('.canvas-toolbar'), $('#style-toolbar'), minimap].flatMap(element => {
        if (!element || element.hidden) return [];
        const r = element.getBoundingClientRect();
        if (!r.width || !r.height) return [];
        return [{ x: r.left - area.left - REVEAL_GAP, y: r.top - area.top - REVEAL_GAP, w: r.width + 2 * REVEAL_GAP, h: r.height + 2 * REVEAL_GAP }];
    });
}
// The terminal chosen from the keyboard in Focus mode, revealed once the canvas and its toolbars return.
let revealOnReturn = null;
function revealCard(card) { revealBounds(boundsOf(card)); }
function revealBounds(bounds) {
    const view = { width: viewport.clientWidth, height: viewport.clientHeight };
    const camera = Geometry.revealCamera(workspace.camera, bounds, view, REVEAL_INSET, canvasOverlays());
    if (camera.x === workspace.camera.x && camera.y === workspace.camera.y) return;
    workspace.camera = camera; renderCamera(); changed();
}
function clearKeyboardCurrent() {
    if (!keyboardCurrent) return;
    sessions.get(keyboardCurrent)?.element.classList.remove('keyboard-current');
    keyboardCurrent = null;
}
// Selects the terminal with this ID, with its group, and leaves the keyboard on the board: the terminal
// is highlighted and panned into view at the current zoom. In Focus mode it becomes the focused terminal,
// and the canvas pans to it when Focus ends, once the toolbars it must clear are laid out again.
function showTerminal(id) {
    const canvas = canvasForCard(id);
    if (canvas && canvas !== activeCanvas && !switchCanvas(canvas.id)) return false;
    const card = findCard(id);
    if (!card) return false;
    keyboardCurrent = id;
    // A pinned terminal is already in view in the dock.
    if (isPinned(id)) select(id, { type: false });
    else if (focused && focused !== id) setFocus(id, { type: false });
    else select(id, { type: false });
    if (!isPinned(id)) {
        if (focused) revealOnReturn = id;
        else revealCard(card);
    }
    viewport.focus({ preventScroll: true });
    return true;
}
const terminalSwitcher = $('#terminal-switcher');
const switcherQuery = $('#switcher-query');
let switcherActive = null, switcherMatches = [], switcherReturnFocus = null;
// Shared entry point for the shortcut and the canvas menu (#37).
function openTerminalSwitcher() {
    if (!ready || canvasMutation || activeDrags || document.querySelector('dialog[open]')) return false;
    switcherReturnFocus = document.activeElement;
    switcherQuery.value = '';
    switcherActive = focused || selected;
    terminalSwitcher.showModal();
    switcherQuery.setAttribute('aria-expanded', 'true');
    renderTerminalSwitcher();
    switcherQuery.focus({ preventScroll: true });
    return true;
}
function renderTerminalSwitcher() {
    if (!terminalSwitcher.open) return;
    const previousIndex = switcherMatches.indexOf(switcherActive);
    switcherMatches = matchingTerminals(switcherQuery.value).map(card => card.id);
    if (!switcherMatches.includes(switcherActive)) switcherActive = switcherMatches[Math.max(0, Math.min(previousIndex, switcherMatches.length - 1))] || null;
    const results = $('#switcher-results');
    results.replaceChildren(...switcherMatches.map(id => {
        const card = findCard(id), profile = profiles.find(p => p.id === card.profile);
        const option = document.createElement('div');
        option.id = `switcher-option-${id}`;
        option.className = 'switcher-option';
        option.setAttribute('role', 'option');
        option.setAttribute('aria-selected', String(id === switcherActive));
        option.append(mark(profile));
        const text = document.createElement('div'); text.className = 'switcher-text';
        const title = document.createElement('div'); title.className = 'switcher-title'; title.textContent = terminalDisplayTitle(card);
        const detail = document.createElement('div'); detail.className = 'switcher-detail';
        detail.textContent = `${profile.name} · ${sessions.get(id)?.cwd || card.cwd || 'No folder'} · ${sessions.get(id)?.status || 'idle'} · ${id}`;
        text.append(title, detail); option.append(text);
        option.title = `${title.textContent}\n${detail.textContent}`;
        // Keep the combobox as the only result-navigation focus target.
        option.addEventListener('pointerdown', event => event.preventDefault());
        option.onclick = () => confirmTerminalSwitch(id);
        return option;
    }));
    if (switcherActive) {
        switcherQuery.setAttribute('aria-activedescendant', `switcher-option-${switcherActive}`);
        results.children[switcherMatches.indexOf(switcherActive)]?.scrollIntoView?.({ block: 'nearest' });
    } else switcherQuery.removeAttribute('aria-activedescendant');
    const status = !workspace.cards.length ? 'There are no terminals on this canvas yet.'
        : !switcherMatches.length ? 'No matching terminals.'
        : `${switcherMatches.length} terminal${switcherMatches.length === 1 ? '' : 's'}${switcherQuery.value.trim() ? ' found' : ' on this canvas'}.`;
    // Folder polling must not repeatedly announce an unchanged result count.
    if ($('#switcher-status').textContent !== status) $('#switcher-status').textContent = status;
}
function confirmTerminalSwitch(id = switcherActive) {
    // Revalidate the stable ID at confirmation, including a result removed since the last render.
    if (!id || !findCard(id)) { renderTerminalSwitcher(); return; }
    switcherReturnFocus = null;
    terminalSwitcher.close();
    showTerminal(id);
}
terminalSwitcher.addEventListener('close', () => {
    switcherQuery.setAttribute('aria-expanded', 'false');
    switcherQuery.removeAttribute('aria-activedescendant');
    const target = switcherReturnFocus;
    switcherReturnFocus = null;
    if (target) {
        if (target.isConnected && !target.disabled && target.getClientRects().length) target.focus({ preventScroll: true });
        else viewport.focus({ preventScroll: true });
    }
});
terminalSwitcher.addEventListener('cancel', event => { event.preventDefault(); terminalSwitcher.close(); });
terminalSwitcher.addEventListener('keydown', event => {
    event.stopPropagation();
    if (event.isComposing) return;
    if (event.key === 'Escape') { event.preventDefault(); terminalSwitcher.close(); return; }
    if (event.target.closest('button')) return;
    if (event.key === 'Enter') { event.preventDefault(); if (!event.repeat) confirmTerminalSwitch(); return; }
    if (event.ctrlKey || event.metaKey || event.altKey || !['ArrowUp', 'ArrowDown'].includes(event.key)) return;
    event.preventDefault();
    const count = switcherMatches.length;
    if (!count) return;
    const index = switcherMatches.indexOf(switcherActive);
    switcherActive = switcherMatches[(index + (event.key === 'ArrowDown' ? 1 : -1) + count) % count];
    renderTerminalSwitcher();
});
switcherQuery.oninput = renderTerminalSwitcher;
$('#switcher-close').onclick = () => terminalSwitcher.close();
// From `from` (the terminal the keyboard is in), the selected element, or with nothing selected the
// middle of the view, to the nearest terminal that way. When none lies that way the selection stays,
// and a selected terminal is shown again. With `type`, the keyboard then types in it, as Enter does.
function navigateTerminals(direction, { from = null, type = false } = {}) {
    if (boardBusy()) return;
    if (editing) document.activeElement?.blur();
    // In a split view, the keys move between its panes as they are laid out on screen.
    const panes = focused && split ? splitPanes().panes : null;
    // Bundled terminals are reached in their panes; one in a hidden tab is reached through its tab.
    const where = e => (panes && e.type === 'terminal' ? panes[split.cardIds.indexOf(e.id)] : e.type === 'terminal' ? terminalBounds(e) : boundsOf(e));
    const hiddenTab = id => !!bundlePane(id) && !bundlePane(id).shown;
    const candidates = (panes ? split.cardIds.map(findCard) : workspace.cards.filter(card => !isPinned(card.id) && !hiddenTab(card.id))).map(card => ({ id: card.id, bounds: where(card) }));
    if (!candidates.length) return toast('There are no terminals on this canvas yet.');
    const origin = findElement(from || focused || selected);
    const id = origin
        ? Geometry.nearestInDirection(where(origin), direction, candidates.filter(candidate => candidate.id !== origin.id), origin.id)
        : Geometry.nearestToPoint(viewportCenterWorld(), candidates);
    // Typing with no terminal that way: stay in this one rather than blur and refocus it.
    if (type && !id && origin?.id === from) {
        if (!focused && !isPinned(origin.id)) revealCard(origin);
        return;
    }
    const target = id || (origin?.type === 'terminal' ? origin.id : null);
    if (showTerminal(target) && type) enterTerminal(target);
}
// Enter: type in the selected terminal. One that is not running gets its Start or Resume button instead,
// so the keyboard never starts a command by itself.
function enterTerminal(id) {
    const s = sessions.get(id);
    if (!findCard(id) || !s) return false;
    if (s.status === 'running') select(id);
    else if (s.status !== 'starting') s.element.querySelector('[data-action="toggle"]').focus();
    return true;
}
// Ctrl+Shift+E: back to the board, keeping the terminal the keyboard was in selected.
function leaveToBoard(target) {
    if (editing) document.activeElement?.blur();
    if (!showTerminal(target?.closest?.('.terminal-card')?.dataset.id || focused || selected)) viewport.focus({ preventScroll: true });
}
document.addEventListener('pointerdown', clearKeyboardCurrent, true);
function fitCanvas() {
    if (focused) setFocus(null);
    const bounds = Geometry.unionBounds([...workspace.cards, ...workspace.items].map(boundsOf));
    if (!bounds) { workspace.camera = { x: 48, y: 48, z: 1 }; renderCamera(); return; }
    const minX = bounds.x, minY = bounds.y, maxX = bounds.x + Math.max(1, bounds.w), maxY = bounds.y + Math.max(1, bounds.h);
    const z = Math.max(.35, Math.min(1, (viewport.clientWidth - 80) / (maxX - minX), (viewport.clientHeight - 120) / (maxY - minY)));
    workspace.camera = {
        x: Math.max(-100000, Math.min(100000, (viewport.clientWidth - (maxX - minX) * z) / 2 - minX * z)),
        y: Math.max(-100000, Math.min(100000, (viewport.clientHeight - (maxY - minY) * z) / 2 - minY * z - 20)), z
    };
    renderCamera(); changed();
}
function zoom(factor, point = { x: viewport.clientWidth / 2, y: viewport.clientHeight / 2 }) {
    if (focused) return;
    const cam = workspace.camera;
    const z = Math.max(.35, Math.min(1.5, cam.z * factor));
    cam.x = Math.max(-100000, Math.min(100000, point.x - (point.x - cam.x) * z / cam.z));
    cam.y = Math.max(-100000, Math.min(100000, point.y - (point.y - cam.y) * z / cam.z));
    cam.z = z; renderCamera(); changed();
}
// Items that Focus shows as well as terminals.
const canFocus = item => isEditor(item) || isExplorer(item) || (websitesLive() && isWebsite(item));
// Focus shows one terminal across the canvas area, or a split view of several. `panes` starts a split
// view of those terminals, in that order, with `id` the one to type in; fewer than two ends it. Without
// `panes`, a split view stays while `id` is one of its terminals.
function setFocus(id, { type = true, panes = null } = {}) {
    if (!!focused !== !!id) {
        focusSidebarRevealed = false;
        if (id) plainWheelGesture = null;
    }
    const before = split;
    if (panes) split = panes.length > 1 ? { cardIds: [...panes], orientation: 'row', sizes: panes.map(() => 1 / panes.length) } : null;
    else if (!id || !split?.cardIds.includes(id)) split = null;
    // A split view is saved with its canvas, so a single-canvas workspace starts keeping canvas metadata.
    if (split && split !== before) canvasExtended = true;
    focused = id;
    renderFocus();
    renderSidebar();
    renderCamera(); renderStyleToolbar();
    if (id) {
        select(id, { type });
        const item = type && findItem(id);
        if (isWebsite(item)) enterWebsite(item);
        else if (isEditor(item)) enterEditor(item);
        else if (isExplorer(item)) enterExplorer(item);
    } else if (revealOnReturn) {
        const card = findCard(revealOnReturn);
        revealOnReturn = null;
        if (card) revealCard(card);
    }
    requestAnimationFrame(() => { for (const s of sessions.values()) fitTerminal(s); });
    if (split !== before) changed();
}
// Ctrl+Shift+F and the Focus button: Focus on the selected terminal, or a split view of two to four
// selected terminals in their canvas order, left to right; again to return to the canvas.
const SPLIT_LIMIT = 4;
function toggleFocus() {
    if (!ready) return;
    if (focused) return setFocus(null);
    // Pinned terminals stay in the dock; Focus and the split view show canvas terminals.
    const terminals = [...selection].map(findCard).filter(card => card && !isPinned(card.id));
    if (terminals.length < 2) {
        if (!isPinned(selected) && (findCard(selected) || canFocus(findItem(selected)))) setFocus(selected);
        return;
    }
    if (terminals.length > SPLIT_LIMIT) return toast('A split view shows up to four terminals. Select fewer, then try again.');
    terminals.sort((a, b) => terminalBounds(a).x - terminalBounds(b).x || terminalBounds(a).y - terminalBounds(b).y);
    setFocus(findCard(selected) ? selected : terminals[0].id, { panes: terminals.map(card => card.id) });
}
// Panes fill the same area as a single focused terminal, with room between them for the dividers.
const SPLIT_GAP = 10, SPLIT_MIN = 120;
let splitDividers = [];
const focusArea = () => ({ x: 18, y: 60, w: viewport.clientWidth - 36, h: viewport.clientHeight - 80 });
const splitPanes = () => Geometry.splitLayout(focusArea(), split, SPLIT_GAP);
const splitRoom = () => {
    const area = focusArea();
    return (split.orientation === 'row' ? area.w : area.h) - SPLIT_GAP * (split.cardIds.length - 1);
};
// Shows the focused terminal, or every pane of the split view, and places the dividers.
function renderFocus() {
    const layout = focused && split ? splitPanes() : null, panes = layout ? split.cardIds : [focused];
    viewport.classList.toggle('focus-mode', !!focused);
    viewport.classList.toggle('split-mode', !!layout);
    $('#exit-focus').hidden = !focused;
    $('#split-layout').hidden = !layout;
    for (const item of workspace.items) {
        if (!isWebsite(item) && !isEditor(item) && !isExplorer(item)) continue;
        itemViews.get(item.id)?.element.classList.toggle('focused', item.id === focused);
        renderItem(item);
    }
    for (const { id } of workspace.cards) {
        const s = sessions.get(id);
        if (!s) continue;
        const index = focused ? panes.indexOf(id) : -1;
        s.element.classList.toggle('focused', index >= 0);
        if (!layout || index < 0) continue;
        const pane = layout.panes[index];
        for (const [key, value] of Object.entries({ x: pane.x, y: pane.y, w: pane.w, h: pane.h })) s.element.style.setProperty(`--pane-${key}`, `${value}px`);
    }
    renderHoverScroll();
    // Dividers are replaced only when their number changes, so one being dragged stays in place.
    const wanted = layout ? layout.dividers.length : 0;
    if (splitDividers.length !== wanted) {
        splitDividers = Array.from({ length: wanted }, (_, index) => splitDividers[index] || splitDivider(index));
        $('#split-dividers').replaceChildren(...splitDividers);
    }
    if (!layout) return;
    const row = split.orientation === 'row', sum = list => list.reduce((total, size) => total + size, 0);
    layout.dividers.forEach((box, index) => {
        const divider = splitDividers[index];
        Object.assign(divider.style, { left: `${box.x}px`, top: `${box.y}px`, width: `${box.w}px`, height: `${box.h}px` });
        divider.className = `split-divider ${row ? 'vertical' : 'horizontal'}`;
        divider.setAttribute('aria-orientation', row ? 'vertical' : 'horizontal');
        // The share of the room before this divider, whatever the shares add up to.
        divider.setAttribute('aria-valuenow', String(Math.round(sum(split.sizes.slice(0, index + 1)) / sum(split.sizes) * 100)));
        const [before, after] = [split.cardIds[index], split.cardIds[index + 1]].map(id => findCard(id)?.title || 'terminal');
        divider.setAttribute('aria-label', `Resize ${before} and ${after}`);
    });
    $('#split-row').setAttribute('aria-pressed', String(row));
    $('#split-column').setAttribute('aria-pressed', String(!row));
}
// A divider between pane `index` and the next. Drag it, or use the arrow keys (Shift for larger steps).
function splitDivider(index) {
    const divider = document.createElement('div');
    divider.tabIndex = 0;
    divider.setAttribute('role', 'separator');
    divider.setAttribute('aria-valuemin', '0'); divider.setAttribute('aria-valuemax', '100');
    divider.addEventListener('pointerdown', event => {
        if (event.button !== 0 || !split) return;
        const sizes = [...split.sizes], room = splitRoom(), row = split.orientation === 'row';
        beginDrag(divider, event, (dx, dy) => {
            split.sizes = Geometry.moveSplitDivider(sizes, index, row ? dx : dy, room, SPLIT_MIN);
            renderFocus();
        }, moved => { if (moved) changed(); });
    });
    divider.addEventListener('keydown', event => {
        const row = split?.orientation === 'row';
        const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -1, ArrowDown: 1 }[event.key];
        if (!split || !step || ['ArrowUp', 'ArrowDown'].includes(event.key) === row || event.altKey || event.ctrlKey || event.metaKey) return;
        event.preventDefault(); event.stopPropagation();
        const room = splitRoom();
        split.sizes = Geometry.moveSplitDivider(split.sizes, index, step * room * (event.shiftKey ? .2 : .05), room, SPLIT_MIN);
        renderFocus(); changed();
    });
    return divider;
}
function setSplitOrientation(orientation) {
    if (!split || split.orientation === orientation) return;
    split.orientation = orientation;
    renderFocus(); changed();
}
$('#split-row').onclick = () => setSplitOrientation('row');
$('#split-column').onclick = () => setSplitOrientation('column');
// Clicking or tabbing into a pane makes it the one Ctrl+Alt+Shift+Arrow moves from and Ctrl+Shift+F leaves.
function activatePane(id) {
    if (!split || !focused || focused === id || !split.cardIds.includes(id)) return;
    focused = id;
    changed();
}
// The split view without terminal `id`, or null when fewer than two terminals would remain.
function splitWithout(state, id) {
    const index = state?.cardIds.indexOf(id) ?? -1;
    if (index < 0) return state;
    const cardIds = state.cardIds.filter(key => key !== id);
    return cardIds.length > 1 ? { ...state, cardIds, sizes: state.sizes.filter((_, at) => at !== index) } : null;
}
// A split view as loaded from a file or another client: two to four distinct terminals of `cards`, a
// known orientation, and a share from 1% to 100% for each; anything else is dropped.
function validSplit(state, cards) {
    const ids = new Set(cards.map(card => card.id));
    const cardIds = Array.isArray(state?.cardIds) ? state.cardIds : [];
    const valid = cardIds.length >= 2 && cardIds.length <= SPLIT_LIMIT && new Set(cardIds).size === cardIds.length && cardIds.every(id => ids.has(id))
        && ['row', 'column'].includes(state.orientation) && Array.isArray(state.sizes) && state.sizes.length === cardIds.length
        && state.sizes.every(size => typeof size === 'number' && size >= .01 && size <= 1);
    return valid ? { cardIds: [...cardIds], orientation: state.orientation, sizes: [...state.sizes] } : null;
}
/* ---------- Dock ---------- */
// Terminals and websites pinned beside the canvas, in nested splits that any of them can be dragged into:
// `{ width, layout }`, with `width` the dock's share of the board area. Saved with its canvas.
let dock = null;
const DOCK_WIDTH = .35, DOCK_PAD = 8, DOCK_GAP = 8, DOCK_PANE_MIN = 120, DOCK_MIN_WIDTH = 200, CANVAS_MIN_WIDTH = 240;
const DOCK_TAB_HEIGHT = 29;
const DOCK_TAB_DRAG_TYPE = 'application/x-terminal-canvas-dock-tab';
let dockDividers = [], dockGhosts = new Map(), dockShown = 0;
let draggedDockTab = null;
const dockTabs = new Map();
// What a board can pin. Only terminals share a pane as tabs.
// Items that can be pinned beside the canvas, as terminals can.
const pinsAsItem = item => isWebsite(item) || isEditor(item) || isExplorer(item);
const dockable = board => [...board.cards, ...board.items.filter(pinsAsItem)];
const dockTitle = e => (isWebsite(e) ? websiteLabel(e.text) : isEditor(e) || isExplorer(e) ? editorName(e.text) : e.title);
const isPinned = id => !!id && !!Geometry.dockPane(dock?.layout, id);
// The dock's width in pixels: its share of the board area, leaving room for both the dock and the canvas.
function dockPixels(state = dock, total = $('#board-area').clientWidth) {
    if (!state) return 0;
    return Math.round(Math.max(Math.min(DOCK_MIN_WIDTH, total / 2), Math.min(total - CANVAS_MIN_WIDTH, state.width * total)));
}
const dockArea = (width, height = $('#board-area').clientHeight) =>
    ({ x: DOCK_PAD, y: DOCK_PAD, w: Math.max(0, width - 2 * DOCK_PAD), h: Math.max(0, height - 2 * DOCK_PAD) });
function placeDockCard(element, pane, hasTabs) {
    const offset = hasTabs ? Math.min(DOCK_TAB_HEIGHT, pane.h) : 0;
    const box = { ...pane, y: pane.y + offset, h: pane.h - offset };
    for (const [key, value] of Object.entries(box)) element.style.setProperty(`--pane-${key}`, `${value}px`);
}
// Places pinned terminals in the dock and everything else on the canvas, with an outline where each
// pinned terminal sits on the canvas, so connectors still lead somewhere. With `keep`, the canvas
// content stays where it was on screen as the dock opens, closes, or changes width.
function renderDock({ keep = false } = {}) {
    const panel = $('#dock'), width = dockPixels(), focusInside = document.activeElement?.closest?.('.terminal-card');
    panel.hidden = !dock; $('#dock-resize').hidden = !dock;
    panel.style.width = `${width}px`;
    const layout = dock ? Geometry.dockLayout(dock.layout, dockArea(width), DOCK_GAP) : null;
    const pinned = new Set(Geometry.dockTerminals(dock?.layout));
    for (const card of workspace.cards) {
        const s = sessions.get(card.id);
        if (!s) continue;
        const isDocked = pinned.has(card.id), home = isDocked ? panel : world;
        const moved = s.element.parentElement !== home;
        if (moved) home.append(s.element);
        const pane = layout?.panes.get(card.id);
        s.element.classList.toggle('pinned', isDocked);
        s.element.hidden = isDocked && !pane;
        const pin = s.element.querySelector('[data-action="pin"]');
        pin.setAttribute('aria-pressed', String(isDocked));
        pin.title = isDocked ? 'Unpin from the dock' : 'Pin beside the canvas';
        pin.setAttribute('aria-label', pin.title);
        if (pane) placeDockCard(s.element, pane, !!Geometry.dockPane(dock.layout, card.id).tabs);
        // Moving an element blurs it; typing continues in the terminal it was in.
        if (moved && !s.element.hidden && focusInside === s.element && s.status === 'running') s.terminal?.focus();
    }
    for (const item of workspace.items.filter(pinsAsItem)) {
        const element = itemViews.get(item.id)?.element, pane = layout?.panes.get(item.id);
        if (!element) continue;
        const home = pane ? panel : world;
        if (element.parentElement !== home) moveItemElement(item, element, home);
        element.classList.toggle('pinned', !!pane);
        if (pane) placeDockCard(element, pane, false);
        renderItem(item);
    }
    renderDockTabs(layout);
    // Dividers are replaced only when their number changes, so one being dragged stays in place.
    const wanted = layout ? layout.dividers.length : 0;
    if (dockDividers.length !== wanted) {
        dockDividers = Array.from({ length: wanted }, (_, index) => dockDividers[index] || dockDivider());
        $('#dock-dividers').replaceChildren(...dockDividers);
    }
    layout?.dividers.forEach((info, index) => {
        const divider = dockDividers[index], row = info.orientation === 'row';
        divider.dock = info;
        Object.assign(divider.style, { left: `${info.rect.x}px`, top: `${info.rect.y}px`, width: `${info.rect.w}px`, height: `${info.rect.h}px` });
        divider.className = `split-divider dock-divider ${row ? 'vertical' : 'horizontal'}`;
        divider.setAttribute('aria-orientation', row ? 'vertical' : 'horizontal');
    });
    renderDockGhosts();
    if (keep && ready && width !== dockShown) { workspace.camera.x = clampCoordinate(workspace.camera.x - (width - dockShown)); }
    dockShown = width;
    if (ready) { renderCamera(); renderFocus(); }
    requestAnimationFrame(() => { for (const card of workspace.cards) fitTerminal(sessions.get(card.id)); });
}
// Moving an element loses how far it was scrolled and blurs it.
function moveItemElement(item, element, home) {
    const held = element.contains(document.activeElement) ? document.activeElement : null;
    const tree = element.querySelector('.explorer-tree'), top = tree?.scrollTop;
    home.append(element);
    if (tree) tree.scrollTop = top;
    settleEditor(item.id);
    held?.focus({ preventScroll: true });
}
function dockTabKeyboard(event, ids, id, activate) {
    const index = ids.indexOf(id), delta = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    if (index < 0 || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
    const next = delta ? ids[(index + delta + ids.length) % ids.length]
        : event.key === 'Home' ? ids[0] : event.key === 'End' ? ids.at(-1) : null;
    if (!next) return;
    event.preventDefault(); event.stopPropagation();
    activate(next);
}
function renderDockTabs(layout) {
    const wanted = new Set();
    for (const [id, box] of layout?.panes || []) {
        const pane = Geometry.dockPane(dock.layout, id);
        if (!pane.tabs) continue;
        const key = pane.tabs.reduce((first, id) => id < first ? id : first);
        wanted.add(key);
        let strip = dockTabs.get(key);
        if (!strip) {
            strip = document.createElement('div');
            strip.className = 'dock-tab-strip';
            strip.setAttribute('role', 'tablist');
            strip.setAttribute('aria-label', 'Pinned terminal tabs');
            dockTabs.set(key, strip);
            $('#dock').append(strip);
        }
        Object.assign(strip.style, { left: `${box.x}px`, top: `${box.y}px`, width: `${box.w}px`, height: `${Math.min(DOCK_TAB_HEIGHT, box.h)}px` });
        strip.pane = pane;
        const buttons = new Map([...strip.children].map(button => [button.dataset.id, button]));
        if (pane.tabs.length !== buttons.size || pane.tabs.some((id, index) => strip.children[index]?.dataset.id !== id)) {
            const returnFocus = strip.contains(document.activeElement) ? document.activeElement : null;
            strip.replaceChildren(...pane.tabs.map(id => buttons.get(id) || dockTab(id, strip)));
            if (strip.contains(returnFocus)) returnFocus.focus({ preventScroll: true });
        }
    }
    for (const [key, strip] of dockTabs) if (!wanted.has(key)) { strip.remove(); dockTabs.delete(key); }
    refreshDockTabs();
}
function dockTab(id, strip) {
    const button = document.createElement('button');
    button.type = 'button'; button.dataset.id = id;
    button.className = 'workspace-tab terminal-tab';
    button.setAttribute('role', 'tab');
    button.draggable = true;
    button.addEventListener('dragstart', event => {
        if (canvasLocked() || !event.dataTransfer) return event.preventDefault();
        draggedDockTab = id;
        event.dataTransfer.effectAllowed = 'move';
        event.dataTransfer.setData(DOCK_TAB_DRAG_TYPE, id);
    });
    button.addEventListener('dragend', () => { draggedDockTab = null; showDockDrop(null); });
    const activate = target => {
        if (canvasLocked()) return;
        select(target, { type: false });
        [...strip.children].find(tab => tab.dataset.id === target)?.focus({ preventScroll: true });
    };
    button.onclick = () => activate(id);
    button.addEventListener('keydown', event => {
        const delta = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
        if (event.altKey && !event.ctrlKey && !event.metaKey && delta) {
            event.preventDefault(); event.stopPropagation();
            if (canvasLocked()) return;
            const pane = strip.pane, tabs = [...pane.tabs], from = tabs.indexOf(id), to = from + delta;
            if (to < 0 || to >= tabs.length) return;
            [tabs[from], tabs[to]] = [tabs[to], tabs[from]];
            dock = { ...dock, layout: Geometry.replaceDockPane(dock.layout, pane.cardId, { ...pane, tabs }) };
            renderDock(); changed();
            return;
        }
        dockTabKeyboard(event, strip.pane.tabs, id, activate);
    });
    return button;
}
function refreshDockTabs() {
    for (const strip of dockTabs.values()) {
        for (const button of strip.children) {
            const id = button.dataset.id, s = sessions.get(id), current = id === strip.pane.cardId;
            if (!s) continue;
            if (current) delete s.tabActivity;
            const label = terminalDisplayTitle(s.card), state = s.status === 'exited' ? s.status : s.tabActivity || s.status;
            if (button.textContent !== label) button.textContent = label;
            button.dataset.state = state;
            button.title = `${label} · ${state} · Drag to a pane edge to split · Alt+Left/Right to reorder`;
            button.setAttribute('aria-label', `${label}, ${state}`);
            button.setAttribute('aria-selected', String(current)); button.tabIndex = current ? 0 : -1;
        }
    }
}
function revealDockTab(id) {
    const pane = id && Geometry.dockPane(dock?.layout, id);
    if (!pane?.tabs || pane.cardId === id) return;
    dock = { ...dock, layout: Geometry.replaceDockPane(dock.layout, pane.cardId, { ...pane, cardId: id }) };
    const s = sessions.get(id);
    if (s) delete s.tabActivity;
    renderDock(); changed();
}
function stackSelectedTerminals() {
    if (canvasLocked()) return;
    const ids = workspace.cards.filter(card => selection.has(card.id)).map(card => card.id);
    if (ids.length < 2) return;
    // Bundled terminals leave their bundles for the dock.
    if (ids.some(isBundled)) { recordChange(() => ids.forEach(id => detachFromBundle(id))); renderBundles(); }
    const target = ids.includes(selected) ? selected : ids[0];
    const targetPane = Geometry.dockPane(dock?.layout, target);
    const tabs = [...new Set([...(targetPane?.tabs || []), ...ids])];
    const from = dock?.layout || null;
    const rest = tabs.filter(id => id !== target).reduce((tree, id) => Geometry.dockRemove(tree, id), from);
    const layout = Geometry.dockPane(rest, target) ? rest : Geometry.dockInsert(rest, target);
    const next = Geometry.replaceDockPane(layout, target, { cardId: target, tabs });
    if (Geometry.dockDepth(next) > Geometry.DOCK_DEPTH) return toast('The dock cannot be split any further there.');
    if (tabs.includes(focused) || split?.cardIds.some(id => tabs.includes(id))) setFocus(null);
    dock = { width: dock?.width ?? DOCK_WIDTH, layout: next };
    delete sessions.get(target).tabActivity;
    canvasExtended = true;
    renderDock({ keep: true }); select(target, { type: false }); changed();
}
// The outline a pinned card leaves at its place on the canvas.
function renderDockGhosts() {
    const pinned = new Set(Geometry.dockTerminals(dock?.layout));
    for (const [id, ghost] of dockGhosts) if (!pinned.has(id) || !findElement(id)) { ghost.remove(); dockGhosts.delete(id); }
    for (const id of pinned) {
        const card = findElement(id);
        if (!card) continue;
        if (!dockGhosts.has(id)) {
            const ghost = document.createElement('div');
            ghost.className = 'pinned-ghost';
            world.append(ghost); dockGhosts.set(id, ghost);
        }
        placeDockGhost(card);
    }
}
function placeDockGhost(card) {
    const ghost = dockGhosts.get(card.id);
    if (!ghost) return;
    ghost.textContent = `${dockTitle(card)} · pinned`;
    Object.assign(ghost.style, { left: `${card.x}px`, top: `${card.y}px`, width: `${card.w}px`, height: `${card.h}px` });
}
function dockDivider() {
    const divider = document.createElement('div');
    divider.tabIndex = 0;
    divider.setAttribute('role', 'separator');
    divider.setAttribute('aria-label', 'Resize pinned cards');
    const resize = (delta, info) => {
        dock = { ...dock, layout: Geometry.dockResize(dock.layout, info.path, info.index, delta, info.room, DOCK_PANE_MIN) };
        renderDock();
    };
    divider.addEventListener('pointerdown', event => {
        if (event.button !== 0 || !dock || !divider.dock) return;
        const info = divider.dock, start = dock.layout;
        beginDrag(divider, event, (dx, dy) => {
            dock = { ...dock, layout: start };
            resize(info.orientation === 'row' ? dx : dy, info);
        }, moved => { if (moved) changed(); });
    });
    divider.addEventListener('keydown', event => {
        const info = divider.dock, row = info?.orientation === 'row';
        const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -1, ArrowDown: 1 }[event.key];
        if (!dock || !info || !step || ['ArrowUp', 'ArrowDown'].includes(event.key) === row || event.altKey || event.ctrlKey || event.metaKey) return;
        event.preventDefault(); event.stopPropagation();
        resize(step * info.room * (event.shiftKey ? .2 : .05), info);
        changed();
    });
    return divider;
}
// Pins terminal or item `id` on `side` of pinned card `target`, or below the whole dock. One in
// Focus or the split view leaves it first, since those views show only what is on the canvas.
function pinTerminal(id, target = null, side = 'bottom') {
    if (!ready || boardBusy() || !(findCard(id) || pinsAsItem(findItem(id)))) return false;
    const layout = Geometry.dockInsert(dock?.layout || null, id, target, side);
    if (Geometry.dockDepth(layout) > Geometry.DOCK_DEPTH) { toast('The dock cannot be split any further there.'); return false; }
    if (focused === id || split?.cardIds.includes(id)) setFocus(null);
    // A bundled terminal leaves its bundle, as an undo step, at the size of its pane.
    if (isBundled(id)) { recordChange(() => detachFromBundle(id)); renderBundles(); renderSelectionBox(); }
    dock = { width: dock?.width ?? DOCK_WIDTH, layout };
    canvasExtended = true;
    renderDock({ keep: true }); changed();
    return true;
}
// Returns a pinned card to the canvas: to where it was, or centred on `point` when dropped there.
function unpinTerminal(id, point = null) {
    if (!isPinned(id) || boardBusy()) return;
    const layout = Geometry.dockRemove(dock.layout, id), card = findElement(id);
    dock = layout ? { ...dock, layout } : null;
    if (point && card) recordChange(() => Object.assign(card, { x: clampCoordinate(point.x - card.w / 2), y: clampCoordinate(point.y - 20) }));
    renderDock({ keep: true });
    if (card) { placeElement(card); renderLines(); renderSelectionBox(); renderMinimap(); }
    changed();
}
// Where a dragged terminal would land: a pinned terminal's side, or the canvas to unpin it.
function dockDropTarget(event, dragged) {
    const point = window.TerminalCanvasPointer?.clientPoint(event) ?? { x: event.clientX, y: event.clientY };
    const panel = $('#dock'), box = panel.getBoundingClientRect();
    if (dock && !panel.hidden && point.x >= box.left && point.x <= box.right && point.y >= box.top && point.y <= box.bottom) {
        const local = { x: point.x - box.left, y: point.y - box.top };
        for (const [id, rect] of Geometry.dockLayout(dock.layout, dockArea(dockPixels()), DOCK_GAP).panes) {
            if (!Geometry.containsPoint(rect, local)) continue;
            const target = id === dragged ? Geometry.dockPane(dock.layout, id).tabs?.find(tab => tab !== dragged) : id;
            if (target) return { target, side: Geometry.dropSide(rect, local), rect };
        }
        // Over the dock but not over another terminal: below everything.
        return { target: null, side: 'bottom', rect: { x: 0, y: 0, w: box.width, h: box.height } };
    }
    const area = viewport.getBoundingClientRect();
    if (point.x >= area.left && point.x <= area.right && point.y >= area.top && point.y <= area.bottom) return { canvas: toWorld({ clientX: point.x, clientY: point.y }) };
    return null;
}
// Shows where a drop would put the terminal: half of a pinned terminal, or the bottom of the dock.
function showDockDrop(drop) {
    const indicator = $('#dock-drop');
    indicator.hidden = !drop || !!drop.canvas;
    viewport.classList.toggle('dock-unpin', !!drop?.canvas);
    if (indicator.hidden) return;
    const { rect, side, target } = drop, half = { ...rect };
    if (target === null) Object.assign(half, { y: rect.h - Math.min(rect.h / 3, 160), h: Math.min(rect.h / 3, 160) });
    else if (side === 'left' || side === 'right') { half.w = rect.w / 2; if (side === 'right') half.x += rect.w / 2; }
    else { half.h = rect.h / 2; if (side === 'bottom') half.y += rect.h / 2; }
    Object.assign(indicator.style, { left: `${half.x}px`, top: `${half.y}px`, width: `${half.w}px`, height: `${half.h}px` });
}
// Dragging a pinned terminal by its header moves it within the dock, or onto the canvas to unpin it.
function dragPinned(event, id, handle) {
    if (event.button !== 0 || boardBusy()) return;
    if (!selection.has(id)) select(id);
    let drop = null;
    beginDrag(handle, event, (_dx, _dy, e) => { drop = dockDropTarget(e, id); showDockDrop(drop); }, moved => {
        showDockDrop(null);
        if (moved && drop) moveDockTerminal(id, drop);
    });
}
function moveDockTerminal(id, drop) {
    if (drop.canvas) {
        unpinTerminal(id, drop.canvas);
        return true;
    }
    const layout = Geometry.dockInsert(dock.layout, id, drop.target, drop.side);
    if (Geometry.dockDepth(layout) > Geometry.DOCK_DEPTH) {
        toast('The dock cannot be split any further there.');
        return false;
    }
    dock = { ...dock, layout };
    renderDock(); changed();
    return true;
}
const dockBoardArea = $('#board-area');
const isDockTabDrag = event => !!draggedDockTab && event.dataTransfer?.types.includes(DOCK_TAB_DRAG_TYPE);
dockBoardArea.addEventListener('dragover', event => {
    if (!isDockTabDrag(event)) return;
    const drop = dockDropTarget(event, draggedDockTab);
    showDockDrop(drop);
    if (!drop) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
});
dockBoardArea.addEventListener('dragleave', event => {
    if (draggedDockTab && !dockBoardArea.contains(event.relatedTarget)) showDockDrop(null);
});
dockBoardArea.addEventListener('drop', event => {
    if (!isDockTabDrag(event)) return;
    const id = draggedDockTab;
    const drop = dockDropTarget(event, id);
    draggedDockTab = null;
    showDockDrop(null);
    if (!drop || canvasLocked() || !isPinned(id) || event.dataTransfer.getData(DOCK_TAB_DRAG_TYPE) !== id) return;
    event.preventDefault();
    if (moveDockTerminal(id, drop)) select(id, { type: false });
});
// The divider between the dock and the canvas sets the dock's width.
function resizeDock(delta) {
    const total = $('#board-area').clientWidth;
    if (!dock || !total) return;
    const width = Math.max(DOCK_MIN_WIDTH, Math.min(total - CANVAS_MIN_WIDTH, dockShown + delta));
    dock = { ...dock, width: Math.max(.05, Math.min(.95, width / total)) };
    renderDock({ keep: true });
}
$('#dock-resize').addEventListener('pointerdown', event => {
    if (event.button !== 0 || !dock) return;
    const start = dockShown;
    beginDrag($('#dock-resize'), event, dx => resizeDock(start + dx - dockShown), moved => { if (moved) changed(); });
});
$('#dock-resize').addEventListener('keydown', event => {
    const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    if (!step || event.altKey || event.ctrlKey || event.metaKey) return;
    event.preventDefault(); event.stopPropagation();
    resizeDock(step * $('#board-area').clientWidth * (event.shiftKey ? .1 : .02));
    changed();
});
// A dock as loaded from a file or another client, or null when it is not valid for `cards`.
const canvasDock = (state, cards) => Geometry.validDock(state, cards.map(card => card.id));
function pruneCanvasDock(dock, cardIds) {
    if (!dock || !Array.isArray(cardIds)) return null;
    const available = new Set(cardIds);
    let layout = dock.layout;
    for (const id of Geometry.dockTerminals(layout)) if (!available.has(id)) layout = Geometry.dockRemove(layout, id);
    return layout ? { ...dock, layout } : null;
}
// Takes items that are gone out of the dock.
function pruneDock() {
    const next = pruneCanvasDock(dock, dockable(workspace).map(card => card.id));
    if (next?.layout === dock?.layout) return;
    dock = next;
    renderDock({ keep: true });
}
// How a dock is saved. Older versions reject a dock with anything but terminals, so `dock` holds only
// those, and `websiteDock` the whole dock when a website, editor, or folder card is pinned.
function docksForFile(whole, cardIds) {
    const terminals = pruneCanvasDock(whole, cardIds);
    return { ...(terminals ? { dock: terminals } : {}), ...(whole && terminals?.layout !== whole.layout ? { websiteDock: whole } : {}) };
}
function fitTerminal(s) {
    if (bridge?.remote) return;
    if (!s?.fit || !isCanvasVisible(s.canvas) || s.element.hidden || !s.element.offsetWidth || !s.element.offsetHeight) return;
    const size = s.fit.proposeDimensions();
    if (size && Number.isFinite(size.cols) && Number.isFinite(size.rows)) s.terminal.resize(Math.max(2, Math.min(500, size.cols)), Math.max(1, Math.min(300, size.rows)));
}
const terminalFontSize = card => card.fontSize ?? TERMINAL_FONT.DEFAULT;
const themeIds = window.TerminalCanvasItemStyles.TERMINAL_THEMES;
const customThemeKeys = window.TerminalCanvasItemStyles.CUSTOM_THEME_KEYS;
// Custom is the workspace's own palette. Until one is saved, it looks like Current.
const themeById = id => id === 'custom' ? workspace?.customTheme && { ...workspace.customTheme, cursorAccent: workspace.customTheme.background }
    : window.TerminalCanvasThemes[id];
const shownThemeId = id => themeById(id) ? id : 'current';
const terminalThemeId = card => shownThemeId(card.theme || workspace.terminalTheme || 'current');
const terminalTheme = card => themeById(terminalThemeId(card));
const isLightColor = hex => hex.slice(1, 7).match(/../g).reduce((sum, part, i) => sum + parseInt(part, 16) * [.299, .587, .114][i], 0) > 140;
// A theme other than Current colors the whole card: its title bar, folder row, border, and buttons follow the palette.
// A theme's optional `ui` names exact interface colors; the stylesheet mixes any it leaves out.
const THEME_UI_KEYS = Object.freeze({
    app: ['panel', 'bar', 'raised', 'hover', 'border', 'line', 'canvas', 'active', 'active-line', 'button', 'button-fg'],
    card: ['header', 'strip', 'line', 'hover']
});
function themeVariables(element, theme, prefix) {
    element.style.setProperty(`--${prefix}-bg`, theme.background);
    element.style.setProperty(`--${prefix}-fg`, theme.foreground);
    element.style.setProperty(`--${prefix}-accent`, theme.accent || theme.cursor);
    // An empty value removes the inline property, so a theme without it falls back to the mixed color.
    for (const key of THEME_UI_KEYS[prefix]) element.style.setProperty(`--${prefix}-${key}`, theme.ui?.[prefix]?.[key] || '');
}
// xterm receives only its palette, not the app's accent or interface colors.
const xtermTheme = ({ accent, ui, ...palette }) => palette;
function renderTerminalAppearance(card) {
    const s = sessions.get(card.id); if (!s) return;
    applyItemStyle(card, s.element);
    const theme = terminalTheme(card);
    s.element.classList.toggle('themed', terminalThemeId(card) !== 'current');
    s.element.classList.toggle('light', isLightColor(theme.background));
    themeVariables(s.element, theme, 'card');
    s.element.style.setProperty('--terminal-background', theme.background);
    // Updating options preserves the xterm instance, buffer, selection, and PTY.
    if (s.terminal) s.terminal.options.theme = xtermTheme(theme);
}
// The workspace's default theme also colors the app around the canvas. Current keeps the original look.
function renderAppTheme() {
    const id = shownThemeId(workspace?.terminalTheme || 'current'), theme = themeById(id);
    document.body.classList.toggle('app-themed', id !== 'current');
    document.body.classList.toggle('app-light', id !== 'current' && isLightColor(theme.background));
    themeVariables(document.body, theme, 'app');
}
function renderThemeControls() {
    $('#workspace-theme').value = workspace?.terminalTheme || 'current';
    $('#workspace-theme-edit').hidden = workspace?.terminalTheme !== 'custom';
    renderAppTheme();
}
function setWorkspaceTerminalTheme(theme) {
    for (const canvas of canvasStates) {
        if (theme && theme !== 'current') canvas.board.terminalTheme = theme;
        else delete canvas.board.terminalTheme;
    }
}
// Every canvas shares the workspace's custom palette, as it shares the default theme.
function setWorkspaceCustomTheme(colors) {
    const palette = colors && Object.freeze(Object.fromEntries(customThemeKeys.map(key => [key, colors[key]])));
    for (const canvas of canvasStates) {
        if (palette) canvas.board.customTheme = palette;
        else delete canvas.board.customTheme;
    }
}
const customThemeJson = () => workspace?.customTheme && JSON.stringify(workspace.customTheme);
// `theme` applies to the given terminals, or with `global` becomes every canvas's default.
function setTerminalTheme(theme, global = false, cards = []) {
    if (!ready || boardBusy() || (theme !== '' && !themeIds.includes(theme))) return;
    if (global) cards = canvasStates.flatMap(canvas => canvas.board.cards);
    if (!global && !cards.length) return;
    recordChange(() => {
        if (global) setWorkspaceTerminalTheme(theme);
        else for (const card of cards) {
            // An explicit Current overrides a non-Current workspace default.
            if (theme) card.theme = theme;
            else delete card.theme;
        }
        for (const card of cards) renderTerminalAppearance(card);
    });
    renderThemeControls(); renderStyleToolbar(); changed();
}
// Choosing Custom before the workspace has one opens the editor; the menu keeps its choice until it is saved.
function chooseTerminalTheme(theme, global) {
    const cards = global ? [] : styledCards();
    if (theme === 'custom' && !workspace.customTheme) openCustomTheme(global, cards);
    else setTerminalTheme(theme, global, cards);
    renderThemeControls(); renderTerminalStyle();
}
$('#workspace-theme').onchange = () => chooseTerminalTheme($('#workspace-theme').value, true);
$('#workspace-theme-edit').onclick = () => openCustomTheme(true);
// The Color & Theme button in a terminal's header opens this picker for that terminal alone.
// Escape, a click outside, or moving the keyboard elsewhere closes it.
let styledCard = null;
const terminalStylePicker = $('#terminal-style');
const styleButton = id => sessions.get(id)?.element.querySelector('[data-action="style"]');
function renderTerminalStyle() {
    if (!styledCard) return;
    const card = findCard(styledCard), s = sessions.get(styledCard), button = styleButton(styledCard);
    const anchor = button?.getBoundingClientRect();
    if (!ready || !card || !s || s.element.hidden || !anchor?.width) { closeTerminalStyle(); return; }
    terminalStylePicker.querySelectorAll('[data-color]').forEach(swatch => swatch.setAttribute('aria-pressed', String(swatch.dataset.color === (card.color || 'default'))));
    $('#terminal-theme').value = card.theme || '';
    $('#terminal-theme-edit').hidden = terminalThemeId(card) !== 'custom';
    const size = terminalStylePicker.getBoundingClientRect();
    const left = Math.max(8, Math.min(anchor.left + anchor.width - size.width, window.innerWidth - size.width - 8));
    const below = anchor.top + anchor.height + 6;
    const top = below + size.height > window.innerHeight - 8 ? Math.max(8, anchor.top - size.height - 6) : below;
    terminalStylePicker.style.left = `${left}px`; terminalStylePicker.style.top = `${top}px`;
}
function openTerminalStyle(card) {
    if (!ready || boardBusy() || findCard(card.id) !== card) return;
    closeTerminalStyle();
    styledCard = card.id;
    terminalStylePicker.hidden = false;
    styleButton(card.id)?.setAttribute('aria-expanded', 'true');
    renderTerminalStyle();
    if (!styledCard) return;
    const current = terminalStylePicker.querySelector('[data-color][aria-pressed="true"]') || terminalStylePicker.querySelector('[data-color]');
    current?.focus({ preventScroll: true });
}
function closeTerminalStyle({ restoreFocus = false } = {}) {
    if (!styledCard) return;
    const button = styleButton(styledCard);
    styledCard = null;
    terminalStylePicker.hidden = true;
    button?.setAttribute('aria-expanded', 'false');
    if (restoreFocus && button?.isConnected) button.focus({ preventScroll: true });
}
function toggleTerminalStyle(card) {
    if (styledCard === card.id) closeTerminalStyle({ restoreFocus: true });
    else openTerminalStyle(card);
}
const styledCards = () => { const card = styledCard && findCard(styledCard); return card ? [card] : []; };
terminalStylePicker.querySelectorAll('[data-color]').forEach(swatch => swatch.onclick = () => {
    if (ready && styledCards().length) setItemColor(swatch.dataset.color, styledCards());
});
$('#terminal-theme').onchange = () => chooseTerminalTheme($('#terminal-theme').value, false);
$('#terminal-theme-edit').onclick = () => openCustomTheme(false, styledCards());
// Keys typed in the picker stay there, so canvas shortcuts such as Delete never act on the board behind it.
terminalStylePicker.addEventListener('keydown', event => {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closeTerminalStyle({ restoreFocus: true }); return; }
    if (!event.ctrlKey && !event.metaKey) event.stopPropagation();
});
terminalStylePicker.addEventListener('focusout', event => {
    if (event.relatedTarget && !terminalStylePicker.contains(event.relatedTarget)) closeTerminalStyle();
});
document.addEventListener('pointerdown', event => {
    if (styledCard && !event.target?.closest?.('#terminal-style') && event.target?.closest?.('[data-action="style"]') !== styleButton(styledCard)) closeTerminalStyle();
}, true);
document.addEventListener('wheel', event => { if (styledCard && !event.target?.closest?.('#terminal-style')) closeTerminalStyle(); }, { capture: true, passive: true });
window.addEventListener('resize', () => closeTerminalStyle());

// The custom theme editor. Its colors become the workspace's `customTheme`, shared by every terminal set to Custom
// and by the app when Custom is the default theme. Saving is one undoable step that also applies Custom to
// the terminal or default it was opened from.
const CUSTOM_THEME_GROUPS = Object.freeze([
    ['Text and background', ['background', 'foreground', 'cursor', 'selectionBackground', 'accent']],
    ['Colors', customThemeKeys.slice(5, 13)],
    ['Bright colors', customThemeKeys.slice(13)]
]);
const CUSTOM_THEME_LABELS = Object.freeze({ background: 'Background', foreground: 'Text', cursor: 'Cursor', selectionBackground: 'Selection', accent: 'Accent' });
const customThemeLabel = key => CUSTOM_THEME_LABELS[key] || key.replace(/^bright([A-Z])/, (_, letter) => `Bright ${letter.toLowerCase()}`).replace(/^./, letter => letter.toUpperCase());
// Accepts #rgb, #rrggbb, or #rrggbbaa, with or without #; alpha is dropped.
function hexColor(value) {
    const match = typeof value === 'string' && value.trim().match(/^#?([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i);
    if (!match) return null;
    const hex = match[1].toLowerCase();
    return '#' + (hex.length === 3 ? [...hex].map(digit => digit + digit).join('') : hex.slice(0, 6));
}
// A built-in theme's colors in the custom theme's form. Themes without an accent use their cursor, as the app does.
const themePalette = theme => Object.fromEntries(customThemeKeys.map(key => [key, hexColor(theme[key] || (key === 'accent' ? theme.cursor : '')) || '#000000']));
const IMPORTED_KEYS = Object.freeze({ purple: 'magenta', brightPurple: 'brightMagenta', cursorColor: 'cursor', selection: 'selectionBackground',
    'terminalCursor.foreground': 'cursor' });
function importedKey(key) {
    if (IMPORTED_KEYS[key]) return IMPORTED_KEYS[key];
    // VS Code names terminal colors like `terminal.ansiBrightBlack`.
    const name = key.replace(/^terminal\./, '').replace(/^ansi(?=[A-Z])/, '').replace(/^./, letter => letter.toLowerCase());
    return customThemeKeys.includes(name) ? name : IMPORTED_KEYS[name] || null;
}
// Reads the colors of a pasted Windows Terminal scheme, VS Code color customizations or theme, or xterm.js theme.
function importedThemeColors(text) {
    let data = JSON.parse(text);
    if (Array.isArray(data?.schemes)) data = data.schemes[0];
    data = data?.['workbench.colorCustomizations'] || data?.colors || data;
    if (!data || typeof data !== 'object' || Array.isArray(data)) return {};
    const colors = {};
    for (const [key, value] of Object.entries(data)) {
        const name = importedKey(key), color = hexColor(value);
        if (name && color) colors[name] = color;
    }
    return colors;
}
const themeDialog = $('#theme-dialog');
const themeInputs = new Map();
let themeTarget = null;
function buildThemeInputs() {
    if (themeInputs.size) return;
    const sections = CUSTOM_THEME_GROUPS.map(([title, keys]) => {
        const section = document.createElement('fieldset'), legend = document.createElement('legend'), grid = document.createElement('div');
        section.className = 'theme-section'; legend.textContent = title; grid.className = 'theme-colors';
        for (const key of keys) {
            const cell = document.createElement('div'), swatch = document.createElement('input'), label = document.createElement('label'), hex = document.createElement('input');
            cell.className = 'theme-color';
            swatch.type = 'color'; swatch.id = `theme-color-${key}`; swatch.setAttribute('aria-label', customThemeLabel(key));
            label.htmlFor = `theme-hex-${key}`; label.textContent = customThemeLabel(key);
            hex.id = `theme-hex-${key}`; hex.className = 'theme-hex'; hex.maxLength = 9; hex.spellcheck = false; hex.autocomplete = 'off';
            swatch.oninput = () => { hex.value = swatch.value; hex.removeAttribute('aria-invalid'); renderThemePreview(); };
            hex.oninput = () => {
                const color = hexColor(hex.value);
                if (color) { swatch.value = color; hex.removeAttribute('aria-invalid'); renderThemePreview(); }
                else hex.setAttribute('aria-invalid', 'true');
            };
            hex.onchange = () => { hex.value = swatch.value; hex.removeAttribute('aria-invalid'); };
            cell.append(swatch, label, hex); grid.append(cell);
            themeInputs.set(key, { swatch, hex });
        }
        section.append(legend, grid);
        return section;
    });
    $('#theme-colors').replaceChildren(...sections);
    // Start from offers every built-in theme, grouped as the menus group them.
    for (const group of $('#workspace-theme').querySelectorAll('optgroup')) {
        if (!group.querySelector('option[value="custom"]')) $('#theme-base').append(group.cloneNode(true));
    }
}
const customThemeColors = () => Object.fromEntries(customThemeKeys.map(key => [key, hexColor(themeInputs.get(key).swatch.value) || '#000000']));
function setThemeInputs(colors) {
    for (const [key, color] of Object.entries(colors)) {
        const input = themeInputs.get(key);
        if (!input || !hexColor(color)) continue;
        input.swatch.value = input.hex.value = hexColor(color);
        input.hex.removeAttribute('aria-invalid');
    }
    renderThemePreview();
}
const relativeLuminance = hex => hex.slice(1, 7).match(/../g).map(part => parseInt(part, 16) / 255)
    .map(c => c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4).reduce((sum, c, i) => sum + c * [.2126, .7152, .0722][i], 0);
const contrastRatio = (a, b) => (Math.max(relativeLuminance(a), relativeLuminance(b)) + .05) / (Math.min(relativeLuminance(a), relativeLuminance(b)) + .05);
function renderThemePreview() {
    const colors = customThemeColors(), preview = $('#theme-preview');
    preview.style.setProperty('--preview-bg', colors.background);
    preview.style.setProperty('--preview-fg', colors.foreground);
    for (const key of customThemeKeys) preview.style.setProperty(`--preview-${key}`, colors[key]);
    const ratio = contrastRatio(colors.foreground, colors.background);
    $('#theme-contrast').textContent = ratio < 4.5 ? `Text contrast is ${ratio.toFixed(1)}:1. At least 4.5:1 keeps text easy to read.` : '';
    $('#theme-contrast').hidden = ratio >= 4.5;
}
// `global` edits the theme for the workspace default, otherwise for `cards`. A workspace without a custom theme
// starts from the theme those terminals or the app show now.
function openCustomTheme(global, cards = []) {
    if (!ready || boardBusy() || themeDialog.open) return;
    buildThemeInputs();
    closeTerminalStyle();
    themeTarget = { global, cardIds: cards.map(card => card.id) };
    const shown = global || !cards.length ? themeById(shownThemeId(workspace.terminalTheme || 'current')) : terminalTheme(cards[0]);
    setThemeInputs(workspace.customTheme || themePalette(shown));
    $('#theme-base').value = '';
    $('#theme-import').value = ''; $('#theme-import-error').hidden = true;
    $('#theme-dialog-description').textContent = global
        ? 'Choose your own colors for the workspace default theme. Every terminal set to Custom uses them too.'
        : 'Choose your own colors for this terminal. Every terminal set to Custom in this workspace uses them too.';
    themeDialog.showModal();
    themeInputs.get('background').swatch.focus?.();
}
function saveCustomTheme() {
    const target = themeTarget, colors = customThemeColors();
    themeTarget = null;
    themeDialog.close();
    if (!target || !ready || boardBusy()) return;
    const cards = target.global ? [] : target.cardIds.map(findCard).filter(Boolean);
    recordChange(() => {
        setWorkspaceCustomTheme(colors);
        if (target.global) setWorkspaceTerminalTheme('custom');
        else for (const card of cards) card.theme = 'custom';
    });
    for (const canvas of canvasStates) for (const card of canvas.board.cards) renderTerminalAppearance(card);
    renderThemeControls(); renderStyleToolbar(); changed();
}
$('#theme-base').onchange = () => { const theme = window.TerminalCanvasThemes[$('#theme-base').value]; if (theme) setThemeInputs(themePalette(theme)); };
$('#theme-import-button').onclick = () => {
    const error = $('#theme-import-error');
    let colors;
    try { colors = importedThemeColors($('#theme-import').value); }
    catch { colors = null; }
    error.hidden = !!colors && Object.keys(colors).length > 0;
    if (!colors) error.textContent = 'That is not valid JSON.';
    else if (!Object.keys(colors).length) error.textContent = 'No terminal colors were found in that JSON.';
    else setThemeInputs(colors);
};
$('#theme-form').onsubmit = event => { event.preventDefault(); saveCustomTheme(); };
themeDialog.addEventListener('close', () => { themeTarget = null; });
// xterm measures the new cell size immediately, so the refit gives a running program its new rows and columns.
function setTerminalFontSize(card, size) {
    const next = Math.max(TERMINAL_FONT.MIN, Math.min(TERMINAL_FONT.MAX, Math.round(size)));
    if (next === terminalFontSize(card)) return;
    if (next === TERMINAL_FONT.DEFAULT) delete card.fontSize;
    else card.fontSize = next;
    const s = sessions.get(card.id);
    if (s?.terminal) { s.terminal.options.fontSize = next; fitTerminal(s); }
    changed();
}
// Resolves to true, or false when canceled. `other` adds a second way to go on, which resolves to 'other'.
function confirmAction(title, description, label = 'Continue', cancel = 'Cancel', other = '') {
    if (confirmation) return Promise.resolve(false);
    $('#confirm-title').textContent = title;
    $('#confirm-description').textContent = description;
    $('#confirm-ok').textContent = label;
    $('#confirm-cancel').textContent = cancel;
    $('#confirm-other').textContent = other;
    $('#confirm-other').hidden = !other;
    $('#confirm-ok').classList.toggle('danger', !other);
    $('#confirm-ok').classList.toggle('primary', !!other);
    $('#confirm-dialog').showModal();
    return new Promise(resolve => { confirmation = resolve; });
}
function finishConfirm(value) { $('#confirm-dialog').close(); const resolve = confirmation; confirmation = null; resolve?.(value); }
$('#confirm-ok').onclick = () => finishConfirm(true);
$('#confirm-cancel').onclick = () => finishConfirm(false);
$('#confirm-other').onclick = () => finishConfirm('other');
$('#confirm-dialog').addEventListener('cancel', event => { event.preventDefault(); finishConfirm(false); });
function setStatus(card, value, message) {
    const s = sessions.get(card.id); if (!s) return;
    s.status = value;
    for (const activity of ['tabActivity', 'canvasActivity']) if (s[activity] === 'Exited' && value !== 'exited') delete s[activity];
    s.element.classList.toggle('running', value === 'running' || value === 'starting');
    s.element.querySelector('.status-text').textContent = value === 'running' ? 'Running' : value === 'starting' ? 'Starting' : value === 'exited' ? 'Exited' : 'Ready';
    const toggle = s.element.querySelector('[data-action="toggle"]');
    toggle.innerHTML = icon(['running', 'starting'].includes(value) ? 'stop' : 'play');
    toggle.title = ['running', 'starting'].includes(value) ? 'Stop terminal' : card.session ? 'Resume session' : 'Start terminal';
    toggle.setAttribute('aria-label', toggle.title);
    s.placeholder.hidden = ['running', 'starting'].includes(value) || value === 'exited';
    if (message) s.element.querySelector('.placeholder-copy').textContent = message;
    s.element.querySelector('[data-action="fresh-shell"]').disabled = ['running', 'starting'].includes(value);
    refresh();
}
function recoveryInfo(card) {
    const s = sessions.get(card.id); if (!s) return;
    if (['running', 'starting'].includes(s.status)) showDirectory(s, s.cwd);
    else showDirectory(s, card.cwd || 'Home directory');
    s.element.querySelector('[data-action="start"]').innerHTML = icon('play') + (card.session ? 'Resume session' : 'Start terminal');
    s.element.querySelector('.placeholder-copy').textContent = card.session
        ? `Saved ${card.session.provider === 'claude' ? 'Claude Code' : 'Codex'} session ${card.session.sessionId.slice(0, 8)}. Resume it, or open a fresh shell.`
        : card.command ? `Ready to run: ${card.command}. No saved AI session ID is available.` : 'Your shell is ready. Start when you are.';
    if (!['running', 'starting'].includes(s.status)) {
        const toggle = s.element.querySelector('[data-action="toggle"]');
        toggle.title = card.session ? 'Resume session' : 'Start terminal';
        toggle.setAttribute('aria-label', toggle.title);
    }
}

const previews = window.TerminalCanvasPreviews;
const previewDownloads = previews.downloadCache();
const previewLayouts = { smart: 'Smart', strip: 'Filmstrip', rail: 'Side rail', spotlight: 'Spotlight' };
const PREVIEW_PREFS_KEY = 'terminal-canvas.previews.v1';
let previewLayout = 'smart', showWebPreviewShortcuts = false, showThumbnails = true;
try {
    const prefs = JSON.parse(window.localStorage.getItem(PREVIEW_PREFS_KEY));
    if (Object.hasOwn(previewLayouts, prefs?.layout)) previewLayout = prefs.layout;
    showWebPreviewShortcuts = prefs?.internet === true;
    showThumbnails = prefs?.thumbnails !== false;
} catch { /* Keep web links out of the preview gallery if preferences are unavailable. */ }

function renderPreviewSettings() {
    $('#preview-layout-state').textContent = previewLayouts[previewLayout];
    $('#preview-internet').checked = showWebPreviewShortcuts;
    $('#preview-thumbnails').checked = showThumbnails;
    for (const layout of Object.keys(previewLayouts)) {
        $('#preview-' + layout).setAttribute('aria-pressed', String(layout === previewLayout));
    }
}

function savePreviewSettings() {
    const prefs = { layout: previewLayout, internet: showWebPreviewShortcuts, thumbnails: showThumbnails };
    try { window.localStorage.setItem(PREVIEW_PREFS_KEY, JSON.stringify(prefs)); }
    catch { /* Apply for this window. */ }
    renderPreviewSettings();
}

$('#preview-settings').onclick = () => {
    setSettingsMenu(false);
    $('#preview-options').showModal();
    $('#preview-' + previewLayout).focus();
};
for (const layout of Object.keys(previewLayouts)) {
    $('#preview-' + layout).onclick = () => {
        previewLayout = layout;
        savePreviewSettings();
        for (const session of sessions.values()) session.gallery?.schedule();
    };
}
$('#preview-internet').onchange = () => {
    showWebPreviewShortcuts = $('#preview-internet').checked;
    if (!showWebPreviewShortcuts) previewDownloads.clear();
    savePreviewSettings();
    for (const session of sessions.values()) session.gallery?.reset();
};
$('#preview-thumbnails').onchange = () => {
    showThumbnails = $('#preview-thumbnails').checked;
    savePreviewSettings();
    for (const session of sessions.values()) session.gallery?.reset();
};

function readTerminalPreview(session, path) {
    const payload = { id: session.card.id, imagePath: path };
    if (!window.TerminalCanvasImageLinks.internetMedia(path)) return invoke('open-link', payload);
    return previewDownloads.get(path, () => invoke('open-link', { ...payload, internet: true }));
}

const PREVIEW_GALLERY_KEY = 'terminal-canvas.auto-images.v1';
let showPreviewGallery = true;
try { showPreviewGallery = window.localStorage.getItem(PREVIEW_GALLERY_KEY) !== 'off'; }
catch { /* Use the default when storage is unavailable. */ }

function renderPreviewGallerySetting() {
    $('#terminal-image-auto-setting').setAttribute('aria-checked', String(showPreviewGallery));
    $('#terminal-image-auto-state').textContent = showPreviewGallery ? 'On' : 'Off';
}

$('#terminal-image-auto-setting').onclick = () => {
    showPreviewGallery = !showPreviewGallery;
    try { window.localStorage.setItem(PREVIEW_GALLERY_KEY, showPreviewGallery ? 'on' : 'off'); }
    catch { /* Still apply the preference for this window. */ }
    renderPreviewGallerySetting();
    for (const session of sessions.values()) session.gallery?.reset();
    setSettingsMenu(false); $('#settings').focus();
};

// Keep the preview outside the character buffer. Shell input, selection, scrollback, and
// remote snapshots all retain their original text and coordinates.
function terminalGallery(session) {
    const { terminal, card } = session;
    const { visibleImages, galleryBounds, localImage, fileName } = window.TerminalCanvasImageLinks;
    const screen = terminal.element.querySelector('.xterm-screen');
    const gallery = document.createElement('div');
    gallery.className = 'terminal-gallery';
    gallery.hidden = true;
    const close = document.createElement('button');
    close.className = 'terminal-gallery-close';
    close.setAttribute('aria-label', 'Hide preview shortcuts');
    close.innerHTML = icon('x');
    screen.append(gallery);
    for (const type of ['mousedown', 'mouseup', 'click', 'dblclick']) {
        gallery.addEventListener(type, event => event.stopPropagation());
    }
    let visible = false, timer, directory, loading = false;
    let entries = new Map();
    close.onclick = () => {
        for (const item of entries.values()) item.dismissed = true;
        paint();
        terminal.focus();
    };

    const shownItems = () => [...entries.values()].filter(item => !item.dismissed).slice(-3);

    function paint() {
        const shown = shownItems();
        gallery.hidden = !shown.length;
        if (!shown.length) {
            gallery.replaceChildren();
            return;
        }
        const bounds = galleryBounds(terminal, screen.clientWidth, screen.clientHeight, shown.at(-1).row, shown.length, previewLayout);
        gallery.dataset.layout = previewLayout;
        gallery.dataset.count = String(shown.length);
        for (const [key, value] of Object.entries(bounds)) gallery.style[key] = value + 'px';
        if (gallery.childElementCount !== shown.length + 1 || shown.some((item, i) => gallery.children[i] !== item.button)) {
            gallery.replaceChildren(...shown.map(item => item.button), close);
        }
    }

    // Read one local image at a time. Every other file, and anything on the web, still needs a click.
    async function loadThumbnails() {
        if (loading || !visible || !showThumbnails) return;
        const item = shownItems().reverse().find(item => item.wanted);
        if (!item) return;
        loading = true;
        item.wanted = false;
        const current = () => showThumbnails && !item.dismissed && entries.get(item.path) === item;
        try {
            const { image } = await invoke('open-link', { id: card.id, imagePath: item.path, automatic: true });
            const thumbnail = current() && await previews.thumbnail(image);
            if (thumbnail && current()) item.button.replaceChildren(thumbnail, item.label);
        } catch {
            // The icon stays. A program can print a path before it finishes writing the file, so try
            // again a few times; a click still explains what is wrong.
            const delay = [1200, 5000, 15000][item.attempts++];
            if (delay && current()) setTimeout(() => { item.wanted = true; void loadThumbnails(); }, delay);
        } finally {
            loading = false;
            void loadThumbnails();
        }
    }

    function shortcut(path) {
        const button = document.createElement('button');
        button.className = 'terminal-gallery-item';
        button.title = path;
        button.innerHTML = icon('image');
        const label = document.createElement('span');
        label.textContent = fileName(path);
        button.setAttribute('aria-label', 'Preview ' + label.textContent);
        button.append(label);
        const item = { path, button, label, wanted: localImage(path), attempts: 0 };
        button.onclick = event => {
            if (event.isTrusted && entries.get(path) === item && !item.dismissed) {
                void showTerminalImage(event, session, path, true);
            }
        };
        return item;
    }

    function refreshGallery() {
        timer = undefined;
        if (!visible || !showPreviewGallery || !session.placeholder.hidden || !screen.clientWidth) return;
        const cwd = session.cwd || card.cwd;
        const next = new Map();
        for (const { path, row } of visibleImages(terminal, showWebPreviewShortcuts, cwd)) {
            const item = (directory === cwd && entries.get(path)) || shortcut(path);
            item.row = row;
            next.set(path, item);
        }
        directory = cwd;
        entries = next;
        paint();
        void loadThumbnails();
    }
    function schedule() {
        if (visible && showPreviewGallery && !timer) timer = setTimeout(refreshGallery, 100);
    }
    function reset() {
        clearTimeout(timer);
        timer = undefined;
        entries = new Map();
        paint();
        schedule();
    }
    const observer = new IntersectionObserver(([entry]) => {
        visible = entry.isIntersecting;
        if (visible) schedule();
        else reset();
    });
    observer.observe(screen);
    terminal.onRender(schedule);
    terminal.onScroll(schedule);
    terminal.onResize(schedule);
    return {
        reset, schedule,
        dispose() { visible = false; observer.disconnect(); reset(); }
    };
}

const IMAGE_CLICK_PREFERENCE_KEY = 'terminal-canvas.image-click.v1';
let singleClickTerminalImages = true;
try { singleClickTerminalImages = window.localStorage.getItem(IMAGE_CLICK_PREFERENCE_KEY) !== 'modifier'; }
catch { /* Keep the default when storage is unavailable. */ }

const terminalImagePreview = $('#terminal-image-preview');
const terminalImageClose = $('#terminal-image-close');
const terminalImageEnlarge = $('#terminal-image-enlarge');
const terminalImageDialog = $('#terminal-image-dialog');
const terminalImage = $('#terminal-image');
const terminalImageStatus = $('#terminal-image-status');
let terminalImageRequest;

function dismissTerminalImage(restoreFocus) {
    const source = terminalImageRequest?.session;
    const content = terminalImageRequest?.content;
    if (content?.tagName === 'VIDEO') previews.release(content);
    content?.remove();
    terminalImageRequest = undefined;
    terminalImagePreview.hidden = true;
    terminalImageEnlarge.hidden = true;
    terminalImage.hidden = true;
    terminalImage.removeAttribute('src');
    terminalImageEnlarge.append(terminalImage);
    if (restoreFocus && source?.element.isConnected && !source.element.hidden && !document.querySelector('dialog[open]')) source.terminal.focus();
}
terminalImageDialog.addEventListener('close', () => {
    if (!terminalImageDialog.open && (terminalImageDialog.contains(terminalImage) || terminalImageRequest?.content)) dismissTerminalImage(true);
});
terminalImageClose.onclick = () => dismissTerminalImage(true);
terminalImageEnlarge.onclick = () => {
    if (!terminalImageRequest || terminalImageEnlarge.hidden || document.querySelector('dialog[open]')) return;
    $('#terminal-image-title').textContent = 'Image preview';
    $('#terminal-image-path').textContent = terminalImageRequest.path;
    terminalImageDialog.append(terminalImage);
    terminalImagePreview.hidden = true;
    terminalImageDialog.showModal();
};
terminalImagePreview.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return;
    event.preventDefault(); event.stopPropagation();
    dismissTerminalImage(true);
});
document.addEventListener('pointerdown', event => {
    if (!terminalImagePreview.hidden && !terminalImagePreview.contains(event.target)) dismissTerminalImage(false);
}, true);

function placeTerminalImage(body, x, y) {
    const gap = 8;
    const width = terminalImagePreview.offsetWidth;
    const height = terminalImagePreview.offsetHeight;
    const left = Math.max(gap, Math.min(x, body.clientWidth - width - gap));
    const below = y + gap;
    const top = below + height <= body.clientHeight - gap ? below : Math.max(gap, y - height - gap);
    terminalImagePreview.style.left = `${left}px`;
    terminalImagePreview.style.top = `${top}px`;
}

function renderTerminalImageClickSetting() {
    const modifier = hostPlatform === 'darwin' ? 'Cmd+click' : 'Ctrl+click';
    $('#terminal-image-click-setting').setAttribute('aria-checked', String(singleClickTerminalImages));
    $('#terminal-image-click-state').textContent = singleClickTerminalImages ? 'Click' : modifier;
    $('#terminal-image-click-description').textContent = `Use ${modifier} when this is off.`;
}

// Whether a click on a file path asks to open it, as the Settings menu chose.
function opensFileLink(event, session) {
    const modified = hostPlatform === 'darwin' ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
    const gesture = singleClickTerminalImages ? !event.metaKey && !event.ctrlKey : modified;
    return event.isTrusted && event.button === 0 && gesture && !event.altKey && !event.shiftKey && !session.terminal.hasSelection();
}
// Opens a printed path in an editor card, or a folder in an explorer card.
async function openTerminalFile(event, session, reference) {
    if (!ready || event.detail > 1 || !opensFileLink(event, session) || document.querySelector('dialog[open]')) return;
    event.preventDefault();
    const { path: file, line, column } = window.TerminalCanvasImageLinks.location(reference);
    const { path, folder } = await invoke('editor-link', { id: session.card.id, reference: file });
    if (folder) await showExplorer(path, { beside: session.card });
    else await openFilePath(path, { beside: session.card, line, column });
}
// Shows an image or video of an explorer card in the preview dialog.
async function previewFolderFile(folder, path) {
    if (!ready || document.querySelector('dialog[open]')) return;
    dismissTerminalImage(false);
    const request = terminalImageRequest = { path };
    const result = await invoke('open-link', { folder, imagePath: path });
    if (terminalImageRequest !== request || document.querySelector('dialog[open]')) return;
    if (result.video) {
        const content = request.content = previews.video(result.video);
        content.onerror = () => { if (terminalImageRequest === request) $('#terminal-image-title').textContent = 'This video codec cannot be played here.'; };
        terminalImageDialog.append(content);
    } else {
        terminalImage.src = result.image;
        terminalImage.hidden = false;
        terminalImageDialog.append(terminalImage);
    }
    $('#terminal-image-title').textContent = result.video ? 'Video preview' : 'Image preview';
    $('#terminal-image-path').textContent = path;
    terminalImageDialog.showModal();
}

function previewTerminalImage(event, session, path) {
    if (!opensFileLink(event, session)) return;
    return showTerminalImage(event, session, path, false);
}

async function showTerminalImage(event, session, path, enlarge) {
    if (!ready || document.querySelector('dialog[open]')) return;
    event.preventDefault();
    dismissTerminalImage(false);
    const body = session.element.querySelector('.terminal-body');
    const { left, top, width, height } = body.getBoundingClientRect();
    const point = window.TerminalCanvasPointer.clientPoint(event);
    const x = (point.x - left) * body.clientWidth / width;
    const y = (point.y - top) * body.clientHeight / height;
    const request = terminalImageRequest = { session, path };
    const current = () => terminalImageRequest === request && !terminalImagePreview.hidden;
    terminalImageStatus.hidden = false;
    terminalImageStatus.textContent = 'Loading preview…';
    body.append(terminalImagePreview);
    terminalImagePreview.hidden = false;
    placeTerminalImage(body, x, y);
    terminalImageClose.focus({ preventScroll: true });
    try {
        const result = await readTerminalPreview(session, path);
        if (!current()) return;
        if (result.video || result.markdown !== undefined) {
            const content = result.video ? previews.video(result.video) : previews.markdown(result.markdown);
            request.content = content;
            if (result.video) content.onerror = () => {
                if (terminalImageRequest === request) $('#terminal-image-title').textContent = 'This video codec cannot be played here.';
            };
            $('#terminal-image-title').textContent = result.video ? 'Video preview' : 'Markdown preview';
            $('#terminal-image-path').textContent = path;
            terminalImageDialog.append(content);
            terminalImagePreview.hidden = true;
            terminalImageDialog.showModal();
            return;
        }
        terminalImage.src = result.image;
        try { await terminalImage.decode(); }
        catch { throw new Error('Could not display this image. The file may be damaged.'); }
        if (!current()) return;
        terminalImage.hidden = false;
        terminalImageEnlarge.hidden = false;
        terminalImageStatus.hidden = true;
        if (enlarge) return terminalImageEnlarge.click();
    } catch (error) {
        if (!current()) return;
        terminalImage.removeAttribute('src');
        terminalImageStatus.textContent = error.message;
    }
    placeTerminalImage(body, x, y);
}

function mount(card, canvas = activeCanvas) {
    const profile = profiles.find(p => p.id === card.profile);
    const el = document.createElement('article'); el.className = 'terminal-card'; el.dataset.id = card.id;
    el.style.zIndex = String(++topCardZIndex);
    el.innerHTML = `<div class="card-grip" aria-hidden="true"></div><div class="card-header"><button type="button" class="card-title" title="Rename terminal"></button><span class="card-status"><i></i><span class="status-text">Ready</span></span><div class="card-actions"><button class="card-account-icon" data-action="account" title="Claude account: Default" aria-label="Claude account: Default">${icon('user')}</button><button class="icon-button" data-action="style" title="Color &amp; Theme" aria-label="Color and theme" aria-haspopup="dialog" aria-expanded="false" aria-controls="terminal-style">${icon('palette')}</button><button class="icon-button" data-action="duplicate" title="Duplicate: new shell in current directory (Ctrl+Shift+D)" aria-label="Duplicate terminal (Ctrl+Shift+D)">${icon('copy')}</button><button class="icon-button" data-action="toggle" title="Start terminal" aria-label="Start terminal">${icon('play')}</button><button class="icon-button" data-action="fresh-shell" title="Start fresh shell" aria-label="Start fresh shell">${icon('terminal')}</button><button class="icon-button" data-action="pin" title="Pin beside the canvas" aria-label="Pin beside the canvas" aria-pressed="false">${icon('pin')}</button>${hostPlatform === 'darwin' ? `<button type="button" class="icon-button terminal-scroll-mode" title="Scroll terminal output with two fingers" aria-label="Scroll terminal output with two fingers" aria-pressed="false">${icon('scroll')}</button>` : ''}<button class="icon-button" data-action="focus" title="Focus terminal" aria-label="Focus terminal">${icon('maximize')}</button><button class="icon-button" data-action="close" title="Close terminal" aria-label="Close terminal">${icon('x')}</button></div></div><div class="card-directory">${icon('folder')}<span></span>${editorsLive() ? `<button type="button" class="card-open-file" data-action="open-file" title="Open a file from this folder in an editor card" aria-label="Open a file from this folder">${icon('code')}</button><button type="button" class="card-open-file" data-action="open-folder" title="Browse this folder in an explorer card" aria-label="Browse this folder">${icon('folder')}</button>` : ''}<button class="card-account" data-action="account"></button></div><div class="terminal-body"><div class="terminal-placeholder"><span class="placeholder-icon">${icon('terminal')}</span><p class="placeholder-copy"></p><button class="button" data-action="start">${icon('play')}Start terminal</button><button class="button" data-action="fresh">Start fresh shell</button></div></div><div class="card-resize" title="Drag to resize"></div>`;
    el.querySelector('.card-header').prepend(mark(profile));
    const title = el.querySelector('.card-title');
    let titleDragged = false;
    title.textContent = terminalDisplayTitle(card);
    title.setAttribute('aria-label', 'Rename terminal: ' + terminalDisplayTitle(card));
    title.onclick = event => { if (!event?.detail || !titleDragged) openTitleDialog(card); };
    title.disabled = !!bridge?.remote && !remoteController();
    const s = { element: el, canvas, card, status: 'idle', generation: 0, terminal: null, fit: null, metadataRevision: 0, placeholder: el.querySelector('.terminal-placeholder') };
    if (hostPlatform === 'darwin') {
        const scrollMode = el.querySelector('.terminal-scroll-mode');
        scrollMode.onclick = () => {
            s.scrollOutput = !s.scrollOutput;
            scrollMode.setAttribute('aria-pressed', String(s.scrollOutput));
            plainWheelGesture = null;
        };
    }
    el.hidden = canvas !== activeCanvas;
    sessions.set(card.id, s); world.append(el); renderGeometry(card);
    recoveryInfo(card); renderAccount(card); renderTerminalAppearance(card);
    if (window.Terminal && window.FitAddon) {
        const desktopImageLinks = bridge && !bridge.remote;
        const activateImage = (event, path) => { void previewTerminalImage(event, s, path); };
        const activateFile = (event, path) => { run(() => openTerminalFile(event, s, path)); };
        // xterm activates a link when a press and its release are both on it, so dragging across an
        // address to select it would also open it, and a double click would open it twice. A program that
        // captures the mouse makes its own selection, which xterm does not know about.
        let pressed;
        el.addEventListener('mousedown', event => { pressed = window.TerminalCanvasPointer.clientPoint(event); }, true);
        const openWebLink = (event, uri) => {
            if (!event.isTrusted || event.button !== 0 || event.detail > 1 || !/^https?:\/\//i.test(uri)) return;
            const released = window.TerminalCanvasPointer.clientPoint(event);
            if (s.terminal.hasSelection?.() || (pressed && Math.hypot(released.x - pressed.x, released.y - pressed.y) > 4)) return;
            if (desktopImageLinks && window.TerminalCanvasImageLinks.internetMedia(uri)) {
                activateImage(event, uri);
                return;
            }
            event.preventDefault();
            if (bridge?.remote) {
                if (URL.canParse(uri)) window.open(new URL(uri).href, '_blank', 'noopener,noreferrer');
                return;
            }
            run(() => invoke('open-link', uri));
        };
        s.terminal = new window.Terminal({
            disableStdin: !!bridge?.remote && bridge.role !== 'control',
            fontFamily: "'Cascadia Code', 'Cascadia Mono', Consolas, monospace", fontSize: terminalFontSize(card), lineHeight: 1.3,
            cursorBlink: true, scrollback: 5000, allowProposedApi: false,
            linkHandler: {
                // xterm also provides OSC 8 file links, such as Claude's image placeholders.
                allowNonHttpProtocols: !!desktopImageLinks,
                activate(event, uri) {
                    // Media is previewed; any other file opens in an editor card.
                    if (desktopImageLinks && /^file:/i.test(uri)) {
                        const media = /\.(?:png|jpe?g|gif|webp|md|markdown|mp4|mov|m4v|webm)$/i.test(uri.split('#')[0]);
                        (media ? activateImage : activateFile)(event, uri);
                    }
                    else openWebLink(event, uri);
                }
            },
            theme: xtermTheme(terminalTheme(card))
        });
        s.fit = new window.FitAddon.FitAddon(); s.terminal.loadAddon(s.fit); s.terminal.open(el.querySelector('.terminal-body'));
        if (desktopImageLinks && s.terminal.onRender) s.gallery = terminalGallery(s);
        const { linksForLine, references, webReferences, codeReferences } = window.TerminalCanvasImageLinks;
        // An SVG file is text, and the preview does not draw it.
        const mediaReferences = text => references(text).filter(({ path }) => !/\.svg$/i.test(path));
        const openTextUrl = (event, url) => {
            // Programs such as Claude Code open addresses on Ctrl+click themselves once they capture the mouse.
            if (event.ctrlKey && s.terminal.modes.mouseTrackingMode !== 'none') return;
            openWebLink(event, url);
        };
        s.terminal.registerLinkProvider({
            provideLinks(y, callback) {
                const displayedLinks = (find, open) => linksForLine(s.terminal, y, find).map(link => ({ ...link, activate(event) {
                    // A full-screen program can redraw this row between hover and click.
                    if (linksForLine(s.terminal, y, find).some(current => current.text === link.text &&
                        current.range.start.x === link.range.start.x && current.range.start.y === link.range.start.y)) {
                        open(event, link.text);
                    }
                } }));
                callback([
                    ...(desktopImageLinks ? [...displayedLinks(mediaReferences, activateImage), ...displayedLinks(codeReferences, activateFile)] : []),
                    ...displayedLinks(webReferences, openTextUrl)
                ]);
            }
        });
        s.terminal.onData(data => {
            if (bridge?.remote && (bridge.role !== 'control' || s.replaying || !s.userInput)) return;
            // A kept (tmux) terminal is not told when the whole app loses focus, so a program that
            // dims while unfocused (Claude Code does) stays active while you use another app.
            // Moving to another card or control in the app still reports focus out. The check waits a
            // task, as the browser may blur the terminal before the window itself.
            if (s.kept && data === '\x1b[O') {
                const generation = s.generation;
                setTimeout(() => { if (document.hasFocus() && s.generation === generation && s.status === 'running') bridge.input(card.id, data); });
                return;
            }
            // ConPTY can ask for its cursor before the start invoke resolves.
            // Answer an observed query while keeping early user typing blocked.
            const startupReply = s.status === 'starting' && s.startupCursorQueries > 0 && /^\x1b\[\d+;\d+R$/.test(data);
            if (startupReply) s.startupCursorQueries--;
            if (s.status === 'running' || startupReply) bridge.input(card.id, data);
        });
        if (bridge?.remote) {
            // Only user input reaches the shared PTY. Terminal query responses come from desktop.
            const userInput = event => {
                if (!event.isTrusted) return;
                s.userInput = true;
                // Native dispatch runs a microtask checkpoint between DOM listeners. Keep the
                // flag through xterm's target listener, then clear it in the next task.
                clearTimeout(s.userInputTimer);
                s.userInputTimer = setTimeout(() => { s.userInput = false; }, 0);
            };
            el.addEventListener('keydown', userInput, true);
            el.addEventListener('paste', userInput, true);
            el.addEventListener('input', userInput, true);
            el.addEventListener('wheel', userInput, { capture: true, passive: true });
        }
        const dismissMovedPreview = () => {
            if (terminalImageRequest?.session === s && !terminalImagePreview.hidden) {
                dismissTerminalImage(terminalImagePreview.contains(document.activeElement));
            }
        };
        s.terminal.onScroll?.(dismissMovedPreview);
        s.terminal.onResize(({ cols, rows }) => {
            dismissMovedPreview();
            if (['running', 'starting'].includes(s.status)) bridge.resize(card.id, cols, rows);
        });
        s.terminal.onBell?.(() => markCanvasActivity(s, 'Bell'));
        s.terminal.attachCustomKeyEventHandler(event => {
            const key = event.key.toLowerCase();
            if (canvasShortcut(event, { detect: true }) || locationShortcut(event, { detect: true }) || navigationDirection(event)) return false;
            if (event.altKey || event.isComposing) return true;
            // Ctrl+O and Ctrl+S belong to the program; Command+O still opens a workspace.
            if ((event.metaKey && !event.ctrlKey && !event.shiftKey && key === 'o') || ((event.ctrlKey || event.metaKey) && event.shiftKey && ['n', 'f', 'd', 'e', 'p', 'b', 'h', 't'].includes(key))) return false;
            const modified = event.ctrlKey || event.metaKey;
            // Ctrl/Cmd+0 resets the text size; Ctrl+- and Ctrl+= still reach the shell (Ctrl+- is readline undo).
            // Digit0 covers layouts whose 0 needs Shift. Numpad0 is matched by its key only: without
            // NumLock it is Insert, and Ctrl+Insert must keep reaching the shell.
            if (modified && !event.shiftKey && (key === '0' || event.code === 'Digit0')) {
                event.preventDefault();
                event.stopPropagation();
                if (event.type === 'keydown') setTerminalFontSize(card, TERMINAL_FONT.DEFAULT);
                return false;
            }
            const copy = modified && key === 'c' && (event.shiftKey || event.metaKey || s.terminal.hasSelection());
            const paste = modified && key === 'v';
            if (!copy && !paste) return true; // Selection-free Ctrl+C remains xterm's shell interrupt.
            event.stopPropagation();
            // In a browser, xterm receives clipboard text through the native paste event.
            // This works in the SSH webview, where programmatic clipboard reads are denied.
            if (paste && remoteController() && s.status === 'running') return false;
            // Returning false only bypasses xterm; cancel Chromium's native clipboard action too.
            event.preventDefault();
            if (event.type === 'keydown') {
                const text = copy ? s.terminal.getSelection() : '';
                if (text) {
                    // Let xterm put its selection in the native copy event within this key gesture.
                    if (bridge?.remote && event.isTrusted && text.length <= 1048576 && document.execCommand?.('copy')) return false;
                    invoke('clipboard-write', text).catch(error => toast(error.message));
                }
                if (paste && !bridge?.remote && s.status === 'running') {
                    // Capture at keydown: restart can happen before the queued clipboard read begins.
                    const generation = s.generation;
                    run(async () => {
                        const { text } = await invoke('clipboard-read');
                        if (sessions.get(card.id) === s && s.status === 'running' && s.generation === generation) {
                            s.userInput = true;
                            try { s.terminal.paste(text); } finally { s.userInput = false; }
                        }
                    });
                }
            }
            return false;
        });
        s.observer = new ResizeObserver(() => fitTerminal(s));
        s.observer.observe(el.querySelector('.terminal-body'));
        requestAnimationFrame(() => fitTerminal(s));
    }
    el.addEventListener('focusin', () => activatePane(card.id));
    el.addEventListener('pointerdown', event => {
        activatePane(card.id);
        if (event.shiftKey) select(card.id, { additive: true });
        else if (!selection.has(card.id)) select(card.id);
        else if (selected !== card.id) { selected = card.id; applySelection(true); }
    });
    el.querySelectorAll('[data-action]').forEach(button => button.onclick = () => run(async () => {
        if (canvasMutation || s.closing) return;
        const action = button.dataset.action;
        if (bridge?.remote && action !== 'focus' && !remoteController()) return;
        if (action === 'style') toggleTerminalStyle(card);
        if (action === 'duplicate') await duplicateTerminal(card);
        if (action === 'open-file') await openEditorFile({ terminal: card });
        if (action === 'open-folder') await openExplorer({ terminal: card });
        if (action === 'account') await openAccountDialog(card);
        // In a split view, a pane's Focus button narrows the view to that terminal alone.
        if (action === 'pin') { if (isPinned(card.id)) unpinTerminal(card.id); else pinTerminal(card.id); }
        if (action === 'focus') setFocus(split && focused ? card.id : focused ? null : card.id, { panes: split && focused ? [card.id] : null });
        if (action === 'start') await start(card);
        if (action === 'fresh' || action === 'fresh-shell') await start(card, 'fresh');
        if (action === 'toggle') {
            if (s.status === 'starting') return;
            if (s.status === 'running') await stopTerminal(card);
            else await start(card);
        }
        if (action === 'close') {
            if (['running', 'starting'].includes(s.status) && !await confirmAction('Close this terminal?', 'Its running shell and child processes will be stopped. Terminal output is not saved.', 'Close terminal')) return;
            await closeTerminal(card);
        }
    }));
    const header = el.querySelector('.card-header');
    // With title bars hidden, the grip along the top edge moves the card like its title bar.
    const grip = el.querySelector('.card-grip');
    // A bundled terminal's header drags it alone: within or out of its bundle. The bundle's own header moves it.
    grip.addEventListener('pointerdown', event => {
        if (isPinned(card.id)) dragPinned(event, card.id, grip);
        else if (isBundled(card.id)) dragBundled(event, card.id, grip);
        else startMove(event, card.id, grip);
    });
    header.addEventListener('pointerdown', event => {
        const button = event.target.closest('button');
        if (button === title) {
            titleDragged = false;
            if (isBundled(card.id)) dragBundled(event, card.id, title, () => { titleDragged = true; });
            else if (!isPinned(card.id)) startMove(event, card.id, title, () => { titleDragged = true; });
        } else if (!button) {
            if (isPinned(card.id)) dragPinned(event, card.id, header);
            else if (isBundled(card.id)) dragBundled(event, card.id, header);
            else startMove(event, card.id, header);
        }
    });
    drag(el.querySelector('.card-resize'), () => !focused && !boardBusy() && !isBundled(card.id), (dx, dy, initial, e) => {
        const raw = { x: card.x, y: card.y, w: clampCardSize(initial.w + dx / workspace.camera.z, 'w'), h: clampCardSize(initial.h + dy / workspace.camera.z, 'h') };
        const size = snapResizeTo(raw, initial.targets, e, CARD_LIMITS);
        card.w = clampCardSize(size.w, 'w'); card.h = clampCardSize(size.h, 'h');
        renderGeometry(card); initial.frames.fit(e.altKey);
    }, () => ({ w: card.w, h: card.h, targets: snapTargets([card.id]), frames: frameFitter([card.id]) }));
}
// Closing a terminal is not undoable. Arrows attached to it are removed with it; other connectors,
// and those in undo steps that refer to it, are left with free ends.
function removeCard(card) {
    const canvas = sessions.get(card.id).canvas, board = canvas.board;
    const visible = canvas === activeCanvas;
    if (visible) {
        if (revealOnReturn === card.id) revealOnReturn = null;
        // A closed pane leaves the split view; the last one left stays in Focus on its own.
        if (split?.cardIds.includes(card.id)) {
            const rest = split.cardIds.filter(id => id !== card.id);
            split = splitWithout(split, card.id);
            setFocus(focused === card.id ? rest[0] : focused);
        } else if (focused === card.id) setFocus(null);
    } else {
        if (canvas.revealOnReturn === card.id) canvas.revealOnReturn = null;
        if (canvas.split?.cardIds.includes(card.id)) {
            const rest = canvas.split.cardIds.filter(id => id !== card.id);
            canvas.split = splitWithout(canvas.split, card.id);
            if (canvas.focused === card.id) canvas.focused = rest[0];
        } else if (canvas.focused === card.id) canvas.focused = null;
    }
    // A closed pinned terminal leaves the dock, and its neighbours share the room.
    const pins = visible ? dock : canvas.dock, rest = pins && Geometry.dockRemove(pins.layout, card.id);
    if (pins && Geometry.dockPane(pins.layout, card.id)) {
        if (visible) dock = rest ? { ...pins, layout: rest } : null;
        else canvas.dock = rest ? { ...pins, layout: rest } : null;
    }
    // A closed bundled terminal leaves its bundle; the rest keep sharing the card.
    removeFromBundle(card.id, board);
    const arrows = attachedArrows([card.id], board);
    const removed = new Set([card.id, ...arrows]);
    detachConnectors([...removed], board);
    arrows.forEach(disposeItem);
    board.items = board.items.filter(item => !removed.has(item.id));
    dispose(card.id); board.cards = board.cards.filter(c => c.id !== card.id);
    pruneGroups(board);
    const picked = visible ? selection : canvas.selection;
    for (const id of removed) picked.delete(id);
    if (visible && removed.has(selected)) selected = [...picked].at(-1) ?? null;
    if (!visible && removed.has(canvas.selected)) canvas.selected = [...picked].at(-1) ?? null;
    if (visible) renderBundles();
    renderLines();
    applySelection(false);
    if (visible) renderDock({ keep: true });
    else if (isCanvasVisible(canvas)) renderCanvasPanes();
    changed();
}
async function stopTerminal(card) {
    if (bridge.remote) return controlTerminal({ action: 'stop', id: card.id });
    await invoke('stop', { id: card.id });
    const s = sessions.get(card.id);
    if (s?.card !== card) return;
    s.terminal?.writeln('\r\n\x1b[90m[Terminal stopped]\x1b[0m');
    setStatus(card, 'exited');
}
async function closeTerminal(card) {
    const s = sessions.get(card.id);
    if (s?.card !== card || s.closing) return;
    s.closing = true;
    try {
        if (bridge.remote) return await controlTerminal({ action: 'close', id: card.id });
        await invoke('stop', { id: card.id, removePointers: true });
        if (sessions.get(card.id) === s) removeCard(card);
    } finally { s.closing = false; }
}
function dispose(id) {
    const s = sessions.get(id); if (!s) return;
    if (terminalImageRequest?.session === s) {
        if (terminalImageDialog.open) terminalImageDialog.close();
        dismissTerminalImage(false);
    }
    s.gallery?.dispose();
    s.observer?.disconnect(); s.terminal?.dispose(); s.element.remove(); sessions.delete(id);
}
function showDirectory(s, cwd) {
    s.cwd = cwd;
    s.gallery?.schedule();
    const label = cwd || 'Current directory unavailable';
    s.element.querySelector('.card-directory span').textContent = label;
    s.element.querySelector('.card-directory').title = label;
    if (ready) refresh();
}

/* Titles are plain text. The host owns names and revisions; all surfaces read card.title. */
let titleCard = null, titleBusy = false, launchTitleEdited = false, titleEpoch;
function validTerminalTitle(value) {
    const title = value.trim();
    return title.length > 0 && title.length <= 100 && !/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u.test(title);
}
function showTitle(card) {
    const button = sessions.get(card.id)?.element.querySelector('.card-title');
    if (button) {
        button.textContent = card.title;
        button.title = `${card.title} · Click to rename`;
        button.setAttribute('aria-label', `Rename terminal: ${card.title}`);
    }
    refresh();
}
function applyTitleEvent(event) {
    const card = anyCard(event.id);
    if (event.titleEpoch === titleEpoch && card && card.titleMode === 'automatic' && event.titleMode === 'automatic'
        && Number.isSafeInteger(event.titleRevision) && event.titleRevision > (card.titleRevision || 0)
        && typeof event.title === 'string' && validTerminalTitle(event.title)) {
        Object.assign(card, { title: event.title, titleMode: event.titleMode, titleRevision: event.titleRevision });
        showTitle(card); changed();
    }
}
function openTitleDialog(card) {
    if (!ready || (bridge?.remote && !remoteController()) || titleBusy || document.querySelector('dialog[open]')) return;
    titleCard = card;
    $('#rename-title').value = card.title;
    $('#title-mode').textContent = card.titleMode === 'automatic' ? 'Automatic title' : 'Manual title';
    $('#title-error').hidden = true;
    $('#title-dialog').showModal();
    $('#rename-title').focus(); $('#rename-title').select();
}
async function renameTerminal(card, mode, title) {
    if ((bridge?.remote && !remoteController()) || titleBusy || anyCard(card.id) !== card) return;
    if (mode === 'manual' && !validTerminalTitle(title)) throw new Error('Use a name of 1 to 100 characters without controls.');
    if (bridge?.remote) {
        await controlTerminal({ action: 'rename', id: card.id, mode, title: mode === 'manual' ? title.trim() : null });
        $('#title-dialog').close(); titleCard = null;
        return;
    }
    titleBusy = true;
    const s = sessions.get(card.id), previous = { title: card.title, titleMode: card.titleMode, titleRevision: card.titleRevision };
    // Immediate manual precedence, even while an older automatic event is in flight.
    if (s) s.namingPending = true;
    card.titleMode = mode;
    if (mode === 'manual') card.title = title.trim();
    showTitle(card);
    try {
        // New stopped cards might not have reached the host's debounced autosave yet.
        await invoke('autosave', workspace);
        if (anyCard(card.id) !== card || sessions.get(card.id) !== s) return;
        const result = await invoke('rename-title', { id: card.id, mode, ...(titleEpoch === undefined ? {} : { titleEpoch }), ...(mode === 'manual' ? { title: card.title } : {}) });
        if (anyCard(card.id) !== card || sessions.get(card.id) !== s) return;
        Object.assign(card, { title: result.card.title, titleMode: result.card.titleMode, titleRevision: result.card.titleRevision });
        showTitle(card); changed();
        $('#title-dialog').close(); titleCard = null;
    } catch (error) {
        if (anyCard(card.id) === card) { Object.assign(card, previous); showTitle(card); }
        throw error;
    } finally {
        if (s) {
            s.namingPending = false;
            const deferred = s.deferredTitle; delete s.deferredTitle;
            if (deferred && sessions.get(card.id) === s) applyTitleEvent(deferred);
        }
        titleBusy = false;
    }
}
$('#title-form').onsubmit = event => {
    event.preventDefault();
    const card = titleCard;
    if (card) run(async () => {
        try { await renameTerminal(card, 'manual', $('#rename-title').value); }
        catch (error) { $('#title-error').textContent = error.message; $('#title-error').hidden = false; }
    });
};
$('#automatic-title').onclick = () => {
    const card = titleCard;
    if (card) run(() => renameTerminal(card, 'automatic'));
};
$('#terminal-title').oninput = () => { launchTitleEdited = true; };
// `launch` names the program's request that opened this card, so the host can log its output.
async function start(card, mode = card.session ? 'resume' : 'start', launch, { type = true } = {}) {
    const s = sessions.get(card.id);
    if (!s || ['running', 'starting'].includes(s.status)) return;
    if (bridge.remote) {
        await controlTerminal({ action: 'start', id: card.id, fresh: mode === 'fresh' });
        if (s.canvas === activeCanvas && s.status === 'running') s.terminal?.focus();
        return;
    }
    if (!s.terminal) throw new Error('Live terminals require the desktop app and installed xterm dependencies. Run npm install, then npm start.');
    s.generation++;
    s.startupCursorQueries = 0; s.startupQueryTail = ''; s.kept = false;
    s.gallery?.reset();
    s.terminal.reset(); fitTerminal(s); showDirectory(s, null); setStatus(card, 'starting');
    try {
        clearTimeout(autosaveTimer);
        await invoke('autosave', workspace);
        const metadataRevision = s.metadataRevision;
        const result = await invoke('start', { card, cols: s.terminal.cols, rows: s.terminal.rows, mode, ...(launch ? { launch } : {}) });
        if (sessions.get(card.id) !== s) return;
        s.kept = !!result.kept;
        if (s.metadataRevision === metadataRevision) {
            if (result.cwd) card.cwd = result.cwd;
            if (result.session) card.session = result.session;
        }
        recoveryInfo(card); changed();
        if (s.status === 'starting') setStatus(card, 'running');
        if (type && s.canvas === activeCanvas) s.terminal.focus();
    } catch (error) { showDirectory(s, card.cwd || 'Home directory'); setStatus(card, 'idle', error.message); throw error; }
}
// Tracks one pointer from `event` until release. `move(dx, dy, e)` gets screen deltas; `end(moved, e)` runs once.
// With `history`, nothing moves until the pointer passes the click threshold; that first movement
// records an undo step, so a click records nothing and later steps stay in order. A cancelled drag
// is put back where it started.
function beginDrag(element, event, move, end, { history = false } = {}) {
    // A drag whose release never arrived (the window lost focus first) ends where it last was.
    for (const stop of [...openDrags]) stop();
    event.preventDefault(); element.setPointerCapture(event.pointerId);
    const origin = { x: event.clientX, y: event.clientY };
    let moved = false, done = false, step = null, last = event;
    activeDrags++;
    const stop = () => finish(last);
    openDrags.add(stop);
    const update = e => {
        if (done || e.pointerId !== event.pointerId) return;
        last = e;
        const dx = e.clientX - origin.x, dy = e.clientY - origin.y;
        if (Math.abs(dx) + Math.abs(dy) > 3) moved = true;
        if (history && !moved) return;
        if (history && !step) { step = snapshotBoard(); commitHistory(step); }
        move(dx, dy, e);
    };
    // Holding Alt places freely instead of snapping. Pressing or releasing it applies at once, without
    // waiting for the pointer to move, and does not reach the window, where it could open a menu.
    const modifier = e => {
        if (e.key !== 'Alt' || done) return;
        e.preventDefault();
        update({ type: 'pointermove', pointerId: event.pointerId, clientX: last.clientX, clientY: last.clientY, altKey: e.type === 'keydown' });
    };
    // If the captured element is removed mid-drag, the release goes elsewhere; the window still sees it.
    const finish = e => {
        if (done || e.pointerId !== event.pointerId) return;
        done = true;
        openDrags.delete(stop);
        for (const type of ['pointermove', 'pointerup', 'pointercancel', 'lostpointercapture']) element.removeEventListener(type, type === 'pointermove' ? update : finish);
        window.removeEventListener('pointerup', finish, true); window.removeEventListener('pointercancel', finish, true);
        window.removeEventListener('keydown', modifier, true); window.removeEventListener('keyup', modifier, true);
        renderSnapGuides([]);
        activeDrags--;
        if (element.hasPointerCapture?.(event.pointerId)) element.releasePointerCapture(event.pointerId);
        const cancelled = e.type === 'pointercancel';
        if (step && cancelled) { restoreBoard(step); discardHistory(step); }
        end?.(moved && !cancelled, e);
        notifyBoardIdle();
    };
    element.addEventListener('pointermove', update);
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) element.addEventListener(type, finish);
    window.addEventListener('pointerup', finish, true); window.addEventListener('pointercancel', finish, true);
    window.addEventListener('keydown', modifier, true); window.addEventListener('keyup', modifier, true);
}
const openDrags = new Set();
window.addEventListener('blur', () => { for (const stop of [...openDrags]) stop(); });
function drag(element, allowed, move, initial) {
    element.addEventListener('pointerdown', event => {
        if (event.button !== 0 || !allowed(event)) return;
        const data = initial();
        beginDrag(element, event, (dx, dy, e) => move(dx, dy, data, e), moved => { if (moved) changed(); }, { history: true });
    });
}
const onCanvasChrome = target => !!target.closest('.canvas-toolbar, .create-toolbar, .style-toolbar, .minimap, .exit-focus, .canvas-menu');
// Only the canvas background owns this menu; terminals, board items and controls keep their menus.
function emptyCanvasTarget(target) {
    if (target.closest('button,input,textarea,select,[contenteditable="true"],.terminal-card,.canvas-item,.canvas-line') || onCanvasChrome(target)) return false;
    return target === viewport || target === world || !!target.closest('.empty-state');
}
let canvasMenuPoint = null, canvasPointer = null, canvasMenuIndex = 0;
function canvasMenuButtons() {
    return [...$('#canvas-menu-profiles').children, $('#canvas-menu-website'), ...(editorsLive() ? [$('#canvas-menu-file'), $('#canvas-menu-folder')] : []), $('#canvas-menu-find')];
}
function closeCanvasMenu({ restoreFocus = false } = {}) {
    const menu = $('#canvas-menu');
    if (menu.hidden) return;
    menu.hidden = true; canvasMenuPoint = null;
    if (restoreFocus) viewport.focus({ preventScroll: true });
}
function focusCanvasMenu(index) {
    const buttons = canvasMenuButtons();
    canvasMenuIndex = (index + buttons.length) % buttons.length;
    buttons.forEach((button, i) => { button.tabIndex = i === canvasMenuIndex ? 0 : -1; });
    buttons[canvasMenuIndex].focus();
}
function openCanvasMenu(point) {
    if (!ready || canvasMutation || focused || boardBusy() || document.querySelector('dialog[open]')) return false;
    const area = viewport.getBoundingClientRect();
    const local = { x: Math.max(0, Math.min(area.width, point.x - area.left)), y: Math.max(0, Math.min(area.height, point.y - area.top)) };
    const worldPoint = toWorld({ clientX: area.left + local.x, clientY: area.top + local.y });
    // The hand tool disables world hit targets so they can pan; they still are not empty space.
    if (hand && Geometry.topmostAt(worldPoint, elementRecords().filter(record => !record.line))) return false;
    canvasMenuPoint = worldPoint;
    const menu = $('#canvas-menu'); menu.hidden = false;
    const size = menu.getBoundingClientRect();
    menu.style.left = `${Math.max(0, Math.min(local.x, area.width - size.width))}px`;
    menu.style.top = `${Math.max(0, Math.min(local.y, area.height - size.height))}px`;
    focusCanvasMenu(0);
    return true;
}
function findTerminalFromCanvas() {
    closeCanvasMenu({ restoreFocus: true });
    openTerminalSwitcher();
}
$('#canvas-menu-find').onclick = findTerminalFromCanvas;
$('#canvas-menu-website').onclick = () => openWebsiteDialog(canvasMenuPoint);
$('#website-tool').onclick = () => openWebsiteDialog();
$('#canvas-menu-file').onclick = () => { const point = canvasMenuPoint; closeCanvasMenu({ restoreFocus: true }); run(() => openEditorFile({ point })); };
$('#file-tool').onclick = () => run(() => openEditorFile());
$('#canvas-menu-folder').onclick = () => { const point = canvasMenuPoint; closeCanvasMenu({ restoreFocus: true }); run(() => openExplorer({ point })); };
$('#explorer-tool').onclick = () => run(() => openExplorer());
$('#canvas-menu-file').hidden = $('#file-tool').hidden = $('#canvas-menu-folder').hidden = $('#explorer-tool').hidden = !editorsLive();
$('#website-form').onsubmit = event => { event.preventDefault(); submitWebsite(); };
$('#website-suggestions').append(suggestAddresses($('#website-url'), submitWebsite));
$('#browser-setup').onclick = () => { setSettingsMenu(false); run(openBrowserImport); };
renderSearchSuggestions();
$('#search-suggestions').onclick = () => { setSettingsMenu(false); toggleSearchSuggestions(); };
$('#website-sign-out').onclick = () => { setSettingsMenu(false); run(signOutWebsites); };
$('#browser-form').onsubmit = event => { event.preventDefault(); run(importFromBrowser); };
$('#browser-forget').onclick = () => run(() => changeWebsiteLibrary({ action: 'forget' }, 'Removed what was imported. Website sign-ins are kept.'));
$('#browser-profile').onchange = renderBrowserProfile;
for (const name of ['bookmarks', 'search', 'one-password']) $(`#browser-${name}`).onchange = renderBrowserImport;
viewport.addEventListener('pointermove', event => {
    if (emptyCanvasTarget(event.target)) canvasPointer = { x: event.clientX, y: event.clientY };
});
function canvasKeyboardPoint() {
    const area = viewport.getBoundingClientRect();
    return canvasPointer || { x: area.left + area.width / 2, y: area.top + area.height / 2 };
}
viewport.addEventListener('contextmenu', event => {
    if (!emptyCanvasTarget(event.target)) return;
    const point = event.button === 0 ? canvasKeyboardPoint() : { x: event.clientX, y: event.clientY };
    if (openCanvasMenu(point)) { canvasPointer = point; event.preventDefault(); }
});
document.addEventListener('pointerdown', event => {
    if (!event.target?.closest?.('#canvas-menu')) closeCanvasMenu();
}, true);
// A small window can make the profile list scroll; scrolling that list keeps its menu usable.
function dismissCanvasMenuOnScroll(event) {
    if (!event.target?.closest?.('#canvas-menu')) closeCanvasMenu();
}
document.addEventListener('wheel', dismissCanvasMenuOnScroll, { capture: true, passive: true });
document.addEventListener('scroll', dismissCanvasMenuOnScroll, true);
window.addEventListener('blur', () => closeCanvasMenu());
window.addEventListener('resize', () => closeCanvasMenu());
// Capture phase: finish in-place edits, and let creation tools draw over existing elements.
viewport.addEventListener('pointerdown', event => {
    if (editing && !event.target.closest('.item-editor, .frame-title-editor')) document.activeElement?.blur();
    if (!ready || focused || event.button !== 0 || !CREATION_TOOLS.includes(activeTool) || onCanvasChrome(event.target)) return;
    event.stopPropagation();
    beginCreate(event);
}, true);
function beginViewportGesture(event, target = event.target, { clearSelectionOnClick = true } = {}) {
    if (!target || !ready || focused || target.closest('button') || onCanvasChrome(target)) return;
    const empty = target === viewport || target === world || !!target.closest('.empty-state');
    if (event.button !== 1 && !(event.button === 0 && (hand || empty))) return;
    if (event.button === 0 && event.shiftKey && !hand) {
        // Shift-drag on empty canvas draws a selection rectangle; plain drag keeps panning.
        const start = toWorld(event), draft = $('#draft');
        let rect = { ...start, w: 0, h: 0 };
        draft.classList.add('marquee');
        beginDrag(viewport, event, (_dx, _dy, e) => {
            rect = Geometry.rectFromPoints(start, toWorld(e)); draft.hidden = false;
            Object.assign(draft.style, { left: `${rect.x}px`, top: `${rect.y}px`, width: `${rect.w}px`, height: `${rect.h}px` });
        }, moved => {
            draft.hidden = true; draft.classList.remove('marquee');
            if (moved) setSelection([...selection, ...Geometry.expandGroups(new Set(Geometry.marquee(rect, elementRecords())), elementRecords())]);
        });
        return;
    }
    viewport.classList.add('panning');
    const initial = { ...workspace.camera };
    beginDrag(viewport, event, (dx, dy) => {
        workspace.camera.x = clampCoordinate(initial.x + dx);
        workspace.camera.y = clampCoordinate(initial.y + dy); renderCamera();
    }, moved => {
        viewport.classList.remove('panning');
        if (moved) changed();
        else if (clearSelectionOnClick && event.button === 0 && empty) setSelection([]);
    });
}
viewport.addEventListener('pointerdown', beginViewportGesture);
function zoomFromWheel(event, delta = event.deltaY) {
    // Wheel events from a zoomed terminal carry coordinates rewritten for xterm; use the real pointer.
    const rect = viewport.getBoundingClientRect(), point = window.TerminalCanvasPointer?.clientPoint(event) ?? { x: event.clientX, y: event.clientY };
    zoom(Math.exp(-delta * .002), { x: point.x - rect.left, y: point.y - rect.top });
}
const WHEEL_GESTURE_GAP = 200, WHEEL_ZOOM_THRESHOLD = 4;
let plainWheelGesture = null, pinchGesture = null, hostPlatform = '';
const PINCH = {};
function wheelPixels(event, delta, page) {
    return delta * (event.deltaMode === 1 ? 40 : event.deltaMode === 2 ? page : 1);
}
// On macOS a trackpad pans the canvas with two fingers and zooms with a pinch, as in Figma, while a
// mouse wheel keeps zooming. WebKit reports both as pixel deltas, so tell them apart by their values:
// a trackpad sends whole pixels, and a mouse wheel sends fixed-point line counts times 40, which are
// fractional, or whole lines (multiples of 40) with acceleration turned off. Horizontal movement only
// comes from a trackpad, or from a tilt wheel or Shift, which pan horizontally too.
function trackpadWheel(event) {
    if (hostPlatform !== 'darwin' || event.deltaMode !== 0) return false;
    if (event.deltaX) return true;
    return Number.isInteger(event.deltaY) && event.deltaY % 40 !== 0;
}
function panFromWheel(event) {
    const cam = workspace.camera;
    cam.x = clampCoordinate(cam.x - wheelPixels(event, event.deltaX, viewport.clientWidth));
    cam.y = clampCoordinate(cam.y - wheelPixels(event, event.deltaY, viewport.clientHeight));
    renderCamera(); changed();
    // Repeated swipes keep panning when the canvas brings the focused terminal under the pointer.
    restartHoverScroll();
}
// While typing in an item that reaches past the viewport, the browser scrolls the viewport itself to show
// the caret, although it is clipped. Pan by that much instead, so the camera stays the only offset.
viewport.addEventListener('scroll', () => {
    const { scrollLeft, scrollTop } = viewport;
    if (!scrollLeft && !scrollTop) return;
    viewport.scrollLeft = viewport.scrollTop = 0;
    if (!ready || focused) return;
    const cam = workspace.camera;
    cam.x = clampCoordinate(cam.x - scrollLeft);
    cam.y = clampCoordinate(cam.y - scrollTop);
    renderCamera(); changed();
});
// The terminal whose output is under the pointer; `ready` once the pointer has stayed there long enough.
// Title bars do not count, so they still pan and their scroll button shows only its own state.
const hoverScroll = { id: null, ready: false, timer: undefined };
const hoverScrollActive = id => scrollPreferences.hover && hoverScroll.ready && hoverScroll.id === id
    && (id === selected || !!sessions.get(id)?.element.classList.contains('focused'));
function renderHoverScroll(id = hoverScroll.id) {
    sessions.get(id)?.element.classList.toggle('hover-scroll', hoverScrollActive(id));
}
function restartHoverScroll() {
    clearTimeout(hoverScroll.timer);
    hoverScroll.ready = false;
    renderHoverScroll();
    if (hoverScroll.id) hoverScroll.timer = setTimeout(() => { hoverScroll.ready = true; renderHoverScroll(); }, scrollPreferences.delay);
}
function trackHoverScroll(target) {
    const id = target?.closest?.('.terminal-body') ? target.closest('.terminal-card')?.dataset.id ?? null : null;
    if (hostPlatform !== 'darwin' || id === hoverScroll.id) return;
    const before = hoverScroll.id;
    hoverScroll.id = id;
    restartHoverScroll(); renderHoverScroll(before);
}
document.addEventListener('pointerover', event => trackHoverScroll(event.target), true);
document.addEventListener('pointerout', event => { if (!event.relatedTarget) trackHoverScroll(null); }, true);
$('#hover-scroll-setting').onclick = () => {
    setSettingsMenu(false);
    scrollPreferences.hover = !scrollPreferences.hover;
    saveScrollPreferences();
    renderHoverScrollSetting(); renderHoverScroll();
    toast(scrollPreferences.hover
        ? `Rest the pointer on the focused terminal for ${scrollPreferences.delay / 1000} s to scroll its output with two fingers.`
        : 'Two-finger scrolling over a terminal pans the canvas unless its scroll button is on or you hold Option.');
};
$('#hover-scroll-delay').onchange = () => {
    const delay = Number($('#hover-scroll-delay').value);
    if (HOVER_SCROLL_DELAYS.includes(delay)) {
        scrollPreferences.delay = delay;
        saveScrollPreferences();
        restartHoverScroll();
    }
    renderHoverScrollSetting();
};
// Hovering changes only trackpad gestures, and never one that is already panning, pinching, or started elsewhere.
function hoverScrollsWheel(event, destination, now) {
    if (!hoverScrollActive(destination.dataset.id)) return false;
    const gesture = plainWheelGesture;
    if (gesture && now >= gesture.time && now - gesture.time < WHEEL_GESTURE_GAP) {
        if (gesture.pan || gesture.destination !== destination) return false;
        if (gesture.scrollback) return true;
    }
    return trackpadWheel(event);
}
function plainWheelDestination(target) {
    // A bundle's tab strip scrolls its own tabs; the rest of its frame acts like a terminal card.
    const control = target.closest('.terminal-card, .canvas-item, .canvas-line')
        || target.closest('.bundle-tab-strip') || target.closest('.bundle-frame')
        || target.closest('.canvas-toolbar, .create-toolbar, .style-toolbar, .minimap, .exit-focus')
        || target.closest('button, input, textarea, select, [contenteditable="true"]');
    if (control) return control;
    // Only known background surfaces count as empty; other UI keeps its native scrolling.
    return target === viewport || target === world || target.closest('.empty-state') ? viewport : target;
}
function canPanFromWheel(destination) {
    return destination === viewport || ['terminal-card', 'bundle-frame'].some(name => destination.classList?.contains(name));
}
function scrollKeptOutput(session, lines) {
    if (session.keptScroll?.generation !== session.generation) {
        session.keptScroll = { generation: session.generation, lines: 0, busy: false };
    }
    const scroll = session.keptScroll;
    // Coalesce wheel events while tmux is handling the previous request.
    scroll.lines = Math.max(-100, Math.min(100, scroll.lines + lines));
    if (scroll.busy) return;
    scroll.busy = true;
    run(async () => {
        try {
            while (scroll.lines && session.generation === scroll.generation
                && session.status === 'running' && sessions.get(session.card.id) === session) {
                const amount = scroll.lines;
                scroll.lines = 0;
                await invoke('scroll-output', { id: session.card.id, lines: amount });
            }
        } finally {
            scroll.busy = false;
        }
    });
}
function routeTerminalWheel(event, destination, now) {
    if (hostPlatform !== 'darwin') return false;
    // The canvas can move a terminal under a still pointer, which not every engine reports.
    trackHoverScroll(event.target);
    if (!destination?.classList?.contains('terminal-card')) return false;
    const session = sessions.get(destination.dataset.id);
    if (!session?.terminal || !session.placeholder.hidden) return false;
    const chosen = session.scrollOutput || event.altKey;
    if (!chosen && !hoverScrollsWheel(event, destination, now)) return false;
    const terminal = session.terminal;
    // An application that requests wheel reports owns its scroll position. Option chooses
    // the wheel destination, so it is omitted from the program's mouse report.
    if (['vt200', 'drag', 'any'].includes(terminal.modes.mouseTrackingMode)) {
        plainWheelGesture = null;
        if (event.altKey) Object.defineProperty(event, 'altKey', { value: false });
        return true;
    }
    const kept = session.kept && session.status === 'running' && !bridge?.remote;
    // Hovering a full-screen program with no output to scroll leaves the canvas pan alone.
    if (!chosen && terminal.buffer.active.type === 'alternate' && !kept) return false;
    event.preventDefault(); event.stopPropagation();
    // An alternate screen has no xterm scrollback. Consume the event to prevent xterm's
    // arrow-key fallback. Kept terminals can scroll the history that tmux owns.
    if (terminal.buffer.active.type === 'alternate' && !kept) {
        plainWheelGesture = null;
        return true;
    }
    const screenHeight = session.element.querySelector('.xterm-screen')?.offsetHeight;
    const rowHeight = screenHeight ? screenHeight / terminal.rows : terminal.options.fontSize;
    const delta = event.deltaMode === 1 ? event.deltaY
        : event.deltaMode === 2 ? event.deltaY * terminal.rows : event.deltaY / rowHeight;
    const previous = plainWheelGesture;
    const carry = previous?.scrollback === session && now >= previous.time && now - previous.time < WHEEL_GESTURE_GAP
        ? previous.delta : 0;
    const total = delta + carry, lines = Math.trunc(total);
    plainWheelGesture = { destination, time: now, delta: total - lines, scrollback: session };
    if (lines) {
        if (kept) scrollKeptOutput(session, lines);
        else terminal.scrollLines(lines);
    }
    return true;
}
window.addEventListener('blur', () => { plainWheelGesture = null; pinchGesture = null; });
// Capture before xterm or the minimap can consume the event. Crossing destinations consumes the
// remainder of the gesture there, so canvas zoom cannot turn into terminal scrolling or vice versa.
// A trackpad pan can start on empty canvas, a terminal card, or a bundle and continues across surfaces,
// including during momentum.
viewport.addEventListener('wheel', event => {
    if (!ready || event.ctrlKey || event.metaKey) { plainWheelGesture = null; return; }
    const destination = plainWheelDestination(event.target);
    const now = event.timeStamp ?? Date.now();
    if (routeTerminalWheel(event, destination, now)) return;
    if (plainWheelGesture?.scrollback) plainWheelGesture = null;
    if (!plainWheelGesture || now - plainWheelGesture.time >= WHEEL_GESTURE_GAP || now < plainWheelGesture.time) {
        plainWheelGesture = { destination, time: now, delta: 0, pan: canPanFromWheel(destination) && trackpadWheel(event) };
    }
    const gesture = plainWheelGesture;
    gesture.time = now;
    // A gesture that moves sideways came from a trackpad after all.
    if (!gesture.pan && event.deltaX && trackpadWheel(event)
        && (gesture.destination === viewport || (gesture.destination === destination && canPanFromWheel(destination)))) {
        gesture.pan = true;
    }
    if (gesture.pan) {
        event.preventDefault(); event.stopPropagation();
        if (focused) setFocus(null);
        panFromWheel(event); return;
    }
    if (focused && gesture.destination !== PINCH) return;
    if (destination !== gesture.destination) {
        event.preventDefault(); event.stopPropagation(); return;
    }
    if (destination !== viewport || !event.deltaY) return;
    event.preventDefault(); event.stopPropagation();
    const delta = wheelPixels(event, event.deltaY, viewport.clientHeight);
    // Ignore tiny direction reversals rather than letting trackpad noise shake the camera.
    if (Math.sign(delta) !== Math.sign(plainWheelGesture.delta)) plainWheelGesture.delta = 0;
    plainWheelGesture.delta += delta;
    if (Math.abs(plainWheelGesture.delta) < WHEEL_ZOOM_THRESHOLD) return;
    zoomFromWheel(event, plainWheelGesture.delta);
    plainWheelGesture.delta = 0;
}, { capture: true, passive: false });
// A trackpad pinch zooms the canvas around the pointer, over terminals and items too. WebKit on macOS
// reports it as gesture events whose `scale` grows from 1 over the gesture (other engines send Ctrl +
// wheel, handled above). While it lasts, and until scrolling pauses after it, plain wheel events are
// consumed, so the fingers' movement cannot also pan the canvas or scroll a terminal.
function holdWheelForPinch(event) {
    plainWheelGesture = { destination: PINCH, time: event.timeStamp ?? Date.now(), delta: 0, pan: false };
}
viewport.addEventListener('gesturestart', event => {
    event.preventDefault();
    pinchGesture = ready && !focused ? { scale: 1 } : null;
    holdWheelForPinch(event);
}, { capture: true, passive: false });
viewport.addEventListener('gesturechange', event => {
    event.preventDefault();
    holdWheelForPinch(event);
    if (!pinchGesture) return;
    if (!ready || focused || !(event.scale > 0)) return;
    const rect = viewport.getBoundingClientRect(), x = event.clientX, y = event.clientY;
    const point = Number.isFinite(x) && Number.isFinite(y) ? { x: x - rect.left, y: y - rect.top } : undefined;
    zoom(event.scale / pinchGesture.scale, point);
    pinchGesture.scale = event.scale;
}, { capture: true, passive: false });
viewport.addEventListener('gestureend', event => {
    event.preventDefault();
    holdWheelForPinch(event);
    pinchGesture = null;
}, { capture: true, passive: false });
// Ctrl/Cmd + wheel scales a terminal's text anywhere in Focus mode, and over the selected terminal on
// the canvas while its output is showing; everywhere else the listener below zooms the canvas. This
// runs while capturing, so xterm neither scrolls nor reports the wheel to the running program.
const WHEEL_NOTCH = 100;
viewport.addEventListener('wheel', event => {
    if (!ready || (!event.ctrlKey && !event.metaKey)) return;
    // In a split view, the pane under the pointer; in Focus, the focused terminal anywhere.
    const under = event.target?.closest?.('.terminal-card')?.dataset.id;
    const id = (split && focused && under) || focused || under;
    const card = findCard(id), s = sessions.get(id);
    if (!card || !s?.terminal || !s.placeholder.hidden || (!focused && id !== selected)) return;
    event.preventDefault(); event.stopPropagation();
    wheelTextSize(event, card, s);
}, { capture: true, passive: false });
// A wheel notch is one pixel. Trackpads send small deltas, so the remainder carries over until the direction changes.
function wheelTextSize(event, card, s) {
    const delta = event.deltaY * (event.deltaMode === 1 ? 40 : event.deltaMode === 2 ? 800 : 1);
    const carried = Math.sign(s.fontWheel || 0) === -Math.sign(delta) ? 0 : s.fontWheel || 0;
    const steps = Math.trunc((carried + delta) / WHEEL_NOTCH);
    s.fontWheel = carried + delta - steps * WHEEL_NOTCH;
    if (steps) setTerminalFontSize(card, terminalFontSize(card) - steps);
}
// Over the dock, Ctrl + scroll sizes the text of the pinned terminal under the pointer, as in Focus,
// and never zooms the page.
$('#dock').addEventListener('wheel', event => {
    if (!event.ctrlKey && !event.metaKey) {
        if (ready) routeTerminalWheel(event, event.target.closest('.terminal-card'), event.timeStamp ?? Date.now());
        return;
    }
    event.preventDefault(); event.stopPropagation();
    const id = event.target?.closest?.('.terminal-card')?.dataset.id, card = findCard(id), s = sessions.get(id);
    if (ready && card && s?.terminal && s.placeholder.hidden) wheelTextSize(event, card, s);
}, { capture: true, passive: false });
viewport.addEventListener('wheel', event => {
    if (!event.ctrlKey && !event.metaKey) return;
    event.preventDefault();
    if (!ready) return;
    zoomFromWheel(event);
}, { passive: false });
async function duplicateTerminal(source, { fromBrowser = false } = {}) {
    if (!ready || duplicateBusy || (canvasMutation && !fromBrowser) || document.querySelector('dialog[open]')) return;
    duplicateBusy = true;
    try {
        if (bridge?.remote) {
            const { id, warning, cwd } = await controlTerminal({ action: 'duplicate', id: source.id });
            if (id) showTerminal(id) && sessions.get(id)?.terminal?.focus();
            else if (warning) {
                openLaunch();
                $('#cwd').value = cwd;
                $('#launch-error').textContent = warning;
                $('#launch-error').hidden = false;
            }
            return;
        }
        const canvas = canvasForCard(source.id);
        const current = () => (fromBrowser ? anyCard(source.id) : findCard(source.id)) === source;
        const result = await invoke('duplicate-directory', source);
        if (!current() || document.querySelector('dialog[open]')) return;
        if (result.warning) {
            if (fromBrowser) return result;
            openLaunch('shell', { fontSize: source.fontSize, claudeAccount: source.claudeAccount, color: source.color, theme: source.theme });
            $('#cwd').value = result.cwd;
            $('#launch-error').textContent = result.warning;
            $('#launch-error').hidden = false;
            return;
        }
        const { card } = await invoke('create-card', { profile: 'shell', titleMode: 'automatic', command: '', cwd: result.cwd, x: clampCoordinate(source.x + 40), y: clampCoordinate(source.y + 40) });
        if (!current() || document.querySelector('dialog[open]')) return;
        if (source.fontSize) card.fontSize = source.fontSize;
        if (source.color) card.color = source.color;
        if (source.theme) card.theme = source.theme;
        if (source.claudeAccount) card.claudeAccount = source.claudeAccount;
        canvas.board.cards.push(card); mount(card, canvas); changed(); refresh();
        if (!fromBrowser) {
            select(card.id);
            if (focused) setFocus(card.id);
        }
        await start(card, undefined, undefined, { type: !fromBrowser });
        return { id: card.id };
    } finally { duplicateBusy = false; }
}
// A program asked for a new terminal with `tc-hook new-terminal`: an agent of any kind, a harness, or
// a script. From inside a terminal (`event.id`), it opens beside that terminal, joined to it by an
// arrow. From outside the canvas (`event.external`), it opens beside the named `event.parent`, or in
// view when there is none. The host validated the request; requests open one at a time, in order.
// Every outcome is reported back as `launch-result`, so the program learns the new card's ID (and the
// parent it actually opened beside, if any) or why nothing opened.
let terminalRequests = Promise.resolve();
let markAppReady;
const appReady = new Promise(resolve => { markAppReady = resolve; });
function requestTerminal(event) {
    const report = outcome => { if (event.request) invoke('launch-result', { request: event.request, ...outcome }).catch(() => {}); };
    terminalRequests = terminalRequests.then(async () => {
        try {
            const { card, parent } = await openRequestedTerminal(event);
            report(parent ? { card: card.id, parent: parent.id } : { card: card.id });
        }
        catch (error) { report({ error: error.message }); toast(error.message); }
    });
}
// Returns the started card and the card it opened beside (null when none), or throws why it could not open.
async function openRequestedTerminal(event) {
    await appReady;
    const parentCanvas = canvasForCard(event.external ? event.parent : event.id);
    await whenBoardIdle();
    if (parentCanvas && parentCanvas !== activeCanvas && !switchCanvas(parentCanvas.id)) throw new Error('Finish the current canvas action, then request the terminal again.');
    if (canvasLocked()) throw new Error('Finish the current canvas action, then request the terminal again.');
    canvasMutation = true;
    try {
        let parent = findCard(event.external ? event.parent : event.id) || null;
        const closed = 'The terminal that asked for a new terminal has closed.';
        if (!event.external && !parent) throw new Error(closed);
        const requester = () => parent?.title || 'A program';
        await whenBoardIdle();
        const size = { w: 660, h: 430 };
        const taken = [...workspace.cards, ...workspace.items.filter(item => item.type !== 'line')].map(boundsOf);
        const spot = parent ? Geometry.placeBeside(parent, size, taken) : Geometry.placeNear(viewportCenterWorld(), size, taken);
        const { card } = await invoke('create-card', { profile: event.profile, title: event.title, ...(event.titleMode ? { titleMode: event.titleMode } : {}), cwd: event.cwd, command: event.command, x: clampCoordinate(spot.x), y: clampCoordinate(spot.y) });
        if (parent && !workspace.cards.includes(parent)) {
            if (!event.external) throw new Error(closed);
            parent = null;
        }
        await whenBoardIdle();
        // A terminal opened beside another signs in to Claude as that terminal does.
        if (event.pointer) { if (event.claudeAccount) card.claudeAccount = event.claudeAccount; }
        else if (parent?.claudeAccount) card.claudeAccount = parent.claudeAccount;
        workspace.cards.push(card); mount(card);
        if (parent && workspaceItemCount() < ITEM_LIMIT) {
            recordHistory();
            const arrow = { id: newId(), type: 'line', start: { id: parent.id }, end: { id: card.id }, arrow: true };
            workspace.items.push(arrow); mountLine(arrow);
        }
        renderLines(); select(card.id); changed(); refresh();
        if (focused) setFocus(card.id);
        else if (!Geometry.intersects(visibleWorld(), card)) centerCard(card);
        toast(`${requester()} opened a new terminal: ${card.title}.`);
        await start(card, undefined, event.request);
        return { card, parent };
    } finally { canvasMutation = false; }
}
// Folder review preserves a duplicate's text size, appearance, and account.
let launchFontSize, launchAccount, launchColor, launchTheme, launchPoint;
function openLaunch(profileId = 'shell', { fontSize, claudeAccount, color, theme, point } = {}) {
    if (!ready || (bridge?.remote && !remoteController()) || canvasMutation || document.querySelector('dialog[open]')) return;
    closeCanvasMenu();
    launchFontSize = fontSize; launchAccount = claudeAccount; launchColor = color; launchTheme = theme; launchPoint = point;
    launchTitleEdited = false;
    const profile = profiles.find(p => p.id === profileId);
    $('#profile').value = profile.id; $('#terminal-title').value = profile.name; $('#command').value = profile.command;
    $('#launch-error').hidden = true; $('#launch-dialog').showModal();
}
/* ---------- Claude accounts ---------- */
// Each account is a separate Claude Code configuration folder the host sets as CLAUDE_CONFIG_DIR
// when the card's shell starts. A card without `claudeAccount` uses the shell's usual sign-in.
// `claudeSignedIn` maps an account to the email it signed in with, for display only, and
// `claudeEndpoints` to its custom endpoint. The host keeps the endpoint's key and reports `hasKey`.
let claudeAccounts = [], claudeSignedIn = {}, claudeEndpoints = {}, accountCard = null, accountBusy = false;
async function loadClaudeAccounts(payload = {}) {
    const result = await invoke('claude-accounts', payload);
    claudeAccounts = Array.isArray(result?.accounts) ? result.accounts.filter(name => typeof name === 'string') : [];
    claudeSignedIn = result?.signedIn && typeof result.signedIn === 'object' ? result.signedIn : {};
    claudeEndpoints = result?.endpoints && typeof result.endpoints === 'object' ? result.endpoints : {};
    return result || {};
}
const NO_ENDPOINT = { url: '', model: '', fastModel: '', contextTokens: '', hasKey: false };
const savedEndpoint = () => ({ ...NO_ENDPOINT, ...claudeEndpoints[$('#account-select').value] });
const endpointFields = () => ({ url: $('#endpoint-url').value.trim(), key: $('#endpoint-key').value.trim(), model: $('#endpoint-model').value.trim(), fastModel: $('#endpoint-fast-model').value.trim(), contextTokens: $('#endpoint-context').value.trim() });
function endpointEdited() {
    const fields = endpointFields(), saved = savedEndpoint();
    return !!$('#account-select').value && (!!fields.key || ['url', 'model', 'fastModel', 'contextTokens'].some(name => fields[name] !== saved[name]));
}
function fillEndpoint() {
    const saved = savedEndpoint();
    $('#account-endpoint').hidden = !$('#account-select').value; $('#account-endpoint').open = !!saved.url;
    $('#endpoint-url').value = saved.url; $('#endpoint-key').value = '';
    $('#endpoint-model').value = saved.model; $('#endpoint-fast-model').value = saved.fastModel;
    $('#endpoint-context').value = saved.contextTokens;
    $('#account-error').hidden = true; renderAccountStatus(); listEndpointModels();
}
// The host asks the endpoint for its models, because the renderer's CSP allows no other server.
// While a list is shown, each model field is a menu; its text input, which holds the value that is
// saved, shows only for a name that is not listed.
const MODEL_FIELDS = [['#endpoint-model', 'Let Claude Code choose'], ['#endpoint-fast-model', 'Same as the model']];
const TYPED_MODEL = 'typed';
let endpointModels = [], modelRequest = 0;
function renderModelChoices() {
    for (const [field, none] of MODEL_FIELDS) {
        const input = $(field), choice = $(`${field}-choice`);
        choice.hidden = !endpointModels.length;
        // Values are indexes, so no model name can be mistaken for one of the other options.
        choice.replaceChildren(accountOption(none, ''), ...endpointModels.map((name, index) => accountOption(name, String(index))), accountOption('Type a name…', TYPED_MODEL));
        const index = endpointModels.indexOf(input.value.trim());
        // A list that arrives while a name is typed leaves the input in place.
        const typing = document.activeElement === input || (input.value.trim() && index < 0);
        choice.value = typing ? TYPED_MODEL : index < 0 ? '' : String(index);
        input.hidden = !choice.hidden && !typing;
    }
}
function showEndpointModels(models, status) {
    endpointModels = models;
    $('#endpoint-models-status').textContent = status;
    renderModelChoices();
}
function listEndpointModels() {
    const request = ++modelRequest, account = $('#account-select').value, { url, key } = endpointFields();
    $('#endpoint-models-refresh').disabled = !account || !url;
    if (!account || !url) { showEndpointModels([], 'Enter an address to list the models it offers.'); return; }
    showEndpointModels([], 'Looking for models…');
    run(async () => {
        let models = [], status;
        try {
            const result = await invoke('endpoint-models', { account, url, ...(key ? { key } : {}) });
            models = Array.isArray(result?.models) ? result.models.filter(name => typeof name === 'string') : [];
            status = !models.length ? 'The endpoint lists no models. Type the name it uses.'
                : models.length === 1 ? 'The endpoint offers 1 model.' : `The endpoint offers ${models.length} models.`;
        } catch (error) { status = `${error.message} You can still type a model name.`; }
        // The dialog closed, or its account, address, or key changed meanwhile.
        if (request !== modelRequest) return;
        const input = $('#endpoint-model'), chosen = input.value.trim();
        // A new address with a single model leaves nothing to choose.
        if (models.length === 1 && !chosen && url !== savedEndpoint().url && document.activeElement !== input) input.value = models[0];
        else if (models.length && chosen && !models.includes(chosen)) status += ` “${chosen}” is not one of them.`;
        showEndpointModels(models, status);
    });
}
for (const [field] of MODEL_FIELDS) {
    $(`${field}-choice`).onchange = event => {
        const input = $(field), value = event.target.value;
        input.hidden = value !== TYPED_MODEL;
        if (value === TYPED_MODEL) input.focus();
        else input.value = value === '' ? '' : endpointModels[Number(value)];
    };
}
function renderAccountStatus() {
    const name = $('#account-select').value, email = name && typeof claudeSignedIn[name] === 'string' ? claudeSignedIn[name] : '';
    const saved = savedEndpoint(), url = name ? endpointFields().url : '';
    $('#account-status').textContent = !name ? 'Uses the sign-in your shell already has.'
        : url ? `Uses the custom endpoint ${url}, so no Claude sign-in is needed.`
        : email ? `Signed in as ${email}.` : 'Not signed in yet. Sign in once with your browser; the sign-in is kept for this account.';
    $('#account-signin').innerHTML = icon('user') + (email ? 'Sign in again' : 'Sign in with browser');
    $('#account-signin').disabled = !name || !!url || accountBusy;
    // The host drops a saved key when the address changes, so it never reaches another server.
    $('#endpoint-key').placeholder = saved.hasKey && url === saved.url ? 'Saved. Leave empty to keep it' : 'Not needed by most local servers';
}
function accountOption(label, value) {
    const option = document.createElement('option'); option.value = value; option.textContent = label;
    return option;
}
function fillAccountSelect(select, value) {
    select.replaceChildren(accountOption('Default (your usual Claude sign-in)', ''));
    const names = [...claudeAccounts];
    if (value && !names.includes(value)) names.push(value);
    for (const name of names) select.append(accountOption(name, name));
    select.value = value || '';
}
// The header icon opens the account dialog; the folder row names the account.
function renderAccount(card) {
    const s = sessions.get(card.id); if (!s) return;
    const button = s.element.querySelector('.card-account');
    button.textContent = `Claude · ${card.claudeAccount || 'Default'}`;
    button.classList.toggle('set', !!card.claudeAccount);
    button.title = `Claude account: ${card.claudeAccount || 'Default'}. Click to change.`;
    button.setAttribute('aria-label', `Claude account: ${card.claudeAccount || 'Default'}`);
    const header = s.element.querySelector('.card-account-icon');
    header.title = `Claude account: ${card.claudeAccount || 'Default'}`;
    header.setAttribute('aria-label', header.title);
    header.classList.toggle('set', !!card.claudeAccount);
}
async function openAccountDialog(card) {
    if (!ready || document.querySelector('dialog[open]')) return;
    try { await loadClaudeAccounts(); } catch (error) { toast(error.message); }
    if (findCard(card.id) !== card || document.querySelector('dialog[open]')) return;
    accountCard = card;
    $('#account-description').textContent = `Choose the Claude Code sign-in “${card.title}” uses.`;
    fillAccountSelect($('#account-select'), card.claudeAccount); fillEndpoint();
    $('#account-name').value = ''; $('#account-error').hidden = true;
    $('#account-dialog').showModal();
}
function addAccount() {
    const name = $('#account-name').value.trim();
    if (!name || accountBusy) return;
    accountBusy = true; $('#account-add').disabled = true; renderAccountStatus();
    run(async () => {
        try {
            const result = await loadClaudeAccounts({ create: name });
            fillAccountSelect($('#account-select'), result.created || name); fillEndpoint();
            $('#account-name').value = ''; $('#account-error').hidden = true;
        } catch (error) {
            $('#account-error').textContent = error.message; $('#account-error').hidden = false;
        } finally { accountBusy = false; $('#account-add').disabled = false; renderAccountStatus(); }
    });
}
$('#account-add').onclick = addAccount;
$('#account-name').addEventListener('keydown', event => { if (event.key === 'Enter') { event.preventDefault(); addAccount(); } });
$('#account-select').onchange = fillEndpoint;
$('#endpoint-url').oninput = () => {
    renderAccountStatus();
    // The list belongs to the address it came from. Leaving the field asks the new one.
    modelRequest++; $('#endpoint-models-refresh').disabled = !endpointFields().url;
    showEndpointModels([], '');
};
$('#endpoint-url').onchange = $('#endpoint-key').onchange = $('#endpoint-models-refresh').onclick = listEndpointModels;
// Saves the dialog's choice on its card, and offers to restart a running terminal, whose shell keeps
// the account it started with. Returns the card, or null when it was closed meanwhile.
function applyAccountChoice({ offerRestart = true } = {}) {
    const card = accountCard, value = $('#account-select').value;
    accountCard = null; $('#account-dialog').close();
    if (!card || findCard(card.id) !== card) return null;
    if ((card.claudeAccount || '') === value) return card;
    if (value) card.claudeAccount = value; else delete card.claudeAccount;
    renderAccount(card); changed();
    const status = sessions.get(card.id)?.status;
    if (status === 'running' && offerRestart) run(() => offerAccountRestart(card));
    else if (['running', 'starting'].includes(status)) accountAppliesLater(card);
    return card;
}
const accountLabel = name => name ? `the Claude account “${name}”` : 'the default Claude sign-in';
function accountAppliesLater(card) {
    toast(`“${card.title}” will use ${accountLabel(card.claudeAccount)} the next time it starts.`);
}
async function offerAccountRestart(card) {
    const { id, claudeAccount } = card;
    if (!await confirmAction('Restart this terminal?', `“${card.title}” needs a restart to use ${accountLabel(claudeAccount)}. Its running shell and child processes will be stopped. Terminal output is not saved.`, 'Restart now', 'Later')) {
        accountAppliesLater(card); return;
    }
    // A browser's choice must reach the desktop first. Saving refreshes its cards, and a layout
    // conflict can undo the choice, so the terminal is stopped only if it still has this account.
    if (bridge.remote) await saveRemoteLayout();
    const current = anyCard(id), s = sessions.get(id);
    if (!current || !s || s.closing || canvasMutation || current.claudeAccount !== claudeAccount) return;
    if (s.status === 'running') await stopTerminal(current);
    // A browser learns that the terminal stopped only later, so it asks the desktop directly.
    if (bridge.remote) await controlTerminal({ action: 'start', id, fresh: false });
    else if (anyCard(id) === current) await start(current);
}
$('#account-form').onsubmit = event => {
    event.preventDefault();
    if (accountBusy) return;
    if (!endpointEdited()) { applyAccountChoice(); return; }
    const card = accountCard, { key, ...fields } = endpointFields();
    accountBusy = true; $('#account-save').disabled = true; $('#account-select').disabled = true; renderAccountStatus();
    run(async () => {
        try {
            await loadClaudeAccounts({ endpoint: { account: $('#account-select').value, ...fields, ...(key ? { key } : {}) } });
            // The dialog may have closed, or opened for another terminal, while the host saved.
            if (accountCard === card && $('#account-dialog').open) applyAccountChoice();
        } catch (error) {
            if (accountCard !== card) throw error;
            $('#account-error').textContent = error.message; $('#account-error').hidden = false;
        } finally { accountBusy = false; $('#account-save').disabled = false; $('#account-select').disabled = false; renderAccountStatus(); }
    });
};
// Browser sign-in, as Claude Code's own `claude auth login` does it, in a terminal beside the card
// that runs as the account: the sign-in lands in that account's folder and stays there.
$('#account-signin').onclick = () => {
    const name = $('#account-select').value;
    if (!name || accountBusy) return;
    const card = applyAccountChoice({ offerRestart: false });
    run(() => openAccountSignIn(card, name));
};
function openAccountSignIn(beside, name) {
    return openCommandTerminal({
        beside, title: `Sign in · ${name}`, command: 'claude auth login', claudeAccount: name, again: 'sign in again',
        notice: `Finish signing in to “${name}” in your browser. Close the sign-in terminal when it is done.`,
    });
}
// Starts a shell terminal that runs `command`, beside `beside` while it is still on the board and
// otherwise near the middle of the view, then shows `notice`.
async function openCommandTerminal({ beside = null, title, command, claudeAccount = '', again, notice }) {
    await whenBoardIdle();
    if (canvasLocked()) throw new Error(`Finish the current canvas action, then ${again}.`);
    canvasMutation = true;
    try {
        const size = { w: 660, h: 430 };
        const taken = [...workspace.cards, ...workspace.items.filter(item => item.type !== 'line')].map(boundsOf);
        const spot = beside && findCard(beside.id) === beside ? Geometry.placeBeside(beside, size, taken) : Geometry.placeNear(viewportCenterWorld(), size, taken);
        const options = { profile: 'shell', title, command, x: clampCoordinate(spot.x), y: clampCoordinate(spot.y) };
        if (bridge.remote) {
            const { id, warning } = await controlTerminal({ action: 'launch', canvasId: canvasExtended ? activeCanvas.id : null, options, claudeAccount: claudeAccount || null });
            showTerminal(id);
            toast(warning || notice);
            return;
        }
        const { card } = await invoke('create-card', options);
        if (claudeAccount) card.claudeAccount = claudeAccount;
        workspace.cards.push(card); mount(card); select(card.id); changed(); refresh();
        if (focused) setFocus(card.id);
        else if (!Geometry.intersects(visibleWorld(), card)) centerCard(card);
        toast(notice);
        await start(card);
    } finally { canvasMutation = false; }
}
$('#account-dialog').addEventListener('close', () => {
    // The event comes with the next frame, when the dialog may already be open again.
    if ($('#account-dialog').open) return;
    accountCard = null; modelRequest++; $('#endpoint-key').value = '';
});
// The agent setup installs the Terminal Canvas skill where AI agents load skills for every session.
// The first launch offers it once; Set up agents in the sidebar offers it again at any time.
const AGENT_STATUS = { current: 'INSTALLED', outdated: 'UPDATE', missing: 'NOT INSTALLED' };
let agentChoices = new Map(), agentBusy = false, agentOffer = false;
function renderAgentTargets(targets) {
    agentChoices = new Map();
    const anyDetected = targets.some(target => target.detected.length);
    const rows = targets.map(target => {
        const row = document.createElement('label'); row.className = 'agent-target';
        const box = document.createElement('input'); box.type = 'checkbox'; box.value = target.id;
        // Preselect what this computer uses and does not have yet; with no agent found, everything.
        box.checked = target.status !== 'current' && (!anyDetected || target.detected.length > 0);
        agentChoices.set(target.id, { box, target });
        const copy = document.createElement('span'); copy.className = 'agent-target-copy';
        const name = document.createElement('span'); name.className = 'agent-target-name';
        const title = document.createElement('span'); title.textContent = target.name;
        const status = document.createElement('span'); status.className = `agent-target-status ${target.status}`; status.textContent = AGENT_STATUS[target.status] || '';
        name.append(title, status);
        const found = document.createElement('span'); found.className = 'agent-target-detail';
        found.textContent = target.detected.length ? `Found on this computer: ${target.detected.join(', ')}.` : 'Not found on this computer yet.';
        const folders = document.createElement('span'); folders.className = 'agent-target-detail';
        target.folders.forEach((folder, index) => {
            const code = document.createElement('code'); code.textContent = folder;
            if (index) folders.append(document.createElement('br'));
            folders.append(code);
        });
        copy.append(name, found, folders); row.append(box, copy);
        return row;
    });
    $('#agent-targets').replaceChildren(...rows);
}
async function openAgentSetup({ offer = false } = {}) {
    if (!ready || agentBusy || document.querySelector('dialog[open]')) return;
    const { targets } = await invoke('agent-setup', {});
    if (document.querySelector('dialog[open]')) return;
    agentOffer = offer;
    renderAgentTargets(targets);
    $('#agent-error').hidden = true; $('#agent-install').disabled = false;
    $('#agent-dialog').showModal();
}
// The footer's gear opens the Settings menu; Escape, a click elsewhere, or choosing an item closes it.
function setSettingsMenu(open) {
    if (open) { setViewMenu(false); closeSidebarMenu(); }
    $('#settings-menu').hidden = !open;
    $('#settings').setAttribute('aria-expanded', String(open));
    if (open) $('#agent-setup').focus();
}
$('#settings').onclick = () => setSettingsMenu($('#settings-menu').hidden);
$('#settings-menu').addEventListener('keydown', event => {
    if (event.key !== 'Escape') return;
    event.preventDefault(); event.stopPropagation();
    setSettingsMenu(false); $('#settings').focus();
});
document.addEventListener('pointerdown', event => {
    if (!$('#settings-menu').hidden && !event.target.closest?.('#settings-menu,#settings')) setSettingsMenu(false);
}, true);
$('#agent-setup').onclick = () => { setSettingsMenu(false); run(() => openAgentSetup()); };
$('#terminal-image-click-setting').onclick = () => {
    singleClickTerminalImages = !singleClickTerminalImages;
    try { window.localStorage.setItem(IMAGE_CLICK_PREFERENCE_KEY, singleClickTerminalImages ? 'click' : 'modifier'); }
    catch { /* A blocked or full store does not prevent changing the gesture. */ }
    renderTerminalImageClickSetting();
    setSettingsMenu(false); $('#settings').focus();
};
// Kept terminals outlive the app (in the host's helper on Windows, in tmux elsewhere). The host
// reports the setting and the cards whose terminals still run; those cards attach again as soon as
// their workspace loads.
let keepEnabled = false;
function showKeep(status) {
    keepEnabled = !!status?.enabled;
    $('#keep-setting').setAttribute('aria-checked', String(keepEnabled));
    $('#keep-state').textContent = keepEnabled ? 'On' : 'Off';
    $('#keep-toggle').setAttribute('aria-pressed', String(keepEnabled));
    $('#keep-toggle-state').textContent = keepEnabled ? 'On' : 'Off';
}
function attachKept(status) {
    showKeep(status);
    if (!keepEnabled || bridge?.remote) return;
    for (const id of status.sessions || []) {
        const s = sessions.get(id);
        if (s?.card && !['running', 'starting'].includes(s.status)) run(() => start(s.card));
    }
}
// The Settings menu item and the footer button both switch it.
async function toggleKeep() {
    const button = $('#keep-toggle');
    if (button.disabled) return;
    button.disabled = true;
    try { showKeep(await invoke('keep-running', { enabled: !keepEnabled })); }
    finally { button.disabled = false; }
    toast(keepEnabled
        ? 'Terminals you start now keep running after you quit, and attach again when you reopen. Stop ends a terminal.'
        : 'Terminals you start now stop when you quit. Terminals already kept running continue until you stop them.');
}
$('#keep-setting').onclick = () => { setSettingsMenu(false); run(toggleKeep); };
$('#keep-toggle').onclick = () => run(toggleKeep);
$('#agent-form').onsubmit = event => {
    event.preventDefault(); if (agentBusy) return;
    const chosen = [...agentChoices.values()].filter(choice => choice.box.checked);
    if (!chosen.length) { $('#agent-dialog').close(); return; }
    agentBusy = true; $('#agent-install').disabled = true;
    run(async () => {
        try {
            await invoke('agent-setup', { install: chosen.map(choice => choice.target.id) });
            agentOffer = false; $('#agent-dialog').close();
            toast(`Terminal Canvas skill installed for ${chosen.map(choice => choice.target.name).join(' and ')}. Agent sessions started from now on can open linked terminals and hand work over.`);
        } catch (error) {
            $('#agent-error').textContent = error.message; $('#agent-error').hidden = false;
        } finally { agentBusy = false; $('#agent-install').disabled = false; }
    });
};
// Closing the first-launch offer without installing declines it, so it is not offered again.
$('#agent-dialog').addEventListener('close', () => {
    if (!agentOffer) return;
    agentOffer = false;
    run(() => invoke('agent-setup', { dismiss: true }));
});
// The tmux setup checks for tmux and installs it with this computer's package manager, in a
// terminal on the canvas where the user follows it and answers its prompts. The first launch
// offers it once, after the agent setup; Settings offers it again at any time.
let tmuxBusy = false, tmuxOffer = false, tmuxPending = false;
function renderTmuxStatus(status) {
    $('#tmux-minimum').textContent = status.minimum;
    const found = status.version ? `tmux ${status.version}` : 'A tmux of unknown version';
    $('#tmux-status').textContent = status.installed ? `tmux ${status.version} is installed: ${status.path}`
        : (status.path ? `${found} is at ${status.path}, but ${status.minimum} or newer is needed.` : 'tmux is not installed.')
            + (status.command ? '' : ` No supported package manager was found. Install tmux ${status.minimum} or newer yourself, then check again here.`);
    $('#tmux-status').classList.toggle('ready', !!status.installed);
    const offer = !status.installed && !!status.command;
    $('#tmux-plan').hidden = !offer; $('#tmux-install').hidden = !offer;
    $('#tmux-command').textContent = status.command || '';
    $('#tmux-manager').textContent = status.manager || '';
    $('#tmux-install').lastChild.textContent = status.path ? 'Update tmux' : 'Install tmux';
    $('#tmux-cancel').textContent = offer ? 'Not now' : 'Close';
}
async function openTmuxSetup({ offer = false } = {}) {
    if (!ready || tmuxBusy || document.querySelector('dialog[open]')) return;
    const status = await invoke('tmux-setup', {});
    if (document.querySelector('dialog[open]')) return;
    tmuxOffer = offer;
    renderTmuxStatus(status);
    $('#tmux-error').hidden = true; $('#tmux-install').disabled = false;
    $('#tmux-dialog').showModal();
}
// The first launch's offer waits for the agent setup's dialog to close.
function offerTmuxSetup() {
    if (!tmuxPending || document.querySelector('dialog[open]')) return;
    tmuxPending = false;
    run(() => openTmuxSetup({ offer: true }));
}
$('#agent-dialog').addEventListener('close', offerTmuxSetup);
$('#tmux-setup').onclick = () => { setSettingsMenu(false); run(() => openTmuxSetup()); };
$('#tmux-form').onsubmit = event => {
    event.preventDefault(); if (tmuxBusy) return;
    tmuxBusy = true; $('#tmux-install').disabled = true;
    run(async () => {
        let command;
        try {
            ({ command } = await invoke('tmux-setup', { install: true }));
            tmuxOffer = false; $('#tmux-dialog').close();
        } catch (error) {
            $('#tmux-error').textContent = error.message; $('#tmux-error').hidden = false;
            return;
        } finally { tmuxBusy = false; $('#tmux-install').disabled = false; }
        await openCommandTerminal({
            title: 'Install tmux', command, again: 'install tmux again from Settings',
            notice: 'tmux is installing in the new terminal. Answer any prompts there; Settings › Install tmux shows when it is ready.',
        });
    });
};
// Closing the first-launch offer without installing declines it, so it is not offered again.
$('#tmux-dialog').addEventListener('close', () => {
    if (!tmuxOffer) return;
    tmuxOffer = false;
    run(() => invoke('tmux-setup', { dismiss: true }));
});
$('#profile').onchange = () => { const p = profiles.find(p => p.id === $('#profile').value); if (!launchTitleEdited) $('#terminal-title').value = p.name; $('#command').value = p.command; };
$('#browse-folder').onclick = () => run(async () => { const result = await invoke('pick-folder', { cwd: $('#cwd').value.trim() }); if (result.path) $('#cwd').value = result.path; });
$('#launch-form').onsubmit = event => {
    event.preventDefault(); if (formBusy) return;
    formBusy = true; $('#launch-submit').disabled = true;
    run(async () => {
        try {
            const { x, y, z } = workspace.camera;
            const count = workspace.cards.length;
            const point = launchPoint || { x: Math.round((60 - x) / z + (count % 4) * 35), y: Math.round((40 - y) / z + (count % 4) * 35) };
            const title = $('#terminal-title').value.trim();
            const options = { profile: $('#profile').value, title, titleMode: launchTitleEdited && title ? 'manual' : 'automatic', cwd: $('#cwd').value.trim(), command: $('#command').value.trim(), ...point };
            if (bridge.remote) {
                const { id, warning } = await controlTerminal({ action: 'launch', canvasId: canvasExtended ? activeCanvas.id : null, options: {
                    ...options, x: clampCoordinate(point.x), y: clampCoordinate(point.y)
                } });
                $('#launch-dialog').close();
                if (showTerminal(id) && sessions.get(id).status === 'running') sessions.get(id).terminal?.focus();
                if (warning) toast(warning);
                return;
            }
            const result = await invoke('create-card', options);
            if (launchFontSize) result.card.fontSize = launchFontSize;
            if (launchColor) result.card.color = launchColor;
            if (launchTheme) result.card.theme = launchTheme;
            if (launchAccount) result.card.claudeAccount = launchAccount;
            workspace.cards.push(result.card); mount(result.card); select(result.card.id); changed(); refresh();
            $('#launch-dialog').close();
            if (focused) setFocus(result.card.id);
            await start(result.card);
        } catch (error) {
            $('#launch-error').textContent = error.message; $('#launch-error').hidden = false;
            throw error;
        } finally { formBusy = false; $('#launch-submit').disabled = false; }
    });
};

async function runRemoteTerminalRequest(event) {
    // Claim once in the host so a queued action cannot run after revocation or a workspace change.
    const id = event.requestId;
    try { await invoke('remote-terminal-reply', { id }); }
    catch { return; }
    let result;
    try {
        if (event.titleEpoch !== titleEpoch) throw new Error('The workspace changed. Try again from the current canvas.');
        if (canvasLocked()) throw new Error('Finish the current action on the desktop, then try again.');
        canvasMutation = true;
        try {
            const command = event.command;
            if (command.action === 'layout') {
                result = await applyBrowserLayout(command, event.titleEpoch);
            } else if (command.action === 'workspace-action') {
                result = await runBrowserWorkspaceAction(command);
            } else if (command.action === 'new-workspace' || command.action === 'open-workspace') {
                if (allEditors().some(isUnsaved)) throw new Error('A file on the desktop has unsaved changes. Save or close it there, then try again.');
                result = command.action === 'new-workspace' ? await invoke('new')
                    : await invoke('remote-workspace-open', { epoch: event.titleEpoch, workspace: command.workspace });
                loadWorkspace(result.workspace, result.titleEpoch); changed(); attachKept(result.keepRunning);
            } else if (command.action === 'launch') {
                const canvas = canvasExtended ? canvasStates.find(canvas => canvas.id === command.canvasId)
                    : command.canvasId === null ? activeCanvas : null;
                if (!canvas) throw new Error('This canvas changed. Choose a canvas and try again.');
                const { card } = await invoke('create-card', command.options);
                if (event.titleEpoch !== titleEpoch || !canvasStates.includes(canvas)) throw new Error('The workspace changed. Try again from the current canvas.');
                if (command.claudeAccount) card.claudeAccount = command.claudeAccount;
                canvas.board.cards.push(card); mount(card, canvas); refresh(); changed();
                result = { id: card.id };
                try { await start(card, undefined, undefined, { type: false }); }
                catch (error) { result.warning = error.message; }
            } else {
                const card = anyCard(command.id);
                if (!card) throw new Error('This terminal is no longer on the canvas.');
                if (command.action === 'start') await start(card, command.fresh ? 'fresh' : undefined, undefined, { type: false });
                if (command.action === 'stop') await stopTerminal(card);
                if (command.action === 'rename') await renameTerminal(card, command.mode, command.title);
                if (command.action === 'close') {
                    await closeTerminal(card);
                    clearTimeout(autosaveTimer);
                    await invoke('autosave', workspace);
                }
                result = command.action === 'duplicate' ? await duplicateTerminal(card, { fromBrowser: true }) : { ok: true };
            }
        } finally { canvasMutation = false; }
    } catch (error) { result = { error: error.message }; }
    await invoke('remote-terminal-reply', { id, result });
}

async function runBrowserWorkspaceAction({ name, payload = {} }) {
    payload ||= {};
    if (name === 'unused-images' || name === 'delete-unused-images') {
        if (imageImports) throw new Error('Wait for images to finish importing on the desktop, then try again.');
        payload.keep = [...new Set([...referencedImages(), ...(Array.isArray(payload.keep) ? payload.keep : [])])];
    }
    if (name !== 'pointer-configure') return invoke(name, payload);
    const result = await invoke(name, { ...payload, workspace: workspaceSnapshot() });
    if (typeof payload.paused === 'boolean') setHooksPaused(payload.paused);
    else {
        const item = anyPointerItem(payload.id);
        if (item && payload.hook) item.hook = payload.hook;
        else if (item) delete item.hook;
        pointerStates.delete(payload.id);
    }
    renderLines(); renderPointerControls(); changed();
    return result;
}

function loadWorkspace(board, epoch) {
    titleEpoch = epoch;
    $('#title-dialog').close(); titleCard = null;
    pointerStates.clear();
    clearTimeout(autosaveTimer);
    if (editing) document.activeElement?.blur();
    workspace = board;
    workspace.items = Array.isArray(board.items) ? board.items : [];
    // The browser preview stores unvalidated layouts, which may still use format 2's single group.
    for (const e of [...workspace.cards, ...workspace.items]) {
        if (e.group && !e.groups) e.groups = [e.group];
        delete e.group;
    }
    for (const id of sessions.keys()) dispose(id);
    for (const id of [...itemViews.keys()]) disposeItem(id);
    for (const id of [...editorFiles.keys()]) forgetEditor(id);
    explorers.clear();
    websitePages.clear(); emptyTabs.clear();
    topCardZIndex = 0;
    selected = null; focused = null; selection = new Set(); $('#workspace-name').value = board.name;
    canvasExtended = Array.isArray(board.canvases) && board.canvases.length > 0;
    const cards = new Map(board.cards.map(card => [card.id, card])), items = new Map(board.items.map(item => [item.id, item]));
    canvasStates = canvasExtended ? board.canvases.map(canvas => canvasState({ ...canvas,
        cards: canvas.cardIds.map(id => cards.get(id)), items: canvas.itemIds.map(id => items.get(id)) }))
        : [canvasState({ camera: board.camera, cards: board.cards, items: board.items })];
    const ids = canvasStates.map(canvas => canvas.id);
    const current = canvasStates.find(canvas => canvas.id === board.activeCanvas) || canvasStates[0];
    canvasPaneTree = retainCanvasPanes(canvasPaneTreeFromFile(board.canvasLayout, ids), ids, current.id);
    locations = canvasExtended ? Locations.validLocations(board.locations, locationCanvases()) : [];
    locationReturn = null;
    setWorkspaceTerminalTheme(board.terminalTheme);
    setWorkspaceCustomTheme(board.customTheme);
    setHooksPaused(!!board.hooksPaused);
    for (const canvas of canvasStates) {
        activeCanvas = canvas; workspace = canvas.board; workspace.name = board.name;
        for (const card of workspace.cards) mount(card);
        workspace.items.forEach(mountItem);
    }
    revealCanvas(current, { restoreKeyboard: false });
}

// Keep terminal metadata and each client's navigation out of layout conflict checks.
function layoutKey(board) {
    const layout = {
        name: board.name, terminalTheme: board.terminalTheme || 'current', customTheme: board.customTheme || null,
        cards: board.cards.map(({ id, x, y, w, h, groups, color, fontSize, theme, claudeAccount }) => ({ id, x, y, w, h, groups, color, fontSize, theme, claudeAccount })),
        items: board.items.map(({ hook, ...item }) => (item.editor ? { ...item, editor: true } : item.explorer ? { ...item, explorer: true } : item)),
        canvases: board.canvases?.map(({ id, name, cardIds, itemIds, bundles, folderBundles }) => ({ id, name, cardIds, itemIds, bundles, folderBundles }))
    };
    return JSON.stringify(layout, (_, value) => value && typeof value === 'object' && !Array.isArray(value)
        ? Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]])) : value);
}
async function layoutDigest(key) {
    const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key));
    return [...new Uint8Array(bytes)].map(byte => byte.toString(16).padStart(2, '0')).join('');
}
let remoteLayoutBase, remoteLayoutSave, pendingRemoteWorkspace;
async function applyBrowserLayout(command, epoch) {
    const current = workspaceSnapshot();
    const key = layoutKey(current);
    if (command.base !== await layoutDigest(key) || layoutKey(workspaceSnapshot()) !== key || editing || activeDrags) {
        return { workspace: workspaceSnapshot(), titleEpoch: epoch, warning: 'The desktop changed the workspace first. Review its changes and try your edit again.' };
    }
    const board = command.workspace;
    if (unsavedWithout(Array.isArray(board.items) ? board.items : []).length) {
        return { workspace: workspaceSnapshot(), titleEpoch: epoch, warning: 'A file on the desktop has unsaved changes. Save or close it there before removing its card.' };
    }
    board.camera = current.camera;
    if (Array.isArray(board.canvases) && board.canvases.length) {
        for (const [index, canvas] of board.canvases.entries()) {
            const previous = current.canvases?.find(definition => definition.id === canvas.id);
            canvas.camera = previous?.camera || (!current.canvases && index === 0 ? current.camera : { x: 48, y: 48, z: 1 });
            canvas.selected = canvas.cardIds?.includes(previous?.selected) || canvas.itemIds?.includes(previous?.selected) ? previous.selected : undefined;
            canvas.focused = canvas.cardIds?.includes(previous?.focused) ? previous.focused : undefined;
            canvas.split = previous?.split && previous.split.cardIds.every(id => canvas.cardIds?.includes(id)) ? previous.split : undefined;
            // Bundles are shared layout; a terminal the browser bundled leaves this desktop's dock.
            const bundled = new Set(Geometry.validBundles(canvas.bundles, canvas.cardIds || []).concat(canvas.folderBundles || []).flatMap(bundleMembers));
            const cardIds = (canvas.cardIds || []).filter(id => !bundled.has(id));
            const items = (board.items || []).filter(item => pinsAsItem(item) && canvas.itemIds?.includes(item.id) && !bundled.has(item.id)).map(item => item.id);
            const whole = pruneCanvasDock(previous?.websiteDock || previous?.dock, [...cardIds, ...items]);
            Object.assign(canvas, { dock: null, websiteDock: null }, docksForFile(whole, cardIds));
        }
        board.activeCanvas = board.canvases.some(canvas => canvas.id === current.activeCanvas) ? current.activeCanvas : board.canvases[0].id;
    }
    // Location slots, like cameras, are this desktop's navigation; a browser's edit never changes them.
    board.locations = current.locations;
    const ids = Array.isArray(board.canvases) ? board.canvases.map(canvas => canvas.id) : [];
    board.canvasLayout = canvasPaneTreeForFile(retainCanvasPanes(
        canvasPaneTreeFromFile(current.canvasLayout, current.canvases?.map(canvas => canvas.id) || []),
        ids, board.activeCanvas)) || undefined;
    const result = await invoke('remote-layout-save', { workspace: board, epoch });
    if (epoch === titleEpoch) {
        clearTimeout(autosaveTimer);
        remoteWorkspace(result.workspace, result.titleEpoch);
        $('#save-state').lastChild.textContent = result.warning ? 'Save failed' : 'Saved locally';
    }
    return result;
}
function receiveRemoteWorkspace(board, epoch) {
    if (epoch === titleEpoch && remoteController() && (remoteLayoutSave || activeDrags || editing || layoutKey(workspaceSnapshot()) !== remoteLayoutBase)) {
        pendingRemoteWorkspace = { board, epoch };
        return;
    }
    pendingRemoteWorkspace = null;
    remoteLayoutBase = layoutKey(board);
    remoteWorkspace(board, epoch);
}
async function saveRemoteLayout() {
    if (!remoteController() || activeDrags || editing) return;
    if (remoteLayoutSave) return remoteLayoutSave;
    const workspace = workspaceSnapshot(), epoch = titleEpoch;
    if (layoutKey(workspace) === remoteLayoutBase) {
        if (pendingRemoteWorkspace) receiveRemoteWorkspace(pendingRemoteWorkspace.board, pendingRemoteWorkspace.epoch);
        return;
    }
    const base = remoteLayoutBase;
    remoteLayoutSave = (async () => {
        $('#save-state').lastChild.textContent = 'Saving…';
        try {
            const command = { action: 'layout', base: await layoutDigest(base), workspace };
            const result = await invoke('remote-terminal', { epoch, command });
            if (titleEpoch === epoch) {
                pendingRemoteWorkspace = null;
                remoteLayoutBase = layoutKey(result.workspace);
                remoteWorkspace(result.workspace, result.titleEpoch);
                $('#save-state').lastChild.textContent = 'Saved on desktop';
            }
            if (result.warning) toast(result.warning);
        } catch (error) {
            $('#save-state').lastChild.textContent = 'Changes unsaved';
            throw error;
        }
    })();
    try { await remoteLayoutSave; }
    finally { remoteLayoutSave = null; }
}

// Update layout without recreating terminal emulators or sharing focus and selection.
function remoteWorkspace(board, epoch) {
    titleEpoch = epoch;
    rememberCanvas();
    const previousCanvas = activeCanvas;
    const typing = allEditors().find(item => editorFiles.get(item.id)?.code?.hasFocus());
    const present = new Set(board.cards.map(card => card.id));
    for (const id of sessions.keys()) if (!present.has(id)) dispose(id);
    const cards = new Map(board.cards.map(card => {
        const previous = sessions.get(card.id)?.card;
        if (!previous) return [card.id, card];
        for (const key of Object.keys(previous)) delete previous[key];
        Object.assign(previous, card);
        return [card.id, previous];
    }));
    const previousItems = new Map(canvasStates.flatMap(canvas => canvas.board.items).map(item => [item.id, item]));
    const items = new Map(board.items.map(item => {
        const previous = previousItems.get(item.id);
        if (!previous || previous === item) return [item.id, item];
        for (const key of Object.keys(previous)) delete previous[key];
        return [item.id, Object.assign(previous, item)];
    }));
    for (const id of [...itemViews.keys()]) disposeItem(id);
    const wasExtended = canvasExtended;
    canvasExtended = Array.isArray(board.canvases) && board.canvases.length > 0;
    const definitions = canvasExtended ? board.canvases : [{ id: canvasStates[0].id, name: 'Canvas 1', camera: board.camera,
        cardIds: board.cards.map(card => card.id), itemIds: board.items.map(item => item.id) }];
    canvasStates = definitions.map((definition, index) => {
        // Desktop owns membership and geometry; browser navigation remains local to each canvas.
        const canvas = canvasStates.find(canvas => canvas.id === definition.id)
            || (!wasExtended && index === 0 ? canvasStates[0] : canvasState(definition));
        canvas.id = definition.id; canvas.name = definition.name;
        Object.assign(canvas.board, { name: board.name, cards: definition.cardIds.map(id => cards.get(id)),
            items: definition.itemIds.map(id => items.get(id)) });
        const ids = new Set([...canvas.board.cards, ...canvas.board.items].map(item => item.id));
        canvas.selection = new Set([...canvas.selection].filter(id => ids.has(id)));
        if (!ids.has(canvas.selected)) canvas.selected = null;
        if (![...canvas.board.cards, ...canvas.board.items.filter(isWebsite)].some(e => e.id === canvas.focused)) canvas.focused = null;
        canvas.split = canvas.focused ? validSplit(canvas.split, canvas.board.cards) : null;
        // Bundles are shared layout, the dock this client's own view: a bundled terminal leaves the dock.
        const bundles = boardBundles(bundlesFromFile(definition.bundles, definition.folderBundles), canvas.board.cards, null, canvas.board.items);
        const bundled = new Set(bundles.flatMap(bundleMembers));
        canvas.dock = pruneCanvasDock(canvas.dock, dockable(canvas.board).map(card => card.id).filter(id => !bundled.has(id)));
        canvas.bundles = bundles;
        return canvas;
    });
    // Location slots stay this client's own, losing those on canvases the desktop deleted.
    pruneLocations();
    setWorkspaceTerminalTheme(board.terminalTheme);
    setWorkspaceCustomTheme(board.customTheme);
    setHooksPaused(!!board.hooksPaused);
    for (const canvas of canvasStates) {
        activeCanvas = canvas; workspace = canvas.board;
        for (const card of workspace.cards) {
            const s = sessions.get(card.id);
            if (!s) mount(card);
            else {
                s.canvas = canvas;
                if (s.terminal) s.terminal.options.fontSize = terminalFontSize(card);
                renderCardGeometry(card); recoveryInfo(card); renderAccount(card); renderTerminalAppearance(card);
                s.element.querySelector('.card-title').textContent = card.title;
                s.element.querySelector('.card-title').setAttribute('aria-label', `Rename terminal: ${card.title}`);
            }
        }
        workspace.items.forEach(mountItem);
    }
    $('#workspace-name').value = board.name;
    const current = canvasStates.find(canvas => canvas.id === previousCanvas.id)
        || canvasStates.find(canvas => canvas.id === board.activeCanvas) || canvasStates[0];
    canvasPaneTree = retainCanvasPanes(canvasPaneTree, canvasStates.map(canvas => canvas.id), current.id);
    forgetClosedEditors();
    forgetClosedExplorers();
    revealCanvas(current, { restoreKeyboard: false });
    if (typing) editorFiles.get(typing.id)?.code?.focus();
    refresh();
}

function remoteTerminals(terminals) {
    for (const terminal of terminals) {
        const s = sessions.get(terminal.id), card = anyCard(terminal.id);
        if (!s || !card) continue;
        if (s.remoteGeneration !== terminal.generation) {
            s.generation++;
            if (terminal.running) {
                s.terminal?.reset();
                clearCanvasActivity(s.canvas);
            }
        }
        s.remoteGeneration = terminal.generation;
        s.terminal?.resize(terminal.cols, terminal.rows);
        // Keep desktop columns even when Focus view or a narrower browser would propose another size.
        const screen = s.element.querySelector('.terminal-body .xterm');
        if (screen) screen.style.width = `${Math.ceil(terminal.cols * terminalFontSize(card) * 0.61)}px`;
        if (terminal.running) setStatus(card, 'running');
        else if (s.status === 'running') {
            s.terminal?.writeln('\r\n\x1b[90m[Terminal stopped]\x1b[0m');
            setStatus(card, 'exited');
        }
    }
}
async function canReplace() {
    if (canvasMutation || boardBusy() || imageImports || formBusy || duplicateBusy) return false;
    if (canvasStates.length === 1 && !workspace.cards.length && !workspace.items.length) return true;
    return await confirmAction('Replace this workspace?', keepEnabled ? 'Save a workspace file first if you want to keep this layout. Kept terminals keep running and attach again when you reopen this workspace; others stop.' : 'Save a workspace file first if you want to keep this layout. Running terminals will stop; their output will not be saved.', 'Replace workspace')
        && releaseEditors(allEditors());
}
async function save() {
    workspace.name = $('#workspace-name').value.trim() || 'Untitled workspace';
    if (bridge.remote) { if (remoteController()) await downloadWorkspace(false); return; }
    const result = await invoke('save', workspace); if (!result.canceled) toast('Workspace saved. Restoring it will not rerun commands.');
}
$('#save').onclick = () => run(save);
$('#open-workspace').onclick = () => run(async () => {
    if (bridge.remote) {
        if (!remoteController() || boardBusy()) return;
        const file = await chooseBrowserFile('.terminalcanvas,.json');
        if (!file || !await canReplace()) return;
        if (file.size > 64 * 1024 * 1024) throw new Error('Workspace files must be smaller than 64 MB.');
        await controlTerminal({ action: 'open-workspace', workspace: JSON.parse(await file.text()) });
        return;
    }
    if (!await canReplace()) return;
    const result = await invoke('open');
    if (result.workspace) { loadWorkspace(result.workspace, result.titleEpoch); changed(); toast('Workspace restored. Start each terminal when you are ready.'); attachKept(result.keepRunning); }
});
$('#new-workspace').onclick = () => run(async () => {
    if (!await canReplace()) return;
    if (bridge.remote) { await controlTerminal({ action: 'new-workspace' }); return; }
    const result = await invoke('new'); loadWorkspace(result.workspace, result.titleEpoch); changed();
});
$('#workspace-name').oninput = () => { if (!boardBusy()) { workspace.name = $('#workspace-name').value.trim() || 'Untitled workspace'; renderWorkspaceName(); changed(); } };
$('#canvas-add').onclick = () => createCanvas();
$('#canvas-rename').onclick = renameCanvas;
$('#canvas-earlier').onclick = () => reorderCanvas(-1);
$('#canvas-later').onclick = () => reorderCanvas(1);
$('#canvas-delete').onclick = () => run(deleteCanvas);
$('#terminal-stack').onclick = stackSelectedTerminals;
$('#terminal-bundle').onclick = bundleSelectedTerminals;
bindCanvasPanes();
document.addEventListener('focusin', event => {
    if (activeCanvas && !canvasNavigationControl(event.target)) activeCanvas.typing = !!event.target.closest('.xterm');
});
$('#canvas-form').onsubmit = event => {
    event.preventDefault();
    const name = $('#canvas-name').value.trim() || 'Untitled canvas';
    if (name.length > 100 || /[\x00-\x1f]/.test(name)) return toast('Invalid canvas name.');
    activeCanvas.name = name; canvasExtended = true;
    $('#canvas-dialog').close(); renderCanvases(); changed();
};
$('#location-form').onsubmit = event => { event.preventDefault(); submitLocationName(); };
$('#search').oninput = () => { if (ready) renderOutline(); };
$('#add-terminal').onclick = $('#empty-add').onclick = $('#sidebar-new-terminal').onclick = () => openLaunch();
// Arrange lays out every terminal on this canvas (the Arrange button), or only the selected terminals,
// notes, text, shapes, and images (F). Connectors between two arranged elements set the flow. Lines and
// frames never move. The arranged elements move below any other note, shape, text, image, or (for a
// selection) terminal they would cover; frames may sit behind them.
const ARRANGED_ITEMS = new Set(['note', 'text', 'shape', 'image']);
function arrange(only = null) {
    if (!ready || boardBusy()) return; setFocus(null);
    // Pinned terminals stay in the dock; their outlines are obstacles like any other element. A bundle
    // is arranged as one card, by its first terminal, and links to any of its terminals are its links.
    const unit = id => { const bundle = bundleOf(id); return bundle ? bundleMembers(bundle)[0] : id; };
    const chosen = (only ? [...workspace.cards, ...workspace.items].filter(e => only.has(e.id) && (findCard(e.id) || ARRANGED_ITEMS.has(e.type)))
        : workspace.cards).filter(e => !isPinned(e.id));
    const moving = [...new Set(chosen.map(e => unit(e.id)))].map(findElement);
    if (!moving.length) return;
    const ids = withBundles(moving.map(e => e.id));
    const links = workspace.items.filter(item => item.type === 'line' && ids.has(item.start.id) && ids.has(item.end.id))
        .map(line => ({ from: unit(line.start.id), to: unit(line.end.id) }));
    const obstacles = [...workspace.cards, ...workspace.items]
        .filter(e => !ids.has(e.id) && (findCard(e.id) || ARRANGED_ITEMS.has(e.type))).map(boundsOf);
    const placed = Geometry.arrangeCards(moving, links, obstacles);
    recordChange(() => placed.forEach(({ id, x, y }) => {
        for (const key of [...withBundles([id])]) {
            const element = findElement(key);
            element.x = clampCoordinate(x); element.y = clampCoordinate(y);
            if (findCard(key)) renderCardGeometry(element); else renderItem(element);
        }
    }));
    renderLines(); renderSelectionBox(); renderMinimap();
    if (only) revealBounds(Geometry.unionBounds(moving.map(boundsOf)));
    else fitCanvas();
}
$('#arrange').onclick = () => arrange();
$('#focus-toggle').onclick = toggleFocus;
$('#exit-focus').onclick = () => setFocus(null);
$('#fit').onclick = () => { if (ready) fitCanvas(); };
$('#zoom-in').onclick = () => { if (ready) zoom(1.15); };
$('#undo').onclick = undo;
$('#redo').onclick = redo;
$('#zoom-out').onclick = () => { if (ready) zoom(1 / 1.15); };
$('#zoom-reset').onclick = () => { if (ready) zoom(1 / workspace.camera.z); };
function chooseBrowserFile(accept) {
    return new Promise(resolve => {
        const input = document.createElement('input');
        input.type = 'file'; input.accept = accept; input.hidden = true;
        const finish = file => { input.remove(); resolve(file); };
        input.onchange = () => finish(input.files[0]);
        input.oncancel = () => finish(null);
        document.body.append(input); input.click();
    });
}
async function downloadWorkspace(portable) {
    await saveRemoteLayout();
    const { name, text, missing } = await invoke('workspace-copy', { portable });
    const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url; link.download = name;
    document.body.append(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
    if (missing) toast(`Downloaded the workspace. ${missing} image${missing === 1 ? ' was' : 's were'} unavailable.`);
}
function setTool(name) {
    if (editing) document.activeElement?.blur();
    activeTool = name; hand = name === 'hand';
    viewport.classList.toggle('hand', hand);
    viewport.classList.toggle('creating', CREATION_TOOLS.includes(name));
    document.querySelectorAll('[data-tool]').forEach(button => {
        button.classList.toggle('active', button.dataset.tool === name);
        button.setAttribute('aria-pressed', String(button.dataset.tool === name));
    });
}
document.querySelectorAll('[data-tool]').forEach(button => button.onclick = () => { if (ready) setTool(button.dataset.tool); });
document.querySelectorAll('#style-toolbar [data-color]').forEach(button => button.onclick = () => { if (ready) setItemColor(button.dataset.color); });
document.querySelectorAll('[data-font-size]').forEach(button => button.onclick = () => { if (ready) setItemFontSize(button.dataset.fontSize); });
$('#image-tool').onclick = () => run(async () => {
    if (bridge.remote) {
        if (!remoteController() || boardBusy()) return;
        const file = await chooseBrowserFile('image/png,image/jpeg,image/gif,image/webp');
        if (file) await importImageFiles([file], viewportCenterWorld());
        return;
    }
    if (!ready || focused) return;
    await importing(async () => {
        const result = await invoke('pick-image');
        if (result.asset) await placeImage(result.asset, viewportCenterWorld());
    });
});
$('#clean-images').onclick = () => run(async () => { if (ready) await cleanUpImages(); });
$('#export-workspace').onclick = () => run(async () => {
    if (!ready) return;
    workspace.name = $('#workspace-name').value.trim() || 'Untitled workspace';
    if (bridge.remote) { if (remoteController()) await downloadWorkspace(true); return; }
    const result = await invoke('export', workspace);
    if (result.canceled) return;
    const images = `${result.images} image${result.images === 1 ? '' : 's'}`;
    toast(result.missing ? `Portable copy exported with ${images}. ${result.missing} missing image${result.missing === 1 ? ' was' : 's were'} not included.` : `Portable copy exported${result.images ? ` with ${images} embedded` : ''}.`);
});
document.addEventListener('paste', event => {
    if (!ready || focused || document.querySelector('dialog[open]') || event.target?.closest?.('input,textarea,.xterm')) return;
    if (pasteFromClipboard(event.clipboardData)) event.preventDefault();
});
viewport.addEventListener('dragover', event => {
    if (!ready || focused || ![...(event.dataTransfer?.types || [])].includes('Files')) return;
    event.preventDefault(); event.dataTransfer.dropEffect = 'copy';
});
viewport.addEventListener('drop', event => {
    if (!ready || focused || !event.dataTransfer?.files?.length) return;
    event.preventDefault();
    const point = toWorld(event);
    run(async () => { if (!await importImageFiles(event.dataTransfer.files, point)) toast('Drop PNG, JPEG, GIF, or WebP images.'); });
});
document.querySelectorAll('[data-close]').forEach(button => button.onclick = () => button.closest('dialog').close());
function info(title, body) { $('#info-title').textContent = title; $('#info-content').innerHTML = body; $('#info-dialog').showModal(); }
$('#help').onclick = () => info('A workspace that moves with you.', '<p class="info-copy">Launch a terminal for each task or AI agent. Drag its header to move it, pull the bottom-right corner to resize, and use Focus for uninterrupted work.</p><div class="help-grid"><span>New terminal</span><kbd>Ctrl Shift N</kbd><span>New / rename / delete canvas</span><kbd>Ctrl Shift K / R / Delete</kbd><span>Previous / next canvas</span><kbd>Ctrl Shift PageUp / PageDown</kbd><span>Save the view to a location slot / jump to it, also while typing (again to go back; View lists them)</span><kbd>Ctrl Shift 1–9 / Ctrl 1–9</kbd><span>Reorder current canvas</span><kbd>Ctrl Alt Shift PageUp / PageDown</kbd><span>Duplicate selected terminal (fresh shell)</span><kbd>Ctrl Shift D</kbd><span>Open workspace (outside a terminal)</span><kbd>Ctrl O</kbd><span>Add a website</span><kbd>Globe in the Add to canvas toolbar</kbd><span>Open a file in an editor card</span><kbd>Brackets in the Add to canvas toolbar or a terminal&rsquo;s folder row</kbd><span>Browse a folder and see what changed</span><kbd>Folder in the Add to canvas toolbar or a terminal&rsquo;s folder row</kbd><span>Open a file path or link a terminal printed</span><kbd>Click it (see Settings)</kbd><span>Save / find and replace / undo in the file you are editing</span><kbd>Ctrl S / F / Z</kbd><span>Inspect the selected website</span><kbd>F12</kbd><span>New / close / next / previous tab in the selected website</span><kbd>Ctrl T / W / Tab / Shift Tab</kbd><span>Toggle focused terminal</span><kbd>Ctrl Shift F</kbd><span>Split view of 2 to 4 selected terminals / resize panes</span><kbd>Ctrl Shift F / drag or arrow keys on a divider</kbd><span>Pin a terminal beside the canvas / arrange the dock</span><kbd>Pin button / drag a header onto a pane edge</kbd><span>Hide / show sidebar</span><kbd>Ctrl/Cmd Shift B</kbd><span>Hide / show top bar (header and canvas tabs)</span><kbd>Ctrl/Cmd Shift H</kbd><span>Hide / show terminal title bars (hover a card&rsquo;s top edge to reach a hidden one)</span><kbd>Ctrl/Cmd Shift T</kbd><span>Move / hide the Add to canvas toolbar (View shows it again)</span><kbd>Drag the grip on its tab / its &times; button</kbd><span>Restore hidden bars / switch canvases</span><kbd>View in the footer</kbd><span>Search the terminals on every canvas</span><kbd>/</kbd><span>Find a terminal on this canvas (Command on macOS)</span><kbd>Ctrl Shift P</kbd><span>Choose / reveal / cancel in the switcher</span><kbd>↑ ↓ / Enter / Esc</kbd><span>Move to the nearest terminal in a direction, also while typing</span><kbd>Ctrl Alt Shift + arrow keys</kbd><span>Type in the selected terminal or file / back to the canvas</span><kbd>Enter / Ctrl Shift E</kbd><span>Copy selected terminal text</span><kbd>Ctrl C / Ctrl Shift C</kbd><span>Paste terminal text</span><kbd>Ctrl V / Ctrl Shift V</kbd><span>Interrupt (clear text selection first)</span><kbd>Ctrl C</kbd><span>Select / hand / text / note</span><kbd>V / H / T / N</kbd><span>Rectangle / ellipse / frame</span><kbd>R / O / Shift F</kbd><span>Arrange the selection</span><kbd>F</kbd><span>Line / arrow (drag between items to connect)</span><kbd>L / A</kbd><span>Add to selection / select area</span><kbd>Shift click / Shift drag</kbd><span>Snap to the grid and items / place freely while dragging</span><kbd>Toolbar magnet / hold Alt</kbd><span>Frames grow to keep what you move or resize inside them / leave a frame</span><kbd>Drag / hold Alt or drag fully out</kbd><span>Fit a frame snugly around its contents</span><kbd>Fit button above a selected frame</kbd><span>Color a terminal or change its theme</span><kbd>Palette button in its header</kbd><span>Group / ungroup (groups can nest)</span><kbd>Ctrl G / Ctrl Shift G</kbd><span>Undo / redo board changes</span><kbd>Ctrl Z / Ctrl Shift Z</kbd><span>Copy / cut / paste / duplicate items</span><kbd>Ctrl C / X / V / D</kbd><span>Edit text / delete items</span><kbd>Double-click / Delete</kbd><span>Add an image</span><kbd>Paste or drop a file</kbd><span>Pan the canvas</span><kbd>Drag background / middle-drag / two-finger scroll on a Mac trackpad</kbd><span>Zoom at pointer over empty canvas</span><kbd>Scroll / two-finger scroll on Windows and Linux</kbd><span>Zoom at pointer on a Mac trackpad</span><kbd>Pinch</kbd><span>Zoom at pointer elsewhere</span><kbd>Ctrl / Cmd + scroll</kbd><span>Terminal text size: over the selected terminal or in Focus / reset</span><kbd>Ctrl + scroll / Ctrl 0</kbd></div><p class="info-note">Scroll a mouse wheel over empty canvas to zoom at the pointer. On Windows and Linux, two-finger scrolling there also zooms. Mouse-wheel scrolling over terminals and scrolling over board items and controls keep their usual behavior. Horizontal-only scrolling and plain scrolling in Focus view do not zoom. A scroll gesture stays with its starting area; pause before scrolling a different area.</p><p class="info-note">On a Mac trackpad, two-finger scrolling over empty canvas, a terminal card, or a bundle pans in any direction and keeps panning across surfaces; pinch to zoom anywhere on the canvas. Rest the pointer on the focused terminal for a moment to scroll its output with two fingers instead; Settings changes the delay or turns this off. For any terminal, turn on Scroll terminal output in its header, or hold Option while scrolling with two fingers. All of these work in Focus view. A two-finger pan in Focus view returns to the canvas and moves it. A mouse wheel still zooms over empty canvas.</p><p class="info-note">The sidebar lists and searches the terminals on every canvas. Ctrl Alt Shift + arrow keys apply to the current one. From a terminal, Ctrl Alt Shift + arrow keys move your typing to the nearest terminal that way; from the canvas, they select it without typing in it. Alt + arrow keys inside a terminal reach the program. Press Ctrl Shift E to leave a terminal, then Enter to type in the one you chose. A terminal that is not running gets its Start button instead. In Focus view, Ctrl Alt Shift + arrow keys change the focused terminal.</p><p class="info-note">Terminal shortcuts work in canvas and fullscreen Focus views. Ctrl C copies selected text and interrupts the shell when no text is selected. Click inside the terminal to clear a text selection before interrupting. On macOS, Command C/V also copy/paste; Ctrl C still interrupts without a selection.</p><p class="info-note">Workspaces save layouts, folders, launch commands, and board items. An editor card saves its file&rsquo;s path, not its text. Images stay in this app&rsquo;s data folder; use Export portable copy to embed them in a file you can move to another computer. Terminal output and running processes are not restored. Commands only run when you start a terminal.</p>');
document.addEventListener('keydown', event => {
    if (!ready || event.isComposing || document.querySelector('dialog[open]')) return;
    if (!$('#canvas-menu').hidden) {
        if (event.key === 'Tab') { closeCanvasMenu({ restoreFocus: true }); return; }
        event.preventDefault();
        if (event.key === 'Escape') closeCanvasMenu({ restoreFocus: true });
        else if (event.key === 'ArrowDown') focusCanvasMenu(canvasMenuIndex + 1);
        else if (event.key === 'ArrowUp') focusCanvasMenu(canvasMenuIndex - 1);
        else if (event.key === 'Home') focusCanvasMenu(0);
        else if (event.key === 'End') focusCanvasMenu(canvasMenuButtons().length - 1);
        else if ((event.key === 'Enter' || event.key === ' ') && !event.repeat) canvasMenuButtons()[canvasMenuIndex].click();
        return;
    }
    if ((event.key === 'ContextMenu' || (event.key === 'F10' && event.shiftKey)) && !event.ctrlKey && !event.metaKey && !event.altKey && emptyCanvasTarget(event.target)) {
        if (openCanvasMenu(canvasKeyboardPoint())) event.preventDefault();
        return;
    }
    if (canvasShortcut(event) || locationShortcut(event)) return;
    // Ctrl+Alt+Shift+Arrow also works while typing in a terminal, and then types in the terminal it reaches.
    const direction = navigationDirection(event);
    if (direction) {
        event.preventDefault();
        const card = event.target.closest('.terminal-card');
        navigateTerminals(direction, { from: card?.dataset.id || null, type: !!card && !!event.target.closest('.xterm') });
        return;
    }
    // A terminal keeps F12 for the program running in it.
    if (event.key === 'F12' && !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey && !event.target.closest('.xterm')) {
        if (event.repeat || openWebsiteDevtools(findItem(focused || selected))) event.preventDefault();
        return;
    }
    // A held Enter never presses a terminal's buttons: Enter on the board moves focus to a stopped
    // terminal's Start or Resume button, and only a separate press may start it.
    if (event.key === 'Enter' && event.repeat && event.target.closest('.terminal-card button')) { event.preventDefault(); return; }
    if (event.ctrlKey || event.metaKey) {
        const key = event.key.toLowerCase();
        if (key === 'p' && event.shiftKey && !event.altKey && !event.isComposing) {
            event.preventDefault(); if (!event.repeat) openTerminalSwitcher(); return;
        }
        if (key === 'b' && event.shiftKey && !event.altKey) {
            event.preventDefault();
            if (!event.repeat) $('#sidebar-toggle').click();
            return;
        }
        if (key === 'h' && event.shiftKey && !event.altKey) {
            event.preventDefault();
            if (!event.repeat) setTopBarHidden(!viewPreferences.topBarHidden);
            return;
        }
        if (key === 't' && event.shiftKey && !event.altKey) {
            event.preventDefault();
            if (!event.repeat) setTerminalTitlesHidden(!viewPreferences.terminalTitlesHidden);
            return;
        }
        if (key === 'o' && !(event.ctrlKey && event.target.closest('.xterm'))) { event.preventDefault(); $('#open-workspace').click(); }
        if (key === 'd' && event.shiftKey && !event.altKey && !event.repeat && !event.target.closest('input,select,textarea:not(.xterm-helper-textarea),[contenteditable="true"]')) {
            const card = findCard(event.target.closest('.terminal-card')?.dataset.id || selected);
            if (card) { event.preventDefault(); run(() => duplicateTerminal(card)); }
        }
        if (key === 'n' && event.shiftKey) { event.preventDefault(); openLaunch(); }
        if (key === 'f' && event.shiftKey) { event.preventDefault(); toggleFocus(); }
        if (key === 'e' && event.shiftKey && !event.altKey) { event.preventDefault(); leaveToBoard(event.target); }
        if (key === 'l' && !event.shiftKey && !event.altKey && !event.target.closest('.xterm') && editWebsiteAddress(findItem(focused || selected))) event.preventDefault();
        const tabKey = event.altKey || event.target.closest('.xterm') ? null : event.key === 'Tab' ? (event.shiftKey ? 'PreviousTab' : 'NextTab') : !event.shiftKey && (key === 't' || key === 'w') ? key : null;
        if (tabKey && isWebsite(findItem(focused || selected))) {
            event.preventDefault();
            if (!event.repeat) websiteTabShortcut(findItem(focused || selected), tabKey);
            return;
        }
        const onBoard = !focused && !event.target.closest('input,textarea,select,.xterm');
        if (key === 'g' && onBoard) { event.preventDefault(); event.shiftKey ? ungroupSelection() : groupSelection(); }
        if (((key === 'z' && event.shiftKey) || (key === 'y' && !event.shiftKey)) && onBoard) { event.preventDefault(); redo(); }
        else if (key === 'z' && onBoard) { event.preventDefault(); undo(); }
        // Ctrl+V arrives as a paste event, which also carries images from other apps.
        if (!event.shiftKey && onBoard && (key === 'c' || key === 'x') && copySelection({ cut: key === 'x' })) event.preventDefault();
        if (!event.shiftKey && onBoard && key === 'd') { event.preventDefault(); duplicateSelection(); }
        return;
    }
    if (event.altKey || event.target.closest('input,textarea,select,.xterm,[contenteditable="true"]')) return;
    if (event.key === '/') {
        event.preventDefault();
        setSidebarCollapsed(false);
        $('#search').focus(); return;
    }
    // A focused button, link, or the minimap keeps Enter for itself.
    if (event.key === 'Enter' && !event.shiftKey && !event.repeat && !event.target.closest('button,a[href],[contenteditable="true"],#minimap-map')) {
        if (findCard(focused || selected)) { event.preventDefault(); enterTerminal(focused || selected); }
        else if (isWebsite(findItem(focused || selected))) { event.preventDefault(); enterWebsite(findItem(focused || selected)); }
        else if (isEditor(findItem(focused || selected))) { event.preventDefault(); enterEditor(findItem(focused || selected)); }
        else if (isExplorer(findItem(focused || selected))) { event.preventDefault(); enterExplorer(findItem(focused || selected)); }
        return;
    }
    if (focused) return;
    if (event.key === 'Delete' || event.key === 'Backspace') { event.preventDefault(); deleteSelection(); return; }
    if (event.key === 'Escape') { if (activeTool !== 'select') setTool('select'); else setSelection([]); return; }
    // F arranges the selection, like Blueprint Assist's Format Node; with nothing selected it does nothing.
    if (event.key.toLowerCase() === 'f') {
        event.preventDefault();
        if (event.shiftKey) setTool('frame');
        else if (!event.repeat && selection.size) arrange(selection);
        return;
    }
    const shortcut = { v: 'select', h: 'hand', t: 'text', n: 'note', r: 'rect', o: 'ellipse', l: 'line', a: 'arrow' }[event.key.toLowerCase()];
    if (shortcut && !event.shiftKey) { event.preventDefault(); setTool(shortcut); }
});
// The Rust host reports its version, where its update check is, and any update it found in the
// GitHub releases. Electron and browser clients get no update events, so the Settings item stays hidden.
let offeredUpdate = null;
let bundledAnnouncement = null;
let displayedAnnouncement = null;
let updateStatus;
// Set while a check the user asked for runs, so its result is shown once it arrives.
let updateCheckWatched = false;
const UPDATE_BUSY = new Set(['checking', 'downloading', 'verifying', 'preparing']);
function updateProgress(status) {
    const version = status.version ? ` ${status.version}` : '';
    if (status.state === 'checking') return 'Checking for updates…';
    if (status.state === 'verifying') return `Verifying${version}…`;
    if (status.state === 'preparing') return `Preparing${version}…`;
    if (status.percent != null) return `Downloading${version} · ${status.percent}%`;
    return status.downloaded ? `Downloading${version} · ${(status.downloaded / 1048576).toFixed(1)} MB` : `Downloading${version}…`;
}
function updateResult({ current, status = {}, update }) {
    if (update) return update.installable ? `Terminal Canvas ${update.version} is ready. Restart to update.` : `Terminal Canvas ${update.version} is available. Open its release page to download it.`;
    if (UPDATE_BUSY.has(status.state)) return updateProgress(status);
    if (status.state === 'up-to-date') return `Terminal Canvas ${current} is up to date.`;
    if (status.message) return status.message;
    return `Terminal Canvas ${current}`;
}
const UPDATE_DISMISSED = 'terminal-canvas-dismissed-update';
const updateAnnouncement = $('#update-announcement');
let announcedVersion;
let dismissedVersion;
try { dismissedVersion = window.localStorage.getItem(UPDATE_DISMISSED); }
catch { /* The announcement still works without persistent storage. */ }

function releaseHighlights(notes) {
    const lines = (notes || '').split(/\r?\n/).filter(line => line.trim());
    const bullets = lines.filter(line => /^[-*] /.test(line));
    return (bullets.length ? bullets : lines.filter(line => !/^#/.test(line)))
        .slice(0, 5).map(line => line.replace(/^[-*] /, '')
            .replace(/ by @[\w-]+ in https:\/\/github\.com\/[^\s]+\/pull\/(\d+)\s*$/, ' (#$1)')
            .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
            .replace(/\*\*/g, '').slice(0, 240));
}

function demoCard(announcement, update) {
    const card = document.createElement('div');
    card.className = 'update-demo';
    const title = document.createElement('h3');
    const summary = document.createElement('p');
    title.textContent = announcement.title;
    summary.textContent = announcement.summary;
    const image = document.createElement('img');
    image.alt = announcement.caption;
    image.hidden = true;
    const actions = document.createElement('div');
    actions.className = 'update-demo-actions';
    const play = document.createElement('button');
    play.type = 'button';
    play.className = 'button';
    const playLabel = announcement.demo.endsWith('.gif') ? 'Play GIF demo' : 'Show demo image';
    play.textContent = playLabel;
    play.setAttribute('aria-expanded', 'false');
    play.onclick = () => run(async () => {
        if (!image.hidden) {
            image.hidden = true;
            image.removeAttribute('src');
            play.textContent = playLabel;
            play.setAttribute('aria-expanded', 'false');
            return;
        }
        play.disabled = true;
        play.textContent = 'Loading demo…';
        try {
            const data = await invoke('update-demo', { version: update.version, file: announcement.demo });
            if (!updateAnnouncement.hidden && card.isConnected) {
                image.src = data;
                image.hidden = false;
                play.textContent = 'Hide demo';
                play.setAttribute('aria-expanded', 'true');
            }
        } finally {
            play.disabled = false;
            if (image.hidden) play.textContent = playLabel;
        }
    });
    actions.append(play);
    if (update.url) {
        const archive = document.createElement('button');
        archive.type = 'button';
        archive.className = 'button';
        archive.textContent = 'Download demo ZIP';
        archive.onclick = () => run(() => invoke('open-link', update.url.replace('/tag/', '/download/')
            + '/' + announcement.demo.replace(/\.(gif|png)$/, '.zip')));
        actions.append(archive);
    }
    card.append(title, summary, image, actions);
    return card;
}

function openUpdateAnnouncement(update, focus = false) {
    if (!update) return;
    const previous = displayedAnnouncement;
    displayedAnnouncement = update;
    if (updateAnnouncement.hidden || previous?.version !== update.version || previous?.url !== update.url) {
        if (update.url) announcedVersion = update.version;
        $('#update-announcement-title').textContent = update.url ? `What’s new in ${update.version}` : 'What’s new';
        const notes = releaseHighlights(update.notes);
        $('#update-announcement-notes').replaceChildren(...notes.map(note => {
            const item = document.createElement('li');
            item.textContent = note;
            return item;
        }));
        $('#update-announcement-notes').hidden = !notes.length;
        const demos = (update.announcements || []).map(announcement => demoCard(announcement, update));
        $('#update-announcement-demos').replaceChildren(...demos);
        $('#update-announcement-demos').hidden = !demos.length;
        $('#update-announcement-actions').hidden = !update.url;
        $('#update-announcement-install').textContent = update.installable ? 'Restart to update' : 'Get the update';
        $('#update-announcement-release').hidden = !update.installable;
        updateAnnouncement.hidden = false;
        $('#update').setAttribute('aria-expanded', 'true');
    }
    if (focus) $('#update-announcement-title').focus();
}

function closeUpdateAnnouncement(remember = false) {
    if (updateAnnouncement.hidden) return;
    const returnFocus = updateAnnouncement.contains(document.activeElement);
    updateAnnouncement.hidden = true;
    $('#update-announcement-demos').replaceChildren();
    $('#update').setAttribute('aria-expanded', 'false');
    if (remember && displayedAnnouncement?.url) {
        dismissedVersion = displayedAnnouncement.version;
        try { window.localStorage.setItem(UPDATE_DISMISSED, dismissedVersion); }
        catch { /* Keep the dismissal for this session. */ }
    }
    displayedAnnouncement = null;
    if (returnFocus) {
        const button = $('#update');
        (button.getClientRects().length ? button : viewport).focus({ preventScroll: true });
    }
}

function renderUpdateButton() {
    const button = $('#update');
    const busy = UPDATE_BUSY.has(updateStatus?.state) && !offeredUpdate;
    button.hidden = !offeredUpdate && !busy && !bundledAnnouncement;
    button.disabled = busy && !bundledAnnouncement;
    button.setAttribute('aria-busy', String(busy));
    if (offeredUpdate) {
        button.innerHTML = `${icon('package')}Update available`;
        button.title = `See what’s new in Terminal Canvas ${offeredUpdate.version}`;
    } else if (busy) {
        button.innerHTML = `${icon('refresh')}${updateProgress(updateStatus)}`;
        button.title = 'Terminal Canvas is getting the update ready. You can keep working.';
    } else {
        button.innerHTML = `${icon('spark')}What’s new`;
        button.title = 'See what’s new in Terminal Canvas';
    }
}

function showUpdate(event) {
    if (event.current) $('#app-version').textContent = `v${event.current}`;
    offeredUpdate = event.update || null;
    const status = updateStatus = event.status;
    const busy = UPDATE_BUSY.has(status?.state);
    const check = $('#update-check');
    check.hidden = !status;
    check.disabled = busy || status?.state === 'off';
    $('#update-check-state').textContent = status ? updateResult(event) : '';
    const manualResult = updateCheckWatched && !busy;
    if (manualResult) {
        updateCheckWatched = false;
        if (!offeredUpdate) toast(updateResult(event));
    }
    renderUpdateButton();
    if (!offeredUpdate) {
        if (displayedAnnouncement?.url) closeUpdateAnnouncement();
        return;
    }
    const { version } = offeredUpdate;
    if (manualResult) openUpdateAnnouncement(offeredUpdate, true);
    else if (version !== announcedVersion && version !== dismissedVersion) {
        openUpdateAnnouncement(offeredUpdate);
        $('#update-announcement-status').textContent = `Terminal Canvas ${version} is available.`;
    }
}
// The host answers at once and reports progress and the result as events. An answer that is
// already final (checks off, or an update already found) is shown straight away.
async function checkForUpdates() {
    updateCheckWatched = true;
    let event;
    try { event = await invoke('update-check'); } catch (error) { updateCheckWatched = false; throw error; }
    if (event?.type === 'update' && !UPDATE_BUSY.has(event.status?.state)) showUpdate(event);
}
$('#update-check').onclick = () => { setSettingsMenu(false); run(checkForUpdates); };
$('#update').onclick = () => openUpdateAnnouncement(offeredUpdate || bundledAnnouncement, true);
$('#update-announcement-later').onclick = () => closeUpdateAnnouncement(true);
updateAnnouncement.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
        event.stopPropagation();
        closeUpdateAnnouncement(true);
    }
});
$('#update-announcement-release').onclick = () => run(() => {
    if (displayedAnnouncement?.url) return invoke('open-link', displayedAnnouncement.url);
});
$('#update-announcement-install').onclick = () => run(async () => {
    const update = displayedAnnouncement;
    if (!update?.url || !ready) return;
    if (!update.installable) { await invoke('open-link', update.url); return; }
    const running = [...sessions.values()].filter(s => ['running', 'starting'].includes(s.status)).length;
    const button = $('#update-announcement-install');
    if (button.disabled) return;
    button.disabled = true;
    try {
        if (running && !await confirmAction('Restart and update?', `Terminal Canvas ${update.version} is ready. ${running} running terminal${running === 1 ? '' : 's'} will stop. Your layout will be saved; terminal output will not.`, 'Restart and update')) {
            button.disabled = false;
            return;
        }
        if (!await releaseEditors(allEditors())) { button.disabled = false; return; }
        await invoke('update-install', update.version);
        clearTimeout(autosaveTimer);
        await invoke('close', workspace);
    } catch (error) {
        button.disabled = false;
        throw error;
    }
});
window.addEventListener('resize', () => { if (ready) { renderCanvasPanes(); renderDock(); } });
installPointerControls();

// Output is acknowledged once xterm has parsed it, which paces the program writing it. xterm parses
// on timers, and a minimized or covered window throttles them to as little as one a minute, which
// would stall the program at the host's high watermark. While the window is hidden, output is
// acknowledged as it arrives instead, leaving at most this many UTF-16 units waiting to be parsed.
const HIDDEN_PARSE_BACKLOG = 4_000_000;
// The host ignores a larger acknowledgment.
const ACK_CHUNK = 1024 * 1024;
async function captureRemoteScreens(event) {
    const encoder = new TextEncoder();
    let remaining = 2 * 1024 * 1024;
    const perTerminal = Math.floor(remaining / Math.max(1, event.ids.length));
    const screens = Object.create(null);
    await Promise.all(event.ids.map(id => {
        const s = sessions.get(id);
        if (!s?.terminal || s.status !== 'running') return;
        const generation = s.generation;
        // This barrier runs after PTY writes before the host's capture event and before later writes.
        return new Promise((resolve, reject) => s.terminal.write('', () => {
            if (sessions.get(id) !== s || s.status !== 'running' || s.generation !== generation) return resolve();
            const addon = new window.SerializeAddon.SerializeAddon();
            s.terminal.loadAddon(addon);
            try {
                let scrollback = event.scrollback ? Math.min(1000, s.terminal.buffer.normal.baseY) : 0;
                let screen = addon.serialize({ scrollback });
                // Divide the capture budget across the terminals and keep the newest lines
                // when the full history is too large.
                while (scrollback && encoder.encode(screen).length > Math.min(perTerminal, remaining)) {
                    scrollback = Math.floor(scrollback / 2);
                    screen = addon.serialize({ scrollback });
                }
                if (!event.scrollback && s.terminal.buffer.active.type === 'alternate') {
                    // The addon emits the normal screen first, followed by DECSET 1049 and the alternate screen.
                    const start = screen.indexOf('\x1b[?1049h');
                    screen = start < 0 ? '' : screen.slice(start);
                }
                // xterm 6's serializer omits DECTCEM. Preserve it so focusing a browser copy
                // cannot draw a block cursor over a cell where the desktop hides the cursor.
                if (s.terminal._core?.coreService?.isCursorHidden) screen += '\x1b[?25l';
                // The serializer includes the mouse tracking protocol but omits its encoding.
                const mouseEncoding = s.terminal._core?.coreMouseService?.activeEncoding;
                if (mouseEncoding === 'SGR') screen += '\x1b[?1006h';
                if (mouseEncoding === 'SGR_PIXELS') screen += '\x1b[?1016h';
                const bytes = encoder.encode(screen).length;
                if (bytes <= remaining) { screens[id] = screen; remaining -= bytes; }
                resolve();
            } catch (error) { reject(error); }
            finally { addon.dispose(); }
        }));
    }));
    await invoke('remote-snapshot', { requestId: event.requestId, screens });
}

function writeOutput(s, id, data) {
    s.ackId = id;
    s.unacknowledged = (s.unacknowledged || 0) + data.length;
    s.unparsed = (s.unparsed || 0) + data.length;
    s.terminal.write(data, () => { s.unparsed -= data.length; acknowledgeOutput(s); });
    acknowledgeOutput(s);
}
function acknowledgeOutput(s) {
    const held = document.hidden ? Math.max(0, s.unparsed - HIDDEN_PARSE_BACKLOG) : s.unparsed;
    for (let amount = s.unacknowledged - held; amount > 0; amount -= ACK_CHUNK) {
        const part = Math.min(amount, ACK_CHUNK);
        s.unacknowledged -= part;
        bridge.acknowledge(s.ackId, part);
    }
}
// Output already waiting when the window is hidden would otherwise hold the terminal paused.
document.addEventListener('visibilitychange', () => { for (const s of sessions.values()) if (s.unacknowledged) acknowledgeOutput(s); });
if (bridge) {
    bridge.onEvent(event => {
        if (!bridge.remote && event.type === 'remote-capture') {
            captureRemoteScreens(event).catch(error => toast(error.message));
        }
        if (!bridge.remote && event.type === 'remote-terminal-request') run(() => runRemoteTerminalRequest(event));
        if (bridge.remote && event.type === 'remote-workspace' && ready) receiveRemoteWorkspace(event.workspace, event.titleEpoch);
        if (bridge.remote && event.type === 'remote-terminals' && ready) remoteTerminals(event.terminals);
        if (bridge.remote && event.type === 'remote-disconnected') {
            closeSidebarMenu();
            document.body.classList.remove('remote-controller');
            $('#workspace-name').readOnly = $('#workspace-toggle').disabled = true;
            for (const s of sessions.values()) if (s.terminal) s.terminal.options.disableStdin = true;
            const banner = $('#remote-banner');
            if (banner) banner.textContent = event.message;
            toast(event.message);
        }
        const s = sessions.get(event.id);
        if (event.type === 'title' && s && event.titleEpoch === titleEpoch) {
            if (s.namingPending) {
                if (Number.isSafeInteger(event.titleRevision) && event.titleRevision > (s.deferredTitle?.titleRevision || 0)) s.deferredTitle = event;
            } else applyTitleEvent(event);
        }
        if (event.type === 'metadata') {
            const card = anyCard(event.id);
            if (card) {
                if (s) s.metadataRevision++;
                if (s && !event.initial && event.cwd !== card.cwd) s.cwd = event.cwd;
                card.cwd = event.cwd;
                if (event.session) card.session = event.session;
                recoveryInfo(card); changed(); refresh();
            }
        }
        if (event.type === 'data') {
            markCanvasActivity(s, 'New output');
            if (s?.status === 'starting') {
                const output = (s.startupQueryTail || '') + event.data;
                s.startupCursorQueries += [...output.matchAll(/\x1b\[6n/g)].length;
                s.startupQueryTail = output.slice(-3);
            }
            if (s?.terminal) writeOutput(s, event.id, event.data);
            else bridge.acknowledge(event.id, event.data.length);
        }
        if (event.type === 'cwd' && s) showDirectory(s, event.cwd);
        if (event.type === 'recovered' && s && event.exitCode !== undefined) {
            s.terminal?.writeln(`\x1b[?1049l\x1b[!p\r\n\x1b[90m[Shell exited · code ${event.exitCode}. Started a fresh shell.]\x1b[0m`);
            markCanvasActivity(s, 'New output');
        }
        if (event.type === 'exit' && s) { s.terminal?.writeln(`\r\n\x1b[90m[Process exited · code ${event.exitCode}]\x1b[0m`); markCanvasActivity(s, 'Exited'); setStatus(s.card, 'exited'); }
        if (event.type === 'error') toast(event.message);
        if (event.type === 'update') showUpdate(event);
        if (event.type === 'launch') requestTerminal(event);
        if (event.type === 'pointer') pointerEvent(event);
        if (event.type === 'website') websiteEvent(event);
        if (event.type === 'keep-status') showKeep(event.status);
        if (event.type === 'pointers-paused') { setHooksPaused(true); renderLines(); renderPointerControls(); toast(event.message); }
        if (event.type === 'closing') run(async () => {
            if (event.running && !await confirmAction('Close Terminal Canvas?', keepEnabled ? `Kept terminals keep running and attach again when you reopen; others stop. Your layout will be saved.` : `${event.running} running terminal${event.running === 1 ? '' : 's'} will stop. Your layout will be saved; terminal output will not.`, 'Close app')) return;
            if (!await releaseEditors(allEditors())) return;
            clearTimeout(autosaveTimer); await invoke('close', workspace);
        });
    });
    run(async () => {
        const initial = await invoke('initialize'); profiles = initial.profiles;
        if (initial.whatsNew?.announcements.length) {
            bundledAnnouncement = initial.whatsNew;
            renderUpdateButton();
        }
        pointerPlatform = hostPlatform = initial.platform;
        $('#hover-scroll-setting').hidden = $('#hover-scroll-delay-row').hidden = hostPlatform !== 'darwin';
        $('#preview-settings').hidden = !!bridge.remote;
        renderPreviewSettings();
        $('#terminal-image-auto-setting').hidden = !!bridge.remote;
        renderPreviewGallerySetting();
        $('#terminal-image-click-setting').hidden = !!bridge.remote;
        renderTerminalImageClickSetting();
        $('#browser-setup').hidden = $('#search-suggestions').hidden = $('#website-sign-out').hidden = !websitesLive();
        if (initial.websiteLibrary) showWebsiteLibrary(initial.websiteLibrary);
        if (hostPlatform === 'darwin') {
            const label = viewport.getAttribute('aria-label');
            if (label) viewport.setAttribute('aria-label', label.replace('Scroll empty space to zoom;', 'Scroll with two fingers on a trackpad to pan, and pinch to zoom; Scroll a mouse wheel over empty space to zoom;'));
        }
        $('#platform-chrome').media = initial.platform === 'darwin' ? 'all' : 'not all';
        for (const p of profiles) {
            const option = document.createElement('option'); option.value = p.id; option.textContent = p.name; $('#profile').append(option);
            const button = document.createElement('button'); button.className = 'profile-button'; button.append(mark(p));
            button.type = 'button'; button.setAttribute('role', 'menuitem'); button.tabIndex = -1;
            const label = document.createElement('span'); label.textContent = p.name; button.append(label);
            button.onclick = () => openLaunch(p.id); $('#profile-list').append(button);
            const menuButton = document.createElement('button');
            menuButton.type = 'button'; menuButton.setAttribute('role', 'menuitem'); menuButton.tabIndex = -1;
            const menuLabel = document.createElement('span'); menuLabel.textContent = p.name;
            menuButton.append(mark(p), menuLabel);
            menuButton.onclick = () => { const point = canvasMenuPoint; openLaunch(p.id, { point }); };
            $('#canvas-menu-profiles').append(menuButton);
        }
        $('#cwd').value = initial.home; $('#runtime-label').textContent = initial.preview ? 'Browser preview · shells unavailable' : initial.platform === 'win32' ? 'Windows · ConPTY' : 'Local · PTY';
        loadWorkspace(initial.workspace, initial.titleEpoch); ready = true; markAppReady(); renderStyleToolbar();
        if (bridge.remote) {
            document.body.classList.add('remote-client');
            document.body.classList.toggle('remote-controller', remoteController());
            remoteLayoutBase = layoutKey(initial.workspace);
            $('#workspace-name').readOnly = $('#workspace-toggle').disabled = !remoteController();
            $('#save-state').lastChild.textContent = remoteController() ? 'Saved on desktop' : 'Read-only viewer';
            $('#runtime-label').textContent = `Browser · ${initial.role === 'control' ? 'Controller' : 'Read-only viewer'}`;
            const banner = document.createElement('div'); banner.id = 'remote-banner'; banner.className = 'remote-banner';
            banner.setAttribute('role', 'status');
            banner.textContent = initial.role === 'control' ? 'Controller · create and manage terminals.' : 'Read-only viewer';
            document.body.append(banner);
            remoteTerminals(initial.terminals || []);
            for (const [id, output] of Object.entries(initial.output || {})) {
                const s = sessions.get(id);
                if (s?.terminal) { s.replaying = true; s.terminal.write(output, () => { s.replaying = false; }); }
            }
        }
        if (initial.warning) toast(initial.warning);
        tmuxPending = !!initial.tmuxSetup;
        attachKept(initial.keepRunning);
        if (initial.agentSetup) await openAgentSetup({ offer: true });
        offerTmuxSetup();
    });
} else toast('Desktop bridge unavailable. Run cargo run -p terminal-canvas.');
