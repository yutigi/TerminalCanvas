/* Bundles: several terminals, folder cards, and editor cards, sharing one card on the canvas, in nested splits laid
   out like the dock, where terminals can also share a pane as tabs. Each canvas keeps `bundles`, a list of `{ id, layout }` whose layout Geometry.dockLayout
   reads; functions take the canvas's board, as connectors do. Every terminal of a bundle keeps the bundle's rectangle as its own, so moving, frames,
   snapping, and readers without bundles treat the bundle as one card; connectors and keyboard
   navigation use each terminal's pane. Bundling is an undo step; it never starts or stops a process.
   Loaded before renderer.js; functions read renderer state when called. */
'use strict';
const BUNDLE_HEADER = 30, BUNDLE_PAD = 6, BUNDLE_GAP = 6, BUNDLE_PANE_MIN = 80, BUNDLE_TAB_OFFSET = 32;
const CARD_LIMITS = Object.freeze({ min: Object.freeze({ w: 400, h: 280 }), max: Object.freeze({ w: 2400, h: 1800 }) });
const clampCardSize = (value, size) => Math.max(CARD_LIMITS.min[size], Math.min(CARD_LIMITS.max[size], value));
const bundleViews = new Map();

const canvasOfBoard = board => canvasStates.find(canvas => canvas.board === board);
const bundlesOf = (board = workspace) => canvasOfBoard(board)?.bundles || [];
function setBundles(list, board = workspace) {
    const canvas = canvasOfBoard(board);
    if (canvas) canvas.bundles = list;
}
const bundleById = (id, board = workspace) => bundlesOf(board).find(bundle => bundle.id === id) || null;
function bundleOf(id, board = workspace) {
    return (id && bundlesOf(board).find(bundle => Geometry.dockPane(bundle.layout, id))) || null;
}
const bundleMembers = bundle => Geometry.dockTerminals(bundle.layout);
const isBundled = id => !!bundleOf(id);
// What a bundle can hold: terminals, folder cards, and editor cards. Only terminals share a pane as tabs.
const bundlesAsItem = item => isExplorer(item) || isEditor(item);
const bundleMember = (id, board = workspace) => board.cards.find(card => card.id === id) || board.items.find(item => item.id === id && bundlesAsItem(item));
const isItemMember = id => !!findItem(id) && bundlesAsItem(findItem(id));
// The size of a member on its own, from the size of its pane.
function memberSize(member, box) {
    if (!bundlesAsItem(member)) return { w: clampCardSize(box.w, 'w'), h: clampCardSize(box.h, 'h') };
    const [w, h] = ITEM_DEFAULTS[itemKind(member)].min;
    return { w: clampSize(box.w, w), h: clampSize(box.h, h) };
}
function bundleRect(bundle, board = workspace) {
    const card = bundleMember(bundleMembers(bundle)[0], board);
    return card ? { x: card.x, y: card.y, w: card.w, h: card.h } : null;
}
const bundleArea = rect => ({ x: rect.x + BUNDLE_PAD, y: rect.y + BUNDLE_HEADER,
    w: Math.max(0, rect.w - 2 * BUNDLE_PAD), h: Math.max(0, rect.h - BUNDLE_HEADER - BUNDLE_PAD) });
