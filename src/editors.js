/* Editor cards: one file each, edited in place. Loaded before renderer.js; functions read renderer state
   when called. A card is saved as a marked sticky note whose text is the file's path, so older versions
   still open the workspace (docs/decisions/editor-cards.md). Only the path and the view position are
   saved. The host reads and writes files, and only those the user opened in this run of the app. */
'use strict';
const isEditor = item => item?.type === 'note' && !!item.editor;
// Files are on the desktop's computer and the host serves them to its own window only.
const editorsLive = () => !!bridge && !bridge.remote;
const editorName = path => path.split(path.startsWith('/') ? '/' : /[\\/]/).at(-1) || path;
// The version the host gives a file that does not exist. Saving with it creates the file.
const MISSING_FILE = 'missing';
// The open file of each editor card, by item ID. It is kept apart from the card's elements, which are
// replaced when a browser changes the layout, so unsaved text survives that.
//   status   'loading', 'locked' (not opened in this run of the app), 'failed', or 'open'
//   version  what the card's text was read from or saved as; a save replaces only this version
//   seen     a newer version on disk that the user was told about and has not chosen yet
const editorFiles = new Map();
// The text of a file that is gone from the disk is unsaved too, even if nobody typed in its card.
const isUnsaved = item => {
    const file = editorFiles.get(item?.id);
    return !!file?.code && (file.code.changed() || file.version === MISSING_FILE);
};
const allEditors = () => canvasStates.flatMap(canvas => canvas.board.items).filter(isEditor);

let codeMirrorLoad = null;
// The editor component is large, so it loads with the first file.
function loadCodeMirror() {
    if (window.CodeMirrorModules) return Promise.resolve(window.CodeMirrorModules);
    return codeMirrorLoad ||= new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = './vendor/codemirror.js';
        script.onload = () => resolve(window.CodeMirrorModules);
        script.onerror = () => { codeMirrorLoad = null; script.remove(); reject(new Error('The editor could not be loaded.')); };
        document.head.append(script);
    });
}

