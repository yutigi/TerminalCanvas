'use strict';

// The existing board view supplies the tools for the active pane. Other panes move the same
// terminal emulators and item views into a live, inert viewport until the user activates it.
let canvasPaneTree = null, canvasDragId = null;
const canvasPreviews = new Map();
let canvasDividers = [];
const CANVAS_PANE_GAP = 8, CANVAS_PANE_MIN = 180;
const CANVAS_DRAG_TYPE = 'application/x-terminal-canvas-tab';

function canvasPaneTreeFromFile(layout, ids) {
    const available = new Set(ids);
    return Geometry.validPaneTree(layout, 'canvasId', ({ canvasId }) => available.delete(canvasId) ? { cardId: canvasId } : null);
}
function canvasPaneTreeForFile(node) {
    if (!node || node.cardId) return node && { canvasId: node.cardId };
    return { ...node, children: node.children.map(canvasPaneTreeForFile) };
}
function retainCanvasPanes(tree, ids, active) {
    const allowed = new Set(ids);
    for (const id of Geometry.dockLeaves(tree)) if (!allowed.has(id)) tree = Geometry.dockRemove(tree, id);
    return tree && !tree.cardId && Geometry.dockPane(tree, active) ? tree : null;
}
const isCanvasVisible = canvas => canvas === activeCanvas || !!Geometry.dockPane(canvasPaneTree, canvas.id);

function arrangeCanvasPane(source, target, side) {
    const canvas = canvasStates.find(canvas => canvas.id === source);
    if (!canvas || source === target || canvasLocked()) return false;
    const current = canvasPaneTree || { cardId: activeCanvas.id };
    if (!Geometry.dockPane(current, target)) return false;
    const next = Geometry.dockInsert(current, source, target, side);
    if (Geometry.dockDepth(next) > Geometry.DOCK_DEPTH) {
        toast('The canvas layout cannot be split any further there.');
        return false;
    }
    canvasPaneTree = next;
    clearCanvasActivity(canvas);
    canvasExtended = true;
    renderCanvasPanes(); renderDock(); renderCanvases(); changed();
    return true;
}
function showSingleCanvas() {
    if (!canvasPaneTree || canvasLocked()) return;
    canvasPaneTree = null;
    renderCanvasPanes(); renderDock(); renderCanvases(); changed();
}
function hideActiveCanvasPane() {
    if (!canvasPaneTree || canvasLocked()) return;
    rememberCanvas();
    const next = Geometry.dockRemove(canvasPaneTree, activeCanvas.id);
    const nextCanvas = canvasStates.find(canvas => canvas.id === Geometry.dockLeaves(next)[0]);
    nextCanvas.board.name = workspace.name;
    canvasPaneTree = next.cardId ? null : next;
    setTool('select'); revealCanvas(nextCanvas); changed();
}

function renderCanvasTabs() {
    const list = $('#canvas-tabs');
    const ids = canvasStates.map(canvas => canvas.id);
    const previous = new Map([...list.children].map(tab => [tab.dataset.id, tab]));
    if (ids.length !== previous.size || ids.some((id, index) => list.children[index]?.dataset.id !== id)) {
        const focusedTab = document.activeElement;
        list.replaceChildren(...ids.map(id => previous.get(id) || canvasTab(id)));
        if (list.contains(focusedTab)) focusedTab.focus({ preventScroll: true });
    }
    const visible = new Set(Geometry.dockLeaves(canvasPaneTree));
    canvasStates.forEach((canvas, index) => {
        const tab = list.children[index], current = canvas === activeCanvas, tiled = visible.has(canvas.id);
        const newlySelected = current && tab.getAttribute('aria-selected') !== 'true';
        const label = [canvas.name, canvas.activity, tiled ? 'Visible pane' : ''].filter(Boolean).join(' · ');
        if (tab.textContent !== canvas.name) tab.textContent = canvas.name;
        tab.title = label;
        tab.setAttribute('aria-label', label);
        tab.setAttribute('aria-selected', String(current));
        tab.dataset.activity = canvas.activity || '';
        tab.dataset.tiled = String(tiled);
        tab.tabIndex = current ? 0 : -1;
        if (newlySelected) {
            // Scroll only the strip. WebKit can move the entire page with scrollIntoView.
            const stripLeft = list.getBoundingClientRect().left;
            const { left, right } = tab.getBoundingClientRect();
            const stripRight = stripLeft + list.clientWidth;
            if (left < stripLeft) list.scrollLeft += left - stripLeft;
            else if (right > stripRight) list.scrollLeft += right - stripRight;
        }
    });
    $('#canvas-tile').disabled = ids.length < 2;
    if (activeCanvas) $('#board-area').setAttribute('aria-label', activeCanvas.name);
}
function canvasTab(id) {
    const tab = document.createElement('button');
    tab.type = 'button'; tab.dataset.id = id;
    tab.className = 'workspace-tab';
    tab.setAttribute('role', 'tab');
    tab.draggable = true;
    const activate = id => {
        if (!switchCanvas(id)) return;
        [...$('#canvas-tabs').children].find(tab => tab.dataset.id === id)?.focus({ preventScroll: true });
    };
    tab.onclick = () => activate(id);
    tab.addEventListener('keydown', event => dockTabKeyboard(event, canvasStates.map(canvas => canvas.id), id, activate));
    tab.addEventListener('dragstart', event => {
        if (canvasLocked() || canvasStates.length < 2 || !event.dataTransfer) return event.preventDefault();
        canvasDragId = id;
        event.dataTransfer.effectAllowed = 'move';
        event.dataTransfer.setData(CANVAS_DRAG_TYPE, id);
    });
    tab.addEventListener('dragend', () => {
        canvasDragId = null;
        $('#canvas-pane-drop').hidden = true;
    });
    return tab;
}