function bundleGeometry(bundle, board = workspace) {
    const rect = bundleRect(bundle, board);
    return rect && { rect, ...Geometry.dockLayout(bundle.layout, bundleArea(rect), BUNDLE_GAP) };
}
// A bundled terminal's pane in world coordinates, whether its tab is shown or not. It is laid out in
// the terminal's own rectangle, which is the bundle's, so that while a move updates the terminals one
// by one each lands where its own card now is.
function bundlePane(id, board = workspace) {
    const bundle = bundleOf(id, board), card = bundle && bundleMember(id, board);
    if (!card) return null;
    const leaf = Geometry.dockPane(bundle.layout, id);
    const rect = Geometry.dockLayout(bundle.layout, bundleArea(card), BUNDLE_GAP).panes.get(leaf.cardId);
    return rect ? { bundle, leaf, rect, shown: leaf.cardId === id } : null;
}
// Where a bundled terminal shows: its pane, below the pane's tabs.
function bundleCardBox({ leaf, rect }) {
    const offset = leaf.tabs ? Math.min(DOCK_TAB_HEIGHT, rect.h) : 0;
    return { x: rect.x, y: rect.y + offset, w: rect.w, h: rect.h - offset };
}
// Where a terminal is for connectors and keyboard navigation: its pane when bundled.
const terminalBounds = card => bundlePane(card.id, boardOfCard(card.id))?.rect || boundsOf(card);
const boardOfCard = id => sessions.get(id)?.canvas?.board || workspace;
// `ids` with every terminal of each bundle one of them belongs to.
function withBundles(ids, board = workspace) {
    const result = new Set(ids);
    for (const bundle of bundlesOf(board)) {
        const members = bundleMembers(bundle);
        if (members.some(id => result.has(id))) members.forEach(id => result.add(id));
    }
    return result;
}
// Groups and bundles both select and move together; each can bring in more of the other.
function expandSelection(ids, records = elementRecords()) {
    let result = new Set(ids), size;
    do {
        size = result.size;
        result = withBundles(Geometry.expandGroups(result, records));
    } while (result.size !== size);
    return result;
}
// The bundles that are valid for these terminals, folder cards, and editor cards, none of the terminals pinned.
function validMemberBundles(bundles, cards, items, dock) {
    const others = new Set(items.filter(bundlesAsItem).map(item => item.id));
    return Geometry.validBundles(bundles, [...cards.map(card => card.id), ...others], Geometry.dockTerminals(dock?.layout))
        .filter(bundle => !bundleMembers(bundle).some(id => others.has(id) && Geometry.dockPane(bundle.layout, id).tabs));
}
// A workspace file keeps bundles in two fields, because older versions reject anything but
// terminals in `bundles`: that holds each bundle's terminals, and `folderBundles` the whole of one with folder
// or editor cards.
function bundlesForFile(bundles, cards, items, dock) {
    const terminals = new Set(cards.map(card => card.id));
    const valid = validMemberBundles(bundles, cards, items, dock);
    const plain = valid.map(bundle => {
        let layout = bundle.layout;
        for (const id of bundleMembers(bundle)) if (!terminals.has(id)) layout = Geometry.dockRemove(layout, id);
        return { id: bundle.id, layout };
    }).filter(bundle => bundle.layout && bundleMembers(bundle).length > 1);
    const folders = valid.filter(bundle => bundleMembers(bundle).some(id => !terminals.has(id)));
    return { ...(plain.length ? { bundles: plain } : {}), ...(folders.length ? { folderBundles: folders } : {}) };
}
function bundlesFromFile(bundles, folderBundles) {
    const plain = Array.isArray(bundles) ? bundles : [], whole = new Map((Array.isArray(folderBundles) ? folderBundles : []).map(bundle => [bundle?.id, bundle]));
    return [...plain.map(bundle => whole.get(bundle?.id) || bundle), ...[...whole.values()].filter(bundle => !plain.some(other => other?.id === bundle?.id))];
}
// A board's bundles as loaded or saved: valid for it, and each member sharing its bundle's rectangle
// (the first member's, if a reader moved them apart).
function boardBundles(bundles, cards, dock, items = []) {
    const valid = validMemberBundles(bundles, cards, items, dock);
    for (const bundle of valid) {
        const [first, ...rest] = bundleMembers(bundle).map(id => cards.find(card => card.id === id) || items.find(item => item.id === id));
        for (const card of rest) Object.assign(card, { x: first.x, y: first.y, w: first.w, h: first.h });
    }
    return valid;
}

