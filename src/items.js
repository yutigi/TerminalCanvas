/* Board items: text labels, sticky notes, shapes, frames, images, and lines/connectors.
   Loaded before renderer.js. Only declarations live here; functions read renderer state when called. */
'use strict';
const Geometry = window.TerminalCanvasGeometry;
const itemViews = new Map();
const SVG_NS = 'http://www.w3.org/2000/svg';
const ITEM_LIMIT = 1000;
// Palettes and the nesting limit come from item-styles.js, which the host's validation also uses.
const { COLORS: ITEM_COLORS, FONT_SIZES: ITEM_FONT_SIZES, COLORED_TYPES, TEXT_TYPES, GROUP_DEPTH } = window.TerminalCanvasItemStyles;
const CREATION_TOOLS = Object.freeze(['text', 'note', 'rect', 'ellipse', 'frame', 'line', 'arrow']);
const ITEM_DEFAULTS = Object.freeze({
    text: { w: 220, h: 40, min: [40, 24] },
    note: { w: 200, h: 200, min: [80, 80] },
    rect: { w: 180, h: 110, min: [20, 20] },
    ellipse: { w: 150, h: 150, min: [20, 20] },
    frame: { w: 720, h: 460, min: [120, 80], max: 200000 },
    image: { w: 320, h: 240, min: [24, 24] },
    website: { w: 720, h: 520, min: [320, 200] }
});
const itemKind = item => (item.type === 'shape' ? item.shape : isWebsite(item) ? 'website' : item.type);
const clampCoordinate = n => Math.max(-100000, Math.min(100000, n));
const ITEM_SIZE_MAX = 8000;
// Frames grow to hold what they contain, so one may span the whole board.
const FRAME_SIZE_MAX = ITEM_DEFAULTS.frame.max;
const clampSize = (n, min, max = ITEM_SIZE_MAX) => Math.max(min, Math.min(max, n));
const newId = () => crypto.randomUUID();
// Notes and labels hold up to LONG_TEXT_LIMIT characters. Older versions reject a workspace whose `text`
// is longer than TEXT_LIMIT, so what does not fit there is saved in `moreText`, which they ignore.
// The host's validation uses the same limits.
const TEXT_LIMIT = 10000, LONG_TEXT_LIMIT = 100000;
const LONG_TEXT_TYPES = ['text', 'note'];
// Notes and text labels show a Markdown subset while they are not being edited; the
// editor always shows the raw source. markdown.js loads before this file.
const MARKDOWN_TYPES = ['text', 'note'];
const Markdown = window.TerminalCanvasMarkdown;
const itemText = item => (item.text ?? '') + (item.moreText ?? '');
const itemTextLimit = item => (LONG_TEXT_TYPES.includes(item.type) ? LONG_TEXT_LIMIT : TEXT_LIMIT);
function setItemText(item, text) {
    // Never split a surrogate pair: half of one is not valid in a workspace file.
    const end = text.length > TEXT_LIMIT && /[\uD800-\uDBFF]/.test(text[TEXT_LIMIT - 1]) ? TEXT_LIMIT - 1 : TEXT_LIMIT;
    item.text = text.slice(0, end);
    if (text.length > end) item.moreText = text.slice(end);
    else delete item.moreText;
}
// Text taller than LONG_TEXT_HEIGHT widens an item that still has its default width to a comfortable
// line length. A note then grows with its text up to NOTE_GROW_HEIGHT and scrolls beyond that.
const LONG_TEXT_WIDTH = 600, LONG_TEXT_HEIGHT = 400, NOTE_GROW_HEIGHT = 800;
// The bridge supplies this webview's asset scheme.
const assetUrl = name => `${window.terminalCanvas?.assetPrefix ?? 'tc-asset://images/'}${encodeURIComponent(name)}`;
const findItem = id => workspace.items.find(item => item.id === id);
const findCard = id => workspace.cards.find(card => card.id === id);
const findElement = id => findCard(id) || findItem(id);
const elementNode = id => sessions.get(id)?.element || itemViews.get(id)?.element;
const zOf = id => Number(elementNode(id)?.style.zIndex) || 0;
// What a connector end needs from the element it attaches to. Lines cannot be attached to.
// A bundled terminal's connectors meet its own pane.
function attachGeometry(e, board = workspace) {
    if (!e || e.type === 'line') return null;
    const pane = e.type === 'terminal' ? bundlePane(e.id, board) : null;
    return { bounds: pane ? pane.rect : { x: e.x, y: e.y, w: e.w, h: e.h }, ellipse: e.type === 'shape' && e.shape === 'ellipse' };
}
const attachTarget = (id, board = workspace) => attachGeometry(board.cards.find(card => card.id === id) || board.items.find(item => item.id === id), board);
const linePoints = (line, board) => Geometry.resolveLine(line, id => attachTarget(id, board));
function boundsOf(e) {
    if (e.type !== 'line') return { x: e.x, y: e.y, w: e.w, h: e.h };
    const { start, end } = linePoints(e);
    return Geometry.boundsOfPoints([start, end]);
}
function elementRecords() {
    return [...workspace.cards, ...workspace.items].map(e => ({ id: e.id, groups: e.groups, bounds: boundsOf(e), z: zOf(e.id), line: e.type === 'line' }));
}
function setGroups(e, path) {
    if (path.length) e.groups = path;
    else delete e.groups;
}
// Removing elements can leave a group with one member; such a group no longer groups anything.
function pruneGroups(board = workspace) {
    const elements = [...board.cards, ...board.items];
    Geometry.pruneGroupPaths(elements).forEach((path, index) => setGroups(elements[index], path));
}
// Frames grow to keep what they held when a move or resize of `ids` began. `fit(free)` follows each
// step; with `free` (Alt held, placing freely) the frames keep their starting size, so a child can
// leave one. `reset()` puts them back. The gesture's undo step already holds the starting sizes.
function frameFitter(ids) {
    const records = [...workspace.cards, ...workspace.items].filter(e => e.type !== 'line')
        .map(e => ({ id: e.id, bounds: boundsOf(e), frame: e.type === 'frame' }));
    const holders = Geometry.frameHolders(ids, records);
    const apply = fitted => {
        let changed = false;
        for (const { id, bounds } of fitted) {
            const frame = findItem(id);
            if (!frame || ['x', 'y', 'w', 'h'].every(key => frame[key] === bounds[key])) continue;
            Object.assign(frame, bounds); renderItem(frame); changed = true;
        }
        if (changed) renderLines();
    };
    const current = id => { const e = findElement(id); return e && { bounds: boundsOf(e), frame: e.type === 'frame' }; };
    return {
        fit: (free = false) => { if (holders.length) apply(free ? holders : Geometry.fitFrames(holders, current, { maxSize: FRAME_SIZE_MAX })); },
        reset: () => apply(holders)
    };
}
// Grows or shrinks a frame to fit snugly around everything fully inside it, as one undo step.
function fitFrame(frame) {
    if (focused || boardBusy() || !findItem(frame.id)) return;
    const records = [...workspace.cards, ...workspace.items].map(e => ({ id: e.id, bounds: boundsOf(e), frame: e.type === 'frame' }));
    const inside = new Set(Geometry.frameContents({ id: frame.id, bounds: boundsOf(frame) }, records));
    const { min, max } = ITEM_DEFAULTS.frame;
    const bounds = Geometry.fitFrameToContents(records.filter(r => inside.has(r.id)), { min: { w: min[0], h: min[1] }, maxSize: max });
    if (!bounds) return toast('Nothing is inside this frame to fit it to.');
    recordChange(() => Object.assign(frame, bounds));
    renderItem(frame); renderLines(); renderSelectionBox(); renderMinimap(); changed();
}
function attachableAt(point, exclude) {
    return Geometry.topmostAt(point, elementRecords().filter(r => !r.line && r.id !== exclude))?.id || null;
}
function toWorld(event) {
    const rect = viewport.getBoundingClientRect(), { x, y, z } = workspace.camera;
    return { x: clampCoordinate((event.clientX - rect.left - x) / z), y: clampCoordinate((event.clientY - rect.top - y) / z) };
}
// The part of the world the viewport shows.
function visibleWorld() {
    const { x, y, z } = workspace.camera;
    return { x: -x / z, y: -y / z, w: viewport.clientWidth / z, h: viewport.clientHeight / z };
}
function viewportCenterWorld() {
    const { x, y, z } = workspace.camera;
    return { x: (viewport.clientWidth / 2 - x) / z, y: (viewport.clientHeight / 2 - y) / z };
}
// Snapping. Moves and resizes line up with the grid and with the other elements in view. The snap
// distance and the guide markers' offset stay the same on screen at every zoom.
const SNAP_DISTANCE = 6, SNAP_MARKER_GAP = 10;
// What a drag of the elements `ids` snaps to: every other element in view, except lines.
function snapTargets(ids) {
    const moving = new Set(ids), view = visibleWorld();
    return [...workspace.cards, ...workspace.items].filter(e => e.type !== 'line' && !moving.has(e.id))
        .map(boundsOf).filter(b => Geometry.intersects(view, b));
}
// How a drag snaps at this moment, or null while snapping is off or Alt is held.
function snapOptions(event) {
    if (!snapPreferences.enabled || event?.altKey) return null;
    const z = workspace.camera.z;
    return { threshold: SNAP_DISTANCE / z, grid: snapPreferences.grid, gap: SNAP_MARKER_GAP / z };
}
// The world offset that snaps a moved selection, whose bounds would otherwise be `rect`.
function snapMoveOffset(rect, targets, event) {
    const options = snapOptions(event);
    if (!options) { renderSnapGuides([]); return { x: 0, y: 0 }; }
    const snapped = Geometry.snapMove(rect, targets, options);
    renderSnapGuides(snapped.guides);
    return { x: snapped.x - rect.x, y: snapped.y - rect.y };
}
// The size a resize snaps to. `limits` holds `axes`, `min`, and `max` for Geometry.snapResize.
function snapResizeTo(rect, targets, event, limits) {
    const options = snapOptions(event);
    if (!options) { renderSnapGuides([]); return { w: rect.w, h: rect.h }; }
    const snapped = Geometry.snapResize(rect, targets, { ...options, ...limits });
    renderSnapGuides(snapped.guides);
    return { w: snapped.w, h: snapped.h };
}
// Guides are world-space segments; their thickness follows the zoom in CSS, so they stay one pixel wide.
function renderSnapGuides(guides) {
    const layer = $('#snap-guides');
    if (!guides.length && !layer.children.length) return;
    layer.replaceChildren(...guides.map(guide => {
        const el = document.createElement('div'), vertical = guide.x1 === guide.x2;
        el.className = `snap-guide ${vertical ? 'vertical' : 'horizontal'}${guide.size ? ' size' : ''}`;
        Object.assign(el.style, { left: `${guide.x1}px`, top: `${guide.y1}px`, width: `${guide.x2 - guide.x1}px`, height: `${guide.y2 - guide.y1}px` });
        return el;
    }));
}
function svgNode(tag, className) {
    const node = document.createElementNS(SVG_NS, tag);
    node.setAttribute('class', className);
    return node;
}
function mountItem(item) {
    if (item.type === 'line') return mountLine(item);
    const el = document.createElement('div');
    el.className = `canvas-item item-${isWebsite(item) ? 'website' : item.type}${item.type === 'shape' ? ` shape-${item.shape}` : ''}`;
    el.dataset.id = item.id;
    const view = { element: el };
    if (item.type === 'frame') {
        view.title = document.createElement('div'); view.title.className = 'frame-title';
        const fit = document.createElement('button');
        fit.type = 'button'; fit.className = 'frame-fit'; fit.innerHTML = icon('scan');
        fit.title = 'Fit frame to its contents'; fit.setAttribute('aria-label', 'Fit frame to its contents');
        // Pressing the button neither selects nor drags the frame, nor pans the canvas.
        fit.addEventListener('pointerdown', event => event.stopPropagation());
        fit.addEventListener('click', event => { event.stopPropagation(); fitFrame(item); });
        el.append(view.title, fit);
    } else if (item.type === 'image') {
        const img = document.createElement('img');
        img.alt = ''; img.draggable = false;
        img.addEventListener('error', () => el.classList.add('missing'));
        img.src = assetUrl(item.asset);
        const missing = document.createElement('span'); missing.className = 'image-missing'; missing.textContent = 'Image unavailable';
        el.append(img, missing);
    } else if (isWebsite(item)) {
        mountWebsite(item, el, view);
    } else {
        view.text = document.createElement('div'); view.text.className = 'item-body';
        el.append(view.text);
    }
    const resize = document.createElement('div');
    resize.className = 'item-resize'; resize.title = 'Drag to resize';
    el.append(resize);
    itemViews.set(item.id, view);
    if (item.type !== 'frame') el.style.zIndex = String(++topCardZIndex);
    world.append(el);
    renderItem(item);
    // Frames are grabbed by their title so the empty area inside them still pans the canvas.
    const grab = view.title || el;
    grab.addEventListener('pointerdown', event => {
        // Dragging the scrollbar of a long text scrolls it instead of moving the item.
        // So does the sideways scrollbar of a code block inside it.
        const target = event.target, code = target?.tagName === 'PRE';
        if (view.text && ((target === view.text && target.offsetWidth > target.clientWidth && event.offsetX >= target.clientWidth)
            || (code && target.offsetHeight > target.clientHeight && event.offsetY >= target.clientHeight))) {
            event.stopPropagation();
            if (!focused && !selection.has(item.id)) select(item.id);
            return;
        }
        pointerOnElement(event, item.id, grab);
    });
    grab.addEventListener('dblclick', () => { if (item.type === 'frame') editFrameTitle(item); else if (view.text) startEditing(item.id); });
    resize.addEventListener('pointerdown', event => { event.stopPropagation(); resizeItem(event, item, resize); });
    return view;
}
function mountLine(item) {
    const group = svgNode('g', 'canvas-line');
    group.dataset.id = item.id;
    const hit = svgNode('path', 'line-hit'), stroke = svgNode('path', 'line-stroke'), head = svgNode('path', 'line-head');
    const handles = ['start', 'end'].map(end => {
        const handle = svgNode('circle', 'line-handle');
        handle.setAttribute('r', '6'); handle.dataset.end = end;
        handle.addEventListener('pointerdown', event => { event.stopPropagation(); dragEndpoint(event, item, end, handle); });
        return handle;
    });
    const pulse = svgNode('path', 'pointer-pulse'), label = svgNode('text', 'pointer-label'), title = svgNode('title');
    pulse.setAttribute('pathLength', '1');
    group.append(title, hit, stroke, pulse, head, label, ...handles);
    $('#line-layer').append(group);
    const view = { element: group, hit, stroke, head, handles, pulse, label, title };
    itemViews.set(item.id, view);
    hit.addEventListener('pointerdown', event => pointerOnElement(event, item.id, hit));
    renderLine(item);
    return view;
}
function applyItemStyle(item, element) {
    element.classList.toggle('colored', !!item.color);
    for (const color of ITEM_COLORS) element.classList.toggle(`color-${color}`, item.color === color);
    for (const size of ITEM_FONT_SIZES) element.classList.toggle(`size-${size}`, item.fontSize === size);
}
function renderItem(item) {
    const view = itemViews.get(item.id);
    if (!view) return;
    if (item.type === 'line') return renderLine(item);
    applyItemStyle(item, view.element);
    Object.assign(view.element.style, { left: `${item.x}px`, top: `${item.y}px`, width: `${item.w}px`, height: `${item.h}px` });
    // Larger frames sit further back so a frame drawn around smaller ones never hides them.
    if (item.type === 'frame') { view.element.style.zIndex = String(-1 - Math.round(item.w * item.h / 100)); view.title.textContent = item.title; }
    else if (view.site) renderWebsite(item);
    else if (view.text && !view.editor) {
        // Moves and resizes render every frame, so long text is laid out again only when it changes.
        const text = itemText(item);
        if (view.shownText !== text) showItemText(item, view, text);
    }
    placeDockGhost(item);
}
// markdown.js builds every element with createElement and textContent, so a note from
// untrusted output can never inject HTML; links, images and video chips call back into
// the host's link and preview rules.
function showItemText(item, view, text) {
    view.shownText = text;
    view.refreshText = () => showItemText(item, view, text);
    const markdown = !!Markdown && MARKDOWN_TYPES.includes(item.type) && !!text.trim();
    view.text.classList.toggle('item-markdown', markdown);
    if (!markdown) { view.text.textContent = text; return; }
    try {
        Markdown.render(view.text, text, {
            link: openNoteLink, media: noteMediaMode, image: enlargeNoteImage, video: playNoteVideo,
            load: (image, src, failed) => loadNoteMedia(image, src, failed, () => refitLabel(item.id, view))
        });
    } catch {
        // Whatever goes wrong with one note's formatting, its text shows and the board opens.
        view.text.classList.remove('item-markdown');
        view.text.textContent = text;
    }
}
// Applies a changed web-media preference to the notes already on the boards.
function refreshNoteMedia() {
    for (const view of itemViews.values()) {
        if (!view.refreshText || !view.shownText.includes('![')) continue;
        const scrolled = view.text.scrollTop;
        view.refreshText();
        if (scrolled) view.text.scrollTop = scrolled;
    }
}
const remoteMedia = src => /^https?:\/\//i.test(src);
// Remote media is fetched only while the web-media preference is on, which is the consent for
// loading it without a click; otherwise a note offers its address as a link. A browser client
// cannot read media through the host at all.
function noteMediaMode(src) {
    const remote = remoteMedia(src);
    if (bridge?.remote) return remote ? 'link' : 'unavailable';
    return remote && !showWebPreviewShortcuts ? 'link' : 'load';
}
// A note has no terminal, so media payloads carry no `id`: remote fetches ignore the
// directory, and local paths resolve against the app folder beside absolute and ~
// paths. The host validates every path and URL again before reading it.
const noteMediaPayload = src => remoteMedia(src) ? { imagePath: src, internet: true } : { imagePath: src };
// Note links open like terminal links: the system browser on desktop, a noopener
// window in the remote webview. Markdown passes only trusted primary clicks and key presses.
function openNoteLink(event, uri) {
    if (!event.isTrusted) return;
    if (bridge?.remote) { if (URL.canParse(uri)) window.open(new URL(uri).href, '_blank', 'noopener,noreferrer'); return; }
    run(() => invoke('open-link', uri));
}
// Inline images load through the same preview rules the terminal gallery uses. Nobody clicked
// for a local one, so the host holds it to the limits of an automatic preview.
function loadNoteMedia(image, src, failed, loaded) {
    const result = remoteMedia(src)
        ? previewDownloads.get(src, () => invoke('open-link', noteMediaPayload(src)))
        : invoke('open-link', { ...noteMediaPayload(src), automatic: true });
    image.addEventListener('load', loaded);
    result.then(data => {
        if (!image.isConnected) return;
        if (typeof data?.image !== 'string') throw new Error('This image could not be read.');
        image.src = data.image;
    }).catch(error => {
        if (!image.isConnected) return;
        failed(error); loaded();
    });
}
// Clicking a note image or video chip opens the shared preview dialog, unless the user moved on
// while it loaded: to another dialog, canvas, preview or text field.
function beginNotePreview(src) {
    if (!ready || editing || document.querySelector('dialog[open]')) return null;
    dismissTerminalImage(false);
    const request = terminalImageRequest = { session: undefined, path: src };
    const canvas = activeCanvas, focus = document.activeElement;
    return {
        request,
        current() {
            if (terminalImageRequest !== request) return false;
            const active = document.activeElement;
            const typing = active !== focus && !!active?.closest?.('input,textarea,select,[contenteditable="true"]');
            if (!editing && !typing && activeCanvas === canvas && !document.querySelector('dialog[open]')) return true;
            dismissTerminalImage(false);
            return false;
        },
        fail(error) {
            if (terminalImageRequest !== request) return;
            dismissTerminalImage(false);
            toast(error.message);
        }
    };
}
async function enlargeNoteImage(event, src) {
    const preview = beginNotePreview(src);
    if (!preview) return;
    try {
        const result = await invoke('open-link', noteMediaPayload(src));
        if (!preview.current()) return;
        if (typeof result?.image !== 'string') throw new Error('This image could not be read.');
        terminalImage.src = result.image;
        try { await terminalImage.decode(); }
        catch { throw new Error('Could not display this image. The file may be damaged.'); }
        if (!preview.current()) return;
        $('#terminal-image-title').textContent = 'Image preview';
        $('#terminal-image-path').textContent = src;
        terminalImageDialog.append(terminalImage);
        terminalImagePreview.hidden = true;
        terminalImage.hidden = false;
        terminalImageStatus.hidden = true;
        terminalImageDialog.showModal();
    } catch (error) { preview.fail(error); }
}
async function playNoteVideo(event, src, chip) {
    const preview = beginNotePreview(src);
    if (!preview) return;
    const { request } = preview;
    if (chip) chip.disabled = true;
    try {
        const result = await invoke('open-link', noteMediaPayload(src));
        if (!preview.current()) return;
        const content = previews.video(result.video);
        request.content = content;
        content.onerror = () => { if (terminalImageRequest === request) $('#terminal-image-title').textContent = 'This video codec cannot be played here.'; };
        $('#terminal-image-title').textContent = 'Video preview';
        $('#terminal-image-path').textContent = src;
        terminalImageDialog.append(content);
        terminalImageDialog.showModal();
    } catch (error) { preview.fail(error); }
    finally { if (chip?.isConnected) chip.disabled = false; }
}
function renderLine(item) {
    const view = itemViews.get(item.id);
    if (!view) return;
    const { start, end } = linePoints(item);
    applyItemStyle(item, view.element);
    const path = `M${start.x} ${start.y}L${end.x} ${end.y}`;
    view.hit.setAttribute('d', path);
    view.stroke.setAttribute('d', path);
    // Match the old marker at its fixed 2px stroke: 7 * 2 / 10 = 1.4 units,
    // anchored at refX 9. Draw directly because WebKit cannot paint context-stroke.
    view.head.style.display = item.arrow ? '' : 'none';
    view.head.setAttribute('d', item.arrow ? 'M-12.6 -7L1.4 0L-12.6 7Z' : '');
    if (item.arrow) {
        const angle = Math.atan2(end.y - start.y, end.x - start.x) * 180 / Math.PI;
        view.head.setAttribute('transform', `translate(${end.x} ${end.y}) rotate(${angle})`);
    }
    renderPointerLine(item, view, start, end);
    view.element.classList.toggle('attached', !!(item.start.id || item.end.id));
    [start, end].forEach((point, index) => { view.handles[index].setAttribute('cx', String(point.x)); view.handles[index].setAttribute('cy', String(point.y)); });
}
function renderLines() { for (const item of workspace.items) if (item.type === 'line') renderLine(item); }
function placeElement(e) { if (e.type === 'terminal') renderCardGeometry(e); else renderItem(e); }
function disposeItem(id) {
    const view = itemViews.get(id);
    if (!view) return;
    view.element.remove();
    itemViews.delete(id);
    if (view.site) watchWebsites();
}
// Connectors keep their last drawn position when the element they point at is removed.
function detachConnectors(ids, board = workspace) {
    const removed = new Set(ids);
    for (const line of board.items) {
        if (line.type !== 'line' || removed.has(line.id)) continue;
        const points = linePoints(line, board);
        if (removed.has(line.start.id)) line.start = points.start;
        if (removed.has(line.end.id)) line.end = points.end;
    }
}
// Arrows with either end on one of `ids`. A closed terminal takes these with it; plain lines are only detached.
function attachedArrows(ids, board = workspace) {
    const targets = new Set(ids);
    return board.items
        .filter(item => item.type === 'line' && item.arrow && (targets.has(item.start.id) || targets.has(item.end.id)))
        .map(item => item.id);
}
function removeItems(ids) {
    const targets = ids.filter(id => findItem(id));
    if (!targets.length) return;
    detachConnectors(targets);
    for (const id of targets) { disposeItem(id); selection.delete(id); }
    workspace.items = workspace.items.filter(item => !targets.includes(item.id));
    pruneGroups();
    if (targets.includes(selected)) selected = [...selection].at(-1) ?? null;
    pruneDock();
    applySelection(); renderLines(); changed();
}
// Adds items as one undoable step and selects them. `edit` opens a single new item for typing.
function addItems(list, { edit = false } = {}) {
    if (workspaceItemCount() + list.length > ITEM_LIMIT) { toast('A workspace can contain up to 1,000 canvas items.'); return null; }
    const before = snapshotBoard();
    commitHistory(before);
    workspace.items.push(...list);
    list.forEach(mountItem);
    if (list.length === 1) select(list[0].id);
    else setSelection(list.map(item => item.id));
    renderLines(); changed();
    if (edit && list.length === 1) startEditing(list[0].id, { created: before });
    return list;
}
function addItem(item, options) { return addItems([item], options)?.[0] ?? null; }
function makeItem(kind, rect) {
    const item = { id: newId(), x: clampCoordinate(rect.x), y: clampCoordinate(rect.y), w: rect.w, h: rect.h };
    if (kind === 'rect' || kind === 'ellipse') return { ...item, type: 'shape', shape: kind, text: '' };
    if (kind === 'frame') return { ...item, type: 'frame', title: `Frame ${workspace.items.filter(i => i.type === 'frame').length + 1}` };
    return { ...item, type: kind, text: '' };
}
// Creation tools: click for a default size, or drag to draw. Lines attach to whatever they start or end on.
function beginCreate(event) {
    const kind = activeTool, start = toWorld(event);
    if (workspaceItemCount() >= ITEM_LIMIT) return toast('A workspace can contain up to 1,000 canvas items.');
    if (kind === 'line' || kind === 'arrow') {
        const from = attachableAt(start);
        recordHistory();
        const line = { id: newId(), type: 'line', start: from ? { id: from } : start, end: { ...start }, arrow: kind === 'arrow' };
        workspace.items.push(line);
        mountLine(line);
        beginDrag(viewport, event, (_dx, _dy, e) => { line.end = toWorld(e); renderLine(line); }, (moved, e) => {
            if (!moved) line.end = { x: clampCoordinate(start.x + 160), y: start.y };
            else { const to = attachableAt(toWorld(e), from); if (to) line.end = { id: to }; }
            setTool('select'); select(line.id); renderMinimap(); changed();
        });
        return;
    }
    const draft = $('#draft'), defaults = ITEM_DEFAULTS[kind];
    const place = rect => Object.assign(draft.style, { left: `${rect.x}px`, top: `${rect.y}px`, width: `${rect.w}px`, height: `${rect.h}px` });
    draft.hidden = false; place({ ...start, w: 0, h: 0 });
    beginDrag(viewport, event, (_dx, _dy, e) => place(Geometry.rectFromPoints(start, toWorld(e))), (moved, e) => {
        draft.hidden = true;
        const rect = moved ? Geometry.rectFromPoints(start, toWorld(e))
            : kind === 'text' ? { x: start.x, y: start.y - defaults.h / 2, w: defaults.w, h: defaults.h }
            : { x: start.x - defaults.w / 2, y: start.y - defaults.h / 2, w: defaults.w, h: defaults.h };
        rect.w = clampSize(rect.w, defaults.min[0], defaults.max); rect.h = clampSize(rect.h, defaults.min[1], defaults.max);
        setTool('select');
        addItem(makeItem(kind, rect), { edit: kind === 'text' || kind === 'note' });
    });
}
function resizeItem(event, item, handle) {
    if (event.button !== 0 || focused) return;
    if (!selection.has(item.id)) select(item.id);
    const { min, max = ITEM_SIZE_MAX } = ITEM_DEFAULTS[itemKind(item)], start = { w: item.w, h: item.h }, ratio = item.w / item.h, z = workspace.camera.z;
    const image = item.type === 'image', targets = snapTargets([item.id]), frames = frameFitter([item.id]);
    // A label sized by hand keeps that size when its images finish loading.
    itemViews.get(item.id).refit = false;
    beginDrag(handle, event, (dx, dy, e) => {
        const raw = { x: item.x, y: item.y, w: clampSize(start.w + dx / z, min[0], max), h: clampSize(start.h + dy / z, min[1], max) };
        // An image keeps its proportions, so only its width snaps.
        const size = snapResizeTo(raw, targets, e, { axes: image ? ['x'] : ['x', 'y'], min: { w: min[0], h: min[1] }, max: { w: max, h: max } });
        item.w = clampSize(size.w, min[0], max);
        item.h = image ? clampSize(item.w / ratio, min[1]) : clampSize(size.h, min[1], max);
        renderItem(item); frames.fit(e.altKey); renderLines(); renderSelectionBox();
    }, moved => { if (moved) { renderMinimap(); changed(); } }, { history: true });
}
function dragEndpoint(event, line, which, handle) {
    if (line.hook) return toast('Remove the hook before reconnecting this arrow.');
    if (event.button !== 0 || focused) return;
    const other = which === 'start' ? 'end' : 'start';
    const original = line[which];
    beginDrag(handle, event, (_dx, _dy, e) => { line[which] = toWorld(e); renderLine(line); renderSelectionBox(); }, (moved, e) => {
        if (!moved) { line[which] = original; renderLine(line); return; }
        const target = attachableAt(toWorld(e), line[other].id);
        if (target) line[which] = { id: target };
        renderLine(line); renderSelectionBox(); renderMinimap(); changed();
    }, { history: true });
}
// Text, note, and shape content is plain text edited in place; empty text labels are removed.
// `created` is the history step that added a new item, so typing its first text is part of that step.
function startEditing(id, { created = null } = {}) {
    const item = findItem(id), view = itemViews.get(id);
    if (!item || !view?.text || editing) return;
    editing = id;
    view.session = { created, before: created ? null : snapshotBoard(), w: item.w, h: item.h };
    const editor = document.createElement('textarea');
    editor.className = 'item-editor'; editor.value = itemText(item); editor.maxLength = itemTextLimit(item);
    editor.setAttribute('aria-label', item.type === 'note' ? 'Sticky note text' : item.type === 'shape' ? 'Shape text' : 'Text label');
    const scrolled = view.text.scrollTop;
    view.editor = editor; view.text.hidden = true;
    view.element.classList.add('editing');
    view.element.append(editor);
    editor.addEventListener('pointerdown', event => event.stopPropagation());
    editor.addEventListener('keydown', event => {
        event.stopPropagation();
        if (event.key === 'Escape' || (event.key === 'Enter' && (event.ctrlKey || event.metaKey))) { event.preventDefault(); editor.blur(); }
    });
    // `maxLength` alone would cut a long paste off without a word.
    editor.addEventListener('paste', event => refuseLongText(event, item, editor, event.clipboardData?.getData('text/plain')));
    editor.addEventListener('beforeinput', event => refuseLongText(event, item, editor,
        event.inputType === 'insertLineBreak' ? '\n' : event.data ?? event.dataTransfer?.getData('text/plain')));
    editor.addEventListener('input', () => fitEditedText(item, editor));
    editor.addEventListener('blur', () => finishEditing(id), { once: true });
    editor.focus(); editor.select();
    if (scrolled) editor.scrollTop = scrolled;
    // A note someone made smaller than its text keeps that size and scrolls.
    view.session.fits = !(editor.scrollHeight > editor.clientHeight);
}
// Refuses an insertion that would not fit, and says so, rather than dropping the end of it.
function refuseLongText(event, item, editor, added) {
    if (!added) return;
    const limit = itemTextLimit(item), selected = (editor.selectionEnd ?? 0) - (editor.selectionStart ?? 0);
    const length = editor.value.length - selected + added.replace(/\r\n?/g, '\n').length;
    if (length <= limit) return;
    event.preventDefault();
    const name = item.type === 'note' ? 'A sticky note' : item.type === 'text' ? 'A text label' : 'A shape', count = n => n.toLocaleString('en-US');
    toast(`${name} holds up to ${count(limit)} characters, and this would make ${count(length)}. Nothing was added.`);
}
// A text label's height follows its content when its text size changes.
function fitTextLabel(item) {
    const element = itemViews.get(item.id)?.element;
    if (!element || item.type !== 'text') return;
    element.style.height = 'auto';
    const height = element.offsetHeight;
    if (height) item.h = clampSize(Math.ceil(height), ITEM_DEFAULTS.text.min[1]);
    renderItem(item);
}
// An edited label is measured again when an image in it loads or fails. Opening a workspace never resizes one.
function refitLabel(id, view) {
    const item = findItem(id);
    if (!view.refit || !item || editing === id || itemViews.get(id) !== view) return;
    const height = item.h;
    fitTextLabel(item);
    if (item.h === height) return;
    renderLines(); renderSelectionBox(); renderMinimap(); changed();
}
// The height the editor's text needs at `width`, measured without the scrollbar, which would narrow it.
function editedTextHeight(item, editor, width) {
    const element = itemViews.get(item.id).element, scrolled = editor.scrollTop;
    element.style.width = `${width}px`;
    Object.assign(editor.style, { height: '0px', overflow: 'hidden' });
    const height = editor.scrollHeight;
    Object.assign(editor.style, { height: '', overflow: '' });
    element.style.width = `${item.w}px`;
    editor.scrollTop = scrolled;
    return height ? Math.ceil(height) + 2 : 0;
}
// Labels follow their text's height. Notes only grow, and never below the size the edit began with.
function fitEditedText(item, editor) {
    const session = itemViews.get(item.id).session, note = item.type === 'note';
    if (!LONG_TEXT_TYPES.includes(item.type) || (note && !session.fits)) return;
    let width = session.w, height = editedTextHeight(item, editor, width);
    if (!height) return;
    if (width === ITEM_DEFAULTS[item.type].w && height > LONG_TEXT_HEIGHT) {
        width = LONG_TEXT_WIDTH;
        height = editedTextHeight(item, editor, width);
    }
    const scrolled = editor.scrollTop;
    item.w = width;
    item.h = note ? Math.max(session.h, Math.min(height, NOTE_GROW_HEIGHT)) : clampSize(height, ITEM_DEFAULTS.text.min[1]);
    renderItem(item); renderLines(); renderSelectionBox();
    editor.scrollTop = scrolled;
}
function finishEditing(id) {
    const item = findItem(id), view = itemViews.get(id);
    editing = null;
    if (!item || !view?.editor) return;
    const session = view.session || {};
    view.session = null;
    const text = view.editor.value.replace(/\r\n?/g, '\n').replace(/[\x00-\x08\x0b-\x1f]/g, '');
    const edited = text !== itemText(item), scrolled = view.editor.scrollTop;
    setItemText(item, text);
    // Typing refits the item as it goes; an edit that ends with the original text keeps the original size.
    if (edited) { view.session = session; fitEditedText(item, view.editor); view.session = null; }
    else if (session.h && (item.w !== session.w || item.h !== session.h)) {
        item.w = session.w; item.h = session.h;
        renderItem(item); renderLines(); renderSelectionBox();
    }
    view.editor.remove(); view.editor = null;
    view.text.hidden = false; view.element.classList.remove('editing');
    if (item.type === 'text' && !text.trim()) {
        if (session.created) discardHistory(session.created);
        else if (session.before) commitHistory(session.before);
        return removeItems([id]);
    }
    if (edited && session.before) commitHistory(session.before);
    renderItem(item);
    if (edited && item.type === 'text') {
        // The editor measured the raw source; headings, lists and images take a different height.
        view.refit = true;
        fitTextLabel(item); renderLines(); renderSelectionBox();
    }
    if (scrolled) view.text.scrollTop = scrolled;
    changed();
}
function editFrameTitle(item) {
    const view = itemViews.get(item.id);
    if (!view || editing) return;
    editing = item.id;
    const before = snapshotBoard();
    const input = document.createElement('input');
    input.className = 'frame-title-editor'; input.value = item.title; input.maxLength = 100;
    input.setAttribute('aria-label', 'Frame title');
    view.title.hidden = true; view.element.append(input);
    input.addEventListener('pointerdown', event => event.stopPropagation());
    input.addEventListener('keydown', event => { event.stopPropagation(); if (event.key === 'Enter' || event.key === 'Escape') { event.preventDefault(); input.blur(); } });
    input.addEventListener('blur', () => {
        editing = null;
        const title = input.value.replace(/[\x00-\x1f]/g, ' ').trim() || 'Frame';
        if (title !== item.title) commitHistory(before);
        item.title = title;
        input.remove(); view.title.hidden = false;
        renderItem(item); changed();
    }, { once: true });
    input.focus(); input.select();
}
function placeImage(asset, point) {
    return new Promise(resolve => {
        const probe = new Image();
        const finish = (width, height) => {
            const scale = Math.min(1, 480 / Math.max(width, height));
            const w = clampSize(Math.round(width * scale), ITEM_DEFAULTS.image.min[0]), h = clampSize(Math.round(height * scale), ITEM_DEFAULTS.image.min[1]);
            // An import can finish mid-gesture: wait for any drag, and finish a text edit first.
            whenBoardIdle().then(() => {
                if (editing) document.activeElement?.blur();
                resolve(addItem({ id: newId(), type: 'image', asset, x: clampCoordinate(point.x - w / 2), y: clampCoordinate(point.y - h / 2), w, h }));
            });
        };
        probe.onload = () => finish(probe.naturalWidth || ITEM_DEFAULTS.image.w, probe.naturalHeight || ITEM_DEFAULTS.image.h);
        probe.onerror = () => finish(ITEM_DEFAULTS.image.w, ITEM_DEFAULTS.image.h);
        probe.src = assetUrl(asset);
    });
}
// Counts imports between storing an image and placing it, when cleanup would see it as unused.
let imageImports = 0;
async function importing(task) {
    imageImports++;
    try { return await task(); } finally { imageImports--; }
}
// Image bytes go to the desktop host, which validates and stores them; the workspace keeps only the name.
function importImageFiles(files, point) {
    return importing(async () => {
        const images = [...files].filter(file => /^image\//.test(file.type));
        for (const [index, file] of images.entries()) {
            if (file.size > 15 * 1024 * 1024) { toast(`${file.name || 'Image'} is larger than 15 MB.`); continue; }
            const { asset } = await invoke('import-image', { bytes: new Uint8Array(await file.arrayBuffer()) });
            await placeImage(asset, { x: point.x + index * 24, y: point.y + index * 24 });
        }
        return images.length;
    });
}
// Images still in use: the workspace, its undo and redo steps, and copied items waiting to be pasted.
function referencedImages() {
    const names = new Set();
    const add = items => { for (const item of items) if (item.type === 'image') names.add(item.asset); };
    rememberCanvas();
    for (const canvas of canvasStates) {
        add(canvas.board.items);
        for (const step of [...canvas.history.undo, ...canvas.history.redo]) for (const name of step.assets) names.add(name);
    }
    if (boardClipboard) add(boardClipboard.items);
    return [...names];
}
const formatBytes = bytes => (bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`);
async function cleanUpImages() {
    if (imageImports) return toast('Wait for images to finish importing, then try again.');
    const { count, bytes } = await invoke('unused-images', { keep: referencedImages() });
    if (!count) return toast('No unused images to delete.');
    const plural = count === 1 ? '' : 's';
    if (!await confirmAction(`Delete ${count} unused image${plural}?`,
        `This frees ${formatBytes(bytes)}. They are not used by this workspace, its undo history, or copied items. Workspace files you saved earlier, other than portable copies, will show them as unavailable.`,
        `Delete image${plural}`)) return;
    if (imageImports) return toast('Wait for images to finish importing, then try again.');
    const result = await invoke('delete-unused-images', { keep: referencedImages() });
    const skipped = result.failed ? ` ${result.failed} could not be deleted because another program is using ${result.failed === 1 ? 'it' : 'them'}.` : '';
    toast(`Deleted ${result.deleted} unused image${result.deleted === 1 ? '' : 's'} (${formatBytes(result.bytes)}).${skipped}`);
}
// The style toolbar edits the color of selected board items and the text size of those that hold text.
// Terminals never bring it up: their color and theme open only from the Color & Theme button in their header.
// A website card looks like the page it shows, so it has no style options.
const selectedItems = types => [...selection].map(findElement).filter(item => item && types.includes(item.type) && !isWebsite(item));
const TOOLBAR_TYPES = COLORED_TYPES.filter(type => type !== 'terminal');
function renderStyleToolbar() {
    renderPointerControls();
    renderTerminalStyle();
    const bar = $('#style-toolbar');
    const colored = ready && !focused ? selectedItems(TOOLBAR_TYPES) : [];
    const texts = colored.filter(item => TEXT_TYPES.includes(item.type));
    bar.hidden = !colored.length;
    $('#style-sizes').hidden = $('#style-divider').hidden = !texts.length;
    if (bar.hidden) return;
    const shared = (list, key, fallback) => (list.every(item => (item[key] || fallback) === (list[0][key] || fallback)) ? list[0][key] || fallback : null);
    const color = shared(colored, 'color', 'default'), size = texts.length ? shared(texts, 'fontSize', 'medium') : null;
    bar.querySelectorAll('[data-color]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.color === color)));
    bar.querySelectorAll('[data-font-size]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.fontSize === size)));
}
function setItemColor(color, items = selectedItems(TOOLBAR_TYPES)) {
    if (boardBusy()) return;
    if (!items.length || (color !== 'default' && !ITEM_COLORS.includes(color))) return;
    recordChange(() => {
        for (const item of items) {
            if (color === 'default') delete item.color;
            else item.color = color;
            if (item.type === 'terminal') renderTerminalAppearance(item);
            else renderItem(item);
        }
    });
    renderStyleToolbar(); refresh(); changed();
}
function setItemFontSize(size) {
    if (boardBusy()) return;
    // Items already at this size are left alone, so a text label keeps a height the user chose.
    const items = selectedItems(TEXT_TYPES).filter(item => (item.fontSize || 'medium') !== size);
    if (!items.length || (size !== 'medium' && !ITEM_FONT_SIZES.includes(size))) return;
    recordChange(() => {
        for (const item of items) {
            if (size === 'medium') delete item.fontSize;
            else item.fontSize = size;
            renderItem(item);
            fitTextLabel(item);
        }
    });
    renderLines(); renderSelectionBox(); renderStyleToolbar(); renderMinimap(); changed();
}