const boxStyle = ({ x, y, w, h }) => ({ left: `${x}px`, top: `${y}px`, width: `${w}px`, height: `${h}px` });
function canvasPaneGeometry(stage) {
    const area = { x: 0, y: 0, w: stage.clientWidth, h: stage.clientHeight };
    return Geometry.dockLayout(canvasPaneTree || { cardId: activeCanvas.id }, area, CANVAS_PANE_GAP);
}
function renderCanvasPanes() {
    const stage = $('#canvas-stage'), board = $('#board-area');
    const { panes, dividers } = canvasPaneGeometry(stage);
    const tiled = !!canvasPaneTree;
    const active = tiled ? boxStyle(panes.get(activeCanvas.id)) : { left: '', top: '', width: '', height: '' };
    Object.assign(board.style, active);
    stage.classList.toggle('tiled', tiled);
    for (const [canvas, preview] of canvasPreviews) {
        if (canvas !== activeCanvas && canvasStates.includes(canvas) && panes.has(canvas.id)) continue;
        if (canvas !== activeCanvas) {
            for (const card of canvas.board.cards) {
                const s = sessions.get(card.id);
                if (!s || s.canvas !== canvas || !preview.element.contains(s.element)) continue;
                s.element.hidden = true;
                world.append(s.element);
            }
            for (const item of canvas.board.items) {
                const view = itemViews.get(item.id);
                if (!view || !preview.element.contains(view.element)) continue;
                view.element.style.display = 'none';
                (item.type === 'line' ? $('#line-layer') : world).append(view.element);
            }
        }
        preview.element.remove(); canvasPreviews.delete(canvas);
    }
    for (const canvas of canvasStates) {
        if (canvas === activeCanvas || !panes.has(canvas.id)) continue;
        const preview = canvasPreviews.get(canvas) || createCanvasPreview(stage, canvas);
        renderCanvasPreview(preview, canvas, panes.get(canvas.id));
    }
    renderCanvasDividers(stage, dividers);
}

