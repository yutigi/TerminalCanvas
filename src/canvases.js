/* Optional format-3 canvas metadata. `workspace` is the visible board; snapshots flatten
   every board for host recovery, portable assets, and the existing renderer/host API. */
'use strict';
let canvasStates = [], activeCanvas = null, canvasExtended = false, canvasMutation = false;
const canvasNavigationControl = element => element?.closest?.('.canvas-manager') || element?.closest?.('.canvas-caption, .canvas-preview-activate');
function canvasState({ id = newId(), name = 'Canvas 1', camera = { x: 48, y: 48, z: 1 }, cards = [], items = [], selected, focused, split = null, dock = null, websiteDock = null, bundles = [] } = {}) {
    // Pinned terminals stay in the dock, out of Focus and the split view, which needs its Focus
    // terminal to be one of its panes.
    dock = canvasDock(websiteDock, dockable({ cards, items })) || canvasDock(dock, cards);
    const pinned = new Set(Geometry.dockTerminals(dock?.layout));
    split = validSplit(split, cards);
    if (split?.cardIds.some(card => pinned.has(card))) split = null;
    if (pinned.has(focused)) focused = undefined;
    if (split && !split.cardIds.includes(focused)) focused = split.cardIds[0];
    return { id, name, board: { version: 3, name: '', camera, cards, items }, selected, focused, split, dock, bundles: boardBundles(bundles, cards, dock),
        selection: new Set(selected ? [selected] : []), history: { undo: [], redo: [] },
        clearedRedo: { step: null, redo: [] }, sharedItemJson: new Map(), activity: '', typing: false, focusSidebarRevealed: false };
}
function rememberCanvas() {
    if (!activeCanvas) return;
    Object.assign(activeCanvas, { selected, focused, split, dock, selection, keyboardCurrent, revealOnReturn, focusSidebarRevealed,
        history: { undo: boardHistory.undo, redo: boardHistory.redo }, clearedRedo, sharedItemJson,
        typing: canvasNavigationControl(document.activeElement) ? activeCanvas.typing : !!document.activeElement?.closest?.('.xterm') });
}
function workspaceSnapshot() {
    rememberCanvas();
    const snapshot = { version: 3, name: workspace.name, camera: workspace.camera,
        cards: canvasStates.flatMap(canvas => canvas.board.cards), items: canvasStates.flatMap(canvas => canvas.board.items) };
    if (workspace.terminalTheme) snapshot.terminalTheme = workspace.terminalTheme;
    if (workspace.customTheme) snapshot.customTheme = workspace.customTheme;
    if (workspace.hooksPaused) snapshot.hooksPaused = true;
    if (canvasExtended) {
        snapshot.canvases = canvasStates.map(canvas => ({ id: canvas.id, name: canvas.name, camera: canvas.board.camera,
            cardIds: canvas.board.cards.map(card => card.id), itemIds: canvas.board.items.map(item => item.id),
            ...(canvas.selected && [...canvas.board.cards, ...canvas.board.items].some(item => item.id === canvas.selected) ? { selected: canvas.selected } : {}),
            ...(canvas.focused && canvas.board.cards.some(card => card.id === canvas.focused) ? { focused: canvas.focused } : {}),
            ...(canvas.focused && validSplit(canvas.split, canvas.board.cards) ? { split: validSplit(canvas.split, canvas.board.cards) } : {}),
            ...docksForFile(canvasDock(canvas.dock, dockable(canvas.board)), canvas.board.cards.map(card => card.id)),
            ...(savedBundles(canvas).length ? { bundles: savedBundles(canvas) } : {}) }));
        snapshot.activeCanvas = activeCanvas.id;
        if (canvasPaneTree) snapshot.canvasLayout = canvasPaneTreeForFile(canvasPaneTree);
        const saved = savedLocations();
        if (saved.length) snapshot.locations = saved;
    }
    return snapshot;
}
const savedBundles = canvas => Geometry.validBundles(canvas.bundles, canvas.board.cards.map(card => card.id),
    Geometry.dockTerminals(canvasDock(canvas.dock, dockable(canvas.board))?.layout));