/* ---------- Changes ---------- */
// Takes terminal `id` out of its bundle, which ends once a single terminal is left. The terminal
// keeps its rectangle, so the last one left stays where the bundle was.
function removeFromBundle(id, board = workspace) {
    const bundle = bundleOf(id, board);
    if (!bundle) return;
    const layout = Geometry.dockRemove(bundle.layout, id);
    if (Geometry.dockTerminals(layout).length > 1) bundle.layout = layout;
    else setBundles(bundlesOf(board).filter(other => other !== bundle), board);
}
// Takes terminal `id` out of its bundle at the size of its pane, at least a lone terminal's, where
// its pane was or centred on `point`.
function detachFromBundle(id, point = null) {
    const pane = bundlePane(id), card = findElement(id);
    if (!pane || !card) return;
    const box = bundleCardBox(pane), { w, h } = memberSize(card, box);
    removeFromBundle(id);
    Object.assign(card, point ? { x: clampCoordinate(point.x - w / 2), y: clampCoordinate(point.y - 20), w, h }
        : { x: clampCoordinate(box.x), y: clampCoordinate(box.y), w, h });
}
// The card two terminals make when one is dropped on a side of a lone one: the host keeps its place on
// screen and the newcomer adds its own extent beside it. In the middle, as a tab, the host's card.
function joinedRect(host, size, zone) {
    if (zone === 'center') return { x: host.x, y: host.y, w: host.w, h: host.h };
    const row = zone === 'left' || zone === 'right', before = zone === 'left' || zone === 'top';
    const w = clampCardSize(row ? host.w + size.w : host.w, 'w'), h = clampCardSize(row ? host.h : host.h + size.h, 'h');
    return { x: clampCoordinate(before && row ? host.x - (w - host.w) : host.x), y: clampCoordinate(before && !row ? host.y - (h - host.h) : host.y), w, h };
}
// Puts terminal `id` on `zone` ('left', 'right', 'top', 'bottom', or 'center' for a tab) of the pane of
// terminal `target`, starting a bundle when `target` has none. A terminal from another bundle leaves it.
function bundleTerminal(id, target, zone) {
    const card = bundleMember(id), host = bundleMember(target);
    if (!ready || boardBusy() || !card || !host || id === target || isPinned(id) || isPinned(target)) return false;
    if (zone === 'center' && (bundlesAsItem(card) || bundlesAsItem(host))) return false;
    const from = bundleOf(id), into = bundleOf(target);
    const base = into ? into.layout : { cardId: target };
    let layout = zone === 'center' ? Geometry.dockAddTab(base, id, target) : Geometry.dockInsert(base, id, target, zone);
    if (Geometry.dockDepth(layout) > Geometry.DOCK_DEPTH) { toast('This bundle cannot be split any further there.'); return false; }
    // A terminal joining from another bundle brings the size of its pane, not of that bundle.
    const pane = from && from !== into ? bundlePane(id) : null;
    const size = pane ? memberSize(card, bundleCardBox(pane)) : card;
    if (focused === id || split?.cardIds.includes(id)) setFocus(null);
    recordChange(() => {
        if (from && from !== into) removeFromBundle(id);
        if (into) {
            // Read the bundle's place first: a terminal joining on the left or top becomes its first
            // terminal, whose rectangle names the bundle's.
            const rect = bundleRect(into);
            into.layout = layout;
            Object.assign(card, rect);
            return;
        }
        const rect = joinedRect(host, size, zone);
        if (zone !== 'center') {
            const row = zone === 'left' || zone === 'right', extents = row ? [size.w, host.w] : [size.h, host.h];
            if (zone === 'right' || zone === 'bottom') extents.reverse();
            layout = { ...layout, sizes: extents.map(extent => extent / (extents[0] + extents[1])) };
        }
        setBundles([...bundlesOf(), { id: newId(), layout }]);
        Object.assign(card, rect); Object.assign(host, rect);
    });
    canvasExtended = true;
    afterBundleChange();
    select(id, { type: false });
    return true;
}
// The Bundle button: the selected terminals side by side in one card, in their order on the canvas,
// where the selected one is. Each keeps its width as its share.
function bundleSelectedTerminals() {
    if (!ready || boardBusy()) return;
    const cards = workspace.cards.filter(card => selection.has(card.id) && !isPinned(card.id))
        .sort((a, b) => terminalBounds(a).x - terminalBounds(b).x || terminalBounds(a).y - terminalBounds(b).y);
    if (cards.length < 2) return toast('Select two or more terminals on the canvas to bundle them.');
    const host = findCard(selected) && cards.includes(findCard(selected)) ? findCard(selected) : cards[0];
    const sizes = cards.map(card => {
        const pane = bundlePane(card.id);
        return pane ? { w: clampCardSize(bundleCardBox(pane).w, 'w'), h: clampCardSize(bundleCardBox(pane).h, 'h') } : card;
    });
    const total = sizes.reduce((sum, size) => sum + size.w, 0), origin = terminalBounds(host);
    const rect = { x: clampCoordinate(origin.x), y: clampCoordinate(origin.y), w: clampCardSize(total, 'w'), h: clampCardSize(Math.max(...sizes.map(size => size.h)), 'h') };
    if (focused && cards.some(card => card.id === focused || split?.cardIds.includes(card.id))) setFocus(null);
    recordChange(() => {
        for (const card of cards) removeFromBundle(card.id);
        const layout = { orientation: 'row', children: cards.map(card => ({ cardId: card.id })), sizes: sizes.map(size => size.w / total) };
        setBundles([...bundlesOf(), { id: newId(), layout }]);
        for (const card of cards) Object.assign(card, rect);
    });
    canvasExtended = true;
    afterBundleChange();
    select(host.id, { type: false });
}
// Ends a bundle. Each terminal returns to the canvas where its pane was, at a lone terminal's size at
// least; the whole layout grows from the bundle's corner so that no two panes overlap. Tabs fan out.
function unbundle(bundleId) {
    const bundle = bundleById(bundleId);
    if (!bundle || !ready || boardBusy()) return;
    const { rect, panes } = bundleGeometry(bundle), members = bundleMembers(bundle);
    const scale = Math.max(1, ...members.map(id => {
        const pane = panes.get(Geometry.dockPane(bundle.layout, id).cardId), size = memberSize(findElement(id), pane);
        return Math.max(size.w / (pane.w || 1), size.h / (pane.h || 1));
    }));
    if (focused) setFocus(null);
    recordChange(() => {
        const fanned = new Map();
        for (const id of members) {
            const leaf = Geometry.dockPane(bundle.layout, id), pane = panes.get(leaf.cardId), offset = fanned.get(leaf.cardId) || 0;
            fanned.set(leaf.cardId, offset + 1);
            const member = findElement(id);
            Object.assign(member, {
                x: clampCoordinate(rect.x + (pane.x - rect.x) * scale + offset * BUNDLE_TAB_OFFSET),
                y: clampCoordinate(rect.y + (pane.y - rect.y) * scale + offset * BUNDLE_TAB_OFFSET),
                ...memberSize(member, pane)
            });
        }
        setBundles(bundlesOf().filter(other => other !== bundle));
    });
    afterBundleChange();
    setSelection(members);
}
// Dragged out of its bundle onto the canvas, a terminal lands under the pointer.
function unbundleTerminal(id, point = null) {
    if (!isBundled(id) || !ready || boardBusy()) return;
    if (focused === id) setFocus(null);
    recordChange(() => detachFromBundle(id, point));
    afterBundleChange();
    select(id, { type: false });
}
function afterBundleChange() {
    renderBundles(); renderLines(); renderSelectionBox(); renderMinimap(); refresh(); changed();
    requestAnimationFrame(() => { for (const card of workspace.cards) fitTerminal(sessions.get(card.id)); });
}
// Selecting a terminal in a hidden tab shows its tab.
function revealBundleTab(id) {
    const bundle = bundleOf(id), pane = bundle && Geometry.dockPane(bundle.layout, id);
    if (!pane?.tabs || pane.cardId === id) return;
    bundle.layout = Geometry.replaceDockPane(bundle.layout, pane.cardId, { ...pane, cardId: id });
    const s = sessions.get(id);
    if (s) delete s.tabActivity;
    renderBundle(bundle); changed();
    requestAnimationFrame(() => fitTerminal(sessions.get(id)));
}