function createCanvasPreview(stage, canvas) {
    const element = document.createElement('div'), panel = document.createElement('div'), view = document.createElement('div');
    const scene = document.createElement('div'), lines = svgNode('svg', 'line-layer'), activate = document.createElement('button');
    element.className = 'board-area canvas-preview';
    panel.className = 'dock'; panel.inert = true;
    view.className = 'viewport'; view.inert = true;
    scene.className = 'world';
    lines.setAttribute('width', '1'); lines.setAttribute('height', '1'); lines.setAttribute('aria-hidden', 'true');
    activate.type = 'button'; activate.className = 'canvas-preview-activate';
    const label = document.createElement('span');
    activate.append(label);
    activate.onclick = () => switchCanvas(canvas.id);
    activate.addEventListener('pointerdown', event => {
        if (event.button !== 0 && event.button !== 1) return;
        if (!switchCanvas(canvas.id)) return;
        // Activation replaces the preview during pointerdown. Capture the same pointer on the
        // live viewport when it lands on the canvas so the user can pan without pressing again.
        const target = document.elementFromPoint(event.clientX, event.clientY);
        if (viewport.contains(target)) beginViewportGesture(event, target, { clearSelectionOnClick: false });
        if (event.button === 0 && !target?.closest('button')) {
            const card = target?.closest('.terminal-body')?.closest('.terminal-card');
            if (card) select(card.dataset.id);
        }
    });
    scene.append(lines); view.append(scene); element.append(panel, view, activate); stage.append(element);
    const preview = { element, panel, view, scene, lines, activate, label, ghosts: new Map(), tabs: new Map() };
    canvasPreviews.set(canvas, preview);
    return preview;
}
function renderCanvasPreview(preview, canvas, box) {
    const { panel, view, scene, lines, activate, label, element } = preview;
    Object.assign(element.style, boxStyle(box));
    label.textContent = canvas.name;
    activate.setAttribute('aria-label', `Activate canvas ${canvas.name}`);
    const { camera, cards, items } = canvas.board;
    const { focused, split, dock } = canvas;
    const width = dockPixels(dock, box.w);
    panel.hidden = !dock; panel.style.width = `${width}px`;
    const pinned = new Set(Geometry.dockTerminals(dock?.layout));
    const dockLayout = Geometry.dockLayout(dock?.layout, dockArea(width, box.h), DOCK_GAP);
    const availableWidth = Math.max(0, box.w - width - (dock ? DOCK_GAP : 0));
    const splitLayout = focused && split ? Geometry.splitLayout(
        { x: 18, y: 60, w: Math.max(0, availableWidth - 36), h: Math.max(0, box.h - 80) }, split, SPLIT_GAP) : null;
    view.classList.toggle('focus-mode', !!focused);
    view.classList.toggle('split-mode', !!splitLayout);
    view.style.setProperty('--viewport-width', `${availableWidth}px`);
    view.style.setProperty('--viewport-height', `${box.h}px`);
    scene.style.transform = `translate(${camera.x}px, ${camera.y}px) scale(${camera.z})`;
    paintCanvasGrid(view, camera);
    for (const card of cards) {
        const s = sessions.get(card.id);
        if (!s) continue;
        const docked = pinned.has(card.id), pane = dockLayout.panes.get(card.id);
        const home = docked ? panel : scene;
        if (s.element.parentElement !== home) home.append(s.element);
        const focusIndex = splitLayout ? split.cardIds.indexOf(card.id) : -1;
        s.element.classList.toggle('pinned', docked);
        s.element.classList.toggle('focused', !docked && (card.id === focused || focusIndex >= 0));
        s.element.classList.toggle('selected', canvas.selection.has(card.id));
        s.element.hidden = docked && !pane;
        if (pane) placeDockCard(s.element, pane, !!Geometry.dockPane(dock.layout, card.id).tabs);
        if (focusIndex >= 0) placeDockCard(s.element, splitLayout.panes[focusIndex], false);
    }
    for (const item of items) {
        const itemView = itemViews.get(item.id);
        if (!itemView) continue;
        const pane = pinsAsItem(item) && dockLayout.panes.get(item.id);
        const home = item.type === 'line' ? lines : pane ? panel : scene;
        if (itemView.element.parentElement !== home) { home.append(itemView.element); settleEditor(item.id); }
        itemView.element.classList.toggle('pinned', !!pane);
        itemView.element.classList.toggle('focused', !pane && item.id === focused);
        if (pane) placeDockCard(itemView.element, pane, false);
        itemView.element.style.display = '';
        itemView.element.classList.toggle('selected', canvas.selection.has(item.id));
    }
    renderPreviewDockLabels(preview, canvas, pinned, dockLayout.panes);
    requestAnimationFrame(() => { for (const card of cards) fitTerminal(sessions.get(card.id)); });
}
function renderPreviewDockLabels({ ghosts, tabs, scene, panel }, canvas, pinned, panes) {
    for (const [id, ghost] of ghosts) if (!pinned.has(id)) { ghost.remove(); ghosts.delete(id); }
    for (const [id, strip] of tabs) if (!panes.has(id)) { strip.remove(); tabs.delete(id); }
    for (const card of dockable(canvas.board)) {
        if (!pinned.has(card.id)) continue;
        if (!ghosts.has(card.id)) {
            const ghost = document.createElement('div');
            ghost.className = 'pinned-ghost';
            scene.append(ghost); ghosts.set(card.id, ghost);
        }
        const ghost = ghosts.get(card.id);
        ghost.textContent = `${dockTitle(card)} · pinned`;
        Object.assign(ghost.style, boxStyle(card));
        const rect = panes.get(card.id), pane = rect && Geometry.dockPane(canvas.dock.layout, card.id);
        if (!pane?.tabs) {
            tabs.get(card.id)?.remove(); tabs.delete(card.id);
            continue;
        }
        if (!tabs.has(card.id)) {
            const strip = document.createElement('div');
            strip.className = 'dock-tab-strip canvas-preview-tab-strip';
            panel.append(strip); tabs.set(card.id, strip);
        }
        const strip = tabs.get(card.id);
        Object.assign(strip.style, boxStyle({ ...rect, h: Math.min(DOCK_TAB_HEIGHT, rect.h) }));
        strip.textContent = pane.tabs.map(id => sessions.get(id)?.card.title).join('  /  ');
    }
}