function canvasForCard(id) { return canvasStates.find(canvas => canvas.board.cards.some(card => card.id === id)); }
function anyCard(id) { return canvasForCard(id)?.board.cards.find(card => card.id === id); }
function workspaceItemCount() { return canvasStates.reduce((count, canvas) => count + canvas.board.items.length, 0); }
function canvasLocked() {
    return !ready || activeDrags > 0 || !!minimapDrag || imageImports > 0 || formBusy || duplicateBusy || canvasMutation
        || [...sessions.values()].some(s => s.closing) || !!document.querySelector('dialog[open]');
}
function renderCanvases() {
    renderCanvasTabs();
    const list = $('#canvas-list');
    // Only update a label on output; do not rebuild the controls for each background chunk.
    if (list.children.length !== canvasStates.length || [...list.children].some((option, index) => option.value !== canvasStates[index].id)) {
        list.replaceChildren(...canvasStates.map(canvas => {
            const option = document.createElement('option'); option.value = canvas.id; return option;
        }));
    }
    for (const [index, canvas] of canvasStates.entries()) {
        const text = canvas.name + (canvas.activity ? ` · ${canvas.activity}` : '');
        if (list.children[index].textContent !== text) list.children[index].textContent = text;
    }
    list.value = activeCanvas?.id || '';
    $('#canvas-earlier').disabled = canvasStates.indexOf(activeCanvas) <= 0;
    $('#canvas-later').disabled = canvasStates.indexOf(activeCanvas) === canvasStates.length - 1;
    $('#canvas-delete').disabled = canvasStates.length <= 1;
    const unread = canvasStates.filter(canvas => canvas !== activeCanvas && canvas.activity);
    const activity = $('#canvas-activity');
    activity.hidden = !unread.length;
    activity.textContent = unread.map(canvas => `${canvas.name}: ${canvas.activity}`).join(' · ');
    renderViewMenuCanvases();
}
function markCanvasActivity(s, activity) {
    if (!s) return;
    // A hidden tab, in the dock or a bundle, marks its tab.
    const bundle = bundleOf(s.card.id, s.canvas.board);
    const pane = Geometry.dockPane((bundle || (s.canvas === activeCanvas ? dock : s.canvas.dock))?.layout, s.card.id);
    if (pane?.tabs && pane.cardId !== s.card.id && s.tabActivity !== activity && s.tabActivity !== 'Exited'
        && !(s.tabActivity === 'Bell' && activity === 'New output')) {
        s.tabActivity = activity;
        if (s.canvas === activeCanvas) { refreshDockTabs(); refreshBundleTabs(); }
    }
    if (isCanvasVisible(s.canvas) || s.canvas.activity === 'Exited' || s.canvas.activity === activity
        || (s.canvas.activity === 'Bell' && activity === 'New output')) return;
    s.canvas.activity = activity;
    renderCanvases();
}
function revealCanvas(canvas, { restoreKeyboard = true } = {}) {
    closeCanvasMenu();
    const typing = canvas.typing;
    activeCanvas = canvas; workspace = canvas.board; canvas.activity = '';
    selected = canvas.selected || null; selection = canvas.selection; keyboardCurrent = canvas.keyboardCurrent || null;
    revealOnReturn = canvas.revealOnReturn || null;
    boardHistory.undo = canvas.history.undo; boardHistory.redo = canvas.history.redo;
    clearedRedo = canvas.clearedRedo; sharedItemJson = canvas.sharedItemJson;
    const visibleItems = new Map(workspace.items.map(item => [item.id, item]));
    for (const s of sessions.values()) if (!isCanvasVisible(s.canvas)) s.element.hidden = true;
    for (const [id, view] of itemViews) {
        const item = visibleItems.get(id);
        if (item) {
            const home = item.type === 'line' ? $('#line-layer') : world;
            if (view.element.parentElement !== home) home.append(view.element);
        }
        view.element.style.display = item ? '' : 'none';
    }
    focused = canvas.focused || null; split = focused ? canvas.split || null : null; dock = canvas.dock || null;
    focusSidebarRevealed = canvas.focusSidebarRevealed;
    renderCanvasPanes(); renderDock(); renderBundles(); renderFocus();
    // The saved camera already belongs to this canvas's Focus/sidebar state. Reapplying
    // the chrome must not compensate it again on every trip between canvases.
    renderSidebar({ preserveCenter: false });
    renderCamera(); renderLines(); applySelection(false); renderHistoryButtons(); renderCanvases(); renderThemeControls();
    if (restoreKeyboard) {
        const s = sessions.get(focused || selected);
        if (typing && s?.status === 'running' && !s.element.hidden) s.terminal?.focus();
        else viewport.focus({ preventScroll: true });
    }
    requestAnimationFrame(() => {
        if (activeCanvas !== canvas) return;
        for (const card of workspace.cards) fitTerminal(sessions.get(card.id));
    });
}
function switchCanvas(id) {
    const canvas = canvasStates.find(canvas => canvas.id === id);
    if (!canvas || canvas === activeCanvas) return !!canvas;
    if (canvasLocked()) return false;
    if (editing) document.activeElement?.blur();
    rememberCanvas(); canvas.board.name = workspace.name;
    if (canvasPaneTree && !Geometry.dockPane(canvasPaneTree, id)) {
        canvasPaneTree = Geometry.replaceDockPane(canvasPaneTree, activeCanvas.id, { cardId: id });
    }
    setTool('select'); revealCanvas(canvas); changed();
    return true;
}
function createCanvas(name = `Canvas ${canvasStates.length + 1}`) {
    if (boardBusy() || canvasLocked()) return false;
    const canvas = canvasState({ name });
    canvasExtended = true; canvasStates.push(canvas); setWorkspaceTerminalTheme(workspace.terminalTheme); setWorkspaceCustomTheme(workspace.customTheme); setHooksPaused(!!workspace.hooksPaused); switchCanvas(canvas.id);
    return canvas;
}
function reorderCanvas(delta) {
    if (boardBusy() || canvasLocked()) return;
    const from = canvasStates.indexOf(activeCanvas), to = from + delta;
    if (to < 0 || to >= canvasStates.length) return;
    canvasStates.splice(from, 1); canvasStates.splice(to, 0, activeCanvas);
    canvasExtended = true; renderCanvases(); changed();
}
function renameCanvas() {
    if (boardBusy() || canvasLocked()) return;
    $('#canvas-name').value = activeCanvas.name;
    $('#canvas-dialog').showModal(); $('#canvas-name').focus(); $('#canvas-name').select();
}
async function deleteCanvas() {
    if (boardBusy() || canvasLocked() || canvasStates.length <= 1) return;
    const canvas = activeCanvas;
    const running = canvas.board.cards.filter(card => ['running', 'starting'].includes(sessions.get(card.id)?.status)).length;
    if (!await confirmAction(`Delete “${canvas.name}”?`,
        `Its terminals and board items will be removed. ${running ? `${running} running terminal${running === 1 ? '' : 's'} and their child processes will stop. ` : ''}This cannot be undone.`, 'Delete canvas')) return;
    if (activeCanvas !== canvas || boardBusy() || imageImports || formBusy || duplicateBusy) return;
    canvasMutation = true;
    try {
        // Preserve the canvas if a stop fails; never dispose a view with its process still alive.
        if (!bridge.remote) for (const card of canvas.board.cards) await invoke('stop', { id: card.id, removePointers: true });
        const index = canvasStates.indexOf(canvas);
        const remaining = Geometry.dockRemove(canvasPaneTree, canvas.id);
        const visible = Geometry.dockLeaves(remaining);
        const next = canvasStates.find(other => visible.includes(other.id)) || canvasStates[index - 1] || canvasStates[index + 1];
        if (editing) document.activeElement?.blur();
        for (const card of canvas.board.cards) dispose(card.id);
        for (const item of canvas.board.items) disposeItem(item.id);
        next.board.name = workspace.name;
        canvasStates.splice(index, 1); canvasExtended = true;
        canvasPaneTree = remaining?.cardId ? null : remaining;
        revealCanvas(next); pruneLocations(); changed();
    } finally { canvasMutation = false; }
}
function canvasShortcut(event, { detect = false } = {}) {
    const key = event.key.toLowerCase();
    if (!(event.ctrlKey || event.metaKey) || !event.shiftKey) return false;
    if (!['pageup', 'pagedown', 'k', 'r', 'delete'].includes(key) || (event.altKey && !key.startsWith('page'))) return false;
    if (detect) return true;
    event.preventDefault();
    if (event.repeat || canvasLocked()) return true;
    if (key === 'k') createCanvas();
    if (key === 'r') renameCanvas();
    if (key === 'delete') run(deleteCanvas);
    if (key.startsWith('page')) {
        const delta = key === 'pageup' ? -1 : 1;
        if (event.altKey) reorderCanvas(delta);
        else switchCanvas(canvasStates[(canvasStates.indexOf(activeCanvas) + delta + canvasStates.length) % canvasStates.length].id);
    }
    return true;
}
/* Location snapshots (#99): Ctrl/Cmd+Shift+1 to 9 saves the canvas and camera to a slot, and
   Ctrl/Cmd+1 to 9 jumps there, revealing that canvas. Pressing a slot again while still at it goes
   back to where the jump started. Slots are saved with the workspace as optional `locations`. */
