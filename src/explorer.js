/* Explorer cards: one folder each, as a tree that opens files and marks what changed. Loaded before
   renderer.js; functions read renderer state when called. A card is saved as a marked sticky note whose
   text is the folder's path. Only the path and the folders left open are saved. The host lists only
   folders the user opened in this run of the app. */
'use strict';
const isExplorer = item => item?.type === 'note' && !!item.explorer;
const EXPLORER_INTERVAL = 2000, EXPLORER_OPEN_LIMIT = 200;
const PREVIEWED = /\.(?:png|jpe?g|gif|webp|mp4|mov|m4v|webm)$/i;
const CHANGE_NAMES = { M: 'modified', A: 'added', D: 'deleted', R: 'renamed', U: 'untracked', C: 'conflicted' };
// The listing of each explorer card, by item ID, kept apart from its elements like `editorFiles`.
//   status  'loading', 'locked', 'failed', or 'open'
//   since   when the card was opened here; files written after that are marked as new
const explorers = new Map();
const allExplorers = () => canvasStates.flatMap(canvas => canvas.board.items).filter(isExplorer);
const joinPath = (folder, name) => (folder ? `${folder}/${name}` : name);

function mountExplorer(item, el, view) {
    const part = (tag, name) => { const element = document.createElement(tag); element.className = name; return element; };
    const button = (label, action, name) => {
        const control = document.createElement('button');
        control.type = 'button'; control.className = name ? 'icon-button' : 'button';
        if (name) { control.innerHTML = icon(name); control.title = label; control.setAttribute('aria-label', label); } else control.textContent = label;
        control.addEventListener('click', event => { event.stopPropagation(); action(); });
        return control;
    };
    const tree = {
        button,
        name: part('span', 'file-name'), branch: part('span', 'file-state'),
        refresh: button('Refresh', () => run(() => listExplorer(item)), 'refresh'),
        pin: button('Pin beside the canvas', () => { if (isPinned(item.id)) unpinTerminal(item.id); else pinTerminal(item.id); }, 'pin'),
        focus: button('Focus folder', () => setFocus(focused === item.id ? null : item.id), 'maximize'),
        close: button('Close folder', () => run(() => closeExplorer(item)), 'x'),
        list: part('div', 'explorer-tree'), message: part('div', 'file-message'), content: part('div', 'explorer-content')
    };
    const bar = part('div', 'file-bar'), symbol = part('span', 'file-icon');
    symbol.innerHTML = icon('folder');
    bar.append(symbol, tree.name, tree.branch, tree.refresh, tree.pin, tree.focus, tree.close);
    tree.content.append(tree.list, tree.message);
    for (const control of [tree.refresh, tree.pin, tree.focus, tree.close, tree.content]) {
        control.addEventListener('pointerdown', event => {
            if (event.button === 1) return;
            event.stopPropagation();
            if (event.button === 0 && !focused && selected !== item.id) select(item.id, { type: false });
        });
    }
    // Arrow keys move through the rows, not the board.
    tree.list.addEventListener('keydown', event => {
        if (editorLeavesKey(event)) return;
        event.stopPropagation();
        const rows = [...tree.list.children], at = rows.indexOf(event.target);
        const next = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: rows.length - 1 }[event.key];
        if (next === undefined) return;
        event.preventDefault();
        rows[Math.max(0, Math.min(rows.length - 1, next))]?.focus();
    });
    view.tree = tree;
    el.append(bar, tree.content);
    const open = explorers.get(item.id);
    if (open && open.path !== item.text) explorers.delete(item.id);
    if (editorsLive() && !explorers.has(item.id)) run(() => loadExplorer(item));
}

// The rows to show, folder by folder, with what changed in each.
function explorerRows(item, explorer) {
    const open = new Set(item.explorer.open || []), files = explorer.git?.files || [];
    const changes = new Map(files.filter(([path]) => path && !path.endsWith('/')));
    // An untracked folder is reported once, for everything in it.
    const covering = new Map(files.filter(([path]) => !path || path.endsWith('/')));
    const inherited = path => {
        for (let end = path.lastIndexOf('/'); end > 0; end = path.lastIndexOf('/', end - 1)) {
            const change = covering.get(path.slice(0, end + 1));
            if (change) return change;
        }
        return covering.get('');
    };
    // Found once for all rows: the folders that hold a change, and the deleted files of each folder.
    const touched = new Set(), deleted = new Map();
    for (const [path, change] of files) {
        for (let end = path.lastIndexOf('/', path.length - 2); end > 0; end = path.lastIndexOf('/', end - 1)) {
            const folder = path.slice(0, end);
            if (touched.has(folder)) break;
            touched.add(folder);
        }
        if (change !== 'D' || !changes.has(path)) continue;
        const folder = path.slice(0, Math.max(0, path.lastIndexOf('/')));
        if (!deleted.has(folder)) deleted.set(folder, []);
        deleted.get(folder).push(path);
    }
    const rows = [];
    const add = (folder, depth) => {
        const listing = explorer.listings?.[folder];
        if (!listing) return;
        const entries = listing.entries.map(entry => ({ ...entry, path: joinPath(folder, entry.name) }));
        const present = new Set(entries.map(entry => entry.path));
        // Deleted files are gone from the disk, and still worth seeing.
        for (const path of deleted.get(folder) || []) {
            if (!present.has(path)) entries.push({ name: path.slice(folder ? folder.length + 1 : 0), path, dir: false, deleted: true });
        }
        for (const entry of entries) {
            const change = changes.get(entry.path) || inherited(entry.dir ? `${entry.path}/` : entry.path);
            const expanded = entry.dir && open.has(entry.path);
            rows.push({
                path: entry.path, name: entry.name, dir: entry.dir, depth, expanded, deleted: !!entry.deleted, change,
                contains: entry.dir && !change && touched.has(entry.path),
                fresh: !entry.dir && entry.modified > explorer.since
            });
            if (expanded) add(entry.path, depth + 1);
        }
        if (listing.more) rows.push({ note: `${listing.more} more not shown`, depth });
    };
    add('', 0);
    return rows;
}

