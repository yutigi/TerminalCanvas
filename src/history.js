/* Undo and redo for the board. Loaded after items.js; functions read renderer state when called.
   A step restores board items plus terminal geometry, groups, colors, and themes. Terminals are never created or
   closed by undo, because that would start or stop processes. */
'use strict';
const HISTORY_LIMIT = 100;
const boardHistory = { undo: [], redo: [] };
const cloneData = value => JSON.parse(JSON.stringify(value));
// The redo steps the latest commit cleared, so discarding that commit can bring them back. Only the
// newest step can be discarded, so older cleared stacks are not kept.
let clearedRedo = { step: null, redo: [] };
// Board commands wait for a drag to finish, so the drag's undo step and theirs cannot interleave.
const boardBusy = () => activeDrags > 0 || (bridge?.remote && (!remoteController() || !!remoteLayoutSave));
// Steps store each item as JSON text. An unchanged item reuses the previous step's string, so a step
// only costs memory for the items that changed.
let sharedItemJson = new Map();
function snapshotBoard() {
    const items = workspace.items.map(item => {
        const json = JSON.stringify(item), previous = sharedItemJson.get(item.id);
        return previous === json ? previous : json;
    });
    sharedItemJson = new Map(workspace.items.map((item, index) => [item.id, items[index]]));
    const stacked = [...workspace.cards, ...workspace.items].filter(e => e.type !== 'line');
    return {
        cards: workspace.cards.map(({ id, x, y, w, h, groups, color, theme }) => cloneData({ id, x, y, w, h, groups, color, theme })),
        terminalTheme: workspace.terminalTheme,
        customTheme: customThemeJson(),
        bundles: cloneData(bundlesOf()),
        items,
        // Stacking order, so undoing a deletion returns items to their depth instead of on top.
        z: Object.fromEntries(stacked.map(e => [e.id, zOf(e.id)])),
        // Image names the step needs, so cleanup keeps them without parsing every step.
        assets: [...new Set(workspace.items.filter(item => item.type === 'image').map(item => item.asset))],
        selection: [...selection]
    };
}
const sameBoard = (a, b) => a.items.length === b.items.length && a.items.every((json, index) => json === b.items[index])
    && JSON.stringify(a.cards) === JSON.stringify(b.cards) && a.terminalTheme === b.terminalTheme && a.customTheme === b.customTheme
    && JSON.stringify(a.bundles) === JSON.stringify(b.bundles);