/* ---------- Cards ---------- */
function mountEditor(item, el, view) {
    const button = (label, action, name) => {
        const control = document.createElement('button');
        control.type = 'button'; control.className = name ? 'icon-button' : 'button';
        if (name) { control.innerHTML = icon(name); control.title = label; control.setAttribute('aria-label', label); } else control.textContent = label;
        control.addEventListener('click', event => { event.stopPropagation(); action(); });
        return control;
    };
    const part = (tag, name) => { const element = document.createElement(tag); element.className = name; return element; };
    const file = {
        button,
        name: part('span', 'file-name'), state: part('span', 'file-state'),
        find: button('Find and replace (Ctrl+F)', () => editorFiles.get(item.id)?.code?.find(), 'search'),
        save: button('Save file (Ctrl+S)', () => run(() => saveEditor(item)), 'save'),
        pin: button('Pin beside the canvas', () => { if (isPinned(item.id)) unpinTerminal(item.id); else pinTerminal(item.id); }, 'pin'),
        focus: button('Focus file', () => setFocus(focused === item.id ? null : item.id), 'maximize'),
        close: button('Close file', () => run(() => closeEditor(item)), 'x'),
        notice: part('div', 'file-notice'), content: part('div', 'file-content'), message: part('div', 'file-message')
    };
    const bar = part('div', 'file-bar'), symbol = part('span', 'file-icon');
    symbol.innerHTML = icon('code');
    file.notice.setAttribute('role', 'status');
    bar.append(symbol, file.name, file.state, file.find, file.save, file.pin, file.focus, file.close);
    file.content.append(file.message);
    // Using a control or the text neither drags the card nor pans the canvas, but still selects the card.
    for (const control of [file.find, file.save, file.pin, file.focus, file.close, file.notice, file.content]) {
        control.addEventListener('pointerdown', event => {
            if (event.button === 1) return;
            event.stopPropagation();
            if (event.button === 0 && !focused && selected !== item.id) select(item.id, { type: false });
        });
    }
    // The text has the keyboard and the clipboard to itself, except for the app's own shortcuts.
    file.content.addEventListener('keydown', event => { if (!isSaveKey(event) && !editorLeavesKey(event)) event.stopPropagation(); });
    for (const type of ['copy', 'cut', 'paste']) file.content.addEventListener(type, event => event.stopPropagation());
    file.content.addEventListener('focusout', () => { if (editorFiles.get(item.id)?.moved) { editorFiles.get(item.id).moved = false; changed(); } });
    el.addEventListener('keydown', event => {
        if (!isSaveKey(event)) return;
        event.preventDefault(); event.stopPropagation();
        if (!event.repeat) run(() => saveEditor(item));
    });
    view.file = file;
    el.append(bar, file.notice, file.content);
    const open = editorFiles.get(item.id);
    if (open && open.path !== item.text) forgetEditor(item.id);
    if (editorsLive() && !editorFiles.has(item.id)) run(() => loadEditor(item));
}
const isSaveKey = event => (event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && !event.isComposing && event.key.toLowerCase() === 's';
// The shortcuts that work while typing in a terminal, and Ctrl+O, work while typing in a file too.
function editorLeavesKey(event) {
    if (canvasShortcut(event, { detect: true }) || locationShortcut(event, { detect: true }) || navigationDirection(event)) return true;
    if (!(event.ctrlKey || event.metaKey) || event.altKey || event.isComposing) return false;
    const key = event.key.toLowerCase();
    return event.shiftKey ? ['n', 'f', 'd', 'e', 'p', 'b', 'h', 't'].includes(key) : key === 'o';
}
// A pinned card stays in the dock, so it has no Focus button there.
function renderHeaderButtons({ pin, focus }, item, label) {
    const pinned = isPinned(item.id);
    pin.title = pinned ? 'Unpin from the dock' : 'Pin beside the canvas';
    pin.setAttribute('aria-label', pin.title); pin.setAttribute('aria-pressed', String(pinned));
    focus.hidden = pinned;
    renderFocusButton(focus, item, label);
}
function renderFocusButton(control, item, label) {
    control.title = focused === item.id ? 'Back to canvas' : label;
    control.setAttribute('aria-label', control.title);
}
function renderEditor(item) {
    const view = itemViews.get(item.id)?.file;
    if (!view) return;
    const file = editorFiles.get(item.id), code = file?.code, unsaved = isUnsaved(item), name = editorName(item.text);
    setText(view.name, unsaved ? `${name} ●` : name);
    view.name.title = unsaved ? `${item.text}\nUnsaved changes` : item.text;
    view.name.setAttribute('aria-label', unsaved ? `${name}, unsaved changes` : name);
    setText(view.state, !code ? '' : file.saving ? 'Saving…' : file.readOnly ? 'Read-only' : `${file.encoding} · ${code.lineEndings()}`);
    view.find.disabled = !code;
    view.save.disabled = !code || file.readOnly || !unsaved;
    view.close.disabled = !!bridge?.remote && !remoteController();
    renderHeaderButtons(view, item, 'Focus file');
    if (view.shownNotice !== (file?.notice || null)) {
        const notice = view.shownNotice = file?.notice || null;
        view.notice.hidden = !notice;
        view.notice.replaceChildren();
        if (notice) {
            const text = document.createElement('span'); text.textContent = notice.text;
            view.notice.append(text, ...notice.actions.map(([label, action]) => view.button(label, () => run(action))),
                view.button('Dismiss message', () => { file.notice = null; renderEditor(item); }, 'x'));
        }
    }
    view.notice.hidden = !view.shownNotice;
    if (code && code.dom.parentElement !== view.content) { view.content.append(code.dom); code.settle(); }
    view.message.hidden = !!code;
    const status = file?.status || 'remote', shown = `${status} ${file?.message || ''}`;
    if (code || view.shownMessage === shown) return;
    view.shownMessage = shown;
    const text = document.createElement('p'), path = document.createElement('p'), actions = document.createElement('div');
    text.textContent = { remote: 'Files open in the desktop app. This card keeps its place and path.', loading: 'Opening…',
        locked: 'Open this file to read and edit it here. A workspace never opens its files by itself.' }[status] || file.message;
    // The whole path, because a name alone does not say what a workspace from someone else points at.
    path.className = 'file-path'; path.textContent = status === 'loading' ? '' : item.text;
    if (status === 'locked' || status === 'failed') {
        actions.append(view.button(status === 'locked' ? 'Open file' : 'Try again', () => run(() => loadEditor(item, { open: true, type: true }))),
            view.button('Choose another file…', () => run(() => replaceEditorFile(item))));
    }
    view.message.replaceChildren(text, path, actions);
}
// Moving a card's elements in the document loses how far its text was scrolled.
function settleEditor(id) { editorFiles.get(id)?.code?.settle(); }
function forgetEditor(id) {
    editorFiles.get(id)?.code?.destroy();
    editorFiles.delete(id);
}
// Drops the files of cards that are gone. Cards with unsaved changes are only removed after asking.
function forgetClosedEditors() {
    if (!editorFiles.size) return;
    const open = new Set(allEditors().map(item => item.id));
    for (const id of [...editorFiles.keys()]) if (!open.has(id)) forgetEditor(id);
}

/* ---------- Opening ---------- */
// Reads the card's file. `open` says the user asked for it just now, which lets the host read a file
// that only the workspace names. `type` moves the keyboard into the text.
async function loadEditor(item, { open = false, type = false } = {}) {
    forgetEditor(item.id);
    const file = { path: item.text, status: 'loading', notice: null, seen: null };
    editorFiles.set(item.id, file); renderEditor(item);
    const current = () => editorFiles.get(item.id) === file;
    try {
        const read = await invoke('editor-open', { path: file.path, open });
        if (read.locked) file.status = 'locked';
        else {
            const modules = await loadCodeMirror();
            if (!current()) return;
            file.code = window.TerminalCanvasCodeEditor.create(modules, {
                text: read.text, path: file.path, label: `Text of ${editorName(file.path)}`, place: item.editor, readOnly: read.readOnly, ignoreKey: editorLeavesKey,
                onChange: () => renderEditor(item),
                onPlace: () => { if (!file.code) return; const place = file.code.place(); if (JSON.stringify(place) !== JSON.stringify(item.editor)) { item.editor = place; file.moved = true; } }
            });
            Object.assign(file, { status: 'open', version: read.version, encoding: read.encoding, readOnly: read.readOnly });
            if (read.readOnly) file.notice = { text: 'This file is read-only. You can read it here, but not change it.', actions: [] };
        }
    } catch (error) { Object.assign(file, { status: 'failed', message: error.message }); }
    if (!current()) return;
    renderEditor(item); watchEditors();
    if (type && file.code && selected === item.id && !focused) file.code.focus();
}
function enterEditor(item) {
    const { code } = editorFiles.get(item.id) || {};
    if (code) code.focus();
    else itemViews.get(item.id)?.file.message.querySelector('button')?.focus({ preventScroll: true });
}
let pickingFile = false;
// Asks for a file. From a terminal, the dialog starts in the folder that terminal is in now.
async function pickEditorFile(terminal) {
    if (!ready || !editorsLive() || pickingFile || canvasLocked()) return null;
    pickingFile = true;
    try { return (await invoke('editor-pick', terminal ? { id: terminal.id } : {})).path || null; }
    finally { pickingFile = false; }
}
// Where a new card goes: beside the card it was opened from, else at `point` or mid-view.
function cardSpot(size, beside, point) {
    const center = point || viewportCenterWorld();
    const parent = beside && (findCard(beside.id) || findItem(beside.id)) && !isPinned(beside.id) ? beside : null;
    const taken = [...workspace.cards, ...workspace.items.filter(item => item.type !== 'line')].map(boundsOf);
    const spot = parent ? Geometry.placeBeside(parent, size, taken) : { x: center.x - size.w / 2, y: center.y - size.h / 2 };
    return { x: clampCoordinate(Math.round(spot.x)), y: clampCoordinate(Math.round(spot.y)) };
}
async function openEditorFile({ point = null, terminal = null } = {}) {
    const path = await pickEditorFile(terminal);
    if (path) await openFilePath(path, { beside: terminal, point });
}
// Opens a file the host lets this run read, at `line` and `column` when given.
async function openFilePath(path, { beside = null, point = null, line, column } = {}) {
    await whenBoardIdle();
    if (focused) setFocus(null);
    const shown = workspace.items.find(item => isEditor(item) && item.text === path);
    if (shown) {
        select(shown.id, { type: false });
        if (!isPinned(shown.id)) revealBounds(boundsOf(shown));
        if (editorFiles.get(shown.id)?.code) enterEditor(shown); else await loadEditor(shown, { type: true });
        if (line) editorFiles.get(shown.id)?.code?.goTo(line, column);
        return;
    }
    const { w, h } = ITEM_DEFAULTS.file, spot = cardSpot({ w, h }, beside, point);
    // A few lines above the one asked for stay in view.
    const place = line ? { line, column: column || 1, top: Math.max(1, line - 5) } : {};
    const item = { id: newId(), type: 'note', ...spot, w, h, text: path, editor: place };
    // Its own read starts here, so that the card mounts with its file already opening.
    editorFiles.set(item.id, { path, status: 'loading', notice: null });
    if (!addItem(item)) { forgetEditor(item.id); return; }
    revealBounds(boundsOf(item));
    await loadEditor(item, { type: true });
}
async function replaceEditorFile(item) {
    const path = await pickEditorFile();
    if (!path || findItem(item.id) !== item || isUnsaved(item)) return;
    item.text = path; item.editor = {};
    changed(); await loadEditor(item, { type: true });
}

/* ---------- Saving ---------- */
// Resolves to whether the file now holds what its card shows. Saves of one file follow each other.
function saveEditor(item) {
    const file = editorFiles.get(item.id);
    if (!file?.code) return Promise.resolve(true);
    const saving = file.saving = (file.saving || Promise.resolve()).then(() => writeEditor(item, file)).finally(() => {
        if (file.saving === saving) file.saving = null;
        renderEditor(item);
    });
    renderEditor(item);
    return saving;
}
async function writeEditor(item, file) {
    if (!file.code.changed() && file.version !== MISSING_FILE) return true;
    const { text, mark } = file.code.content();
    try {
        const result = await invoke('editor-save', { path: file.path, text, encoding: file.encoding, version: file.version });
        if (!result.conflict) {
            Object.assign(file, { version: result.version, seen: null, notice: null });
            file.code.setSaved(mark);
            return !file.code.changed();
        }
        if (result.version === MISSING_FILE) showMissing(file, item);
        else showConflict(file, item, result.version, { save: true });
    } catch (error) {
        file.notice = { text: error.message, actions: [['Try again', () => saveEditor(item)]] };
    }
    return false;
}
function showMissing(file, item) {
    // Nothing is left on disk to overwrite, so saving may create the file again.
    Object.assign(file, { version: MISSING_FILE, seen: null,
        notice: { text: 'This file was deleted or moved. Its text is only in this card now.', actions: [['Save it again', () => saveEditor(item)]] } });
}
// Someone else wrote `version` while the card has unsaved changes. `save` says a save was refused for it.
function showConflict(file, item, version, { save = false } = {}) {
    const keep = () => {
        if (file.seen !== version) return;
        // From here on, saving replaces the version the user was told about.
        Object.assign(file, { version, seen: null, notice: null });
        file.code.setSaved(null); renderEditor(item);
        if (save) return saveEditor(item);
    };
    file.seen = version;
    file.notice = { text: save ? 'This file changed on disk, so your version was not saved.' : 'This file changed on disk, and you have unsaved changes.',
        actions: [[save ? 'Overwrite' : 'Keep my version', keep], ['Reload from disk', () => reloadEditor(item)]] };
}
// Takes the file's text from disk over the card's own, which Undo brings back.
async function reloadEditor(item) {
    const file = editorFiles.get(item.id);
    if (!file?.code) return;
    const read = await invoke('editor-open', { path: file.path });
    if (editorFiles.get(item.id) !== file) return;
    const unsaved = isUnsaved(item);
    showRead(file, read, { undoable: true }); renderEditor(item);
    if (unsaved) toast('Reloaded from disk. Undo in the editor brings your changes back.');
}
function showRead(file, read, options) {
    file.code.reload(read.text, options);
    if (file.readOnly !== read.readOnly) file.code.setReadOnly(read.readOnly);
    Object.assign(file, { version: read.version, encoding: read.encoding, readOnly: read.readOnly, seen: null, notice: null, unreadable: null });
}

/* ---------- Changes on disk ---------- */
const EDITOR_CHECK_INTERVAL = 2000;
let editorTimer = null, editorCheck = null;
function watchEditors() {
    clearTimeout(editorTimer);
    if ([...editorFiles.values()].some(file => file.code)) editorTimer = setTimeout(checkEditors, EDITOR_CHECK_INTERVAL);
}
// Agents often change files beside the card. A file without unsaved changes follows the disk; otherwise
// the user chooses.
function checkEditors() {
    return editorCheck ||= (async () => {
        if (document.hidden) return;
        const open = allEditors().map(item => ({ item, file: editorFiles.get(item.id) })).filter(({ file }) => file?.code && !file.saving)
            .map(entry => ({ ...entry, known: entry.file.seen || entry.file.version }));
        if (!open.length) return;
        const { changes } = await invoke('editor-check', { files: open.map(({ file, known }) => ({ path: file.path, version: known })) });
        for (const [index, { item, file, known }] of open.entries()) {
            // A save or a choice made meanwhile is newer than this answer.
            const current = () => editorFiles.get(item.id) === file && !file.saving && (file.seen || file.version) === known;
            if (changes[index] === 'same' || !current()) continue;
            if (changes[index] === 'missing') showMissing(file, item);
            else await followDisk(item, file, current);
            renderEditor(item);
        }
    })().catch(() => {}).finally(() => { editorCheck = null; watchEditors(); });
}
async function followDisk(item, file, current) {
    let read;
    try { read = await invoke('editor-open', { path: file.path }); }
    catch (error) {
        // The next checks find the same, so say it once.
        if (!current() || file.unreadable === error.message) return;
        file.unreadable = error.message;
        file.notice = { text: `This file changed on disk and cannot be shown here. ${error.message}`, actions: [['Try again', () => reloadEditor(item)]] };
        return;
    }
    if (!current()) return;
    file.unreadable = null;
    const { text, mark } = file.code.content();
    if (text === read.text) {
        file.code.setSaved(mark);
        Object.assign(file, { version: read.version, encoding: read.encoding, seen: null, notice: null });
    } else if (!file.code.changed()) showRead(file, read);
    else showConflict(file, item, read.version);
}
window.addEventListener('focus', () => { if (editorFiles.size) checkEditors(); });

/* ---------- Closing ---------- */
// Call before removing editor cards or closing the app. Asks about unsaved changes, and resolves to
// whether to go on.
async function releaseEditors(items) {
    await Promise.all(items.map(item => editorFiles.get(item.id)?.saving));
    const unsaved = items.filter(isUnsaved);
    if (!unsaved.length) return true;
    const names = unsaved.map(item => `“${editorName(item.text)}”`);
    const answer = await confirmAction(unsaved.length === 1 ? `Save changes to ${names[0]}?` : `Save changes to ${unsaved.length} files?`,
        `${unsaved.length === 1 ? '' : `${names.slice(0, 5).join(', ')}${names.length > 5 ? `, and ${names.length - 5} more` : ''} have unsaved changes. `}Changes you do not save are lost.`,
        'Save', 'Cancel', 'Don’t save');
    if (!answer) return false;
    if (answer === 'other') return true;
    for (const item of unsaved) {
        if (await saveEditor(item)) continue;
        toast(`“${editorName(item.text)}” was not saved. Its card says why.`);
        const canvas = canvasStates.find(canvas => canvas.board.items.includes(item));
        if (canvas && (canvas === activeCanvas || switchCanvas(canvas.id)) && !focused) { select(item.id, { type: false }); revealBounds(boundsOf(item)); }
        return false;
    }
    return true;
}
async function closeEditor(item) {
    if ((bridge?.remote && !remoteController()) || boardBusy()) return;
    if (!await releaseEditors([item])) return;
    await whenBoardIdle();
    if (!findItem(item.id)) return;
    recordHistory(); removeItems([item.id]);
    viewport.focus({ preventScroll: true });
}
// Unsaved cards that `items`, a layout about to replace this one, would drop or point at another file.
function unsavedWithout(items, editors = allEditors()) {
    const kept = new Map(items.filter(isEditor).map(item => [item.id, item.text]));
    return editors.filter(item => isUnsaved(item) && kept.get(item.id) !== item.text);
}
// Reloading the page would skip the app's own question. Closing the app does not come through here.
window.addEventListener('beforeunload', event => { if (allEditors().some(isUnsaved)) event.preventDefault(); });