/* ---------- Dragging ---------- */
// Where a dragged terminal would join a bundle: the pane of the canvas terminal under the pointer, on
// a side or, in its middle, as a tab. Holding Alt moves the card freely instead.
function bundleDropTarget(event, dragged) {
    if (event.altKey) return null;
    const client = window.TerminalCanvasPointer?.clientPoint(event) ?? { x: event.clientX, y: event.clientY };
    const point = toWorld({ clientX: client.x, clientY: client.y });
    const hits = [];
    for (const card of [...workspace.cards, ...workspace.items.filter(bundlesAsItem)]) {
        if (isPinned(card.id)) continue;
        const pane = bundlePane(card.id);
        let id = card.id;
        if (pane && !pane.shown) continue;
        // A terminal's own pane takes it back only as another of the pane's tabs.
        if (id === dragged) {
            id = pane?.leaf.tabs?.find(tab => tab !== dragged);
            if (!id) continue;
        }
        const rect = pane ? pane.rect : boundsOf(card);
        if (Geometry.containsPoint(rect, point)) hits.push({ id, rect, z: zOf(card.id) });
    }
    const hit = hits.sort((a, b) => b.z - a.z)[0];
    if (!hit) return null;
    // Folder and editor cards have no tabs, so their drop is always on a side.
    const sides = isItemMember(dragged) || isItemMember(hit.id);
    return { target: hit.id, zone: (sides ? Geometry.dropSide : Geometry.dropZone)(hit.rect, point), rect: hit.rect };
}
// Shows where a drop would put the terminal: half of a pane, or all of it for a tab.
function showBundleDrop(drop) {
    const indicator = $('#bundle-drop');
    indicator.hidden = !drop?.target;
    if (indicator.hidden) return;
    const { rect, zone } = drop, box = { ...rect };
    if (zone === 'left' || zone === 'right') { box.w /= 2; if (zone === 'right') box.x += box.w; }
    else if (zone === 'top' || zone === 'bottom') { box.h /= 2; if (zone === 'bottom') box.y += box.h; }
    indicator.classList.toggle('tab', zone === 'center');
    Object.assign(indicator.style, { left: `${box.x}px`, top: `${box.y}px`, width: `${box.w}px`, height: `${box.h}px` });
}
// Dragging a bundled terminal by its header or tab moves it to another pane or bundle, onto the dock,
// or out onto the canvas. Released over its own bundle, away from the other panes, it stays.
function dragBundled(event, id, handle, onMoved) {
    if (event.button !== 0 || focused || event.shiftKey || boardBusy()) return;
    if (!selection.has(id)) select(id);
    let drop = null;
    beginDrag(handle, event, (_dx, _dy, e) => {
        const dockDrop = dockDropTarget(e, id);
        drop = dockDrop && !dockDrop.canvas ? { dock: dockDrop } : null;
        if (dockDrop?.canvas) {
            const own = bundleOf(id), rect = own && bundleRect(own);
            drop = bundleDropTarget(e, id) || (rect && Geometry.containsPoint(rect, dockDrop.canvas) ? null : { canvas: dockDrop.canvas });
        }
        showDockDrop(drop?.dock || (drop?.canvas ? drop : null)); showBundleDrop(drop);
    }, moved => {
        showDockDrop(null); showBundleDrop(null);
        if (!moved) return;
        onMoved?.();
        if (!drop) return;
        if (drop.dock) pinTerminal(id, drop.dock.target, drop.dock.side);
        else if (drop.target) bundleTerminal(id, drop.target, drop.zone);
        else unbundleTerminal(id, drop.canvas);
    });
}