function renderCanvasDividers(stage, dividers) {
    if (canvasDividers.length !== dividers.length) {
        for (const divider of canvasDividers.slice(dividers.length)) divider.remove();
        while (canvasDividers.length < dividers.length) {
            const divider = createCanvasDivider();
            canvasDividers.push(divider); stage.append(divider);
        }
        canvasDividers.length = dividers.length;
    }
    dividers.forEach((info, index) => {
        const divider = canvasDividers[index], row = info.orientation === 'row';
        divider.paneInfo = info;
        Object.assign(divider.style, boxStyle(info.rect));
        divider.className = `split-divider canvas-pane-divider ${row ? 'vertical' : 'horizontal'}`;
        divider.setAttribute('aria-orientation', row ? 'vertical' : 'horizontal');
    });
}
function createCanvasDivider() {
    const divider = document.createElement('div');
    divider.tabIndex = 0;
    divider.setAttribute('role', 'separator');
    divider.setAttribute('aria-label', 'Resize canvas panes');
    const resize = (start, info, delta) => {
        canvasPaneTree = Geometry.dockResize(start, info.path, info.index, delta, info.room, CANVAS_PANE_MIN);
        renderCanvasPanes(); renderDock();
    };
    divider.addEventListener('pointerdown', event => {
        if (event.button !== 0 || canvasLocked()) return;
        const start = canvasPaneTree, info = divider.paneInfo;
        beginDrag(divider, event, (dx, dy) => resize(start, info, info.orientation === 'row' ? dx : dy), moved => {
            if (moved) changed();
            else if (canvasPaneTree !== start) {
                canvasPaneTree = start;
                renderCanvasPanes(); renderDock();
            }
        });
    });
    divider.addEventListener('keydown', event => {
        const info = divider.paneInfo, row = info.orientation === 'row';
        const step = (row ? { ArrowLeft: -1, ArrowRight: 1 } : { ArrowUp: -1, ArrowDown: 1 })[event.key];
        if (!step || event.altKey || event.ctrlKey || event.metaKey || canvasLocked()) return;
        event.preventDefault(); event.stopPropagation();
        resize(canvasPaneTree, info, step * info.room * (event.shiftKey ? .2 : .05)); changed();
    });
    return divider;
}

function bindCanvasPanes() {
    const stage = $('#canvas-stage'), indicator = $('#canvas-pane-drop'), dialog = $('#canvas-tile-dialog'), target = $('#canvas-tile-target');
    $('#canvas-tab-add').onclick = () => createCanvas();
    $('#canvas-tile').onclick = () => {
        if (canvasLocked()) return;
        const tiled = new Set(Geometry.dockLeaves(canvasPaneTree));
        const others = canvasStates.filter(canvas => canvas !== activeCanvas);
        target.replaceChildren(...others.map(canvas => {
            const option = document.createElement('option');
            option.value = canvas.id; option.textContent = canvas.name;
            return option;
        }));
        target.value = (others.find(canvas => !tiled.has(canvas.id)) || others[0]).id;
        $('#canvas-tile-single').disabled = !canvasPaneTree;
        $('#canvas-tile-hide').hidden = !canvasPaneTree;
        dialog.showModal();
    };
    for (const side of ['right', 'bottom']) $('#canvas-tile-' + side).onclick = () => {
        dialog.close(); arrangeCanvasPane(target.value, activeCanvas.id, side);
    };
    $('#canvas-tile-single').onclick = () => { dialog.close(); showSingleCanvas(); };
    $('#canvas-tile-hide').onclick = () => { dialog.close(); hideActiveCanvasPane(); };
    const dropTarget = event => {
        if (!canvasDragId || !event.dataTransfer?.types.includes(CANVAS_DRAG_TYPE)) return null;
        const bounds = stage.getBoundingClientRect();
        const point = { x: event.clientX - bounds.left, y: event.clientY - bounds.top };
        for (const [id, rect] of canvasPaneGeometry(stage).panes) {
            if (id === canvasDragId || !rect.w || !rect.h || !Geometry.containsPoint(rect, point)) continue;
            const side = Geometry.dropSide(rect, point), box = { ...rect };
            if (side === 'left' || side === 'right') {
                box.w /= 2;
                if (side === 'right') box.x += box.w;
            } else {
                box.h /= 2;
                if (side === 'bottom') box.y += box.h;
            }
            return { id, side, box };
        }
        return null;
    };
    stage.addEventListener('dragover', event => {
        const drop = dropTarget(event);
        indicator.hidden = !drop;
        if (!drop) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = 'move';
        Object.assign(indicator.style, boxStyle(drop.box));
    });
    stage.addEventListener('dragleave', event => { if (!stage.contains(event.relatedTarget)) indicator.hidden = true; });
    stage.addEventListener('drop', event => {
        const drop = dropTarget(event), source = canvasDragId;
        canvasDragId = null; indicator.hidden = true;
        if (!drop || event.dataTransfer.getData(CANVAS_DRAG_TYPE) !== source) return;
        event.preventDefault();
        arrangeCanvasPane(source, drop.id, drop.side);
    });
}