const Locations = window.TerminalCanvasLocations;
let locations = [], locationReturn = null;
const locationCanvases = () => canvasStates.map(canvas => ({ id: canvas.id, cardIds: canvas.board.cards.map(card => card.id) }));
const locationChord = (slot, save = false) => `${pointerPlatform === 'darwin' ? 'Cmd' : 'Ctrl'}+${save ? 'Shift+' : ''}${slot}`;
const savedLocations = () => Locations.validLocations(locations, locationCanvases());
// A deleted canvas or closed terminal leaves its slots: the slot goes with its canvas, the terminal alone otherwise.
function pruneLocations() {
    const before = JSON.stringify(locations);
    locations = savedLocations();
    if (JSON.stringify(locations) !== before) renderLocations();
}
function locationShortcut(event, { detect = false } = {}) {
    const key = Locations.locationKey(event);
    if (!key) return false;
    if (detect) return true;
    event.preventDefault();
    if (event.repeat || canvasLocked()) return true;
    if (key.save) saveLocation(key.slot, event.target);
    else jumpToLocation(key.slot);
    return true;
}
// The view to come back to: this canvas, its camera, and the terminal being typed in, if any.
function currentLocation(target = document.activeElement) {
    const cardId = target?.closest?.('.xterm') ? target.closest('.terminal-card')?.dataset.id : null;
    return { canvasId: activeCanvas.id, camera: { ...workspace.camera }, ...(cardId && findCard(cardId) ? { cardId } : {}) };
}
function saveLocation(slot, target) {
    if (!activeCanvas) return;
    // Slots name canvases by ID, so a single-board workspace starts keeping canvas metadata.
    canvasExtended = true;
    locations = Locations.setLocation(savedLocations(), { slot, ...currentLocation(target) });
    locationReturn = null;
    renderLocations(); changed();
    toast(`Saved location ${slot} on “${activeCanvas.name}”. Press ${locationChord(slot)} to jump back here.`);
}
function jumpToLocation(slot) {
    const location = locations.find(entry => entry.slot === slot);
    if (!location) return toast(`Location ${slot} is empty. Press ${locationChord(slot, true)} to save this view there.`);
    if (!canvasStates.some(canvas => canvas.id === location.canvasId)) {
        locations = Locations.clearLocation(locations, slot); renderLocations(); changed();
        return toast(`Location ${slot} was on a canvas that no longer exists, so it was cleared.`);
    }
    // At the slot already: go back to where the jump came from, when that canvas still exists.
    const here = currentLocation();
    const back = !focused && location.canvasId === activeCanvas.id && Locations.sameCamera(workspace.camera, location.camera)
        && locationReturn && canvasStates.some(canvas => canvas.id === locationReturn.canvasId);
    if (showLocation(back ? locationReturn : location)) locationReturn = here;
}
function showLocation(location) {
    if (location.canvasId !== activeCanvas.id && !switchCanvas(location.canvasId)) return false;
    if (editing) document.activeElement?.blur();
    // A camera shows nothing in Focus view, so a jump returns to the canvas, like Fit canvas.
    if (focused) setFocus(null);
    workspace.camera = { ...location.camera };
    renderCamera(); changed();
    const s = location.cardId && workspace.cards.some(card => card.id === location.cardId) && sessions.get(location.cardId);
    if (s?.status === 'running' && !s.element.hidden) select(location.cardId);
    else viewport.focus({ preventScroll: true });
    return true;
}
// The View menu lists the saved slots, each with rename and clear.
function renderLocations() {
    const list = $('#view-locations');
    if ($('#view-menu').hidden) return;
    const names = new Map(canvasStates.map(canvas => [canvas.id, canvas.name]));
    const rows = locations.filter(location => names.has(location.canvasId)).map(location => {
        const row = document.createElement('div');
        row.className = 'view-location'; row.dataset.slot = String(location.slot);
        const jump = document.createElement('button');
        jump.type = 'button'; jump.className = 'view-location-jump'; jump.setAttribute('role', 'menuitem');
        jump.setAttribute('aria-keyshortcuts', `Control+${location.slot} Meta+${location.slot}`);
        jump.title = `Jump to location ${location.slot} (${locationChord(location.slot)})`;
        jump.textContent = `${location.slot}  ${location.name || `Location ${location.slot}`} · ${names.get(location.canvasId)}`;
        jump.onclick = () => chooseLocation(location.slot);
        const rename = document.createElement('button');
        rename.type = 'button'; rename.className = 'view-location-action'; rename.setAttribute('role', 'menuitem');
        rename.setAttribute('aria-label', `Name location ${location.slot}`); rename.title = 'Name';
        rename.innerHTML = icon('type'); rename.onclick = () => openLocationDialog(location.slot);
        const clear = document.createElement('button');
        clear.type = 'button'; clear.className = 'view-location-action'; clear.setAttribute('role', 'menuitem');
        clear.setAttribute('aria-label', `Clear location ${location.slot}`); clear.title = 'Clear';
        clear.innerHTML = icon('x'); clear.onclick = () => clearSavedLocation(location.slot);
        row.append(jump, rename, clear);
        return row;
    });
    if (!rows.length) {
        const empty = document.createElement('p');
        empty.className = 'view-locations-empty';
        empty.textContent = 'No saved locations yet.';
        rows.push(empty);
    }
    list.replaceChildren(...rows);
}
function chooseLocation(slot) {
    setViewMenu(false);
    if (canvasLocked()) { $('#view-menu-button').focus(); return; }
    jumpToLocation(slot);
}
function clearSavedLocation(slot) {
    locations = Locations.clearLocation(locations, slot);
    renderLocations(); changed();
    // The keyboard moves to the first slot left, or to the View button once none are.
    const next = $('#view-locations').children[0]?.children[0];
    (next || $('#view-menu-button')).focus();
}
let locationRenaming = null;
function openLocationDialog(slot) {
    const location = locations.find(entry => entry.slot === slot);
    if (!location || canvasLocked()) return;
    locationRenaming = slot;
    setViewMenu(false);
    $('#location-dialog-title').textContent = `Name location ${slot}`;
    $('#location-name').value = location.name || '';
    $('#location-dialog').showModal(); $('#location-name').focus(); $('#location-name').select();
}
function submitLocationName() {
    const renamed = Locations.renameLocation(locations, locationRenaming, $('#location-name').value);
    if (!renamed) return toast('Invalid location name.');
    locations = renamed;
    $('#location-dialog').close(); renderLocations(); changed();
}