/* ---------- Views ---------- */
// The visible board's bundles: a frame behind each, with a header to move it, dividers, and tabs.
function renderBundles() {
    const live = new Set(bundlesOf().map(bundle => bundle.id));
    for (const [id, view] of bundleViews) if (!live.has(id)) { view.frame.remove(); bundleViews.delete(id); }
    for (const bundle of bundlesOf()) renderBundleView(bundle);
    for (const card of workspace.cards) renderCardGeometry(card);
    for (const item of workspace.items.filter(bundlesAsItem)) renderItem(item);
}
function renderBundle(bundle) {
    renderBundleView(bundle);
    for (const id of bundleMembers(bundle)) { const member = findElement(id); if (member) placeElement(member); }
    renderLines();
}
function placeBundleFrame(bundle) {
    const view = bundleViews.get(bundle.id), rect = view && bundleRect(bundle);
    if (rect) Object.assign(view.frame.style, { left: `${rect.x}px`, top: `${rect.y}px`, width: `${rect.w}px`, height: `${rect.h}px` });
}
function renderBundleSelection() {
    for (const bundle of bundlesOf()) bundleViews.get(bundle.id)?.frame.classList.toggle('selected', bundleMembers(bundle).some(id => selection.has(id)));
}
// A bundle's frame goes just behind its terminals, which come to the front together.
function raiseBundle(bundle) {
    const view = bundleViews.get(bundle.id);
    if (view) view.frame.style.zIndex = String(++topCardZIndex);
    for (const id of bundleMembers(bundle)) { const node = elementNode(id); if (node) node.style.zIndex = String(++topCardZIndex); }
}
function renderBundleView(bundle) {
    const created = !bundleViews.has(bundle.id), view = bundleViews.get(bundle.id) || createBundleView(bundle.id);
    const geometry = bundleGeometry(bundle);
    if (!geometry) return;
    const { rect, panes, dividers } = geometry, members = bundleMembers(bundle);
    placeBundleFrame(bundle);
    const titles = members.map(id => (isItemMember(id) ? editorName(findItem(id).text) : findCard(id)?.title || 'Terminal'));
    const kind = members.some(isItemMember) ? 'panes' : 'terminals';
    view.label.textContent = `${members.length} ${kind}`;
    view.label.title = titles.join(' · ');
    view.frame.setAttribute('aria-label', `Bundle of ${members.length} ${kind}: ${titles.join(', ')}`);
    view.frame.classList.toggle('selected', members.some(id => selection.has(id)));
    // Dividers are replaced only when their number changes, so one being dragged stays in place.
    if (view.dividers.length !== dividers.length) {
        for (const divider of view.dividers.slice(dividers.length)) divider.remove();
        while (view.dividers.length < dividers.length) { const divider = bundleDivider(view); view.dividers.push(divider); view.frame.append(divider); }
        view.dividers.length = dividers.length;
    }
    dividers.forEach((info, index) => {
        const divider = view.dividers[index], row = info.orientation === 'row';
        divider.bundle = info;
        Object.assign(divider.style, { left: `${info.rect.x - rect.x}px`, top: `${info.rect.y - rect.y}px`, width: `${info.rect.w}px`, height: `${info.rect.h}px` });
        divider.className = `split-divider bundle-divider ${row ? 'vertical' : 'horizontal'}`;
        divider.setAttribute('aria-orientation', row ? 'vertical' : 'horizontal');
    });
    renderBundleTabs(view, bundle, panes, rect);
    if (created) raiseBundle(bundle);
}
function createBundleView(id) {
    const frame = document.createElement('div'), header = document.createElement('div'), label = document.createElement('span');
    const button = document.createElement('button'), resize = document.createElement('div');
    frame.className = 'bundle-frame'; frame.dataset.id = id; frame.setAttribute('role', 'group');
    header.className = 'bundle-header'; header.title = 'Drag to move these together';
    label.className = 'bundle-label';
    button.type = 'button'; button.className = 'bundle-unbundle'; button.dataset.action = 'unbundle';
    button.textContent = 'Unbundle'; button.title = 'Separate these into cards of their own';
    resize.className = 'card-resize bundle-resize'; resize.title = 'Drag to resize';
    header.append(label, button); frame.append(header, resize);
    world.append(frame);
    const view = { id, frame, header, label, resize, dividers: [], tabs: new Map() };
    bundleViews.set(id, view);
    button.onclick = () => unbundle(id);
    frame.addEventListener('pointerdown', () => {
        const bundle = bundleById(id);
        if (bundle) raiseBundle(bundle);
    });
    header.addEventListener('pointerdown', event => {
        const bundle = bundleById(id);
        if (!bundle || event.target.closest('button') || event.button !== 0 || focused) return;
        const first = Geometry.dockLeaves(bundle.layout)[0];
        if (event.shiftKey) { event.preventDefault(); select(first, { additive: true, type: false }); return; }
        if (bridge?.remote && (!remoteController() || remoteLayoutSave)) return;
        if (!bundleMembers(bundle).some(member => selection.has(member))) select(first, { type: false });
        startMove(event, selection.has(selected) && bundleMembers(bundle).includes(selected) ? selected : first, header);
    });
    drag(resize, () => !focused && !boardBusy() && !!bundleById(id), (dx, dy, initial, e) => {
        const bundle = bundleById(id);
        if (!bundle) return;
        const z = workspace.camera.z;
        const raw = { x: initial.x, y: initial.y, w: clampCardSize(initial.w + dx / z, 'w'), h: clampCardSize(initial.h + dy / z, 'h') };
        const size = snapResizeTo(raw, initial.targets, e, CARD_LIMITS);
        for (const member of bundleMembers(bundle)) Object.assign(findElement(member), { w: clampCardSize(size.w, 'w'), h: clampCardSize(size.h, 'h') });
        renderBundle(bundle); initial.frames.fit(e.altKey); renderSelectionBox(); renderMinimap();
    }, () => {
        const bundle = bundleById(id);
        return { ...bundleRect(bundle), targets: snapTargets(bundleMembers(bundle)), frames: frameFitter(bundleMembers(bundle)) };
    });
    return view;
}
function bundleDivider(view) {
    const divider = document.createElement('div');
    divider.tabIndex = 0;
    divider.setAttribute('role', 'separator');
    divider.setAttribute('aria-label', 'Resize bundled terminals');
    const resize = (layout, info, delta) => {
        const bundle = bundleById(view.id);
        if (!bundle) return;
        bundle.layout = Geometry.dockResize(layout, info.path, info.index, delta, info.room, BUNDLE_PANE_MIN);
        renderBundle(bundle);
    };
    divider.addEventListener('pointerdown', event => {
        const bundle = bundleById(view.id), info = divider.bundle;
        if (event.button !== 0 || !bundle || !info || focused || boardBusy()) return;
        event.stopPropagation();
        const start = bundle.layout, z = workspace.camera.z;
        beginDrag(divider, event, (dx, dy) => resize(start, info, (info.orientation === 'row' ? dx : dy) / z), moved => { if (moved) changed(); }, { history: true });
    });
    divider.addEventListener('keydown', event => {
        const bundle = bundleById(view.id), info = divider.bundle, row = info?.orientation === 'row';
        const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -1, ArrowDown: 1 }[event.key];
        if (!bundle || !info || !step || ['ArrowUp', 'ArrowDown'].includes(event.key) === row || event.altKey || event.ctrlKey || event.metaKey || boardBusy()) return;
        event.preventDefault(); event.stopPropagation();
        recordChange(() => resize(bundle.layout, info, step * info.room * (event.shiftKey ? .2 : .05)));
        changed();
    });
    return divider;
}
function renderBundleTabs(view, bundle, panes, rect) {
    const wanted = new Set();
    for (const [id, box] of panes) {
        const pane = Geometry.dockPane(bundle.layout, id);
        if (!pane.tabs) continue;
        // A strip is known by its lowest ID, so it survives a change of the shown tab.
        const key = pane.tabs.reduce((first, tab) => (tab < first ? tab : first));
        wanted.add(key);
        let strip = view.tabs.get(key);
        if (!strip) {
            strip = document.createElement('div');
            strip.className = 'dock-tab-strip bundle-tab-strip';
            strip.setAttribute('role', 'tablist');
            strip.setAttribute('aria-label', 'Bundled terminal tabs');
            view.tabs.set(key, strip); view.frame.append(strip);
        }
        Object.assign(strip.style, { left: `${box.x - rect.x}px`, top: `${box.y - rect.y}px`, width: `${box.w}px`, height: `${Math.min(DOCK_TAB_HEIGHT, box.h)}px` });
        strip.pane = pane;
        const buttons = new Map([...strip.children].map(button => [button.dataset.id, button]));
        if (pane.tabs.length !== buttons.size || pane.tabs.some((tab, index) => strip.children[index]?.dataset.id !== tab)) {
            const returnFocus = strip.contains(document.activeElement) ? document.activeElement : null;
            strip.replaceChildren(...pane.tabs.map(tab => buttons.get(tab) || bundleTab(view, tab, strip)));
            if (returnFocus && strip.contains(returnFocus)) returnFocus.focus({ preventScroll: true });
        }
        refreshBundleTabStrip(strip);
    }
    for (const [key, strip] of view.tabs) if (!wanted.has(key)) { strip.remove(); view.tabs.delete(key); }
}
// Tab labels and activity dots, updated on output without rebuilding the strips.
function refreshBundleTabs() {
    for (const view of bundleViews.values()) for (const strip of view.tabs.values()) refreshBundleTabStrip(strip);
}
function refreshBundleTabStrip(strip) {
    for (const button of strip.children) {
        const s = sessions.get(button.dataset.id), current = button.dataset.id === strip.pane.cardId;
        if (!s) continue;
        if (current) delete s.tabActivity;
        const label = terminalDisplayTitle(s.card), state = s.status === 'exited' ? s.status : s.tabActivity || s.status;
        if (button.textContent !== label) button.textContent = label;
        button.dataset.state = state;
        button.title = `${label} · ${state} · Drag to a pane edge to split, or out of the bundle · Alt+Left/Right to reorder`;
        button.setAttribute('aria-label', `${label}, ${state}`);
        button.setAttribute('aria-selected', String(current)); button.tabIndex = current ? 0 : -1;
    }
}
function bundleTab(view, id, strip) {
    const button = document.createElement('button');
    button.type = 'button'; button.dataset.id = id;
    button.className = 'workspace-tab terminal-tab';
    button.setAttribute('role', 'tab');
    const activate = target => {
        if (boardBusy()) return;
        select(target, { type: false });
        [...strip.children].find(tab => tab.dataset.id === target)?.focus({ preventScroll: true });
    };
    button.onclick = () => activate(id);
    button.addEventListener('pointerdown', event => dragBundled(event, id, button));
    button.addEventListener('keydown', event => {
        const bundle = bundleById(view.id), delta = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
        if (!bundle) return;
        if (event.altKey && !event.ctrlKey && !event.metaKey && delta) {
            event.preventDefault(); event.stopPropagation();
            if (boardBusy()) return;
            const pane = strip.pane, tabs = [...pane.tabs], from = tabs.indexOf(id), to = from + delta;
            if (to < 0 || to >= tabs.length) return;
            [tabs[from], tabs[to]] = [tabs[to], tabs[from]];
            recordChange(() => { bundle.layout = Geometry.replaceDockPane(bundle.layout, pane.cardId, { ...pane, tabs }); });
            renderBundle(bundle); changed();
            return;
        }
        dockTabKeyboard(event, strip.pane.tabs, id, activate);
    });
    return button;
}