// Work that must not land inside a drag, such as an image whose import just finished, waits for it.
let idleWaiters = [];
function whenBoardIdle() { return boardBusy() ? new Promise(resolve => idleWaiters.push(resolve)) : Promise.resolve(); }
function notifyBoardIdle() {
    if (boardBusy()) return;
    const waiting = idleWaiters;
    idleWaiters = [];
    for (const resolve of waiting) resolve();
}
function renderHistoryButtons() {
    $('#undo').disabled = !boardHistory.undo.length;
    $('#redo').disabled = !boardHistory.redo.length;
}
// Call with a snapshot taken before a change, once the change is known to have happened.
function commitHistory(snapshot) {
    // Ordinary steps on another canvas must not undo a later workspace theme change.
    snapshot.restoreTerminalTheme = snapshot.terminalTheme !== workspace.terminalTheme || snapshot.customTheme !== customThemeJson();
    clearedRedo = { step: snapshot, redo: boardHistory.redo };
    boardHistory.undo.push(snapshot);
    if (boardHistory.undo.length > HISTORY_LIMIT) boardHistory.undo.shift();
    boardHistory.redo = [];
    renderHistoryButtons();
}
function recordHistory() { commitHistory(snapshotBoard()); }
// Runs `change` and records it as a step only if it altered the board, so repeating it adds nothing.
function recordChange(change) {
    const before = snapshotBoard();
    const result = change();
    if (!sameBoard(before, snapshotBoard())) commitHistory(before);
    return result;
}
// Drops a step that turned out to change nothing, such as an empty text label that was removed,
// and restores the redo steps that recording it cleared.
function discardHistory(snapshot) {
    if (snapshot && boardHistory.undo.at(-1) === snapshot) {
        boardHistory.undo.pop();
        boardHistory.redo = clearedRedo.step === snapshot ? clearedRedo.redo : [];
        clearedRedo = { step: null, redo: [] };
    }
    renderHistoryButtons();
}
function clearHistory() {
    boardHistory.undo = []; boardHistory.redo = [];
    renderHistoryButtons();
}
const canStepHistory = () => ready && !focused && !editing && !boardBusy();
function undo() { if (canStepHistory()) stepHistory(boardHistory.undo, boardHistory.redo); }
function redo() { if (canStepHistory()) stepHistory(boardHistory.redo, boardHistory.undo); }
function stepHistory(from, to) {
    if (!from.length) return;
    if (workspaceItemCount() - workspace.items.length + from.at(-1).items.length > ITEM_LIMIT) return toast('A workspace can contain up to 1,000 canvas items.');
    const unsaved = unsavedWithout(from.at(-1).items.map(json => JSON.parse(json)), workspace.items);
    if (unsaved.length) return toast(`Save or close “${editorName(unsaved[0].text)}” first. This step would remove its unsaved changes.`);
    const target = from.pop();
    to.push({ ...snapshotBoard(), restoreTerminalTheme: target.restoreTerminalTheme });
    restoreBoard(target);
    renderHistoryButtons();
}
// Items are updated in place so their views and event handlers stay attached.
function restoreBoard(snapshot) {
    if (snapshot.restoreTerminalTheme) {
        setWorkspaceTerminalTheme(snapshot.terminalTheme);
        setWorkspaceCustomTheme(snapshot.customTheme && JSON.parse(snapshot.customTheme));
    }
    const parsed = snapshot.items.map(json => JSON.parse(json));
    // Arrows attached to a terminal closed since the snapshot were removed with it, so they stay removed.
    const present = new Set([...workspace.cards, ...parsed].map(e => e.id));
    const orphaned = item => item.type === 'line' && item.arrow && ['start', 'end'].some(end => item[end].id && !present.has(item[end].id));
    const savedItems = parsed.filter(item => !orphaned(item));
    const remembered = new Map([...snapshot.cards, ...savedItems.filter(item => item.type !== 'line')].map(e => [e.id, e]));
    for (const saved of snapshot.cards) {
        const card = findCard(saved.id);
        if (!card) continue;
        Object.assign(card, { x: saved.x, y: saved.y, w: saved.w, h: saved.h });
        setGroups(card, saved.groups ? [...saved.groups] : []);
        for (const key of ['color', 'theme']) {
            if (saved[key]) card[key] = saved[key];
            else delete card[key];
        }
        renderCardGeometry(card);
    }
    const current = new Map(workspace.items.map(item => [item.id, item]));
    const next = savedItems.map(saved => {
        const item = current.get(saved.id);
        // History changes layout, never restores deleted automation or changes its arming.
        if (item?.hook) saved.hook = cloneData(item.hook); else delete saved.hook;
        // Open pages and tabs stay as they are; only a page's own Back button returns to an earlier address.
        if (isWebsite(item) && isWebsite(saved)) for (const key of ['text', 'tabs', 'tab', 'tabSide']) {
            if (item[key] === undefined) delete saved[key]; else saved[key] = item[key];
        }
        // So do the file and view of an editor card.
        if (isEditor(item) && isEditor(saved)) Object.assign(saved, { text: item.text, editor: item.editor });
        if (isExplorer(item) && isExplorer(saved)) Object.assign(saved, { text: item.text, explorer: item.explorer });
        if (!item) return saved;
        for (const key of Object.keys(item)) delete item[key];
        return Object.assign(item, saved);
    });
    const kept = new Set(next.map(item => item.id));
    for (const id of current.keys()) if (!kept.has(id)) disposeItem(id);
    workspace.items = next;
    forgetClosedEditors();
    forgetClosedExplorers();
    // A terminal closed since the snapshot leaves its other connectors with free ends where it was.
    const lookup = id => attachGeometry(findElement(id) || remembered.get(id));
    for (const line of next.filter(item => item.type === 'line')) {
        const lost = ['start', 'end'].filter(end => line[end].id && !findElement(line[end].id));
        if (!lost.length) continue;
        const points = Geometry.resolveLine(line, lookup);
        for (const end of lost) line[end] = { x: clampCoordinate(points[end].x), y: clampCoordinate(points[end].y) };
    }
    for (const item of next) if (itemViews.has(item.id)) renderItem(item); else mountItem(item);
    for (const [id, z] of Object.entries(snapshot.z)) {
        const node = elementNode(id);
        if (node && findElement(id)?.type !== 'frame') node.style.zIndex = String(z);
    }
    pruneDock();
    // A step's bundles lose terminals closed or pinned since; a bundle left with one terminal ends.
    setBundles(boardBundles(cloneData(snapshot.bundles || []).map(bundle => {
        let layout = bundle.layout;
        for (const id of Geometry.dockTerminals(layout)) if (!bundleMember(id) || isPinned(id)) layout = Geometry.dockRemove(layout, id);
        return { ...bundle, layout };
    }), workspace.cards, dock, workspace.items));
    renderBundles();
    for (const canvas of canvasStates) for (const card of canvas.board.cards) renderTerminalAppearance(card);
    renderThemeControls();
    pruneGroups();
    setSelection(snapshot.selection.filter(id => findElement(id)));
    renderLines(); renderMinimap(); refresh(); changed();
}