function explorerRow(item, row) {
    const element = document.createElement(row.note ? 'span' : 'button');
    element.style.paddingLeft = `${8 + row.depth * 14}px`;
    if (row.note) { element.className = 'explorer-note'; element.textContent = row.note; return element; }
    element.type = 'button';
    element.className = ['explorer-row', row.dir && 'directory', row.expanded && 'expanded', row.change && `change-${row.change}`,
        row.contains && 'contains-changes', row.fresh && 'fresh', row.deleted && 'deleted'].filter(Boolean).join(' ');
    element.dataset.path = row.path;
    if (row.dir) element.setAttribute('aria-expanded', String(row.expanded));
    const chevron = document.createElement('span'); chevron.className = 'explorer-chevron'; chevron.textContent = row.dir ? (row.expanded ? '▾' : '▸') : '';
    const name = document.createElement('span'); name.className = 'explorer-name'; name.textContent = row.name;
    const badge = document.createElement('span'); badge.className = 'explorer-badge'; badge.textContent = row.change || (row.contains ? '•' : '');
    element.append(chevron, name, badge);
    const states = [row.change && CHANGE_NAMES[row.change], row.contains && 'contains changes', row.fresh && 'changed since the folder was opened'].filter(Boolean);
    element.title = [row.path, ...states].join('\n');
    element.setAttribute('aria-label', [row.name, ...states].join(', '));
    element.addEventListener('click', event => { event.stopPropagation(); run(() => (row.dir ? toggleFolder(item, row.path) : openExplorerFile(item, row))); });
    return element;
}

function renderExplorer(item) {
    const view = itemViews.get(item.id)?.tree;
    if (!view) return;
    const explorer = explorers.get(item.id), status = explorer?.status || 'remote';
    renderHeaderButtons(view, item, 'Focus folder');
    setText(view.name, editorName(item.text));
    view.name.title = item.text;
    setText(view.branch, explorer?.git?.branch || '');
    view.refresh.disabled = status !== 'open';
    view.close.disabled = !!bridge?.remote && !remoteController();
    view.list.hidden = status !== 'open';
    view.message.hidden = status === 'open';
    if (status === 'open') {
        const rows = explorerRows(item, explorer), shown = JSON.stringify(rows);
        if (view.shownRows === shown) return;
        view.shownRows = shown;
        const focusedPath = view.list.contains(document.activeElement) ? document.activeElement.dataset.path : null;
        const top = view.list.scrollTop;
        view.list.replaceChildren(...rows.map(row => explorerRow(item, row)));
        view.list.scrollTop = top;
        if (focusedPath) [...view.list.children].find(row => row.dataset.path === focusedPath)?.focus({ preventScroll: true });
        return;
    }
    const message = `${status} ${explorer?.message || ''}`;
    if (view.shownMessage === message) return;
    view.shownMessage = message; view.shownRows = null;
    const text = document.createElement('p'), path = document.createElement('p'), actions = document.createElement('div');
    text.textContent = { remote: 'Folders open in the desktop app. This card keeps its place and path.', loading: 'Opening…',
        locked: 'Open this folder to browse it here. A workspace never reads your folders by itself.' }[status] || explorer.message;
    path.className = 'file-path'; path.textContent = status === 'loading' ? '' : item.text;
    if (status === 'locked' || status === 'failed') {
        actions.append(view.button(status === 'locked' ? 'Open folder' : 'Try again', () => run(() => loadExplorer(item, { open: true }))));
    }
    view.message.replaceChildren(text, path, actions);
}

async function loadExplorer(item, { open = false } = {}) {
    const explorer = { path: item.text, status: 'loading', since: Date.now() };
    explorers.set(item.id, explorer); renderExplorer(item);
    try {
        const result = await invoke('explorer-open', { path: explorer.path, open });
        if (explorers.get(item.id) !== explorer) return;
        if (result.locked) explorer.status = 'locked';
        else await listExplorer(item);
    } catch (error) { Object.assign(explorer, { status: 'failed', message: error.message }); }
    if (explorers.get(item.id) === explorer) renderExplorer(item);
}

async function listExplorer(item) {
    const explorer = explorers.get(item.id);
    if (!explorer) return;
    const turn = explorer.turn = (explorer.turn || 0) + 1;
    const result = await invoke('explorer-list', { path: explorer.path, folders: ['', ...(item.explorer.open || [])] });
    // A newer listing, asked for meanwhile, is on its way.
    if (explorers.get(item.id) !== explorer || explorer.turn !== turn) return;
    if (!result.folders['']) Object.assign(explorer, { status: 'failed', message: 'This folder was not found. It may have been moved or deleted.' });
    else Object.assign(explorer, { status: 'open', listings: result.folders, git: result.git });
    renderExplorer(item); watchExplorers();
}

async function toggleFolder(item, path) {
    const open = new Set(item.explorer.open || []);
    if (!open.delete(path)) {
        if (open.size >= EXPLORER_OPEN_LIMIT) { toast(`A card shows up to ${EXPLORER_OPEN_LIMIT} open folders.`); return; }
        open.add(path);
    }
    item.explorer = { open: [...open] };
    changed(); renderExplorer(item);
    await listExplorer(item);
}

async function openExplorerFile(item, row) {
    if (row.deleted) { toast(`“${row.name}” was deleted.`); return; }
    const reference = `${item.text.replace(/[\\/]$/, '')}${item.text.startsWith('/') ? '/' : '\\'}${item.text.startsWith('/') ? row.path : row.path.replaceAll('/', '\\')}`;
    if (PREVIEWED.test(row.name)) return previewFolderFile(item.text, reference);
    const { path } = await invoke('editor-link', { folder: item.text, reference });
    await openFilePath(path, { beside: item });
}

// Opens `folder` in a card, or goes to the card that shows it.
async function showExplorer(folder, { beside = null, point = null } = {}) {
    await whenBoardIdle();
    if (focused) setFocus(null);
    const shown = workspace.items.find(item => isExplorer(item) && item.text === folder);
    if (shown) {
        select(shown.id, { type: false });
        if (!isPinned(shown.id)) revealBounds(boundsOf(shown));
        if (explorers.get(shown.id)?.status !== 'open') await loadExplorer(shown, { open: true });
        return;
    }
    const { w, h } = ITEM_DEFAULTS.explorer, spot = cardSpot({ w, h }, beside, point);
    const item = { id: newId(), type: 'note', ...spot, w, h, text: folder, explorer: {} };
    // Its own listing starts here, so that the card mounts with its folder already opening.
    explorers.set(item.id, { path: folder, status: 'loading', since: Date.now() });
    if (!addItem(item)) { explorers.delete(item.id); return; }
    revealBounds(boundsOf(item));
    await loadExplorer(item, { open: true });
}
let pickingFolder = false;
// From a terminal, shows the folder it is in now. Otherwise asks for one.
async function openExplorer({ terminal = null, point = null } = {}) {
    if (!ready || !editorsLive() || pickingFolder || canvasLocked()) return;
    pickingFolder = true;
    let path;
    try { ({ path } = await invoke('explorer-open', terminal ? { id: terminal.id } : { pick: true })); }
    finally { pickingFolder = false; }
    if (path) await showExplorer(path, { beside: terminal, point });
}
function enterExplorer(item) {
    const view = itemViews.get(item.id)?.tree;
    (view?.list.hidden ? view.message.querySelector('button') : view?.list.children[0])?.focus({ preventScroll: true });
}
async function closeExplorer(item) {
    if ((bridge?.remote && !remoteController()) || boardBusy()) return;
    await whenBoardIdle();
    if (!findItem(item.id)) return;
    recordHistory(); removeItems([item.id]);
    viewport.focus({ preventScroll: true });
}
function forgetClosedExplorers() {
    if (!explorers.size) return;
    const open = new Set(allExplorers().map(item => item.id));
    for (const id of [...explorers.keys()]) if (!open.has(id)) explorers.delete(id);
}

let explorerTimer = null, explorerCheck = null;
function watchExplorers() {
    clearTimeout(explorerTimer);
    if ([...explorers.values()].some(explorer => explorer.status === 'open')) explorerTimer = setTimeout(checkExplorers, EXPLORER_INTERVAL);
}
// Only the cards on the current canvas are read again.
function checkExplorers() {
    return explorerCheck ||= (async () => {
        if (document.hidden) return;
        for (const item of workspace.items.filter(isExplorer)) {
            if (explorers.get(item.id)?.status === 'open') await listExplorer(item).catch(() => {});
        }
    })().finally(() => { explorerCheck = null; watchExplorers(); });
}
window.addEventListener('focus', () => { if (explorers.size) checkExplorers(); });
