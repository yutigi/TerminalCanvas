const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { randomUUID } = require('node:crypto');
const fixture = require('./golden/renderer.json');
const PROFILES = fixture.profiles;
// Clone host-captured JSON for UI state tests; validation and factory parity live in Rust.
const createWorkspace = () => structuredClone(fixture.workspace);
const createCard = (options = {}) => ({ ...structuredClone(fixture.cards[options.profile || 'shell']), ...options, id: randomUUID() });

function twoCanvases() {
    const workspace = createWorkspace(), first = createCard({ title: 'Foreground' }), second = createCard({ title: 'Background' });
    workspace.cards = [first, second];
    workspace.canvases = [first, second].map((card, index) => ({ id: `canvas-${index}`, name: `Project ${index}`,
        camera: { x: index * -100, y: index * 50, z: index ? .75 : 1 }, cardIds: [card.id], itemIds: [], selected: card.id }));
    workspace.activeCanvas = 'canvas-0';
    return workspace;
}

// The sidebar lists every canvas: a row (fold, open, and actions buttons), then its terminals.
const outlineCanvases = elements => elements.get('#outline').children;
const outlineOpen = (elements, canvas = 0) => outlineCanvases(elements)[canvas].children[0].children[1];
const outlineActivity = (elements, canvas) => outlineOpen(elements, canvas).children[1].textContent;
const outlineTerminals = (elements, canvas = 0) => outlineCanvases(elements)[canvas].children[1].children;
const outlineTitles = (elements, canvas) => outlineTerminals(elements, canvas).map(row => row.children[1]?.textContent ?? row.textContent);

// A small DOM boundary substitute checks renderer boot/state without claiming visual coverage.
class Element {
    constructor() {
        this.children = []; this.queries = new Map(); this.value = ''; this.hidden = false; this.isConnected = true;
        const classes = new Set();
        this.style = { vars: {}, setProperty(name, value) { this.vars[name] = value; } };
        this.classList = {
            toggle(name, force = !classes.has(name)) { if (force) classes.add(name); else classes.delete(name); return !!force; },
            add(...names) { names.forEach(name => classes.add(name)); }, remove(...names) { names.forEach(name => classes.delete(name)); },
            contains: name => classes.has(name)
        };
        this.dataset = {}; this.lastChild = { textContent: '' }; this.clientWidth = 1100; this.clientHeight = 720;
        this.listeners = new Map(); this.listenerOptions = new Map(); this.attributes = new Map(); this.captured = new Set();
    }
    append(...children) {
        for (const child of children) {
            if (child.parentElement) child.parentElement.children = child.parentElement.children.filter(node => node !== child);
            child.parentElement = this;
            this.children.push(child);
        }
    }
    prepend(child) { this.children.unshift(child); }
    replaceChildren(...children) { this.children = children; }
    get childElementCount() { return this.children.length; }
    querySelector(selector) {
        if (!this.queries.has(selector)) { const child = new Element(); child.ownerDocument = this.ownerDocument; this.queries.set(selector, child); }
        return this.queries.get(selector);
    }
    querySelectorAll() { return []; }
    addEventListener(type, handler, options) {
        if (!this.listeners.has(type)) this.listeners.set(type, new Set());
        this.listeners.get(type).add(handler);
        this.listenerOptions.set(handler, options);
    }
    removeEventListener(type, handler) { this.listeners.get(type)?.delete(handler); }
    dispatch(type, values = {}) {
        let stopped = false;
        const event = { type, button: 0, pointerId: 1, clientX: 0, clientY: 0, target: this, preventDefault() {}, stopPropagation() { stopped = true; }, ...values };
        for (const handler of [...(this.listeners.get(type) || [])]) { handler(event); if (stopped) break; }
    }
    getBoundingClientRect() { return { left: 0, top: 0, width: this.clientWidth, height: this.clientHeight }; }
    getClientRects() { return this.hidden ? [] : [this.getBoundingClientRect()]; }
    setPointerCapture(id) { this.captured.add(id); }
    hasPointerCapture(id) { return this.captured.has(id); }
    releasePointerCapture(id) { this.captured.delete(id); }
    remove() { this.isConnected = false; }
    setAttribute(name, value) { this.attributes.set(name, value); }
    getAttribute(name) { return this.attributes.get(name) ?? null; }
    removeAttribute(name) { this.attributes.delete(name); }
    closest() { return null; }
    contains(element) { return !!element && (element === this || this.children.some(child => child.contains?.(element))); }
    click() { this.onclick?.(); }
    focus() { this.focusCount = (this.focusCount || 0) + 1; if (this.ownerDocument) this.ownerDocument.activeElement = this; }
    blur() { this.dispatch('blur'); }
    select() {}
    showModal() { this.open = true; }
    close() { this.open = false; this.dispatch('close'); }
}
class KeyboardTerminal {
    constructor(options = {}) { this.selection = ''; this.pasted = []; this.options = { ...options }; this.cols = 80; this.rows = 24; }
    loadAddon(addon) { addon.activate?.(this); }
    open() {}
    registerLinkProvider(provider) { this.linkProvider = provider; }
    onData(handler) { this.dataHandler = handler; }
    onResize(handler) { this.resizeHandler = handler; }
    resize(cols, rows) {
        if (cols === this.cols && rows === this.rows) return;
        this.cols = cols; this.rows = rows; this.resizeHandler?.({ cols, rows });
    }
    attachCustomKeyEventHandler(handler) { this.keyHandler = handler; }
    getSelection() { return this.selection; }
    hasSelection() { return !!this.selection; }
    paste(text) { this.pasted.push(text); }
    focus() {}
    reset() { this.selection = ''; }
    writeln() {}
    dispose() {}
}


test('legacy workspaces open as one canvas and keep format-3 serialized defaults', async () => {
    for (const version of [1, 2, 3]) {
        const board = createWorkspace(); board.version = version; board.cards.push(createCard());
        const { context, calls } = await boot(board);
        assert.equal(json(context, 'canvasStates.length'), 1);
        assert.deepEqual(json(context, 'workspaceSnapshot()'), { ...board, version: 3 });
        assert.equal(calls.length, 1, 'Opening a workspace never starts its terminals');
    }
});

test('canvas tabs tile live boards, preserve their views, and recover the resized layout', async () => {
    const board = twoCanvases();
    const { context, elements } = await boot(board, { terminals: true });
    const first = board.cards[0].id, second = board.cards[1].id;
    Object.assign(context, { first, second });
    const tabs = elements.get('#canvas-tabs').children;
    assert.deepEqual(tabs.map(tab => tab.textContent), ['Project 0', 'Project 1']);
    assert.equal(tabs[0].getAttribute('aria-selected'), 'true');
    tabs[0].dispatch('keydown', { key: 'ArrowRight' });
    assert.equal(json(context, 'activeCanvas.id'), 'canvas-1');
    assert.equal(tabs[1].getAttribute('aria-selected'), 'true');
    vm.runInContext(`
        globalThis.original = sessions.get(first).terminal;
        addItem(makeItem('note', { x: 10, y: 20, w: 100, h: 100 }));
        arrangeCanvasPane('canvas-0', 'canvas-1', 'left');
    `, context);
    assert.equal(json(context, 'sessions.get(first).element.hidden'), false);
    assert.equal(json(context, 'sessions.get(second).element.hidden'), false);
    assert.equal(json(context, 'sessions.get(first).element.parentElement === canvasPreviews.get(canvasStates[0]).scene'), true);
    vm.runInContext(`canvasDividers[0].dispatch('keydown', { key: 'ArrowRight' }); switchCanvas('canvas-0')`, context);
    assert.equal(json(context, 'workspace.items.length'), 0);
    assert.equal(json(context, 'canvasPreviews.get(canvasStates[1]).scene.contains(itemViews.get(canvasStates[1].board.items[0].id).element)'), true);
    assert.equal(json(context, 'original === sessions.get(first).terminal'), true);
    const saved = json(context, 'workspaceSnapshot()');
    assert.deepEqual(saved.canvasLayout, { orientation: 'row',
        children: [{ canvasId: 'canvas-0' }, { canvasId: 'canvas-1' }], sizes: [.55, 1 - .55] });
    context.saved = saved;
    vm.runInContext(`loadWorkspace(saved); createCanvas('Third')`, context);
    assert.deepEqual(json(context, 'Geometry.dockLeaves(canvasPaneTree)'), [json(context, 'activeCanvas.id'), 'canvas-1']);
    assert.equal(json(context, 'sessions.get(first).element.hidden'), true);
    vm.runInContext('showSingleCanvas()', context);
    assert.equal(json(context, 'sessions.get(second).element.hidden'), true);
    assert.equal(json(context, '"canvasLayout" in workspaceSnapshot()'), false);
    vm.runInContext('loadWorkspace(saved)', context);
    assert.deepEqual(json(context, 'workspaceSnapshot()'), saved);
});

test('canvas switching waits for minimap drags while new board items still render', async () => {
    const { context, elements } = await boot(twoCanvases());
    const map = elements.get('#minimap-map');
    map.dispatch('pointerdown', { clientX: 120, clientY: 60 });
    assert.equal(json(context, "switchCanvas('canvas-1')"), false);
    vm.runInContext("addItem(makeItem('note', { x: 10, y: 20, w: 100, h: 100 }))", context);
    assert.equal(elements.get('#minimap-cards').children.length, 2);
    map.dispatch('pointerup');
    assert.equal(json(context, "switchCanvas('canvas-1')"), true);
});

test('selecting an offscreen canvas tab scrolls only the tab strip', async () => {
    const { context, elements } = await boot(twoCanvases());
    const strip = elements.get('#canvas-tabs');
    strip.clientWidth = 100;
    strip.scrollLeft = 0;
    strip.getBoundingClientRect = () => ({ left: 20 });
    strip.children.forEach((tab, index) => {
        tab.getBoundingClientRect = () => {
            const left = 20 + index * 80 - strip.scrollLeft;
            return { left, right: left + 80 };
        };
        tab.scrollIntoView = () => assert.fail('Canvas tabs must not scroll ancestor elements');
    });
    assert.equal(json(context, "switchCanvas('canvas-1')"), true);
    assert.equal(strip.scrollLeft, 60);
    assert.equal(json(context, "switchCanvas('canvas-0')"), true);
    assert.equal(strip.scrollLeft, 0);
});

test('terminal tabs keep background processes, surface activity, and collapse when members close', async () => {
    const board = twoCanvases(), first = board.cards[0].id, second = createCard({ title: 'Second tab' });
    board.cards.push(second);
    board.canvases[0].cardIds.push(second.id);
    const { context, elements, onEvent, calls } = await boot(board, { terminals: true });
    Object.assign(context, { first, second: second.id });
    vm.runInContext(`
        globalThis.writes = [];
        sessions.get(first).terminal.write = (data, done) => { writes.push(data); done(); };
        select(first); select(second, { additive: true });
    `, context);
    elements.get('#terminal-stack').click();
    assert.equal(json(context, 'sessions.get(first).element.hidden'), true);
    onEvent({ type: 'data', id: first, data: 'tab output' });
    assert.deepEqual(json(context, 'writes'), ['tab output']);
    assert.equal(json(context, '[...dockTabs.values()][0].children[0].dataset.state'), 'New output');
    vm.runInContext(`[...dockTabs.values()][0].children[1].dispatch('keydown', { key: 'ArrowLeft' })`, context);
    assert.equal(json(context, 'sessions.get(first).element.hidden'), false);
    assert.equal(json(context, 'sessions.get(second).element.hidden'), true);
    assert.equal(json(context, 'sessions.get(first).tabActivity ?? null'), null);
    vm.runInContext(`[...dockTabs.values()][0].children[0].dispatch('keydown', { key: 'ArrowRight', altKey: true })`, context);
    const saved = json(context, 'workspaceSnapshot()');
    assert.deepEqual(saved.canvases[0].dock.layout, { cardId: first, tabs: [second.id, first] });
    assert.equal(calls.some(call => ['start', 'stop'].includes(call.action)), false);
    context.saved = saved;
    vm.runInContext(`loadWorkspace(saved); switchCanvas('canvas-1'); removeCard(anyCard(first)); switchCanvas('canvas-0')`, context);
    assert.deepEqual(json(context, 'dock.layout'), { cardId: second.id });
    assert.equal(json(context, 'sessions.get(second).element.hidden'), false);
    assert.equal(json(context, 'dockTabs.size'), 0);
});

test('many canvases can be created, reordered, renamed, and restored with independent cameras and history', async () => {
    const { context, elements } = await boot(createWorkspace());
    vm.runInContext(`
        addItem(makeItem('note', { x: 10, y: 20, w: 100, h: 100 }));
        workspace.camera = { x: 321, y: -456, z: .65 };
        globalThis.original = activeCanvas.id;
        for (let index = 0; index < 160; index++) createCanvas();
        workspace.camera = { x: -80, y: 42, z: 1.2 };
        reorderCanvas(-1); renameCanvas();
    `, context);
    elements.get('#canvas-name').value = 'My project 日本語';
    elements.get('#canvas-form').onsubmit({ preventDefault() {} });
    assert.equal(json(context, 'canvasStates.length'), 161);
    assert.equal(outlineCanvases(elements).length, 161);
    assert.equal(json(context, 'canvasStates.indexOf(activeCanvas)'), 159);
    assert.equal(json(context, 'activeCanvas.name'), 'My project 日本語');
    const saved = json(context, 'workspaceSnapshot()');
    vm.runInContext('switchCanvas(original)', context);
    assert.deepEqual(json(context, 'workspace.camera'), { x: 321, y: -456, z: .65 });
    assert.equal(json(context, 'workspace.items.length'), 1);
    assert.equal(json(context, 'boardHistory.undo.length'), 1);
    vm.runInContext('undo()', context);
    assert.equal(json(context, 'workspace.items.length'), 0);
    context.saved = saved; vm.runInContext('loadWorkspace(saved)', context);
    assert.deepEqual(json(context, 'workspace.camera'), { x: -80, y: 42, z: 1.2 });
    assert.equal(json(context, 'activeCanvas.name'), 'My project 日本語');
    assert.deepEqual(json(context, 'workspaceSnapshot()'), saved);
});

test('workspace themes reach hidden canvases, survive save and reload, and respect independent history', async () => {
    const board = twoCanvases(); board.terminalTheme = 'midnight'; board.cards[1].theme = 'paper';
    const { context, elements, calls } = await boot(board, { terminals: true });
    const backgrounds = () => json(context, '[...sessions.values()].map(s => s.terminal.options.theme.background)');
    const themes = require('../src/terminal-themes.js');
    assert.deepEqual(backgrounds(), [themes.midnight.background, themes.paper.background]);
    vm.runInContext(`
        globalThis.terminalsBefore = [...sessions.values()].map(s => s.terminal);
        addItem(makeItem('note', { x: 10, y: 20, w: 100, h: 100 }));
        switchCanvas('canvas-1'); setTerminalTheme('current', false, [workspace.cards[0]]); setTerminalTheme('paper', true);
        switchCanvas('canvas-0'); undo();
    `, context);
    assert.equal(json(context, 'workspace.items.length'), 0);
    assert.equal(elements.get('#workspace-theme').value, 'paper', 'an unrelated undo keeps the shared default');
    assert.deepEqual(backgrounds(), [themes.paper.background, themes.current.background]);
    vm.runInContext(`switchCanvas('canvas-1'); undo()`, context);
    assert.deepEqual(backgrounds(), [themes.midnight.background, themes.current.background]);
    vm.runInContext('redo(); undo(); undo(); redo(); redo(); createCanvas("New canvas")', context);
    assert.equal(elements.get('#workspace-theme').value, 'paper', 'new canvases inherit the workspace default');
    assert.equal(json(context, '[...sessions.values()].every((s, index) => s.terminal === terminalsBefore[index])'), true);
    await vm.runInContext('save()', context);
    const saved = JSON.parse(JSON.stringify(calls.find(call => call.action === 'save').payload));
    assert.equal(saved.terminalTheme, 'paper');
    assert.equal(saved.canvases.length, 3);
    assert.equal(saved.cards[1].theme, 'current');
    context.saved = saved; vm.runInContext('loadWorkspace(saved)', context);
    assert.deepEqual(json(context, 'workspaceSnapshot()'), saved);
    assert.deepEqual(backgrounds(), [themes.paper.background, themes.current.background]);
    vm.runInContext(`switchCanvas('canvas-0'); setTerminalTheme('current', true)`, context);
    assert.equal(json(context, '"terminalTheme" in workspaceSnapshot()'), false);
    assert.equal(json(context, 'canvasStates.every(canvas => !("terminalTheme" in canvas.board))'), true);
    assert.equal(calls.some(call => ['start', 'stop'].includes(call.action)), false);
});

test('hidden canvases keep complete writes, acknowledgments, cwd and session metadata without fitting', async () => {
    const board = twoCanvases(), hiddenId = board.cards[1].id;
    const { context, bridge, onEvent, calls, elements } = await boot(board, { terminals: true });
    context.hiddenId = hiddenId;
    vm.runInContext(`
        globalThis.output = []; globalThis.acks = [];
        const background = sessions.get(hiddenId);
        background.status = 'running';
        background.terminal.write = (data, done) => { output.push(data); done(); };
        background.terminal.writeln = data => output.push(data);
        background.fit.proposeDimensions = () => { throw new Error('Hidden terminal was fitted'); };
        Object.defineProperty(background.element, 'offsetWidth', { get() { throw new Error('Hidden terminal layout was read'); }, configurable: true });
        bridge.acknowledge = (id, length) => acks.push({ id, length });
        fitTerminal(background);
    `, context);
    const chunks = Array.from({ length: 400 }, (_, index) => `${index} 日本語 😀\r\n`);
    for (const data of chunks) onEvent({ type: 'data', id: hiddenId, data });
    assert.deepEqual(json(context, 'output'), chunks);
    assert.deepEqual(json(context, 'acks'), chunks.map(data => ({ id: hiddenId, length: data.length })));
    assert.equal(json(context, 'sessions.get(hiddenId).element.hidden'), true);
    assert.equal(outlineActivity(elements, 1), 'New output');
    assert.equal(outlineOpen(elements, 1).getAttribute('aria-label'), 'Project 1, 1 terminal, New output');
    assert.equal(outlineTerminals(elements, 1)[0].getAttribute('aria-label'), 'Background, New output');
    assert.ok(outlineTerminals(elements, 1)[0].classList.contains('attention'), 'the terminal with the output is marked, not only its canvas');
    assert.equal(elements.get('#canvas-activity').hidden, false);
    assert.match(elements.get('#canvas-activity').textContent, /Project 1: New output/);
    const session = { provider: 'codex', sessionId: randomUUID(), cwd: '/agent' };
    onEvent({ type: 'cwd', id: hiddenId, cwd: '/live' });
    onEvent({ type: 'metadata', id: hiddenId, cwd: '/latest', session });
    assert.equal(json(context, 'anyCard(hiddenId).cwd'), '/latest');
    assert.deepEqual(json(context, 'anyCard(hiddenId).session'), session);
    assert.equal(calls.some(call => call.action === 'stop'), false);
    onEvent({ type: 'recovered', id: hiddenId, exitCode: 1 });
    assert.equal(json(context, 'sessions.get(hiddenId).status'), 'running');
    assert.match(json(context, 'output.at(-1)'), /Started a fresh shell/);
    assert.deepEqual(json(context, 'output.slice(0, -1)'), chunks);

    onEvent({ type: 'exit', id: hiddenId, exitCode: 7 });
    assert.equal(json(context, 'sessions.get(hiddenId).status'), 'exited');
    assert.equal(outlineActivity(elements, 1), 'Exited');
    vm.runInContext(`delete sessions.get(hiddenId).element.offsetWidth; switchCanvas('canvas-1')`, context);
    assert.equal(json(context, 'sessions.get(hiddenId).element.hidden'), false);
    assert.equal(outlineActivity(elements, 1), '');
    assert.equal(outlineTerminals(elements, 1)[0].classList.contains('attention'), false);
    assert.equal(elements.get('#canvas-activity').hidden, true);
    await bridge.invoke('noop');
});

test('a hidden window acknowledges output on arrival so throttled parsing cannot pause the terminal', async () => {
    const board = createWorkspace(), card = createCard(); board.cards.push(card);
    const { context, onEvent, document, documentListeners } = await boot(board, { terminals: true });
    context.id = card.id;
    vm.runInContext(`
        globalThis.parsed = []; globalThis.acks = [];
        // Writes wait for xterm's (throttled) parse timer until the test runs it.
        sessions.get(id).terminal.write = (data, done) => parsed.push(done);
        bridge.acknowledge = (terminal, amount) => acks.push({ terminal, amount });
    `, context);
    const total = () => json(context, 'acks.reduce((sum, ack) => sum + ack.amount, 0)');
    const parse = () => vm.runInContext('parsed.shift()()', context);

    onEvent({ type: 'data', id: card.id, data: 'visible' });
    assert.equal(total(), 0, 'a visible window acknowledges only parsed output');
    parse();
    assert.deepEqual(json(context, 'acks'), [{ terminal: card.id, amount: 7 }]);

    onEvent({ type: 'data', id: card.id, data: 'waiting 日本語' });
    document.hidden = true; documentListeners.get('visibilitychange')();
    assert.equal(total(), 7 + 11, 'output already waiting is released when the window hides');
    onEvent({ type: 'data', id: card.id, data: '😀 while hidden' });
    assert.equal(total(), 7 + 11 + 15, 'hidden output is acknowledged on arrival');
    parse(); parse();
    assert.equal(total(), 7 + 11 + 15, 'parsing later never acknowledges twice');

    const chunk = 'x'.repeat(1_000_000);
    for (let index = 0; index < 5; index++) onEvent({ type: 'data', id: card.id, data: chunk });
    assert.equal(total(), 7 + 11 + 15 + 4_000_000, 'the unparsed backlog is bounded');
    assert.ok(json(context, 'acks.every(ack => ack.amount <= 1024 * 1024)'), 'each acknowledgment stays within the host limit');
    parse();
    assert.equal(total(), 33 + 5_000_000, 'parsing releases what the bound held back');
    onEvent({ type: 'data', id: card.id, data: 'held' });
    assert.equal(total(), 33 + 5_000_000, 'at the bound, output waits for parsing');
    parse();
    assert.equal(total(), 33 + 5_000_004);

    document.hidden = false; documentListeners.get('visibilitychange')();
    onEvent({ type: 'data', id: card.id, data: 'visible again' });
    assert.equal(total(), 33 + 5_000_004, 'a shown window waits for parsing again');
    while (json(context, 'parsed.length')) parse();
    assert.equal(total(), 33 + 5_000_004 + 13);
    assert.equal(json(context, 'sessions.get(id).unacknowledged'), 0);
});

test('canvas switches restore selection, fullscreen focus, and hide SVG connectors as well as cards', async () => {
    const board = twoCanvases();
    board.items = [{ id: 'connector', type: 'line', start: { id: board.cards[0].id }, end: { x: 12, y: 34 }, arrow: true }];
    board.canvases[0].itemIds = ['connector']; board.canvases[0].focused = board.cards[0].id;
    const { context, calls } = await boot(board);
    assert.equal(json(context, 'focused'), board.cards[0].id);
    vm.runInContext(`switchCanvas('canvas-1')`, context);
    assert.equal(json(context, 'focused'), null);
    assert.equal(json(context, 'itemViews.get("connector").element.style.display'), 'none');
    assert.equal(json(context, 'selected'), board.cards[1].id);
    context.firstId = board.cards[0].id;
    assert.equal(vm.runInContext('showTerminal(firstId)', context), true);
    assert.equal(json(context, 'activeCanvas.id'), 'canvas-0');
    assert.equal(json(context, 'focused'), board.cards[0].id);
    assert.equal(json(context, 'itemViews.get("connector").element.style.display'), '');
    assert.equal(calls.some(call => ['start', 'stop'].includes(call.action)), false);
});

test('deleting a canvas cancels safely and stops only its terminals after confirmation', async () => {
    const board = twoCanvases();
    const { context, elements, calls } = await boot(board);
    vm.runInContext('for (const s of sessions.values()) s.status = "running"', context);
    const canceled = vm.runInContext('deleteCanvas()', context);
    assert.equal(elements.get('#confirm-dialog').open, true);
    assert.match(elements.get('#confirm-description').textContent, /1 running terminal/);
    assert.equal(calls.filter(call => call.action === 'stop').length, 0);
    elements.get('#confirm-cancel').onclick(); await canceled;
    assert.equal(json(context, 'canvasStates.length'), 2);
    const deleted = vm.runInContext('deleteCanvas()', context);
    elements.get('#confirm-ok').onclick(); await deleted;
    assert.deepEqual(calls.filter(call => call.action === 'stop').map(call => call.payload.id), [board.cards[0].id]);
    assert.equal(json(context, 'canvasStates.length'), 1);
    assert.equal(json(context, 'sessions.size'), 1);
    assert.equal(json(context, 'activeCanvas.id'), 'canvas-1');
    assert.equal(json(context, '[...sessions.values()][0].status'), 'running');
    assert.equal(elements.get('#canvas-delete').disabled, true);
});

test('a failed process stop preserves the canvas and its terminal views', async () => {
    const { context, elements } = await boot(twoCanvases(), { respond: action => action === 'stop' ? { error: 'Stop failed' } : undefined });
    const deleting = vm.runInContext('deleteCanvas()', context);
    elements.get('#confirm-ok').onclick();
    await assert.rejects(deleting, /Stop failed/);
    assert.equal(json(context, 'canvasStates.length'), 2);
    assert.equal(json(context, 'sessions.size'), 2);
    assert.equal(json(context, 'canvasMutation'), false);
});

test('save, export and close include hidden canvases, images and their undo history', async () => {
    const { context, calls } = await boot(createWorkspace());
    vm.runInContext(`
        const image = { id: 'image', type: 'image', asset: '${'a'.repeat(64)}.png', x: 10, y: 20, w: 100, h: 100 };
        addItem(image); recordHistory(); removeItems(['image']);
        createCanvas('Second');
        addItem({ ...image, id: 'other', asset: '${'b'.repeat(64)}.png' });
    `, context);
    assert.deepEqual(json(context, 'referencedImages().sort()'), [`${'a'.repeat(64)}.png`, `${'b'.repeat(64)}.png`]);
    for (const action of ['autosave', 'save', 'export', 'close']) {
        context.action = action; await vm.runInContext('invoke(action, workspace)', context);
        const saved = calls.at(-1).payload;
        assert.equal(saved.canvases.length, 2); assert.equal(saved.items.length, 1);
        assert.equal(saved.activeCanvas, saved.canvases[1].id);
    }
});

test('canvas shortcuts work from xterm and mutations wait for gestures and imports', async () => {
    const board = twoCanvases();
    const { context, documentListeners } = await boot(board, { terminals: true });
    context.firstId = board.cards[0].id;
    assert.equal(vm.runInContext(`sessions.get(firstId).terminal.keyHandler({ key: 'PageDown', ctrlKey: true, shiftKey: true })`, context), false);
    const key = { key: 'PageDown', ctrlKey: true, shiftKey: true, preventDefault() {}, target: new Element() };
    documentListeners.get('keydown')(key);
    assert.equal(json(context, 'activeCanvas.id'), 'canvas-1');
    vm.runInContext('imageImports++;', context);
    assert.equal(vm.runInContext(`switchCanvas('canvas-0')`, context), false);
    vm.runInContext('imageImports--; activeDrags++;', context);
    assert.equal(vm.runInContext('createCanvas()', context), false);
    vm.runInContext('activeDrags--', context);
    documentListeners.get('keydown')({ ...key, key: 'K' });
    assert.equal(json(context, 'canvasStates.length'), 3);
});

test('a requested terminal beside a hidden parent switches to its owning canvas before placement', async () => {
    const board = twoCanvases();
    const { context } = await boot(board, { respond: (action, options) => action === 'create-card' ? { card: createCard(options) } : undefined });
    context.parentId = board.cards[1].id;
    vm.runInContext(`start = async () => {};`, context);
    await vm.runInContext(`openRequestedTerminal({ external: true, parent: parentId, profile: 'shell', title: 'Child' })`, context);
    assert.equal(json(context, 'activeCanvas.id'), 'canvas-1');
    assert.equal(json(context, 'workspace.cards.length'), 2);
    assert.equal(json(context, 'workspace.items[0].start.id'), board.cards[1].id);
    assert.equal(json(context, 'canvasStates[0].board.cards.length'), 1);
    assert.equal(json(context, 'canvasMutation'), false);
});

test('a terminal finishing startup on a hidden canvas does not take the keyboard', async () => {
    const board = twoCanvases();
    const { context } = await boot(board, { terminals: true });
    context.id = board.cards[0].id;
    vm.runInContext(`
        sessions.get(id).terminal.focus = () => { globalThis.stolenFocus = true; };
        bridge.invoke = async action => action === 'start' ? new Promise(resolve => { globalThis.completeStart = resolve; }) : ({ ok: true });
    `, context);
    const starting = vm.runInContext('start(workspace.cards[0])', context);
    await new Promise(resolve => setImmediate(resolve));
    vm.runInContext(`switchCanvas('canvas-1'); completeStart({ cwd: '/ready' })`, context);
    await starting;
    assert.equal(json(context, 'activeCanvas.id'), 'canvas-1');
    assert.equal(vm.runInContext('globalThis.stolenFocus', context), undefined);
    assert.equal(json(context, 'anyCard(id).cwd'), '/ready');
});

test('using the canvas selector remembers the terminal that had typing focus', async () => {
    const board = twoCanvases();
    const { context, document, documentListeners } = await boot(board, { terminals: true });
    vm.runInContext(`const current = sessions.get(selected); current.status = 'running'; current.terminal.focus = () => { globalThis.focusRestored = true; };`, context);
    documentListeners.get('focusin')({ target: { closest: selector => selector === '.xterm' ? {} : null } });
    document.activeElement = { closest: selector => selector === '.canvas-manager' ? {} : null };
    vm.runInContext(`switchCanvas('canvas-1'); switchCanvas('canvas-0')`, context);
    assert.equal(json(context, 'globalThis.focusRestored'), true);
});

test('the workspace item budget includes hidden boards and prevents undo from exceeding it', async () => {
    const { context, elements } = await boot(createWorkspace());
    vm.runInContext(`
        globalThis.firstCanvas = activeCanvas.id;
        addItem(makeItem('note', { x: 0, y: 0, w: 100, h: 100 }));
        recordHistory(); removeItems([workspace.items[0].id]);
        createCanvas();
        addItems(Array.from({ length: 1000 }, () => makeItem('note', { x: 0, y: 0, w: 100, h: 100 })));
        switchCanvas(firstCanvas);
        undo();
    `, context);
    assert.equal(json(context, 'workspace.items.length'), 0);
    assert.equal(json(context, 'boardHistory.undo.length'), 2, 'A blocked undo must remain available');
    assert.equal(json(context, 'workspaceItemCount()'), 1000);
    assert.match(elements.get('#toast').textContent, /1,000 canvas items/);
});
async function boot(workspace, { initialized = true, respond, terminals = false, clipboard = { text: '' }, readClipboard, platform = 'win32', remote = false, role = 'control', ...windowOverrides } = {}) {
    const html = fs.readFileSync(path.join(__dirname, '../src/index.html'), 'utf8');
    const elements = new Map([...html.matchAll(/\bid="([^"]+)"/g)].map(match => ['#' + match[1], new Element()]));
    elements.get('#toast').hidden = true;
    elements.get('#canvas-menu').hidden = true;
    elements.get('#view-menu').hidden = true;
    for (const menu of ['#workspace-menu', '#profile-list', '#canvas-actions']) elements.get(menu).hidden = true;
    elements.get('#terminal-style').hidden = true;
    elements.get('#terminal-image-preview').hidden = true;
    elements.get('#update-announcement').hidden = true;
    elements.get('#minimap-map').clientWidth = 198;
    elements.get('#minimap-map').clientHeight = 120;
    const calls = [];
    let onEvent;
    const bridge = {
        remote,
        role,
        async invoke(action, payload) {
            calls.push({ action, payload });
            const response = respond?.(action, payload);
            if (response) return response;
            if (action === 'initialize') return initialized ? { workspace: structuredClone(workspace), profiles: PROFILES, home: '', platform } : new Promise(() => {});
            if (action === 'clipboard-write') clipboard.text = payload;
            if (action === 'clipboard-read') return readClipboard ? readClipboard() : { text: clipboard.text };
            return { ok: true };
        },
        onEvent(handler) { onEvent = handler; this.event = handler; }, resize() {}, acknowledge() {}, input() {}
    };
    const documentListeners = new Map();
    const document = Object.assign(new Element(), {
        body: new Element(),
        querySelector: selector => selector === 'dialog[open]' ? [...elements.values()].find(e => e.open) : elements.get(selector),
        querySelectorAll: () => [], createElement: () => Object.assign(new Element(), { ownerDocument: document }), createElementNS: () => new Element(), addEventListener(type, fn) { documentListeners.set(type, fn); Element.prototype.addEventListener.call(this, type, fn); }
    });
    for (const element of elements.values()) element.ownerDocument = document;
    // Most tests drag by exact pointer distances, so they start with snapping off; snapping tests pass their own storage.
    const stored = new Map([['terminal-canvas.snapping.v1', JSON.stringify({ enabled: false, grid: 24 })]]);
    const localStorage = { getItem: key => stored.get(key) ?? null, setItem: (key, value) => stored.set(key, value) };
    const window = Object.assign(new Element(), { terminalCanvas: bridge, localStorage }, terminals ? { Terminal: KeyboardTerminal, FitAddon: { FitAddon: class {} } } : {}, windowOverrides);
    const frames = [];
    const mutations = [];
    const context = vm.createContext({ document, window, performance: { now: () => 0 }, ResizeObserver: class { observe() {} disconnect() {} }, MutationObserver: class { constructor(callback) { mutations.push(callback); } observe() {} }, crypto: { randomUUID }, setTimeout: () => 1, clearTimeout() {}, requestAnimationFrame: callback => frames.push(callback) });
    // Load renderer scripts in the same order as index.html.
    for (const [, script] of html.matchAll(/<script src="\.\/([^"]+)" defer>/g)) vm.runInContext(fs.readFileSync(path.join(__dirname, '../src', script), 'utf8'), context);
    await new Promise(resolve => setImmediate(resolve));
    return { elements, calls, context, onEvent, document, window, bridge, documentListeners, frames, mutations, event: payload => bridge.event(payload) };
}

const canvasTarget = selector => ({ closest: query => query.split(',').map(part => part.trim()).includes(selector) ? {} : null });
function openMenu(elements, values = {}) {
    let prevented = false;
    elements.get('#viewport').dispatch('contextmenu', { button: 2, clientX: 400, clientY: 300, preventDefault() { prevented = true; }, ...values });
    return prevented;
}

test('SSH capture restores older rows to an xterm scrollback buffer', async t => {
    const { Terminal } = require('@xterm/xterm');
    const { SerializeAddon } = require('@xterm/addon-serialize');
    const desktop = new Terminal({ cols: 20, rows: 5 });
    const remote = new Terminal({ cols: 20, rows: 5 });
    t.after(() => { desktop.dispose(); remote.dispose(); });
    const rows = Array.from({ length: 20 }, (_, i) => 'line ' + i).join('\r\n');
    await new Promise(resolve => desktop.write(rows, resolve));
    const board = createWorkspace(), card = createCard();
    board.cards.push(card);
    const { calls, context } = await boot(board, { SerializeAddon: { SerializeAddon } });
    Object.assign(context, { TextEncoder, desktop, terminalId: card.id });
    vm.runInContext('Object.assign(sessions.get(terminalId), { terminal: desktop, status: "running" })', context);
    await vm.runInContext('captureRemoteScreens({ requestId: "browser", ids: [terminalId] })', context);
    await vm.runInContext('captureRemoteScreens({ requestId: "ssh", ids: [terminalId], scrollback: true })', context);
    const [browser, ssh] = calls.filter(call => call.action === 'remote-snapshot');
    assert.doesNotMatch(browser.payload.screens[card.id], /line 0\b/);
    await new Promise(resolve => remote.write(ssh.payload.screens[card.id], resolve));
    assert.equal(remote.buffer.active.baseY, 15);
    remote.scrollLines(-15);
    assert.equal(remote.buffer.active.viewportY, 0);
    assert.equal(remote.buffer.active.getLine(remote.buffer.active.viewportY).translateToString(true), 'line 0');
    await new Promise(resolve => desktop.write('\x1b[?1049h\x1b[?1000h\x1b[?1006hfull-screen app', resolve));
    await vm.runInContext('captureRemoteScreens({ requestId: "alternate", ids: [terminalId], scrollback: true })', context);
    remote.reset();
    await new Promise(resolve => remote.write(calls.at(-1).payload.screens[card.id], resolve));
    assert.equal(remote.buffer.active.type, 'alternate');
    assert.equal(remote.modes.mouseTrackingMode, 'vt200');
    assert.equal(remote._core.coreMouseService.activeEncoding, 'SGR');
    await new Promise(resolve => remote.write('\x1b[?1049l', resolve));
    assert.equal(remote.buffer.active.getLine(0).translateToString(true), 'line 0');
});

test('canvas menu opens only on empty background and uses the sidebar launch profiles', async () => {
    const { elements, calls } = await boot(createWorkspace());
    const menu = elements.get('#canvas-menu'), profiles = elements.get('#canvas-menu-profiles').children;
    assert.equal(menu.hidden, true);
    assert.deepEqual(profiles.map(button => button.children[1].textContent), PROFILES.map(profile => profile.name));
    for (const button of profiles) assert.equal(button.attributes.get('role'), 'menuitem');
    for (const selector of ['.terminal-card', '.canvas-item', '.canvas-line', '.minimap', '.canvas-toolbar', '.create-toolbar', '.style-toolbar', '.exit-focus', 'button', 'input', '[contenteditable="true"]']) {
        assert.equal(openMenu(elements, { target: canvasTarget(selector) }), false, selector);
        assert.equal(menu.hidden, true, selector);
    }
    assert.equal(openMenu(elements), true);
    assert.equal(menu.hidden, false);
    assert.equal(profiles[0].focusCount, 1);
    assert.equal(profiles[0].tabIndex, 0);
    assert.deepEqual(calls.map(call => call.action), ['initialize']);
});

test('canvas menu clears old launch points on a canvas switch and creates only on the active canvas', async () => {
    const board = twoCanvases();
    const { elements, context, calls } = await boot(board, { respond: (action, payload) => action === 'create-card' ? { card: createCard(payload) } : null });
    vm.runInContext('start = async () => {}; canvasMutation = true', context);
    assert.equal(openMenu(elements), false, 'an asynchronous canvas mutation cannot open a menu');
    vm.runInContext('canvasMutation = false', context);
    assert.equal(openMenu(elements), true);
    assert.ok(json(context, 'canvasMenuPoint'));
    vm.runInContext('switchCanvas("canvas-1")', context);
    assert.equal(elements.get('#canvas-menu').hidden, true);
    assert.equal(json(context, 'canvasMenuPoint'), null);
    assert.equal(openMenu(elements), true);
    const point = json(context, 'canvasMenuPoint');
    elements.get('#canvas-menu-profiles').children[0].click();
    assert.equal(vm.runInContext('switchCanvas("canvas-0")', context), false, 'the launch dialog keeps its owning canvas active');
    elements.get('#launch-form').onsubmit({ preventDefault() {} }); await flush();
    const request = calls.find(call => call.action === 'create-card').payload;
    assert.deepEqual({ x: request.x, y: request.y }, point);
    assert.deepEqual(json(context, 'canvasStates.map(canvas => canvas.board.cards.length)'), [1, 2]);
    assert.equal(json(context, 'sessions.get(workspace.cards.at(-1).id).canvas.id'), 'canvas-1');
});

test('canvas menu is unavailable before initialization, during drags, in Focus, or behind a dialog', async () => {
    const loading = await boot(createWorkspace(), { initialized: false });
    assert.equal(openMenu(loading.elements), false);
    const board = createWorkspace(); board.cards.push(createCard());
    const { elements, context } = await boot(board);
    vm.runInContext('activeDrags = 1', context);
    assert.equal(openMenu(elements), false);
    vm.runInContext('activeDrags = 0; setFocus(workspace.cards[0].id)', context);
    assert.equal(openMenu(elements), false);
    vm.runInContext('setFocus(null); openLaunch()', context);
    assert.equal(openMenu(elements), false);
});

test('hand tool hit testing keeps cards and shapes out of the background menu', async () => {
    const board = createWorkspace(); board.camera = { x: 0, y: 0, z: 1 };
    board.cards.push(createCard({ x: 100, y: 100 }));
    board.items.push({ id: 'shape', type: 'shape', shape: 'rect', x: 800, y: 100, w: 150, h: 100, text: '' });
    const { elements, context } = await boot(board);
    vm.runInContext('setTool("hand")', context);
    // In hand mode the browser targets the viewport even above an existing item.
    assert.equal(openMenu(elements, { clientX: 200, clientY: 200 }), false);
    assert.equal(openMenu(elements, { clientX: 850, clientY: 150 }), false);
    assert.equal(openMenu(elements, { clientX: 1000, clientY: 200 }), true);
});

test('menu creation retains the clicked world point through the launch form at different zooms', async () => {
    for (const z of [.35, 1, 1.5]) {
        const board = createWorkspace(); board.camera = { x: -160, y: 85, z };
        const { elements, context, calls } = await boot(board, { respond: (action, payload) => action === 'create-card' ? { card: createCard(payload) } : null });
        const viewport = elements.get('#viewport');
        viewport.getBoundingClientRect = () => ({ left: 250, top: 140, width: 1100, height: 720 });
        vm.runInContext('start = async card => invoke("start", { card })', context);
        assert.equal(openMenu(elements, { clientX: 683, clientY: 465 }), true);
        const expected = { x: (683 - 250 + 160) / z, y: (465 - 140 - 85) / z };
        elements.get('#canvas-menu-profiles').children[1].click();
        assert.equal(elements.get('#canvas-menu').hidden, true);
        assert.equal(elements.get('#launch-dialog').open, true);
        assert.equal(elements.get('#profile').value, PROFILES[1].id);
        assert.equal(elements.get('#command').value, PROFILES[1].command);
        assert.equal(calls.length, 1, 'choosing a profile does not start anything');
        // A camera change while the form is open must not move the requested world point.
        vm.runInContext('workspace.camera = { x: 12, y: 34, z: 1.2 }', context);
        elements.get('#terminal-title').value = 'Reviewed name'; elements.get('#terminal-title').oninput();
        elements.get('#cwd').value = '/project';
        elements.get('#launch-form').onsubmit({ preventDefault() {} }); await flush();
        const request = calls.find(call => call.action === 'create-card').payload;
        assert.deepEqual({ x: request.x, y: request.y }, expected);
        assert.equal(request.title, 'Reviewed name'); assert.equal(request.cwd, '/project');
        assert.equal(request.titleMode, 'manual');
        assert.equal(calls.filter(call => call.action === 'start').length, 1);
    }
});

test('canceling a menu launch does not create a card or change the next normal launch position', async () => {
    const { elements, calls, context } = await boot(createWorkspace(), { respond: (action, payload) => action === 'create-card' ? { card: createCard(payload) } : null });
    vm.runInContext('start = async () => {}', context);
    openMenu(elements); elements.get('#canvas-menu-profiles').children[0].click();
    elements.get('#terminal-title').value = 'Cancelled manual name'; elements.get('#terminal-title').oninput();
    elements.get('#launch-dialog').close();
    assert.deepEqual(calls.map(call => call.action), ['initialize']);
    elements.get('#add-terminal').click();
    const expected = json(context, '({ x: Math.round((60 - workspace.camera.x) / workspace.camera.z), y: Math.round((40 - workspace.camera.y) / workspace.camera.z) })');
    elements.get('#launch-form').onsubmit({ preventDefault() {} }); await flush();
    const request = calls.find(call => call.action === 'create-card').payload;
    assert.deepEqual({ x: request.x, y: request.y }, expected);
    assert.equal(request.titleMode, 'automatic', 'cancelled menu edits do not make the next ordinary title manual');
});

test('menu launches reset reviewed duplicate appearance and duplicate review resets menu placement', async () => {
    const board = createWorkspace(); board.terminalTheme = 'midnight';
    board.cards.push(createCard({ fontSize: 20, color: 'red', theme: 'paper', claudeAccount: 'Work' }));
    const { elements, calls, context } = await boot(board, { terminals: true, respond: (action, payload) =>
        action === 'create-card' ? { card: createCard(payload) }
            : action === 'duplicate-directory' ? { cwd: '/review', warning: 'Review folder.' } : null });
    vm.runInContext('start = async () => {}', context);
    await vm.runInContext('duplicateTerminal(workspace.cards[0])', context);
    elements.get('#launch-dialog').close();
    assert.equal(openMenu(elements), true);
    const point = json(context, 'canvasMenuPoint');
    elements.get('#canvas-menu-profiles').children[0].click();
    elements.get('#launch-form').onsubmit({ preventDefault() {} }); await flush();
    const request = calls.find(call => call.action === 'create-card').payload;
    assert.deepEqual({ x: request.x, y: request.y }, point);
    assert.equal(request.titleMode, 'automatic');
    assert.deepEqual(json(context, '[workspace.cards.at(-1).fontSize ?? null, workspace.cards.at(-1).color ?? null, workspace.cards.at(-1).theme ?? null, workspace.cards.at(-1).claudeAccount ?? null]'), [null, null, null, null]);
    assert.equal(json(context, 'sessions.get(workspace.cards.at(-1).id).terminal.options.theme.background'), vm.runInContext('window.TerminalCanvasThemes.midnight.background', context));

    // A cancelled menu launch must not supply the position for a reviewed duplicate.
    openMenu(elements); elements.get('#canvas-menu-profiles').children[0].click();
    elements.get('#launch-dialog').close();
    await vm.runInContext('duplicateTerminal(workspace.cards[0])', context);
    const expected = json(context, '({ x: Math.round((60 - workspace.camera.x) / workspace.camera.z + (workspace.cards.length % 4) * 35), y: Math.round((40 - workspace.camera.y) / workspace.camera.z + (workspace.cards.length % 4) * 35) })');
    elements.get('#launch-form').onsubmit({ preventDefault() {} }); await flush();
    const duplicate = calls.filter(call => call.action === 'create-card').at(-1).payload;
    assert.deepEqual({ x: duplicate.x, y: duplicate.y }, expected);
    assert.deepEqual(json(context, '[workspace.cards.at(-1).fontSize, workspace.cards.at(-1).color, workspace.cards.at(-1).theme, workspace.cards.at(-1).claudeAccount]'), [20, 'red', 'paper', 'Work']);
    assert.equal(json(context, 'sessions.get(workspace.cards.at(-1).id).terminal.options.theme.background'), vm.runInContext('window.TerminalCanvasThemes.paper.background', context));
});

test('canvas Find opens the shared switcher; a result reveals and highlights without typing', async () => {
    const board = createWorkspace(); board.cards.push(createCard({ x: 5000, y: -3000, title: 'repo · Codex', titleMode: 'automatic' }));
    const { elements, calls, context, onEvent } = await boot(board);
    const query = elements.get('#switcher-query');
    const before = json(context, 'workspace.camera');
    openMenu(elements); elements.get('#canvas-menu-find').click();
    assert.equal(elements.get('#canvas-menu').hidden, true);
    assert.equal(elements.get('#terminal-switcher').open, true);
    assert.equal(query.focusCount, 1);
    query.value = 'Far away'; query.oninput();
    assert.deepEqual(switcherState(context).matches, []);
    onEvent({ type: 'title', id: board.cards[0].id, title: 'Far away', titleMode: 'automatic', titleRevision: 1 });
    assert.deepEqual(switcherState(context).matches, [board.cards[0].id]);
    assert.equal(query.value, 'Far away');
    elements.get('#switcher-results').children[0].click();
    assert.equal(elements.get('#terminal-switcher').open, false);
    assert.equal(json(context, 'keyboardCurrent'), board.cards[0].id);
    assert.equal(json(context, 'selected'), board.cards[0].id);
    assert.equal(json(context, 'workspace.camera.z'), before.z);
    assert.notDeepEqual(json(context, 'workspace.camera'), before);
    assert.equal(vm.runInContext('sessions.get(workspace.cards[0].id).element.classList.contains("keyboard-current")', context), true);
    assert.deepEqual(calls.map(call => call.action), ['initialize']);
});

test('canvas Find preserves collapsed sidebar preferences and cancellation restores canvas focus', async () => {
    const { elements, document, context } = await boot(createWorkspace(), { localStorage: sidebarStorage() });
    outlineCanvases(elements)[0].children[0].children[0].click(); elements.get('#sidebar-toggle').click();
    const before = json(context, 'workspace.camera');
    assert.equal(openMenu(elements), true);
    elements.get('#canvas-menu-find').click();
    assert.equal(elements.get('#canvas-menu').hidden, true);
    assert.equal(document.activeElement, elements.get('#switcher-query'));
    assert.equal(elements.get('#terminal-switcher').open, true);
    assert.equal(elements.get('#sidebar').hidden, true);
    assert.equal(json(context, 'sidebarPreferences.folded.length'), 1);
    elements.get('#terminal-switcher').dispatch('keydown', { key: 'Escape' });
    assert.equal(document.activeElement, elements.get('#viewport'));
    assert.deepEqual(json(context, 'workspace.camera'), before);
});

test('Menu key and Shift+F10 open at the last background point or view center and keep terminal keys alone', async () => {
    const { elements, document, context } = await boot(createWorkspace());
    const viewport = elements.get('#viewport'), menu = elements.get('#canvas-menu');
    const point = (x, y) => json(context, `toWorld({ clientX: ${x}, clientY: ${y} })`);
    document.dispatch('keydown', { key: 'F10', shiftKey: true, isComposing: true, target: viewport });
    assert.equal(menu.hidden, true, 'text composition keeps its keys');
    for (const values of [{ key: 'ContextMenu' }, { key: 'F10', shiftKey: true }]) {
        document.dispatch('keydown', { ...values, target: viewport });
        assert.equal(menu.hidden, false);
        assert.deepEqual(json(context, 'canvasMenuPoint'), point(550, 360));
        document.dispatch('keydown', { key: 'Escape', target: viewport });
    }
    viewport.dispatch('pointermove', { clientX: 380, clientY: 220 });
    document.dispatch('keydown', { key: 'ContextMenu', target: viewport });
    assert.deepEqual(json(context, 'canvasMenuPoint'), point(380, 220));
    document.dispatch('keydown', { key: 'Escape', target: viewport });
    for (const selector of ['.terminal-card', '.canvas-item', '.minimap', 'input', 'button']) {
        document.dispatch('keydown', { key: 'F10', shiftKey: true, target: canvasTarget(selector) });
        assert.equal(menu.hidden, true, selector);
    }
});

test('menu keyboard navigation wraps, activates once, isolates canvas shortcuts, and dismisses', async () => {
    const { elements, document, context } = await boot(createWorkspace());
    const viewport = elements.get('#viewport'), menu = elements.get('#canvas-menu');
    const buttons = [...elements.get('#canvas-menu-profiles').children, elements.get('#canvas-menu-find')];
    const key = (key, values = {}) => document.dispatch('keydown', { key, target: viewport, ...values });
    openMenu(elements);
    key('ArrowUp', { isComposing: true }); assert.equal(buttons[0].tabIndex, 0);
    key('ArrowUp'); assert.equal(buttons.at(-1).tabIndex, 0);
    key('ArrowDown'); assert.equal(buttons[0].tabIndex, 0);
    key('ArrowDown'); assert.equal(buttons[1].tabIndex, 0);
    key('Home'); assert.equal(buttons[0].tabIndex, 0);
    key('End'); assert.equal(buttons.at(-1).tabIndex, 0);
    key('n'); assert.equal(json(context, 'activeTool'), 'select');
    key('Delete'); assert.equal(menu.hidden, false);
    key('Enter', { repeat: true }); assert.equal(menu.hidden, false);
    key('Enter'); assert.equal(menu.hidden, true); assert.equal(elements.get('#switcher-query').focusCount, 1);
    elements.get('#terminal-switcher').dispatch('keydown', { key: 'Escape' });
    openMenu(elements); key('Escape'); assert.equal(menu.hidden, true); assert.ok(viewport.focusCount);
    openMenu(elements); key('Tab'); assert.equal(menu.hidden, true);
    openMenu(elements); key(' '); assert.equal(menu.hidden, true); assert.equal(elements.get('#launch-dialog').open, true);
});

test('menu clamps its displayed bounds without moving the launch point and closes on outside actions', async () => {
    const { elements, document, window, context } = await boot(createWorkspace());
    const menu = elements.get('#canvas-menu');
    menu.getBoundingClientRect = () => ({ width: 230, height: 280 });
    openMenu(elements, { clientX: 1098, clientY: 719 });
    assert.equal(menu.style.left, '870px'); assert.equal(menu.style.top, '440px');
    assert.deepEqual(json(context, 'canvasMenuPoint'), json(context, 'toWorld({ clientX: 1098, clientY: 719 })'));
    document.dispatch('pointerdown', { target: canvasTarget('#canvas-menu') });
    assert.equal(menu.hidden, false, 'menu clicks are not outside clicks');
    document.dispatch('scroll', { target: canvasTarget('#canvas-menu') });
    document.dispatch('wheel', { target: canvasTarget('#canvas-menu') });
    assert.equal(menu.hidden, false, 'a profile list taller than the window can still scroll');
    const dismissals = [
        () => document.dispatch('pointerdown'), () => document.dispatch('wheel'), () => document.dispatch('scroll'),
        () => window.dispatch('blur'), () => window.dispatch('resize'), () => vm.runInContext('zoom(1.1)', context)
    ];
    for (const dismiss of dismissals) { openMenu(elements); dismiss(); assert.equal(menu.hidden, true); }
    elements.get('#viewport').clientWidth = 150; elements.get('#viewport').clientHeight = 100;
    openMenu(elements); assert.equal(menu.style.left, '0px'); assert.equal(menu.style.top, '0px');
});

test('restored AI sessions offer Resume and a fresh shell without launching anything', async () => {
    const workspace = createWorkspace();
    const card = { ...createCard({ profile: 'claude' }), session: { provider: 'claude', sessionId: '12345678-1234-4321-9876-123456789abc', cwd: '/project' } };
    workspace.cards.push(card);
    const { context, calls } = await boot(workspace);
    assert.equal(vm.runInContext('[...sessions.values()][0].status', context), 'idle');
    assert.match(vm.runInContext('[...sessions.values()][0].element.querySelector(\'[data-action="start"]\').innerHTML', context), /Resume session/);
    assert.match(vm.runInContext('[...sessions.values()][0].element.querySelector(\'.placeholder-copy\').textContent', context), /Saved Claude Code session/);
    assert.deepEqual(calls.map(c => c.action), ['initialize']);
});

test('automatic titles refresh header, outline, minimap, and search while rejecting stale or malformed events', async () => {
    const workspace = createWorkspace();
    const card = createCard({ title: 'repo · Codex', titleMode: 'automatic' }); workspace.cards.push(card);
    const { context, onEvent, elements, calls } = await boot(workspace);
    const event = { type: 'title', id: card.id, title: 'Fix ไทย 🚀', titleMode: 'automatic', titleRevision: 1 };
    onEvent(event);
    assert.equal(json(context, 'workspace.cards[0].title'), event.title);
    assert.equal(vm.runInContext('sessions.get(workspace.cards[0].id).element.querySelector(".card-title").textContent', context), event.title);
    assert.equal(outlineTerminals(elements)[0].children[1].textContent, event.title);
    assert.equal(elements.get('#minimap-cards').children[0].title, event.title);
    elements.get('#search').value = 'ไทย'; elements.get('#search').oninput();
    assert.equal(outlineTerminals(elements)[0].children[1].textContent, event.title);
    for (const patch of [{ title: 'Old', titleRevision: 0 }, { title: 'bad\nname', titleRevision: 2 },
        { title: '🚀'.repeat(51), titleRevision: 2 }, { title: 'bidi\u202e', titleRevision: 2 }]) onEvent({ ...event, ...patch });
    assert.equal(json(context, 'workspace.cards[0].title'), event.title);
    assert.deepEqual(calls.map(call => call.action), ['initialize'], 'title events never execute commands');
});

test('renaming immediately takes manual precedence during pending generation and can return to automatic', async () => {
    const workspace = createWorkspace();
    const card = createCard({ title: 'repo · Codex', titleMode: 'automatic' }); workspace.cards.push(card);
    let finish, revision = 2;
    const respond = (action, payload) => action === 'rename-title' ? new Promise(resolve => {
        finish = () => resolve({ card: { title: payload.mode === 'manual' ? payload.title : 'repo · Codex', titleMode: payload.mode, titleRevision: revision++ } });
    }) : null;
    const { context, onEvent, elements } = await boot(workspace, { respond });
    vm.runInContext('sessions.get(workspace.cards[0].id).element.querySelector(".card-title").onclick()', context);
    assert.equal(elements.get('#title-dialog').open, true);
    assert.match(elements.get('#title-mode').textContent, /Automatic/);
    const saving = vm.runInContext('renameTerminal(workspace.cards[0], "manual", "My own title")', context);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(json(context, 'workspace.cards[0].titleMode'), 'manual');
    onEvent({ type: 'title', id: card.id, title: 'Late generation', titleMode: 'automatic', titleRevision: 1 });
    assert.equal(json(context, 'workspace.cards[0].title'), 'My own title');
    finish(); await saving;
    assert.equal(elements.get('#title-dialog').open, false);
    onEvent({ type: 'title', id: card.id, title: 'Another generation', titleMode: 'automatic', titleRevision: 3 });
    assert.equal(json(context, 'workspace.cards[0].title'), 'My own title');
    const automatic = vm.runInContext('renameTerminal(workspace.cards[0], "automatic")', context);
    await new Promise(resolve => setImmediate(resolve));
    onEvent({ type: 'title', id: card.id, title: 'New session task', titleMode: 'automatic', titleRevision: 4 });
    finish(); await automatic;
    assert.equal(json(context, 'workspace.cards[0].titleMode'), 'automatic');
    assert.equal(json(context, 'workspace.cards[0].title'), 'New session task');
});

test('legacy names remain manual, invalid edits fail, and pending renames cannot mutate a replacement workspace', async () => {
    const workspace = createWorkspace(); workspace.cards.push(createCard({ title: 'Codex' }));
    const { context, onEvent } = await boot(workspace);
    onEvent({ type: 'title', id: workspace.cards[0].id, title: 'Should not apply', titleMode: 'automatic', titleRevision: 1 });
    assert.equal(json(context, 'workspace.cards[0].title'), 'Codex');
    for (const invalid of ['', 'a\nb', '🚀'.repeat(51)]) {
        context.invalid = invalid;
        await assert.rejects(vm.runInContext('renameTerminal(workspace.cards[0], "manual", invalid)', context), /without controls/);
    }
    vm.runInContext(`bridge.invoke = async action => action === 'rename-title'
        ? new Promise(resolve => { globalThis.finishRename = resolve; }) : ({ ok: true });`, context);
    const saving = vm.runInContext('renameTerminal(workspace.cards[0], "manual", "Pending")', context);
    await new Promise(resolve => setImmediate(resolve));
    vm.runInContext('loadWorkspace({ version: 3, name: "Other", camera: { x: 0, y: 0, z: 1 }, cards: [], items: [] }); finishRename({ card: { title: "Late", titleMode: "manual", titleRevision: 2 } })', context);
    await saving;
    assert.deepEqual(json(context, 'workspace.cards'), []);
});

test('launch defaults are automatic, while typed names stay manual even when equal to the profile default', async () => {
    const respond = (action, payload) => action === 'create-card' ? { card: createCard(payload) } : null;
    const { elements, calls } = await boot(createWorkspace(), { respond, terminals: true });
    const flush = () => new Promise(resolve => setImmediate(resolve));
    elements.get('#add-terminal').onclick();
    elements.get('#launch-form').onsubmit({ preventDefault() {} }); await flush();
    assert.equal(calls.find(call => call.action === 'create-card').payload.titleMode, 'automatic');
    elements.get('#add-terminal').onclick();
    elements.get('#terminal-title').value = 'Terminal'; elements.get('#terminal-title').oninput();
    elements.get('#launch-form').onsubmit({ preventDefault() {} }); await flush();
    assert.equal(calls.filter(call => call.action === 'create-card').at(-1).payload.titleMode, 'manual');
});

test('title events from an earlier workspace cannot rename a restored card with the same ID', async () => {
    const workspace = createWorkspace();
    const card = createCard({ title: 'Saved title', titleMode: 'automatic' }); workspace.cards.push(card);
    const { context, onEvent } = await boot(workspace);
    vm.runInContext('loadWorkspace(workspace, 20)', context);
    onEvent({ type: 'title', id: card.id, title: 'Other workspace', titleMode: 'automatic', titleRevision: 50, titleEpoch: 19 });
    assert.equal(json(context, 'workspace.cards[0].title'), 'Saved title');
    onEvent({ type: 'title', id: card.id, title: 'Current workspace', titleMode: 'automatic', titleRevision: 1, titleEpoch: 20 });
    assert.equal(json(context, 'workspace.cards[0].title'), 'Current workspace');
});

test('browser layout updates preserve terminal emulators, local camera, and desktop dimensions', async () => {
    const workspace = createWorkspace(), card = createCard(); workspace.cards.push(card);
    const { context, bridge, onEvent, calls } = await boot(workspace, { remote: true, terminals: true });
    const terminal = vm.runInContext('sessions.get(workspace.cards[0].id).terminal', context);
    const camera = json(context, 'workspace.camera');
    const board = structuredClone(workspace); board.name = 'Changed on desktop'; board.cards[0].x = 421;
    board.camera = { x: 999, y: 999, z: 2 };
    onEvent({ type: 'remote-workspace', workspace: board });
    assert.equal(vm.runInContext('sessions.get(workspace.cards[0].id).terminal', context), terminal);
    assert.equal(json(context, 'workspace.cards[0].x'), 421);
    assert.deepEqual(json(context, 'workspace.camera'), camera);
    onEvent({ type: 'remote-terminals', terminals: [{ id: card.id, running: true, generation: 1, cols: 110, rows: 37 }] });
    assert.equal(terminal.cols, 110); assert.equal(terminal.rows, 37);
    vm.runInContext('fitTerminal(sessions.get(workspace.cards[0].id)); changed()', context);
    assert.equal(terminal.cols, 110);
    assert.deepEqual(calls.map(c => c.action), ['initialize']);
    const sent = []; bridge.input = (id, data) => sent.push([id, data]);
    terminal.dataHandler('automatic-query-response');
    assert.equal(sent.length, 0);
    const element = vm.runInContext('sessions.get(workspace.cards[0].id).element', context);
    element.dispatch('wheel', { isTrusted: false });
    terminal.dataHandler('synthetic wheel');
    assert.equal(sent.length, 0);
    element.dispatch('wheel', { isTrusted: true });
    terminal.dataHandler('\x1b[<64;10;4M');
    element.dispatch('keydown', { isTrusted: true });
    terminal.dataHandler('typed');
    assert.deepEqual(sent, [[card.id, '\x1b[<64;10;4M'], [card.id, 'typed']]);
    bridge.role = 'view'; terminal.dataHandler('blocked');
    assert.equal(sent.length, 2);
    board.canvases = [
        { id: 'desktop-original', name: 'Original', camera: board.camera, cardIds: [card.id], itemIds: [] },
        { id: 'desktop-new', name: 'New canvas', camera: board.camera, cardIds: [], itemIds: [] }
    ];
    board.activeCanvas = 'desktop-new';
    onEvent({ type: 'remote-workspace', workspace: board });
    assert.equal(json(context, 'activeCanvas.id'), 'desktop-original');
    assert.deepEqual(json(context, 'workspace.camera'), camera);
    assert.equal(vm.runInContext('sessions.get(workspace.cards[0].id).terminal', context), terminal);
    assert.equal(json(context, 'workspaceSnapshot().cards.length'), 1);
});

test('browser snapshots reconcile every canvas while preserving local navigation and hidden terminals', async () => {
    const board = twoCanvases(), first = board.cards[0].id, hidden = board.cards[1].id;
    const { context, onEvent, calls } = await boot(board, { remote: true, terminals: true });
    context.first = first; context.hiddenId = hidden;
    vm.runInContext(`
        globalThis.originalTerminal = sessions.get(hiddenId).terminal;
        globalThis.originalCard = anyCard(hiddenId);
        workspace.camera = { x: 123, y: -456, z: .6 };
        setFocus(first); switchCanvas('canvas-1');
        workspace.camera = { x: 91, y: 82, z: .8 };
        globalThis.output = [];
        sessions.get(first).terminal.write = (data, done) => { output.push(data); done(); };
    `, context);
    const update = structuredClone(board);
    update.name = 'Desktop update'; update.terminalTheme = 'paper';
    update.activeCanvas = 'canvas-0'; update.canvases[1].name = 'Renamed on desktop';
    update.cards[1].x = 900; update.cards[1].fontSize = 19;
    update.items = [{ id: 'note', type: 'note', text: 'Background item', x: 10, y: 20, w: 100, h: 100 }];
    update.canvases[0].itemIds = ['note'];
    onEvent({ type: 'remote-workspace', workspace: update });
    assert.equal(json(context, 'activeCanvas.id'), 'canvas-1');
    assert.deepEqual(json(context, 'workspace.camera'), { x: 91, y: 82, z: .8 });
    assert.equal(json(context, 'sessions.get(hiddenId).terminal === originalTerminal && anyCard(hiddenId) === originalCard'), true);
    assert.equal(json(context, 'anyCard(hiddenId).x'), 900);
    assert.equal(json(context, 'sessions.get(hiddenId).terminal.options.fontSize'), 19);
    assert.equal(json(context, 'sessions.get(first).terminal.options.theme.background'), require('../src/terminal-themes.js').paper.background);
    assert.equal(json(context, 'itemViews.get("note").element.style.display'), 'none');
    onEvent({ type: 'remote-terminals', terminals: [first, hidden].map(id => ({ id, running: true, generation: 1, cols: 117, rows: 39 })) });
    onEvent({ type: 'data', id: first, data: 'background output' });
    assert.deepEqual(json(context, 'output'), ['background output']);
    assert.equal(json(context, 'sessions.get(first).status'), 'running');
    assert.equal(json(context, 'sessions.get(first).terminal.cols'), 117);
    vm.runInContext(`switchCanvas('canvas-0')`, context);
    assert.deepEqual(json(context, 'workspace.camera'), { x: 123, y: -456, z: .6 });
    assert.equal(json(context, 'focused'), first);
    assert.equal(json(context, 'sessions.get(first).element.hidden'), false);
    assert.equal(json(context, 'itemViews.get("note").element.style.display'), '');
    // Moving a card between canvases keeps its emulator and updates its owner.
    update.canvases[0].cardIds.push(hidden); update.canvases[1].cardIds = [];
    onEvent({ type: 'remote-workspace', workspace: update });
    assert.equal(json(context, 'sessions.get(hiddenId).canvas.id'), 'canvas-0');
    assert.equal(json(context, 'sessions.get(hiddenId).terminal === originalTerminal'), true);
    // Removing the browser's current canvas selects a surviving one and drops stale focus.
    update.canvases.shift(); update.cards = []; update.items = [];
    update.activeCanvas = 'canvas-1';
    onEvent({ type: 'remote-workspace', workspace: update });
    assert.equal(json(context, 'activeCanvas.id'), 'canvas-1');
    assert.equal(json(context, 'sessions.size'), 0);
    assert.equal(json(context, 'focused'), null);
    assert.deepEqual(calls.map(call => call.action), ['initialize']);
});

test('browser viewers can switch canvases but cannot create, reorder, rename, or delete them', async () => {
    const { context, calls, elements } = await boot(twoCanvases(), { remote: true, role: 'view' });
    const before = json(context, 'workspaceSnapshot()');
    await vm.runInContext(`createCanvas(); reorderCanvas(1); renameCanvas(); deleteCanvas()`, context);
    assert.deepEqual(json(context, 'workspaceSnapshot()'), before);
    assert.equal(elements.get('#canvas-dialog').open, undefined);
    assert.equal(elements.get('#confirm-dialog').open, undefined);
    assert.equal(vm.runInContext(`switchCanvas('canvas-1')`, context), true);
    assert.equal(json(context, 'activeCanvas.id'), 'canvas-1');
    assert.deepEqual(calls.map(call => call.action), ['initialize']);
});

test('browser title events and desktop renames update hidden canvases while rejecting old workspace epochs', async () => {
    const board = twoCanvases(), id = board.cards[1].id;
    board.cards.forEach(card => { card.titleMode = 'automatic'; });
    const { context, onEvent, elements, calls } = await boot(board, { remote: true, role: 'view', terminals: true,
        respond: action => action === 'initialize' ? { workspace: structuredClone(board), profiles: PROFILES, home: '', platform: 'win32', titleEpoch: 7 } : null });
    const title = () => vm.runInContext(`anyCard('${id}').title`, context);
    const header = vm.runInContext(`sessions.get('${id}').element.querySelector('.card-title')`, context);
    onEvent({ type: 'title', id, title: 'Browser task', titleMode: 'automatic', titleRevision: 1, titleEpoch: 7 });
    assert.equal(title(), 'Browser task');
    assert.equal(header.textContent, 'Browser task');
    assert.equal(header.disabled, true);
    const update = structuredClone(board);
    Object.assign(update.cards[1], { title: 'Desktop manual title', titleMode: 'manual', titleRevision: 2 });
    onEvent({ type: 'remote-workspace', workspace: update, titleEpoch: 7 });
    assert.equal(header.textContent, 'Desktop manual title');
    onEvent({ type: 'title', id, title: 'Late automatic title', titleMode: 'automatic', titleRevision: 3, titleEpoch: 7 });
    assert.equal(title(), 'Desktop manual title');
    Object.assign(update.cards[1], { title: 'Restored task', titleMode: 'automatic', titleRevision: 0 });
    onEvent({ type: 'remote-workspace', workspace: update, titleEpoch: 8 });
    onEvent({ type: 'title', id, title: 'Old workspace', titleMode: 'automatic', titleRevision: 99, titleEpoch: 7 });
    assert.equal(title(), 'Restored task');
    onEvent({ type: 'title', id, title: 'Current workspace', titleMode: 'automatic', titleRevision: 1, titleEpoch: 8 });
    assert.equal(title(), 'Current workspace');
    await vm.runInContext(`openTitleDialog(anyCard('${id}')); renameTerminal(anyCard('${id}'), 'manual', 'Browser edit')`, context);
    assert.equal(elements.get('#title-dialog').open, false);
    assert.equal(title(), 'Current workspace');
    assert.deepEqual(calls.map(call => call.action), ['initialize']);
    vm.runInContext(`switchCanvas('canvas-1')`, context);
    assert.equal(elements.get('#minimap-cards').children[0].title, 'Current workspace');
});

test('a rejected browser connection reports the error before the remote banner exists', async () => {
    const { onEvent, elements, context } = await boot(createWorkspace(), { remote: true, initialized: false });
    assert.doesNotThrow(() => onEvent({ type: 'remote-disconnected', message: 'Only one controller can connect.' }));
    assert.equal(elements.get('#toast').textContent, 'Only one controller can connect.');
    assert.equal(vm.runInContext('ready', context), false);
});

test('host metadata updates the renderer model and folder display without running commands', async () => {
    const workspace = createWorkspace(); const card = createCard(); workspace.cards.push(card);
    const { context, calls, onEvent } = await boot(workspace);
    const session = { provider: 'codex', sessionId: '12345678-1234-4321-9876-123456789abc', cwd: '/agent' };
    onEvent({ type: 'metadata', id: card.id, cwd: '/current', session });
    assert.deepEqual(JSON.parse(vm.runInContext('JSON.stringify(workspace.cards[0].session)', context)), session);
    assert.equal(vm.runInContext('[...sessions.values()][0].element.querySelector(".card-directory span").textContent', context), '/current');
    assert.deepEqual(calls.map(c => c.action), ['initialize']);
});

test('metadata received during startup takes precedence over an older start response', async () => {
    const workspace = createWorkspace(); const card = createCard();
    const oldSession = { provider: 'claude', sessionId: '11111111-1111-4111-8111-111111111111', cwd: '/old' };
    const latestSession = { provider: 'claude', sessionId: '22222222-2222-4222-8222-222222222222', cwd: '/latest' };
    workspace.cards.push({ ...card, cwd: '/old', session: oldSession });
    const { context, onEvent } = await boot(workspace);
    vm.runInContext(`
        sessions.get(workspace.cards[0].id).terminal = { reset() {}, focus() {}, cols: 80, rows: 24 };
        bridge.invoke = async action => action === 'start' ? new Promise(resolve => { globalThis.finishStart = resolve; }) : ({ ok: true });
    `, context);
    const starting = vm.runInContext('start(workspace.cards[0])', context);
    await new Promise(resolve => setImmediate(resolve));
    onEvent({ type: 'metadata', id: card.id, cwd: '/latest', session: latestSession });
    context.startResponse = { cwd: '/old', session: oldSession };
    vm.runInContext('finishStart(startResponse)', context);
    await starting;
    assert.equal(json(context, 'workspace.cards[0].cwd'), '/latest');
    assert.deepEqual(json(context, 'workspace.cards[0].session'), latestSession);
    assert.equal(vm.runInContext('[...sessions.values()][0].element.querySelector(".card-directory span").textContent', context), '/latest');
});

test('start responses still supply metadata when no newer event has arrived', async () => {
    const workspace = createWorkspace(); workspace.cards.push(createCard());
    const { context } = await boot(workspace);
    vm.runInContext(`
        sessions.get(workspace.cards[0].id).terminal = { reset() {}, focus() {}, cols: 80, rows: 24 };
        bridge.invoke = async action => action === 'start' ? ({ cwd: '/home' }) : ({ ok: true });
    `, context);
    await vm.runInContext('start(workspace.cards[0])', context);
    assert.equal(json(context, 'workspace.cards[0].cwd'), '/home');
});

test('Resume and Start fresh send explicit start modes and shutdown sends the latest metadata', async () => {
    const workspace = createWorkspace(); const card = createCard();
    card.session = { provider: 'codex', sessionId: '12345678-1234-4321-9876-123456789abc', cwd: '/agent' };
    workspace.cards.push(card);
    const { context, calls, onEvent } = await boot(workspace);
    vm.runInContext('sessions.get(workspace.cards[0].id).terminal = { reset() {}, focus() {}, cols: 80, rows: 24 }', context);
    await vm.runInContext('start(workspace.cards[0])', context);
    assert.equal(calls.find(c => c.action === 'start').payload.mode, 'resume');
    vm.runInContext('sessions.get(workspace.cards[0].id).status = "idle"', context);
    await vm.runInContext('start(workspace.cards[0], "fresh")', context);
    assert.equal(calls.filter(c => c.action === 'start').at(-1).payload.mode, 'fresh');
    onEvent({ type: 'metadata', id: card.id, cwd: '/last', session: card.session });
    onEvent({ type: 'closing', running: 0 });
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(calls.find(c => c.action === 'close').payload.cards[0].cwd, '/last');
});
test('renderer initializes an empty workspace and enables the launch dialog', async () => {
    const { elements, calls } = await boot(createWorkspace());
    assert.equal(elements.get('#toast').hidden, true, elements.get('#toast').textContent);
    assert.equal(elements.get('#profile-list').childElementCount, PROFILES.length);
    assert.equal(elements.get('#empty-state').hidden, false);
    elements.get('#add-terminal').onclick();
    assert.equal(elements.get('#launch-dialog').open, true);
    assert.equal(elements.get('#profile').value, 'shell');
    assert.deepEqual(calls.map(c => c.action), ['initialize']);
    assert.equal(elements.get('#minimap').hidden, true);
    assert.equal(elements.get('#minimap-toggle').disabled, true);
});

test('canvas input before the workspace loads is ignored instead of throwing', async () => {
    const { elements } = await boot(createWorkspace(), { initialized: false });
    const viewport = elements.get('#viewport');
    viewport.dispatch('wheel', { ctrlKey: true, deltaY: -100 });
    viewport.dispatch('pointerdown', { target: viewport });
    viewport.dispatch('pointerdown', { target: viewport, shiftKey: true });
    elements.get('#workspace-theme').value = 'paper';
    elements.get('#workspace-theme').onchange();
    assert.equal(elements.get('#workspace-theme').value, 'current');
    assert.equal(viewport.captured.size, 0);
});

test('minimap tracks selection, zoom, card geometry, visibility, and focus mode', async () => {
    const workspace = createWorkspace(); workspace.cards.push(createCard({ x: -1600, y: -700 }), createCard({ profile: 'codex', x: 1800 }));
    const { elements, context } = await boot(workspace);
    const nodes = elements.get('#minimap-cards');
    assert.equal(elements.get('#minimap').hidden, false);
    assert.equal(nodes.childElementCount, 2);
    const initialWidth = parseFloat(elements.get('#minimap-viewport').style.width);
    elements.get('#zoom-in').onclick();
    assert.ok(parseFloat(elements.get('#minimap-viewport').style.width) < initialWidth);
    outlineTerminals(elements)[0].onclick();
    assert.match(nodes.children[0].className, /selected/);
    const initialCardWidth = parseFloat(nodes.children[0].style.width);
    vm.runInContext('workspace.cards[0].w = 1200; renderGeometry(workspace.cards[0]);', context);
    assert.ok(parseFloat(nodes.children[0].style.width) > initialCardWidth);
    elements.get('#focus-toggle').onclick();
    assert.equal(elements.get('#minimap').hidden, true);
    elements.get('#exit-focus').onclick();
    assert.equal(elements.get('#minimap').hidden, false);
    elements.get('#minimap-toggle').onclick();
    assert.equal(elements.get('#minimap').hidden, true);
    assert.equal(elements.get('#minimap-toggle').attributes.get('aria-pressed'), 'false');
    elements.get('#zoom-out').onclick();
    assert.equal(elements.get('#minimap').hidden, true);
    elements.get('#minimap-toggle').onclick();
    assert.equal(elements.get('#minimap').hidden, false);
    vm.runInContext('loadWorkspace({ version: 1, name: "Empty", cards: [], camera: { x: 0, y: 0, z: 1 } });', context);
    assert.equal(elements.get('#minimap').hidden, true);
});

test('minimap click, drag, cancellation, and keyboard pan preserve zoom and bounded camera coordinates', async () => {
    const workspace = createWorkspace(); workspace.camera.z = .75;
    workspace.cards.push(createCard({ x: -3000 }), createCard({ x: 3000 }));
    const { elements, context } = await boot(workspace);
    const map = elements.get('#minimap-map');
    const camera = () => JSON.parse(vm.runInContext('JSON.stringify(workspace.camera)', context));
    const before = camera();
    map.dispatch('pointerdown', { clientX: 170, clientY: 60 });
    assert.notEqual(camera().x, before.x);
    const clicked = camera();
    map.dispatch('pointermove', { clientX: 180, clientY: 60, pointerId: 2 });
    assert.deepEqual(camera(), clicked);
    map.dispatch('pointermove', { clientX: 180, clientY: 60 });
    assert.ok(camera().x < clicked.x);
    assert.equal(camera().z, .75);
    map.dispatch('pointercancel');
    assert.equal(map.listeners.get('pointermove').size, 0);
    assert.equal(map.captured.size, 0);
    const frame = elements.get('#minimap-viewport').style;
    const center = { clientX: parseFloat(frame.left) + parseFloat(frame.width) / 2, clientY: parseFloat(frame.top) + parseFloat(frame.height) / 2 };
    const current = camera();
    map.dispatch('pointerdown', center);
    assert.ok(Math.abs(camera().x - current.x) < 1e-8, 'grabbing the current viewport does not jump');
    map.dispatch('pointermove', { clientX: 1e8, clientY: -1e8 });
    assert.equal(camera().x, -100000);
    assert.equal(camera().y, 100000);
    map.dispatch('pointerup');
    map.dispatch('keydown', { key: 'ArrowLeft' });
    assert.equal(camera().x, -100000 + 110);
    map.dispatch('keydown', { key: 'ArrowDown', shiftKey: true });
    assert.equal(camera().y, 100000 - 360);
    assert.equal(camera().z, .75);
});
test('renderer restores terminal cards without executing commands and supports canvas zoom', async () => {
    const workspace = createWorkspace(); workspace.cards.push(createCard({ profile: 'codex' }));
    const { elements, calls } = await boot(workspace);
    assert.equal(elements.get('#toast').hidden, true, elements.get('#toast').textContent);
    assert.equal(elements.get('#world').childElementCount, 1);
    assert.equal(elements.get('#empty-state').hidden, true);
    assert.equal(elements.get('#running-count').textContent, '0 running');
    assert.equal(calls.some(c => c.action === 'start'), false);
    elements.get('#zoom-in').onclick();
    assert.equal(elements.get('#zoom-reset').textContent, '115%');
    elements.get('#zoom-reset').onclick();
    assert.equal(elements.get('#zoom-reset').textContent, '100%');
});

test('selecting terminal cards raises them without moving their DOM nodes', async () => {
    const workspace = createWorkspace(); workspace.cards.push(createCard(), createCard());
    const { elements, context } = await boot(workspace);
    const world = elements.get('#world');
    const cards = [...world.children];
    vm.runInContext(`for (const s of sessions.values()) {
        s.status = 'running'; s.focusCount = 0;
        s.terminal = { focus() { s.focusCount++; } };
    }`, context);
    for (const index of [0, 1, 0]) {
        cards[index].dispatch('pointerdown');
        assert.deepEqual(world.children, cards, 'selection must keep terminal nodes attached in place');
        assert.ok(Number(cards[index].style.zIndex) > Number(cards[1 - index].style.zIndex), 'selected card is on top');
        assert.equal(vm.runInContext('selected', context), workspace.cards[index].id);
    }
    assert.equal(vm.runInContext('sessions.get(workspace.cards[0].id).focusCount', context), 2);
    assert.equal(vm.runInContext('sessions.get(workspace.cards[1].id).focusCount', context), 1);
});

const json = (context, expression) => JSON.parse(vm.runInContext(`JSON.stringify(${expression})`, context));
const note = (id, x, y, extra = {}) => ({ id, type: 'note', x, y, w: 200, h: 200, text: '', ...extra });
test('board items restore beside terminals, connectors render as arrows, and the minimap includes them', async () => {
    const workspace = createWorkspace();
    workspace.items.push(
        note('note-1', 0, 0, { text: 'Hello\nboard' }),
        { id: 'ring', type: 'shape', shape: 'ellipse', x: 400, y: 0, w: 100, h: 100, text: '' },
        { id: 'frame', type: 'frame', x: -50, y: -50, w: 700, h: 400, title: 'Plan' },
        { id: 'wire', type: 'line', start: { id: 'note-1' }, end: { id: 'ring' }, arrow: true }
    );
    const { elements, context } = await boot(workspace);
    assert.equal(elements.get('#toast').hidden, true, elements.get('#toast').textContent);
    assert.equal(elements.get('#world').childElementCount, 3, 'rectangular items live in the world');
    assert.equal(elements.get('#line-layer').childElementCount, 1, 'lines live in the SVG layer');
    assert.equal(elements.get('#empty-state').hidden, true);
    assert.equal(elements.get('#minimap').hidden, false);
    assert.equal(elements.get('#minimap-cards').childElementCount, 3, 'lines are omitted from the minimap');
    const stroke = vm.runInContext('itemViews.get("wire").stroke', context);
    assert.match(stroke.attributes.get('d'), /^M200 /, 'the connector leaves the note at its right edge');
    const head = vm.runInContext('itemViews.get("wire").head', context);
    assert.match(head.attributes.get('d'), /Z$/, 'the arrowhead is a filled path beside the shaft');
    const end = json(context, 'linePoints(workspace.items[3]).end');
    assert.ok(head.attributes.get('transform').startsWith(`translate(${end.x} ${end.y}) rotate(`), 'the head follows the attached endpoint');
    assert.equal(vm.runInContext('itemViews.get("note-1").text.textContent', context), 'Hello\nboard');
    assert.ok(Number(vm.runInContext('itemViews.get("frame").element.style.zIndex', context)) < 0, 'frames stay behind other items');
});
test('arrowheads follow endpoint direction, remain finite at zero length, and disappear for plain lines', async () => {
    const workspace = createWorkspace();
    workspace.items.push({ id: 'arrow', type: 'line', start: { x: 100, y: 100 }, end: { x: 200, y: 100 }, arrow: true });
    const { context } = await boot(workspace);
    const head = vm.runInContext('itemViews.get("arrow").head', context);
    for (const [x, y, angle] of [[200, 100, 0], [100, 200, 90], [0, 100, 180], [100, 0, -90], [200, 200, 45], [100, 100, 0]]) {
        vm.runInContext(`workspace.items[0].end = { x: ${x}, y: ${y} }; renderLines()`, context);
        assert.equal(head.attributes.get('transform'), `translate(${x} ${y}) rotate(${angle})`);
        assert.match(head.attributes.get('d'), /Z$/);
    }
    vm.runInContext('workspace.items[0].arrow = false; renderLines()', context);
    assert.equal(head.attributes.get('d'), '', 'plain lines have no arrowhead');
    assert.equal(head.style.display, 'none', 'the no-arrow state is explicitly hidden');
    const lastTransform = head.attributes.get('transform');
    vm.runInContext('workspace.items[0].end = { x: 300, y: 400 }; renderLines()', context);
    assert.equal(head.attributes.get('transform'), lastTransform, 'plain lines skip arrow rotation work');
    vm.runInContext('workspace.items[0].arrow = true; renderLines()', context);
    assert.match(head.attributes.get('d'), /Z$/, 'restoring the arrow redraws its head');
    assert.equal(head.style.display, '');
});
test('creation tools draw a sticky note, edit it in place, and return to the select tool', async () => {
    const { elements, context } = await boot(createWorkspace());
    const viewport = elements.get('#viewport');
    vm.runInContext('setTool("note")', context);
    viewport.dispatch('pointerdown', { clientX: 300, clientY: 200 });
    viewport.dispatch('pointerup', { clientX: 300, clientY: 200 });
    const [item] = json(context, 'workspace.items');
    assert.deepEqual({ type: item.type, x: item.x, y: item.y, w: item.w, h: item.h }, { type: 'note', x: 152, y: 52, w: 200, h: 200 });
    assert.equal(vm.runInContext('activeTool', context), 'select');
    assert.equal(vm.runInContext('editing', context), item.id);
    const editor = vm.runInContext('itemViews.get(workspace.items[0].id).editor', context);
    editor.value = 'Ship\r\nit\x07';
    editor.blur();
    assert.equal(json(context, 'workspace.items[0].text'), 'Ship\nit');
    assert.equal(vm.runInContext('editing', context), null);
    vm.runInContext('setTool("rect")', context);
    viewport.dispatch('pointerdown', { clientX: 100, clientY: 100 });
    viewport.dispatch('pointermove', { clientX: 400, clientY: 300 });
    viewport.dispatch('pointerup', { clientX: 400, clientY: 300 });
    const shape = json(context, 'workspace.items[1]');
    assert.deepEqual({ type: shape.type, shape: shape.shape, x: shape.x, y: shape.y, w: shape.w, h: shape.h }, { type: 'shape', shape: 'rect', x: 52, y: 52, w: 300, h: 200 });
    assert.equal(vm.runInContext('editing', context), null, 'shapes are not edited on creation');
});
test('empty text labels are discarded after editing', async () => {
    const { elements, context } = await boot(createWorkspace());
    vm.runInContext('setTool("text")', context);
    elements.get('#viewport').dispatch('pointerdown', { clientX: 300, clientY: 200 });
    elements.get('#viewport').dispatch('pointerup', { clientX: 300, clientY: 200 });
    assert.equal(json(context, 'workspace.items.length'), 1);
    vm.runInContext('itemViews.get(workspace.items[0].id).editor', context).blur();
    assert.equal(json(context, 'workspace.items.length'), 0);
    assert.equal(json(context, 'itemViews.size'), 0);
});
test('a line drawn between two items attaches to both and follows them', async () => {
    const workspace = createWorkspace();
    workspace.camera = { x: 0, y: 0, z: 1 };
    workspace.items.push(note('a', 0, 0), note('b', 600, 0));
    const { elements, context } = await boot(workspace);
    const viewport = elements.get('#viewport');
    vm.runInContext('setTool("arrow")', context);
    viewport.dispatch('pointerdown', { clientX: 100, clientY: 100 });
    viewport.dispatch('pointermove', { clientX: 700, clientY: 100 });
    viewport.dispatch('pointerup', { clientX: 700, clientY: 100 });
    const line = json(context, 'workspace.items[2]');
    assert.deepEqual({ start: line.start, end: line.end, arrow: line.arrow }, { start: { id: 'a' }, end: { id: 'b' }, arrow: true });
    const element = vm.runInContext('itemViews.get("b").element', context);
    element.dispatch('pointerdown', { clientX: 700, clientY: 100 });
    element.dispatch('pointermove', { clientX: 700, clientY: 400 });
    element.dispatch('pointerup', { clientX: 700, clientY: 400 });
    assert.equal(json(context, 'workspace.items[1].y'), 300);
    assert.match(vm.runInContext(`itemViews.get("${line.id}").stroke.attributes.get('d')`, context), /^M\d/);
    assert.notEqual(vm.runInContext(`itemViews.get("${line.id}").stroke.attributes.get('d')`, context), 'M200 100L600 100', 'the connector redraws after the move');
});
test('grouped items select and move together until ungrouped', async () => {
    const workspace = createWorkspace();
    workspace.items.push(note('a', 0, 0), note('b', 300, 0), note('c', 600, 0));
    const { context } = await boot(workspace);
    vm.runInContext('select("a"); select("b", { additive: true }); groupSelection(); setSelection([]); select("a")', context);
    assert.deepEqual(json(context, '[...selection].sort()'), ['a', 'b']);
    assert.deepEqual(json(context, 'workspace.items[0].groups'), json(context, 'workspace.items[1].groups'));
    const element = vm.runInContext('itemViews.get("a").element', context);
    element.dispatch('pointerdown', { clientX: 10, clientY: 10 });
    element.dispatch('pointermove', { clientX: 110, clientY: 60 });
    element.dispatch('pointerup', { clientX: 110, clientY: 60 });
    assert.deepEqual(json(context, 'workspace.items.map(i => [i.x, i.y])'), [[100, 50], [400, 50], [600, 0]]);
    vm.runInContext('ungroupSelection(); select("a")', context);
    assert.deepEqual(json(context, '[...selection]'), ['a']);
    assert.equal(json(context, 'workspace.items.some(i => i.groups)'), false);
});
test('grouping groups nests them, and ungrouping unwraps one level at a time', async () => {
    const workspace = createWorkspace();
    workspace.items.push(note('a', 0, 0), note('b', 300, 0), note('c', 600, 0), note('d', 900, 0));
    const { elements, context } = await boot(workspace);
    vm.runInContext('select("a"); select("b", { additive: true }); groupSelection()', context);
    const inner = json(context, 'workspace.items[0].groups[0]');
    vm.runInContext('select("a"); groupSelection()', context);
    assert.match(elements.get('#toast').textContent, /two or more items or groups/, 'one group alone is not grouped again');
    vm.runInContext('select("c", { additive: true }); groupSelection(); setSelection([]); select("b")', context);
    assert.deepEqual(json(context, '[...selection].sort()'), ['a', 'b', 'c'], 'a nested member selects the whole outer group');
    const outer = json(context, 'workspace.items[2].groups[0]');
    assert.deepEqual(json(context, 'workspace.items.map(i => i.groups)'), [[outer, inner], [outer, inner], [outer], null]);
    vm.runInContext('ungroupSelection(); setSelection([]); select("a")', context);
    assert.deepEqual(json(context, '[...selection].sort()'), ['a', 'b'], 'the inner group remains after one ungroup');
    assert.deepEqual(json(context, 'workspace.items.map(i => i.groups)'), [[inner], [inner], null, null]);
    vm.runInContext('select("b"); deleteSelection()', context);
    assert.equal(json(context, 'workspace.items.some(i => i.groups)'), false, 'a group left with one member is removed');
});
test('clicking a grouped terminal still focuses it for typing, while Shift additions do not', async () => {
    const workspace = createWorkspace();
    const card = { ...createCard(), groups: ['pair'] };
    workspace.cards.push(card);
    workspace.items.push(note('a', 900, 0, { groups: ['pair'] }), note('b', 1300, 0));
    const { elements, context } = await boot(workspace);
    vm.runInContext('for (const s of sessions.values()) { s.status = "running"; s.focusCount = 0; s.terminal = { focus() { s.focusCount++; } }; }', context);
    const cardElement = elements.get('#world').children[0];
    cardElement.dispatch('pointerdown');
    assert.deepEqual(json(context, '[...selection].sort()'), [card.id, 'a'].sort());
    assert.equal(vm.runInContext('[...sessions.values()][0].focusCount', context), 1);
    vm.runInContext('select("b")', context);
    cardElement.dispatch('pointerdown', { shiftKey: true });
    assert.deepEqual(json(context, '[...selection].sort()'), [card.id, 'a', 'b'].sort());
    assert.equal(vm.runInContext('[...sessions.values()][0].focusCount', context), 1);
});
test('moving a frame carries enclosed items and free lines but not items outside it', async () => {
    const workspace = createWorkspace();
    workspace.items.push(
        { id: 'frame', type: 'frame', x: 0, y: 0, w: 700, h: 400, title: 'Frame' },
        note('inside', 50, 50), note('outside', 900, 0),
        { id: 'free', type: 'line', start: { x: 100, y: 300 }, end: { x: 200, y: 300 } },
        { id: 'wire', type: 'line', start: { id: 'inside' }, end: { id: 'outside' } }
    );
    const { context } = await boot(workspace);
    const title = vm.runInContext('itemViews.get("frame").title', context);
    title.dispatch('pointerdown', { clientX: 0, clientY: 0 });
    title.dispatch('pointermove', { clientX: 10, clientY: 20 });
    title.dispatch('pointerup', { clientX: 10, clientY: 20 });
    const items = Object.fromEntries(json(context, 'workspace.items').map(i => [i.id, i]));
    assert.deepEqual([items.frame.x, items.frame.y, items.inside.x, items.inside.y], [10, 20, 60, 70]);
    assert.deepEqual([items.outside.x, items.outside.y], [900, 0]);
    assert.deepEqual([items.free.start, items.free.end], [{ x: 110, y: 320 }, { x: 210, y: 320 }]);
    assert.deepEqual(items.wire.start, { id: 'inside' }, 'attached ends stay attached');
});
test('frames grow to keep a dragged item, in one undo step, and Alt drags it out instead', async () => {
    const workspace = createWorkspace();
    workspace.camera = { x: 0, y: 0, z: 1 };
    workspace.items.push(
        { id: 'outer', type: 'frame', x: 0, y: 0, w: 1000, h: 800, title: 'Outer' },
        { id: 'inner', type: 'frame', x: 40, y: 40, w: 400, h: 300, title: 'Inner' },
        note('note', 60, 60)
    );
    const { context, window } = await boot(workspace, { localStorage: snapStorage({ enabled: false, grid: 24 }) });
    const frames = () => json(context, 'workspace.items.filter(i => i.type === "frame").map(({ id, x, y, w, h }) => ({ id, x, y, w, h }))');
    const before = frames();
    const element = vm.runInContext('itemViews.get("note").element', context);
    element.dispatch('pointerdown', { clientX: 0, clientY: 0 });
    element.dispatch('pointermove', { clientX: 300, clientY: 100 });
    assert.deepEqual(frames()[1], { id: 'inner', x: 40, y: 40, w: 544, h: 344 }, 'the frame grows while dragging');
    window.dispatch('keydown', { key: 'Alt', preventDefault() {} });
    assert.deepEqual(frames(), before, 'holding Alt lets the note leave the frame');
    window.dispatch('keyup', { key: 'Alt', preventDefault() {} });
    element.dispatch('pointerup', { clientX: 300, clientY: 100 });
    assert.deepEqual(frames()[1], { id: 'inner', x: 40, y: 40, w: 544, h: 344 });
    assert.deepEqual(frames()[0], before[0], 'the outer frame still holds the grown inner one');
    assert.equal(json(context, 'boardHistory.undo.length'), 1);
    vm.runInContext('undo()', context);
    assert.deepEqual(frames(), before, 'one undo restores the note and the frame');
    assert.deepEqual(json(context, '[workspace.items[2].x, workspace.items[2].y]'), [60, 60]);
});
test('a frame fits snugly around its contents from its fit button, as one undo step', async () => {
    const workspace = createWorkspace();
    workspace.items.push(
        { id: 'outer', type: 'frame', x: 0, y: 0, w: 1000, h: 800, title: 'Outer' },
        { id: 'inner', type: 'frame', x: 40, y: 40, w: 400, h: 300, title: 'Inner' },
        note('note', 60, 60),
        { id: 'empty', type: 'frame', x: 3000, y: 0, w: 400, h: 300, title: 'Empty' }
    );
    const { elements, context } = await boot(workspace);
    const fit = id => {
        const button = vm.runInContext(`itemViews.get(${JSON.stringify(id)}).element.children.find(child => child.className === 'frame-fit')`, context);
        assert.equal(button.attributes.get('aria-label'), 'Fit frame to its contents');
        button.dispatch('click');
    };
    const bounds = id => json(context, `(({ x, y, w, h }) => ({ x, y, w, h }))(findItem(${JSON.stringify(id)}))`);
    fit('inner');
    assert.deepEqual(bounds('inner'), { x: 36, y: 36, w: 248, h: 248 }, 'a roomy frame shrinks to its contents');
    fit('outer');
    assert.deepEqual(bounds('outer'), { x: 12, y: -16, w: 296, h: 324 }, 'it keeps room for an inner frame title');
    assert.equal(json(context, 'boardHistory.undo.length'), 2);
    vm.runInContext('undo()', context);
    assert.deepEqual(bounds('outer'), { x: 0, y: 0, w: 1000, h: 800 });
    fit('empty');
    assert.deepEqual(bounds('empty'), { x: 3000, y: 0, w: 400, h: 300 });
    assert.match(elements.get('#toast').textContent, /Nothing is inside this frame/);
});
test('deleting items keeps connectors as free lines and never deletes terminals from the keyboard', async () => {
    const workspace = createWorkspace();
    const card = createCard({ x: 0, y: 600 });
    workspace.cards.push(card);
    workspace.items.push(note('a', 0, 0), note('b', 600, 0), { id: 'wire', type: 'line', start: { id: 'a' }, end: { id: card.id } });
    const { elements, context } = await boot(workspace);
    vm.runInContext('select("a"); deleteSelection()', context);
    const wire = json(context, 'workspace.items.find(i => i.id === "wire")');
    assert.equal(typeof wire.start.x, 'number');
    assert.equal(wire.start.id, undefined);
    assert.deepEqual(wire.end, { id: card.id });
    assert.equal(json(context, 'workspace.items.some(i => i.id === "a")'), false);
    vm.runInContext(`select(${JSON.stringify(card.id)}); deleteSelection()`, context);
    assert.equal(json(context, 'workspace.cards.length'), 1);
    assert.match(elements.get('#toast').textContent, /close button/);
});
test('shift-dragging empty canvas selects enclosed items; clicking empty canvas clears the selection', async () => {
    const workspace = createWorkspace();
    workspace.camera = { x: 0, y: 0, z: 1 };
    workspace.items.push(note('a', 10, 10), note('b', 300, 10), note('far', 2000, 2000));
    const { elements, context } = await boot(workspace);
    const viewport = elements.get('#viewport');
    viewport.dispatch('pointerdown', { shiftKey: true, clientX: 0, clientY: 0 });
    viewport.dispatch('pointermove', { clientX: 600, clientY: 600 });
    viewport.dispatch('pointerup', { clientX: 600, clientY: 600 });
    assert.deepEqual(json(context, '[...selection].sort()'), ['a', 'b']);
    assert.equal(json(context, 'workspace.camera.x'), 0, 'selecting an area does not pan');
    viewport.dispatch('pointerdown', { clientX: 900, clientY: 900 });
    viewport.dispatch('pointerup', { clientX: 900, clientY: 900 });
    assert.deepEqual(json(context, '[...selection]'), []);
});
test('the style toolbar colors selected items and sizes only items that hold text', async () => {
    const workspace = createWorkspace();
    const card = createCard({ x: 0, y: 900 });
    workspace.cards.push(card);
    workspace.items.push(
        note('a', 0, 0), { id: 'box', type: 'shape', shape: 'rect', x: 300, y: 0, w: 180, h: 110, text: 'Hi' },
        { id: 'frame', type: 'frame', x: -50, y: -50, w: 900, h: 500, title: 'Plan' },
        { id: 'pic', type: 'image', x: 0, y: 400, w: 100, h: 100, asset: `${'a'.repeat(64)}.png` },
        { id: 'wire', type: 'line', start: { id: 'a' }, end: { id: 'box' } }
    );
    const { elements, context } = await boot(workspace);
    const bar = elements.get('#style-toolbar'), sizes = elements.get('#style-sizes');
    assert.equal(bar.hidden, true, 'nothing selected');
    vm.runInContext(`select(${JSON.stringify(card.id)})`, context);
    assert.equal(bar.hidden, true, 'a selected terminal never brings up the style toolbar (#87)');
    vm.runInContext(`select(${JSON.stringify(card.id)}); select("pic", { additive: true })`, context);
    assert.equal(bar.hidden, true, 'nor does a terminal beside an image');
    vm.runInContext('select("pic")', context);
    assert.equal(bar.hidden, true, 'images have no style');
    vm.runInContext('select("frame"); select("wire", { additive: true })', context);
    assert.deepEqual([bar.hidden, sizes.hidden], [false, true], 'frames and lines take a color but no text size');
    vm.runInContext(`select("a"); select("box", { additive: true }); select("wire", { additive: true }); select("pic", { additive: true }); select(${JSON.stringify(card.id)}, { additive: true })`, context);
    assert.deepEqual([bar.hidden, sizes.hidden], [false, false]);
    vm.runInContext('setItemColor("blue"); setItemFontSize("huge")', context);
    assert.equal(json(context, '"color" in workspace.cards[0]'), false, 'the toolbar leaves a selected terminal alone');
    const style = () => json(context, 'workspace.items.map(i => [i.id, i.color ?? null, i.fontSize ?? null])');
    assert.deepEqual(style(), [['a', 'blue', 'huge'], ['box', 'blue', 'huge'], ['frame', null, null], ['pic', null, null], ['wire', 'blue', null]]);
    vm.runInContext('setItemColor("magenta"); setItemFontSize("12px")', context);
    assert.deepEqual(style()[0], ['a', 'blue', 'huge'], 'values outside the palettes are ignored');
    vm.runInContext('setItemColor("default"); setItemFontSize("medium")', context);
    assert.deepEqual(style(), [['a', null, null], ['box', null, null], ['frame', null, null], ['pic', null, null], ['wire', null, null]], 'defaults are stored as absent fields');
    vm.runInContext(`setFocus(${JSON.stringify(card.id)})`, context);
    assert.equal(bar.hidden, true, 'focus mode hides the style toolbar');
});

test('terminal card colors come from the Color & Theme picker, share the item palette, clear to absent, and undo', async () => {
    const board = createWorkspace(); board.cards.push(createCard()); board.items.push(note('a', 700, 0));
    const { context, elements } = await boot(board, { terminals: true });
    vm.runInContext('select(workspace.cards[0].id); select("a", { additive: true }); setItemColor("purple")', context);
    assert.deepEqual(json(context, '[workspace.cards[0].color ?? null, workspace.items[0].color]'), [null, 'purple'], 'the style toolbar colors only board items');
    vm.runInContext('openTerminalStyle(workspace.cards[0]); setItemColor("purple", styledCards())', context);
    assert.deepEqual(json(context, '[workspace.cards[0].color, workspace.items[0].color]'), ['purple', 'purple']);
    const session = vm.runInContext('sessions.get(workspace.cards[0].id)', context);
    assert.ok(session.element.classList.contains('color-purple'));
    assert.ok(outlineTerminals(elements)[0].classList.contains('color-purple'));
    assert.ok(elements.get('#minimap-cards').children[0].classList.contains('color-purple'));
    vm.runInContext('setItemColor("purple", styledCards()); setItemColor("invalid", styledCards())', context);
    assert.equal(json(context, 'boardHistory.undo.length'), 2, 'repeated and invalid colors add no step');
    vm.runInContext('setItemColor("default", styledCards())', context);
    assert.equal(json(context, '"color" in workspace.cards[0]'), false);
    assert.equal(session.element.classList.contains('colored'), false);
    vm.runInContext('undo()', context);
    assert.deepEqual(json(context, '[workspace.cards[0].color, workspace.items[0].color]'), ['purple', 'purple']);
    vm.runInContext('undo()', context);
    assert.equal(json(context, '"color" in workspace.cards[0]'), false);
    vm.runInContext('redo(); redo()', context);
    assert.equal(json(context, '"color" in workspace.cards[0]'), false);
    assert.equal(session, vm.runInContext('sessions.get(workspace.cards[0].id)', context));
});

test('workspace themes and per-terminal overrides apply live and undo without resetting terminals', async () => {
    const board = createWorkspace(); board.cards.push(createCard(), createCard({ theme: 'current' }));
    const { context, elements, calls } = await boot(board, { terminals: true });
    const sessions = Array.from(vm.runInContext('[...sessions.values()]', context)), terminals = sessions.map(s => s.terminal);
    for (const s of sessions) {
        s.status = 'running';
        s.terminal.scrollback = ['kept output']; s.terminal.selection = 'selected output';
        s.terminal.reset = s.terminal.dispose = () => assert.fail('theme changes must preserve the terminal');
    }
    const backgrounds = () => sessions.map(s => s.terminal.options.theme.background);
    const themes = require('../src/terminal-themes.js');
    const current = themes.current.background, midnight = themes.midnight.background, paper = themes.paper.background;
    assert.deepEqual(backgrounds(), [current, current]);
    elements.get('#workspace-theme').value = 'midnight'; elements.get('#workspace-theme').onchange();
    assert.deepEqual(backgrounds(), [midnight, current], 'an explicit Current overrides the workspace default');
    vm.runInContext('openTerminalStyle(workspace.cards[1]); setTerminalTheme("paper", false, styledCards())', context);
    assert.deepEqual(backgrounds(), [midnight, paper]);
    vm.runInContext('setTerminalTheme("paper", false, styledCards()); setTerminalTheme("invalid", false, styledCards())', context);
    assert.equal(json(context, 'boardHistory.undo.length'), 2);
    elements.get('#terminal-theme').value = ''; elements.get('#terminal-theme').onchange();
    assert.equal(json(context, '"theme" in workspace.cards[1]'), false);
    assert.deepEqual(backgrounds(), [midnight, midnight]);
    vm.runInContext('undo(); undo(); undo()', context);
    assert.deepEqual(backgrounds(), [current, current]);
    assert.equal(json(context, '"terminalTheme" in workspace'), false);
    assert.equal(elements.get('#workspace-theme').value, 'current');
    vm.runInContext('redo(); redo(); redo(); setTerminalTheme("current", true)', context);
    assert.deepEqual(backgrounds(), [current, current]);
    assert.equal(json(context, '"terminalTheme" in workspace'), false);
    vm.runInContext('undo()', context);
    assert.deepEqual(backgrounds(), [midnight, midnight]);
    for (let i = 0; i < terminals.length; i++) {
        assert.equal(sessions[i].terminal, terminals[i]);
        assert.deepEqual(terminals[i].scrollback, ['kept output']);
        assert.equal(terminals[i].selection, 'selected output');
        assert.equal(sessions[i].status, 'running');
    }
    assert.deepEqual(calls.map(call => call.action), ['initialize'], 'no PTY commands are sent');
    assert.equal(json(context, 'JSON.parse(JSON.stringify(workspace)).terminalTheme'), 'midnight');
});

test('a theme other than Current colors its whole card, and the workspace default colors the app', async () => {
    const board = createWorkspace(); board.cards.push(createCard(), createCard({ theme: 'current' }), createCard({ theme: 'sand' }));
    const { context, document } = await boot(board, { terminals: true });
    const themes = require('../src/terminal-themes.js');
    const cards = () => json(context, '[...sessions.values()].map(s => s.element.classList.contains("themed"))');
    const vars = element => Object.fromEntries(['bg', 'fg', 'accent'].map(name => [name, element.style.vars?.[`--${element === document.body ? 'app' : 'card'}-${name}`]]));
    const body = document.body;
    assert.deepEqual(cards(), [false, false, true], 'Current keeps the original card colors');
    assert.equal(body.classList.contains('app-themed'), false, 'a Current workspace keeps the original app colors');
    vm.runInContext('setTerminalTheme("ocean", true)', context);
    assert.deepEqual(cards(), [true, false, true], 'an inherited theme colors the card; an explicit Current does not');
    assert.deepEqual([body.classList.contains('app-themed'), body.classList.contains('app-light')], [true, false]);
    assert.deepEqual(vars(body), { bg: themes.ocean.background, fg: themes.ocean.foreground, accent: themes.ocean.cursor });
    const sand = vm.runInContext('sessions.get(workspace.cards[2].id).element', context);
    assert.deepEqual(vars(sand), { bg: themes.sand.background, fg: themes.sand.foreground, accent: themes.sand.cursor });
    vm.runInContext('setTerminalTheme("dracula-official", true)', context);
    const first = vm.runInContext('sessions.get(workspace.cards[0].id)', context);
    assert.deepEqual([body.style.vars['--app-panel'], body.style.vars['--app-bar'], body.style.vars['--app-button'], body.style.vars['--app-accent']],
        ['#21222c', '#191a21', '#44475a', '#ff79c6'], 'Dracula Official names its exact interface colors');
    assert.equal(first.element.style.vars['--card-header'], '#191a21');
    assert.equal('ui' in first.terminal.options.theme || 'accent' in first.terminal.options.theme, false, 'xterm gets only its palette');
    vm.runInContext('setTerminalTheme("mist", true)', context);
    assert.equal(body.classList.contains('app-light'), true, 'light themes switch the app to light colors');
    assert.deepEqual([body.style.vars['--app-panel'], first.element.style.vars['--card-header']], ['', ''], 'other themes fall back to mixed colors');
    vm.runInContext('undo(); undo(); undo()', context);
    assert.equal(body.classList.contains('app-themed'), false, 'undo restores the original app colors');
    assert.deepEqual(cards(), [false, false, true]);
});

test('Custom opens an editor first, then saves the workspace palette and applies it as one undoable step', async () => {
    const board = createWorkspace(); board.cards.push(createCard(), createCard());
    const { context, document, elements } = await boot(board, { terminals: true });
    const themes = require('../src/terminal-themes.js');
    const dialog = elements.get('#theme-dialog');
    vm.runInContext('openTerminalStyle(workspace.cards[1]); document.querySelector("#terminal-theme").value = "custom"; document.querySelector("#terminal-theme").onchange()', context);
    assert.equal(dialog.open, true, 'choosing Custom without a palette opens the editor');
    assert.equal(json(context, '"theme" in workspace.cards[1] || "customTheme" in workspace'), false, 'nothing changes until it is saved');
    assert.equal(json(context, 'customThemeColors().background'), themes.current.background, 'the editor starts from the colors shown now');
    assert.equal(json(context, 'customThemeColors().selectionBackground'), '#52694e', 'translucent colors drop their alpha');
    vm.runInContext('document.querySelector("#theme-base").value = "nord"; document.querySelector("#theme-base").onchange()', context);
    assert.equal(json(context, 'customThemeColors().cyan'), themes.nord.cyan);
    assert.equal(json(context, 'customThemeColors().accent'), themes.nord.accent);
    vm.runInContext('const red = themeInputs.get("red").hex; red.value = "F0A"; red.oninput()', context);
    vm.runInContext('const blue = themeInputs.get("blue").hex; blue.value = "nope"; blue.oninput()', context);
    assert.equal(json(context, 'themeInputs.get("blue").hex.getAttribute("aria-invalid")'), 'true');
    vm.runInContext('document.querySelector("#theme-form").onsubmit({ preventDefault() {} })', context);
    assert.equal(dialog.open, false);
    const saved = json(context, 'workspaceSnapshot()');
    assert.deepEqual(Object.keys(saved.customTheme), require('../src/item-styles.js').CUSTOM_THEME_KEYS);
    assert.deepEqual([saved.customTheme.red, saved.customTheme.blue, saved.customTheme.background], ['#ff00aa', themes.nord.blue, themes.nord.background]);
    assert.deepEqual(saved.cards.map(card => card.theme), [undefined, 'custom']);
    assert.equal(saved.terminalTheme, undefined);
    const custom = vm.runInContext('sessions.get(workspace.cards[1].id)', context);
    assert.equal(custom.terminal.options.theme.red, '#ff00aa');
    assert.equal(custom.terminal.options.theme.cursorAccent, themes.nord.background);
    assert.equal('accent' in custom.terminal.options.theme, false, 'xterm gets only its palette');
    assert.equal(custom.element.classList.contains('themed'), true);
    assert.equal(document.body.classList.contains('app-themed'), false, 'a terminal override leaves the app alone');

    // With a palette, Custom applies at once, and the workspace default colors the app with it.
    vm.runInContext('document.querySelector("#workspace-theme").value = "custom"; document.querySelector("#workspace-theme").onchange()', context);
    assert.equal(dialog.open, false);
    assert.equal(json(context, 'workspace.terminalTheme'), 'custom');
    assert.equal(elements.get('#workspace-theme-edit').hidden, false, 'Edit theme appears for a Custom default');
    assert.deepEqual([document.body.classList.contains('app-themed'), document.body.style.vars['--app-accent']], [true, themes.nord.accent]);

    // Editing changes every terminal using it.
    vm.runInContext('openCustomTheme(true); const green = themeInputs.get("green").swatch; green.value = "#00ff00"; green.oninput(); saveCustomTheme()', context);
    assert.deepEqual(json(context, '[...sessions.values()].map(s => s.terminal.options.theme.green)'), ['#00ff00', '#00ff00']);

    vm.runInContext('undo()', context);
    assert.deepEqual(json(context, '[...sessions.values()].map(s => s.terminal.options.theme.green)'), [themes.nord.green, themes.nord.green]);
    vm.runInContext('undo(); undo()', context);
    assert.equal(json(context, '"customTheme" in workspaceSnapshot() || "theme" in workspace.cards[1]'), false, 'one undo removes the palette and its use');
    assert.equal(custom.terminal.options.theme.background, themes.current.background);
    vm.runInContext('redo()', context);
    assert.equal(json(context, 'workspace.cards[1].theme + " " + workspace.customTheme.red'), 'custom #ff00aa');
});

test('a Custom theme without a palette looks like Current, and pasted color schemes import', async () => {
    const board = createWorkspace(); board.terminalTheme = 'custom'; board.cards.push(createCard({ theme: 'custom' }));
    const { context, document } = await boot(board, { terminals: true });
    const themes = require('../src/terminal-themes.js');
    assert.equal(json(context, 'sessions.get(workspace.cards[0].id).terminal.options.theme.background'), themes.current.background);
    assert.equal(json(context, 'sessions.get(workspace.cards[0].id).element.classList.contains("themed")'), false);
    assert.equal(document.body.classList.contains('app-themed'), false);
    const imported = text => json(context, `importedThemeColors(${JSON.stringify(text)})`);
    assert.deepEqual(imported(JSON.stringify({ name: 'Scheme', background: '#0C0C0C', foreground: '#ccc', cursorColor: '#FFFFFF', selectionBackground: '#FFFFFF80', purple: '#881798', brightPurple: '#B4009E' })),
        { background: '#0c0c0c', foreground: '#cccccc', cursor: '#ffffff', selectionBackground: '#ffffff', magenta: '#881798', brightMagenta: '#b4009e' }, 'Windows Terminal');
    assert.deepEqual(imported(JSON.stringify({ schemes: [{ red: '#c50f1f' }] })), { red: '#c50f1f' }, 'Windows Terminal settings');
    assert.deepEqual(imported(JSON.stringify({ 'workbench.colorCustomizations': { 'terminal.background': '#1e1e1e', 'terminal.ansiBrightBlack': '#666666', 'terminalCursor.foreground': '#aeafad', 'editor.background': '#000000' } })),
        { background: '#1e1e1e', brightBlack: '#666666', cursor: '#aeafad' }, 'VS Code settings');
    assert.deepEqual(imported(JSON.stringify({ colors: { 'terminal.ansiCyan': '#11a8cd' } })), { cyan: '#11a8cd' }, 'VS Code theme');
    assert.deepEqual(imported('{"black":"#000","white":"rgb(1,2,3)"}'), { black: '#000000' }, 'xterm.js');
    assert.throws(() => vm.runInContext('importedThemeColors("not json")', context));
    vm.runInContext('openCustomTheme(true); document.querySelector("#theme-import").value = "[1]"; document.querySelector("#theme-import-button").onclick()', context);
    assert.match(json(context, 'document.querySelector("#theme-import-error").textContent'), /No terminal colors/);
    vm.runInContext('document.querySelector("#theme-import").value = "{"; document.querySelector("#theme-import-button").onclick()', context);
    assert.match(json(context, 'document.querySelector("#theme-import-error").textContent'), /not valid JSON/);
    vm.runInContext('document.querySelector("#theme-import").value = \'{"foreground":"#15191f"}\'; document.querySelector("#theme-import-button").onclick()', context);
    assert.equal(json(context, 'document.querySelector("#theme-import-error").hidden'), true);
    assert.equal(json(context, 'customThemeColors().foreground'), '#15191f');
    assert.equal(json(context, 'document.querySelector("#theme-contrast").hidden'), false, 'unreadable text is pointed out');
});

test('mixed terminal themes, grouped selection, and global history keep new terminals and closed terminals safe', async () => {
    const board = createWorkspace();
    board.cards.push(createCard({ theme: 'paper', groups: ['g'] }), createCard({ groups: ['g'] }));
    const { context, elements } = await boot(board, { terminals: true });
    vm.runInContext('select(workspace.cards[0].id); openTerminalStyle(workspace.cards[0])', context);
    assert.equal(elements.get('#terminal-theme').value, 'paper', 'the picker shows its own terminal, not the grouped selection');
    elements.get('#terminal-theme').value = 'midnight'; elements.get('#terminal-theme').onchange();
    assert.equal(elements.get('#terminal-theme').value, 'midnight');
    assert.equal(json(context, '"theme" in workspace.cards[1]'), false, 'only the intended terminal changes');
    vm.runInContext('setTerminalTheme("paper", true); removeCard(workspace.cards[0]); undo(); undo()', context);
    assert.equal(json(context, 'styledCard'), null, 'closing the terminal closes its picker');
    assert.equal(json(context, 'workspace.cards.length'), 1, 'undo never recreates the closed card');
    assert.equal(json(context, '"theme" in workspace.cards[0]'), false);
    assert.equal(json(context, '"terminalTheme" in workspace'), false);
});

// #87: selecting, focusing, or typing in terminals never opens the picker; only the header's Color & Theme button does.
test('the Color & Theme button opens a picker for its terminal alone that Escape and outside clicks close', async () => {
    const board = createWorkspace();
    board.cards.push(createCard({ title: 'One', color: 'blue', theme: 'midnight' }), createCard({ title: 'Two', x: 900 }));
    const { context, elements, document } = await boot(board, { terminals: true });
    const picker = elements.get('#terminal-style'), bar = elements.get('#style-toolbar');
    const [first, second] = board.cards.map(card => card.id);
    Object.assign(context, { first, second });
    const button = id => vm.runInContext(`sessions.get(${JSON.stringify(id)}).element.querySelector('[data-action="style"]')`, context);
    vm.runInContext('select(first); select(second, { additive: true }); select(second); setFocus(first); setFocus(null)', context);
    vm.runInContext('sessions.get(second).terminal.dataHandler?.("typed")', context);
    assert.deepEqual([picker.hidden, bar.hidden], [true, true], 'selecting, focusing, switching, and typing open nothing');
    vm.runInContext('toggleTerminalStyle(anyCard(first))', context);
    assert.equal(picker.hidden, false);
    assert.equal(button(first).attributes.get('aria-expanded'), 'true');
    assert.equal(elements.get('#terminal-theme').value, 'midnight');
    elements.get('#terminal-theme').value = 'paper'; elements.get('#terminal-theme').onchange();
    vm.runInContext('setItemColor("green", styledCards())', context);
    assert.deepEqual(json(context, 'workspace.cards.map(card => [card.color ?? null, card.theme ?? null])'), [['green', 'paper'], [null, null]], 'only the intended terminal changes');
    picker.dispatch('keydown', { key: 'Escape' });
    assert.equal(picker.hidden, true, 'Escape closes the picker');
    assert.equal(button(first).attributes.get('aria-expanded'), 'false');
    assert.equal(button(first).focusCount, 1, 'Escape returns the keyboard to the button');
    vm.runInContext('toggleTerminalStyle(anyCard(second))', context);
    assert.equal(elements.get('#terminal-theme').value, '', 'a terminal without its own theme shows Workspace default');
    document.dispatch('pointerdown', { target: { closest: () => null } });
    assert.equal(picker.hidden, true, 'a click outside closes the picker');
    vm.runInContext('toggleTerminalStyle(anyCard(second)); toggleTerminalStyle(anyCard(second))', context);
    assert.equal(picker.hidden, true, 'the button toggles the picker');
    vm.runInContext('toggleTerminalStyle(anyCard(second))', context);
    elements.get('#terminal-theme').value = ''; elements.get('#terminal-theme').onchange();
    assert.equal(json(context, '"theme" in workspace.cards[1]'), false, 'Workspace default is stored as an absent field');
    vm.runInContext('removeCard(anyCard(second))', context);
    assert.equal(picker.hidden, true, 'closing the terminal closes its picker');
});

test('saved coloring loads before mounting, new cards inherit, and older workspaces reset the theme controls', async () => {
    const saved = require('./golden/terminal-styles.json');
    const { context, elements, calls } = await boot(saved, { terminals: true });
    assert.equal(elements.get('#workspace-theme').value, 'midnight');
    assert.deepEqual(json(context, '[...sessions.values()].map(s => s.terminal.options.theme.background)'), ['#faf7f0', '#15191f', '#101827']);
    await vm.runInContext('save()', context);
    assert.deepEqual(JSON.parse(JSON.stringify(calls.find(call => call.action === 'save').payload)), saved);
    for (const version of [1, 2, 3]) {
        context.older = { ...createWorkspace(), version, cards: [createCard()] };
        vm.runInContext('loadWorkspace(older)', context);
        assert.equal(elements.get('#workspace-theme').value, 'current');
        assert.equal(json(context, '[...sessions.values()][0].terminal.options.theme.background'), '#15191f');
        assert.equal(json(context, 'boardHistory.undo.length'), 0);
    }
    vm.runInContext('setTerminalTheme("paper", true); mount({ ...workspace.cards[0], id: "new-terminal" })', context);
    assert.equal(json(context, 'sessions.get("new-terminal").terminal.options.theme.background'), '#faf7f0');
    context.empty = createWorkspace();
    vm.runInContext('loadWorkspace(empty); setTerminalTheme("midnight", true); undo()', context);
    assert.equal(json(context, '"terminalTheme" in workspace'), false, 'an empty workspace default is undoable');
});

const drag = (element, from, to) => {
    element.dispatch('pointerdown', { clientX: from[0], clientY: from[1] });
    element.dispatch('pointermove', { clientX: to[0], clientY: to[1] });
    element.dispatch('pointerup', { clientX: to[0], clientY: to[1] });
};
test('undo and redo step through item creation, moves, styles, groups, and deletion', async () => {
    const workspace = createWorkspace();
    workspace.camera = { x: 0, y: 0, z: 1 };
    workspace.items.push(note('a', 0, 0, { text: 'A' }), note('b', 400, 0));
    const { elements, context } = await boot(workspace);
    const state = () => json(context, 'workspace.items.map(i => ({ id: i.id, x: i.x, y: i.y, color: i.color, groups: i.groups }))');
    const undoButton = elements.get('#undo'), redoButton = elements.get('#redo');
    assert.deepEqual([undoButton.disabled, redoButton.disabled], [true, true]);
    const initial = state();
    drag(vm.runInContext('itemViews.get("a").element', context), [10, 10], [110, 60]);
    vm.runInContext('select("a"); setItemColor("red"); select("b", { additive: true }); groupSelection(); setTool("rect")', context);
    elements.get('#viewport').dispatch('pointerdown', { clientX: 800, clientY: 400 });
    elements.get('#viewport').dispatch('pointerup', { clientX: 800, clientY: 400 });
    vm.runInContext('select("a"); deleteSelection()', context);
    assert.deepEqual(json(context, 'workspace.items.map(i => i.id).length'), 1, 'the grouped pair was deleted, leaving the rectangle');
    assert.deepEqual([undoButton.disabled, redoButton.disabled], [false, true]);
    const steps = [], selections = [];
    for (let i = 0; i < 5; i++) { vm.runInContext('undo()', context); steps.push(state()); selections.push(json(context, '[...selection].sort()')); }
    assert.equal(steps[0].length, 3, 'undo delete restores the pair');
    assert.deepEqual(selections[0], ['a', 'b'], 'and the selection it had');
    assert.equal(steps[1].length, 2, 'undo create removes the rectangle');
    assert.equal(json(context, 'itemViews.size'), 2);
    assert.equal(steps[2][0].groups, undefined, 'undo group');
    assert.equal(steps[3][0].color, undefined, 'undo color');
    assert.deepEqual(steps[4], initial, 'undo move');
    assert.deepEqual([undoButton.disabled, redoButton.disabled], [true, false]);
    vm.runInContext('undo()', context);
    assert.deepEqual(state(), initial, 'undo with an empty history does nothing');
    vm.runInContext('redo(); redo()', context);
    assert.deepEqual(state()[0], { id: 'a', x: 100, y: 50, color: 'red' });
    vm.runInContext('select("b"); setItemColor("blue")', context);
    assert.equal(redoButton.disabled, true, 'a new change clears redo');
    vm.runInContext('redo()', context);
    assert.equal(state()[0].groups, undefined);
    vm.runInContext('loadWorkspace({ version: 3, name: "Other", camera: { x: 0, y: 0, z: 1 }, cards: [], items: [] })', context);
    assert.deepEqual([undoButton.disabled, redoButton.disabled], [true, true], 'opening a workspace clears history');
});
test('text edits are undoable, and a new item with its first text is one step', async () => {
    const workspace = createWorkspace();
    workspace.items.push(note('a', 0, 0, { text: 'Before' }));
    const { elements, context } = await boot(workspace);
    vm.runInContext('startEditing("a")', context);
    vm.runInContext('itemViews.get("a").editor', context).value = 'After';
    vm.runInContext('itemViews.get("a").editor', context).blur();
    vm.runInContext('startEditing("a")', context);
    vm.runInContext('itemViews.get("a").editor', context).blur();
    assert.equal(json(context, 'boardHistory.undo.length'), 1, 'an unchanged edit records nothing');
    vm.runInContext('undo()', context);
    assert.equal(json(context, 'workspace.items[0].text'), 'Before');
    assert.equal(vm.runInContext('itemViews.get("a").text.textContent', context), 'Before');
    vm.runInContext('redo(); setTool("note")', context);
    elements.get('#viewport').dispatch('pointerdown', { clientX: 600, clientY: 300 });
    elements.get('#viewport').dispatch('pointerup', { clientX: 600, clientY: 300 });
    const created = json(context, 'workspace.items[1].id');
    vm.runInContext(`itemViews.get("${created}").editor`, context).value = 'Fresh';
    vm.runInContext(`itemViews.get("${created}").editor`, context).blur();
    vm.runInContext('undo()', context);
    assert.deepEqual(json(context, 'workspace.items.map(i => i.text)'), ['After'], 'one undo removes the typed note');
    vm.runInContext('setTool("text")', context);
    elements.get('#viewport').dispatch('pointerdown', { clientX: 600, clientY: 300 });
    elements.get('#viewport').dispatch('pointerup', { clientX: 600, clientY: 300 });
    vm.runInContext('itemViews.get(workspace.items[1].id).editor', context).blur();
    assert.equal(json(context, 'workspace.items.length'), 1);
    vm.runInContext('undo()', context);
    assert.deepEqual(json(context, 'workspace.items.map(i => i.text)'), ['Before'], 'a discarded empty label leaves no history step');
});
test('undo restores terminal geometry but never recreates a closed terminal', async () => {
    const workspace = createWorkspace();
    workspace.camera = { x: 0, y: 0, z: 1 };
    const card = createCard({ x: 0, y: 0 });
    workspace.cards.push(card);
    workspace.items.push(note('a', 900, 0), { id: 'wire', type: 'line', start: { id: 'a' }, end: { id: card.id } });
    const { context } = await boot(workspace);
    const header = vm.runInContext(`sessions.get(${JSON.stringify(card.id)}).element.querySelector('.card-header')`, context);
    drag(header, [10, 10], [210, 110]);
    assert.deepEqual(json(context, '[workspace.cards[0].x, workspace.cards[0].y]'), [200, 100]);
    vm.runInContext('select("a"); recordHistory(); removeItems(["a"])', context);
    vm.runInContext('removeCard(workspace.cards[0])', context);
    assert.equal(json(context, 'workspace.cards.length'), 0);
    vm.runInContext('undo()', context);
    assert.equal(json(context, 'workspace.cards.length'), 0, 'the closed terminal stays closed');
    const wire = json(context, 'workspace.items.find(i => i.id === "wire")');
    assert.deepEqual(wire.start, { id: 'a' }, 'the restored note is attached again');
    assert.deepEqual(Object.keys(wire.end).sort(), ['x', 'y'], 'the end at the closed terminal is free');
    assert.equal(wire.end.x, 200 + card.w, 'at the edge where the terminal was');
    vm.runInContext('undo()', context);
    assert.equal(json(context, 'workspace.cards.length'), 0);
});
test('closing a terminal removes every arrow attached to it, and undo does not bring them back', async () => {
    const workspace = createWorkspace();
    workspace.camera = { x: 0, y: 0, z: 1 };
    const parent = createCard({ x: 0, y: 0 });
    const child = createCard({ x: 900, y: 0 });
    workspace.cards.push(parent, child);
    workspace.items.push(
        note('a', 0, 900),
        { id: 'spawn', type: 'line', start: { id: parent.id }, end: { id: child.id }, arrow: true },
        { id: 'back', type: 'line', start: { id: child.id }, end: { id: 'a' }, arrow: true },
        { id: 'wire', type: 'line', start: { id: 'a' }, end: { id: child.id } },
        { id: 'other', type: 'line', start: { id: parent.id }, end: { id: 'a' }, arrow: true }
    );
    const { context } = await boot(workspace);
    vm.runInContext('select("a"); setItemColor("green")', context);
    vm.runInContext('setSelection(["spawn", "back"])', context);
    vm.runInContext(`removeCard(findCard(${JSON.stringify(child.id)}))`, context);
    assert.deepEqual(json(context, 'workspace.items.map(i => i.id)'), ['a', 'wire', 'other'], 'both arrows on the closed terminal are gone');
    assert.deepEqual(json(context, '[...selection]'), [], 'removed arrows leave the selection');
    assert.equal(vm.runInContext('itemViews.has("spawn") || itemViews.has("back")', context), false, 'their views are disposed');
    assert.deepEqual(Object.keys(json(context, 'workspace.items[1].end')).sort(), ['x', 'y'], 'a plain line is detached, not removed');
    vm.runInContext('undo()', context);
    assert.deepEqual(json(context, 'workspace.items.map(i => i.id)'), ['a', 'wire', 'other'], 'undo keeps them removed');
    assert.equal(json(context, 'workspace.items[0].color ?? null'), null, 'while still undoing the earlier step');
});
test('undo waits until a drag or text edit finishes', async () => {
    const workspace = createWorkspace();
    workspace.items.push(note('a', 0, 0), note('b', 400, 0));
    const { context } = await boot(workspace);
    vm.runInContext('select("a"); setItemColor("green")', context);
    const element = vm.runInContext('itemViews.get("b").element', context);
    element.dispatch('pointerdown', { clientX: 0, clientY: 0 });
    element.dispatch('pointermove', { clientX: 50, clientY: 0 });
    vm.runInContext('undo()', context);
    assert.equal(json(context, 'workspace.items[0].color'), 'green', 'ignored during a drag');
    element.dispatch('pointerup', { clientX: 50, clientY: 0 });
    vm.runInContext('startEditing("a"); undo()', context);
    assert.equal(json(context, 'workspace.items[0].color'), 'green', 'ignored while editing text');
    vm.runInContext('itemViews.get("a").editor', context).blur();
    vm.runInContext('undo(); undo()', context);
    assert.deepEqual(json(context, 'workspace.items.map(i => [i.x, i.color ?? null])'), [[0, null], [400, null]]);
});

test('copy and paste clone items with new IDs, keep internal connectors, and free external ones', async () => {
    const workspace = createWorkspace();
    workspace.camera = { x: 0, y: 0, z: 1 };
    const card = createCard({ x: 0, y: 600 });
    const lone = createCard({ x: 900, y: 600 });
    workspace.cards.push({ ...card, groups: ['mixed'] }, lone);
    workspace.items.push(
        note('a', 0, 0, { groups: ['pair'], color: 'green' }), note('b', 300, 0, { groups: ['pair'] }), note('far', 2000, 0, { groups: ['mixed'] }),
        { id: 'inner', type: 'line', start: { id: 'a' }, end: { id: 'b' }, groups: ['pair'] },
        { id: 'out', type: 'line', start: { id: 'b' }, end: { id: card.id }, groups: ['pair'] }
    );
    const { elements, context } = await boot(workspace);
    vm.runInContext(`select(${JSON.stringify(lone.id)})`, context);
    assert.equal(vm.runInContext('copySelection()', context), false);
    assert.match(elements.get('#toast').textContent, /Terminals cannot be copied/);
    vm.runInContext(`select(${JSON.stringify(card.id)}); duplicateSelection()`, context);
    const fromTerminalGroup = json(context, 'workspace.items.at(-1)');
    assert.deepEqual([fromTerminalGroup.x, fromTerminalGroup.groups], [2024, undefined], 'only the items of a terminal\'s group are copied');
    vm.runInContext('undo()', context);
    vm.runInContext('select("a"); copySelection()', context);
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(json(context, 'boardClipboard.items.map(i => i.id)'), ['a', 'b', 'inner', 'out'], 'selecting one member copies the whole group');
    assert.equal(json(context, 'boardClipboard.marker'), '4 canvas items');
    assert.equal(vm.runInContext('pasteFromClipboard({ files: [], getData: () => "something else" })', context), false, 'other clipboard text wins');
    assert.equal(vm.runInContext('pasteFromClipboard({ files: [], getData: () => "4 canvas items\\r\\n" })', context), true);
    const pasted = json(context, 'workspace.items.slice(5)');
    assert.equal(pasted.length, 4);
    assert.equal(new Set(pasted.map(i => i.id)).size, 4);
    assert.ok(pasted.every(i => !['a', 'b', 'inner', 'out'].includes(i.id)), 'fresh IDs');
    const [a2, b2, inner2, out2] = pasted;
    assert.deepEqual([a2.x, a2.y, a2.color], [24, 24, 'green']);
    assert.deepEqual([inner2.start, inner2.end], [{ id: a2.id }, { id: b2.id }], 'connectors inside the copy attach to the copies');
    assert.equal(out2.start.id, b2.id);
    assert.deepEqual(Object.keys(out2.end).sort(), ['x', 'y'], 'a connector to an uncopied terminal gets a free end');
    assert.ok(pasted.every(i => i.groups?.length === 1 && i.groups[0] === a2.groups[0] && a2.groups[0] !== 'pair'), 'the group is cloned');
    assert.deepEqual(json(context, '[...selection].length'), 4, 'the paste is selected');
    vm.runInContext('pasteBoardItems()', context);
    assert.deepEqual(json(context, '[workspace.items[9].x, workspace.items[9].y]'), [48, 48], 'repeated pastes step further away');
    vm.runInContext('undo()', context);
    assert.equal(json(context, 'workspace.items.length'), 9, 'a paste is one undo step');
});
test('duplicate, cut, frames, and pasting out of sight', async () => {
    const workspace = createWorkspace();
    workspace.camera = { x: 0, y: 0, z: 1 };
    workspace.items.push(
        { id: 'frame', type: 'frame', x: 0, y: 0, w: 600, h: 400, title: 'Plan' }, note('inside', 50, 50, { text: 'Inside' }),
        note('solo', 5000, 5000, { groups: ['lonely'] })
    );
    const { context } = await boot(workspace);
    vm.runInContext('select("frame"); duplicateSelection()', context);
    assert.deepEqual(json(context, 'workspace.items.slice(3).map(i => [i.type, i.x, i.y])'), [['frame', 24, 24], ['note', 74, 74]], 'a frame copies with its contents');
    vm.runInContext('undo()', context);
    vm.runInContext('select("frame"); copySelection({ cut: true })', context);
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(json(context, 'workspace.items.map(i => i.id).filter(id => ["frame", "inside"].includes(id))'), [], 'cut removes the copied items');
    assert.equal(json(context, 'boardClipboard.marker'), 'Plan\n\nInside');
    vm.runInContext('undo()', context);
    assert.equal(json(context, 'workspace.items.filter(i => i.id === "frame" || i.id === "inside").length'), 2, 'cut is undoable');
    vm.runInContext('select("solo"); copySelection(); workspace.camera = { x: 0, y: 0, z: 1 }; pasteBoardItems()', context);
    const copy = json(context, 'workspace.items.at(-1)');
    assert.deepEqual([copy.x + copy.w / 2, copy.y + copy.h / 2], [550, 360], 'lands in the middle of the view');
    assert.equal(copy.groups, undefined, 'a one-member group is not kept');
    vm.runInContext('pasteBoardItems()', context);
    const next = json(context, 'workspace.items.at(-1)');
    assert.deepEqual([next.x - copy.x, next.y - copy.y], [24, 24], 'the next paste steps on instead of stacking');
});

test('image cleanup keeps images used by the workspace, history, and clipboard, and asks before deleting', async () => {
    const workspace = createWorkspace();
    const image = (id, letter) => ({ id, type: 'image', x: 0, y: 0, w: 100, h: 100, asset: `${letter.repeat(64)}.png` });
    workspace.items.push(image('kept', 'a'), image('deleted', 'b'), image('copied', 'c'));
    let unused = { count: 2, bytes: 3 * 1024 * 1024 };
    const { elements, calls, context } = await boot(workspace, { respond: action => {
        if (action === 'unused-images') return unused;
        if (action === 'delete-unused-images') return { deleted: 2, bytes: 3 * 1024 * 1024 };
    } });
    const settle = () => new Promise(resolve => setImmediate(resolve));
    vm.runInContext('select("copied"); copySelection(); select("deleted"); deleteSelection(); select("copied"); recordHistory(); removeItems(["copied"]); clearHistory()', context);
    vm.runInContext('select("kept"); recordHistory(); removeItems(["kept"]); undo()', context);
    vm.runInContext('select("deleted")', context);
    elements.get('#clean-images').onclick();
    await settle();
    const request = calls.find(c => c.action === 'unused-images');
    assert.deepEqual([...request.payload.keep].sort(), [`${'a'.repeat(64)}.png`, `${'c'.repeat(64)}.png`], 'kept: on the board and in history; copied: on the clipboard');
    assert.equal(elements.get('#confirm-dialog').open, true);
    assert.equal(elements.get('#confirm-title').textContent, 'Delete 2 unused images?');
    assert.match(elements.get('#confirm-description').textContent, /3\.0 MB/);
    elements.get('#confirm-cancel').onclick();
    await settle();
    assert.equal(calls.some(c => c.action === 'delete-unused-images'), false, 'cancel deletes nothing');
    elements.get('#clean-images').onclick();
    await settle();
    elements.get('#confirm-ok').onclick();
    await settle();
    assert.equal(calls.filter(c => c.action === 'delete-unused-images').length, 1);
    assert.match(elements.get('#toast').textContent, /Deleted 2 unused images \(3\.0 MB\)/);
    unused = { count: 0, bytes: 0 };
    elements.get('#clean-images').onclick();
    await settle();
    assert.match(elements.get('#toast').textContent, /No unused images/);
    vm.runInContext('imageImports = 1', context);
    elements.get('#clean-images').onclick();
    await settle();
    assert.match(elements.get('#toast').textContent, /finish importing/);
    assert.equal(calls.filter(c => c.action === 'unused-images').length, 3, 'no request while an import is in progress');
});
test('layouts saved by the browser preview in format 2 load their single groups as group paths', async () => {
    const workspace = { ...createWorkspace(), version: 2 };
    workspace.items.push(note('a', 0, 0, { group: 'pair' }), note('b', 300, 0, { group: 'pair' }));
    const { context } = await boot(workspace);
    assert.deepEqual(json(context, 'workspace.items.map(i => [i.groups, "group" in i])'), [[['pair'], false], [['pair'], false]]);
    vm.runInContext('select("a")', context);
    assert.deepEqual(json(context, '[...selection].sort()'), ['a', 'b']);
});

test('a drag records its undo step on the first movement, and a plain click records nothing', async () => {
    const workspace = createWorkspace();
    workspace.items.push(note('a', 0, 0), note('b', 400, 0));
    const { context } = await boot(workspace);
    const history = () => json(context, '[boardHistory.undo.length, boardHistory.redo.length]');
    vm.runInContext('select("b"); setItemColor("blue"); undo()', context);
    assert.deepEqual(history(), [0, 1]);
    const element = vm.runInContext('itemViews.get("a").element', context);
    element.dispatch('pointerdown', { clientX: 0, clientY: 0 });
    element.dispatch('pointerup', { clientX: 0, clientY: 0 });
    assert.deepEqual(history(), [0, 1], 'a click neither records a step nor clears redo');
    const jitter = vm.runInContext('itemViews.get("b").element', context);
    jitter.dispatch('pointerdown', { clientX: 0, clientY: 0 });
    jitter.dispatch('pointermove', { clientX: 2, clientY: 0 });
    jitter.dispatch('pointerup', { clientX: 2, clientY: 0 });
    assert.deepEqual(history(), [0, 1], 'a jitter below the drag threshold keeps redo');
    element.dispatch('pointerdown', { clientX: 0, clientY: 0 });
    element.dispatch('pointermove', { clientX: 50, clientY: 0 });
    vm.runInContext('groupSelection(); deleteSelection(); setItemColor("red"); duplicateSelection(); copySelection({ cut: true })', context);
    vm.runInContext('select("a"); select("b", { additive: true })', context);
    assert.equal(json(context, 'activeDrags'), 1);
    vm.runInContext('groupSelection(); deleteSelection(); setItemColor("red"); duplicateSelection(); copySelection({ cut: true })', context);
    assert.deepEqual(json(context, 'workspace.items.map(i => [i.id, i.groups ?? null, i.color ?? null])'), [['a', null, null], ['b', null, null]], 'board commands wait for the drag');
    element.dispatch('pointerup', { clientX: 50, clientY: 0 });
    assert.deepEqual(history(), [1, 0]);
    vm.runInContext('undo()', context);
    assert.equal(json(context, 'workspace.items[0].x'), 0);
});
test('a drag still ends when its element is removed mid-drag, so undo keeps working', async () => {
    const workspace = createWorkspace();
    workspace.items.push(note('a', 0, 0), note('b', 400, 0));
    const { context, window } = await boot(workspace);
    const element = vm.runInContext('itemViews.get("a").element', context);
    element.dispatch('pointerdown', { clientX: 0, clientY: 0 });
    element.dispatch('pointermove', { clientX: 50, clientY: 0 });
    vm.runInContext('removeItems(["a"])', context);
    window.dispatch('pointerup', { clientX: 50, clientY: 0 });
    assert.equal(json(context, 'activeDrags'), 0);
    element.dispatch('pointerup', { clientX: 50, clientY: 0 });
    assert.equal(json(context, 'activeDrags'), 0, 'a drag ends only once');
    const other = vm.runInContext('itemViews.get("b").element', context);
    other.dispatch('pointerdown', { clientX: 0, clientY: 0 });
    other.dispatch('pointermove', { clientX: 30, clientY: 0 });
    other.dispatch('lostpointercapture', { clientX: 30, clientY: 0 });
    assert.equal(json(context, 'activeDrags'), 0, 'losing pointer capture ends a drag');
    vm.runInContext('undo()', context);
    assert.deepEqual(json(context, 'workspace.items.map(i => [i.id, i.x])'), [['b', 400]], 'undo works after both drags');
});
test('discarding a new empty text label keeps the redo steps it would have cleared', async () => {
    const workspace = createWorkspace();
    workspace.items.push(note('a', 0, 0));
    const { elements, context } = await boot(workspace);
    vm.runInContext('select("a"); setItemColor("blue"); undo(); setTool("text")', context);
    elements.get('#viewport').dispatch('pointerdown', { clientX: 600, clientY: 300 });
    elements.get('#viewport').dispatch('pointerup', { clientX: 600, clientY: 300 });
    vm.runInContext('itemViews.get(workspace.items[1].id).editor', context).blur();
    vm.runInContext('redo()', context);
    assert.equal(json(context, 'workspace.items[0].color'), 'blue');
});

test('repeating a color, text size, or Arrange that changes nothing adds no undo step', async () => {
    const workspace = createWorkspace();
    workspace.cards.push(createCard({ x: 30, y: 40 }), createCard({ x: 900, y: 40 }));
    workspace.items.push(note('a', 0, 0));
    const { elements, context } = await boot(workspace);
    const steps = () => json(context, 'boardHistory.undo.length');
    vm.runInContext('select("a"); setItemColor("blue"); setItemColor("blue"); setItemFontSize("large"); setItemFontSize("large"); setItemColor("default"); setItemColor("default")', context);
    assert.equal(steps(), 3);
    vm.runInContext('undo()', context);
    vm.runInContext('setItemColor("blue")', context);
    assert.equal(json(context, 'boardHistory.redo.length'), 1, 'a no-op keeps redo');
    elements.get('#arrange').onclick();
    elements.get('#arrange').onclick();
    assert.equal(steps(), 3, 'only the first Arrange moved anything');
    vm.runInContext('undo()', context);
    assert.deepEqual(json(context, 'workspace.cards.map(c => [c.x, c.y])'), [[30, 40], [900, 40]]);
});

test('Arrange follows terminal connectors, keeps sizes and attachments, and is one undo step', async () => {
    const board = createWorkspace();
    const [a, b, c, loose] = [{ x: 900, y: 700 }, { x: 40, y: 2000, w: 500, h: 300 }, { x: 1600, y: 50, w: 800, h: 600 }, { x: 300, y: 300 }]
        .map(options => createCard(options));
    board.cards.push(c, a, loose, b);
    board.items.push(
        { id: 'a-b', type: 'line', start: { id: a.id }, end: { id: b.id }, arrow: true },
        { id: 'a-c', type: 'line', start: { id: a.id }, end: { id: c.id }, arrow: true },
        // A plain line still sets the flow; one to a note, a free end, and other canvases' cards do not.
        { id: 'c-b', type: 'line', start: { id: c.id }, end: { id: b.id } },
        { id: 'to-note', type: 'line', start: { id: loose.id }, end: { id: 'pad' }, arrow: true },
        { id: 'free', type: 'line', start: { id: loose.id }, end: { x: 0, y: 0 }, arrow: true },
        { id: 'frame', type: 'frame', x: 0, y: 0, w: 4000, h: 4000, title: 'Frames stay behind' },
        note('pad', 0, 0)
    );
    const { elements, context } = await boot(board);
    const steps = () => json(context, 'boardHistory.undo.length');
    const before = json(context, 'workspace.cards.map(({ id, x, y, w, h }) => ({ id, x, y, w, h }))');
    const camera = json(context, 'workspace.camera');
    elements.get('#arrange').onclick();
    assert.equal(steps(), 1);
    const after = new Map(json(context, 'workspace.cards').map(card => [card.id, card]));
    const at = card => [after.get(card.id).x, after.get(card.id).y];
    const gap = json(context, 'Geometry.ARRANGE_GAP'), top = 200 + gap.clear;
    // c is first in card order but has an incoming connector, so the flow starts at a.
    assert.deepEqual(at(a), [40, top], 'the note at the top-left corner pushes the cards below it; the frame does not');
    assert.deepEqual(at(c), [40 + 660 + gap.column, top], 'a -> c, found first in card order, continues the row');
    assert.deepEqual(at(b), [40 + 660 + gap.column + 800 + gap.column, top], 'b follows its longest path through c');
    assert.deepEqual(at(loose), [40, top + 600 + gap.section], 'the unconnected terminal goes below the flow');
    for (const card of before) assert.deepEqual([after.get(card.id).w, after.get(card.id).h], [card.w, card.h], 'sizes are kept');
    assert.deepEqual(json(context, 'workspace.items.filter(i => i.type === "line").map(l => [l.id, l.start.id, l.end.id])'),
        [['a-b', a.id, b.id], ['a-c', a.id, c.id], ['c-b', c.id, b.id], ['to-note', loose.id, 'pad'], ['free', loose.id, null]]);
    assert.deepEqual(json(context, '["pad", "frame"].map(id => findItem(id)).map(({ x, y, w, h }) => [x, y, w, h])'),
        [[0, 0, 200, 200], [0, 0, 4000, 4000]], 'other items stay put');
    assert.notDeepEqual(json(context, 'workspace.camera'), camera, 'Arrange still fits the canvas');
    const arranged = json(context, 'workspace.cards');
    elements.get('#arrange').onclick();
    assert.deepEqual(json(context, 'workspace.cards'), arranged, 'a second Arrange changes nothing');
    assert.equal(steps(), 1, 'and adds no undo step');
    vm.runInContext('undo()', context);
    assert.deepEqual(json(context, 'workspace.cards.map(({ id, x, y, w, h }) => ({ id, x, y, w, h }))'), before, 'one undo restores the old layout');
    vm.runInContext('redo()', context);
    assert.deepEqual(json(context, 'workspace.cards'), arranged);
});

test('F arranges only the selection, clear of everything else, and Shift+F picks the Frame tool', async () => {
    const board = createWorkspace();
    const [a, c] = [createCard({ x: 1000, y: 1000 }), createCard({ x: 0, y: 0 })];
    board.cards.push(c, a);
    board.items.push(
        note('n', 500, 3000),
        // An unselected note where n would land, so the selection moves down to clear it.
        note('m', 1300, 1100),
        { id: 'a-n', type: 'line', start: { id: a.id }, end: { id: 'n' }, arrow: true },
        { id: 'frame', type: 'frame', x: 0, y: 0, w: 4000, h: 4000, title: 'Selected but never moved' }
    );
    const { context, elements } = await boot(board);
    context.viewport = elements.get('#viewport');
    const steps = () => json(context, 'boardHistory.undo.length');
    const where = () => json(context, '[...workspace.cards, ...workspace.items].filter(e => e.type !== "line").map(({ id, x, y, w, h }) => [id, x, y, w, h])');
    const before = where();
    assert.equal(navigationKey(context, 'f').prevented, true);
    assert.deepEqual(where(), before, 'F with nothing selected does nothing');
    assert.equal(steps(), 0);
    vm.runInContext(`setSelection(${JSON.stringify([a.id, 'n', 'a-n', 'frame'])})`, context);
    navigationKey(context, 'f');
    assert.equal(steps(), 1);
    const gap = json(context, 'Geometry.ARRANGE_GAP'), top = 1100 + 200 + gap.clear;
    assert.deepEqual(where(), [
        [c.id, 0, 0, 660, 430],
        [a.id, 500, top, 660, 430],
        ['n', 500 + 660 + gap.column, top, 200, 200],
        ['m', 1300, 1100, 200, 200],
        ['frame', 0, 0, 4000, 4000]
    ], 'a and n follow their arrow from the selection corner; c, m, and the frame stay put');
    assert.deepEqual(json(context, 'workspace.items.find(i => i.id === "a-n")'), board.items[2], 'the connector stays attached');
    assert.equal(json(context, 'activeTool'), 'select', 'F no longer picks the Frame tool');
    const arranged = where();
    navigationKey(context, 'f');
    navigationKey(context, 'f', { repeat: true });
    assert.deepEqual(where(), arranged, 'pressing F again changes nothing');
    assert.equal(steps(), 1, 'and adds no undo step');
    vm.runInContext('undo()', context);
    assert.deepEqual(where(), before, 'one undo restores the selection');
    assert.equal(navigationKey(context, 'F', { shiftKey: true }).prevented, true);
    assert.equal(json(context, 'activeTool'), 'frame');
});

test('deleting the other part of an outer group leaves only the inner group', async () => {
    const workspace = createWorkspace();
    workspace.items.push(note('a', 0, 0), note('b', 300, 0), note('c', 600, 0));
    const { context } = await boot(workspace);
    vm.runInContext('select("a"); select("b", { additive: true }); groupSelection(); select("c", { additive: true }); groupSelection(); select("c")', context);
    const inner = json(context, 'workspace.items[0].groups[1]');
    vm.runInContext('recordHistory(); removeItems(["c"])', context);
    assert.deepEqual(json(context, 'workspace.items.map(i => i.groups)'), [[inner], [inner]], 'one ungroup is enough afterwards');
});

test('long note text is saved in two parts, and survives copying, undo, and reopening', async () => {
    const { context, calls } = await boot(createWorkspace());
    // A surrogate pair sits across the 10,000th unit; indentation and blank lines must survive too.
    const long = 'x'.repeat(9999) + '\u{1F600}\n\n    code\n\t- list\n' + 'y'.repeat(500);
    context.long = long;
    for (const type of ['note', 'text']) {
        vm.runInContext(`loadWorkspace({ version: 3, name: 'Long', camera: { x: 0, y: 0, z: 1 }, cards: [], items: [
            { id: 'a', type: '${type}', x: 0, y: 0, w: 300, h: 200, text: 'Before' }] }); startEditing('a')`, context);
        vm.runInContext('itemViews.get("a").editor.value = long; itemViews.get("a").editor.blur()', context);
        const [item] = json(context, 'workspaceSnapshot().items');
        assert.equal(item.text, 'x'.repeat(9999), 'older versions accept the first part, which never ends in half a character');
        assert.equal(item.text + item.moreText, long);
        assert.equal(vm.runInContext('itemViews.get("a").text.textContent', context), long);
        vm.runInContext('undo()', context);
        assert.equal(json(context, 'workspace.items[0].moreText ?? null'), null);
        assert.equal(vm.runInContext('itemViews.get("a").text.textContent', context), 'Before');
        vm.runInContext('redo(); select("a"); duplicateSelection()', context);
        assert.deepEqual(json(context, 'workspace.items.map(itemText)'), [long, long]);
        vm.runInContext('select("a"); copySelection()', context);
        assert.equal(calls.filter(call => call.action === 'clipboard-write').at(-1).payload, long);
        vm.runInContext('loadWorkspace(workspaceSnapshot()); startEditing("a")', context);
        assert.equal(vm.runInContext('itemViews.get("a").editor.value', context), long);
        vm.runInContext('itemViews.get("a").editor.value = "Short"; itemViews.get("a").editor.blur()', context);
        assert.deepEqual(json(context, '[workspace.items[0].text, workspace.items[0].moreText ?? null]'), ['Short', null]);
    }
});
test('a native scroll of the viewport becomes a camera pan', async () => {
    const { elements, context } = await boot(createWorkspace());
    const viewport = elements.get('#viewport'), before = json(context, 'workspace.camera');
    Object.assign(viewport, { scrollLeft: 15, scrollTop: 40 });
    viewport.dispatch('scroll');
    assert.deepEqual([viewport.scrollLeft, viewport.scrollTop], [0, 0]);
    assert.deepEqual(json(context, 'workspace.camera'), { ...before, x: before.x - 15, y: before.y - 40 });
    viewport.dispatch('scroll');
    assert.deepEqual(json(context, 'workspace.camera'), { ...before, x: before.x - 15, y: before.y - 40 });
});
test('text over the limit is refused with a message instead of being cut off', async () => {
    const workspace = createWorkspace();
    workspace.items.push(note('a', 0, 0, { text: 'Kept' }), { ...note('b', 400, 0), type: 'shape', shape: 'rect' });
    const { elements, context } = await boot(workspace);
    const insert = (id, type, values) => {
        vm.runInContext(`startEditing('${id}')`, context);
        const editor = vm.runInContext(`itemViews.get('${id}').editor`, context);
        let refused = false;
        elements.get('#toast').textContent = '';
        editor.dispatch(type, { preventDefault() { refused = true; }, ...values });
        editor.blur();
        return [refused, elements.get('#toast').textContent];
    };
    const clipboardData = text => ({ clipboardData: { getData: () => text } });
    assert.deepEqual(insert('a', 'paste', clipboardData('x'.repeat(99996))), [false, '']);
    const [refused, message] = insert('a', 'paste', clipboardData('x'.repeat(99997)));
    assert.equal(refused, true);
    assert.equal(message, 'A sticky note holds up to 100,000 characters, and this would make 100,001. Nothing was added.');
    assert.equal(json(context, 'workspace.items[0].text'), 'Kept');
    assert.equal(insert('a', 'paste', clipboardData('\r\n'.repeat(60000)))[0], false, 'a Windows line break counts once');
    assert.equal(insert('a', 'beforeinput', { inputType: 'insertFromDrop', data: 'x'.repeat(100000) })[0], true);
    assert.equal(insert('a', 'beforeinput', { inputType: 'deleteContentBackward', data: null })[0], false);
    assert.match(insert('b', 'paste', clipboardData('x'.repeat(10001)))[1], /^A shape holds up to 10,000 characters/);
});
test('clipboard copies paste before the write lands, and a failed write drops the copy', async () => {
    const workspace = createWorkspace();
    workspace.camera = { x: 0, y: 0, z: 1 };
    workspace.items.push(note('a', 0, 0, { text: 'A' + '\u{1F600}'.repeat(600000) }));
    let fail = false;
    const { elements, context } = await boot(workspace, { respond: action => (action === 'clipboard-write' && fail ? { error: 'Clipboard busy.' } : null) });
    vm.runInContext('select("a"); copySelection()', context);
    const marker = json(context, 'boardClipboard.marker');
    assert.equal(marker.length, 1048575, 'the summary is cut before a split surrogate pair');
    assert.equal(vm.runInContext('pasteFromClipboard({ files: [], getData: () => "older text" })', context), true, 'a paste before the write lands uses the items');
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(vm.runInContext('pasteFromClipboard({ files: [], getData: () => "older text" })', context), false, 'after the write, other text wins');
    fail = true;
    vm.runInContext('select("a"); copySelection()', context);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(json(context, 'boardClipboard'), null);
    assert.match(elements.get('#toast').textContent, /Could not copy/);
    assert.equal(vm.runInContext('pasteFromClipboard({ files: [], getData: () => "anything" })', context), false, 'a failed copy never pastes stale items');
});
test('history drags move nothing below the click threshold, and a cancelled drag is put back', async () => {
    const workspace = createWorkspace();
    workspace.items.push(note('a', 0, 0), { id: 'wire', type: 'line', start: { id: 'a' }, end: { x: 600, y: 0 } });
    const { context } = await boot(workspace);
    vm.runInContext('workspace.camera.z = .35', context);
    const element = vm.runInContext('itemViews.get("a").element', context);
    element.dispatch('pointerdown', { clientX: 0, clientY: 0 });
    element.dispatch('pointermove', { clientX: 3, clientY: 0 });
    element.dispatch('pointerup', { clientX: 3, clientY: 0 });
    assert.equal(json(context, 'workspace.items[0].x'), 0, 'a jittery click moves nothing');
    element.dispatch('pointerdown', { clientX: 0, clientY: 0 });
    element.dispatch('pointermove', { clientX: 70, clientY: 0 });
    assert.equal(json(context, 'workspace.items[0].x'), 200);
    element.dispatch('pointercancel', { clientX: 70, clientY: 0 });
    assert.equal(json(context, 'workspace.items[0].x'), 0, 'a cancelled move is undone');
    assert.deepEqual(json(context, '[boardHistory.undo.length, activeDrags]'), [0, 0]);
    vm.runInContext('select("wire")', context);
    const handle = vm.runInContext('itemViews.get("wire").handles[1]', context);
    handle.dispatch('pointerdown', { clientX: 600, clientY: 0 });
    handle.dispatch('pointermove', { clientX: 700, clientY: 50 });
    handle.dispatch('pointercancel', { clientX: 700, clientY: 0 });
    assert.deepEqual(json(context, 'workspace.items[1].end'), { x: 600, y: 0 });
    assert.equal(json(context, 'boardHistory.undo.length'), 0, 'a cancelled endpoint drag leaves no step');
});
test('undoing a deletion restores stacking order, and images wait for drags and text edits', async () => {
    const workspace = createWorkspace();
    workspace.items.push(note('a', 0, 0), note('b', 50, 50), note('c', 900, 0));
    const { context } = await boot(workspace);
    const z = id => Number(vm.runInContext(`itemViews.get("${id}").element.style.zIndex`, context));
    const before = [z('a'), z('b')];
    assert.ok(before[0] < before[1]);
    vm.runInContext('setSelection(["a"]); deleteSelection(); undo()', context);
    assert.deepEqual([z('a'), z('b')], before, 'the restored note stays under the other one');
    const element = vm.runInContext('itemViews.get("c").element', context);
    element.dispatch('pointerdown', { clientX: 0, clientY: 0 });
    element.dispatch('pointermove', { clientX: 50, clientY: 0 });
    let placed = false;
    vm.runInContext('whenBoardIdle()', context).then(() => { placed = true; });
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(placed, false, 'work waits while a drag is active');
    element.dispatch('pointerup', { clientX: 50, clientY: 0 });
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(placed, true, 'and runs when it ends');
});
test('re-picking the current text size keeps a resized text label', async () => {
    const workspace = createWorkspace();
    workspace.items.push({ id: 't', type: 'text', x: 0, y: 0, w: 220, h: 200, text: 'Tall' });
    const { context } = await boot(workspace);
    vm.runInContext('select("t"); fitTextLabel = () => { throw new Error("refit"); }; setItemFontSize("medium")', context);
    assert.deepEqual(json(context, '[workspace.items[0].h, boardHistory.undo.length]'), [200, 0]);
});
test('history steps share the text of unchanged items', async () => {
    const workspace = createWorkspace();
    workspace.items.push(note('a', 0, 0, { text: 'x'.repeat(5000) }), note('b', 300, 0));
    const { context } = await boot(workspace);
    vm.runInContext('select("b"); setItemColor("blue"); setItemColor("green")', context);
    assert.equal(vm.runInContext('boardHistory.undo[0].items[0] === boardHistory.undo[1].items[0]', context), true);
    assert.equal(vm.runInContext('boardHistory.undo[0].items[1] === boardHistory.undo[1].items[1]', context), false);
});

test('a cut waits for the clipboard, pastes back in place, and a failed cut removes nothing', async () => {
    const workspace = createWorkspace();
    workspace.camera = { x: 0, y: 0, z: 1 };
    workspace.items.push(note('a', 100, 100), note('b', 500, 100));
    let fail = false;
    const { elements, context } = await boot(workspace, { respond: action => (action === 'clipboard-write' && fail ? { error: 'Clipboard busy.' } : null) });
    const settle = () => new Promise(resolve => setImmediate(resolve));
    vm.runInContext('select("a"); copySelection({ cut: true })', context);
    assert.equal(json(context, 'workspace.items.length'), 2, 'nothing is removed before the write lands');
    await settle();
    assert.deepEqual(json(context, 'workspace.items.map(i => i.id)'), ['b']);
    vm.runInContext('pasteBoardItems()', context);
    assert.deepEqual(json(context, '[workspace.items[1].x, workspace.items[1].y]'), [100, 100], 'the first paste after a cut lands in place');
    fail = true;
    vm.runInContext('select("b"); copySelection({ cut: true })', context);
    await settle();
    assert.equal(json(context, 'workspace.items.some(i => i.id === "b")'), true);
    assert.match(elements.get('#toast').textContent, /nothing was cut/);
});
test('a drag whose release was lost ends at its last position when the next drag starts or the window blurs', async () => {
    const workspace = createWorkspace();
    workspace.items.push(note('a', 0, 0), note('b', 400, 0));
    const { context, window } = await boot(workspace);
    const a = vm.runInContext('itemViews.get("a").element', context), b = vm.runInContext('itemViews.get("b").element', context);
    a.dispatch('pointerdown', { clientX: 0, clientY: 0 });
    a.dispatch('pointermove', { clientX: 40, clientY: 0 });
    b.dispatch('pointerdown', { clientX: 400, clientY: 0, pointerId: 1 });
    assert.equal(json(context, 'activeDrags'), 1, 'the stale drag ended when the new one started');
    assert.equal(json(context, 'workspace.items[0].x'), 40, 'at its last position');
    window.dispatch('blur');
    assert.equal(json(context, 'activeDrags'), 0, 'losing window focus ends a drag');
    vm.runInContext('undo()', context);
    assert.equal(json(context, 'workspace.items[0].x'), 0);
});
test('ending a text label edit with its original text keeps its original height', async () => {
    const workspace = createWorkspace();
    workspace.items.push({ id: 't', type: 'text', x: 0, y: 0, w: 220, h: 40, text: 'Short' });
    const { context } = await boot(workspace);
    vm.runInContext('startEditing("t"); workspace.items[0].h = 300; var redrawn = 0; const drawLines = renderLines; renderLines = () => { redrawn++; drawLines(); }', context);
    vm.runInContext('itemViews.get("t").editor', context).blur();
    assert.deepEqual(json(context, '[workspace.items[0].h, boardHistory.undo.length]'), [40, 0]);
    assert.equal(json(context, 'itemViews.get("t").element.style.height'), '40px');
    assert.equal(json(context, 'redrawn'), 1, 'connectors attached to the label follow its restored height');
});


function shortcut(terminal, key, values = {}) {
    const event = { type: 'keydown', key, ctrlKey: true, metaKey: false, shiftKey: false, altKey: false,
        prevented: false, stopped: false,
        preventDefault() { this.prevented = true; }, stopPropagation() { this.stopped = true; }, ...values };
    return { event, allowTerminal: terminal.keyHandler(event) };
}
const flush = () => new Promise(resolve => setImmediate(resolve));

for (const focus of [false, true]) {
    test(`terminal clipboard shortcuts copy selections and preserve interrupts in ${focus ? 'fullscreen Focus' : 'canvas'} view`, async () => {
        const workspace = createWorkspace(); workspace.cards.push(createCard());
        const clipboard = { text: 'keep me' };
        const { context, calls } = await boot(workspace, { terminals: true, clipboard });
        vm.runInContext(`sessions.get(workspace.cards[0].id).status = 'running'; ${focus ? 'setFocus(workspace.cards[0].id)' : ''}`, context);
        const terminal = vm.runInContext('sessions.get(workspace.cards[0].id).terminal', context);
        terminal.selection = 'selected\ntext';
        const copy = shortcut(terminal, 'c');
        // The browser and xterm must both yield; otherwise copy may also interrupt.
        assert.equal(copy.allowTerminal, false);
        assert.equal(copy.event.prevented, true);
        assert.equal(copy.event.stopped, true);
        terminal.selection = 'changed before IPC';
        await flush();
        assert.equal(clipboard.text, 'selected\ntext', 'capture selection before async work');
        for (const type of ['keypress', 'keyup']) shortcut(terminal, 'c', { type });
        await flush();
        assert.equal(calls.filter(c => c.action === 'clipboard-write').length, 1);
        terminal.selection = '';
        assert.equal(shortcut(terminal, 'c').allowTerminal, true, 'xterm must send Ctrl+C to the shell');
        assert.equal(shortcut(terminal, 'C', { shiftKey: true }).allowTerminal, false);
        await flush();
        assert.equal(clipboard.text, 'selected\ntext', 'copy without a selection leaves clipboard intact');
        for (const shiftKey of [false, true]) {
            for (const selection of ['', 'selected']) {
                terminal.selection = selection;
                clipboard.text = 'first\r\nsecond\nthird';
                const paste = shortcut(terminal, shiftKey ? 'V' : 'v', { shiftKey });
                assert.equal(paste.allowTerminal, false);
                assert.equal(paste.event.prevented, true, 'suppress native paste to avoid duplicates');
                for (const type of ['keypress', 'keyup']) shortcut(terminal, 'v', { shiftKey, type });
                await flush();
            }
        }
        assert.deepEqual(terminal.pasted, Array(4).fill('first\r\nsecond\nthird'), 'each gesture uses xterm.paste exactly once');
    });
}

test('terminal Command+C/V aliases work without taking over Alt/AltGr, IME, or workspace shortcuts', async () => {
    const workspace = createWorkspace(); workspace.cards.push(createCard());
    const clipboard = { text: 'original' };
    const { context, calls } = await boot(workspace, { terminals: true, clipboard, platform: 'darwin' });
    vm.runInContext("sessions.get(workspace.cards[0].id).status = 'running'", context);
    const terminal = vm.runInContext('sessions.get(workspace.cards[0].id).terminal', context);
    terminal.selection = 'mac copy';
    assert.equal(shortcut(terminal, 'c', { ctrlKey: false, metaKey: true }).allowTerminal, false);
    await flush();
    assert.equal(clipboard.text, 'mac copy');
    terminal.selection = '';
    assert.equal(shortcut(terminal, 'c', { ctrlKey: false, metaKey: true }).allowTerminal, false);
    shortcut(terminal, 'v', { ctrlKey: false, metaKey: true });
    await flush();
    assert.deepEqual(terminal.pasted, ['mac copy']);
    for (const key of ['c', 'v']) {
        assert.equal(shortcut(terminal, key, { altKey: true }).allowTerminal, true);
        assert.equal(shortcut(terminal, key, { isComposing: true }).allowTerminal, true);
        assert.equal(shortcut(terminal, key, { ctrlKey: false }).allowTerminal, true);
    }
    for (const [key, values] of [['o', { ctrlKey: false, metaKey: true }], ['n', { shiftKey: true }], ['f', { shiftKey: true }]]) {
        const result = shortcut(terminal, key, values);
        assert.equal(result.allowTerminal, false, 'workspace shortcuts still bubble out of xterm');
        assert.equal(result.event.stopped, false);
    }
    assert.equal(calls.filter(c => c.action === 'clipboard-write').length, 1);
});

// Cells grow with the text size, so a 600×400 terminal body fits fewer columns and rows.
class SizedFit {
    activate(terminal) { this.terminal = terminal; }
    proposeDimensions() {
        const size = this.terminal.options.fontSize;
        return { cols: Math.floor(600 / (size * .6)), rows: Math.floor(400 / (size * 1.3)) };
    }
}
const overCard = id => ({ closest: selector => selector === '.terminal-card' ? { dataset: { id } } : null });
// Boots terminals whose output is showing, like running or exited cards, and returns a wheel helper.
async function bootSizedTerminals(board, options = {}) {
    const booted = await boot(board, { terminals: true, FitAddon: { FitAddon: SizedFit }, ...options });
    booted.resizes = [];
    booted.bridge.resize = (...args) => booted.resizes.push(args);
    vm.runInContext(`for (const s of sessions.values()) {
        s.status = 'running'; s.placeholder.hidden = true; s.element.offsetWidth = 600; s.element.offsetHeight = 400;
    }`, booted.context);
    booted.wheel = values => {
        let prevented = false;
        booted.elements.get('#viewport').dispatch('wheel', { ctrlKey: true, metaKey: false, deltaY: -100, deltaMode: 0, preventDefault() { prevented = true; }, ...values });
        return prevented;
    };
    booted.size = id => json(booted.context, `[workspace.cards.find(c => c.id === ${JSON.stringify(id)}).fontSize ?? null, sessions.get(${JSON.stringify(id)}).terminal.options.fontSize]`);
    return booted;
}

// Model document/viewport capture -> native target -> viewport bubble, so a target that stops propagation
// (xterm and the minimap both can) cannot hide an incorrectly registered canvas gesture listener.
function canvasWheel({ elements, document }) {
    const viewport = elements.get('#viewport');
    let time = 0;
    return (values = {}) => {
        time = values.timeStamp ?? time + 16;
        let stopped = false;
        const event = { target: viewport, deltaX: 0, deltaY: -100, deltaMode: 0, clientX: 400, clientY: 300,
            ctrlKey: false, metaKey: false, timeStamp: time, defaultPrevented: false,
            preventDefault() { this.defaultPrevented = true; }, stopPropagation() { stopped = true; }, ...values };
        document.dispatch('wheel', event);
        if (stopped) return event;
        const handlers = [...viewport.listeners.get('wheel')];
        for (const handler of handlers.filter(fn => viewport.listenerOptions.get(fn)?.capture)) {
            handler(event); if (stopped) return event;
        }
        if (event.target !== viewport) {
            for (const handler of event.target.listeners?.get('wheel') || []) {
                handler(event); if (stopped) return event;
            }
        }
        for (const handler of handlers.filter(fn => !viewport.listenerOptions.get(fn)?.capture)) {
            handler(event); if (stopped) break;
        }
        return event;
    };
}
test('wheel zoom updates only the active canvas and switching restores each camera', async () => {
    const board = twoCanvases(), h = await boot(board), wheel = canvasWheel(h);
    wheel();
    const firstCamera = json(h.context, 'workspace.camera');
    assert.ok(firstCamera.z > board.canvases[0].camera.z);
    vm.runInContext('switchCanvas("canvas-1")', h.context);
    assert.deepEqual(json(h.context, 'workspace.camera'), board.canvases[1].camera);
    wheel({ deltaY: 100, timeStamp: 300 });
    const secondCamera = json(h.context, 'workspace.camera');
    assert.ok(secondCamera.z < board.canvases[1].camera.z);
    vm.runInContext('switchCanvas("canvas-0")', h.context);
    assert.deepEqual(json(h.context, 'workspace.camera'), firstCamera);
    vm.runInContext('switchCanvas("canvas-1")', h.context);
    assert.deepEqual(json(h.context, 'workspace.camera'), secondCamera);
});

function wheelSurface(selector, root = new Element()) {
    if (selector.startsWith('.')) root.classList.add(selector.slice(1));
    const target = new Element();
    target.closest = selectors => selectors.split(',').some(value => value.trim() === selector) ? root : null;
    return target;
}

test('plain wheel dismisses the canvas menu before zoom while its profile list keeps native scrolling', async () => {
    const h = await boot(createWorkspace()), wheel = canvasWheel(h);
    const menu = h.elements.get('#canvas-menu');
    const before = json(h.context, 'workspace.camera');
    openMenu(h.elements);
    const profile = wheelSurface('button');
    const closest = profile.closest;
    profile.closest = selectors => selectors === '#canvas-menu' ? menu : closest(selectors);
    assert.equal(wheel({ target: profile }).defaultPrevented, false);
    assert.equal(menu.hidden, false, 'scrolling menu profiles leaves the menu open');
    assert.deepEqual(json(h.context, 'workspace.camera'), before);
    wheel({ deltaY: -1, timeStamp: 300 });
    assert.equal(menu.hidden, true, 'document capture dismisses even below the zoom threshold');
    assert.deepEqual(json(h.context, 'workspace.camera'), before);
    openMenu(h.elements);
    wheel({ timeStamp: 600 });
    assert.equal(menu.hidden, true);
    assert.equal(json(h.context, 'canvasMenuPoint'), null, 'zoom cannot leave a stale launch point');
    assert.ok(json(h.context, 'workspace.camera.z') > before.z);
});

test('plain wheel zooms empty canvas through the modifier path around the real pointer, with bounds', async () => {
    const plain = await boot(createWorkspace()), modified = await boot(createWorkspace());
    for (const h of [plain, modified]) {
        h.elements.get('#viewport').getBoundingClientRect = () => ({ left: 80, top: 60 });
        h.window.TerminalCanvasPointer.clientPoint = () => ({ x: 580, y: 360 });
    }
    const wheel = canvasWheel(plain), ctrlWheel = canvasWheel(modified);
    const before = json(plain.context, 'workspace.camera');
    assert.equal(wheel({ clientX: 900, clientY: 700 }).defaultPrevented, true);
    ctrlWheel({ ctrlKey: true, clientX: 900, clientY: 700 });
    const after = json(plain.context, 'workspace.camera');
    assert.deepEqual(after, json(modified.context, 'workspace.camera'));
    assert.ok(after.z > before.z);
    assert.ok(Math.abs((500 - before.x) / before.z - (500 - after.x) / after.z) < 1e-9);
    assert.ok(Math.abs((300 - before.y) / before.z - (300 - after.y) / after.z) < 1e-9);
    wheel({ deltaY: 100 });
    assert.ok(Math.abs(json(plain.context, 'workspace.camera.z') - before.z) < 1e-9, 'wheel down zooms out');
    wheel({ deltaY: -100000 });
    assert.equal(json(plain.context, 'workspace.camera.z'), 1.5);
    wheel({ deltaY: 100000 });
    assert.equal(json(plain.context, 'workspace.camera.z'), .35);
});

test('world and empty-state decorations count as empty canvas, but its launch button does not', async () => {
    const h = await boot(createWorkspace()), wheel = canvasWheel(h);
    for (const target of [h.elements.get('#world'), wheelSurface('.empty-state')]) {
        const before = json(h.context, 'workspace.camera.z');
        assert.equal(wheel({ target }).defaultPrevented, true);
        assert.ok(json(h.context, 'workspace.camera.z') > before);
    }
    const before = json(h.context, 'workspace.camera');
    assert.equal(wheel({ target: wheelSurface('button'), timeStamp: 300 }).defaultPrevented, false);
    assert.deepEqual(json(h.context, 'workspace.camera'), before);
});

for (const surface of ['.terminal-card', '.canvas-item', '.canvas-line', '.minimap', '.canvas-toolbar', '.create-toolbar', '.style-toolbar', 'select', 'textarea', '[contenteditable="true"]', 'other scrollable UI']) {
    test(`plain wheel over ${surface} preserves native behavior without canvas zoom`, async () => {
        const h = await boot(createWorkspace()), wheel = canvasWheel(h), target = wheelSurface(surface);
        const before = json(h.context, 'workspace.camera');
        let nativeWheels = 0;
        target.addEventListener('wheel', event => { nativeWheels++; event.stopPropagation(); });
        assert.equal(wheel({ target }).defaultPrevented, false);
        assert.equal(nativeWheels, 1, 'the wheel reaches the native handler');
        assert.deepEqual(json(h.context, 'workspace.camera'), before);
    });
}

test('wheel zoom preserves live terminal appearance after the sidebar changes viewport geometry', async () => {
    const board = createWorkspace(); board.cards.push(createCard({ color: 'purple' }));
    const h = await bootSizedTerminals(board); sidebarViewport(h);
    const { context, elements } = h;
    const terminal = vm.runInContext('sessions.get(workspace.cards[0].id).terminal', context);
    elements.get('#workspace-theme').value = 'paper'; elements.get('#workspace-theme').onchange();
    elements.get('#sidebar-toggle').click();
    const before = json(context, 'workspace.camera');
    const wheel = canvasWheel(h);
    wheel({ clientX: 900, clientY: 400 });
    const after = json(context, 'workspace.camera');
    assert.ok(after.z > before.z);
    assert.ok(Math.abs((900 - before.x) / before.z - (900 - after.x) / after.z) < 1e-9);
    assert.ok(Math.abs((400 - before.y) / before.z - (400 - after.y) / after.z) < 1e-9);
    assert.equal(vm.runInContext('sessions.get(workspace.cards[0].id).terminal', context), terminal);
    assert.equal(terminal.options.theme.background, '#faf7f0');
    assert.equal(json(context, 'workspace.cards[0].color'), 'purple');
    assert.equal(json(context, 'boardHistory.undo.length'), 1, 'zoom and sidebar changes add no appearance history');
    assert.equal(wheel({ target: wheelSurface('select'), timeStamp: 300 }).defaultPrevented, false);
    assert.deepEqual(json(context, 'workspace.camera'), after, 'the theme selector keeps native scrolling');
});

test('canvas markup keeps theme and Settings controls alongside accessible wheel guidance', () => {
    const html = fs.readFileSync(path.join(__dirname, '../src/index.html'), 'utf8');
    assert.equal([...html.matchAll(/id="workspace-theme"/g)].length, 1);
    assert.match(html, /<label class="theme-control" for="workspace-theme">Default theme/);
    assert.match(html, /id="viewport"[^>]*aria-label="[^"]*Scroll empty space to zoom; Control or Command and scroll zooms elsewhere/);
    assert.match(html, /id="footer-hint">Drag to explore · Scroll empty space to zoom<\/span>/);
    const footer = html.match(/<footer>[\s\S]*?<\/footer>/)?.[0];
    assert.match(footer, /id="settings"[^>]*aria-controls="settings-menu"/);
    assert.equal([...html.matchAll(/id="settings"/g)].length, 1);
    assert.match(html, /id="settings-menu"[^>]*role="menu"[^>]*hidden>[\s\S]*?id="agent-setup"[^>]*role="menuitem"/);
});

test('plain wheel never zooms in Focus mode or before initialization', async () => {
    const board = createWorkspace(); board.cards.push(createCard());
    const h = await bootSizedTerminals(board, { platform: 'darwin' }), wheel = canvasWheel(h);
    vm.runInContext('setFocus(workspace.cards[0].id)', h.context);
    const before = json(h.context, 'workspace.camera');
    for (const target of [h.elements.get('#viewport'), wheelSurface('.terminal-card')]) {
        assert.equal(wheel({ target, deltaY: 40 }).defaultPrevented, false);
        assert.deepEqual(json(h.context, 'workspace.camera'), before);
    }
    const loading = await boot(createWorkspace(), { initialized: false });
    assert.equal(canvasWheel(loading)().defaultPrevented, false);
});

test('a Mac trackpad pan exits fullscreen Focus and moves the canvas through momentum', async () => {
    const board = createWorkspace(); board.cards.push(createCard());
    const h = await bootSizedTerminals(board, { platform: 'darwin' }), wheel = canvasWheel(h);
    const card = wheelSurface('.terminal-card');
    vm.runInContext('setFocus(workspace.cards[0].id)', h.context);
    const before = json(h.context, 'workspace.camera');
    let nativeWheels = 0;
    card.addEventListener('wheel', () => { nativeWheels++; });
    assert.equal(wheel({ target: card, deltaY: 7 }).defaultPrevented, true);
    assert.equal(h.elements.get('#viewport').classList.contains('focus-mode'), false);
    assert.equal(wheel({ deltaX: 3, deltaY: 40 }).defaultPrevented, true);
    assert.equal(nativeWheels, 0);
    assert.deepEqual(json(h.context, 'workspace.camera'), { ...before, x: before.x - 3, y: before.y - 47 });
});

test('The scroll toggle and Option scroll Mac terminal output directly on the canvas and in Focus', async () => {
    const board = createWorkspace(); board.cards.push(createCard());
    const h = await bootSizedTerminals(board, { platform: 'darwin' }), wheel = canvasWheel(h);
    const session = vm.runInContext('sessions.get(workspace.cards[0].id)', h.context);
    const card = wheelSurface('.terminal-card', session.element);
    const toggle = session.element.querySelector('.terminal-scroll-mode');
    toggle.click();
    assert.equal(toggle.getAttribute('aria-pressed'), 'true');
    session.terminal.buffer = { active: { type: 'normal' } };
    session.terminal.modes = { mouseTrackingMode: 'none' };
    const scrolled = [];
    session.terminal.scrollLines = lines => scrolled.push(lines);
    let nativeWheels = 0;
    card.addEventListener('wheel', () => { nativeWheels++; });
    for (const inFocus of [false, true]) {
        if (inFocus) vm.runInContext('setFocus(workspace.cards[0].id)', h.context);
        const before = json(h.context, 'workspace.camera');
        const halfRow = session.terminal.options.fontSize / 2;
        assert.equal(wheel({ target: card, deltaY: -halfRow }).defaultPrevented, true);
        assert.equal(wheel({ target: card, deltaY: -halfRow }).defaultPrevented, true);
        assert.equal(wheel({ target: card, deltaY: 2, deltaMode: 1 }).defaultPrevented, true);
        assert.deepEqual(json(h.context, 'workspace.camera'), before);
        assert.equal(h.elements.get('#viewport').classList.contains('focus-mode'), inFocus);
    }
    assert.deepEqual(scrolled, [-1, 2, -1, 2]);
    assert.equal(nativeWheels, 0);
    toggle.click();
    assert.equal(toggle.getAttribute('aria-pressed'), 'false');
    assert.equal(wheel({ target: card, deltaY: -2, deltaMode: 1, altKey: true }).defaultPrevented, true);
    assert.equal(scrolled.at(-1), -2);
    assert.equal(h.elements.get('#viewport').classList.contains('focus-mode'), true);
    assert.equal(wheel({ target: card, deltaY: 7 }).defaultPrevented, true);
    assert.equal(h.elements.get('#viewport').classList.contains('focus-mode'), false);
});

// Boots Mac terminals with the first one selected, and the pointer resting where a test puts it.
async function bootHoverScroll(options = {}) {
    const board = createWorkspace(); board.cards.push(createCard(), createCard());
    const h = await bootSizedTerminals(board, { platform: 'darwin', ...options });
    const timers = new Map(); let nextTimer = 1;
    h.context.setTimeout = (callback, delay) => { timers.set(nextTimer, { callback, delay }); return nextTimer++; };
    h.context.clearTimeout = id => timers.delete(id);
    h.rest = () => { for (const [id, timer] of [...timers]) if (timer.delay === (h.delay ?? 500)) { timers.delete(id); timer.callback(); } };
    h.terminals = board.cards.map(card => {
        h.context.cardId = card.id;
        const session = vm.runInContext('sessions.get(cardId)', h.context), root = session.element;
        root.classList.add('terminal-card'); root.dataset.id = card.id;
        const inside = names => {
            const target = new Element();
            target.closest = selectors => selectors.split(',').some(name => names.includes(name.trim())) ? root : null;
            return target;
        };
        session.terminal.buffer = { active: { type: 'normal' } };
        session.terminal.modes = { mouseTrackingMode: 'none' };
        const scrolled = [];
        session.terminal.scrollLines = lines => scrolled.push(lines);
        return { id: card.id, session, scrolled, body: inside(['.terminal-card', '.terminal-body']), header: inside(['.terminal-card']) };
    });
    vm.runInContext('select(workspace.cards[0].id)', h.context);
    h.over = target => h.document.dispatch('pointerover', { target });
    h.camera = () => json(h.context, 'workspace.camera');
    h.lit = terminal => terminal.session.element.classList.contains('hover-scroll');
    return h;
}

test('resting the pointer on the focused Mac terminal for half a second scrolls its output', async () => {
    const h = await bootHoverScroll(), wheel = canvasWheel(h), [first, second] = h.terminals;
    const start = h.camera();
    h.over(first.body);
    wheel({ target: first.body, deltaY: 21, timeStamp: 1000 });
    assert.deepEqual(h.camera(), { ...start, y: start.y - 21 }, 'before the delay a swipe still pans');
    h.rest();
    assert.equal(h.lit(first), true);
    wheel({ target: first.body, deltaY: 21, timeStamp: 1100 });
    assert.deepEqual(first.scrolled, [], 'a pan already under way keeps panning');
    assert.equal(h.lit(first), false, 'and restarts the delay');
    h.rest();
    const before = h.camera();
    assert.equal(wheel({ target: first.body, deltaY: 41, timeStamp: 2000 }).defaultPrevented, true);
    wheel({ target: first.body, deltaY: 40, timeStamp: 2016 });
    assert.ok(first.scrolled.length > 0);
    assert.deepEqual(h.camera(), before);
    // Its title bar, another terminal, and empty canvas still pan.
    for (const [target, timeStamp] of [[first.header, 3000], [second.body, 4000], [undefined, 5000]]) {
        const from = h.camera(), count = first.scrolled.length;
        h.over(target); h.rest();
        wheel({ ...(target && { target }), deltaY: 7, timeStamp });
        assert.deepEqual(h.camera(), { ...from, y: from.y - 7 });
        assert.equal(first.scrolled.length, count);
    }
    assert.deepEqual(second.scrolled, []);
    // Selecting the terminal already under the pointer moves the mode to it.
    h.over(second.body); h.rest();
    assert.equal(h.lit(second), false);
    h.context.cardId = second.id; vm.runInContext('select(cardId)', h.context);
    assert.equal(h.lit(second), true);
    h.document.dispatch('pointerout', { target: second.body, relatedTarget: null });
    assert.equal(h.lit(second), false, 'leaving the window ends it');
});

test('hover scrolling stays in Focus, and leaves mouse wheels and full-screen programs alone', async () => {
    const h = await bootHoverScroll(), wheel = canvasWheel(h), [first] = h.terminals;
    let nativeWheels = 0;
    first.body.addEventListener('wheel', () => { nativeWheels++; });
    vm.runInContext('setFocus(workspace.cards[0].id)', h.context);
    const inFocus = () => h.elements.get('#viewport').classList.contains('focus-mode');
    h.over(first.body); h.rest();
    wheel({ target: first.body, deltaY: 41, timeStamp: 1000 });
    assert.ok(first.scrolled.length > 0);
    assert.equal(inFocus(), true);
    const count = first.scrolled.length;
    assert.equal(wheel({ target: first.body, deltaY: 120, timeStamp: 2000 }).defaultPrevented, false);
    assert.equal(nativeWheels, 1, 'a mouse wheel reaches xterm as before');
    first.session.terminal.modes.mouseTrackingMode = 'any';
    wheel({ target: first.body, deltaY: 7, timeStamp: 3000 });
    assert.equal(nativeWheels, 2, 'a program that asks for the wheel receives it');
    assert.equal(inFocus(), true);
    first.session.terminal.modes.mouseTrackingMode = 'none';
    first.session.terminal.buffer.active.type = 'alternate';
    wheel({ target: first.body, deltaY: 7, timeStamp: 4000 });
    assert.equal(inFocus(), false, 'with no output to scroll, the gesture pans');
    assert.equal(first.scrolled.length, count);
    assert.equal(nativeWheels, 2);
});

test('Settings turns hover scrolling off and remembers it; only macOS offers it', async () => {
    const key = 'terminal-canvas.scrolling.v1', values = new Map();
    const localStorage = { getItem: name => values.get(name) ?? null, setItem: (name, value) => values.set(name, value) };
    const h = await bootHoverScroll({ localStorage }), wheel = canvasWheel(h), [first] = h.terminals;
    const setting = h.elements.get('#hover-scroll-setting');
    assert.equal(setting.hidden, false);
    assert.equal(setting.getAttribute('aria-checked'), 'true', 'on by default');
    h.over(first.body); h.rest();
    assert.equal(h.lit(first), true);
    setting.click();
    assert.equal(setting.getAttribute('aria-checked'), 'false');
    assert.equal(h.elements.get('#hover-scroll-state').textContent, 'Off');
    assert.equal(h.lit(first), false);
    const before = h.camera();
    wheel({ target: first.body, deltaY: 41, timeStamp: 1000 });
    assert.deepEqual(first.scrolled, []);
    assert.deepEqual(h.camera(), { ...before, y: before.y - 41 });
    assert.deepEqual(JSON.parse(values.get(key)), { hover: false, delay: 500 });
    const restarted = await boot(createWorkspace(), { platform: 'darwin', localStorage });
    assert.equal(restarted.elements.get('#hover-scroll-setting').getAttribute('aria-checked'), 'false');
    values.set(key, '{"hover":"no"}');
    const malformed = await boot(createWorkspace(), { localStorage });
    assert.equal(malformed.elements.get('#hover-scroll-setting').getAttribute('aria-checked'), 'true');
    assert.equal(malformed.elements.get('#hover-scroll-setting').hidden, true);
});

test('Settings changes the hover delay and remembers it', async () => {
    const key = 'terminal-canvas.scrolling.v1', values = new Map([[key, '{"hover":true}']]);
    const localStorage = { getItem: name => values.get(name) ?? null, setItem: (name, value) => values.set(name, value) };
    const h = await bootHoverScroll({ localStorage }), [first] = h.terminals;
    const select = h.elements.get('#hover-scroll-delay');
    assert.equal(h.elements.get('#hover-scroll-delay-row').hidden, false);
    assert.equal(select.value, '500', 'settings saved before the delay existed keep half a second');
    h.over(first.body);
    select.value = '1500'; select.onchange();
    h.rest();
    assert.equal(h.lit(first), false, 'the old delay no longer applies to a pointer already resting');
    h.delay = 1500; h.rest();
    assert.equal(h.lit(first), true);
    assert.deepEqual(JSON.parse(values.get(key)), { hover: true, delay: 1500 });
    select.value = '7'; select.onchange();
    assert.equal(select.value, '1500', 'only offered delays are accepted');
    h.elements.get('#hover-scroll-setting').click();
    assert.equal(select.disabled, true);
    const restarted = await boot(createWorkspace(), { platform: 'darwin', localStorage });
    assert.equal(restarted.elements.get('#hover-scroll-delay').value, '1500');
    values.set(key, '{"hover":true,"delay":"1000"}');
    const malformed = await boot(createWorkspace(), { platform: 'win32', localStorage });
    assert.equal(malformed.elements.get('#hover-scroll-delay').value, '500');
    assert.equal(malformed.elements.get('#hover-scroll-delay-row').hidden, true);
});

test('Option and the scroll toggle forward wheel reports only to programs that request them', async () => {
    const board = createWorkspace(); board.cards.push(createCard());
    const h = await bootSizedTerminals(board, { platform: 'darwin' }), wheel = canvasWheel(h);
    const session = vm.runInContext('sessions.get(workspace.cards[0].id)', h.context);
    const card = wheelSurface('.terminal-card', session.element);
    session.terminal.buffer = { active: { type: 'alternate' } };
    session.terminal.modes = { mouseTrackingMode: 'none' };
    const reports = [];
    card.addEventListener('wheel', event => {
        reports.push({ deltaY: event.deltaY, altKey: event.altKey });
        event.preventDefault(); event.stopPropagation();
    });
    vm.runInContext('setFocus(workspace.cards[0].id)', h.context);
    const before = json(h.context, 'workspace.camera');
    assert.equal(wheel({ target: card, deltaY: -7, altKey: true }).defaultPrevented, true);
    session.element.querySelector('.terminal-scroll-mode').click();
    assert.equal(wheel({ target: card, deltaY: 7, altKey: false }).defaultPrevented, true);
    assert.deepEqual(reports, [], 'xterm never turns this gesture into shell arrow keys');
    session.terminal.modes.mouseTrackingMode = 'vt200';
    wheel({ target: card, deltaY: -7, altKey: true });
    wheel({ target: card, deltaY: 7, altKey: false });
    session.terminal.buffer.active.type = 'normal';
    wheel({ target: card, deltaY: -9, altKey: true });
    assert.deepEqual(reports, [
        { deltaY: -7, altKey: false }, { deltaY: 7, altKey: false }, { deltaY: -9, altKey: false }
    ]);
    assert.deepEqual(json(h.context, 'workspace.camera'), before);
    assert.equal(h.elements.get('#viewport').classList.contains('focus-mode'), true);
});

test('Option scrolls the tmux history of a kept Mac terminal without forwarding wheel events', async () => {
    const board = createWorkspace(); board.cards.push(createCard());
    const h = await bootSizedTerminals(board, { platform: 'darwin' }), wheel = canvasWheel(h);
    const session = vm.runInContext('sessions.get(workspace.cards[0].id)', h.context);
    const card = wheelSurface('.terminal-card', session.element);
    session.kept = true;
    session.terminal.buffer = { active: { type: 'alternate' } };
    session.terminal.modes = { mouseTrackingMode: 'none' };
    vm.runInContext('setFocus(workspace.cards[0].id)', h.context);
    let nativeWheels = 0;
    card.addEventListener('wheel', () => { nativeWheels++; });
    wheel({ target: card, deltaY: -3, deltaMode: 1, altKey: true });
    wheel({ target: card, deltaY: -4, deltaMode: 1, altKey: true });
    await new Promise(resolve => setImmediate(resolve));
    const requests = h.calls.filter(call => call.action === 'scroll-output');
    assert.deepEqual(structuredClone(requests), [
        { action: 'scroll-output', payload: { id: board.cards[0].id, lines: -7 } }
    ]);
    assert.equal(nativeWheels, 0);
    assert.equal(h.elements.get('#viewport').classList.contains('focus-mode'), true);
});

test('tiny trackpad deltas accumulate, discard reversals and idle remainders, and ignore horizontal-only scroll', async () => {
    const h = await boot(createWorkspace()), wheel = canvasWheel(h);
    const before = json(h.context, 'workspace.camera');
    assert.equal(wheel({ deltaX: 80, deltaY: 0 }).defaultPrevented, false);
    assert.deepEqual(json(h.context, 'workspace.camera'), before);
    for (const deltaY of [-1, 1, -1, 1, -1, -1, -1]) wheel({ deltaY });
    assert.deepEqual(json(h.context, 'workspace.camera'), before);
    wheel({ deltaX: 2, deltaY: -1 });
    const zoomed = json(h.context, 'workspace.camera');
    assert.ok(Math.abs(zoomed.z - before.z * Math.exp(4 * .002)) < 1e-9);
    wheel({ deltaY: -3 });
    wheel({ deltaY: -1, timeStamp: 500 });
    assert.deepEqual(json(h.context, 'workspace.camera'), zoomed, 'an idle gap discards the old remainder');
    wheel({ deltaY: -3 });
    assert.ok(json(h.context, 'workspace.camera.z') > zoomed.z);
});

test('plain wheel normalizes line and page deltas before zooming', async () => {
    for (const [deltaMode, pixels] of [[1, 40], [2, 720]]) {
        const h = await boot(createWorkspace()), wheel = canvasWheel(h);
        vm.runInContext('workspace.camera.z = .5', h.context);
        wheel({ deltaY: -.1, deltaMode });
        assert.ok(Math.abs(json(h.context, 'workspace.camera.z') - .5 * Math.exp(.1 * pixels * .002)) < 1e-9);
    }
});

test('a Mac trackpad pans empty canvas on both axes without zooming, momentum and crossings included', async () => {
    const h = await boot(createWorkspace(), { platform: 'darwin' }), wheel = canvasWheel(h), card = wheelSurface('.terminal-card');
    let nativeWheels = 0;
    card.addEventListener('wheel', () => { nativeWheels++; });
    const before = json(h.context, 'workspace.camera');
    assert.equal(wheel({ deltaX: 0, deltaY: 3 }).defaultPrevented, true);
    wheel({ deltaX: -2, deltaY: 7 });
    // Momentum continues with decaying deltas while a terminal slides under the pointer.
    for (const deltaY of [12, 8, 5, 3, 2, 1]) assert.equal(wheel({ target: card, deltaY }).defaultPrevented, true);
    assert.equal(nativeWheels, 0, 'the terminal never receives the canvas pan');
    let camera = json(h.context, 'workspace.camera');
    assert.equal(camera.z, before.z, 'panning never zooms');
    assert.equal(camera.x, before.x + 2);
    assert.equal(camera.y, before.y - 41);
    // A horizontal-only gesture pans sideways.
    wheel({ deltaX: 30, deltaY: 0, timeStamp: 1000 });
    camera = json(h.context, 'workspace.camera');
    assert.deepEqual(camera, { ...before, x: before.x - 28, y: before.y - 41 });
    assert.equal(json(h.context, 'boardHistory.undo.length'), 0, 'panning adds no board history');
    // A mouse wheel still scrolls the terminal after the pan ends.
    assert.equal(wheel({ target: card, deltaY: 40, timeStamp: 2000 }).defaultPrevented, false);
    assert.equal(nativeWheels, 1);
    assert.deepEqual(json(h.context, 'workspace.camera'), camera);
});

test('a Mac trackpad pan can start over a terminal and continue onto empty canvas', async () => {
    const board = createWorkspace(); board.cards.push(createCard());
    const h = await bootSizedTerminals(board, { platform: 'darwin' }), wheel = canvasWheel(h);
    const card = wheelSurface('.terminal-card');
    vm.runInContext('sessions.get(workspace.cards[0].id).terminal.focus()', h.context);
    let nativeWheels = 0;
    card.addEventListener('wheel', () => { nativeWheels++; });
    const before = json(h.context, 'workspace.camera');
    assert.equal(wheel({ target: card, deltaY: 7 }).defaultPrevented, true);
    assert.equal(wheel({ deltaX: 3, deltaY: 40 }).defaultPrevented, true);
    assert.equal(nativeWheels, 0);
    assert.deepEqual(json(h.context, 'workspace.camera'), { ...before, x: before.x - 3, y: before.y - 47 });
});

test('a Mac trackpad pan can start on a bundle frame, whose tab strip keeps its own scrolling', async () => {
    const h = await boot(createWorkspace(), { platform: 'darwin' }), wheel = canvasWheel(h);
    const frame = wheelSurface('.bundle-frame'), strip = wheelSurface('.bundle-tab-strip');
    // The strip sits inside the frame, so both match.
    const own = strip.closest;
    strip.closest = selectors => own(selectors) || frame.closest(selectors);
    const before = json(h.context, 'workspace.camera');
    assert.equal(wheel({ target: frame, deltaY: 7 }).defaultPrevented, true);
    assert.equal(wheel({ deltaX: 3, deltaY: 40 }).defaultPrevented, true, 'the pan continues onto empty canvas');
    const panned = { ...before, x: before.x - 3, y: before.y - 47 };
    assert.deepEqual(json(h.context, 'workspace.camera'), panned);
    assert.equal(wheel({ target: strip, deltaX: 9, deltaY: 0, timeStamp: 1000 }).defaultPrevented, false);
    assert.equal(wheel({ target: frame, deltaY: 40, timeStamp: 2000 }).defaultPrevented, false, 'a mouse wheel does not pan or zoom');
    assert.deepEqual(json(h.context, 'workspace.camera'), panned);
});

test('a mouse wheel on a Mac keeps zooming empty canvas', async () => {
    for (const deltaY of [-4.000244140625, -40, -120]) {
        const h = await boot(createWorkspace(), { platform: 'darwin' }), wheel = canvasWheel(h);
        const before = json(h.context, 'workspace.camera');
        assert.equal(wheel({ deltaY }).defaultPrevented, true);
        const after = json(h.context, 'workspace.camera');
        assert.ok(Math.abs(after.z - before.z * Math.exp(-deltaY * .002)) < 1e-9, `deltaY ${deltaY} zooms`);
    }
    const lines = await boot(createWorkspace(), { platform: 'darwin' });
    const before = json(lines.context, 'workspace.camera.z');
    canvasWheel(lines)({ deltaY: -1, deltaMode: 1 });
    assert.ok(json(lines.context, 'workspace.camera.z') > before, 'line deltas zoom');
});

test('a Mac wheel gesture that turns sideways pans from then on', async () => {
    const h = await boot(createWorkspace(), { platform: 'darwin' }), wheel = canvasWheel(h);
    wheel({ deltaY: -4.5 });
    const zoomed = json(h.context, 'workspace.camera');
    assert.ok(zoomed.z > 1);
    wheel({ deltaX: 6, deltaY: -4.5 });
    wheel({ deltaY: -4.5 });
    assert.deepEqual(json(h.context, 'workspace.camera'), { ...zoomed, x: zoomed.x - 6, y: zoomed.y + 9 });
});

test('integer trackpad deltas still zoom outside macOS', async () => {
    const h = await boot(createWorkspace(), { platform: 'linux' }), wheel = canvasWheel(h);
    const before = json(h.context, 'workspace.camera');
    wheel({ deltaY: -7 });
    const after = json(h.context, 'workspace.camera');
    assert.ok(after.z > before.z);
    assert.equal(wheel({ deltaX: 30, deltaY: 0, timeStamp: 1000 }).defaultPrevented, false, 'horizontal-only scroll stays native');
    assert.deepEqual(json(h.context, 'workspace.camera'), after);
});

function pinch(h) {
    const viewport = h.elements.get('#viewport');
    return (type, values = {}) => {
        const event = { prevented: false, preventDefault() { this.prevented = true; }, ...values };
        for (const handler of viewport.listeners.get(type)) handler(event);
        return event;
    };
}
test('a Mac pinch zooms around the pointer anywhere on the canvas and never pans', async () => {
    const h = await boot(createWorkspace(), { platform: 'darwin' }), wheel = canvasWheel(h), gesture = pinch(h);
    const card = wheelSurface('.terminal-card');
    let nativeWheels = 0;
    card.addEventListener('wheel', () => { nativeWheels++; });
    const before = json(h.context, 'workspace.camera');
    assert.equal(gesture('gesturestart', { scale: 1, clientX: 600, clientY: 300, timeStamp: 0, target: card }).prevented, true);
    assert.equal(gesture('gesturechange', { scale: 1.2, clientX: 600, clientY: 300, timeStamp: 16, target: card }).prevented, true);
    // Two-finger movement during the pinch neither pans nor reaches the terminal under the pointer.
    assert.equal(wheel({ deltaX: 3, deltaY: 5, timeStamp: 20 }).defaultPrevented, true);
    assert.equal(wheel({ target: card, deltaY: 5, timeStamp: 24 }).defaultPrevented, true);
    gesture('gesturechange', { scale: 1.5, clientX: 600, clientY: 300, timeStamp: 32 });
    gesture('gestureend', { scale: 1.5, timeStamp: 48 });
    assert.equal(nativeWheels, 0);
    const zoomed = json(h.context, 'workspace.camera');
    assert.ok(Math.abs(zoomed.z - Math.min(1.5, before.z * 1.5)) < 1e-9);
    assert.ok(Math.abs((600 - before.x) / before.z - (600 - zoomed.x) / zoomed.z) < 1e-9, 'the point under the pointer stays put');
    assert.ok(Math.abs((300 - before.y) / before.z - (300 - zoomed.y) / zoomed.z) < 1e-9);
    // Scrolling that trails the pinch is consumed until it pauses; then two fingers pan again.
    assert.equal(wheel({ deltaY: 2, timeStamp: 150 }).defaultPrevented, true);
    assert.deepEqual(json(h.context, 'workspace.camera'), zoomed);
    wheel({ deltaY: 2, timeStamp: 400 });
    assert.deepEqual(json(h.context, 'workspace.camera'), { ...zoomed, y: zoomed.y - 2 });
    // Pinching out zooms out.
    gesture('gesturestart', { scale: 1, clientX: 600, clientY: 300, timeStamp: 1000 });
    gesture('gesturechange', { scale: .5, clientX: 600, clientY: 300, timeStamp: 1016 });
    gesture('gestureend', { scale: .5, timeStamp: 1032 });
    assert.ok(Math.abs(json(h.context, 'workspace.camera.z') - zoomed.z * .5) < 1e-9);
});

test('a pinch does not zoom in Focus mode or before initialization', async () => {
    const board = createWorkspace(); board.cards.push(createCard());
    const h = await bootSizedTerminals(board, { platform: 'darwin' });
    vm.runInContext('setFocus(workspace.cards[0].id)', h.context);
    const before = json(h.context, 'workspace.camera');
    for (const [type, scale] of [['gesturestart', 1], ['gesturechange', 1.4], ['gestureend', 1.4]]) {
        assert.equal(pinch(h)(type, { scale, clientX: 300, clientY: 300, timeStamp: 0 }).prevented, true, 'the page never magnifies');
    }
    assert.deepEqual(json(h.context, 'workspace.camera'), before);
    assert.equal(canvasWheel(h)({ target: wheelSurface('.terminal-card'), deltaY: 7, timeStamp: 20 }).defaultPrevented, true);
    assert.equal(h.elements.get('#viewport').classList.contains('focus-mode'), true);
    const loading = await boot(createWorkspace(), { initialized: false, platform: 'darwin' });
    const camera = json(loading.context, 'workspace?.camera ?? null');
    pinch(loading)('gesturestart', { scale: 1 }); pinch(loading)('gesturechange', { scale: 2 });
    assert.deepEqual(json(loading.context, 'workspace?.camera ?? null'), camera);
});

test('macOS guidance describes trackpad panning and pinch zoom', async () => {
    const mac = await boot(createWorkspace(), { platform: 'darwin' }), windows = await boot(createWorkspace());
    assert.equal(mac.elements.get('#footer-hint').textContent, 'Drag or two-finger scroll to explore · Pinch to zoom');
    assert.notEqual(windows.elements.get('#footer-hint').textContent, mac.elements.get('#footer-hint').textContent);
    windows.elements.get('#help').onclick();
    assert.match(windows.elements.get('#info-content').innerHTML, /two-finger scroll on a Mac trackpad.*Zoom at pointer on a Mac trackpad<\/span><kbd>Pinch/);
    assert.match(windows.elements.get('#info-content').innerHTML, /On a Mac trackpad, two-finger scrolling over empty canvas, a terminal card, or a bundle pans/);
});

test('a canvas gesture consumes crossings into terminals until 200 ms without input', async () => {
    const h = await boot(createWorkspace()), wheel = canvasWheel(h), target = wheelSurface('.terminal-card');
    let nativeWheels = 0;
    target.addEventListener('wheel', () => { nativeWheels++; });
    wheel({ timeStamp: 0 });
    const zoomed = json(h.context, 'workspace.camera');
    for (const timeStamp of [100, 299, 498]) {
        assert.equal(wheel({ target, timeStamp }).defaultPrevented, true);
        assert.equal(nativeWheels, 0);
        assert.deepEqual(json(h.context, 'workspace.camera'), zoomed);
    }
    assert.equal(wheel({ target, timeStamp: 698 }).defaultPrevented, false);
    assert.equal(nativeWheels, 1);
});

for (const surface of ['.terminal-card', '.canvas-item', '.minimap']) {
    test(`a gesture starting on ${surface} cannot become canvas zoom or scroll another terminal`, async () => {
        const h = await boot(createWorkspace()), wheel = canvasWheel(h), root = new Element();
        const target = wheelSurface(surface, root), sibling = wheelSurface(surface, root), other = wheelSurface('.terminal-card');
        let nativeWheels = 0;
        for (const node of [target, sibling, other]) node.addEventListener('wheel', event => { nativeWheels++; event.stopPropagation(); });
        const before = json(h.context, 'workspace.camera');
        assert.equal(wheel({ target, timeStamp: 0 }).defaultPrevented, false);
        assert.equal(wheel({ target: sibling, timeStamp: 50 }).defaultPrevented, false, 'children share a destination');
        assert.equal(nativeWheels, 2);
        assert.equal(wheel({ timeStamp: 100 }).defaultPrevented, true);
        assert.equal(wheel({ target: other, timeStamp: 150 }).defaultPrevented, true);
        assert.equal(nativeWheels, 2);
        assert.deepEqual(json(h.context, 'workspace.camera'), before);
        assert.equal(wheel({ timeStamp: 350 }).defaultPrevented, true);
        assert.ok(json(h.context, 'workspace.camera.z') > before.z, 'the new gesture can zoom');
    });
}

test('blur and modifier wheel clear plain gesture ownership without changing Ctrl/Cmd behavior', async () => {
    const board = createWorkspace(); board.cards.push(createCard());
    const h = await bootSizedTerminals(board), wheel = canvasWheel(h);
    const card = vm.runInContext('sessions.get(workspace.cards[0].id).element', h.context);
    const target = wheelSurface('.terminal-card', card);
    vm.runInContext('select(workspace.cards[0].id)', h.context);
    wheel();
    assert.equal(wheel({ target }).defaultPrevented, true);
    h.window.dispatch('blur');
    assert.equal(wheel({ target }).defaultPrevented, false);
    assert.equal(wheel().defaultPrevented, true, 'native gesture is still locked');
    const before = json(h.context, 'workspace.camera');
    wheel({ target, ctrlKey: true });
    assert.equal(h.size(board.cards[0].id)[0], 13, 'Ctrl still scales selected terminal text');
    assert.deepEqual(json(h.context, 'workspace.camera'), before);
    wheel({ metaKey: true });
    assert.ok(json(h.context, 'workspace.camera.z') > before.z, 'Cmd still zooms elsewhere');
    assert.equal(wheel({ target }).defaultPrevented, false, 'plain input starts a new gesture after modifiers');
});

test('Ctrl/Cmd + wheel over the selected terminal scales its text one pixel per notch and resizes its PTY', async () => {
    const board = createWorkspace(); board.cards.push(createCard(), createCard());
    const [first, second] = board.cards.map(card => card.id);
    const { context, wheel, size, resizes } = await bootSizedTerminals(board);
    vm.runInContext(`select(${JSON.stringify(first)})`, context);
    const camera = () => json(context, 'workspace.camera');
    const before = camera();
    assert.deepEqual(size(first), [null, 12]);
    assert.equal(wheel({ target: overCard(first) }), true);
    assert.deepEqual(size(first), [13, 13]);
    assert.deepEqual(resizes.at(-1), [first, Math.floor(600 / (13 * .6)), Math.floor(400 / (13 * 1.3))], 'the PTY gets the refitted grid');
    assert.deepEqual(camera(), before, 'scaling text leaves the canvas camera alone');
    wheel({ target: overCard(first), metaKey: true, ctrlKey: false, deltaY: 300 });
    assert.deepEqual(size(first), [10, 10], 'Cmd + wheel works too, and scrolling down shrinks the text');
    // Trackpad pinches send small deltas; they add up to a step, and a change of direction drops the remainder.
    for (const deltaY of [-40, -40]) wheel({ target: overCard(first), deltaY });
    assert.deepEqual(size(first), [10, 10]);
    wheel({ target: overCard(first), deltaY: -40 });
    assert.deepEqual(size(first), [11, 11]);
    wheel({ target: overCard(first), deltaY: 90 });
    assert.deepEqual(size(first), [11, 11], 'the -20 carried over is dropped, not added to 90');
    wheel({ target: overCard(first), deltaY: -1, deltaMode: 1 });
    assert.deepEqual(size(first), [11, 11]);
    wheel({ target: overCard(first), deltaY: -3, deltaMode: 1 });
    assert.deepEqual(size(first), [null, 12], 'line-mode deltas count as pixels');
    assert.equal(json(context, `'fontSize' in workspace.cards[0]`), false, 'the default size is left out of the card');
    wheel({ target: overCard(first), deltaY: -5000 });
    assert.deepEqual(size(first), [32, 32]);
    wheel({ target: overCard(first), deltaY: 9000 });
    assert.deepEqual(size(first), [8, 8]);
    assert.deepEqual(size(second), [null, 12], 'other terminals keep their size');
    assert.deepEqual(camera(), before);
    // Over an unselected terminal, or without Ctrl/Cmd, the wheel keeps its canvas and scrolling behavior.
    assert.equal(wheel({ target: overCard(second) }), true);
    assert.deepEqual(size(second), [null, 12]);
    assert.ok(camera().z > before.z, 'Ctrl + wheel over an unselected terminal zooms the canvas');
    const zoomed = camera();
    assert.equal(wheel({ target: overCard(first), ctrlKey: false }), false);
    assert.deepEqual([size(first), camera()], [[8, 8], zoomed]);
});

test('Ctrl/Cmd + wheel scales the focused terminal anywhere in Focus mode, but never a terminal that is not showing output', async () => {
    const board = createWorkspace(); board.cards.push(createCard(), createCard());
    const [first, second] = board.cards.map(card => card.id);
    const { context, wheel, size } = await bootSizedTerminals(board);
    vm.runInContext(`setFocus(${JSON.stringify(first)})`, context);
    const before = json(context, 'workspace.camera');
    assert.equal(wheel({ target: { closest: () => null } }), true, 'the margin around the focused card counts too');
    assert.deepEqual(size(first), [13, 13]);
    wheel({ target: overCard(second) });
    assert.deepEqual([size(first), size(second)], [[14, 14], [null, 12]]);
    assert.deepEqual(json(context, 'workspace.camera'), before);
    // A card still showing its Start placeholder has nothing to scale: the canvas zooms instead.
    vm.runInContext(`setFocus(null); select(${JSON.stringify(second)}); sessions.get(${JSON.stringify(second)}).placeholder.hidden = false`, context);
    wheel({ target: overCard(second) });
    assert.deepEqual(size(second), [null, 12]);
    assert.ok(json(context, 'workspace.camera.z') > before.z);
    vm.runInContext(`setFocus(${JSON.stringify(second)})`, context);
    const focusedCamera = json(context, 'workspace.camera');
    wheel({ target: overCard(second) });
    assert.deepEqual([size(second), json(context, 'workspace.camera')], [[null, 12], focusedCamera]);
});

test('Ctrl/Cmd+0 resets terminal text size while Ctrl+- and Ctrl+= still reach the shell', async () => {
    const board = createWorkspace(); board.cards.push({ ...createCard(), fontSize: 18 }, createCard());
    const { context, size, resizes } = await bootSizedTerminals(board);
    const [first, second] = board.cards.map(card => card.id);
    assert.deepEqual([size(first), size(second)], [[18, 18], [null, 12]], 'a saved size is restored when the card mounts');
    const terminal = vm.runInContext(`sessions.get(${JSON.stringify(first)}).terminal`, context);
    for (const key of ['-', '=', '_', '+']) assert.equal(shortcut(terminal, key).allowTerminal, true, `Ctrl+${key} goes to the shell`);
    assert.equal(shortcut(terminal, ')', { shiftKey: true, code: 'Digit0' }).allowTerminal, true);
    assert.equal(shortcut(terminal, '0', { altKey: true }).allowTerminal, true);
    assert.deepEqual(size(first), [18, 18]);
    const reset = shortcut(terminal, '0');
    assert.deepEqual([reset.allowTerminal, reset.event.prevented, reset.event.stopped], [false, true, true]);
    assert.deepEqual(size(first), [null, 12]);
    assert.deepEqual(resizes.at(-1), [first, 83, 25]);
    for (const type of ['keypress', 'keyup']) assert.equal(shortcut(terminal, '0', { type }).allowTerminal, false);
    vm.runInContext(`setTerminalFontSize(workspace.cards[0], 20)`, context);
    assert.equal(shortcut(terminal, 'à', { code: 'Digit0' }).allowTerminal, false, 'layouts without a plain 0 key use its position');
    vm.runInContext(`setTerminalFontSize(workspace.cards[0], 20)`, context);
    // Without NumLock the Numpad0 key is Insert, and Ctrl+Insert is a terminal shortcut of its own.
    assert.equal(shortcut(terminal, 'Insert', { code: 'Numpad0' }).allowTerminal, true, 'Ctrl+Insert goes to the shell');
    assert.deepEqual(size(first), [20, 20]);
    assert.equal(shortcut(terminal, '0', { ctrlKey: false, metaKey: true, code: 'Numpad0' }).allowTerminal, false);
    assert.deepEqual(size(first), [null, 12]);
});

test('Duplicate keeps appearance and automatic titles through folder review, then resets launch defaults', async () => {
    const board = createWorkspace(); board.cards.push({ ...createCard(), fontSize: 20, color: 'red', theme: 'paper' }, createCard());
    const { context, bridge, calls, elements } = await boot(board);
    vm.runInContext('start = async card => invoke("start", { card })', context);
    let review = false;
    bridge.invoke = async (action, payload) => {
        calls.push({ action, payload });
        if (action === 'duplicate-directory') return review ? { cwd: 'D:\\review', warning: 'Review folder.' } : { cwd: 'D:\\current' };
        if (action === 'create-card') return { card: createCard(payload) };
        return { ok: true };
    };
    await vm.runInContext('duplicateTerminal(workspace.cards[0])', context);
    await vm.runInContext('duplicateTerminal(workspace.cards[1])', context);
    assert.deepEqual(json(context, 'workspace.cards.map(card => card.fontSize ?? null)'), [20, null, 20, null]);
    assert.deepEqual(json(context, 'workspace.cards.map(card => [card.color ?? null, card.theme ?? null])'), [['red', 'paper'], [null, null], ['red', 'paper'], [null, null]]);
    assert.deepEqual(calls.filter(c => c.action === 'create-card').map(c => c.payload.titleMode), ['automatic', 'automatic']);
    assert.equal(calls.filter(c => c.action === 'start')[0].payload.card.fontSize, 20, 'the host receives the size with the card');
    review = true;
    await vm.runInContext('duplicateTerminal(workspace.cards[0])', context);
    assert.equal(elements.get('#launch-dialog').open, true);
    elements.get('#terminal-title').value = 'Review this task'; elements.get('#terminal-title').oninput();
    elements.get('#profile').onchange();
    assert.equal(elements.get('#terminal-title').value, 'Review this task', 'profile changes preserve a typed name');
    elements.get('#launch-form').onsubmit({ preventDefault() {} }); await flush(); await flush();
    assert.deepEqual(json(context, 'workspace.cards.map(card => card.fontSize ?? null)'), [20, null, 20, null, 20]);
    assert.deepEqual(json(context, '[workspace.cards.at(-1).color, workspace.cards.at(-1).theme]'), ['red', 'paper']);
    assert.deepEqual(json(context, '[workspace.cards.at(-1).title, workspace.cards.at(-1).titleMode]'), ['Review this task', 'manual']);
    // An ordinary New terminal dialog afterwards starts at the default.
    vm.runInContext('openLaunch()', context);
    elements.get('#launch-form').onsubmit({ preventDefault() {} }); await flush(); await flush();
    assert.equal(json(context, 'workspace.cards.at(-1).fontSize ?? null'), null);
    assert.deepEqual(json(context, '[workspace.cards.at(-1).color ?? null, workspace.cards.at(-1).theme ?? null]'), [null, null]);
    assert.equal(json(context, 'workspace.cards.at(-1).titleMode'), 'automatic');
});

test('pending paste cannot write to a stopped or disposed terminal and clipboard errors are shown', async () => {
    for (const state of ['exited', 'disposed', 'running']) {
        const workspace = createWorkspace(); workspace.cards.push(createCard());
        let complete;
        const { context, elements } = await boot(workspace, { terminals: true,
            readClipboard: () => new Promise(resolve => { complete = resolve; }) });
        vm.runInContext("sessions.get(workspace.cards[0].id).status = 'running'", context);
        const terminal = vm.runInContext('sessions.get(workspace.cards[0].id).terminal', context);
        shortcut(terminal, 'v');
        await flush();
        if (state === 'disposed') vm.runInContext('dispose(workspace.cards[0].id)', context);
        else vm.runInContext(`sessions.get(workspace.cards[0].id).status = '${state}'`, context);
        complete(state === 'running' ? { error: 'Paste exceeds 1 MB.' } : { text: 'too late' });
        await flush();
        assert.deepEqual(terminal.pasted, []);
        if (state === 'running') assert.equal(elements.get('#toast').textContent, 'Paste exceeds 1 MB.');
        else assert.equal(elements.get('#toast').hidden, true);
    }
});

test('clipboard shortcuts outside terminals leave native text editing and canvas handling alone', async () => {
    const { document, elements, calls } = await boot(createWorkspace(), { terminals: true });
    for (const target of [elements.get('#search'), elements.get('#workspace-name'), elements.get('#viewport'), new Element()]) {
        for (const key of ['c', 'v']) {
            for (const shiftKey of [false, true]) {
                let prevented = false;
                document.dispatch('keydown', { target, key, ctrlKey: true, shiftKey, preventDefault() { prevented = true; } });
                assert.equal(prevented, false);
            }
        }
    }
    await flush();
    assert.equal(calls.some(c => c.action.startsWith('clipboard-')), false);
});

test('Ctrl+S belongs to the terminal and never saves the workspace', async () => {
    const workspace = createWorkspace(); workspace.cards.push(createCard());
    const { context, calls, document, elements } = await boot(workspace, { terminals: true });
    const terminal = vm.runInContext('sessions.get(workspace.cards[0].id).terminal', context);
    // Claude Code sends a queued message at once on Ctrl+X Ctrl+S, so both keys must reach it.
    for (const key of ['x', 's']) {
        const { allowTerminal, event } = shortcut(terminal, key);
        assert.equal(allowTerminal, true);
        assert.equal(event.prevented, false);
    }
    document.dispatch('keydown', { target: elements.get('#viewport'), key: 's', ctrlKey: true, preventDefault() {} });
    await flush();
    assert.equal(calls.some(c => c.action === 'save'), false);
});

test('Ctrl+O reaches the program in a terminal and opens a workspace elsewhere', async () => {
    const workspace = createWorkspace(); workspace.cards.push(createCard());
    const { context, document, elements } = await boot(workspace, { terminals: true });
    const terminal = vm.runInContext('sessions.get(workspace.cards[0].id).terminal', context);
    let opened = 0;
    elements.get('#open-workspace').click = () => opened++;
    const press = target => {
        let prevented = false;
        document.dispatch('keydown', { target, key: 'o', ctrlKey: true, preventDefault() { prevented = true; } });
        return prevented;
    };
    assert.equal(shortcut(terminal, 'o').allowTerminal, true);
    assert.equal(press(canvasTarget('.xterm')), false);
    assert.equal(opened, 0);
    assert.equal(press(elements.get('#viewport')), true);
    assert.equal(opened, 1);
});

test('live directory events update only the corresponding display and preserve launch folders', async () => {
    const board = createWorkspace();
    board.cards.push(createCard({ cwd: 'C:\\Launch one' }), createCard({ cwd: 'C:\\Launch two' }));
    const { elements, context, bridge } = await boot(board);
    const [first, second] = elements.get('#world').children;
    bridge.event({ type: 'cwd', id: board.cards[1].id, cwd: 'D:\\New folder\\子' });
    assert.equal(second.querySelector('.card-directory span').textContent, 'D:\\New folder\\子');
    assert.equal(second.querySelector('.card-directory').title, 'D:\\New folder\\子');
    assert.equal(first.querySelector('.card-directory span').textContent, board.cards[0].cwd);
    assert.equal(vm.runInContext('workspace.cards[1].cwd', context), board.cards[1].cwd);
    bridge.event({ type: 'cwd', id: board.cards[1].id, cwd: null });
    assert.equal(second.querySelector('.card-directory span').textContent, 'Current directory unavailable');
    bridge.event({ type: 'cwd', id: 'removed', cwd: '/ignored' });
});

test('restarting clears the previous live directory and still sends the configured launch folder', async () => {
    const board = createWorkspace(); board.cards.push(createCard({ cwd: 'C:\\Launch folder' }));
    const { context, bridge, elements, calls } = await boot(board);
    bridge.event({ type: 'cwd', id: board.cards[0].id, cwd: 'D:\\Previous live folder' });
    vm.runInContext(`const s = sessions.get(workspace.cards[0].id);
        s.status = 'exited'; s.terminal = { reset() {}, focus() {}, cols: 80, rows: 24 };`, context);
    await vm.runInContext('start(workspace.cards[0])', context);
    assert.equal(calls.find(c => c.action === 'start').payload.card.cwd, board.cards[0].cwd);
    assert.equal(elements.get('#world').children[0].querySelector('.card-directory span').textContent, 'Current directory unavailable');
    bridge.event({ type: 'cwd', id: board.cards[0].id, cwd: board.cards[0].cwd });
    assert.equal(elements.get('#world').children[0].querySelector('.card-directory span').textContent, board.cards[0].cwd);
});

test('startup cursor replies reach the PTY before the start response without accepting early typing', async () => {
    const board = createWorkspace(), card = createCard(); board.cards.push(card);
    let finishStart;
    const pendingStart = new Promise(resolve => { finishStart = resolve; });
    const { context, bridge } = await boot(board, { terminals: true,
        respond: action => action === 'start' ? pendingStart : undefined });
    const terminal = vm.runInContext('sessions.get(workspace.cards[0].id).terminal', context);
    terminal.cols = 80; terminal.rows = 24; terminal.write = (_data, done) => done();
    const sent = []; bridge.input = (id, data) => sent.push({ id, data });
    const starting = vm.runInContext('start(workspace.cards[0])', context); await flush();
    terminal.dataHandler('early typing\r');
    terminal.dataHandler('\x1b[1;1R'); // No query has arrived yet.
    bridge.event({ type: 'data', id: card.id, data: '\x1b[6' });
    bridge.event({ type: 'data', id: card.id, data: 'n' });
    terminal.dataHandler('still early\r');
    terminal.dataHandler('\x1b[1;1R');
    terminal.dataHandler('\x1b[1;1R'); // The one query must not authorize another reply.
    assert.deepEqual(sent, [{ id: card.id, data: '\x1b[1;1R' }]);
    finishStart({ cwd: card.cwd }); await starting;
    terminal.dataHandler('ready typing\r');
    assert.deepEqual(sent.at(-1), { id: card.id, data: 'ready typing\r' });
});

test('kept terminals hear focus out only while the app itself still has focus', async () => {
    const board = createWorkspace(), kept = createCard(), plain = createCard(); board.cards.push(kept, plain);
    const { context, bridge, document } = await boot(board, { terminals: true,
        respond: (action, payload) => action === 'start' ? { cwd: payload.card.cwd, kept: payload.card.id === kept.id } : undefined });
    const timers = [];
    context.setTimeout = callback => timers.push(callback);
    let appFocused = true; document.hasFocus = () => appFocused;
    const terminal = id => vm.runInContext(`sessions.get(${JSON.stringify(id)}).terminal`, context);
    for (const card of [kept, plain]) { terminal(card.id).write = (_data, done) => done(); context.card = card; await vm.runInContext('start(anyCard(card.id))', context); }
    const sent = []; bridge.input = (id, data) => sent.push({ id, data });
    const runTimers = () => { while (timers.length) timers.shift()(); };

    appFocused = false; // Another app took focus; the browser blurs the terminal and reports focus out.
    terminal(kept.id).dataHandler('\x1b[O');
    terminal(plain.id).dataHandler('\x1b[O');
    runTimers();
    assert.deepEqual(sent, [{ id: plain.id, data: '\x1b[O' }], 'only the plain terminal is told the app lost focus');

    appFocused = true; sent.length = 0; // Back in the app; focus moved to another card.
    terminal(kept.id).dataHandler('\x1b[I');
    terminal(kept.id).dataHandler('\x1b[O');
    assert.deepEqual(sent, [{ id: kept.id, data: '\x1b[I' }], 'focus out waits a task for the window to settle');
    runTimers();
    assert.deepEqual(sent.at(-1), { id: kept.id, data: '\x1b[O' }, 'moving within the app still reports focus out');

    sent.length = 0;
    terminal(kept.id).dataHandler('\x1b[O');
    vm.runInContext(`setStatus(anyCard(${JSON.stringify(kept.id)}), 'exited')`, context);
    runTimers();
    assert.deepEqual(sent, [], 'a deferred report never reaches a terminal that has ended');
});

test('terminal web hyperlinks open only on a trusted primary click, without confirmation', async () => {
    let options;
    const terminal = {
        loadAddon() {}, open() {}, onData() {}, onResize() {}, attachCustomKeyEventHandler() {}, registerLinkProvider() {}
    };
    const workspace = createWorkspace();
    workspace.cards.push(createCard());
    const { calls, elements } = await boot(workspace, {
        Terminal: function (value) { options = value; return terminal; },
        FitAddon: { FitAddon: class {} },
        confirm() { assert.fail('Hyperlinks must not ask for confirmation.'); },
        open() { assert.fail('Hyperlinks must use the validated desktop bridge.'); }
    });
    assert.equal(elements.get('#toast').hidden, true, elements.get('#toast').textContent);
    assert.ok(options.linkHandler);
    assert.equal(options.linkHandler.allowNonHttpProtocols, true);
    const opened = () => calls.filter(call => call.action === 'open-link');
    assert.equal(opened().length, 0, 'restoring and rendering a terminal never opens a link');
    const uri = 'https://github.com/yutigi/TerminalCanvas';
    const click = { isTrusted: true, button: 0, preventDefault() {} };
    options.linkHandler.activate({ ...click, isTrusted: false }, uri);
    options.linkHandler.activate({ ...click, button: 1 }, uri);
    options.linkHandler.activate(click, 'javascript:alert(1)');
    options.linkHandler.activate(click, 'data:image/png;base64,AQID');
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(opened().length, 0, 'synthetic and non-primary clicks never open a link');
    let prevented = false;
    options.linkHandler.activate({ ...click, preventDefault() { prevented = true; } }, uri);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(prevented, true);
    assert.deepEqual(opened(), [{ action: 'open-link', payload: uri }]);
});

test('a click opens a plain web address, while selecting it or redrawing it does not', async t => {
    const url = 'https://github.com/yutigi/TerminalCanvas/pull/117';
    const { Terminal } = require('@xterm/xterm');
    for (const remote of [false, true]) {
        const board = createWorkspace(), card = createCard(), windows = [];
        board.cards.push(card);
        const bufferTerminal = new Terminal({ cols: 80, rows: 24 });
        t.after(() => bufferTerminal.dispose());
        await new Promise(resolve => bufferTerminal.write(`PR: ${url}`, resolve));
        const { calls, context } = await boot(board, { terminals: true, remote, open: (...args) => windows.push(args) });
        context.URL = URL;
        const { terminal, element } = vm.runInContext(`(() => { const s = sessions.get(${JSON.stringify(card.id)}); return { terminal: s.terminal, element: s.element }; })()`, context);
        terminal.buffer = bufferTerminal.buffer;
        terminal.modes = { mouseTrackingMode: 'any' };
        const opened = () => remote ? windows.map(([href]) => href) : calls.filter(call => call.action === 'open-link').map(call => call.payload);
        let link;
        terminal.linkProvider.provideLinks(1, links => { assert.equal(links.length, 1); [link] = links; });
        assert.equal(link.text, url);
        const event = { isTrusted: true, button: 0, detail: 1, clientX: 40, clientY: 36, preventDefault() {} };
        const press = clientX => element.dispatch('mousedown', { ...event, clientX });
        press(40);
        link.activate({ ...event, isTrusted: false });
        link.activate({ ...event, button: 1 });
        link.activate({ ...event, detail: 2 });
        link.activate({ ...event, ctrlKey: true });
        terminal.selection = 'selected'; link.activate(event); terminal.selection = '';
        press(90); link.activate(event);
        await flush();
        assert.deepEqual(opened(), []);
        press(41); link.activate(event);
        await flush();
        assert.deepEqual(opened(), [url]);
        await new Promise(resolve => bufferTerminal.write('\r\x1b[2KReplaced', resolve));
        link.activate(event);
        await flush();
        assert.deepEqual(opened(), [url]);
    }
});

test('a plain click previews Claude image links and Codex paths inside the terminal by default', async () => {
    for (const platform of ['darwin', 'win32']) {
        const board = createWorkspace(), card = createCard();
        board.cards.push(card);
        const codexPath = platform === 'darwin' ? '/tmp/generated/chart.png' : 'C:\\project\\chart.png';
        const imageLink = 'file:///tmp/screenshot.png';
        const { Terminal } = require('@xterm/xterm');
        const bufferTerminal = new Terminal({ cols: 80, rows: 24 });
        await new Promise(resolve => bufferTerminal.write(`Saved ${codexPath}`, resolve));
        const { context, elements, calls } = await boot(board, {
            platform, terminals: true,
            respond: (action, payload) => action === 'open-link' && (payload.imagePath === imageLink
                ? { image: 'data:image/png;base64,AQID' } : { error: 'Image file not found.' })
        });
        const terminal = vm.runInContext(`sessions.get(${JSON.stringify(card.id)}).terminal`, context);
        terminal.buffer = bufferTerminal.buffer;
        const preview = elements.get('#terminal-image-preview');
        preview.offsetWidth = 224; preview.offsetHeight = 160;
        const image = elements.get('#terminal-image'); image.decode = async () => {};
        const dialog = elements.get('#terminal-image-dialog');
        let restored = 0;
        terminal.focus = () => restored++;
        const event = { isTrusted: true, button: 0, clientX: 40, clientY: 36, preventDefault() {} };
        const modifier = platform === 'darwin' ? { metaKey: true } : { ctrlKey: true };
        const { activate } = terminal.options.linkHandler;
        const opened = () => calls.filter(call => call.action === 'open-link');
        activate({ ...event, ...modifier }, imageLink);
        activate({ ...event, isTrusted: false }, imageLink);
        terminal.selection = 'selected text';
        activate(event, imageLink);
        terminal.selection = '';
        assert.equal(opened().length, 0);
        activate(event, imageLink);
        await flush();
        assert.equal(opened().at(-1).payload.imagePath, imageLink);
        assert.equal(opened().at(-1).payload.id, card.id);
        assert.equal(preview.hidden, false);
        assert.equal(preview.style.top, '44px');
        assert.equal(image.hidden, false);
        assert.ok(!dialog.open);
        elements.get('#terminal-image-enlarge').click();
        assert.equal(dialog.open, true);
        assert.equal(preview.hidden, true);
        assert.equal(opened().length, 1, 'enlarging reuses the loaded image');
        dialog.close();
        assert.equal(image.hidden, true);
        assert.equal(restored, 1);

        vm.runInContext(`focused = ${JSON.stringify(card.id)}; renderFocus()`, context);
        terminal.linkProvider.provideLinks(1, ([link]) => link.activate(event));
        await flush();
        assert.equal(opened().at(-1).payload.imagePath, codexPath);
        assert.equal(elements.get('#terminal-image-status').textContent, 'Image file not found.');
        assert.equal(preview.hidden, false);
        assert.equal(image.hidden, true);
        assert.equal(vm.runInContext('focused', context), card.id);
        preview.dispatch('keydown', { key: 'Escape' });
        assert.equal(preview.hidden, true);
        assert.equal(restored, 2);
        let outdated;
        terminal.linkProvider.provideLinks(1, ([link]) => { outdated = link; });
        await new Promise(resolve => bufferTerminal.write('\r\x1b[2KReplaced terminal row', resolve));
        outdated.activate(event);
        assert.equal(opened().length, 2, 'A cached link cannot open after its text has been redrawn');
        bufferTerminal.dispose();
    }
});

test('Settings can require a modifier for image paths and remembers the gesture on restart', async () => {
    const values = new Map(), key = 'terminal-canvas.image-click.v1';
    const localStorage = { getItem: name => values.get(name) ?? null, setItem: (name, value) => values.set(name, value) };
    const board = createWorkspace(), card = createCard();
    board.cards.push(card);
    const profile = { platform: 'darwin', terminals: true, localStorage };
    const { elements, context, calls } = await boot(board, profile);
    const setting = elements.get('#terminal-image-click-setting'), state = elements.get('#terminal-image-click-state');
    const terminal = vm.runInContext(`sessions.get(${JSON.stringify(card.id)}).terminal`, context);
    const path = 'file:///tmp/chart.png', event = { isTrusted: true, button: 0, clientX: 40, clientY: 36, preventDefault() {} };
    const activate = terminal.options.linkHandler.activate;
    const opened = () => calls.filter(call => call.action === 'open-link');
    assert.equal(setting.hidden, false);
    assert.equal(setting.getAttribute('aria-checked'), 'true');
    assert.equal(state.textContent, 'Click');
    setting.click();
    assert.equal(setting.getAttribute('aria-checked'), 'false');
    assert.equal(state.textContent, 'Cmd+click');
    assert.equal(values.get(key), 'modifier');
    activate(event, path);
    activate({ ...event, metaKey: true, isTrusted: false }, path);
    activate({ ...event, metaKey: true, shiftKey: true }, path);
    activate({ ...event, metaKey: true, button: 1 }, path);
    terminal.selection = 'selected';
    activate({ ...event, metaKey: true }, path);
    terminal.selection = '';
    assert.equal(opened().length, 0);
    activate({ ...event, metaKey: true }, path);
    assert.equal(opened().length, 1);
    elements.get('#terminal-image-close').click();

    const restarted = await boot(board, profile);
    const restartedSetting = restarted.elements.get('#terminal-image-click-setting');
    assert.equal(restartedSetting.getAttribute('aria-checked'), 'false');
    const windows = await boot(board, { ...profile, platform: 'win32' });
    assert.equal(windows.elements.get('#terminal-image-click-state').textContent, 'Ctrl+click');
    restartedSetting.click();
    assert.equal(restartedSetting.getAttribute('aria-checked'), 'true');
    assert.equal(values.get(key), 'click');
});

test('terminal preview shortcuts default to on and remember when hidden', async () => {
    const values = new Map();
    const localStorage = { getItem: key => values.get(key), setItem: (key, value) => values.set(key, value) };
    const setting = async () => (await boot(createWorkspace(), { localStorage })).elements.get('#terminal-image-auto-setting');
    const button = await setting();
    assert.equal(button.hidden, false);
    assert.equal(button.getAttribute('aria-checked'), 'true');
    button.click();
    assert.equal((await setting()).getAttribute('aria-checked'), 'false');
});

// Shows `output` in a visible terminal. `tick` runs the gallery's pending timers once.
async function bootGallery(t, output, { prefs = {}, respond }) {
    const { Terminal } = require('@xterm/xterm');
    const sample = new Terminal({ cols: 80, rows: 24 });
    t.after(() => sample.dispose());
    await new Promise(resolve => sample.write(output, resolve));
    const board = createWorkspace(), card = createCard();
    board.cards.push(card);
    const values = new Map([['terminal-canvas.previews.v1', JSON.stringify(prefs)]]);
    const localStorage = { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) };
    const booted = await boot(board, { terminals: true, localStorage, respond });
    const { calls, context } = booted;
    let timers = [];
    Object.assign(context, {
        URL, instance: sample, screen: new Element(),
        IntersectionObserver: class {
            constructor(callback) { this.callback = callback; }
            observe() { this.callback([{ isIntersecting: true }]); }
        },
        setTimeout(callback, delay) { timers.push({ callback, delay }); return timers.length; }
    });
    vm.runInContext(`
        const session = sessions.values().next().value;
        Object.assign(session.terminal, { buffer: instance.buffer, element: screen, _core: instance._core, onRender() {}, onScroll() {} });
        session.placeholder.hidden = true;
        // Decoding needs a browser; the E2E test covers the real one.
        previews.thumbnail = async data => { if (data === 'damaged') throw new Error('decode'); return Object.assign(document.createElement('canvas'), { data }); };
        session.gallery = terminalGallery(session);
    `, context);
    const tick = async () => {
        const due = timers; timers = [];
        for (const { callback } of due) callback();
        await flush();
        return due.map(({ delay }) => delay);
    };
    await tick();
    return {
        ...booted, card, values, tick,
        tiles: () => context.screen.querySelector('.xterm-screen').children[0].children.slice(0, -1),
        previewCalls: () => JSON.parse(JSON.stringify(calls.filter(call => call.action === 'open-link').map(call => call.payload)))
    };
}

test('visible local images load thumbnails on their own, while other files and the web wait for a click', async t => {
    const local = 'file:///D:/out/a%20chart.png', url = 'https://example.com/screenshot.png';
    const { card, tiles, previewCalls, elements } = await bootGallery(t,
        `\x1b]8;;${local}\x07Generated image\x1b]8;;\x07\r\nnotes.md\r\n${url}`,
        { prefs: { internet: true }, respond: action => action === 'open-link' && { image: 'loaded' } });
    assert.equal(elements.get('#preview-thumbnails').checked, true);
    assert.deepEqual(previewCalls(), [{ id: card.id, imagePath: local, automatic: true }]);
    const [image, notes, web] = tiles();
    assert.deepEqual([image, notes, web].map(tile => tile.getAttribute('aria-label')),
        ['Preview a chart.png', 'Preview notes.md', 'Preview screenshot.png']);
    assert.equal(image.children[0].data, 'loaded');
    assert.equal(image.children[1].textContent, 'a chart.png');
    for (const tile of [notes, web]) assert.equal(tile.children.length, 1, 'a file that needs a click keeps its icon and name');
});

test('a thumbnail that is not ready retries a few times and keeps its icon', async t => {
    let image;
    const { tiles, previewCalls, tick } = await bootGallery(t, 'Saving late.png', {
        respond: action => action === 'open-link' && (image ? { image } : { error: 'Image file not found.' })
    });
    assert.equal(tiles()[0].children.length, 1);
    image = 'damaged';
    assert.deepEqual(await tick(), [1200]);
    assert.equal(tiles()[0].children.length, 1);
    image = 'complete';
    assert.deepEqual(await tick(), [5000]);
    assert.equal(tiles()[0].children[0].data, 'complete');
    assert.equal(previewCalls().length, 3);
    assert.deepEqual(await tick(), [], 'nothing polls after the image loads');

    const missing = await bootGallery(t, 'Saving never.png', { respond: action => action === 'open-link' && { error: 'Image file not found.' } });
    const delays = [];
    for (let i = 0; i < 5; i++) delays.push(...await missing.tick());
    assert.deepEqual(delays, [1200, 5000, 15000]);
    assert.equal(missing.previewCalls().length, 4);
});

test('with thumbnails off, preview shortcuts only request files after a trusted click', async t => {
    const local = '/tmp/chart.png', url = 'https://example.com/screenshot.png';
    const { card, tiles, previewCalls, elements, values, tick } = await bootGallery(t, `Saved ${local}\r\n${url}`, {
        prefs: { internet: true, thumbnails: false }, respond: action => action === 'open-link' && { image: 'data:image/png;base64,AQID' }
    });
    elements.get('#terminal-image').decode = async () => {};
    const [file, web] = tiles();
    assert.equal(file.getAttribute('aria-label'), 'Preview chart.png');
    assert.equal(web.getAttribute('aria-label'), 'Preview screenshot.png');
    assert.equal(previewCalls().length, 0);
    const event = { button: 0, clientX: 10, clientY: 10, preventDefault() {} };
    file.onclick({ ...event, isTrusted: false });
    assert.equal(previewCalls().length, 0);
    file.onclick({ ...event, isTrusted: true });
    await flush();
    elements.get('#terminal-image-dialog').close();
    web.onclick({ ...event, isTrusted: true });
    await flush();
    assert.deepEqual(previewCalls(), [
        { id: card.id, imagePath: local },
        { id: card.id, imagePath: url, internet: true }
    ]);

    const toggle = elements.get('#preview-thumbnails');
    assert.equal(toggle.checked, false);
    toggle.checked = true; toggle.onchange();
    await tick();
    assert.deepEqual(previewCalls().slice(2), [{ id: card.id, imagePath: local, automatic: true }]);
    assert.deepEqual(JSON.parse(values.get('terminal-canvas.previews.v1')), { layout: 'smart', internet: true, thumbnails: true });
});

test('remote terminal output cannot activate a local image preview', async () => {
    const board = createWorkspace(), card = createCard();
    board.cards.push(card);
    const { calls, context, elements } = await boot(board, { terminals: true, remote: true });
    assert.equal(elements.get('#terminal-image-auto-setting').hidden, true);
    assert.equal(elements.get('#terminal-image-click-setting').hidden, true);
    const terminal = vm.runInContext(`sessions.get(${JSON.stringify(card.id)}).terminal`, context);
    const { Terminal } = require('@xterm/xterm');
    const bufferTerminal = new Terminal({ cols: 80, rows: 24 });
    await new Promise(resolve => bufferTerminal.write('Saved /tmp/screenshot.png', resolve));
    terminal.buffer = bufferTerminal.buffer;
    terminal.linkProvider.provideLinks(1, links => assert.equal(links.length, 0));
    bufferTerminal.dispose();
    assert.equal(terminal.options.linkHandler.allowNonHttpProtocols, false);
    terminal.options.linkHandler.activate({ isTrusted: true, button: 0, ctrlKey: true }, 'file:///tmp/screenshot.png');
    assert.ok(!calls.some(call => call.action === 'open-link'));
});

test('Browse forwards the field including nested spaces and preserves input on cancellation or errors', async () => {
    const { elements, bridge, calls } = await boot(createWorkspace());
    const field = elements.get('#cwd'); field.value = 'D:\\nested folder\\project';
    bridge.invoke = async (action, payload) => { calls.push({ action, payload }); return { path: null }; };
    elements.get('#browse-folder').onclick(); await flush();
    assert.equal(calls.at(-1).action, 'pick-folder');
    assert.equal(calls.at(-1).payload.cwd, field.value);
    assert.equal(field.value, 'D:\\nested folder\\project');
    field.value = 'invalid directory';
    elements.get('#browse-folder').onclick(); await flush();
    assert.equal(field.value, 'invalid directory');
    bridge.invoke = async () => ({ error: 'Unavailable picker' });
    elements.get('#browse-folder').onclick(); await flush();
    assert.equal(field.value, 'invalid directory');
    bridge.invoke = async () => ({ path: 'D:\\chosen space' });
    elements.get('#browse-folder').onclick(); await flush();
    assert.equal(field.value, 'D:\\chosen space');
});

test('Duplicate creates and starts only a fresh shell, selects it, and retains focus mode', async () => {
    const board = createWorkspace(); board.cards.push(createCard({ profile: 'codex' }), createCard());
    const { context, bridge, calls } = await boot(board);
    // Desktop emulation stays outside this renderer state test.
    vm.runInContext('start = async card => invoke("start", { card }); setFocus(workspace.cards[0].id)', context);
    const fresh = createCard({ cwd: 'D:\\nested space\\current' });
    bridge.invoke = async (action, payload) => {
        calls.push({ action, payload });
        if (action === 'duplicate-directory') return { cwd: fresh.cwd };
        if (action === 'create-card') return { card: fresh };
        return { ok: true };
    };
    await vm.runInContext('duplicateTerminal(workspace.cards[0])', context);
    const creation = calls.find(c => c.action === 'create-card').payload;
    assert.deepEqual({ profile: creation.profile, command: creation.command, cwd: creation.cwd }, { profile: 'shell', command: '', cwd: fresh.cwd });
    assert.equal(json(context, 'workspace.cards.length'), 3);
    assert.equal(json(context, 'selected'), fresh.id);
    assert.equal(json(context, 'focused'), fresh.id);
    assert.equal(calls.filter(c => c.action === 'start').length, 1);
    assert.equal(calls.find(c => c.action === 'start').payload.card.id, fresh.id);
    assert.equal(json(context, 'workspace.cards[0].command'), 'codex');
});

test('Duplicate fallback opens a plain-shell dialog for review and does not launch or create anything', async () => {
    const board = createWorkspace(); board.cards.push(createCard({ profile: 'codex' }));
    const { context, bridge, calls, elements } = await boot(board);
    bridge.invoke = async (action, payload) => { calls.push({ action, payload }); return { cwd: 'D:\\launch folder', warning: 'Current directory unavailable. Review folder.' }; };
    await vm.runInContext('duplicateTerminal(workspace.cards[0])', context);
    assert.equal(elements.get('#launch-dialog').open, true);
    assert.equal(elements.get('#cwd').value, 'D:\\launch folder');
    assert.equal(elements.get('#profile').value, 'shell');
    assert.equal(elements.get('#command').value, '');
    assert.equal(elements.get('#launch-error').hidden, false);
    assert.match(elements.get('#launch-error').textContent, /unavailable/);
    assert.deepEqual(calls.map(c => c.action), ['initialize', 'duplicate-directory']);
});

test('a terminal keeps the Claude account chosen for it and starts with it', async () => {
    const board = createWorkspace(); board.cards.push(createCard({ profile: 'claude' }));
    const respond = (action, payload) => action !== 'claude-accounts' ? null
        : payload.create ? { accounts: ['Personal', 'Work'], created: 'Work' } : { accounts: ['Personal'] };
    const { context, calls, elements } = await boot(board, { respond, terminals: true });
    const control = () => vm.runInContext('[...sessions.values()][0].element.querySelector(".card-account")', context);
    assert.equal(control().textContent, 'Claude · Default');
    await vm.runInContext('openAccountDialog(workspace.cards[0])', context);
    assert.equal(elements.get('#account-dialog').open, true);
    assert.equal(elements.get('#account-select').value, '');
    assert.deepEqual(elements.get('#account-select').children.map(option => option.value), ['', 'Personal']);
    elements.get('#account-name').value = ' Work ';
    elements.get('#account-add').onclick(); await flush();
    assert.deepEqual(structuredClone(calls.filter(c => c.action === 'claude-accounts').map(c => c.payload)), [{}, { create: 'Work' }]);
    assert.equal(elements.get('#account-select').value, 'Work');
    assert.equal(elements.get('#account-name').value, '');
    elements.get('#account-form').onsubmit({ preventDefault() {} });
    assert.equal(elements.get('#account-dialog').open, false);
    assert.equal(json(context, 'workspace.cards[0].claudeAccount'), 'Work');
    assert.equal(control().textContent, 'Claude · Work');
    assert.equal(control().classList.contains('set'), true);
    const headerIcon = vm.runInContext('[...sessions.values()][0].element', context);
    assert.match(headerIcon.innerHTML, /<div class="card-actions"><button class="card-account-icon" data-action="account"/, 'the account icon leads the card actions');
    assert.equal(headerIcon.querySelector('.card-account-icon').title, 'Claude account: Work');
    await vm.runInContext('start(workspace.cards[0])', context);
    assert.equal(calls.find(c => c.action === 'start').payload.card.claudeAccount, 'Work');
    // A running terminal keeps its account until it starts again; the default removes the field.
    elements.get('#toast').hidden = true;
    await vm.runInContext('openAccountDialog(workspace.cards[0])', context);
    assert.equal(elements.get('#account-select').value, 'Work');
    elements.get('#account-select').value = '';
    elements.get('#account-form').onsubmit({ preventDefault() {} }); await flush();
    assert.equal(json(context, '"claudeAccount" in workspace.cards[0]'), false);
    assert.equal(control().textContent, 'Claude · Default');
    assert.equal(elements.get('#confirm-dialog').open, true);
    assert.match(elements.get('#confirm-description').textContent, /restart to use the default Claude sign-in/);
    assert.deepEqual([elements.get('#confirm-ok').textContent, elements.get('#confirm-cancel').textContent], ['Restart now', 'Later']);
    elements.get('#confirm-cancel').onclick(); await flush();
    assert.equal(calls.some(c => c.action === 'stop'), false, 'Later leaves the terminal running');
    assert.equal(elements.get('#toast').hidden, false);
    assert.match(elements.get('#toast').textContent, /default Claude sign-in the next time it starts/);
});

test('changing the account of a running terminal can restart it with that account', async () => {
    const board = createWorkspace(); board.cards.push(createCard({ profile: 'claude' }));
    const respond = action => action === 'claude-accounts' ? { accounts: ['Work'] } : null;
    const { context, calls, elements } = await boot(board, { respond, terminals: true });
    const choose = async value => {
        await vm.runInContext('openAccountDialog(workspace.cards[0])', context);
        elements.get('#account-select').value = value;
        elements.get('#account-form').onsubmit({ preventDefault() {} }); await flush();
    };
    await choose('Work');
    assert.notEqual(elements.get('#confirm-dialog').open, true, 'a stopped terminal has nothing to restart');
    await vm.runInContext('start(workspace.cards[0])', context);
    await choose('Work');
    assert.notEqual(elements.get('#confirm-dialog').open, true, 'the same account needs no restart');
    await choose('');
    const before = calls.length;
    elements.get('#confirm-ok').onclick(); await flush();
    const restart = calls.slice(before).filter(c => ['stop', 'start'].includes(c.action));
    assert.deepEqual(restart.map(c => c.action), ['stop', 'start']);
    assert.equal('claudeAccount' in restart[1].payload.card, false);
    assert.equal(vm.runInContext('[...sessions.values()][0].status', context), 'running');
    // Other confirmations keep their own button.
    vm.runInContext("void confirmAction('Title', 'Text')", context);
    assert.equal(elements.get('#confirm-cancel').textContent, 'Cancel');
    elements.get('#confirm-cancel').onclick();
});

test('a browser restarts a terminal only once the desktop has its new account', async () => {
    for (const conflict of [false, true]) {
        const board = createWorkspace(), card = createCard({ profile: 'claude' }), saved = []; board.cards.push(card);
        const respond = (action, { command } = {}) => action !== 'remote-terminal' ? null
            : command.action === 'layout' ? saved.push(command.workspace.cards[0].claudeAccount) && { workspace: JSON.parse(JSON.stringify(conflict ? board : command.workspace)), ...(conflict ? { warning: 'The desktop changed first.' } : {}) }
            : command.action === 'workspace-action' ? { accounts: ['Work'] } : { ok: true };
        const { context, calls, elements, onEvent } = await boot(board, { remote: true, respond, terminals: true });
        vm.runInContext('layoutDigest = async () => "digest"', context);
        onEvent({ type: 'remote-terminals', terminals: [{ id: card.id, running: true, generation: 1, cols: 80, rows: 24 }] });
        await vm.runInContext('openAccountDialog(workspace.cards[0])', context);
        elements.get('#account-select').value = 'Work';
        elements.get('#account-form').onsubmit({ preventDefault() {} }); await flush();
        assert.equal(elements.get('#confirm-dialog').open, true);
        elements.get('#confirm-ok').onclick(); await flush(); await flush();
        const sent = calls.filter(c => c.action === 'remote-terminal').map(c => c.payload.command);
        assert.deepEqual(sent.map(command => command.action), ['workspace-action', 'layout', ...(conflict ? [] : ['stop', 'start'])]);
        assert.deepEqual(saved, ['Work']);
    }
});

test('an account shows who it is signed in as and signs in with the browser in its own terminal', async () => {
    const board = createWorkspace(); board.cards.push(createCard({ profile: 'claude', title: 'Backend' }));
    const respond = (action, payload) => action === 'claude-accounts' ? { accounts: ['Personal', 'Work'], signedIn: { Work: 'work@example.com' } }
        : action === 'create-card' ? { card: createCard(payload) } : null;
    const { context, calls, elements } = await boot(board, { respond, terminals: true });
    await vm.runInContext('openAccountDialog(workspace.cards[0])', context);
    assert.match(elements.get('#account-status').textContent, /usual|already has/);
    assert.equal(elements.get('#account-signin').disabled, true, 'the default uses the shell sign-in');
    elements.get('#account-select').value = 'Work'; elements.get('#account-select').onchange();
    assert.equal(elements.get('#account-status').textContent, 'Signed in as work@example.com.');
    assert.match(elements.get('#account-signin').innerHTML, /Sign in again/);
    elements.get('#account-select').value = 'Personal'; elements.get('#account-select').onchange();
    assert.match(elements.get('#account-status').textContent, /Not signed in yet/);
    assert.equal(elements.get('#account-signin').disabled, false);
    elements.get('#account-signin').onclick(); await flush();
    assert.equal(elements.get('#account-dialog').open, false);
    assert.equal(json(context, 'workspace.cards[0].claudeAccount'), 'Personal', 'signing in also chooses the account');
    const login = json(context, 'workspace.cards[1]');
    assert.deepEqual([login.title, login.command, login.profile, login.claudeAccount], ['Sign in · Personal', 'claude auth login', 'shell', 'Personal']);
    assert.equal(calls.filter(c => c.action === 'start').at(-1).payload.card.id, login.id);
    assert.match(elements.get('#toast').textContent, /browser/);
});

test('an account saves a custom endpoint and keeps its key on the host', async () => {
    const board = createWorkspace(); board.cards.push(createCard({ profile: 'claude' }));
    let endpoints = {}, fail = false;
    const respond = (action, payload) => {
        if (action !== 'claude-accounts') return null;
        if (fail) return { error: 'Enter the endpoint as an address.' };
        if (payload.endpoint) {
            const { account, url, model, fastModel, contextTokens, key } = payload.endpoint;
            endpoints = url ? { [account]: { url, model, fastModel, contextTokens, hasKey: !!key } } : {};
        }
        return { accounts: ['Local'], signedIn: {}, endpoints };
    };
    const { context, calls, elements } = await boot(board, { respond, terminals: true });
    const open = () => vm.runInContext('openAccountDialog(workspace.cards[0])', context);
    const submit = async () => { elements.get('#account-form').onsubmit({ preventDefault() {} }); await flush(); };
    const saves = () => structuredClone(calls.filter(c => c.payload?.endpoint).map(c => c.payload.endpoint));
    await open();
    assert.equal(elements.get('#account-endpoint').hidden, true, 'the default account has no endpoint');
    elements.get('#account-select').value = 'Local'; elements.get('#account-select').onchange();
    assert.equal(elements.get('#account-endpoint').hidden, false);
    elements.get('#endpoint-url').value = ' http://localhost:4000 '; elements.get('#endpoint-url').oninput();
    assert.match(elements.get('#account-status').textContent, /custom endpoint http:\/\/localhost:4000/);
    assert.equal(elements.get('#account-signin').disabled, true);
    elements.get('#endpoint-key').value = 'secret'; elements.get('#endpoint-model').value = 'qwen';
    elements.get('#endpoint-context').value = ' 65536 ';
    // A refused endpoint keeps the dialog and what was typed.
    fail = true; await submit();
    assert.equal(elements.get('#account-dialog').open, true);
    assert.equal(elements.get('#account-error').hidden, false);
    assert.equal(elements.get('#endpoint-key').value, 'secret');
    assert.equal(json(context, '"claudeAccount" in workspace.cards[0]'), false);
    fail = false; await submit();
    assert.deepEqual(saves().at(-1), { account: 'Local', url: 'http://localhost:4000', model: 'qwen', fastModel: '', contextTokens: '65536', key: 'secret' });
    assert.equal(elements.get('#account-dialog').open, false);
    assert.equal(json(context, 'workspace.cards[0].claudeAccount'), 'Local');
    assert.doesNotMatch(json(context, 'JSON.stringify(workspace)'), /secret|localhost/);
    // Reopening shows the endpoint without its key; saving it unchanged sends nothing.
    const count = saves().length;
    await open();
    assert.equal(elements.get('#endpoint-url').value, 'http://localhost:4000');
    assert.equal(elements.get('#endpoint-context').value, '65536');
    assert.equal(elements.get('#endpoint-key').value, '');
    assert.match(elements.get('#endpoint-key').placeholder, /Saved/);
    elements.get('#endpoint-url').value = 'http://other'; elements.get('#endpoint-url').oninput();
    assert.doesNotMatch(elements.get('#endpoint-key').placeholder, /Saved/);
    elements.get('#endpoint-url').value = 'http://localhost:4000'; await submit();
    assert.equal(saves().length, count);
    // Changing only the context limit saves it.
    await open(); elements.get('#endpoint-context').value = '32768'; await submit();
    assert.equal(saves().length, count + 1);
    assert.equal(saves().at(-1).contextTokens, '32768');
    // Clearing the fields removes the endpoint.
    await open();
    for (const field of ['url', 'model', 'context']) elements.get(`#endpoint-${field}`).value = '';
    await submit();
    assert.deepEqual(saves().at(-1), { account: 'Local', url: '', model: '', fastModel: '', contextTokens: '' });
});

test('a custom endpoint lists its models to choose from, and a name can still be typed', async () => {
    const board = createWorkspace(); board.cards.push(createCard({ profile: 'claude' }));
    let endpoints = {}, answer = { models: ['only.gguf'] };
    const respond = (action, payload) => {
        if (action === 'endpoint-models') return answer;
        if (action !== 'claude-accounts') return null;
        if (payload.endpoint) endpoints = { Local: { url: payload.endpoint.url, model: payload.endpoint.model, fastModel: payload.endpoint.fastModel, contextTokens: '', hasKey: true } };
        return { accounts: ['Local'], signedIn: {}, endpoints };
    };
    const { context, calls, elements, document } = await boot(board, { respond, terminals: true });
    const el = name => elements.get(`#endpoint-${name}`);
    const asked = () => structuredClone(calls.filter(c => c.action === 'endpoint-models').map(c => c.payload));
    const open = async () => { await vm.runInContext('openAccountDialog(workspace.cards[0])', context); await flush(); };
    const choose = (name, value) => { el(name).value = value; el(name).onchange({ target: el(name) }); };
    const visit = async url => { el('url').value = url; el('url').oninput(); el('url').onchange(); await flush(); };
    await open();
    elements.get('#account-select').value = 'Local'; elements.get('#account-select').onchange(); await flush();
    assert.deepEqual(asked(), [], 'no address, no request');
    assert.equal(el('model-choice').hidden, true);

    // The only model of a new address is chosen.
    el('key').value = 'secret'; await visit('http://one');
    assert.deepEqual(asked(), [{ account: 'Local', url: 'http://one', key: 'secret' }]);
    assert.equal(el('model').value, 'only.gguf');
    assert.deepEqual([el('model-choice').hidden, el('model-choice').value, el('model').hidden], [false, '0', true]);

    // A chosen name that another address does not offer stays, and is pointed out.
    answer = { models: ['big', 'small', 'typed'] }; await visit('http://many');
    assert.deepEqual([el('model').value, el('model').hidden, el('model-choice').value], ['only.gguf', false, 'typed']);
    assert.match(el('models-status').textContent, /3 models.*only\.gguf/);
    assert.deepEqual(el('model-choice').children.map(option => option.textContent), ['Let Claude Code choose', 'big', 'small', 'typed', 'Type a name…']);
    choose('model-choice', '2'); choose('fast-model-choice', '1');
    assert.deepEqual([el('model').value, el('model').hidden, el('fast-model').value], ['typed', true, 'small']);
    choose('fast-model-choice', '');
    assert.equal(el('fast-model').value, '');
    choose('model-choice', 'typed');
    assert.equal(el('model').hidden, false);
    assert.equal(document.activeElement, el('model'));
    choose('model-choice', '0');
    elements.get('#account-form').onsubmit({ preventDefault() {} }); await flush();
    assert.equal(endpoints.Local.model, 'big');

    // Opening asks the saved endpoint again, without a key: the host adds the saved one.
    document.activeElement = null; await open();
    assert.deepEqual(asked().at(-1), { account: 'Local', url: 'http://many' });
    assert.equal(el('model-choice').value, '0');
    // Without a list the name can be typed.
    answer = { error: 'Could not reach the endpoint.' }; el('models-refresh').onclick(); await flush();
    assert.deepEqual([el('model-choice').hidden, el('model').hidden, el('model').value], [true, false, 'big']);
    assert.match(el('models-status').textContent, /Could not reach.*type a model name/);

    // An answer for an address that changed meanwhile is dropped.
    let finish; answer = new Promise(resolve => { finish = resolve; });
    el('models-refresh').onclick();
    el('url').value = 'http://else'; el('url').oninput();
    finish({ models: ['late'] }); await flush();
    assert.equal(el('model-choice').hidden, true);

    // The browser reports a close only with its next frame, which can follow the next opening.
    elements.get('#account-dialog').close(); elements.get('#account-endpoint').open = false;
    answer = new Promise(resolve => { finish = resolve; });
    await open();
    assert.equal(elements.get('#account-dialog').open, true);
    elements.get('#account-dialog').dispatch('close');
    finish({ models: ['big'] }); await flush();
    assert.equal(el('model-choice').hidden, false, 'a late close event does not drop the list');
    assert.equal(vm.runInContext('accountCard === workspace.cards[0]', context), true, 'the dialog keeps its card');
});

test('duplicated, reviewed, and requested terminals carry a Claude account; new ones use the default', async () => {
    const board = createWorkspace(); board.cards.push(createCard({ claudeAccount: 'Work' }));
    let warning = null;
    const respond = (action, payload) => action === 'create-card' ? { card: createCard(payload) }
        : action === 'duplicate-directory' ? { cwd: '/repo', ...(warning ? { warning } : {}) } : null;
    const { context, calls, elements } = await boot(board, { respond, terminals: true });
    await vm.runInContext('duplicateTerminal(workspace.cards[0])', context);
    assert.equal(json(context, 'workspace.cards[1].claudeAccount'), 'Work');
    // A duplicate whose folder needs review keeps the account through the dialog.
    warning = 'Review folder.';
    await vm.runInContext('duplicateTerminal(workspace.cards[0])', context);
    assert.equal(elements.get('#launch-dialog').open, true);
    elements.get('#launch-form').onsubmit({ preventDefault() {} }); await flush();
    assert.equal(json(context, 'workspace.cards[2].claudeAccount'), 'Work');
    vm.runInContext('openLaunch("shell")', context);
    elements.get('#launch-form').onsubmit({ preventDefault() {} }); await flush();
    assert.equal(json(context, '"claudeAccount" in workspace.cards[3]'), false);
    await vm.runInContext('openRequestedTerminal({ id: workspace.cards[0].id, profile: "shell", title: "Child", cwd: "/repo", command: "" })', context);
    assert.equal(json(context, 'workspace.cards[4].claudeAccount'), 'Work');
    assert.deepEqual(calls.filter(c => c.action === 'start').map(c => c.payload.card.claudeAccount ?? null), ['Work', 'Work', null, 'Work']);
});

test('Duplicate shortcut targets the focused terminal, preserves Ctrl+D, and ignores text fields and repeats', async () => {
    let terminalHandler;
    const terminal = { loadAddon() {}, open() {}, onData() {}, onResize() {}, registerLinkProvider() {}, attachCustomKeyEventHandler(fn) { terminalHandler = fn; } };
    const board = createWorkspace(); board.cards.push(createCard(), createCard());
    const { context, documentListeners } = await boot(board, { Terminal: function () { return terminal; }, FitAddon: { FitAddon: class {} } });
    vm.runInContext('globalThis.duplicated = []; duplicateTerminal = async card => duplicated.push(card.id); selected = workspace.cards[0].id;', context);
    const keydown = documentListeners.get('keydown');
    const sourceTarget = { closest(selector) { return selector === '.terminal-card' ? { dataset: { id: board.cards[1].id } } : null; } };
    const event = { key: 'd', ctrlKey: true, shiftKey: true, target: sourceTarget, preventDefault() {} };
    assert.equal(terminalHandler({ ...event, shiftKey: false }), true, 'Ctrl+D must reach the shell');
    assert.equal(terminalHandler(event), false, 'Ctrl+Shift+D must bypass xterm');
    keydown({ ...event, shiftKey: false }); keydown({ ...event, repeat: true });
    keydown({ ...event, target: { closest: () => ({}) } });
    assert.deepEqual(json(context, 'duplicated'), []);
    keydown(event); await flush();
    assert.deepEqual(json(context, 'duplicated'), [board.cards[1].id]);
});

test('launching and duplicating terminals can exceed 24 cards', async () => {
    const board = createWorkspace(); board.cards = Array.from({ length: 24 }, () => createCard());
    const respond = (action, payload) => action === 'create-card' ? { card: createCard(payload) }
        : action === 'duplicate-directory' ? { cwd: '/repo' } : null;
    const { context, calls, elements } = await boot(board, { respond, terminals: true });
    vm.runInContext('openLaunch("shell")', context);
    assert.equal(elements.get('#launch-dialog').open, true);
    elements.get('#cwd').value = '/repo';
    elements.get('#launch-form').onsubmit({ preventDefault() {} });
    await flush();
    assert.equal(json(context, 'workspace.cards.length'), 25);
    assert.equal(elements.get('#launch-dialog').open, false);
    await vm.runInContext('duplicateTerminal(workspace.cards[0])', context);
    assert.equal(json(context, 'workspace.cards.length'), 26);
    assert.deepEqual(calls.filter(c => c.action === 'start').map(c => c.payload.card.id), json(context, 'workspace.cards.slice(24).map(c => c.id)'));
});

test('Duplicate ignores repeats or sources removed during lookup', async () => {
    const board = createWorkspace(); board.cards.push(createCard());
    const { context, bridge, calls } = await boot(board);
    let complete;
    bridge.invoke = (action, payload) => { calls.push({ action, payload }); return new Promise(resolve => { complete = resolve; }); };
    const first = vm.runInContext('duplicateTerminal(workspace.cards[0])', context);
    await vm.runInContext('duplicateTerminal(workspace.cards[0])', context);
    assert.equal(calls.filter(c => c.action === 'duplicate-directory').length, 1);
    vm.runInContext('workspace.cards = []', context);
    complete({ cwd: 'D:\\current' }); await first;
    assert.equal(calls.filter(c => c.action === 'create-card').length, 0);
    assert.equal(vm.runInContext('duplicateBusy', context), false);
});

test('Duplicate clamps both axes at valid canvas boundaries before host validation', async () => {
    for (const coordinate of [100000, 99980, -100000]) {
        const board = createWorkspace(); board.cards.push(createCard({ x: coordinate, y: coordinate }));
        const { context, bridge } = await boot(board);
        vm.runInContext('start = async () => {}', context);
        bridge.invoke = async (action, payload) => {
            if (action === 'duplicate-directory') return { cwd: process.cwd() };
            if (action === 'create-card') return { card: createCard(payload) };
            return { ok: true };
        };
        await vm.runInContext('duplicateTerminal(workspace.cards[0])', context);
        assert.equal(json(context, 'workspace.cards.length'), 2);
        const duplicate = json(context, 'workspace.cards[1]');
        assert.equal(duplicate.x, Math.min(100000, coordinate + 40));
        assert.equal(duplicate.y, Math.min(100000, coordinate + 40));
    }
});


for (const focus of [false, true]) {
    test(`pending paste cannot cross a process restart in ${focus ? 'Focus' : 'canvas'} view`, async () => {
        for (const readPending of [false, true]) {
            const workspace = createWorkspace(); workspace.cards.push(createCard());
            let finishRead;
            const { context, bridge } = await boot(workspace, { terminals: true,
                readClipboard: () => new Promise(resolve => { finishRead = resolve; }) });
            await vm.runInContext('start(workspace.cards[0])', context);
            if (focus) vm.runInContext('setFocus(workspace.cards[0].id)', context);
            const terminal = vm.runInContext('sessions.get(workspace.cards[0].id).terminal', context);
            shortcut(terminal, 'v');
            if (readPending) await flush();
            bridge.event({ type: 'exit', id: workspace.cards[0].id, exitCode: 0 });
            await vm.runInContext('start(workspace.cards[0])', context);
            await flush();
            finishRead({ text: 'old process command\r' });
            await flush();
            assert.deepEqual(terminal.pasted, [], `discard stale text even when restart ${readPending ? 'follows' : 'precedes'} the clipboard read`);
            shortcut(terminal, 'v');
            await flush();
            finishRead({ text: 'new process text' });
            await flush();
            assert.deepEqual(terminal.pasted, ['new process text'], 'the replacement process still accepts its own paste');
        }
    });
}

const settle = async () => { for (let i = 0; i < 4; i++) await new Promise(resolve => setImmediate(resolve)); };
const offer = (update = {}) => ({ type: 'update', current: '0.1.0', update: { version: '0.2.0', notes: 'Fixes', url: 'https://github.com/yutigi/TerminalCanvas/releases/tag/v0.2.0', installable: true, ...update } });

test('the host version replaces the static label, and no update keeps the button hidden', async () => {
    const { elements, event, calls } = await boot(createWorkspace());
    event(offer());
    event({ type: 'update', current: '0.3.1', update: null });
    assert.equal(elements.get('#app-version').textContent, 'v0.3.1');
    assert.equal(elements.get('#update').hidden, true);
    assert.equal(elements.get('#update-check').hidden, true, 'a host without update status offers no check');
    assert.deepEqual(calls.map(c => c.action), ['initialize']);
});

test('a downloaded update restarts through the normal save-and-close handshake', async () => {
    const workspace = createWorkspace(); workspace.cards.push(createCard());
    const { elements, event, calls } = await boot(workspace);
    event(offer());
    const button = elements.get('#update');
    assert.equal(button.hidden, false);
    assert.match(button.innerHTML, /Update available/);
    assert.match(button.title, /0\.2\.0/);
    button.onclick();
    const install = elements.get('#update-announcement-install');
    assert.equal(install.textContent, 'Restart to update');
    install.onclick();
    await settle();
    assert.deepEqual(calls.map(c => c.action), ['initialize', 'update-install', 'close']);
    assert.equal(calls.at(-1).payload.cards[0].id, workspace.cards[0].id, 'the current layout is saved on close');
    assert.equal(install.disabled, true);
});

test('restarting for an update asks first when terminals are running', async () => {
    const workspace = createWorkspace(); workspace.cards.push(createCard());
    const { elements, event, calls, context } = await boot(workspace);
    vm.runInContext('sessions.get(workspace.cards[0].id).status = "running"', context);
    event(offer());
    elements.get('#update-announcement-install').onclick();
    await settle();
    assert.equal(elements.get('#confirm-dialog').open, true);
    assert.match(elements.get('#confirm-description').textContent, /1 running terminal will stop/);
    elements.get('#confirm-cancel').onclick();
    await settle();
    assert.deepEqual(calls.map(c => c.action), ['initialize'], 'cancelling keeps the app and its terminals running');
    elements.get('#update-announcement-install').onclick();
    await settle();
    elements.get('#confirm-ok').onclick();
    await settle();
    assert.deepEqual(calls.map(c => c.action), ['initialize', 'update-install', 'close']);
});

test('a failed install is reported and the app stays open', async () => {
    const respond = action => action === 'update-install' ? { error: 'Could not install the update: read-only volume' } : undefined;
    const { elements, event, calls } = await boot(createWorkspace(), { respond });
    event(offer());
    elements.get('#update-announcement-install').onclick();
    await settle();
    assert.deepEqual(calls.map(c => c.action), ['initialize', 'update-install']);
    assert.equal(elements.get('#toast').textContent, 'Could not install the update: read-only volume');
    assert.equal(elements.get('#update-announcement-install').disabled, false);
});

const updateStatus = (state, extra = {}) => ({ type: 'update', current: '0.1.0', status: { state, ...extra }, update: null });

test('What’s new reopens bundled demos with update checks turned off', async () => {
    const workspace = createWorkspace();
    const respond = action => {
        if (action === 'initialize') return {
            workspace, profiles: PROFILES, platform: 'darwin', home: '',
            whatsNew: {
                version: '0.1.0',
                announcements: [{ title: 'Previews', summary: 'Click a path.', caption: 'Preview demo', demo: 'previews.gif' }]
            }
        };
        if (action === 'update-demo') return 'data:image/gif;base64,R0lGODlh';
    };
    const { elements, document, event, calls } = await boot(workspace, { respond });
    const button = elements.get('#update');
    const panel = elements.get('#update-announcement');
    const title = elements.get('#update-announcement-title');
    event(updateStatus('off'));
    assert.equal(button.hidden, false);
    assert.equal(button.disabled, false);
    assert.match(button.innerHTML, /What’s new/);
    assert.equal(panel.hidden, true);
    button.click();
    assert.equal(panel.hidden, false);
    assert.equal(document.activeElement, title);
    assert.equal(elements.get('#update-announcement-actions').hidden, true);
    const demo = elements.get('#update-announcement-demos').children[0];
    const actions = demo.children[3].children;
    assert.equal(actions.length, 1);
    actions[0].click();
    await settle();
    assert.equal(demo.children[2].src, 'data:image/gif;base64,R0lGODlh');
    assert.deepEqual(structuredClone(calls.slice(1)), [
        { action: 'update-demo', payload: { version: '0.1.0', file: 'previews.gif' } }
    ]);
    event(updateStatus('up-to-date'));
    assert.equal(panel.hidden, false);
    elements.get('#update-announcement-later').click();
    button.click();
    assert.equal(panel.hidden, false);
    event(offer());
    assert.equal(title.textContent, 'What’s new in 0.2.0');
    assert.equal(elements.get('#update-announcement-actions').hidden, false);
});

test('checking for updates from Settings shows that it is checking, then that the app is up to date', async () => {
    const respond = action => action === 'update-check' ? updateStatus('checking') : undefined;
    const { elements, event, calls } = await boot(createWorkspace(), { respond });
    event(updateStatus('idle'));
    const check = elements.get('#update-check');
    assert.equal(check.hidden, false);
    assert.equal(check.disabled, false);
    assert.equal(elements.get('#update-check-state').textContent, 'Terminal Canvas 0.1.0');
    check.onclick();
    event(updateStatus('checking'));
    await settle();
    assert.deepEqual(calls.map(c => c.action), ['initialize', 'update-check']);
    const button = elements.get('#update');
    assert.equal(button.hidden, false);
    assert.equal(button.disabled, true);
    assert.equal(button.getAttribute('aria-busy'), 'true');
    assert.match(button.innerHTML, /Checking for updates…/);
    assert.equal(check.disabled, true, 'one check at a time');
    assert.equal(elements.get('#toast').hidden, true, 'the busy answer is not a result');
    event(updateStatus('up-to-date'));
    assert.equal(elements.get('#toast').textContent, 'Terminal Canvas 0.1.0 is up to date.');
    assert.equal(elements.get('#toast').hidden, false);
    assert.equal(elements.get('#update-check-state').textContent, 'Terminal Canvas 0.1.0 is up to date.');
    assert.equal(button.hidden, true);
    assert.equal(check.disabled, false);
});

test('a failed check the user asked for is reported; a failed background check only updates Settings', async () => {
    const respond = action => action === 'update-check' ? updateStatus('checking') : undefined;
    const { elements, event } = await boot(createWorkspace(), { respond });
    event(updateStatus('checking'));
    event(updateStatus('failed', { message: 'Could not check for updates: offline' }));
    assert.equal(elements.get('#toast').hidden, true, 'background checks stay quiet');
    assert.equal(elements.get('#update-check-state').textContent, 'Could not check for updates: offline');
    assert.equal(elements.get('#update').hidden, true);
    elements.get('#update-check').onclick();
    await settle();
    event(updateStatus('checking'));
    event(updateStatus('failed', { message: 'Could not check for updates: rate limited' }));
    assert.equal(elements.get('#toast').textContent, 'Could not check for updates: rate limited');
    assert.equal(elements.get('#toast').hidden, false);
});

test('the update button shows download progress, verification, and preparation, then offers the restart', async () => {
    const respond = action => action === 'update-check' ? updateStatus('checking') : undefined;
    const { elements, event } = await boot(createWorkspace(), { respond });
    const button = elements.get('#update');
    elements.get('#update-check').onclick();
    await settle();
    event(updateStatus('downloading', { version: '0.2.0', downloaded: 0, total: null, percent: null }));
    assert.match(button.innerHTML, /Downloading 0\.2\.0…/);
    event(updateStatus('downloading', { version: '0.2.0', downloaded: 1572864, total: null, percent: null }));
    assert.match(button.innerHTML, /Downloading 0\.2\.0 · 1\.5 MB/, 'bytes so far when the size is unknown');
    event(updateStatus('downloading', { version: '0.2.0', downloaded: 42, total: 100, percent: 42 }));
    assert.match(button.innerHTML, /Downloading 0\.2\.0 · 42%/);
    assert.equal(elements.get('#update-check-state').textContent, 'Downloading 0.2.0 · 42%');
    event(updateStatus('verifying', { version: '0.2.0' }));
    assert.match(button.innerHTML, /Verifying 0\.2\.0…/);
    event(updateStatus('preparing', { version: '0.2.0' }));
    assert.match(button.innerHTML, /Preparing 0\.2\.0…/);
    assert.equal(button.disabled, true);
    assert.equal(elements.get('#toast').hidden, true);
    event({ ...offer(), status: { state: 'found' } });
    assert.match(button.innerHTML, /Update available/);
    assert.equal(button.disabled, false);
    assert.equal(button.getAttribute('aria-busy'), 'false');
    assert.equal(elements.get('#update-announcement').hidden, false);
    assert.equal(elements.get('#update-announcement-install').textContent, 'Restart to update');
    assert.equal(elements.get('#update-check-state').textContent, 'Terminal Canvas 0.2.0 is ready. Restart to update.');
});

test('an immediate answer is shown at once, and a build without update checks says why', async () => {
    const reason = "Development and test builds don't check for updates.";
    const off = updateStatus('off', { message: reason });
    const respond = action => action === 'update-check' ? off : undefined;
    const { elements, event } = await boot(createWorkspace(), { respond });
    event(off);
    assert.equal(elements.get('#update-check').disabled, true);
    assert.equal(elements.get('#update-check-state').textContent, reason);
    elements.get('#update-check').onclick();
    await settle();
    assert.equal(elements.get('#toast').textContent, reason);
});

test('a copy that cannot update itself links to the release instead of closing', async () => {
    const { elements, event, calls } = await boot(createWorkspace());
    event(offer({ installable: false }));
    assert.match(elements.get('#update').innerHTML, /Update available/);
    elements.get('#update-announcement-install').onclick();
    await settle();
    assert.deepEqual(calls.map(c => [c.action, c.payload]), [['initialize', undefined], ['open-link', 'https://github.com/yutigi/TerminalCanvas/releases/tag/v0.2.0']]);
});

test('a terminal request opens a started card beside its parent, joined by an undoable arrow', async () => {
    const workspace = createWorkspace();
    const parent = createCard({ title: 'Planner', x: 100, y: 50 });
    workspace.cards.push(parent);
    const respond = (action, payload) => action === 'create-card' ? { card: createCard(payload) } : action === 'start' ? { cwd: payload.card.cwd } : null;
    const { context, calls, elements, bridge } = await boot(workspace, { respond, terminals: true });
    const flush = () => vm.runInContext('terminalRequests', context);
    bridge.event({ type: 'launch', id: parent.id, profile: 'claude', title: 'Handover', cwd: '/repo', command: 'claude "Read the handover"' });
    await flush();
    const created = structuredClone(calls.find(c => c.action === 'create-card').payload);
    assert.deepEqual(created, { profile: 'claude', title: 'Handover', cwd: '/repo', command: 'claude "Read the handover"', x: 840, y: 50 });
    const cards = json(context, 'workspace.cards');
    assert.equal(cards.length, 2);
    const child = cards[1];
    assert.equal(child.title, 'Handover');
    const arrow = json(context, 'workspace.items[0]');
    assert.deepEqual({ ...arrow, id: undefined }, { id: undefined, type: 'line', start: { id: parent.id }, end: { id: child.id }, arrow: true });
    assert.equal(elements.get('#line-layer').childElementCount, 1);
    assert.equal(calls.filter(c => c.action === 'start').at(-1).payload.card.id, child.id, 'the new terminal starts');
    assert.equal(vm.runInContext('selected', context), child.id);
    assert.match(elements.get('#toast').textContent, /Planner opened a new terminal: Handover/);
    vm.runInContext('undo()', context);
    assert.equal(json(context, 'workspace.items').length, 0, 'undo removes the arrow');
    assert.equal(json(context, 'workspace.cards').length, 2, 'but never closes the terminal');

    bridge.event({ type: 'launch', id: 'closed-terminal', profile: 'shell', title: 'Ignored', cwd: '/repo', command: '' });
    await flush();
    assert.equal(calls.filter(c => c.action === 'create-card').length, 1, 'requests from closed terminals are dropped');
});

test('internal and external terminal requests can exceed 24 cards', async () => {
    const workspace = createWorkspace();
    for (let index = 0; index < 24; index++) workspace.cards.push(createCard({ x: index * 700, y: 0 }));
    const respond = (action, payload) => action === 'create-card' ? { card: createCard(payload) } : null;
    const { context, calls, bridge } = await boot(workspace, { respond, terminals: true });
    for (const external of [false, true]) {
        const request = external ? 'req-external' : 'req-internal';
        bridge.event({ type: 'launch', id: workspace.cards[0].id, parent: workspace.cards[0].id, external, request, profile: 'shell', title: 'Worker', cwd: '/repo', command: '' });
        await vm.runInContext('terminalRequests', context);
        const child = json(context, 'workspace.cards').at(-1);
        assert.deepEqual(structuredClone(calls.filter(c => c.action === 'launch-result').at(-1).payload), { request, card: child.id, parent: workspace.cards[0].id });
        assert.equal(calls.filter(c => c.action === 'start').at(-1).payload.card.id, child.id);
    }
    assert.equal(json(context, 'workspace.cards.length'), 26);
    assert.equal(calls.filter(c => c.action === 'create-card').length, 2);
});

test('programs outside the canvas open terminals in view, beside a named parent when it exists', async () => {
    const workspace = createWorkspace();
    const parent = createCard({ title: 'Lead', x: 100, y: 50 });
    workspace.cards.push(parent);
    const respond = (action, payload) => action === 'create-card' ? { card: createCard(payload) } : action === 'start' ? { cwd: payload.card.cwd } : null;
    const { context, calls, elements, bridge } = await boot(workspace, { respond, terminals: true });
    const flush = () => vm.runInContext('terminalRequests', context);
    const request = extra => ({ type: 'launch', external: true, profile: 'codex', title: 'Worker', cwd: '/repo', command: 'codex', ...extra });
    const lastResult = () => structuredClone(calls.filter(c => c.action === 'launch-result').at(-1).payload);

    bridge.event(request({ request: 'req-alone' }));
    await flush();
    assert.deepEqual(Object.keys(lastResult()), ['request', 'card'], 'no parent is reported without one');
    const standalone = structuredClone(calls.filter(c => c.action === 'create-card').at(-1).payload);
    const center = json(context, 'viewportCenterWorld()');
    assert.deepEqual({ x: standalone.x, y: standalone.y }, json(context, `Geometry.placeNear(${JSON.stringify(center)}, { w: 660, h: 430 }, [${JSON.stringify(parent)}].map(boundsOf))`));
    assert.equal(json(context, 'workspace.items').length, 0, 'no parent, no arrow');
    assert.match(elements.get('#toast').textContent, /A program opened a new terminal: Worker/);

    bridge.event(request({ request: 'req-child', parent: parent.id, title: 'Child' }));
    await flush();
    const child = json(context, 'workspace.cards').at(-1);
    assert.deepEqual(lastResult(), { request: 'req-child', card: child.id, parent: parent.id });
    assert.equal(child.title, 'Child');
    assert.deepEqual(json(context, 'workspace.items').map(({ start, end }) => ({ start, end })), [{ start: { id: parent.id }, end: { id: child.id } }]);
    assert.match(elements.get('#toast').textContent, /Lead opened a new terminal: Child/);

    bridge.event(request({ request: 'req-orphan', parent: 'closed-card', title: 'Orphan' }));
    await flush();
    assert.equal(lastResult().parent, undefined, 'an unknown parent is not reported as the one used');
    assert.equal(json(context, 'workspace.cards').at(-1).title, 'Orphan', 'an unknown parent still opens the terminal');
    assert.equal(json(context, 'workspace.items').length, 1, 'but without an arrow');
    assert.equal(calls.filter(c => c.action === 'start').length, 3);
});

test('terminal requests that arrive before the workspace loads wait for it', async () => {
    const workspace = createWorkspace();
    let finishInitialize;
    const respond = (action, payload) => action === 'initialize' ? new Promise(resolve => { finishInitialize = resolve; })
        : action === 'create-card' ? { card: createCard(payload) } : null;
    const { context, calls, bridge } = await boot(workspace, { respond });
    bridge.event({ type: 'launch', external: true, profile: 'shell', title: 'Early', cwd: '/repo', command: '' });
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(calls.some(c => c.action === 'create-card'), false);
    finishInitialize({ workspace: structuredClone(workspace), profiles: PROFILES, home: '', platform: 'win32' });
    await new Promise(resolve => setImmediate(resolve));
    await vm.runInContext('terminalRequests', context).catch(() => {});
    assert.equal(calls.filter(c => c.action === 'create-card').length, 1);
});

test('every terminal request reports its card or why nothing opened, and starts with its request ID', async () => {
    const workspace = createWorkspace();
    const parent = createCard({ title: 'Agent', x: 0, y: 0 });
    workspace.cards.push(parent);
    let failStart = false;
    const respond = (action, payload) => action === 'create-card' ? { card: createCard(payload) }
        : action === 'start' ? (failStart ? { error: 'Working directory is unavailable.' } : { cwd: payload.card.cwd }) : null;
    const { context, calls, bridge } = await boot(workspace, { respond, terminals: true });
    const flush = () => vm.runInContext('terminalRequests', context);
    const results = () => structuredClone(calls.filter(c => c.action === 'launch-result').map(c => c.payload));
    const launch = extra => ({ type: 'launch', id: parent.id, profile: 'shell', title: 'Worker', cwd: '/repo', command: 'ls', ...extra });

    bridge.event(launch({ request: 'req-opened' }));
    await flush();
    const child = json(context, 'workspace.cards').at(-1);
    assert.equal(structuredClone(calls.find(c => c.action === 'start' && c.payload.card.id === child.id).payload).launch, 'req-opened');
    assert.deepEqual(results(), [{ request: 'req-opened', card: child.id, parent: parent.id }]);

    failStart = true;
    bridge.event(launch({ request: 'req-start-failed' }));
    await flush();
    assert.deepEqual(results().at(-1), { request: 'req-start-failed', error: 'Working directory is unavailable.' });

    bridge.event(launch({ request: 'req-closed', id: 'closed-card' }));
    await flush();
    assert.deepEqual(results().at(-1), { request: 'req-closed', error: 'The terminal that asked for a new terminal has closed.' });

    for (let index = workspace.cards.length; vm.runInContext('workspace.cards.length', context) < 24; index++) {
        vm.runInContext(`{ const card = ${JSON.stringify(createCard({ x: 5000 + index * 700 }))}; workspace.cards.push(card); mount(card); }`, context);
    }
    failStart = false;
    bridge.event(launch({ request: 'req-beyond-24' }));
    await flush();
    const beyond = json(context, 'workspace.cards').at(-1);
    assert.deepEqual(results().at(-1), { request: 'req-beyond-24', card: beyond.id, parent: parent.id });
    assert.equal(json(context, 'workspace.cards.length'), 25);
    assert.equal(results().length, 4, 'one report per request');
});

// Directional keyboard navigation between terminals (#26).
function navigationKey(context, key, values = {}) {
    const event = { type: 'keydown', key, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, repeat: false,
        target: context.viewport, prevented: false, preventDefault() { this.prevented = true; }, ...values };
    for (const handler of vm.runInContext('document', context).listeners.get('keydown')) handler(event);
    return event;
}
// Ctrl+Alt+Shift: with an arrow key, the chord that moves between terminals.
const NAV_CHORD = Object.freeze({ ctrlKey: true, altKey: true, shiftKey: true });
const insideTerminal = id => ({ closest: selector => (selector.includes('.terminal-card') ? { dataset: { id } } : selector.includes('.xterm') ? {} : null) });

function sidebarStorage(initial) {
    const values = new Map(initial === undefined ? [] : [['terminal-canvas.sidebar.v1', initial]]);
    return { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) };
}
function sidebarViewport({ elements }) {
    Object.defineProperty(elements.get('#viewport'), 'clientWidth', {
        get: () => elements.get('#sidebar').hidden ? 1350 : 1100
    });
}
test('switching canvases restores Focus sidebar visibility without camera drift or losing a temporary reveal', async () => {
    const board = twoCanvases();
    const app = await boot(board, { terminals: true }); sidebarViewport(app);
    const { context, elements, document } = app;
    vm.runInContext('setFocus(workspace.cards[0].id)', context);
    const focusedCamera = json(context, 'workspace.camera');
    assert.equal(elements.get('#sidebar').hidden, true);
    for (let trip = 0; trip < 3; trip++) {
        vm.runInContext("switchCanvas('canvas-1')", context);
        assert.equal(elements.get('#sidebar').hidden, false);
        assert.deepEqual(json(context, 'workspace.camera'), board.canvases[1].camera);
        vm.runInContext("switchCanvas('canvas-0')", context);
        assert.equal(elements.get('#sidebar').hidden, true);
        assert.deepEqual(json(context, 'workspace.camera'), focusedCamera);
    }
    elements.get('#sidebar-toggle').click();
    const revealedCamera = json(context, 'workspace.camera');
    vm.runInContext("switchCanvas('canvas-1'); switchCanvas('canvas-0')", context);
    assert.equal(elements.get('#sidebar').hidden, false, 'The Focus visit keeps its temporary reveal');
    assert.deepEqual(json(context, 'workspace.camera'), revealedCamera);
    assert.equal(json(context, 'focused'), board.cards[0].id);
    vm.runInContext(`
        const typingSession = sessions.get(selected);
        typingSession.status = 'running';
        typingSession.terminal.focus = () => {
            globalThis.typingRestored = true;
            document.activeElement = { closest: selector => selector === '.xterm' ? {} : null };
        };
        setFocus(null); setFocus(workspace.cards[0].id);
        globalThis.typingRestored = false;
        switchCanvas('canvas-1');
    `, context);
    const selector = outlineOpen(elements, 0), toggle = elements.get('#sidebar-toggle');
    elements.get('#sidebar').append(elements.get('#outline'));
    selector.closest = query => query === '.canvas-manager' ? {} : null;
    selector.focus();
    const focusToggle = toggle.focus.bind(toggle);
    toggle.focus = () => { focusToggle(); document.dispatch('focusin', { target: toggle }); };
    vm.runInContext("switchCanvas('canvas-0')", context);
    assert.equal(json(context, 'globalThis.typingRestored'), true, 'Hiding the selector restores keyboard focus to the running terminal');
});
test('sidebar toggling preserves the world center, refreshes minimap and dimensions, and refits running PTYs', async () => {
    const board = createWorkspace(); board.cards.push(createCard()); board.camera = { x: 30, y: 50, z: .65 };
    const app = await boot(board, { terminals: true }); sidebarViewport(app);
    const { context, elements, frames, calls } = app;
    vm.runInContext(`
        globalThis.resizes = []; globalThis.proposals = 0;
        const session = sessions.get(workspace.cards[0].id);
        session.status = 'running'; session.element.offsetWidth = 660; session.element.offsetHeight = 430;
        session.fit = { proposeDimensions() { proposals++; return { cols: viewport.clientWidth > 1100 ? 100 : 80, rows: 24 }; } };
        bridge.resize = (id, cols, rows) => resizes.push({ id, cols, rows });
    `, context);
    const center = () => json(context, '({ x: (viewport.clientWidth / 2 - workspace.camera.x) / workspace.camera.z, y: (viewport.clientHeight / 2 - workspace.camera.y) / workspace.camera.z })');
    const before = center(), miniBefore = json(context, 'minimapLayout.viewport.w');
    elements.get('#sidebar-toggle').click();
    assert.equal(elements.get('#sidebar').hidden, true);
    assert.equal(elements.get('#sidebar-toggle').attributes.get('aria-expanded'), 'false');
    assert.equal(elements.get('#sidebar-toggle').attributes.get('aria-label'), 'Show sidebar');
    assert.equal(elements.get('#sidebar-toggle-label').textContent, 'Show sidebar');
    assert.deepEqual(center(), before);
    assert.ok(json(context, 'minimapLayout.viewport.w') > miniBefore);
    for (const callback of frames.splice(0)) callback();
    assert.equal(json(context, 'resizes.at(-1).cols'), 100);
    elements.get('#sidebar-toggle').click();
    assert.equal(elements.get('#sidebar-toggle-label').textContent, 'Hide sidebar');
    for (const callback of frames.splice(0)) callback();
    assert.deepEqual(center(), before);
    assert.equal(json(context, 'resizes.at(-1).cols'), 80);
    assert.equal(json(context, 'workspace.camera.z'), .65);
    assert.deepEqual(calls.map(call => call.action), ['initialize'], 'UI toggles do not autosave or call the host');
});

test('folded canvases keep their counts, persist across workspaces and restarts, and stay out of the workspace file', async () => {
    const storage = sidebarStorage('{"collapsed":false,"workspace":true,"profiles":true,"outline":true}'), board = twoCanvases();
    const { elements, document, context } = await boot(board, { localStorage: storage });
    const fold = index => outlineCanvases(elements)[index].children[0].children[0];
    assert.equal(elements.get('#sidebar').hidden, false, 'preferences of the earlier collapsible sections hide nothing');
    fold(1).focus(); fold(1).click();
    assert.equal(document.activeElement, fold(1));
    assert.equal(outlineCanvases(elements)[1].children[1].hidden, true);
    assert.equal(fold(1).getAttribute('aria-expanded'), 'false');
    assert.equal(outlineOpen(elements, 1).children[2].textContent, '1', 'a folded canvas still says how many terminals it has');
    assert.equal(outlineCanvases(elements)[0].children[1].hidden, false);
    assert.deepEqual(JSON.parse(storage.getItem('terminal-canvas.sidebar.v1')), { collapsed: false, folded: ['canvas-1'] });
    assert.deepEqual(Object.keys(json(context, 'workspaceSnapshot()')).sort(), Object.keys(board).sort());
    vm.runInContext('loadWorkspace(JSON.parse(JSON.stringify(workspaceSnapshot())))', context);
    assert.equal(outlineCanvases(elements)[1].children[1].hidden, true);
    const restarted = await boot(board, { localStorage: storage });
    assert.deepEqual(outlineCanvases(restarted.elements).map(group => group.children[1].hidden), [false, true]);
    outlineCanvases(restarted.elements)[1].children[0].children[0].click();
    assert.deepEqual(JSON.parse(storage.getItem('terminal-canvas.sidebar.v1')), { collapsed: false, folded: [] });
    // Hiding the sidebar moves the keyboard to the button that shows it again.
    elements.get('#sidebar').append(elements.get('#outline'));
    fold(0).focus(); elements.get('#sidebar-toggle').click();
    assert.equal(document.activeElement, elements.get('#sidebar-toggle'));
});

test('the sidebar opens a terminal on any canvas and leaves the Focus view of the canvas it came from', async () => {
    const board = twoCanvases(), [first, second] = board.cards;
    const { elements, context, calls } = await boot(board, { terminals: true });
    assert.deepEqual([outlineTitles(elements, 0), outlineTitles(elements, 1)], [['Foreground'], ['Background']]);
    assert.ok(outlineTerminals(elements, 0)[0].classList.contains('selected'));
    assert.equal(outlineTerminals(elements, 1)[0].classList.contains('selected'), false, 'only the current canvas shows its selection');
    assert.deepEqual(outlineCanvases(elements).map(group => group.children[0].children[2].hidden), [false, true], 'actions belong to the current canvas');
    vm.runInContext('setFocus(workspace.cards[0].id)', context);
    outlineTerminals(elements, 1)[0].click();
    assert.equal(json(context, 'activeCanvas.id'), 'canvas-1');
    assert.equal(json(context, 'selected'), second.id);
    assert.equal(json(context, 'focused'), null);
    assert.equal(json(context, 'canvasStates[0].focused'), first.id);
    assert.equal(outlineOpen(elements, 1).getAttribute('aria-current'), 'true');
    assert.equal(outlineTerminals(elements, 1)[0].getAttribute('aria-current'), 'true');
    // Opening one on a canvas in Focus shows it on the board, like any terminal of the current canvas.
    outlineTerminals(elements, 0)[0].click();
    assert.equal(json(context, 'activeCanvas.id'), 'canvas-0');
    assert.equal(json(context, 'focused'), null);
    assert.equal(json(context, 'selected'), first.id);
    outlineOpen(elements, 1).click();
    assert.equal(json(context, 'activeCanvas.id'), 'canvas-1');
    vm.runInContext('formBusy = true', context);
    outlineTerminals(elements, 0)[0].click();
    assert.equal(json(context, 'activeCanvas.id'), 'canvas-1', 'a busy board stays on its canvas');
    assert.deepEqual(calls.map(call => call.action), ['initialize'], 'browsing starts and stops nothing');
});

test('sidebar search covers every canvas, looks inside folded ones, and restores them when cleared', async () => {
    const board = twoCanvases(); board.cards[1].cwd = '/repo/api';
    const { elements, context } = await boot(board, { localStorage: sidebarStorage('{"folded":["canvas-1"]}') });
    const search = elements.get('#search'), type = text => { search.value = text; search.oninput(); };
    type('API');
    assert.equal(outlineCanvases(elements).length, 1);
    assert.deepEqual(outlineTitles(elements, 0), ['Background']);
    assert.equal(outlineCanvases(elements)[0].children[1].hidden, false);
    assert.equal(outlineCanvases(elements)[0].children[0].children[0].disabled, true, 'a search result cannot be folded away');
    type('nothing like this');
    assert.deepEqual(outlineCanvases(elements).map(node => node.textContent), ['No matching terminals.']);
    type('  ');
    assert.deepEqual(outlineCanvases(elements).map(group => group.children[1].hidden), [false, true]);
    vm.runInContext("createCanvas('Notes')", context);
    assert.deepEqual(outlineTitles(elements, 2), ['No terminals yet']);
});

test('background output and titles update the sidebar in place, keeping the keyboard and the row under the pointer', async () => {
    const board = twoCanvases(), [first, second] = board.cards;
    Object.assign(second, { title: 'repo · Codex', titleMode: 'automatic' });
    const { elements, document, context, onEvent } = await boot(board, { terminals: true });
    const groups = [...outlineCanvases(elements)], row = outlineTerminals(elements, 1)[0];
    vm.runInContext(`sessions.get('${second.id}').terminal.write = (data, done) => done()`, context);
    row.focus();
    const focusCount = row.focusCount;
    onEvent({ type: 'data', id: second.id, data: 'x' });
    onEvent({ type: 'title', id: second.id, title: 'Fix the build', titleMode: 'automatic', titleRevision: 1 });
    vm.runInContext(`setStatus(anyCard('${second.id}'), 'running')`, context);
    assert.equal(outlineTerminals(elements, 1)[0], row);
    assert.deepEqual(outlineCanvases(elements), groups);
    assert.equal(row.children[1].textContent, 'Fix the build');
    assert.equal(row.getAttribute('aria-label'), 'Fix the build, New output');
    assert.equal(document.activeElement, row);
    assert.equal(row.focusCount, focusCount);
    // Reordering moves the focused row with its canvas.
    vm.runInContext('reorderCanvas(1)', context);
    assert.deepEqual(outlineCanvases(elements), [groups[1], groups[0]]);
    assert.equal(document.activeElement, row);
    vm.runInContext(`canvasStates[1].board.cards[0].profile = 'codex'; refresh()`, context);
    assert.equal(outlineTerminals(elements, 1)[0].children[0].textContent, PROFILES.find(profile => profile.id === 'codex').initials);
    assert.equal(outlineTerminals(elements, 1)[0].dataset.terminal, first.id);
});

test('output never hides a bell, nothing hides an exit, and visiting the canvas clears every mark', async () => {
    const board = twoCanvases(), id = board.cards[1].id;
    const { elements, context } = await boot(board, { terminals: true });
    const marks = () => [outlineActivity(elements, 1), outlineTerminals(elements, 1)[0].children[2].title];
    for (const [activity, expected] of [['New output', 'New output'], ['Bell', 'Bell'], ['New output', 'Bell'], ['Exited', 'Exited'], ['Bell', 'Exited']]) {
        vm.runInContext(`markCanvasActivity(sessions.get('${id}'), '${activity}')`, context);
        assert.deepEqual(marks(), [expected, expected]);
    }
    vm.runInContext("switchCanvas('canvas-1')", context);
    assert.deepEqual(marks(), ['', 'idle']);
    vm.runInContext(`markCanvasActivity(sessions.get('${id}'), 'Bell')`, context);
    assert.deepEqual(marks(), ['', 'idle'], 'a visible terminal needs no mark');
});

test('sidebar menus open one at a time, follow the arrow keys, and give the keyboard back', async () => {
    const { elements, document, documentListeners, context } = await boot(createWorkspace());
    const launch = elements.get('#profiles-toggle'), profiles = elements.get('#profile-list'), menu = elements.get('#workspace-menu');
    const press = key => profiles.dispatch('keydown', { key });
    launch.click();
    assert.equal(profiles.hidden, false);
    assert.equal(launch.getAttribute('aria-expanded'), 'true');
    assert.equal(document.activeElement, profiles.children[0]);
    for (const [key, index] of [['ArrowDown', 1], ['ArrowUp', 0], ['ArrowUp', PROFILES.length - 1], ['ArrowDown', 0], ['End', PROFILES.length - 1], ['Home', 0]]) {
        press(key); assert.equal(document.activeElement, profiles.children[index], key);
    }
    press('Escape');
    assert.equal(profiles.hidden, true);
    assert.equal(document.activeElement, launch);
    assert.equal(launch.getAttribute('aria-expanded'), 'false');
    launch.click(); elements.get('#workspace-toggle').click();
    assert.deepEqual([profiles.hidden, menu.hidden], [true, false]);
    elements.get('#workspace-toggle').click();
    assert.equal(menu.hidden, true, 'the button closes its own menu');
    const actions = outlineCanvases(elements)[0].children[0].children[2];
    actions.click();
    assert.equal(elements.get('#canvas-actions').hidden, false);
    elements.get('#settings-menu').hidden = true; elements.get('#settings').click();
    assert.equal(elements.get('#canvas-actions').hidden, true, 'the footer menus close it');
    actions.click();
    for (const target of [actions, elements.get('#canvas-actions'), elements.get('#viewport')]) {
        document.dispatch('pointerdown', { target });
        assert.equal(elements.get('#canvas-actions').hidden, target === elements.get('#viewport'));
    }
    // Choosing an item closes the menu first, so a dialog returns to the button that opened it.
    launch.click();
    const item = profiles.children[1]; item.closest = () => item;
    profiles.dispatch('click', { target: item }); item.click();
    assert.equal(profiles.hidden, true);
    assert.equal(launch.focusCount > 1, true);
    assert.equal(elements.get('#launch-dialog').open, true);
    assert.equal(elements.get('#profile').value, PROFILES[1].id);
    elements.get('#launch-dialog').close();
    launch.click(); elements.get('#sidebar-toggle').click();
    assert.equal(profiles.hidden, true, 'hiding the sidebar closes its menu');
});

test('the sidebar names the workspace as it is edited and a viewer cannot open its file menu', async () => {
    const board = createWorkspace(); board.name = 'Release week';
    const { elements } = await boot(board);
    assert.equal(elements.get('#sidebar-workspace-name').textContent, 'Release week');
    elements.get('#workspace-name').value = 'Next week'; elements.get('#workspace-name').oninput();
    assert.equal(elements.get('#sidebar-workspace-name').textContent, 'Next week');
    for (const role of ['control', 'view']) {
        const remote = await boot(board, { remote: true, role });
        assert.equal(!!remote.elements.get('#workspace-toggle').disabled, role === 'view');
        if (role === 'view') continue;
        remote.elements.get('#workspace-toggle').click();
        assert.equal(remote.elements.get('#workspace-menu').hidden, false);
        remote.onEvent({ type: 'remote-disconnected', message: 'Disconnected' });
        assert.equal(remote.elements.get('#workspace-menu').hidden, true, 'a lost connection leaves no actions open');
        assert.equal(remote.elements.get('#workspace-toggle').disabled, true);
    }
});

test('slash reveals the sidebar before focusing search, including in Focus mode', async () => {
    const board = createWorkspace(); board.cards.push(createCard());
    const app = await boot(board, { localStorage: sidebarStorage() });
    const { context, elements, document } = app;
    context.viewport = elements.get('#viewport');
    elements.get('#sidebar-toggle').click();
    const search = elements.get('#search'), originalFocus = search.focus.bind(search);
    search.focus = () => {
        assert.equal(elements.get('#sidebar').hidden, false);
        originalFocus();
    };
    assert.equal(navigationKey(context, '/').prevented, true);
    assert.equal(document.activeElement, search);
    vm.runInContext('setFocus(workspace.cards[0].id)', context);
    assert.equal(elements.get('#sidebar').hidden, true);
    navigationKey(context, '/');
    assert.equal(elements.get('#sidebar').hidden, false);
    assert.equal(json(context, '!!focused'), true, 'search leaves the terminal in Focus mode');
    const count = search.focusCount;
    for (const selector of ['input', 'textarea', '.xterm', '[contenteditable="true"]']) {
        navigationKey(context, '/', { target: { closest: query => query.includes(selector) ? {} : null } });
    }
    assert.equal(search.focusCount, count, 'slash in editors and terminals stays there');
});

test('Focus hides the sidebar temporarily, restores manual state, and keeps its toggle available', async () => {
    const storage = sidebarStorage(), board = createWorkspace(); board.cards.push(createCard(), createCard());
    const app = await boot(board, { localStorage: storage }); sidebarViewport(app);
    const { context, elements } = app;
    const original = json(context, 'workspace.camera');
    vm.runInContext('setFocus(workspace.cards[0].id); setFocus(workspace.cards[1].id)', context);
    assert.equal(elements.get('#sidebar').hidden, true);
    assert.equal(storage.getItem('terminal-canvas.sidebar.v1'), null, 'automatic hiding never persists');
    vm.runInContext('setFocus(null)', context);
    assert.equal(elements.get('#sidebar').hidden, false);
    assert.deepEqual(json(context, 'workspace.camera'), original);
    elements.get('#sidebar-toggle').click();
    vm.runInContext('setFocus(workspace.cards[0].id); setFocus(null)', context);
    assert.equal(elements.get('#sidebar').hidden, true, 'manual hiding survives Focus');
    vm.runInContext('setFocus(workspace.cards[0].id)', context);
    elements.get('#sidebar-toggle').click();
    assert.equal(elements.get('#sidebar').hidden, false, 'the toggle reveals the sidebar during Focus');
    vm.runInContext('setFocus(workspace.cards[1].id)', context);
    assert.equal(elements.get('#sidebar').hidden, false, 'switching focused terminals preserves the override');
    assert.equal(JSON.parse(storage.getItem('terminal-canvas.sidebar.v1')).collapsed, true);
    vm.runInContext('setFocus(null)', context);
    assert.equal(elements.get('#sidebar').hidden, true, 'leaving Focus restores the saved hidden preference');
    vm.runInContext('setFocus(workspace.cards[0].id)', context);
    assert.equal(elements.get('#sidebar').hidden, true, 'a new Focus visit hides it again');
    vm.runInContext('setFocus(null)', context);
    elements.get('#sidebar-toggle').click();
    vm.runInContext('setFocus(workspace.cards[0].id)', context);
    elements.get('#sidebar-toggle').click();
    elements.get('#sidebar-toggle').click();
    vm.runInContext('setFocus(null)', context);
    assert.equal(elements.get('#sidebar').hidden, false, 'leaving Focus restores the saved visible preference');
});

test('Ctrl/Cmd Shift B bypasses xterm and toggles once, while composing, Alt, and dialogs stay untouched', async () => {
    const board = createWorkspace(); board.cards.push(createCard());
    const { context, elements } = await boot(board, { terminals: true });
    context.viewport = elements.get('#viewport');
    const terminal = vm.runInContext('sessions.get(workspace.cards[0].id).terminal', context);
    for (const modifier of ['ctrlKey', 'metaKey']) {
        const key = { type: 'keydown', key: 'B', shiftKey: true, [modifier]: true, target: insideTerminal(board.cards[0].id) };
        assert.equal(terminal.keyHandler(key), false);
        const before = elements.get('#sidebar').hidden;
        assert.equal(navigationKey(context, 'B', key).prevented, true);
        assert.equal(elements.get('#sidebar').hidden, !before);
        navigationKey(context, 'B', { ...key, repeat: true });
        assert.equal(elements.get('#sidebar').hidden, !before);
        for (const extra of [{ isComposing: true }, { altKey: true }]) {
            assert.equal(terminal.keyHandler({ ...key, ...extra }), true);
            navigationKey(context, 'B', { ...key, ...extra });
            assert.equal(elements.get('#sidebar').hidden, !before);
        }
        elements.get('#info-dialog').showModal(); navigationKey(context, 'B', key);
        assert.equal(elements.get('#sidebar').hidden, !before);
        elements.get('#info-dialog').close();
    }
});

test('sidebar preferences tolerate invalid or blocked storage and camera compensation stays host-valid', async () => {
    for (const [value, folded] of [['not JSON', []], ['null', []], ['[]', []], ['{"collapsed":"true","folded":"canvas-1","extra":true}', []],
        ['{"folded":[1,null,"canvas-1",{}]}', ['canvas-1']], [JSON.stringify({ folded: Array.from({ length: 205 }, (_, i) => `c${i}`) }), Array.from({ length: 200 }, (_, i) => `c${i + 5}`)]]) {
        const { elements, context } = await boot(twoCanvases(), { localStorage: sidebarStorage(value) });
        assert.equal(elements.get('#sidebar').hidden, false);
        assert.deepEqual(json(context, 'sidebarPreferences'), { collapsed: false, folded });
        outlineCanvases(elements)[0].children[0].children[0].click();
        assert.deepEqual(json(context, 'sidebarPreferences.folded'), [...folded, 'canvas-0'].slice(-200), 'the newest folds are the ones kept');
    }
    const app = await boot(createWorkspace(), { localStorage: { getItem() { throw Error('blocked'); }, setItem() { throw Error('full'); } } });
    sidebarViewport(app);
    vm.runInContext('workspace.camera.x = 100000', app.context);
    assert.doesNotThrow(() => app.elements.get('#sidebar-toggle').click());
    assert.equal(app.elements.get('#sidebar').hidden, true);
    assert.equal(json(app.context, 'workspace.camera.x'), 100000);
});

function viewStorage(initial) {
    const values = new Map(initial === undefined ? [] : [['terminal-canvas.view.v1', initial]]);
    return { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) };
}
// Hiding the top bar gives its height to the canvas; hiding the sidebar gives its width.
function chromeViewport({ elements }) {
    const viewport = elements.get('#viewport');
    Object.defineProperty(viewport, 'clientWidth', { get: () => elements.get('#sidebar').hidden ? 1350 : 1100 });
    Object.defineProperty(viewport, 'clientHeight', { get: () => elements.get('#topbar').hidden ? 860 : 720 });
}
test('hiding the top bar grows the canvas without moving the board, refits terminals, and persists', async () => {
    const storage = viewStorage(), board = createWorkspace(); board.cards.push(createCard()); board.camera = { x: 30, y: 50, z: .65 };
    const app = await boot(board, { terminals: true, localStorage: storage }); chromeViewport(app);
    const { context, elements, frames, calls, document } = app;
    vm.runInContext(`
        globalThis.resizes = [];
        const session = sessions.get(workspace.cards[0].id);
        session.status = 'running'; session.element.offsetWidth = 660; session.element.offsetHeight = 430;
        session.fit = { proposeDimensions() { return { cols: 80, rows: viewport.clientHeight > 720 ? 30 : 24 }; } };
        bridge.resize = (id, cols, rows) => resizes.push({ id, cols, rows });
    `, context);
    const center = () => json(context, '({ x: (viewport.clientWidth / 2 - workspace.camera.x) / workspace.camera.z, y: (viewport.clientHeight / 2 - workspace.camera.y) / workspace.camera.z })');
    const before = center(), cards = json(context, 'workspace.cards');
    const menu = elements.get('#view-menu'), button = elements.get('#view-menu-button');
    assert.equal(menu.hidden, true);
    assert.equal(elements.get('#topbar-toggle-label').textContent, 'Hide top bar');
    button.click();
    assert.equal(menu.hidden, false);
    assert.equal(button.attributes.get('aria-expanded'), 'true');
    assert.equal(document.activeElement, elements.get('#topbar-toggle'));
    elements.get('#topbar-toggle').click();
    for (const selector of ['#topbar', '#canvas-bar']) assert.equal(elements.get(selector).hidden, true, `${selector} collapses`);
    assert.equal(menu.hidden, true, 'choosing an item closes the menu');
    assert.equal(document.activeElement, button);
    assert.equal(elements.get('#topbar-toggle-label').textContent, 'Show top bar');
    assert.equal(elements.get('#topbar-toggle').attributes.get('aria-expanded'), 'false');
    assert.equal(elements.get('#sidebar').hidden, false, 'the sidebar is independent of the top bar');
    assert.deepEqual(center(), before);
    assert.equal(json(context, 'workspace.camera.z'), .65);
    for (const callback of frames.splice(0)) callback();
    assert.equal(json(context, 'resizes.at(-1).rows'), 30, 'running terminals refit to the taller canvas');
    assert.deepEqual(JSON.parse(storage.getItem('terminal-canvas.view.v1')), { topBarHidden: true, terminalTitlesHidden: false, createToolbarHidden: false, createToolbarPosition: null });

    // Both kinds of chrome hidden: the View menu restores either one.
    button.click(); elements.get('#view-sidebar-toggle').click();
    assert.equal(elements.get('#sidebar').hidden, true);
    assert.equal(elements.get('#view-sidebar-toggle-label').textContent, 'Show sidebar');
    assert.equal(elements.get('#sidebar-toggle-label').textContent, 'Show sidebar');
    assert.equal(elements.get('#topbar').hidden, true, 'the top bar is independent of the sidebar');
    assert.deepEqual(center(), before);
    button.click(); elements.get('#topbar-toggle').click();
    assert.equal(elements.get('#topbar').hidden, false);
    assert.equal(elements.get('#canvas-bar').hidden, false);
    assert.equal(elements.get('#sidebar').hidden, true);
    for (const callback of frames.splice(0)) callback();
    assert.equal(json(context, 'resizes.at(-1).rows'), 24);
    assert.deepEqual(center(), before);
    assert.deepEqual(json(context, 'workspace.cards'), cards, 'toggling never changes the board layout');
    assert.equal(json(context, 'boardHistory.undo.length'), 0, 'toggling adds no undo history');
    assert.deepEqual(calls.map(call => call.action), ['initialize'], 'toggling neither autosaves nor stops terminals');

    button.click(); elements.get('#topbar-toggle').click();
    const restarted = await boot(createWorkspace(), { localStorage: storage });
    for (const selector of ['#topbar', '#canvas-bar']) assert.equal(restarted.elements.get(selector).hidden, true, 'the preference survives a restart');
    assert.equal(restarted.elements.get('#topbar-toggle-label').textContent, 'Show top bar');
});
test('Focus and workspace loads keep the hidden top bar, and hidden focus moves to the View button', async () => {
    const board = createWorkspace(); board.cards.push(createCard(), createCard());
    const app = await boot(board, { localStorage: viewStorage('{"topBarHidden":true}') }); chromeViewport(app);
    const { context, elements, document } = app;
    assert.equal(elements.get('#topbar').hidden, true);
    vm.runInContext('setFocus(workspace.cards[0].id)', context);
    assert.equal(elements.get('#topbar').hidden, true, 'Focus does not reveal the top bar');
    vm.runInContext('setFocus(null)', context);
    assert.equal(elements.get('#topbar').hidden, true);
    vm.runInContext('loadWorkspace(JSON.parse(JSON.stringify(workspace)))', context);
    assert.equal(elements.get('#topbar').hidden, true, 'the preference belongs to the app, not the workspace');
    // Hiding the sidebar while the top bar hides its toggle sends focus to the View button instead.
    elements.get('#sidebar').append(elements.get('#search'));
    elements.get('#search').focus();
    elements.get('#sidebar-toggle').click();
    assert.equal(document.activeElement, elements.get('#view-menu-button'));
    // Hiding the top bar while one of its controls has focus does the same.
    elements.get('#view-menu-button').click(); elements.get('#topbar-toggle').click();
    elements.get('#topbar').append(elements.get('#workspace-name'));
    elements.get('#workspace-name').focus();
    elements.get('#view-menu-button').click(); elements.get('#topbar-toggle').click();
    assert.equal(elements.get('#topbar').hidden, true);
    assert.equal(document.activeElement, elements.get('#view-menu-button'));
});
test('the View menu lists canvases, switches them with the top bar hidden, and dismisses like Settings', async () => {
    const app = await boot(twoCanvases(), { localStorage: viewStorage('{"topBarHidden":true}') });
    const { context, elements, document } = app;
    const menu = elements.get('#view-menu'), button = elements.get('#view-menu-button'), list = elements.get('#view-canvases');
    button.click();
    assert.deepEqual(list.children.map(item => [item.textContent, item.getAttribute('role'), item.getAttribute('aria-checked')]),
        [['Project 0', 'menuitemradio', 'true'], ['Project 1', 'menuitemradio', 'false']]);
    // A rename while the menu is open shows at once; a closed menu does no work for background output.
    vm.runInContext("canvasStates[1].name = 'Renamed'; renderCanvases()", context);
    assert.equal(list.children[1].textContent, 'Renamed');
    list.children[1].click();
    assert.equal(json(context, 'activeCanvas.id'), 'canvas-1');
    assert.equal(menu.hidden, true);
    assert.equal(document.activeElement, elements.get('#viewport'));
    assert.equal(elements.get('#topbar').hidden, true, 'switching canvases keeps the top bar hidden');
    vm.runInContext("canvasStates[0].name = 'Unseen'; renderCanvases()", context);
    assert.equal(list.children[0].textContent, 'Project 0');
    button.click();
    assert.deepEqual(list.children.map(item => item.getAttribute('aria-checked')), ['false', 'true']);
    // A locked canvas (here, an open dialog) refuses the switch and keeps the current one.
    elements.get('#canvas-dialog').open = true;
    list.children[0].click();
    assert.equal(json(context, 'activeCanvas.id'), 'canvas-1');
    assert.equal(document.activeElement, button);
    elements.get('#canvas-dialog').open = false;
    // Escape and outside clicks dismiss; Settings and View never stay open together.
    button.click();
    menu.dispatch('keydown', { key: 'Escape' });
    assert.equal(menu.hidden, true);
    assert.equal(document.activeElement, button);
    button.click(); elements.get('#settings').click();
    assert.equal(menu.hidden, true);
    assert.equal(elements.get('#settings-menu').hidden, false);
    button.click();
    assert.equal(elements.get('#settings-menu').hidden, true);
    document.dispatch('pointerdown', { target: elements.get('#viewport') });
    assert.equal(menu.hidden, true);
    assert.equal(button.attributes.get('aria-expanded'), 'false');
});
test('the top bar hide button collapses it and Ctrl/Cmd Shift H toggles it once, also from a terminal', async () => {
    const board = createWorkspace(); board.cards.push(createCard());
    const app = await boot(board, { terminals: true, localStorage: viewStorage() }); chromeViewport(app);
    const { context, elements, document } = app;
    context.viewport = elements.get('#viewport');
    const hide = elements.get('#topbar-hide');
    elements.get('#topbar').append(hide);
    hide.focus(); hide.click();
    assert.equal(elements.get('#topbar').hidden, true);
    assert.equal(elements.get('#canvas-bar').hidden, true);
    assert.equal(document.activeElement, elements.get('#view-menu-button'), 'focus leaves the hidden button for the View button');
    const terminal = vm.runInContext('sessions.get(workspace.cards[0].id).terminal', context);
    for (const modifier of ['ctrlKey', 'metaKey']) {
        const key = { type: 'keydown', key: 'H', shiftKey: true, [modifier]: true, target: insideTerminal(board.cards[0].id) };
        assert.equal(terminal.keyHandler(key), false, 'xterm leaves the shortcut to the app');
        const before = elements.get('#topbar').hidden;
        assert.equal(navigationKey(context, 'H', key).prevented, true);
        assert.equal(elements.get('#topbar').hidden, !before);
        assert.equal(elements.get('#canvas-bar').hidden, !before);
        navigationKey(context, 'H', { ...key, repeat: true });
        assert.equal(elements.get('#topbar').hidden, !before, 'a held key toggles once');
        for (const extra of [{ isComposing: true }, { altKey: true }]) {
            assert.equal(terminal.keyHandler({ ...key, ...extra }), true);
            navigationKey(context, 'H', { ...key, ...extra });
            assert.equal(elements.get('#topbar').hidden, !before);
        }
        elements.get('#info-dialog').showModal(); navigationKey(context, 'H', key);
        assert.equal(elements.get('#topbar').hidden, !before, 'dialogs keep the shortcut');
        elements.get('#info-dialog').close();
    }
    assert.equal(elements.get('#sidebar').hidden, false, 'the shortcut leaves the sidebar alone');
});
test('terminal title bars hide from the footer or View menu, refit terminals, persist, and keep a drag grip', async () => {
    const storage = viewStorage(), board = createWorkspace(); board.cards.push(createCard()); board.camera = { x: 30, y: 50, z: .65 };
    const app = await boot(board, { terminals: true, localStorage: storage });
    const { context, elements, frames, calls, document } = app;
    vm.runInContext(`
        globalThis.resizes = [];
        const session = sessions.get(workspace.cards[0].id);
        session.status = 'running'; session.element.offsetWidth = 660; session.element.offsetHeight = 430;
        session.fit = { proposeDimensions() { return { cols: 80, rows: document.body.classList.contains('terminal-titles-hidden') ? 28 : 24 }; } };
        bridge.resize = (id, cols, rows) => resizes.push({ id, cols, rows });
    `, context);
    const button = elements.get('#titlebars-toggle'), camera = json(context, 'workspace.camera'), cards = json(context, 'workspace.cards');
    assert.equal(elements.get('#titlebars-toggle-label').textContent, 'Hide title bars');
    assert.equal(document.body.classList.contains('terminal-titles-hidden'), false);
    button.click();
    assert.equal(document.body.classList.contains('terminal-titles-hidden'), true);
    assert.equal(elements.get('#titlebars-toggle-label').textContent, 'Show title bars');
    assert.equal(button.title, 'Show terminal title bars (Ctrl/Cmd+Shift+T)');
    assert.equal(button.attributes.get('aria-label'), 'Show terminal title bars');
    assert.equal(elements.get('#titlebars-menu').attributes.get('aria-checked'), 'true');
    assert.equal(elements.get('#titlebars-menu-label').textContent, 'Show terminal title bars');
    for (const callback of frames.splice(0)) callback();
    assert.equal(json(context, 'resizes.at(-1).rows'), 28, 'running terminals take the rows the title bars gave up');
    assert.deepEqual(JSON.parse(storage.getItem('terminal-canvas.view.v1')), { topBarHidden: false, terminalTitlesHidden: true, createToolbarHidden: false, createToolbarPosition: null });
    // The View menu restores them too, and neither control touches the top bar or the board.
    elements.get('#view-menu-button').click(); elements.get('#titlebars-menu').click();
    assert.equal(document.body.classList.contains('terminal-titles-hidden'), false);
    assert.equal(elements.get('#view-menu').hidden, true);
    for (const callback of frames.splice(0)) callback();
    assert.equal(json(context, 'resizes.at(-1).rows'), 24);
    assert.equal(elements.get('#topbar').hidden, false);
    assert.deepEqual(json(context, 'workspace.camera'), camera);
    assert.deepEqual(json(context, 'workspace.cards'), cards);
    assert.deepEqual(calls.map(call => call.action), ['initialize'], 'toggling neither autosaves nor stops terminals');
    // Every card carries the grip that moves it while its title bar is hidden.
    assert.match(fs.readFileSync(path.join(__dirname, '../src/renderer.js'), 'utf8'), /el\.innerHTML = `<div class="card-grip" aria-hidden="true"><\/div><div class="card-header">/);
    button.click();
    const restarted = await boot(createWorkspace(), { localStorage: storage });
    assert.equal(restarted.document.body.classList.contains('terminal-titles-hidden'), true, 'the preference survives a restart');
    assert.equal(restarted.elements.get('#titlebars-toggle-label').textContent, 'Show title bars');
});
test('Ctrl/Cmd Shift T toggles terminal title bars once, also from a terminal, and leaves the other bars alone', async () => {
    const board = createWorkspace(); board.cards.push(createCard());
    const storage = viewStorage();
    const { context, elements, document } = await boot(board, { terminals: true, localStorage: storage });
    context.viewport = elements.get('#viewport');
    const terminal = vm.runInContext('sessions.get(workspace.cards[0].id).terminal', context);
    const hidden = () => document.body.classList.contains('terminal-titles-hidden');
    for (const modifier of ['ctrlKey', 'metaKey']) {
        const key = { type: 'keydown', key: 'T', shiftKey: true, [modifier]: true, target: insideTerminal(board.cards[0].id) };
        assert.equal(terminal.keyHandler(key), false, 'xterm leaves the shortcut to the app');
        const before = hidden();
        assert.equal(navigationKey(context, 'T', key).prevented, true);
        assert.equal(hidden(), !before);
        assert.equal(elements.get('#titlebars-toggle-label').textContent, before ? 'Hide title bars' : 'Show title bars');
        assert.equal(JSON.parse(storage.getItem('terminal-canvas.view.v1')).terminalTitlesHidden, !before);
        navigationKey(context, 'T', { ...key, repeat: true });
        assert.equal(hidden(), !before, 'a held key toggles once');
        for (const extra of [{ isComposing: true }, { altKey: true }]) {
            assert.equal(terminal.keyHandler({ ...key, ...extra }), true);
            navigationKey(context, 'T', { ...key, ...extra });
            assert.equal(hidden(), !before);
        }
        elements.get('#info-dialog').showModal(); navigationKey(context, 'T', key);
        assert.equal(hidden(), !before, 'dialogs keep the shortcut');
        elements.get('#info-dialog').close();
    }
    assert.equal(elements.get('#topbar').hidden, false);
    assert.equal(elements.get('#sidebar').hidden, false);
    // Plain T still picks the text tool on the board.
    navigationKey(context, 't', { key: 't', target: elements.get('#viewport') });
    assert.equal(json(context, 'activeTool'), 'text');
});
test('top bar preferences tolerate invalid or blocked storage', async () => {
    for (const value of ['not JSON', 'null', '[]', '{"topBarHidden":"true"}', '{"topBarHidden":1}']) {
        const { elements } = await boot(createWorkspace(), { localStorage: viewStorage(value) });
        assert.equal(elements.get('#topbar').hidden, false);
        assert.equal(elements.get('#canvas-bar').hidden, false);
    }
    const titles = await boot(createWorkspace(), { localStorage: viewStorage('{"terminalTitlesHidden":"true"}') });
    assert.equal(titles.document.body.classList.contains('terminal-titles-hidden'), false);
    const app = await boot(createWorkspace(), { localStorage: { getItem() { throw Error('blocked'); }, setItem() { throw Error('full'); } } });
    app.elements.get('#view-menu-button').click();
    assert.doesNotThrow(() => app.elements.get('#topbar-toggle').click());
    assert.equal(app.elements.get('#topbar').hidden, true);
    assert.doesNotThrow(() => app.elements.get('#titlebars-toggle').click());
    assert.equal(app.document.body.classList.contains('terminal-titles-hidden'), true);
});
// The Add to canvas toolbar (#86) measures 45 by 120 at the left edge of a 1100 by 720 canvas.
function createToolbarApp(app, box = { left: 16, top: 300 }) {
    app.elements.get('#create-toolbar').getBoundingClientRect = () => ({ ...box, width: 45, height: 120 });
    return { toolbar: app.elements.get('#create-toolbar'), grip: app.elements.get('#create-toolbar-grip') };
}
test('dragging the toolbar grip moves only the toolbar, keeps it in view, and persists its place', async () => {
    const storage = viewStorage(), board = createWorkspace(); board.cards.push(createCard()); board.camera = { x: 30, y: 50, z: .65 };
    const app = await boot(board, { localStorage: storage });
    const { context, calls } = app, { toolbar, grip } = createToolbarApp(app);
    const before = json(context, '{ cards: workspace.cards, camera: workspace.camera, selection: [...selection] }');
    assert.equal(toolbar.classList.contains('placed'), false, 'the toolbar starts at its default spot');
    let stopped = false;
    grip.dispatch('pointerdown', { clientX: 30, clientY: 250, stopPropagation() { stopped = true; } });
    assert.equal(stopped, true, 'the canvas never sees a grip drag');
    grip.dispatch('pointermove', { clientX: 32, clientY: 251 });
    assert.equal(toolbar.classList.contains('placed'), false, 'a click-sized wobble does not move it');
    // Left 516 and top 200: fractions of the 1039 by 557 pixels its edges may range over.
    grip.dispatch('pointermove', { clientX: 530, clientY: 150 });
    assert.equal(toolbar.classList.contains('placed'), true);
    assert.deepEqual(json(context, 'viewPreferences.createToolbarPosition'), { x: .4889, y: .2962 });
    grip.dispatch('pointerup', { clientX: 530, clientY: 150 });
    assert.deepEqual(JSON.parse(storage.getItem('terminal-canvas.view.v1')).createToolbarPosition, { x: .4889, y: .2962 });
    // Past any edge it stops at the edge, so a later window size still shows it.
    for (const [clientX, clientY, place] of [[9000, 9000, { x: 1, y: 1 }], [-9000, -9000, { x: 0, y: 0 }]]) {
        grip.dispatch('pointerdown', { clientX: 30, clientY: 250 });
        grip.dispatch('pointermove', { clientX, clientY });
        grip.dispatch('pointerup', { clientX, clientY });
        assert.deepEqual(json(context, 'viewPreferences.createToolbarPosition'), place);
    }
    assert.deepEqual(json(context, '{ cards: workspace.cards, camera: workspace.camera, selection: [...selection] }'), before, 'the board stays put');
    assert.equal(json(context, 'boardHistory.undo.length'), 0, 'moving the toolbar adds no undo history');
    assert.deepEqual(calls.map(call => call.action), ['initialize'], 'moving the toolbar neither autosaves nor touches terminals');

    // The arrow keys move it 16 pixels, 64 with Shift; Home and a double-click put it back.
    let prevented = false;
    grip.dispatch('keydown', { key: 'ArrowRight', preventDefault() { prevented = true; } });
    assert.equal(prevented, true);
    assert.deepEqual(json(context, 'viewPreferences.createToolbarPosition'), { x: .0231, y: .4758 });
    grip.dispatch('keydown', { key: 'ArrowDown', shiftKey: true });
    assert.deepEqual(json(context, 'viewPreferences.createToolbarPosition'), { x: .0077, y: .5907 });
    grip.dispatch('keydown', { key: 'ArrowDown', ctrlKey: true });
    assert.deepEqual(json(context, 'viewPreferences.createToolbarPosition'), { x: .0077, y: .5907 }, 'shortcuts with modifiers pass through');
    const restarted = await boot(createWorkspace(), { localStorage: storage });
    assert.equal(restarted.elements.get('#create-toolbar').classList.contains('placed'), true, 'its place survives a restart');
    grip.dispatch('keydown', { key: 'Home' });
    assert.equal(json(context, 'viewPreferences.createToolbarPosition'), null);
    assert.equal(toolbar.classList.contains('placed'), false);
    grip.dispatch('keydown', { key: 'ArrowUp' });
    grip.dispatch('dblclick');
    assert.equal(toolbar.classList.contains('placed'), false);
    assert.equal(JSON.parse(storage.getItem('terminal-canvas.view.v1')).createToolbarPosition, null);
});
test('the toolbar hides from its tab, shows again from the View menu, and its tools keep working', async () => {
    const storage = viewStorage(), board = createWorkspace(); board.cards.push(createCard());
    const app = await boot(board, { localStorage: storage });
    const { context, elements, document, calls } = app, { toolbar, grip } = createToolbarApp(app);
    const cards = json(context, 'workspace.cards');
    const viewport = elements.get('#viewport');
    navigationKey(context, 'r', { key: 'r', target: viewport });
    assert.equal(json(context, 'activeTool'), 'rect');
    toolbar.append(grip); grip.focus();
    elements.get('#create-toolbar-hide').click();
    assert.equal(toolbar.hidden, true);
    assert.equal(json(context, 'activeTool'), 'select', 'no drawing tool stays on out of sight');
    assert.equal(document.activeElement, elements.get('#view-menu-button'), 'focus goes where the toolbar comes back');
    assert.match(elements.get('#toast').textContent, /View/);
    assert.equal(elements.get('#create-toolbar-menu-label').textContent, 'Show Add to canvas toolbar');
    assert.equal(elements.get('#create-toolbar-menu').getAttribute('aria-checked'), 'true');
    assert.equal(JSON.parse(storage.getItem('terminal-canvas.view.v1')).createToolbarHidden, true);
    navigationKey(context, 'n', { key: 'n', target: viewport });
    assert.equal(json(context, 'activeTool'), 'note', 'tool shortcuts still work while it is hidden');
    const restarted = await boot(createWorkspace(), { localStorage: storage });
    assert.equal(restarted.elements.get('#create-toolbar').hidden, true, 'hiding survives a restart');

    elements.get('#view-menu-button').click();
    elements.get('#create-toolbar-menu').click();
    assert.equal(toolbar.hidden, false);
    assert.equal(elements.get('#view-menu').hidden, true, 'choosing the item closes the menu');
    assert.equal(elements.get('#create-toolbar-menu-label').textContent, 'Hide Add to canvas toolbar');
    assert.equal(elements.get('#create-toolbar-menu').getAttribute('aria-checked'), 'false');
    navigationKey(context, 'a', { key: 'a', target: viewport });
    assert.equal(json(context, 'activeTool'), 'arrow');
    elements.get('#view-menu-button').click();
    elements.get('#create-toolbar-menu').click();
    assert.equal(toolbar.hidden, true, 'the View menu hides it too');
    assert.deepEqual(json(context, 'workspace.cards'), cards, 'hiding never changes the board layout');
    assert.equal(json(context, 'boardHistory.undo.length'), 0);
    assert.deepEqual(calls.map(call => call.action), ['initialize'], 'hiding neither autosaves nor stops terminals');
});
test('toolbar preferences ignore invalid storage and survive blocked storage', async () => {
    for (const value of ['{"createToolbarHidden":"true"}', '{"createToolbarPosition":{"x":2,"y":0}}', '{"createToolbarPosition":{"x":"0.5","y":0.5}}',
        '{"createToolbarPosition":[0,0]}', '{"createToolbarPosition":{"x":0.5}}', '{"createToolbarPosition":{"x":-0.1,"y":0.5}}']) {
        const app = await boot(createWorkspace(), { localStorage: viewStorage(value) });
        assert.equal(app.elements.get('#create-toolbar').hidden, false, value);
        assert.equal(app.elements.get('#create-toolbar').classList.contains('placed'), false, value);
    }
    const valid = await boot(createWorkspace(), { localStorage: viewStorage('{"createToolbarPosition":{"x":1,"y":0,"extra":true}}') });
    assert.deepEqual(json(valid.context, 'viewPreferences.createToolbarPosition'), { x: 1, y: 0 });
    const app = await boot(createWorkspace(), { localStorage: { getItem() { throw Error('blocked'); }, setItem() { throw Error('full'); } } });
    const { grip } = createToolbarApp(app);
    assert.doesNotThrow(() => app.elements.get('#create-toolbar-hide').click());
    assert.equal(app.elements.get('#create-toolbar').hidden, true);
    assert.doesNotThrow(() => grip.dispatch('keydown', { key: 'ArrowRight' }));
});
test('the toolbar tab follows the eleven creation tools and the View menu restores the toolbar', () => {
    const html = fs.readFileSync(path.join(__dirname, '../src/index.html'), 'utf8');
    const toolbar = html.match(/<div id="create-toolbar"[\s\S]*?<div class="toolbar-tab">([\s\S]*?)<\/div><\/div>/);
    assert.ok(toolbar, 'the tab is the last child of the toolbar, so the tools keep their order');
    assert.equal([...toolbar[0].split('<div class="toolbar-tab">')[0].matchAll(/<button/g)].length, 11);
    assert.match(toolbar[1], /id="create-toolbar-grip"[^>]*aria-label="Move toolbar"[\s\S]*?id="create-toolbar-hide"[^>]*aria-label="Hide toolbar"/);
    assert.match(html, /id="view-menu"[\s\S]*?id="create-toolbar-menu"[^>]*role="menuitemcheckbox"[^>]*aria-controls="create-toolbar"/);
});
test('View menu markup sits in the footer, outside the chrome it hides', () => {
    const html = fs.readFileSync(path.join(__dirname, '../src/index.html'), 'utf8');
    const footer = html.match(/<footer>[\s\S]*?<\/footer>/)?.[0];
    assert.match(footer, /id="view-menu-button"[^>]*aria-haspopup="menu"[^>]*aria-controls="view-menu"/);
    assert.match(html, /id="view-menu"[^>]*role="menu"[^>]*hidden>[\s\S]*?id="topbar-toggle"[^>]*role="menuitem"[\s\S]*?id="view-sidebar-toggle"[^>]*role="menuitem"[\s\S]*?id="view-canvases"[^>]*role="group"/);
    assert.match(html, /<header id="topbar" class="topbar">/);
    assert.match(footer, /id="titlebars-toggle"[^>]*aria-label="Hide terminal title bars"[^>]*aria-keyshortcuts="Control\+Shift\+T Meta\+Shift\+T"/);
    assert.match(html, /id="view-menu"[\s\S]*?id="titlebars-menu"[^>]*role="menuitemcheckbox"/);
    assert.match(html.match(/<header id="topbar"[\s\S]*?<\/header>/)[0], /id="topbar-hide"[^>]*aria-keyshortcuts="Control\+Shift\+H Meta\+Shift\+H"/);
    assert.match(html, /<div id="canvas-bar" class="canvas-bar">/);
    for (const region of [html.match(/<header id="topbar"[\s\S]*?<\/header>/)[0], html.match(/<aside class="sidebar"[\s\S]*?<\/aside>/)[0]]) {
        assert.doesNotMatch(region, /view-menu/, 'the View menu never hides with the chrome it restores');
    }
});
async function navigationBoard({ cards, items = [], camera = { x: 48, y: 48, z: 1 }, running = true } = {}) {
    const workspace = createWorkspace(); workspace.camera = camera;
    workspace.cards.push(...cards.map(([title, x, y, extra = {}]) => createCard({ title, x, y, w: 660, h: 430, ...extra })));
    workspace.items.push(...items);
    const booted = await boot(workspace, { terminals: true });
    const { context } = booted;
    context.viewport = booted.elements.get('#viewport');
    // The overlays over a 1100 x 720 view, laid out as the stylesheet places them.
    const place = (selector, left, top, width, height) => {
        if (!booted.elements.has(selector)) booted.elements.set(selector, new Element());
        booted.elements.get(selector).getBoundingClientRect = () => ({ left, top, width, height });
    };
    place('.create-toolbar', 16, 250, 45, 220);
    place('.canvas-toolbar', 400, 650, 300, 45);
    place('#style-toolbar', 450, 16, 200, 40);
    place('#minimap', 840, 525, 240, 170);
    vm.runInContext(`for (const s of sessions.values()) { s.status = ${running ? '"running"' : '"exited"'}; s.typed = 0; s.terminal.focus = () => { s.typed++; }; }`, context);
    const id = title => json(context, `workspace.cards.find(card => card.title === ${JSON.stringify(title)}).id`);
    const state = () => json(context, `({ selected, selection: [...selection], camera: workspace.camera, current: keyboardCurrent,
        highlighted: [...sessions].filter(([, s]) => s.element.classList.contains('keyboard-current')).map(([key]) => key),
        typed: Object.fromEntries([...sessions].map(([key, s]) => [key, s.typed])), focusedTerminal: focused })`);
    return { ...booted, id, state };
}

test('Ctrl+Alt+Shift+arrow keys on the board select the nearest terminal without typing in it, highlight it, and pan to it', async () => {
    const { context, elements, id, state } = await navigationBoard({
        cards: [['A', 0, 0], ['B', 2000, 0], ['C', 0, 470], ['D', 2000, 470]], camera: { x: 100, y: 48, z: .8 }
    });
    const viewport = elements.get('#viewport');
    // Nothing selected: any arrow starts at the terminal in the middle of the view.
    const first = navigationKey(context, 'ArrowRight', NAV_CHORD);
    assert.equal(first.prevented, true);
    let now = state();
    assert.equal(now.selected, id('A'));
    assert.deepEqual(now.highlighted, [id('A')]);
    assert.deepEqual(now.camera, { x: 100, y: 48, z: .8 }, 'a selected terminal brings up no style toolbar, so the view stays');
    assert.ok(viewport.focusCount >= 1, 'the keyboard stays on the board');
    // B is far to the right, beyond the view: the canvas pans just enough, keeping zoom.
    navigationKey(context, 'ArrowRight', NAV_CHORD);
    now = state();
    assert.equal(now.selected, id('B'));
    assert.deepEqual(now.highlighted, [id('B')]);
    assert.equal(now.camera.z, .8);
    assert.equal(now.camera.y, 48);
    assert.equal(now.camera.x + (2000 + 660) * .8, 1100 - 24, 'the right edge lands just inside the view');
    // No terminal further right: the selection stays where it is.
    navigationKey(context, 'ArrowRight', NAV_CHORD);
    assert.equal(state().selected, id('B'));
    // Back along the row: A, not C, which is as far across and also lower.
    navigationKey(context, 'ArrowLeft', NAV_CHORD);
    assert.equal(state().selected, id('A'));
    navigationKey(context, 'ArrowDown', NAV_CHORD);
    assert.equal(state().selected, id('C'));
    navigationKey(context, 'ArrowRight', NAV_CHORD);
    assert.equal(state().selected, id('D'));
    navigationKey(context, 'ArrowUp', NAV_CHORD);
    now = state();
    assert.equal(now.selected, id('B'), 'up from D reaches B, straight above it');
    assert.deepEqual(Object.values(now.typed), [0, 0, 0, 0], 'navigation never moves typing into a terminal');
    // Plain arrows, the former Alt+arrow keys, and chords with fewer modifiers are left alone (#58).
    for (const values of [{}, { altKey: true }, { altKey: true, shiftKey: true }, { ctrlKey: true, shiftKey: true }, { ctrlKey: true, altKey: true }]) {
        assert.equal(navigationKey(context, 'ArrowLeft', values).prevented, false, JSON.stringify(values));
    }
    assert.equal(state().selected, id('B'));
    // Command takes the place of Ctrl on macOS.
    assert.equal(navigationKey(context, 'ArrowLeft', { metaKey: true, altKey: true, shiftKey: true }).prevented, true);
    assert.equal(state().selected, id('A'));
});

// #58: the chord moves between terminals while typing, and Alt+arrow keys stay with the program.
test('inside a terminal, Alt+arrow keys reach the program and Ctrl+Alt+Shift+arrow keys type in the next terminal', async () => {
    const { context, elements, calls, id, state } = await navigationBoard({ cards: [['A', 0, 0], ['B', 700, 0], ['C', 700, 470]] });
    vm.runInContext(`select(${JSON.stringify(id('A'))})`, context);
    assert.equal(state().typed[id('A')], 1);
    const terminal = vm.runInContext(`sessions.get(${JSON.stringify(id('A'))}).terminal`, context);
    const key = values => ({ type: 'keydown', key: 'ArrowRight', altKey: false, ctrlKey: false, metaKey: false, shiftKey: false,
        preventDefault() {}, stopPropagation() {}, ...values });
    assert.equal(terminal.keyHandler(key({ altKey: true })), true, 'xterm sends Alt+arrow keys to the program');
    assert.equal(terminal.keyHandler(key({ ctrlKey: true, shiftKey: true })), true, 'Ctrl+Shift+arrow keys still select words');
    for (const values of [{ altKey: true }, { ctrlKey: true, shiftKey: true }]) {
        assert.equal(navigationKey(context, 'ArrowRight', { ...values, target: insideTerminal(id('A')) }).prevented, false, JSON.stringify(values));
    }
    const inField = navigationKey(context, 'ArrowRight', { altKey: true, target: { closest: selector => (selector.includes('input') ? {} : null) } });
    assert.equal(inField.prevented, false);
    assert.equal(state().selected, id('A'));
    // The chord never reaches the program, and moves typing straight into the next terminal that way.
    assert.equal(terminal.keyHandler(key(NAV_CHORD)), false);
    assert.equal(terminal.keyHandler(key({ metaKey: true, altKey: true, shiftKey: true })), false, 'Command+Option+Shift on macOS');
    assert.equal(navigationKey(context, 'ArrowRight', { ...NAV_CHORD, target: insideTerminal(id('A')) }).prevented, true);
    let now = state();
    assert.equal(now.selected, id('B'));
    assert.equal(now.typed[id('B')], 1, 'the next terminal is ready to type in, as after Enter');
    // With no terminal further that way, typing stays in this one without passing through the board.
    const boardFocus = elements.get('#viewport').focusCount || 0;
    navigationKey(context, 'ArrowRight', { ...NAV_CHORD, target: insideTerminal(id('B')) });
    now = state();
    assert.equal(now.selected, id('B'));
    assert.equal(now.typed[id('B')], 1);
    assert.equal(elements.get('#viewport').focusCount || 0, boardFocus);
    // A stopped terminal gets its Start button instead, so the keyboard never starts it.
    vm.runInContext(`sessions.get(${JSON.stringify(id('C'))}).status = 'exited'`, context);
    navigationKey(context, 'ArrowDown', { ...NAV_CHORD, target: insideTerminal(id('B')) });
    const toggle = vm.runInContext(`sessions.get(${JSON.stringify(id('C'))}).element.querySelector('[data-action="toggle"]')`, context);
    assert.equal(state().selected, id('C'));
    assert.equal(toggle.focusCount, 1);
    assert.equal(state().typed[id('C')], 0);
    assert.equal(calls.some(call => call.action === 'start'), false);
    // The minimap keeps its own arrow keys, Alt+arrow keys included, but lets the chord through.
    const camera = state().camera;
    elements.get('#minimap-map').dispatch('keydown', { key: 'ArrowLeft', altKey: true });
    assert.notDeepEqual(state().camera, camera, 'the focused minimap pans');
    const panned = state().camera;
    elements.get('#minimap-map').dispatch('keydown', { key: 'ArrowLeft', ...NAV_CHORD });
    assert.deepEqual(state().camera, panned);
});

test('Enter types in the selected terminal, Ctrl+Shift+E leaves it, and clicking still types on the first click', async () => {
    const { context, elements, id, state } = await navigationBoard({ cards: [['A', 0, 0], ['B', 700, 0]] });
    navigationKey(context, 'ArrowRight', NAV_CHORD);
    navigationKey(context, 'ArrowRight', NAV_CHORD);
    assert.equal(state().selected, id('B'));
    const enter = navigationKey(context, 'Enter');
    assert.equal(enter.prevented, true);
    assert.equal(state().typed[id('B')], 1);
    // Enter on a focused button belongs to that button.
    assert.equal(navigationKey(context, 'Enter', { target: { closest: selector => (selector.includes('button') ? {} : null) } }).prevented, false);
    assert.equal(state().typed[id('B')], 1);
    // Ctrl+Shift+E inside the terminal does not reach the shell and returns the keyboard to the board.
    const terminal = vm.runInContext(`sessions.get(${JSON.stringify(id('B'))}).terminal`, context);
    const leave = { type: 'keydown', key: 'E', ctrlKey: true, shiftKey: true, altKey: false, metaKey: false, preventDefault() {}, stopPropagation() {} };
    assert.equal(terminal.keyHandler(leave), false);
    assert.equal(terminal.keyHandler({ ...leave, ctrlKey: false, metaKey: true }), false, 'Command+Shift+E on macOS');
    assert.equal(terminal.keyHandler({ ...leave, altKey: true }), true, 'AltGr combinations still type');
    // The terminal the keyboard is in wins over the selection.
    vm.runInContext(`select(${JSON.stringify(id('A'))}, { type: false })`, context);
    const focusBefore = elements.get('#viewport').focusCount || 0;
    const event = navigationKey(context, 'E', { ctrlKey: true, shiftKey: true, target: insideTerminal(id('B')) });
    assert.equal(event.prevented, true);
    let now = state();
    assert.equal(now.selected, id('B'));
    assert.deepEqual(now.highlighted, [id('B')]);
    assert.equal(now.typed[id('B')], 1, 'leaving does not type');
    assert.ok(elements.get('#viewport').focusCount > focusBefore);
    // A click clears the keyboard highlight and still types on the first click (#2).
    vm.runInContext('document', context).listeners.get('pointerdown').forEach(handler => handler({ target: {} }));
    const cardA = vm.runInContext(`sessions.get(${JSON.stringify(id('A'))}).element`, context);
    cardA.dispatch('pointerdown');
    now = state();
    assert.deepEqual(now.highlighted, []);
    assert.equal(now.current, null);
    assert.equal(now.selected, id('A'));
    assert.equal(now.typed[id('A')], 1);
});

test('Enter on a stopped terminal moves to its Start button instead of starting it', async () => {
    const { context, calls, id, state } = await navigationBoard({ cards: [['A', 0, 0]], running: false });
    navigationKey(context, 'ArrowUp', NAV_CHORD);
    assert.equal(state().selected, id('A'));
    navigationKey(context, 'Enter');
    const toggle = vm.runInContext(`sessions.get(${JSON.stringify(id('A'))}).element.querySelector('[data-action="toggle"]')`, context);
    assert.equal(toggle.focusCount, 1);
    assert.equal(state().typed[id('A')], 0);
    assert.equal(calls.some(call => call.action === 'start'), false);
    // Holding Enter does not go on to press the Start button the first press moved to.
    const onToggle = { closest: selector => (selector.includes('button') ? {} : null) };
    assert.equal(navigationKey(context, 'Enter', { repeat: true, target: onToggle }).prevented, true);
    assert.equal(navigationKey(context, 'Enter', { target: onToggle }).prevented, false, 'a separate press reaches the button');
    assert.equal(calls.some(call => call.action === 'start'), false);
    // Enter with nothing selected does nothing.
    vm.runInContext('setSelection([])', context);
    assert.equal(navigationKey(context, 'Enter').prevented, false);
});

test('navigation on an empty canvas explains itself, and items and groups are valid starting points', async () => {
    const empty = await navigationBoard({ cards: [] });
    navigationKey(empty.context, 'ArrowRight', NAV_CHORD);
    assert.match(empty.elements.get('#toast').textContent, /no terminals/i);
    assert.equal(empty.state().selected, null);

    const { context, id, state } = await navigationBoard({
        cards: [['Left', 0, 0, { groups: ['pair'] }], ['Right', 1400, 0], ['Below', 1400, 600, { groups: ['pair'] }]],
        items: [note('n', 800, 100)]
    });
    // From a selected note, the nearest terminal to its right.
    vm.runInContext('select("n")', context);
    navigationKey(context, 'ArrowRight', NAV_CHORD);
    assert.equal(state().selected, id('Right'));
    // From a note with nothing above it, the selection stays on the note.
    vm.runInContext('select("n")', context);
    navigationKey(context, 'ArrowUp', NAV_CHORD);
    assert.equal(state().selected, 'n');
    assert.deepEqual(state().highlighted, []);
    // Reaching a grouped terminal selects its group, with that terminal highlighted and primary.
    vm.runInContext(`select(${JSON.stringify(id('Right'))})`, context);
    navigationKey(context, 'ArrowLeft', NAV_CHORD);
    let now = state();
    assert.equal(now.selected, id('Left'));
    assert.deepEqual(now.selection.sort(), [id('Left'), id('Below')].sort());
    assert.deepEqual(now.highlighted, [id('Left')]);
    // A group moves from its primary terminal, not from the whole group's bounds.
    navigationKey(context, 'ArrowRight', NAV_CHORD);
    assert.equal(state().selected, id('Right'));
});

test('in Focus mode the chord switches the focused terminal, typing in it only when sent from a terminal', async () => {
    const { context, elements, id, state } = await navigationBoard({ cards: [['A', 0, 0], ['B', 3000, 0]] });
    vm.runInContext(`setFocus(${JSON.stringify(id('A'))})`, context);
    assert.equal(state().typed[id('A')], 1, 'opening Focus with the button still types');
    navigationKey(context, 'ArrowRight', NAV_CHORD);
    let now = state();
    assert.equal(now.focusedTerminal, id('B'));
    assert.equal(now.selected, id('B'));
    assert.deepEqual(now.highlighted, [id('B')]);
    assert.equal(now.typed[id('B')], 0);
    assert.deepEqual(now.camera, { x: 48, y: 48, z: 1 }, 'the canvas waits for its toolbars before panning');
    assert.equal(elements.get('#exit-focus').hidden, false);
    navigationKey(context, 'ArrowRight', NAV_CHORD);
    assert.equal(state().focusedTerminal, id('B'), 'no terminal further right');
    navigationKey(context, 'Enter');
    assert.equal(state().typed[id('B')], 1);
    // Back on the canvas, the terminal chosen in Focus mode is in view.
    elements.get('#exit-focus').onclick();
    now = state();
    assert.equal(now.focusedTerminal, null);
    assert.ok(now.camera.x + 3000 * now.camera.z >= 72 && now.camera.x + 3660 * now.camera.z <= 1100 - 24, JSON.stringify(now.camera));
    // Leaving Focus without having moved from the keyboard does not pan.
    const camera = now.camera;
    vm.runInContext(`setFocus(${JSON.stringify(id('A'))}); setFocus(null)`, context);
    assert.deepEqual(state().camera, camera);
    // Typing in the focused terminal, the chord moves Focus and typing to the next terminal.
    vm.runInContext(`setFocus(${JSON.stringify(id('A'))})`, context);
    const typed = state().typed[id('B')];
    assert.equal(navigationKey(context, 'ArrowRight', { ...NAV_CHORD, target: insideTerminal(id('A')) }).prevented, true);
    now = state();
    assert.equal(now.focusedTerminal, id('B'));
    assert.equal(now.typed[id('B')], typed + 1);
});

test('a terminal revealed from the keyboard clears the minimap and toolbars', async () => {
    // B lies below A and to the right, so a plain reveal would bring it to the lower-right corner.
    const { context, id, state } = await navigationBoard({ cards: [['A', 0, 0], ['B', 500, 900]] });
    vm.runInContext(`select(${JSON.stringify(id('A'))}, { type: false })`, context);
    navigationKey(context, 'ArrowDown', NAV_CHORD);
    const { selected, camera } = state();
    assert.equal(selected, id('B'));
    assert.equal(camera.z, 1);
    const shown = { x: camera.x + 500, y: camera.y + 900, w: 660, h: 430 };
    const overlays = json(context, 'canvasOverlays()');
    assert.equal(overlays.length, 3, 'terminal selection shows no style toolbar');
    for (const box of overlays) assert.equal(vm.runInContext('Geometry', context).intersects(shown, box), false, JSON.stringify({ shown, box }));
    assert.ok(shown.x >= 24 && shown.y >= 24 && shown.x + shown.w <= 1100 - 24 && shown.y + shown.h <= 720 - 24, JSON.stringify(shown));
});

test('hook pointers configure and disarm through host validation, display status and strip automation from copied arrows', async () => {
    const board = createWorkspace(); board.cards.push(createCard({ title: 'Planner' }), createCard({ title: 'Reviewer' }));
    board.items.push({ id: 'hook', type: 'line', arrow: true, start: { id: board.cards[0].id }, end: { id: board.cards[1].id } });
    const { context, elements, calls, onEvent } = await boot(board);
    vm.runInContext('select("hook")', context);
    assert.equal(elements.get('#pointer-configure').hidden, false);
    assert.equal(elements.get('#pointer-configure-label').textContent, 'Add automation');
    elements.get('#pointer-configure').onclick();
    assert.equal(elements.get('#pointer-dialog').open, true);
    assert.equal(elements.get('#pointer-description').textContent, 'Planner → Reviewer');
    elements.get('#pointer-text').value = 'Review the implementation';
    elements.get('#pointer-form').dispatch('submit', { submitter: elements.get('#pointer-save-disabled') });
    await flush();
    assert.equal(json(context, 'workspace.items[0].hook.armed'), false);
    assert.equal(elements.get('#pointer-status').textContent, 'Disabled');
    assert.equal(elements.get('#pointer-configure-label').textContent, 'Edit automation');
    elements.get('#pointer-configure').onclick();
    assert.equal(elements.get('#pointer-text').value, 'Review the implementation');
    elements.get('#pointer-form').dispatch('submit', { submitter: elements.get('#pointer-submit') });
    await new Promise(resolve => setImmediate(resolve));
    const configured = calls.findLast(call => call.action === 'pointer-configure');
    assert.equal(configured.payload.id, 'hook'); assert.equal(configured.payload.hook.armed, true);
    assert.equal(json(context, 'workspace.items[0].hook.text'), 'Review the implementation');
    assert.equal(elements.get('#pointers-pause').hidden, false);
    assert.equal(elements.get('#pointer-status').textContent, 'Waiting for Planner');
    onEvent({ type: 'pointer', id: 'hook', state: 'queued', message: 'Waiting for Stop.' });
    assert.equal(elements.get('#pointer-status').textContent, 'Queued until Reviewer finishes (up to 60 seconds)');
    onEvent({ type: 'pointer', id: 'hook', state: 'firing', message: 'Delivered.' });
    assert.equal(json(context, 'itemViews.get("hook").element.dataset.pointerState'), 'firing');
    assert.match(elements.get('#pointer-status').textContent, /Delivered/);
    assert.equal(vm.runInContext('itemViews.get("hook").element.classList.contains("pointer-flash")', context), true);
    assert.equal(vm.runInContext('clipboardItems()[0].hook', context), undefined);
    elements.get('#pointer-toggle').onclick(); await new Promise(resolve => setImmediate(resolve));
    assert.equal(json(context, 'workspace.items[0].hook.armed'), false);
    elements.get('#pointers-pause').onclick(); await new Promise(resolve => setImmediate(resolve));
    assert.equal(json(context, 'workspace.hooksPaused'), true);
    assert.equal(elements.get('#pointers-pause').textContent, 'Resume automations');
    assert.equal(elements.get('#pointer-status').textContent, 'Disabled');
});

test('automation editor reveals relevant options, copies a named trigger, and checks setup without saving', async () => {
    const board = createWorkspace(); board.cards.push(createCard({ title: 'Planner' }), createCard({ title: 'Build' }));
    board.items.push({ id: 'hook', type: 'line', arrow: true, start: { id: board.cards[0].id }, end: { id: board.cards[1].id } });
    const { context, elements, calls } = await boot(board, { respond: action => action === 'pointer-check' ? {
        source: 'The terminal can accept manual triggers.', target: 'The shell is idle and can run a command.'
    } : null });
    vm.runInContext('select("hook")', context);
    elements.get('#pointer-configure').onclick();
    const event = elements.get('#pointer-event'), action = elements.get('#pointer-action');
    assert.equal(elements.get('#pointer-filter-field').hidden, true);
    assert.equal(elements.get('#pointer-name-field').hidden, true);
    assert.equal(elements.get('#pointer-context-field').hidden, false);
    event.value = 'exit'; event.onchange();
    assert.equal(elements.get('#pointer-filter-field').hidden, false);
    elements.get('#pointer-filter').value = 'failure';
    event.value = 'trigger'; event.onchange();
    assert.equal(elements.get('#pointer-filter-field').hidden, true);
    assert.equal(elements.get('#pointer-name-field').hidden, false);
    const name = elements.get('#pointer-name');
    name.value = 'reviewed;'; name.oninput(); name.onblur();
    assert.equal(elements.get('#pointer-copy').disabled, true);
    assert.equal(name.attributes.get('aria-invalid'), 'true');
    name.value = 'reviewed'; name.oninput();
    assert.equal(name.attributes.has('aria-invalid'), false);
    assert.equal(elements.get('#pointer-command').textContent, '& $env:TC_HOOK trigger reviewed');
    const shell = elements.get('#pointer-shell');
    shell.value = 'bash'; shell.onchange();
    await elements.get('#pointer-copy').onclick();
    assert.equal(calls.find(call => call.action === 'clipboard-write').payload, '"$TC_HOOK" trigger reviewed');
    action.value = 'shell'; action.onchange();
    assert.equal(elements.get('#pointer-text-label').textContent, 'Command');
    assert.equal(elements.get('#pointer-context-field').hidden, true);
    await elements.get('#pointer-check-setup').onclick();
    const check = calls.find(call => call.action === 'pointer-check');
    assert.deepEqual(JSON.parse(JSON.stringify(check.payload)), {
        source: board.cards[0].id, target: board.cards[1].id, event: 'trigger', action: 'shell'
    });
    assert.match(elements.get('#pointer-setup-status').children[1].textContent, /Build · The shell is idle/);
    const text = elements.get('#pointer-text');
    text.value = 'echo first\necho second';
    elements.get('#pointer-form').dispatch('submit', { submitter: elements.get('#pointer-save-disabled') });
    assert.equal(text.attributes.get('aria-invalid'), 'true');
    assert.match(elements.get('#pointer-text-error').textContent, /single-line command/);
    assert.equal(calls.some(call => call.action === 'pointer-configure'), false);
    action.value = 'new-terminal'; action.onchange();
    assert.equal(elements.get('#pointer-setup-status').hidden, true);
    text.value = 'echo okay'; text.oninput();
    elements.get('#pointer-form').dispatch('submit', { submitter: elements.get('#pointer-save-disabled') });
    await flush();
    assert.deepEqual(json(context, 'workspace.items[0].hook'), {
        event: 'trigger', action: 'new-terminal', text: 'echo okay', armed: false, filter: 'any', name: 'reviewed', context: false
    });
});

test('prompt automation saves a provider and model or uses the running session', async () => {
    const board = createWorkspace();
    board.cards.push(createCard({ title: 'Planner' }), createCard({ title: 'Reviewer' }));
    board.items.push({ id: 'hook', type: 'line', arrow: true, start: { id: board.cards[0].id }, end: { id: board.cards[1].id } });
    const { context, elements, calls } = await boot(board);
    vm.runInContext('select("hook")', context);
    const provider = elements.get('#pointer-provider'), model = elements.get('#pointer-model');
    elements.get('#pointer-configure').onclick();
    assert.equal(provider.value, '');
    assert.equal(elements.get('#pointer-model-field').hidden, true);
    provider.value = 'claude'; provider.onchange();
    assert.equal(elements.get('#pointer-model-field').hidden, false);
    assert.equal(model.attributes.get('list'), 'pointer-claude-models');
    const form = elements.get('#pointer-form'), submitter = elements.get('#pointer-submit');
    elements.get('#pointer-text').value = 'Review the change';
    model.value = '--version';
    form.dispatch('submit', { submitter });
    assert.equal(model.attributes.get('aria-invalid'), 'true');
    assert.equal(calls.some(call => call.action === 'pointer-configure'), false);
    model.value = 'sonnet[1m]'; model.oninput();
    form.dispatch('submit', { submitter });
    await flush();
    assert.equal(json(context, 'workspace.items[0].hook.model'), 'sonnet[1m]');
    assert.equal(json(context, 'workspace.items[0].hook.provider'), 'claude');
    elements.get('#pointer-configure').onclick();
    assert.equal(model.value, 'sonnet[1m]');
    provider.value = 'codex'; provider.onchange();
    assert.equal(model.value, '');
    assert.equal(model.attributes.get('list'), 'pointer-codex-models');
    provider.value = ''; provider.onchange();
    form.dispatch('submit', { submitter });
    await flush();
    const hook = json(context, 'workspace.items[0].hook');
    assert.equal(hook.provider, undefined);
    assert.equal(hook.model, undefined);
});

test('rejected hook configuration leaves the arrow plain and explains the host error', async () => {
    const board = createWorkspace(); board.cards.push(createCard(), createCard());
    board.items.push({ id: 'hook', type: 'line', arrow: true, start: { id: board.cards[0].id }, end: { id: board.cards[1].id } });
    const { context, elements } = await boot(board, { respond: action => action === 'pointer-configure' ? { error: 'Hook pointers cannot form a cycle.' } : null });
    vm.runInContext('select("hook")', context); elements.get('#pointer-configure').onclick();
    elements.get('#pointer-text').value = 'Review'; elements.get('#pointer-form').dispatch('submit');
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(vm.runInContext('workspace.items[0].hook', context), undefined);
    assert.equal(elements.get('#pointer-dialog').open, true);
    assert.equal(elements.get('#pointer-error').textContent, 'Hook pointers cannot form a cycle.');
});

test('pointer configuration stays current through layout undo, and deleted automation does not return', async () => {
    const board = createWorkspace(); board.cards.push(createCard(), createCard());
    board.items.push({ id: 'hook', type: 'line', arrow: true, start: { id: board.cards[0].id }, end: { id: board.cards[1].id }, hook: { event: 'stop', action: 'prompt', text: 'Review', armed: true } });
    const { context } = await boot(board);
    vm.runInContext('select("hook"); recordChange(() => workspace.items[0].color = "blue"); workspace.items[0].hook.armed = false; undo();', context);
    assert.equal(json(context, 'workspace.items[0].hook.armed'), false);
    vm.runInContext('recordChange(() => removeItems(["hook"])); undo()', context);
    assert.equal(vm.runInContext('workspace.items[0].hook', context), undefined);
});

function switcherState(context) {
    return json(context, '({ active: switcherActive, matches: switcherMatches, query: switcherQuery.value, open: terminalSwitcher.open })');
}

test('hook configuration preserves hidden canvases and global pause survives navigation and reload', async () => {
    const board = twoCanvases(), extra = createCard();
    board.cards.push(extra); board.canvases[1].cardIds.push(extra.id);
    board.items.push({ id: 'background-hook', type: 'line', arrow: true,
        start: { id: board.cards[1].id }, end: { id: extra.id },
        hook: { event: 'trigger', action: 'shell', text: 'echo done', armed: true } });
    board.canvases[1].itemIds.push('background-hook');
    const { context, elements, calls, onEvent } = await boot(board);
    assert.equal(elements.get('#pointers-pause').hidden, false, 'hidden hooks remain pausable');
    onEvent({ type: 'pointer', id: 'background-hook', state: 'failed', message: 'Target is stopped.' });
    assert.equal(json(context, 'pointerStates.get("background-hook").state'), 'failed');
    assert.equal(json(context, 'activeCanvas.id'), 'canvas-0');
    elements.get('#pointers-pause').onclick(); await flush();
    const configured = calls.find(call => call.action === 'pointer-configure');
    assert.equal(configured.payload.workspace.cards.length, 3);
    assert.equal(configured.payload.workspace.canvases.length, 2);
    vm.runInContext('switchCanvas("canvas-1"); select("background-hook")', context);
    assert.equal(json(context, 'workspace.hooksPaused'), true);
    assert.equal(elements.get('#pointers-pause').textContent, 'Resume automations');
    assert.equal(elements.get('#pointer-status').textContent, 'Paused across all canvases');
    assert.equal(json(context, 'workspace.items[0].hook.armed'), true);
    assert.equal(json(context, 'itemViews.get("background-hook").element.dataset.pointerState'), 'paused');
    const saved = json(context, 'workspaceSnapshot()');
    assert.equal(saved.hooksPaused, true);
    context.savedHooks = saved;
    vm.runInContext('loadWorkspace(savedHooks); createCanvas("Paused too")', context);
    assert.equal(json(context, 'workspace.hooksPaused'), true);
    elements.get('#pointers-pause').onclick(); await flush();
    assert.equal(vm.runInContext('canvasStates.some(canvas => canvas.board.hooksPaused)', context), false);
});

test('browser viewer pointer controls stay unavailable and follow the desktop global pause', async () => {
    const board = createWorkspace(); board.cards.push(createCard(), createCard());
    board.items.push({ id: 'hook', type: 'line', arrow: true,
        start: { id: board.cards[0].id }, end: { id: board.cards[1].id },
        hook: { event: 'trigger', action: 'shell', text: 'echo done', armed: true } });
    const { context, elements, calls, onEvent } = await boot(board, { remote: true, role: 'view' });
    vm.runInContext('select("hook")', context);
    for (const id of ['#pointer-configure', '#pointer-toggle', '#pointers-pause']) assert.equal(elements.get(id).hidden, true);
    await assert.rejects(vm.runInContext('savePointerChange(null, null, true)', context), /read-only/);
    const paused = structuredClone(board); paused.hooksPaused = true;
    onEvent({ type: 'remote-workspace', workspace: paused });
    assert.equal(json(context, 'workspace.hooksPaused'), true);
    assert.equal(calls.some(call => call.action === 'pointer-configure'), false);
});
function switcherSearch(elements, value) {
    const query = elements.get('#switcher-query'); query.value = value; query.oninput();
}

test('terminal switcher follows the active canvas and waits for canvas mutations', async () => {
    const board = twoCanvases(), { context, elements, calls } = await boot(board, { terminals: true });
    vm.runInContext('canvasMutation = true', context);
    assert.equal(vm.runInContext('openTerminalSwitcher()', context), false);
    vm.runInContext('canvasMutation = false; openTerminalSwitcher()', context);
    assert.deepEqual(switcherState(context).matches, [board.cards[0].id]);
    switcherSearch(elements, 'Background');
    assert.deepEqual(switcherState(context).matches, [], 'hidden canvases keep running outside this canvas search');
    vm.runInContext('terminalSwitcher.close(); switchCanvas("canvas-1"); openTerminalSwitcher()', context);
    assert.deepEqual(switcherState(context).matches, [board.cards[1].id]);
    context.oldCanvasId = board.cards[0].id;
    vm.runInContext('confirmTerminalSwitch(oldCanvasId)', context);
    assert.equal(switcherState(context).open, true, 'an ID from the previous canvas cannot be confirmed');
    vm.runInContext('confirmTerminalSwitch()', context);
    assert.equal(switcherState(context).open, false);
    assert.equal(json(context, 'activeCanvas.id'), 'canvas-1');
    assert.equal(json(context, 'selected'), board.cards[1].id);
    assert.equal(json(context, 'sessions.size'), 2);
    assert.deepEqual(calls.map(call => call.action), ['initialize'], 'switching and searching never launch shells');
});

test('switcher reveals a distant terminal at the wheel zoom and canvas scrolling resumes afterward', async () => {
    const board = createWorkspace();
    board.cards.push(createCard({ title: 'Nearby' }), createCard({ title: 'Distant', x: 2400 }));
    const h = await boot(board), wheel = canvasWheel(h);
    wheel();
    const zoomed = json(h.context, 'workspace.camera.z');
    assert.ok(zoomed > board.camera.z);
    vm.runInContext('openTerminalSwitcher()', h.context);
    switcherSearch(h.elements, 'Distant');
    h.elements.get('#terminal-switcher').dispatch('keydown', { key: 'Enter' });
    assert.equal(switcherState(h.context).open, false);
    assert.equal(json(h.context, 'selected'), board.cards[1].id);
    assert.equal(json(h.context, 'workspace.camera.z'), zoomed);
    const revealed = json(h.context, 'workspace.camera');
    assert.ok(revealed.x < 0, 'the distant terminal is brought into view');
    assert.equal(wheel({ deltaY: 100, timeStamp: 300 }).defaultPrevented, true);
    assert.ok(json(h.context, 'workspace.camera.z') < zoomed);
    assert.equal(json(h.context, 'selected'), board.cards[1].id);
    assert.deepEqual(h.calls.map(call => call.action), ['initialize'], 'navigation starts no commands');
});

test('switcher live titles and reveal preserve terminal colors, themes, and running instances', async () => {
    const board = createWorkspace(); board.terminalTheme = 'midnight'; board.camera.z = .65;
    board.cards.push(createCard({ title: 'Task one', color: 'purple' }), createCard({ title: 'Task two', titleMode: 'automatic', color: 'red', theme: 'paper', x: 2400 }));
    const { context, elements, calls, onEvent } = await boot(board, { terminals: true });
    const live = Array.from(vm.runInContext('[...sessions.values()]', context)), terminals = live.map(s => s.terminal);
    for (const s of live) { s.status = 'running'; s.terminal.selection = 'kept output'; }
    vm.runInContext('openTerminalSwitcher()', context);
    switcherSearch(elements, 'task');
    elements.get('#terminal-switcher').dispatch('keydown', { key: 'ArrowDown' });
    const active = switcherState(context).active;
    assert.equal(active, board.cards[1].id);
    onEvent({ type: 'title', id: active, title: 'Task renamed', titleMode: 'automatic', titleRevision: 1 });
    assert.equal(switcherState(context).active, active);
    assert.equal(switcherState(context).query, 'task');
    assert.equal(elements.get('#switcher-results').children[1].children[1].children[0].textContent, 'Task renamed');
    assert.equal(live[1].element.querySelector('.card-title').attributes.get('aria-label'), 'Rename terminal: Task renamed');
    const minimap = elements.get('#minimap-cards').children;
    assert.deepEqual(minimap.map(node => node.title), ['Task one', 'Task renamed']);
    assert.ok(minimap[0].classList.contains('color-purple'));
    assert.ok(minimap[1].classList.contains('color-red'));
    assert.ok(outlineTerminals(elements)[1].classList.contains('color-red'));
    elements.get('#terminal-switcher').dispatch('keydown', { key: 'Enter' });
    assert.equal(json(context, 'selected'), active);
    assert.equal(json(context, 'workspace.camera.z'), .65);
    assert.equal(elements.get('#terminal-style').hidden, true, 'revealing a terminal never opens its color and theme picker');
    assert.ok(live[1].element.classList.contains('color-red'));
    assert.deepEqual(live.map(s => s.terminal.options.theme.background), ['#101827', '#faf7f0']);
    for (let i = 0; i < live.length; i++) {
        assert.equal(live[i].terminal, terminals[i]);
        assert.equal(terminals[i].selection, 'kept output');
        assert.equal(live[i].status, 'running');
    }
    assert.deepEqual(calls.map(call => call.action), ['initialize']);
});

test('switcher searches automatic title events live and honors manual precedence and stale revisions', async () => {
    const board = createWorkspace();
    const automatic = createCard({ title: 'repo · Codex', titleMode: 'automatic' });
    const manual = createCard({ title: 'Manual task', titleMode: 'manual' });
    board.cards.push(automatic, manual);
    const { context, elements, onEvent, document } = await boot(board, {
        respond: (action, payload) => action === 'rename-title'
            ? { card: { title: payload.title, titleMode: payload.mode, titleRevision: 3 } } : null
    });
    vm.runInContext('openTerminalSwitcher()', context);
    switcherSearch(elements, 'fix ไทย');
    assert.deepEqual(switcherState(context).matches, []);
    const event = { type: 'title', id: automatic.id, title: 'Fix ไทย <task>', titleMode: 'automatic', titleRevision: 1 };
    onEvent(event);
    assert.deepEqual(switcherState(context).matches, [automatic.id]);
    assert.equal(elements.get('#switcher-results').children[0].children[1].children[0].textContent, event.title);
    assert.equal(switcherState(context).active, automatic.id);
    assert.equal(switcherState(context).query, 'fix ไทย');
    assert.equal(document.activeElement, elements.get('#switcher-query'));
    onEvent({ ...event, title: 'Stale', titleRevision: 0 });
    onEvent({ ...event, id: manual.id, titleRevision: 9 });
    assert.deepEqual(switcherState(context).matches, [automatic.id]);
    onEvent({ ...event, title: 'Another task', titleRevision: 2 });
    assert.deepEqual(switcherState(context).matches, []);
    switcherSearch(elements, 'another');
    assert.deepEqual(switcherState(context).matches, [automatic.id]);
    await vm.runInContext('renameTerminal(workspace.cards[0], "manual", "My task")', context);
    assert.deepEqual(switcherState(context).matches, []);
    switcherSearch(elements, 'my task');
    onEvent({ ...event, title: 'Late generated task', titleRevision: 4 });
    assert.deepEqual(switcherState(context).matches, [automatic.id]);
    assert.equal(elements.get('#switcher-results').children[0].children[1].children[0].textContent, 'My task');
    assert.equal(document.activeElement, elements.get('#switcher-query'));
});

test('switcher shortcut works with a collapsed sidebar and restores focus without changing sidebar preferences', async () => {
    const { context, elements, document } = await navigationBoard({ cards: [['Shell', 0, 0]] });
    outlineCanvases(elements)[0].children[0].children[0].click();
    elements.get('#sidebar-toggle').click();
    elements.get('#viewport').focus();
    const preferences = json(context, 'sidebarPreferences');
    navigationKey(context, 'P', { ctrlKey: true, shiftKey: true });
    assert.equal(switcherState(context).open, true);
    assert.equal(document.activeElement, elements.get('#switcher-query'));
    assert.equal(elements.get('#sidebar').hidden, true);
    elements.get('#terminal-switcher').dispatch('keydown', { key: 'Escape' });
    assert.equal(document.activeElement, elements.get('#viewport'));
    assert.deepEqual(json(context, 'sidebarPreferences'), preferences);
    assert.equal(preferences.folded.length, 1);
    assert.equal(elements.get('#sidebar').hidden, true);
});

test('switcher shortcut focuses the query without taking Ctrl+P, slash, or Focus shortcuts', async () => {
    const { context, elements, id, state } = await navigationBoard({ cards: [['Shell', 0, 0], ['Codex', 2000, 0]] });
    vm.runInContext(`select(${JSON.stringify(id('Codex'))}, { type: false })`, context);
    assert.equal(navigationKey(context, 'p', { ctrlKey: true }).prevented, false);
    assert.equal(navigationKey(context, 'P', { ctrlKey: true, shiftKey: true, altKey: true }).prevented, false);
    assert.equal(navigationKey(context, 'P', { ctrlKey: true, shiftKey: true }).prevented, true);
    assert.equal(switcherState(context).open, true);
    assert.equal(switcherState(context).active, id('Codex'));
    assert.equal(elements.get('#switcher-query').focusCount, 1);
    const terminal = vm.runInContext(`sessions.get(${JSON.stringify(id('Shell'))}).terminal`, context);
    const key = { type: 'keydown', key: 'P', ctrlKey: true, metaKey: false, shiftKey: true, altKey: false };
    assert.equal(terminal.keyHandler(key), false);
    assert.equal(terminal.keyHandler({ ...key, ctrlKey: false, metaKey: true }), false);
    assert.equal(terminal.keyHandler({ ...key, shiftKey: false }), true);
    // App shortcuts are inert while the switcher is modal.
    navigationKey(context, 'F', { ctrlKey: true, shiftKey: true });
    assert.equal(state().focusedTerminal, null);
    elements.get('#switcher-close').onclick();
    navigationKey(context, '/');
    assert.equal(elements.get('#search').focusCount, 1);
    navigationKey(context, 'P', { metaKey: true, shiftKey: true });
    assert.equal(switcherState(context).open, true);
});

test('switcher keyboard confirmation reveals a duplicate title by ID at the same zoom and Enter separately types', async () => {
    const { context, elements, state } = await navigationBoard({ cards: [['Shell', 0, 0], ['Shell', 2200, 0]], camera: { x: 100, y: 48, z: .65 } });
    const ids = json(context, 'workspace.cards.map(card => card.id)');
    vm.runInContext('openTerminalSwitcher()', context);
    const dialog = elements.get('#terminal-switcher'), query = elements.get('#switcher-query');
    assert.deepEqual(switcherState(context).matches, ids);
    dialog.dispatch('keydown', { key: 'ArrowUp' });
    assert.equal(switcherState(context).active, ids[1], 'arrows wrap in sidebar order');
    assert.equal(query.attributes.get('aria-activedescendant'), `switcher-option-${ids[1]}`);
    const options = elements.get('#switcher-results').children;
    assert.equal(options[1].attributes.get('aria-selected'), 'true');
    assert.match(options[1].title, new RegExp(ids[1]));
    const before = state();
    assert.equal(before.selected, null, 'browsing does not select or pan');
    let stopped = false, prevented = false;
    dialog.dispatch('keydown', { key: 'Enter', stopPropagation() { stopped = true; }, preventDefault() { prevented = true; } });
    assert.equal(stopped && prevented, true);
    assert.equal(switcherState(context).open, false);
    const now = state();
    assert.equal(now.selected, ids[1]);
    assert.deepEqual(now.highlighted, [ids[1]]);
    assert.equal(now.camera.z, .65);
    assert.ok(now.camera.x < before.camera.x);
    assert.deepEqual(Object.values(now.typed), [0, 0]);
    assert.equal(query.attributes.has('aria-activedescendant'), false);
    assert.equal(query.attributes.get('aria-expanded'), 'false');
    navigationKey(context, 'Enter', { repeat: true });
    assert.equal(state().typed[ids[1]], 0, 'a held confirmation never starts typing');
    navigationKey(context, 'Enter');
    assert.equal(state().typed[ids[1]], 1);
});

test('switcher and sidebar share case-insensitive title, live folder, and profile filtering without AI', async () => {
    const { context, elements, id, onEvent } = await navigationBoard({ cards: [['Default shell', 0, 0, { cwd: '/one' }], ['Manual API', 700, 0, { profile: 'codex', cwd: '/repo' }]] });
    vm.runInContext('openTerminalSwitcher()', context);
    switcherSearch(elements, ' API   CODEX ');
    assert.deepEqual(switcherState(context).matches, [id('Manual API')]);
    const search = elements.get('#search'); search.value = 'api codex'; search.oninput();
    assert.deepEqual(outlineTitles(elements, 0), ['Manual API']);
    onEvent({ type: 'cwd', id: id('Manual API'), cwd: '/Live/Folder' });
    switcherSearch(elements, 'live/folder');
    assert.deepEqual(switcherState(context).matches, [id('Manual API')]);
    switcherSearch(elements, 'default');
    assert.deepEqual(switcherState(context).matches, [id('Default shell')]);
    switcherSearch(elements, '<script>');
    assert.deepEqual(switcherState(context).matches, []);
    assert.equal(elements.get('#switcher-status').textContent, 'No matching terminals.');
    elements.get('#terminal-switcher').dispatch('keydown', { key: 'Enter' });
    assert.equal(switcherState(context).open, true);
    assert.equal(elements.get('#switcher-query').attributes.has('aria-activedescendant'), false);
});

test('open switcher preserves query and active ID through effective-title changes, creation, and removal', async () => {
    const { context, elements } = await navigationBoard({ cards: [['Task one', 0, 0], ['Task two', 700, 0], ['Other', 1400, 0]] });
    vm.runInContext('openTerminalSwitcher()', context);
    switcherSearch(elements, 'task');
    elements.get('#terminal-switcher').dispatch('keydown', { key: 'ArrowDown' });
    const active = switcherState(context).active;
    // #28's effective-title integration contract: update card.title after precedence, then refresh.
    vm.runInContext(`findCard(${JSON.stringify(active)}).title = 'Task generated <title>'; refresh()`, context);
    assert.equal(switcherState(context).active, active);
    assert.equal(switcherState(context).query, 'task');
    assert.equal(elements.get('#switcher-results').children[1].children[1].children[0].textContent, 'Task generated <title>');
    assert.equal(vm.runInContext(`sessions.get(${JSON.stringify(active)}).element.querySelector('.card-title').textContent`, context), 'Task generated <title>');
    const added = createCard({ title: 'Task new' }); context.newCard = added;
    vm.runInContext('workspace.cards.push(newCard); mount(newCard); refresh()', context);
    assert.equal(switcherState(context).active, active);
    assert.equal(switcherState(context).matches.length, 3);
    vm.runInContext(`removeCard(findCard(${JSON.stringify(active)}))`, context);
    assert.equal(switcherState(context).active, added.id, 'the next surviving result keeps the same row');
    vm.runInContext(`findCard(${JSON.stringify(added.id)}).title = 'Renamed'; refresh()`, context);
    assert.equal(switcherState(context).matches.length, 1);
    assert.equal(elements.get('#switcher-query').ownerDocument.activeElement, elements.get('#switcher-query'), 'live updates leave typing in the query');
    // A stale pointer click must not jump to a removed target or close the switcher.
    vm.runInContext(`confirmTerminalSwitch(${JSON.stringify(active)})`, context);
    assert.equal(switcherState(context).open, true);
    assert.equal(switcherState(context).query, 'task');
});

test('switcher cancellation restores prior focus and selection or falls back when the opener disappears', async () => {
    const { context, elements, document, state } = await navigationBoard({ cards: [['A', 0, 0], ['B', 700, 0]] });
    const opener = elements.get('#workspace-name'); opener.focus();
    const before = state();
    vm.runInContext('openTerminalSwitcher()', context);
    elements.get('#terminal-switcher').dispatch('keydown', { key: 'ArrowDown' });
    let interceptedButton = false;
    elements.get('#terminal-switcher').dispatch('keydown', { key: 'Enter', target: { closest: selector => selector === 'button' ? {} : null }, preventDefault() { interceptedButton = true; } });
    assert.equal(interceptedButton, false, 'the close button keeps its native Enter activation');
    assert.equal(switcherState(context).open, true);
    elements.get('#terminal-switcher').dispatch('keydown', { key: 'Escape' });
    assert.equal(document.activeElement, opener);
    assert.deepEqual(state(), before);
    vm.runInContext('openTerminalSwitcher()', context);
    opener.isConnected = false;
    elements.get('#terminal-switcher').dispatch('cancel');
    assert.equal(document.activeElement, elements.get('#viewport'));
    assert.equal(switcherState(context).open, false);
});

test('switcher handles an empty canvas, stopped targets, pointer confirmation, and Focus mode without starting commands', async () => {
    const empty = await navigationBoard({ cards: [] });
    vm.runInContext('openTerminalSwitcher()', empty.context);
    assert.match(empty.elements.get('#switcher-status').textContent, /no terminals/i);
    empty.elements.get('#terminal-switcher').dispatch('keydown', { key: 'ArrowDown' });
    empty.elements.get('#terminal-switcher').dispatch('keydown', { key: 'Enter' });
    assert.equal(switcherState(empty.context).open, true);
    const { context, elements, id, state, calls } = await navigationBoard({ cards: [['A', 0, 0], ['B', 3000, 0]], running: false });
    vm.runInContext(`setFocus(${JSON.stringify(id('A'))}, { type: false }); openTerminalSwitcher()`, context);
    elements.get('#switcher-results').children[1].onclick();
    assert.equal(state().focusedTerminal, id('B'));
    assert.equal(state().selected, id('B'));
    navigationKey(context, 'Enter');
    assert.equal(vm.runInContext(`sessions.get(${JSON.stringify(id('B'))}).element.querySelector('[data-action="toggle"]').focusCount`, context), 1);
    assert.equal(calls.some(call => call.action === 'start'), false);
    elements.get('#exit-focus').onclick();
    assert.ok(state().camera.x < 0, 'Focus defers the reveal until returning to the canvas');
});

const AGENT_TARGETS = [
    { id: 'claude', name: 'Claude Code', folders: ['C:\Users\me\.claude\skills'], detected: ['Claude Code'], status: 'missing' },
    { id: 'agents', name: 'Codex, Gemini CLI, opencode, and other agents', folders: ['C:\Users\me\.agents\skills'], detected: [], status: 'missing' },
];
const agentRows = elements => elements.get('#agent-targets').children;
const agentBox = row => row.children[0];

test('agent setup and terminal search keep each other modal and remain available after closing', async () => {
    const board = createWorkspace(); board.cards.push(createCard({ title: 'Shell' }));
    const { context, elements, calls } = await boot(board, { respond: action => action === 'agent-setup' ? { targets: structuredClone(AGENT_TARGETS) } : null });
    elements.get('#agent-setup').onclick(); await flush();
    assert.equal(elements.get('#agent-dialog').open, true);
    navigationKey(context, 'P', { ctrlKey: true, shiftKey: true });
    assert.equal(!!switcherState(context).open, false);
    elements.get('#agent-dialog').close();
    navigationKey(context, 'P', { ctrlKey: true, shiftKey: true });
    assert.equal(switcherState(context).open, true);
    const setupCalls = () => calls.filter(call => call.action === 'agent-setup').length;
    const before = setupCalls();
    elements.get('#agent-setup').onclick(); await flush();
    assert.equal(setupCalls(), before, 'search blocks setup before any host request');
    assert.equal(elements.get('#agent-dialog').open, false);
    elements.get('#terminal-switcher').dispatch('keydown', { key: 'Escape' });
    elements.get('#agent-setup').onclick(); await flush();
    assert.equal(elements.get('#agent-dialog').open, true);
    assert.equal(setupCalls(), before + 1);
});

test('the first launch offers the agent setup once and declining it is remembered', async () => {
    const respond = (action, payload) => action === 'initialize'
        ? { workspace: createWorkspace(), profiles: PROFILES, home: '', platform: 'win32', agentSetup: true }
        : action === 'agent-setup' ? { targets: structuredClone(AGENT_TARGETS) } : null;
    const { calls, elements } = await boot(createWorkspace(), { respond });
    await flush();
    assert.equal(elements.get('#agent-dialog').open, true);
    assert.deepEqual(agentRows(elements).map(row => agentBox(row).value), ['claude', 'agents']);
    assert.deepEqual(agentRows(elements).map(row => agentBox(row).checked), [true, false], 'what this computer uses is preselected');
    assert.match(agentRows(elements)[1].children[1].children[1].textContent, /Not found/);
    // Not now, the close button, and Escape all close the dialog; each declines the offer.
    elements.get('#agent-dialog').close(); elements.get('#agent-dialog').dispatch('close'); await flush();
    assert.deepEqual(structuredClone(calls.filter(c => c.action === 'agent-setup').map(c => c.payload)), [{}, { dismiss: true }]);
    // Reopened from the sidebar, closing it records nothing more.
    elements.get('#agent-setup').onclick(); await flush();
    assert.equal(elements.get('#agent-dialog').open, true);
    elements.get('#agent-dialog').close(); elements.get('#agent-dialog').dispatch('close'); await flush();
    assert.deepEqual(structuredClone(calls.filter(c => c.action === 'agent-setup').map(c => c.payload)), [{}, { dismiss: true }, {}]);
});

test('Settings › Set up AI agents installs the skill where the user chose and reports failures in the dialog', async () => {
    let fail = true;
    const targets = structuredClone(AGENT_TARGETS);
    targets[0].status = 'current'; targets[1].detected = ['Codex']; targets[1].status = 'outdated';
    const respond = (action, payload) => action !== 'agent-setup' ? null
        : payload.install && fail ? { error: 'Could not install the skill in C:\Users\me\.agents\skills\terminal-canvas\SKILL.md: Access is denied.' }
            : { targets, installed: payload.install || [] };
    const { calls, elements } = await boot(createWorkspace(), { respond });
    assert.deepEqual(calls.map(c => c.action), ['initialize'], 'the setup is not offered after the first launch');
    // The footer's gear opens the Settings menu, whose first item is the agent setup.
    elements.get('#settings-menu').hidden = true; // as the markup starts it
    elements.get('#settings').onclick();
    assert.equal(elements.get('#settings-menu').hidden, false);
    assert.equal(elements.get('#settings').attributes.get('aria-expanded'), 'true');
    elements.get('#settings').onclick();
    assert.equal(elements.get('#settings-menu').hidden, true, 'the gear also closes it');
    elements.get('#settings').onclick();
    elements.get('#settings-menu').dispatch('keydown', { key: 'Escape' });
    assert.equal(elements.get('#settings-menu').hidden, true, 'Escape closes it');
    elements.get('#settings').onclick();
    elements.get('#agent-setup').onclick(); await flush();
    assert.equal(elements.get('#settings-menu').hidden, true, 'choosing an item closes it');
    assert.equal(elements.get('#settings').attributes.get('aria-expanded'), 'false');
    assert.equal(elements.get('#agent-dialog').open, true);
    assert.deepEqual(agentRows(elements).map(row => agentBox(row).checked), [false, true], 'installed copies are not preselected');
    assert.equal(agentRows(elements)[1].children[1].children[0].children[1].textContent, 'UPDATE');
    agentBox(agentRows(elements)[0]).checked = true;
    elements.get('#agent-form').onsubmit({ preventDefault() {} }); await flush();
    assert.equal(elements.get('#agent-dialog').open, true);
    assert.equal(elements.get('#agent-error').hidden, false);
    assert.match(elements.get('#agent-error').textContent, /Access is denied/);
    fail = false;
    elements.get('#agent-form').onsubmit({ preventDefault() {} }); await flush();
    assert.equal(elements.get('#agent-dialog').open, false);
    assert.deepEqual(structuredClone(calls.filter(c => c.action === 'agent-setup').map(c => c.payload)).slice(1), [{ install: ['claude', 'agents'] }, { install: ['claude', 'agents'] }]);
    assert.match(elements.get('#toast').textContent, /installed for Claude Code and Codex, Gemini CLI, opencode, and other agents/);
    // Nothing chosen only closes the dialog.
    elements.get('#agent-setup').onclick(); await flush();
    agentRows(elements).forEach(row => { agentBox(row).checked = false; });
    elements.get('#agent-form').onsubmit({ preventDefault() {} }); await flush();
    assert.equal(elements.get('#agent-dialog').open, false);
    assert.equal(calls.filter(c => c.action === 'agent-setup').length, 4);
});


const TMUX_MISSING = {
    installed: false, path: null, version: null, minimum: '3.3', manager: 'winget and MSYS2',
    command: "winget install --id MSYS2.MSYS2 -e; & 'C:\\msys64\\usr\\bin\\bash.exe' -lc 'pacman -Sy --noconfirm --needed tmux util-linux'",
};
const tmuxPayloads = calls => structuredClone(calls.filter(c => c.action === 'tmux-setup').map(c => c.payload));

test('the first launch offers tmux after the agent setup closes, once, and declining it is remembered', async () => {
    const respond = action => action === 'initialize'
        ? { workspace: createWorkspace(), profiles: PROFILES, home: '', platform: 'win32', agentSetup: true, tmuxSetup: true }
        : action === 'agent-setup' ? { targets: structuredClone(AGENT_TARGETS) }
            : action === 'tmux-setup' ? structuredClone(TMUX_MISSING) : null;
    const { calls, elements } = await boot(createWorkspace(), { respond });
    await flush();
    assert.equal(elements.get('#agent-dialog').open, true);
    assert.equal(!!elements.get('#tmux-dialog').open, false, 'one dialog at a time');
    assert.deepEqual(tmuxPayloads(calls), []);
    elements.get('#agent-dialog').close(); await flush();
    assert.equal(elements.get('#tmux-dialog').open, true);
    assert.equal(elements.get('#tmux-status').textContent, 'tmux is not installed.');
    assert.equal(elements.get('#tmux-command').textContent, TMUX_MISSING.command);
    assert.equal(elements.get('#tmux-plan').hidden, false);
    assert.equal(elements.get('#tmux-cancel').textContent, 'Not now');
    elements.get('#tmux-dialog').close(); await flush();
    assert.deepEqual(tmuxPayloads(calls), [{}, { dismiss: true }]);
    // Closing the agent setup again (from Settings) does not offer tmux again.
    elements.get('#agent-setup').onclick(); await flush();
    elements.get('#agent-dialog').close(); await flush();
    assert.equal(elements.get('#tmux-dialog').open, false);
    // Reopened from Settings, closing it records nothing more.
    elements.get('#tmux-setup').onclick(); await flush();
    assert.equal(elements.get('#tmux-dialog').open, true);
    elements.get('#tmux-dialog').close(); await flush();
    assert.deepEqual(tmuxPayloads(calls), [{}, { dismiss: true }, {}]);
});

test('without the agent offer, the first launch offers tmux right away', async () => {
    const respond = action => action === 'initialize'
        ? { workspace: createWorkspace(), profiles: PROFILES, home: '', platform: 'darwin', tmuxSetup: true }
        : action === 'tmux-setup' ? structuredClone(TMUX_MISSING) : null;
    const { elements } = await boot(createWorkspace(), { respond });
    await flush();
    assert.equal(elements.get('#tmux-dialog').open, true);
});

test('Settings › Install tmux runs the install in its own terminal and reports failures in the dialog', async () => {
    let status = { ...TMUX_MISSING, path: 'C:\\msys64\\usr\\bin\\tmux.exe', version: '3.2' }, fail = true;
    const respond = (action, payload) => action === 'create-card' ? { card: createCard(payload) }
        : action !== 'tmux-setup' ? null
            : payload.install && fail ? { error: 'Could not save the tmux setup: Access is denied.' } : structuredClone(status);
    const { context, calls, elements } = await boot(createWorkspace(), { respond, terminals: true });
    assert.deepEqual(calls.map(c => c.action), ['initialize'], 'nothing is offered after the first launch');
    elements.get('#settings').onclick();
    elements.get('#tmux-setup').onclick(); await flush();
    assert.equal(elements.get('#settings-menu').hidden, true, 'choosing an item closes the menu');
    assert.equal(elements.get('#tmux-dialog').open, true);
    assert.equal(elements.get('#tmux-status').textContent, 'tmux 3.2 is at C:\\msys64\\usr\\bin\\tmux.exe, but 3.3 or newer is needed.');
    assert.equal(elements.get('#tmux-install').lastChild.textContent, 'Update tmux');
    elements.get('#tmux-form').onsubmit({ preventDefault() {} }); await flush();
    assert.equal(elements.get('#tmux-dialog').open, true);
    assert.equal(elements.get('#tmux-error').hidden, false);
    assert.match(elements.get('#tmux-error').textContent, /Access is denied/);
    assert.equal(json(context, 'workspace.cards.length'), 0, 'a failed request starts nothing');
    fail = false;
    elements.get('#tmux-form').onsubmit({ preventDefault() {} }); await flush();
    assert.equal(elements.get('#tmux-dialog').open, false);
    const install = json(context, 'workspace.cards[0]');
    assert.deepEqual([install.title, install.command, install.profile], ['Install tmux', TMUX_MISSING.command, 'shell']);
    assert.equal(calls.filter(c => c.action === 'start').at(-1).payload.card.id, install.id);
    assert.match(elements.get('#toast').textContent, /installing in the new terminal/);
    assert.deepEqual(tmuxPayloads(calls), [{}, { install: true }, { install: true }]);

    // Once tmux is ready, the dialog only reports it.
    status = { ...TMUX_MISSING, installed: true, path: '/opt/homebrew/bin/tmux', version: '3.8' };
    elements.get('#tmux-setup').onclick(); await flush();
    assert.equal(elements.get('#tmux-status').textContent, 'tmux 3.8 is installed: /opt/homebrew/bin/tmux');
    assert.equal(elements.get('#tmux-status').classList.contains('ready'), true);
    assert.deepEqual([elements.get('#tmux-plan').hidden, elements.get('#tmux-install').hidden], [true, true]);
    assert.equal(elements.get('#tmux-cancel').textContent, 'Close');
    elements.get('#tmux-dialog').close();

    // Without a package manager it says what to do instead.
    status = { ...TMUX_MISSING, manager: null, command: null };
    elements.get('#tmux-setup').onclick(); await flush();
    assert.match(elements.get('#tmux-status').textContent, /^tmux is not installed\. No supported package manager was found\. Install tmux 3\.3 or newer yourself/);
    assert.equal(elements.get('#tmux-install').hidden, true);
});


test('automatic titles update hidden canvases and persist without switching or starting terminals', async () => {
    const board = twoCanvases();
    board.cards.forEach(card => { card.titleMode = 'automatic'; });
    const { context, elements, onEvent, calls } = await boot(board);
    const hidden = board.cards[1].id;
    const title = () => vm.runInContext(`anyCard('${hidden}').title`, context);
    const event = { type: 'title', id: hidden, title: 'Background task', titleMode: 'automatic', titleRevision: 1 };
    onEvent(event);
    assert.equal(title(), 'Background task');
    assert.equal(outlineTerminals(elements, 1)[0].children[1].textContent, 'Background task', 'the sidebar shows it without a visit');
    assert.equal(json(context, 'activeCanvas.id'), 'canvas-0');
    assert.equal(vm.runInContext(`sessions.get('${hidden}').element.hidden`, context), true);
    assert.equal(vm.runInContext(`sessions.get('${hidden}').element.querySelector('.card-title').attributes.get('aria-label')`, context), 'Rename terminal: Background task');
    onEvent({ ...event, title: 'Stale', titleRevision: 0 });
    onEvent({ ...event, title: 'Wrong epoch', titleEpoch: 99, titleRevision: 2 });
    assert.equal(title(), 'Background task');
    await vm.runInContext('save()', context);
    assert.equal(calls.find(call => call.action === 'save').payload.cards.find(card => card.id === hidden).title, 'Background task');
    vm.runInContext('switchCanvas("canvas-1"); openTerminalSwitcher()', context);
    assert.equal(outlineTerminals(elements, 1)[0].children[1].textContent, 'Background task');
    assert.equal(elements.get('#minimap-cards').children[0].title, 'Background task');
    elements.get('#switcher-query').value = 'Background'; elements.get('#switcher-query').oninput();
    assert.deepEqual(switcherState(context).matches, [hidden]);
    vm.runInContext(`anyCard('${hidden}').titleMode = 'manual'; switchCanvas('canvas-0')`, context);
    onEvent({ ...event, title: 'Late automatic', titleRevision: 3 });
    assert.equal(title(), 'Background task');
    assert.equal(calls.some(call => ['start', 'stop'].includes(call.action)), false);
});

test('pending title renames finish on their owning canvas after a canvas switch', async () => {
    const board = twoCanvases(), id = board.cards[0].id;
    board.cards[0].titleMode = 'automatic';
    let finish;
    const { context, onEvent } = await boot(board, { respond: (action, payload) => action === 'rename-title'
        ? new Promise(resolve => { finish = () => resolve({ card: { title: payload.title, titleMode: 'manual', titleRevision: 2 } }); }) : null });
    const pending = vm.runInContext('renameTerminal(workspace.cards[0], "manual", "Chosen name")', context);
    await flush();
    vm.runInContext('switchCanvas("canvas-1")', context);
    onEvent({ type: 'title', id, title: 'Deferred generated name', titleMode: 'automatic', titleRevision: 3 });
    finish(); await pending;
    assert.equal(vm.runInContext(`anyCard('${id}').title`, context), 'Chosen name');
    assert.equal(vm.runInContext(`anyCard('${id}').titleRevision`, context), 2);
    assert.equal(json(context, 'activeCanvas.id'), 'canvas-1');
});

test('the footer Keep running button and the Settings item switch together and show the host state', async () => {
    let enabled = false;
    const respond = (action, payload) => {
        if (action !== 'keep-running') return null;
        enabled = payload.enabled;
        return { enabled, via: enabled ? 'helper' : null, available: true, sessions: [] };
    };
    const { elements, calls } = await boot(createWorkspace(), { respond });
    const button = elements.get('#keep-toggle');
    const shown = () => [button.attributes.get('aria-pressed'), elements.get('#keep-toggle-state').textContent,
        elements.get('#keep-setting').attributes.get('aria-checked')];
    button.onclick(); await flush();
    assert.deepEqual(shown(), ['true', 'On', 'true']);
    elements.get('#keep-setting').onclick(); await flush();
    assert.deepEqual(shown(), ['false', 'Off', 'false']);
    assert.deepEqual(structuredClone(calls.filter(call => call.action === 'keep-running').map(call => call.payload)), [{ enabled: true }, { enabled: false }]);
    assert.equal(button.disabled, false);
});

test('a refused Keep running switch keeps the shown state and reports why', async () => {
    const respond = action => action === 'keep-running' ? { error: 'Keeping terminals running needs tmux, which was not found.' } : null;
    const { elements } = await boot(createWorkspace(), { respond });
    elements.get('#keep-toggle').onclick(); await flush();
    assert.equal(elements.get('#keep-toggle').attributes.get('aria-pressed'), 'false');
    assert.equal(elements.get('#keep-toggle').disabled, false);
    assert.match(elements.get('#toast').textContent, /needs tmux, which was not found/);
});

// Terminals at the given x positions, titled by position, with a note beside them.
function splitBoard(...xs) {
    const board = createWorkspace();
    board.cards = xs.map(x => createCard({ x, y: 0, title: `at ${x}` }));
    board.items = [{ id: 'note', type: 'note', x: 0, y: 900, w: 200, h: 200, text: '' }];
    return board;
}
const splitState = context => json(context, 'split');
const shown = context => json(context, '[...sessions.entries()].filter(([, s]) => s.element.classList.contains("focused")).map(([id]) => id)');

test('Focus on several selected terminals opens a split view in canvas order, and leaving restores the canvas', async () => {
    const board = splitBoard(1400, 0, 700), [right, left, middle] = board.cards.map(card => card.id);
    const { elements, context, document } = await boot(board);
    const viewport = elements.get('#viewport');
    context.ids = [right, left, middle];
    vm.runInContext('setSelection([...ids, "note"]); selected = ids[2]; refresh()', context);
    assert.match(elements.get('#focus-toggle').title, /split view/);
    elements.get('#focus-toggle').click();
    assert.deepEqual(splitState(context), { cardIds: [left, middle, right], orientation: 'row', sizes: [1 / 3, 1 / 3, 1 / 3] });
    assert.equal(json(context, 'focused'), middle, 'the selected terminal is the one to type in');
    assert.deepEqual(shown(context).sort(), [left, middle, right].sort());
    assert.equal(viewport.classList.contains('focus-mode') && viewport.classList.contains('split-mode'), true);
    assert.equal(elements.get('#split-layout').hidden, false);
    assert.equal(elements.get('#exit-focus').hidden, false);
    const dividers = elements.get('#split-dividers').children;
    assert.equal(dividers.length, 2);
    assert.deepEqual(dividers.map(divider => [divider.attributes.get('role'), divider.attributes.get('aria-orientation'), divider.tabIndex]), [['separator', 'vertical', 0], ['separator', 'vertical', 0]]);
    assert.equal(dividers[0].attributes.get('aria-label'), 'Resize at 0 and at 700');
    // The split view is saved with its canvas, which gains canvas metadata.
    const saved = json(context, 'workspaceSnapshot()');
    assert.deepEqual([saved.canvases[0].focused, saved.canvases[0].split], [middle, { cardIds: [left, middle, right], orientation: 'row', sizes: [1 / 3, 1 / 3, 1 / 3] }]);
    assert.deepEqual(Object.keys(saved.canvases[0]).slice(-2), ['focused', 'split'], 'the order the host writes');
    elements.get('#split-column').click();
    assert.equal(splitState(context).orientation, 'column');
    assert.equal(dividers[0].attributes.get('aria-orientation'), 'horizontal');
    assert.equal(elements.get('#split-column').attributes.get('aria-pressed'), 'true');
    document.dispatch('keydown', { key: 'F', ctrlKey: true, shiftKey: true, target: viewport });
    assert.equal(splitState(context), null);
    assert.equal(json(context, 'focused'), null);
    assert.deepEqual(shown(context), []);
    assert.equal(viewport.classList.contains('focus-mode') || viewport.classList.contains('split-mode'), false);
    assert.equal(elements.get('#split-layout').hidden, true);
    assert.equal(elements.get('#split-dividers').children.length, 0);
    assert.equal(json(context, '"split" in workspaceSnapshot().canvases[0]'), false);
    assert.equal(json(context, 'boardHistory.undo.length'), 0, 'views are not undo steps');
});

test('one selected terminal keeps plain Focus, and more than four are refused', async () => {
    const board = splitBoard(0, 700, 1400, 2100, 2800);
    const { elements, context } = await boot(board);
    context.ids = board.cards.map(card => card.id);
    vm.runInContext('select(ids[0]); toggleFocus()', context);
    assert.deepEqual([json(context, 'focused'), splitState(context)], [board.cards[0].id, null]);
    assert.equal(elements.get('#viewport').classList.contains('split-mode'), false);
    assert.equal(json(context, '"canvases" in workspaceSnapshot()'), false, 'plain Focus adds no canvas metadata');
    vm.runInContext('toggleFocus(); setSelection(ids); toggleFocus()', context);
    assert.equal(json(context, 'focused'), null);
    assert.match(elements.get('#toast').textContent, /up to four terminals/);
    vm.runInContext('setSelection(ids.slice(1)); toggleFocus()', context);
    assert.equal(splitState(context).cardIds.length, 4);
});

test('dividers resize neighbouring panes by pointer and keyboard, within limits', async () => {
    const board = splitBoard(0, 700);
    const { elements, context } = await boot(board);
    context.ids = board.cards.map(card => card.id);
    vm.runInContext('setSelection(ids); toggleFocus()', context);
    const divider = elements.get('#split-dividers').children[0];
    const sizes = () => splitState(context).sizes.map(size => Math.round(size * 1000) / 1000);
    // The room is the 1100px view less 36px of margins and the 10px divider.
    drag(divider, [550, 300], [655.4, 300]);
    assert.deepEqual(sizes(), [.6, .4]);
    assert.equal(divider.attributes.get('aria-valuenow'), '60');
    divider.dispatch('keydown', { key: 'ArrowLeft' });
    assert.deepEqual(sizes(), [.55, .45]);
    divider.dispatch('keydown', { key: 'ArrowRight', shiftKey: true });
    assert.deepEqual(sizes(), [.75, .25]);
    divider.dispatch('keydown', { key: 'ArrowUp' });
    assert.deepEqual(sizes(), [.75, .25], 'side by side, only Left and Right move it');
    drag(divider, [550, 300], [5000, 300]);
    assert.deepEqual(sizes(), [Math.round((1 - 120 / 1054) * 1000) / 1000, Math.round(120 / 1054 * 1000) / 1000], 'each pane keeps 120px');
    assert.deepEqual(json(context, 'workspaceSnapshot().canvases[0].split.sizes'), json(context, 'split.sizes'));
    assert.equal(json(context, 'boardHistory.undo.length'), 0);
});

test('panes are chosen by click, Focus button, or arrow keys, and closing them shrinks the split view', async () => {
    const board = splitBoard(0, 700, 1400), [a, b, c] = board.cards.map(card => card.id);
    const { context } = await boot(board);
    context.ids = [a, b, c];
    vm.runInContext('setSelection(ids); selected = ids[0]; toggleFocus()', context);
    vm.runInContext('sessions.get(ids[2]).element', context).dispatch('pointerdown');
    assert.equal(json(context, 'focused'), c, 'clicking a pane makes it the one to type in');
    vm.runInContext('navigateTerminals("left")', context);
    assert.deepEqual([json(context, 'focused'), splitState(context).cardIds], [b, [a, b, c]], 'Alt + arrows move between panes');
    vm.runInContext('setSplitOrientation("column"); navigateTerminals("up")', context);
    assert.equal(json(context, 'focused'), a);
    vm.runInContext('removeCard(findCard(ids[1]))', context);
    assert.deepEqual(splitState(context), { cardIds: [a, c], orientation: 'column', sizes: [1 / 3, 1 / 3] });
    vm.runInContext('removeCard(findCard(ids[0]))', context);
    assert.deepEqual([json(context, 'focused'), splitState(context)], [c, null], 'the last pane stays in Focus');
    assert.deepEqual(shown(context), [c]);
    vm.runInContext('setFocus(null); const other = { ...findCard(ids[2]), id: "other", x: 900 }; workspace.cards.push(other); mount(other); setSelection([ids[2], "other"]); toggleFocus()', context);
    assert.equal(splitState(context).cardIds.length, 2);
    // A pane's Focus button narrows the view to that terminal alone.
    vm.runInContext('setFocus("other", { panes: ["other"] })', context);
    assert.deepEqual([json(context, 'focused'), splitState(context)], ['other', null]);
});

test('split views are saved per canvas, restored on open, and dropped when invalid', async () => {
    const board = splitBoard(0, 700, 1400), [a, b, c] = board.cards.map(card => card.id);
    board.canvases = [
        { id: 'one', name: 'One', camera: board.camera, cardIds: [a, b], itemIds: ['note'], focused: b, split: { cardIds: [b, a], orientation: 'column', sizes: [.25, .75] } },
        { id: 'two', name: 'Two', camera: board.camera, cardIds: [c], itemIds: [] }
    ];
    board.activeCanvas = 'one';
    const { elements, context } = await boot(board);
    assert.deepEqual([json(context, 'focused'), splitState(context)], [b, { cardIds: [b, a], orientation: 'column', sizes: [.25, .75] }]);
    assert.equal(elements.get('#viewport').classList.contains('split-mode'), true);
    assert.deepEqual(json(context, 'workspaceSnapshot()'), board, 'an unchanged split saves exactly as it was read');
    vm.runInContext('switchCanvas("two")', context);
    assert.deepEqual([json(context, 'focused'), splitState(context)], [null, null]);
    assert.equal(elements.get('#viewport').classList.contains('focus-mode'), false);
    vm.runInContext('switchCanvas("one")', context);
    assert.equal(splitState(context).orientation, 'column');
    assert.deepEqual(shown(context).sort(), [a, b].sort());
    for (const split of [{ cardIds: [a, c], orientation: 'row', sizes: [.5, .5] }, { cardIds: [a, a], orientation: 'row', sizes: [.5, .5] },
        { cardIds: [a, b], orientation: 'diagonal', sizes: [.5, .5] }, { cardIds: [a, b], orientation: 'row', sizes: [.5, 0] }, { cardIds: [a, b], orientation: 'row' }]) {
        context.broken = { ...structuredClone(board), canvases: [{ ...board.canvases[0], split }, board.canvases[1]] };
        vm.runInContext('loadWorkspace(broken)', context);
        assert.deepEqual([json(context, 'focused'), splitState(context)], [b, null], JSON.stringify(split));
        assert.equal(json(context, '"split" in workspaceSnapshot().canvases[0]'), false);
    }
    // A split view without a focused pane starts with its first.
    context.unfocused = { ...structuredClone(board), canvases: [{ ...board.canvases[0], focused: undefined }, board.canvases[1]] };
    vm.runInContext('loadWorkspace(unfocused)', context);
    assert.deepEqual([json(context, 'focused'), splitState(context).cardIds], [b, [b, a]]);
});

test('a hidden canvas loses closed terminals from its split view', async () => {
    const board = splitBoard(0, 700, 1400), [a, b, c] = board.cards.map(card => card.id);
    board.canvases = [
        { id: 'one', name: 'One', camera: board.camera, cardIds: [a, b, c], itemIds: ['note'], focused: a, split: { cardIds: [a, b, c], orientation: 'row', sizes: [.2, .3, .5] } },
        { id: 'two', name: 'Two', camera: board.camera, cardIds: [], itemIds: [] }
    ];
    board.activeCanvas = 'two';
    const { context } = await boot(board);
    context.ids = [a, b, c];
    vm.runInContext('removeCard(anyCard(ids[0]))', context);
    assert.deepEqual(json(context, 'canvasStates[0].split'), { cardIds: [b, c], orientation: 'row', sizes: [.3, .5] });
    assert.equal(json(context, 'canvasStates[0].focused'), b);
    vm.runInContext('removeCard(anyCard(ids[1]))', context);
    assert.deepEqual([json(context, 'canvasStates[0].split'), json(context, 'canvasStates[0].focused')], [null, c]);
});

test('a browser controller\'s layout keeps the desktop\'s own split view', async () => {
    const board = splitBoard(0, 700), [a, b] = board.cards.map(card => card.id);
    const { context, calls } = await boot(board, { respond: (action, payload) => action === 'remote-layout-save' ? { workspace: payload.workspace } : null });
    context.ids = [a, b];
    vm.runInContext('setSelection(ids); toggleFocus(); layoutDigest = async () => "digest"', context);
    const desktop = json(context, 'workspaceSnapshot().canvases[0].split');
    const browser = json(context, 'workspaceSnapshot()');
    browser.canvases[0].split = { cardIds: [b, a], orientation: 'column', sizes: [.9, .1] };
    browser.canvases[0].focused = b;
    context.command = { action: 'layout', base: 'digest', workspace: browser };
    await vm.runInContext('applyBrowserLayout(command, titleEpoch)', context);
    const sent = JSON.parse(JSON.stringify(calls.find(call => call.action === 'remote-layout-save').payload.workspace));
    assert.deepEqual([sent.canvases[0].split, sent.canvases[0].focused], [desktop, json(context, 'focused')]);
});

// The 1100px board area beside a 385px dock: the dock and the canvas measure as laid out.
function dockRects(elements) {
    elements.get('#dock').getBoundingClientRect = () => ({ left: 0, top: 0, right: 385, bottom: 720, width: 385, height: 720 });
    elements.get('#viewport').getBoundingClientRect = () => ({ left: 393, top: 0, right: 1100, bottom: 720, width: 707, height: 720 });
}
const parentOf = (context, id) => vm.runInContext(`sessions.get(${JSON.stringify(id)}).element.parentElement`, context);

test('pinning docks terminals beside the canvas with an outline left behind, and unpinning returns them', async () => {
    const board = splitBoard(0, 700, 1400, 2100), [a, b, c, d] = board.cards.map(card => card.id);
    board.camera = { x: 50, y: 40, z: 1 };
    const { elements, context } = await boot(board);
    context.ids = [a, b, c, d];
    vm.runInContext('pinTerminal(ids[0])', context);
    assert.deepEqual(json(context, 'dock'), { width: .35, layout: { cardId: a } });
    assert.equal(parentOf(context, a), elements.get('#dock'));
    assert.equal(vm.runInContext('sessions.get(ids[0]).element.classList.contains("pinned")', context), true);
    assert.deepEqual([elements.get('#dock').hidden, elements.get('#dock-resize').hidden, elements.get('#dock').style.width], [false, false, '385px']);
    assert.equal(json(context, 'workspace.camera.x'), 50 - 385, 'the canvas content stays where it was on screen');
    const ghost = elements.get('#world').children.find(child => child.className === 'pinned-ghost');
    assert.deepEqual([ghost.textContent, ghost.style.left, ghost.style.width], ['at 0 · pinned', '0px', '660px']);
    assert.equal(vm.runInContext('sessions.get(ids[0]).element.querySelector(\'[data-action="pin"]\')', context).attributes.get('aria-pressed'), 'true');
    vm.runInContext('pinTerminal(ids[1], ids[0], "right"); pinTerminal(ids[2])', context);
    assert.deepEqual(json(context, 'dock.layout'), { orientation: 'column', sizes: [.5, .5], children: [{ orientation: 'row', children: [{ cardId: a }, { cardId: b }], sizes: [.5, .5] }, { cardId: c }] });
    assert.deepEqual(json(context, 'workspaceSnapshot().canvases[0].dock'), json(context, 'dock'), 'saved with its canvas');
    // Pinned terminals stay out of Focus, the split view, and keyboard navigation.
    vm.runInContext('setSelection([ids[0], ids[3]]); toggleFocus()', context);
    assert.deepEqual([json(context, 'focused'), json(context, 'split')], [d, null]);
    vm.runInContext('setFocus(null); select(ids[3]); navigateTerminals("left")', context);
    assert.equal(json(context, 'selected'), d, 'nothing but pinned terminals lies that way');
    const camera = json(context, 'workspace.camera');
    vm.runInContext('showTerminal(ids[2])', context);
    assert.deepEqual([json(context, 'selected'), json(context, 'workspace.camera')], [c, camera], 'a pinned terminal is shown where it is');
    assert.equal(json(context, 'boardHistory.undo.length'), 0, 'pinning is not an undo step');
    vm.runInContext('unpinTerminal(ids[0])', context);
    assert.deepEqual(json(context, 'dock.layout'), { orientation: 'column', sizes: [.5, .5], children: [{ cardId: b }, { cardId: c }] });
    assert.equal(parentOf(context, a), elements.get('#world'));
    assert.equal(elements.get('#world').children.filter(child => child.className === 'pinned-ghost' && child.isConnected).length, 2);
    // Unpinned onto a point of the canvas, it moves there as an undoable step.
    vm.runInContext('unpinTerminal(ids[1], { x: 1000, y: 500 })', context);
    assert.deepEqual(json(context, '[findCard(ids[1]).x, findCard(ids[1]).y]'), [1000 - 330, 480]);
    assert.equal(json(context, 'boardHistory.undo.length'), 1);
    const shown = json(context, 'workspace.camera.x');
    vm.runInContext('unpinTerminal(ids[2])', context);
    assert.deepEqual([json(context, 'dock'), elements.get('#dock').hidden, json(context, 'workspace.camera.x')], [null, true, shown + 385], 'closing the dock gives its room back to the canvas');
    assert.equal(json(context, '"dock" in workspaceSnapshot().canvases[0]'), false);
});

test('pinned terminals are dragged into place, onto the canvas, and resized by dividers', async () => {
    const board = splitBoard(0, 700, 1400), [a, b, c] = board.cards.map(card => card.id);
    board.camera = { x: 0, y: 0, z: 1 };
    const { elements, context } = await boot(board);
    dockRects(elements);
    context.ids = [a, b, c];
    vm.runInContext('pinTerminal(ids[0]); pinTerminal(ids[1])', context);
    const header = id => vm.runInContext(`sessions.get(${JSON.stringify(id)}).element.querySelector('.card-header')`, context);
    // a fills the top half of the dock, 8..356; dropping b near its right edge puts b on a's right.
    header(b).dispatch('pointerdown', { clientX: 100, clientY: 500 });
    header(b).dispatch('pointermove', { clientX: 300, clientY: 180 });
    assert.equal(elements.get('#dock-drop').hidden, false);
    assert.deepEqual([elements.get('#dock-drop').style.left, elements.get('#dock-drop').style.width], ['192.5px', '184.5px']);
    header(b).dispatch('pointerup', { clientX: 300, clientY: 180 });
    assert.equal(elements.get('#dock-drop').hidden, true);
    assert.deepEqual(json(context, 'dock.layout'), { orientation: 'row', children: [{ cardId: a }, { cardId: b }], sizes: [.5, .5] });
    // Dropped on the canvas, a terminal leaves the dock and lands under the pointer.
    header(a).dispatch('pointerdown', { clientX: 100, clientY: 100 });
    header(a).dispatch('pointermove', { clientX: 793, clientY: 400 });
    assert.equal(elements.get('#viewport').classList.contains('dock-unpin'), true);
    header(a).dispatch('pointerup', { clientX: 793, clientY: 400 });
    // Pinning moved the camera 385px so the canvas stayed put on screen: the drop point is 793 - 393 + 385.
    assert.deepEqual([json(context, 'dock.layout'), json(context, '[findCard(ids[0]).x, findCard(ids[0]).y]')], [{ cardId: b }, [785 - 330, 380]]);
    assert.equal(elements.get('#viewport').classList.contains('dock-unpin'), false);
    // A lone canvas terminal dropped on the dock is pinned there, and keeps its canvas place.
    const before = json(context, 'findCard(ids[2])');
    header(c).dispatch('pointerdown', { clientX: 900, clientY: 300 });
    header(c).dispatch('pointermove', { clientX: 200, clientY: 600 });
    assert.equal(elements.get('#dock-drop').hidden, false);
    header(c).dispatch('pointerup', { clientX: 200, clientY: 600 });
    assert.deepEqual(json(context, 'dock.layout'), { orientation: 'column', children: [{ cardId: b }, { cardId: c }], sizes: [.5, .5] });
    assert.deepEqual(json(context, '[findCard(ids[2]).x, findCard(ids[2]).y]'), [before.x, before.y]);
    assert.equal(json(context, 'boardHistory.undo.length'), 1, 'only the unpin onto the canvas is an undo step');
    // The divider between b and c, and the dock's own edge.
    const divider = elements.get('#dock-dividers').children[0];
    assert.deepEqual([divider.attributes.get('role'), divider.attributes.get('aria-orientation')], ['separator', 'horizontal']);
    drag(divider, [100, 360], [100, 430.4]);
    assert.deepEqual(json(context, 'dock.layout.sizes').map(size => Math.round(size * 100) / 100), [.6, .4]);
    divider.dispatch('keydown', { key: 'ArrowUp' });
    assert.deepEqual(json(context, 'dock.layout.sizes').map(size => Math.round(size * 100) / 100), [.55, .45]);
    drag(elements.get('#dock-resize'), [389, 300], [499, 300]);
    assert.equal(json(context, 'dock.width'), .45);
    elements.get('#dock-resize').dispatch('keydown', { key: 'ArrowLeft', shiftKey: true });
    assert.equal(Math.round(json(context, 'dock.width') * 100) / 100, .35);
    drag(elements.get('#dock-resize'), [389, 300], [5000, 300]);
    assert.equal(json(context, 'dock.width'), (1100 - 240) / 1100, 'the canvas keeps 240px');
});

test('docks are saved per canvas, restored, cleaned up when invalid, and lose closed terminals', async () => {
    const board = splitBoard(0, 700, 1400), [a, b, c] = board.cards.map(card => card.id);
    const layout = { orientation: 'row', children: [{ cardId: a }, { orientation: 'column', children: [{ cardId: b }, { cardId: c }], sizes: [.3, .7] }], sizes: [.4, .6] };
    board.canvases = [
        { id: 'one', name: 'One', camera: board.camera, cardIds: [a, b, c], itemIds: ['note'], dock: { width: .5, layout } },
        { id: 'two', name: 'Two', camera: board.camera, cardIds: [], itemIds: [] }
    ];
    board.activeCanvas = 'one';
    const { elements, context } = await boot(board);
    context.ids = [a, b, c];
    assert.deepEqual(json(context, 'dock'), { width: .5, layout });
    assert.equal(parentOf(context, c), elements.get('#dock'));
    assert.deepEqual(json(context, 'workspaceSnapshot()'), board, 'a dock saves exactly as it was read');
    vm.runInContext('switchCanvas("two")', context);
    assert.deepEqual([json(context, 'dock'), elements.get('#dock').hidden], [null, true]);
    assert.equal(vm.runInContext('sessions.get(ids[0]).element.hidden', context), true, 'the other canvas keeps its pinned terminals out of view');
    vm.runInContext('removeCard(anyCard(ids[1]))', context);
    assert.deepEqual(json(context, 'canvasStates[0].dock.layout'), { orientation: 'row', children: [{ cardId: a }, { cardId: c }], sizes: [.4, .6] });
    vm.runInContext('switchCanvas("one")', context);
    assert.equal(elements.get('#dock').hidden, false);
    vm.runInContext('removeCard(findCard(ids[0])); removeCard(findCard(ids[2]))', context);
    assert.deepEqual([json(context, 'dock'), elements.get('#dock').hidden], [null, true]);
    // A dock that does not fit its canvas is dropped; a pinned terminal leaves Focus and the split view.
    const fresh = splitBoard(0, 700, 1400), [x, y, z] = fresh.cards.map(card => card.id);
    for (const dock of [{ width: 2, layout: { cardId: x } }, { width: .3, layout: { cardId: 'gone' } }]) {
        context.broken = { ...structuredClone(fresh), canvases: [{ id: 'one', name: 'One', camera: fresh.camera, cardIds: [x, y, z], itemIds: ['note'], dock }], activeCanvas: 'one' };
        vm.runInContext('loadWorkspace(broken)', context);
        assert.equal(json(context, 'dock'), null);
    }
    context.mixed = { ...structuredClone(fresh), activeCanvas: 'one', canvases: [{ id: 'one', name: 'One', camera: fresh.camera, cardIds: [x, y, z], itemIds: ['note'],
        focused: x, split: { cardIds: [x, y], orientation: 'row', sizes: [.5, .5] }, dock: { width: .3, layout: { cardId: y } } }] };
    vm.runInContext('loadWorkspace(mixed)', context);
    assert.deepEqual([json(context, 'split'), json(context, 'focused'), json(context, 'dock.layout')], [null, x, { cardId: y }]);
});

test('a browser controller\'s layout keeps the desktop\'s own dock', async () => {
    const board = splitBoard(0, 700), [a, b] = board.cards.map(card => card.id);
    const { context, calls } = await boot(board, { respond: (action, payload) => action === 'remote-layout-save' ? { workspace: payload.workspace } : null });
    context.ids = [a, b];
    vm.runInContext('pinTerminal(ids[0]); layoutDigest = async () => "digest"', context);
    const browser = json(context, 'workspaceSnapshot()');
    browser.canvases[0].dock = { width: .8, layout: { cardId: b } };
    context.command = { action: 'layout', base: 'digest', workspace: browser };
    await vm.runInContext('applyBrowserLayout(command, titleEpoch)', context);
    const sent = JSON.parse(JSON.stringify(calls.find(call => call.action === 'remote-layout-save').payload.workspace));
    assert.deepEqual(sent.canvases[0].dock, { width: .35, layout: { cardId: a } });
});

test('Ctrl + scroll over the dock sizes a pinned terminal\'s text and never zooms', async () => {
    const board = splitBoard(0, 700), [a] = board.cards.map(card => card.id);
    const { elements, context } = await boot(board, { terminals: true });
    context.ids = [a];
    vm.runInContext('pinTerminal(ids[0]); sessions.get(ids[0]).placeholder.hidden = true', context);
    const camera = json(context, 'workspace.camera');
    let prevented = false;
    const over = { closest: selector => (selector === '.terminal-card' ? { dataset: { id: a } } : null) };
    elements.get('#dock').dispatch('wheel', { ctrlKey: true, deltaY: -200, deltaMode: 0, target: over, preventDefault() { prevented = true; } });
    assert.equal(prevented, true);
    assert.equal(json(context, 'findCard(ids[0]).fontSize'), 14);
    assert.deepEqual(json(context, 'workspace.camera'), camera);
    elements.get('#dock').dispatch('wheel', { ctrlKey: false, deltaY: -200, target: over, preventDefault() { throw new Error('plain scrolling stays with the terminal'); } });
});
function snapStorage(saved) {
    const values = new Map(saved === undefined ? [] : [['terminal-canvas.snapping.v1', typeof saved === 'string' ? saved : JSON.stringify(saved)]]);
    return { values, getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) };
}
const resizeHandle = (context, id) => vm.runInContext(`itemViews.get(${JSON.stringify(id)}).element.children.find(child => child.className === 'item-resize')`, context);
const guideClasses = elements => elements.get('#snap-guides').children.map(guide => guide.className);
const snapBoard = (...items) => { const board = createWorkspace(); board.camera = { x: 0, y: 0, z: 1 }; board.items.push(...items); return board; };

test('snapping starts on, is remembered on this device, and ignores stored values it does not offer', async () => {
    const storage = snapStorage();
    const { elements, context, calls } = await boot(snapBoard(), { localStorage: storage });
    const toggle = elements.get('#snap-toggle'), grid = elements.get('#snap-grid');
    assert.deepEqual(json(context, 'snapPreferences'), { enabled: true, grid: 24 });
    assert.equal(toggle.attributes.get('aria-pressed'), 'true');
    assert.equal(grid.hidden, false);
    assert.equal(grid.value, '24');
    toggle.click();
    assert.equal(toggle.attributes.get('aria-pressed'), 'false');
    assert.equal(grid.hidden, true, 'the grid size shows only while snapping is on');
    assert.deepEqual(JSON.parse(storage.values.get('terminal-canvas.snapping.v1')), { enabled: false, grid: 24 });
    toggle.click();
    grid.value = '48'; grid.onchange();
    assert.deepEqual(JSON.parse(storage.values.get('terminal-canvas.snapping.v1')), { enabled: true, grid: 48 });
    grid.value = '7'; grid.onchange();
    assert.equal(grid.value, '48', 'a size the menu does not offer is refused');
    grid.value = '0'; grid.onchange();
    assert.deepEqual(json(context, 'snapPreferences'), { enabled: true, grid: 0 }, 'No grid still snaps to items');
    assert.deepEqual(calls.map(call => call.action), ['initialize'], 'a preference never saves the workspace');
    assert.equal(json(context, 'boardHistory.undo.length'), 0);
    assert.equal(json(context, '"snapping" in workspaceSnapshot()'), false);
    for (const saved of [{ enabled: true, grid: 48 }, { enabled: 'yes', grid: 7 }, 'not json']) {
        const reopened = await boot(snapBoard(), { localStorage: snapStorage(saved) });
        assert.deepEqual(json(reopened.context, 'snapPreferences'), typeof saved === 'object' && saved.enabled === true ? saved : { enabled: true, grid: 24 });
    }
    const blocked = await boot(snapBoard(), { localStorage: { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); } } });
    blocked.elements.get('#snap-toggle').click();
    assert.equal(json(blocked.context, 'snapPreferences.enabled'), false, 'blocked storage still lets snapping turn off');
    elements.get('#help').onclick();
    assert.match(elements.get('#info-content').innerHTML, /Snap to the grid and items.*hold Alt/);
});

test('a snapped move is one undo step, and holding Alt places freely at once', async () => {
    const { elements, context, window } = await boot(snapBoard(note('a', 0, 0), note('far', 5000, 5000)), { localStorage: snapStorage({ enabled: true, grid: 24 }) });
    const element = vm.runInContext('itemViews.get("a").element', context);
    const position = () => json(context, '[workspace.items[0].x, workspace.items[0].y]');
    drag(element, [0, 0], [100, 50]);
    assert.deepEqual(position(), [96, 48]);
    assert.equal(json(context, 'boardHistory.undo.length'), 1);
    element.dispatch('pointerdown', { clientX: 0, clientY: 0 });
    element.dispatch('pointermove', { clientX: 110, clientY: 70, altKey: true });
    assert.deepEqual(position(), [206, 118]);
    let prevented = 0;
    window.dispatch('keyup', { key: 'Alt', preventDefault() { prevented++; } });
    assert.deepEqual(position(), [216, 120], 'releasing Alt snaps without moving the pointer');
    window.dispatch('keydown', { key: 'Alt', preventDefault() { prevented++; } });
    assert.deepEqual(position(), [206, 118]);
    assert.equal(prevented, 2, 'Alt does not reach the window during a drag');
    element.dispatch('pointerup', { clientX: 110, clientY: 70 });
    assert.deepEqual(position(), [206, 118]);
    assert.equal(json(context, 'boardHistory.undo.length'), 2);
    window.dispatch('keyup', { key: 'Alt', preventDefault() { prevented++; } });
    assert.deepEqual(position(), [206, 118], 'Alt does nothing once the drag ends');
    assert.equal(prevented, 2);
    vm.runInContext('undo()', context);
    assert.deepEqual(position(), [96, 48]);
    // Turned off, moves follow the pointer exactly.
    elements.get('#snap-toggle').click();
    drag(element, [0, 0], [5, 7]);
    assert.deepEqual(position(), [101, 55]);
});

test('moves snap to the edges of elements in view, guided, at a constant screen distance', async () => {
    const board = snapBoard(note('a', 0, 0), note('b', 300, 0), note('hidden', 197, 2000), { id: 'wire', type: 'line', start: { id: 'a' }, end: { id: 'b' } });
    const { elements, context } = await boot(board, { localStorage: snapStorage({ enabled: true, grid: 0 }) });
    const element = vm.runInContext('itemViews.get("a").element', context);
    const a = () => json(context, '[workspace.items[0].x, workspace.items[0].y]');
    element.dispatch('pointerdown', { clientX: 0, clientY: 0 });
    element.dispatch('pointermove', { clientX: 97, clientY: 3 });
    assert.deepEqual(a(), [100, 0], 'the right edge meets b, and the top edges align');
    assert.deepEqual(guideClasses(elements), ['snap-guide vertical', 'snap-guide horizontal', 'snap-guide horizontal', 'snap-guide horizontal']);
    assert.deepEqual(elements.get('#snap-guides').children.map(guide => [guide.style.left, guide.style.top, guide.style.width, guide.style.height]),
        [['300px', '0px', '0px', '200px'], ['100px', '0px', '400px', '0px'], ['100px', '100px', '400px', '0px'], ['100px', '200px', '400px', '0px']]);
    assert.equal(vm.runInContext('itemViews.get("wire").stroke.attributes.get("d")', context), 'M300 100L300 100', 'the connector follows');
    element.dispatch('pointerup', { clientX: 97, clientY: 3 });
    assert.deepEqual(guideClasses(elements), [], 'guides leave with the drag');
    // An element out of view is not a target, even where it would line up.
    drag(element, [0, 0], [99, 30]);
    assert.deepEqual(a(), [199, 30]);
    // The reach is 6 screen pixels: 3 world pixels at 200%, 12 at 50%.
    for (const [z, dx, x] of [[2, 194, 100], [2, 192, 96], [.5, 44, 100], [.5, 43, 86]]) {
        vm.runInContext(`Object.assign(workspace.items[0], { x: 0, y: 30 }); renderItem(workspace.items[0]); workspace.camera.z = ${z}`, context);
        drag(element, [0, 0], [dx, 0]);
        assert.deepEqual(a(), [x, 30], `zoom ${z}, ${dx} screen pixels`);
    }
});

test('frames, their contents, and free line ends snap as one selection', async () => {
    const board = snapBoard(
        { id: 'frame', type: 'frame', x: 5, y: 5, w: 700, h: 400, title: 'Frame' }, note('inside', 50, 50),
        { id: 'free', type: 'line', start: { x: 100, y: 300 }, end: { x: 200, y: 300 } });
    const { context } = await boot(board, { localStorage: snapStorage({ enabled: true, grid: 24 }) });
    drag(vm.runInContext('itemViews.get("frame").title', context), [0, 0], [10, 20]);
    const items = Object.fromEntries(json(context, 'workspace.items').map(item => [item.id, item]));
    assert.deepEqual([items.frame.x, items.frame.y, items.inside.x, items.inside.y], [24, 24, 69, 69]);
    assert.deepEqual([items.free.start, items.free.end], [{ x: 119, y: 319 }, { x: 219, y: 319 }]);
    assert.equal(json(context, 'boardHistory.undo.length'), 1);
});

test('terminal and item resizes snap to the grid and to matching sizes, within their limits', async () => {
    const board = snapBoard(note('note', 0, 984), { id: 'photo', type: 'image', asset: 'a.png', x: 480, y: 1000, w: 320, h: 240 });
    board.cards.push(createCard({ x: 0, y: 0, w: 660, h: 430 }), createCard({ x: 800, y: 0, w: 500, h: 300 }));
    const { elements, context } = await boot(board, { localStorage: snapStorage({ enabled: true, grid: 24 }) });
    const handle = vm.runInContext('sessions.get(workspace.cards[0].id).element.querySelector(".card-resize")', context);
    const card = () => json(context, '[workspace.cards[0].w, workspace.cards[0].h]');
    handle.dispatch('pointerdown', { clientX: 660, clientY: 430 });
    handle.dispatch('pointermove', { clientX: 505, clientY: 302 });
    assert.deepEqual(card(), [500, 300], 'the other terminal sets the width and the bottom edge');
    assert.equal(guideClasses(elements).filter(name => name.endsWith(' size')).length, 4, 'size markers for both terminals, on both axes');
    handle.dispatch('pointerup', { clientX: 505, clientY: 302 });
    assert.equal(json(context, 'boardHistory.undo.length'), 1);
    drag(handle, [500, 300], [0, 0]);
    assert.deepEqual(card(), [408, 288], 'the smallest terminal size whose edges lie on the grid');
    vm.runInContext('workspace.camera.y = -1000; renderCamera()', context);
    drag(resizeHandle(context, 'note'), [0, 0], [13, 30]);
    assert.deepEqual(json(context, '[workspace.items[0].w, workspace.items[0].h]'), [216, 240]);
    drag(resizeHandle(context, 'photo'), [0, 0], [10, 50]);
    assert.deepEqual(json(context, '[workspace.items[1].w, workspace.items[1].h]'), [336, 252], 'an image keeps its proportions');
    assert.equal(json(context, 'boardHistory.undo.length'), 4);
});

test('the background dots mark the snapping grid without crowding at low zoom', async () => {
    const board = snapBoard(); board.camera = { x: 40, y: 10, z: .5 };
    const { elements, context } = await boot(board, { localStorage: snapStorage({ enabled: true, grid: 8 }) });
    const style = elements.get('#viewport').style;
    assert.deepEqual([style.backgroundSize, style.backgroundPosition], ['16px 16px', '32px 2px']);
    vm.runInContext('zoom(3)', context);
    assert.equal(style.backgroundSize, '12px 12px');
    elements.get('#snap-toggle').click();
    assert.equal(style.backgroundSize, `${24 * 1.5}px ${24 * 1.5}px`, 'off, the usual 24-pixel dots return');
    assert.equal(style.backgroundPosition, json(context, '`${workspace.camera.x}px ${workspace.camera.y}px`'));
});

test('a browser controller saves the snapped layout only after the drag ends', async () => {
    const board = snapBoard(note('a', 0, 0));
    const { context, calls } = await boot(board, { remote: true, localStorage: snapStorage({ enabled: true, grid: 24 }),
        respond: (action, payload) => action === 'remote-terminal' ? { workspace: payload.command.workspace } : null });
    vm.runInContext('layoutDigest = async () => "digest"', context);
    const element = vm.runInContext('itemViews.get("a").element', context);
    element.dispatch('pointerdown', { clientX: 0, clientY: 0 });
    element.dispatch('pointermove', { clientX: 100, clientY: 50 });
    await vm.runInContext('saveRemoteLayout()', context);
    assert.equal(calls.some(call => call.action === 'remote-terminal'), false, 'nothing is sent mid-drag');
    element.dispatch('pointerup', { clientX: 100, clientY: 50 });
    await vm.runInContext('saveRemoteLayout()', context);
    const sent = calls.filter(call => call.action === 'remote-terminal');
    assert.equal(sent.length, 1);
    assert.equal(sent[0].payload.command.action, 'layout');
    assert.deepEqual(JSON.parse(JSON.stringify(sent[0].payload.command.workspace.items.map(item => [item.x, item.y]))), [[96, 48]]);
    assert.deepEqual(json(context, '[workspace.items[0].x, workspace.items[0].y]'), [96, 48]);
});

test('Arrange leaves pinned terminals in the dock, and their outlines follow their canvas place', async () => {
    const board = splitBoard(0, 700, 1400), [a, b, c] = board.cards.map(card => card.id);
    const { elements, context } = await boot(board);
    context.ids = [a, b, c];
    vm.runInContext('pinTerminal(ids[0])', context);
    const pinned = json(context, '[findCard(ids[0]).x, findCard(ids[0]).y]');
    vm.runInContext('arrange()', context);
    assert.deepEqual(json(context, '[findCard(ids[0]).x, findCard(ids[0]).y]'), pinned, 'Arrange skips pinned terminals');
    assert.equal(json(context, 'isPinned(ids[0])'), true);
    const ghost = elements.get('#world').children.find(child => child.className === 'pinned-ghost' && child.isConnected);
    vm.runInContext('Object.assign(findCard(ids[0]), { x: 3000, y: 50 }); renderCardGeometry(findCard(ids[0]))', context);
    assert.deepEqual([ghost.style.left, ghost.style.top], ['3000px', '50px']);
});

// Bundles: terminals sharing one card. The canvas fills the 1100 x 720 view, at zoom 1 from the origin.
function bundleView(elements) {
    elements.get('#viewport').getBoundingClientRect = () => ({ left: 0, top: 0, right: 1100, bottom: 720, width: 1100, height: 720 });
}
const bundleFrames = elements => elements.get('#world').children.filter(child => child.className === 'bundle-frame' && child.isConnected);
const styleBox = (context, id) => json(context, `(s => [s.left, s.top, s.width, s.height])(sessions.get(${JSON.stringify(id)}).element.style)`);
const cardHas = (context, id, name) => json(context, `sessions.get(${JSON.stringify(id)}).element.classList.contains(${JSON.stringify(name)})`);
const pointerDrag = (element, from, to, extra = {}) => {
    element.dispatch('pointerdown', { clientX: from[0], clientY: from[1] });
    element.dispatch('pointermove', { clientX: to[0], clientY: to[1], ...extra });
    element.dispatch('pointerup', { clientX: to[0], clientY: to[1], ...extra });
};

test('a terminal dropped on another bundles them in splits and tabs, as undo steps, and leaves when dragged out', async () => {
    const board = splitBoard(0, 1000, 2000), [a, b, c] = board.cards.map(card => card.id);
    board.camera = { x: 0, y: 0, z: 1 };
    const { elements, context } = await boot(board);
    bundleView(elements);
    const header = id => vm.runInContext(`sessions.get(${JSON.stringify(id)}).element.querySelector('.card-header')`, context);
    // Dropped near a's right edge, b goes on a's right: the indicator covers that half of a.
    header(b).dispatch('pointerdown', { clientX: 1100, clientY: 20 });
    header(b).dispatch('pointermove', { clientX: 600, clientY: 200 });
    const indicator = elements.get('#bundle-drop');
    assert.deepEqual([indicator.hidden, indicator.style.left, indicator.style.width], [false, '330px', '330px']);
    header(b).dispatch('pointerup', { clientX: 600, clientY: 200 });
    assert.equal(indicator.hidden, true);
    assert.deepEqual(json(context, 'activeCanvas.bundles.map(bundle => bundle.layout)'),
        [{ orientation: 'row', children: [{ cardId: a }, { cardId: b }], sizes: [.5, .5] }]);
    // Both share one card twice as wide where a was; each shows in its pane below the bundle's header.
    for (const id of [a, b]) assert.deepEqual(json(context, `(c => [c.x, c.y, c.w, c.h])(findCard(${JSON.stringify(id)}))`), [0, 0, 1320, 430]);
    assert.deepEqual(styleBox(context, a), ['6px', '30px', '651px', '394px']);
    assert.deepEqual(styleBox(context, b), ['663px', '30px', '651px', '394px']);
    assert.equal(cardHas(context, b, 'bundled'), true);
    const [frame] = bundleFrames(elements);
    assert.deepEqual([frame.style.left, frame.style.width, frame.children[0].children[0].textContent], ['0px', '1320px', '2 terminals']);
    assert.equal(json(context, 'boardHistory.undo.length'), 1, 'the move was replaced by the bundling step');
    assert.deepEqual(json(context, '[...selection].sort()'), [a, b].sort(), 'selecting a terminal selects its bundle');
    assert.equal(elements.get('#selection-box').hidden, true, 'the bundle frame shows the selection');
    // In the middle of b's pane, c joins it as a tab, shown below the tab strip; selecting b shows b again.
    header(c).dispatch('pointerdown', { clientX: 2100, clientY: 20 });
    header(c).dispatch('pointermove', { clientX: 988, clientY: 227 });
    assert.equal(indicator.classList.contains('tab'), true);
    header(c).dispatch('pointerup', { clientX: 988, clientY: 227 });
    assert.deepEqual(json(context, 'activeCanvas.bundles[0].layout'),
        { orientation: 'row', children: [{ cardId: a }, { cardId: c, tabs: [b, c] }], sizes: [.5, .5] });
    assert.deepEqual(styleBox(context, c), ['663px', '59px', '651px', '365px']);
    assert.deepEqual([cardHas(context, b, 'bundle-tab-hidden'), cardHas(context, c, 'bundle-tab-hidden')], [true, false]);
    const strip = frame.children.find(child => child.className === 'dock-tab-strip bundle-tab-strip');
    assert.deepEqual(strip.children.map(tab => [tab.dataset.id, tab.attributes.get('aria-selected')]), [[b, 'false'], [c, 'true']]);
    vm.runInContext(`select(${JSON.stringify(b)})`, context);
    assert.equal(json(context, 'activeCanvas.bundles[0].layout.children[1].cardId'), b);
    assert.deepEqual([cardHas(context, b, 'bundle-tab-hidden'), cardHas(context, c, 'bundle-tab-hidden')], [false, true]);
    vm.runInContext(`markCanvasActivity(sessions.get(${JSON.stringify(c)}), 'New output')`, context);
    assert.equal(strip.children[1].dataset.state, 'New output', 'a hidden tab shows new output');
    // Connectors meet each terminal's pane, and keyboard navigation moves between panes.
    assert.deepEqual(json(context, `attachTarget(${JSON.stringify(a)}).bounds`), { x: 6, y: 30, w: 651, h: 394 });
    vm.runInContext(`select(${JSON.stringify(a)}); navigateTerminals('right')`, context);
    assert.equal(json(context, 'selected'), b);
    // Saved with its canvas; undo and redo step through the bundling without touching processes.
    const saved = json(context, 'workspaceSnapshot()');
    assert.deepEqual(saved.canvases[0].bundles, json(context, 'activeCanvas.bundles'));
    vm.runInContext('undo()', context);
    assert.deepEqual(json(context, 'activeCanvas.bundles[0].layout'), { orientation: 'row', children: [{ cardId: a }, { cardId: b }], sizes: [.5, .5] });
    assert.deepEqual(json(context, `(c => [c.x, c.y, c.w])(findCard(${JSON.stringify(c)}))`), [2000, 0, 660]);
    assert.deepEqual([cardHas(context, c, 'bundled'), styleBox(context, c)[0]], [false, '2000px']);
    vm.runInContext('redo()', context);
    assert.deepEqual(json(context, 'activeCanvas.bundles[0].layout.children[1].tabs'), [b, c]);
    // Dragged out of the bundle onto the canvas, a lands under the pointer at the size of its pane.
    vm.runInContext('workspace.camera = { x: 0, y: 0, z: 1 }; renderCamera()', context);
    header(a).dispatch('pointerdown', { clientX: 100, clientY: 50 });
    header(a).dispatch('pointermove', { clientX: 1000, clientY: 700 });
    assert.equal(elements.get('#viewport').classList.contains('dock-unpin'), true);
    header(a).dispatch('pointerup', { clientX: 1000, clientY: 700 });
    assert.deepEqual(json(context, `(c => [c.x, c.y, c.w, c.h])(findCard(${JSON.stringify(a)}))`), [1000 - 325.5, 680, 651, 394]);
    assert.deepEqual(json(context, 'activeCanvas.bundles.map(bundle => bundle.layout)'), [{ cardId: b, tabs: [b, c] }]);
    assert.equal(cardHas(context, a, 'bundled'), false);
    // Released over its own bundle, away from the other panes, a terminal stays.
    header(b).dispatch('pointerdown', { clientX: 700, clientY: 20 });
    header(b).dispatch('pointermove', { clientX: 1200, clientY: 15 });
    header(b).dispatch('pointerup', { clientX: 1200, clientY: 15 });
    assert.deepEqual(json(context, 'activeCanvas.bundles.map(bundle => bundle.layout)'), [{ cardId: b, tabs: [b, c] }]);
    // Closing a terminal ends a bundle left with one; the other keeps the card.
    vm.runInContext(`removeCard(findCard(${JSON.stringify(c)}))`, context);
    assert.deepEqual(json(context, 'activeCanvas.bundles'), []);
    assert.deepEqual([cardHas(context, b, 'bundled'), bundleFrames(elements).length], [false, 0]);
    assert.deepEqual(json(context, `(c => [c.x, c.w])(findCard(${JSON.stringify(b)}))`), [0, 1320]);
    assert.equal(json(context, '"bundles" in workspaceSnapshot().canvases[0]'), false);
});

test('a bundle moves, resizes, arranges, and saves as one card, and its dividers resize its panes', async () => {
    const board = splitBoard(0, 700, 2000), [a, b, c] = board.cards.map(card => card.id);
    board.camera = { x: 0, y: 0, z: 1 };
    board.cards[1].y = 999;
    board.items.push({ id: 'wire', type: 'line', start: { id: 'note' }, end: { id: b }, arrow: true });
    board.canvases = [{ id: 'canvas-0', name: 'Project', camera: board.camera, cardIds: [a, b, c], itemIds: ['note', 'wire'],
        bundles: [{ id: 'bundle-1', layout: { orientation: 'column', children: [{ cardId: a }, { cardId: b }], sizes: [.5, .5] } }] }];
    board.activeCanvas = 'canvas-0';
    const { elements, context, calls } = await boot(board);
    bundleView(elements);
    // Loading gives every terminal the first one's card.
    assert.deepEqual(json(context, `(c => [c.x, c.y])(findCard(${JSON.stringify(b)}))`), [0, 0]);
    assert.deepEqual(json(context, `attachTarget(${JSON.stringify(b)}).bounds`), { x: 6, y: 230, w: 648, h: 194 });
    const [frame] = bundleFrames(elements), [header, resize, divider] = frame.children;
    // The bundle's own header moves both terminals; Alt places them freely. With b selected, b moves
    // first, and still lands in its pane of the moved bundle.
    vm.runInContext(`select(${JSON.stringify(b)})`, context);
    pointerDrag(header, [100, 10], [300, 110], { altKey: true });
    for (const id of [a, b]) assert.deepEqual(json(context, `(c => [c.x, c.y])(findCard(${JSON.stringify(id)}))`), [200, 100]);
    assert.deepEqual([frame.style.left, frame.style.top], ['200px', '100px']);
    assert.deepEqual([styleBox(context, a), styleBox(context, b)], [['206px', '130px', '648px', '194px'], ['206px', '330px', '648px', '194px']]);
    pointerDrag(resize, [860, 530], [1060, 630], { altKey: true });
    for (const id of [a, b]) assert.deepEqual(json(context, `(c => [c.w, c.h])(findCard(${JSON.stringify(id)}))`), [860, 530]);
    assert.deepEqual(styleBox(context, b), ['206px', '380px', '848px', '244px']);
    assert.deepEqual([divider.attributes.get('role'), divider.attributes.get('aria-orientation')], ['separator', 'horizontal']);
    divider.dispatch('keydown', { key: 'ArrowDown' });
    assert.deepEqual(json(context, 'activeCanvas.bundles[0].layout.sizes').map(size => Math.round(size * 100) / 100), [.55, .45]);
    assert.equal(json(context, 'boardHistory.undo.length'), 3, 'moving, resizing, and the divider are undo steps');
    vm.runInContext('undo()', context);
    assert.deepEqual(json(context, 'activeCanvas.bundles[0].layout.sizes'), [.5, .5]);
    vm.runInContext('redo()', context);
    // Arranged as one card beside c, from the corner they share.
    vm.runInContext('arrange()', context);
    const arranged = json(context, `${JSON.stringify([a, b, c])}.map(id => (c => [c.x, c.y])(findCard(id)))`);
    assert.deepEqual(arranged, [[200, 0], [200, 0], [200 + 860 + 60, 0]]);
    // A reload keeps the bundle, and Electron-era readers would see overlapping, valid cards.
    const saved = json(context, 'workspaceSnapshot()');
    assert.deepEqual(saved.canvases[0].bundles, [{ id: 'bundle-1', layout: { orientation: 'column', children: [{ cardId: a }, { cardId: b }],
        sizes: json(context, 'activeCanvas.bundles[0].layout.sizes') } }]);
    assert.deepEqual(saved.cards.slice(0, 2).map(card => [card.x, card.y, card.w, card.h]), [[200, 0, 860, 530], [200, 0, 860, 530]]);
    context.saved = saved;
    vm.runInContext('loadWorkspace(saved)', context);
    assert.deepEqual(json(context, 'activeCanvas.bundles'), saved.canvases[0].bundles);
    assert.equal(bundleFrames(elements).length, 1);
    // Pinning takes a terminal out of its bundle at the size of its pane, and ends a bundle of two.
    vm.runInContext(`pinTerminal(${JSON.stringify(b)})`, context);
    assert.deepEqual(json(context, 'activeCanvas.bundles'), []);
    assert.deepEqual(json(context, `(c => [c.w, c.h])(findCard(${JSON.stringify(b)}))`), [848, 280]);
    assert.equal(calls.filter(call => ['start', 'stop'].includes(call.action)).length, 0, 'bundling never starts or stops a terminal');
});

test('the Bundle button puts selected terminals side by side, and Unbundle returns them without overlaps', async () => {
    const board = splitBoard(0, 700, 2000), [a, b, c] = board.cards.map(card => card.id);
    board.camera = { x: 0, y: 0, z: 1 };
    const { elements, context } = await boot(board);
    bundleView(elements);
    context.ids = [a, b, c];
    vm.runInContext('setSelection(ids); select(ids[1], { additive: true }); select(ids[1], { additive: true })', context);
    assert.equal(elements.get('#terminal-bundle').hidden, false);
    elements.get('#terminal-bundle').click();
    assert.deepEqual(json(context, 'activeCanvas.bundles[0].layout'), { orientation: 'row', children: [{ cardId: a }, { cardId: b }, { cardId: c }], sizes: [1 / 3, 1 / 3, 1 / 3] });
    // The card starts where the selected terminal was.
    assert.deepEqual(json(context, `(c => [c.x, c.w, c.h])(findCard(ids[2]))`), [700, 1980, 430]);
    assert.equal(elements.get('#terminal-bundle').hidden, true, 'one whole bundle needs no button');
    const [frame] = bundleFrames(elements);
    frame.children[0].children[1].click();
    assert.deepEqual(json(context, 'activeCanvas.bundles'), []);
    const cards = json(context, 'ids.map(id => (c => ({ x: c.x, y: c.y, w: c.w, h: c.h }))(findCard(id)))');
    for (const card of cards) assert.deepEqual([card.w >= 400, card.h >= 280], [true, true]);
    for (const [index, first] of cards.entries()) for (const second of cards.slice(index + 1)) {
        assert.equal(first.x + first.w <= second.x || second.x + second.w <= first.x, true, 'side by side without overlapping');
    }
    assert.deepEqual(json(context, '[...selection].sort()'), [a, b, c].sort());
    vm.runInContext('undo()', context);
    assert.equal(json(context, 'activeCanvas.bundles.length'), 1);
    vm.runInContext('undo()', context);
    assert.deepEqual(json(context, 'activeCanvas.bundles'), []);
    assert.deepEqual(json(context, 'ids.map(id => findCard(id).x)'), [0, 700, 2000]);
});

test('a terminal joining a bundle on its left or top side takes the bundle\'s place, not the other way round', async () => {
    const board = splitBoard(0, 1000, 2000, 3000), [a, b, c, d] = board.cards.map(card => card.id);
    board.camera = { x: 0, y: 0, z: 1 };
    const { elements, context } = await boot(board);
    bundleView(elements);
    context.ids = [a, b, c, d];
    vm.runInContext('bundleTerminal(ids[1], ids[0], "right")', context);
    const rect = id => json(context, `(c => [c.x, c.y, c.w, c.h])(findCard(${JSON.stringify(id)}))`);
    const bundle = rect(a);
    // c becomes the bundle's first terminal; the bundle stays where it was.
    vm.runInContext('bundleTerminal(ids[2], ids[0], "left")', context);
    assert.deepEqual(json(context, 'activeCanvas.bundles[0].layout.children.map(child => child.cardId)'), [c, a, b]);
    for (const id of [a, b, c]) assert.deepEqual(rect(id), bundle, id);
    const [frame] = bundleFrames(elements);
    assert.deepEqual([frame.style.left, frame.style.width], ['0px', '1320px']);
    assert.equal(styleBox(context, c)[0], '6px', 'c shows in the leftmost pane');
    vm.runInContext('bundleTerminal(ids[3], ids[2], "top")', context);
    for (const id of [a, b, c, d]) assert.deepEqual(rect(id), bundle, id);
    assert.deepEqual(styleBox(context, d).slice(0, 2), ['6px', '30px']);
    vm.runInContext('undo(); undo()', context);
    assert.deepEqual([rect(c)[0], rect(d)[0]], [2000, 3000]);
    for (const id of [a, b]) assert.deepEqual(rect(id), bundle, id);
});

// Location snapshots (#99): Ctrl/Cmd+Shift+digit saves the view to a slot, Ctrl/Cmd+digit jumps to it.
const locationKey = (context, slot, values = {}) => navigationKey(context, String(slot), { code: `Digit${slot}`, ctrlKey: true, ...values });
test('a saved location brings back its camera and canvas, and pressing it again goes back', async () => {
    const board = twoCanvases(), app = await boot(board);
    const { context, elements } = app;
    context.viewport = elements.get('#viewport');
    vm.runInContext('workspace.camera = { x: -320, y: 140, z: .6 }; renderCamera()', context);
    assert.equal(locationKey(context, 1, { shiftKey: true, key: '!' }).prevented, true);
    assert.match(elements.get('#toast').textContent, /Saved location 1 on “Project 0”\. Press Ctrl\+1/);
    vm.runInContext('workspace.camera = { x: 900, y: 900, z: 1.2 }; renderCamera()', context);
    assert.equal(locationKey(context, 1).prevented, true);
    assert.deepEqual(json(context, 'workspace.camera'), { x: -320, y: 140, z: .6 });
    assert.equal(app.document.activeElement, elements.get('#viewport'));
    // Again: back to where the jump started, and again to the slot.
    locationKey(context, 1);
    assert.deepEqual(json(context, 'workspace.camera'), { x: 900, y: 900, z: 1.2 });
    locationKey(context, 1);
    assert.deepEqual(json(context, 'workspace.camera'), { x: -320, y: 140, z: .6 });
    // Another canvas: the jump switches to it, and pressing it again returns to the first.
    vm.runInContext('switchCanvas("canvas-1"); workspace.camera = { x: 5, y: 6, z: 1 }', context);
    locationKey(context, 2, { shiftKey: true, metaKey: true, ctrlKey: false });
    vm.runInContext('switchCanvas("canvas-0"); workspace.camera = { x: 1, y: 2, z: 1 }', context);
    locationKey(context, 2);
    assert.equal(json(context, 'activeCanvas.id'), 'canvas-1');
    assert.deepEqual(json(context, 'workspace.camera'), { x: 5, y: 6, z: 1 });
    locationKey(context, 2);
    assert.equal(json(context, 'activeCanvas.id'), 'canvas-0');
    assert.deepEqual(json(context, 'workspace.camera'), { x: 1, y: 2, z: 1 });
    assert.deepEqual(json(context, 'workspaceSnapshot().locations'), [
        { slot: 1, canvasId: 'canvas-0', camera: { x: -320, y: 140, z: .6 } },
        { slot: 2, canvasId: 'canvas-1', camera: { x: 5, y: 6, z: 1 } }
    ]);
    // An empty slot, a held key, Alt (AltGr), and a locked canvas do nothing.
    locationKey(context, 7);
    assert.match(elements.get('#toast').textContent, /Location 7 is empty\. Press Ctrl\+Shift\+7/);
    assert.deepEqual(json(context, 'workspace.camera'), { x: 1, y: 2, z: 1 });
    locationKey(context, 2, { repeat: true });
    assert.equal(locationKey(context, 2, { altKey: true }).prevented, false);
    elements.get('#canvas-dialog').open = true;
    locationKey(context, 2);
    elements.get('#canvas-dialog').open = false;
    assert.equal(json(context, 'activeCanvas.id'), 'canvas-0');
});
test('location slots survive save and reload, and a slot on a deleted canvas fails gracefully', async () => {
    const board = twoCanvases();
    board.locations = [
        { slot: 3, canvasId: 'canvas-1', camera: { x: 40, y: 50, z: 1.1 }, name: 'Logs', cardId: board.cards[1].id },
        { slot: 5, canvasId: 'missing', camera: { x: 0, y: 0, z: 1 } }
    ];
    const { context, elements, calls } = await boot(board);
    context.viewport = elements.get('#viewport');
    assert.deepEqual(json(context, 'workspaceSnapshot().locations'), [board.locations[0]]);
    // A save writes the slots for the host to validate; reopening that file restores them.
    const saved = json(context, 'workspaceSnapshot()');
    const reopened = await boot(saved);
    assert.deepEqual(json(reopened.context, 'workspaceSnapshot().locations'), [board.locations[0]]);
    assert.equal(calls.filter(call => call.action === 'start').length, 0);
    // The canvas goes away under the slot (here, by a desktop layout without it).
    vm.runInContext("canvasStates = canvasStates.filter(canvas => canvas.id !== 'canvas-1')", context);
    locationKey(context, 3);
    assert.match(elements.get('#toast').textContent, /Location 3 was on a canvas that no longer exists/);
    assert.equal(json(context, 'activeCanvas.id'), 'canvas-0');
    assert.deepEqual(json(context, 'locations'), []);
    assert.equal(json(context, 'workspaceSnapshot().locations ?? null'), null);
});
test('deleting a canvas drops its location slots', async () => {
    const board = twoCanvases();
    board.locations = [{ slot: 1, canvasId: 'canvas-0', camera: { x: 0, y: 0, z: 1 } }, { slot: 2, canvasId: 'canvas-1', camera: { x: 0, y: 0, z: 1 } }];
    const { context } = await boot(board, { respond: action => action === 'stop' ? { ok: true } : undefined });
    vm.runInContext('confirmAction = async () => true', context);
    await vm.runInContext('deleteCanvas()', context);
    assert.deepEqual(json(context, 'canvasStates.map(canvas => canvas.id)'), ['canvas-1']);
    assert.deepEqual(json(context, 'locations.map(location => location.slot)'), [2]);
});
test('location keys are reserved in terminals, remember the terminal, and type in it again after the jump', async () => {
    const board = twoCanvases();
    const { context, elements } = await boot(board, { terminals: true });
    context.viewport = elements.get('#viewport');
    const id = board.cards[1].id;
    vm.runInContext(`switchCanvas("canvas-1"); Object.assign(sessions.get(${JSON.stringify(id)}), { status: 'running' })`, context);
    const terminal = vm.runInContext(`sessions.get(${JSON.stringify(id)}).terminal`, context);
    const inside = insideTerminal(id);
    for (const values of [{ ctrlKey: true }, { metaKey: true }, { ctrlKey: true, shiftKey: true }]) {
        assert.equal(terminal.keyHandler({ type: 'keydown', key: '4', code: 'Digit4', altKey: false, shiftKey: false, ctrlKey: false, metaKey: false, ...values }), false);
    }
    // Plain digits, Ctrl+Alt (AltGr) digits, and Ctrl+0 (text size) are not location keys.
    assert.equal(terminal.keyHandler({ type: 'keydown', key: '4', code: 'Digit4', altKey: false, shiftKey: false, ctrlKey: false, metaKey: false }), true);
    assert.equal(terminal.keyHandler({ type: 'keydown', key: '{', code: 'Digit7', altKey: true, shiftKey: false, ctrlKey: true, metaKey: false }), true);
    locationKey(context, 4, { shiftKey: true, target: inside });
    assert.deepEqual(json(context, 'locations[0]'), { slot: 4, canvasId: 'canvas-1', camera: board.canvases[1].camera, cardId: id });
    vm.runInContext('switchCanvas("canvas-0"); selected = null; selection = new Set()', context);
    locationKey(context, 4);
    assert.equal(json(context, 'activeCanvas.id'), 'canvas-1');
    assert.equal(json(context, 'selected'), id, 'the jump types in the terminal it was saved from');
});
test('a single-board workspace starts keeping canvas metadata when it saves a location', async () => {
    const board = createWorkspace(); board.cards.push(createCard());
    const { context, elements } = await boot(board);
    context.viewport = elements.get('#viewport');
    assert.equal(json(context, 'workspaceSnapshot().canvases ?? null'), null);
    locationKey(context, 1, { shiftKey: true });
    const snapshot = json(context, 'workspaceSnapshot()');
    assert.equal(snapshot.canvases.length, 1);
    assert.deepEqual(snapshot.locations, [{ slot: 1, canvasId: snapshot.canvases[0].id, camera: board.camera }]);
});
test('the View menu lists location slots to jump to, name, and clear', async () => {
    const board = twoCanvases();
    board.locations = [{ slot: 2, canvasId: 'canvas-1', camera: { x: 7, y: 8, z: 1 } }, { slot: 6, canvasId: 'canvas-0', camera: { x: 1, y: 1, z: 1 }, name: 'Overview' }];
    const { context, elements, document } = await boot(board);
    context.viewport = elements.get('#viewport');
    const button = elements.get('#view-menu-button'), list = elements.get('#view-locations');
    button.click();
    const rows = () => list.children.map(row => row.children?.[0]?.textContent ?? row.textContent);
    assert.deepEqual(rows(), ['2  Location 2 · Project 1', '6  Overview · Project 0']);
    list.children[0].children[0].click();
    assert.equal(elements.get('#view-menu').hidden, true);
    assert.equal(json(context, 'activeCanvas.id'), 'canvas-1');
    assert.deepEqual(json(context, 'workspace.camera'), { x: 7, y: 8, z: 1 });
    // Name a slot in its dialog; an empty name returns to its number.
    button.click();
    list.children[0].children[1].click();
    assert.equal(elements.get('#location-dialog').open, true);
    assert.equal(elements.get('#location-dialog-title').textContent, 'Name location 2');
    elements.get('#location-name').value = '  Build logs ';
    elements.get('#location-form').onsubmit({ preventDefault() {} });
    assert.equal(elements.get('#location-dialog').open, false);
    assert.equal(json(context, 'workspaceSnapshot().locations[0].name'), 'Build logs');
    vm.runInContext('openLocationDialog(2)', context);
    elements.get('#location-name').value = '   ';
    elements.get('#location-form').onsubmit({ preventDefault() {} });
    assert.equal(json(context, 'workspaceSnapshot().locations[0].name ?? null'), null);
    // Clear keeps the menu open on the next slot.
    button.click();
    list.children[0].children[2].click();
    assert.deepEqual(rows(), ['6  Overview · Project 0']);
    assert.equal(list.children[0].children[0].focusCount, 1, 'the keyboard moves to the next slot');
    list.children[0].children[2].click();
    assert.deepEqual(rows(), ['No saved locations yet.']);
    assert.equal(document.activeElement, button);
    assert.equal(json(context, 'workspaceSnapshot().locations ?? null'), null);
});
test('a browser layout edit keeps the desktop location slots', async () => {
    const board = twoCanvases();
    board.locations = [{ slot: 1, canvasId: 'canvas-1', camera: { x: 7, y: 8, z: 1 } }];
    const { context, calls } = await boot(board, { respond: (action, payload) => action === 'remote-layout-save' ? { workspace: payload.workspace } : null });
    vm.runInContext('layoutDigest = async () => "digest"', context);
    const browser = json(context, 'workspaceSnapshot()');
    browser.locations = [{ slot: 9, canvasId: 'canvas-0', camera: { x: 0, y: 0, z: 1 } }];
    browser.name = 'Renamed in a browser';
    context.command = { action: 'layout', base: 'digest', workspace: browser };
    await vm.runInContext('applyBrowserLayout(command, titleEpoch)', context);
    const sent = JSON.parse(JSON.stringify(calls.find(call => call.action === 'remote-layout-save').payload.workspace));
    assert.deepEqual(sent.locations, board.locations);
    assert.deepEqual(json(context, 'workspaceSnapshot().locations'), board.locations);
});

/* ---------- Website cards ---------- */
const website = (text, extra = {}) => ({ id: randomUUID(), type: 'note', x: 100, y: 100, w: 720, h: 520, text, website: true, ...extra });
// Boots a board with real rectangles for each card, and steps the frame loop by hand.
async function bootWebsites(items, options = {}) {
    const board = options.board || createWorkspace();
    if (!options.board) board.items = items;
    let time = 0;
    const booted = await boot(board, options);
    const { context, elements, document } = booted;
    const box = (left, top, width, height) => ({ left, top, width, height, right: left + width, bottom: top + height });
    const viewport = elements.get('#viewport');
    viewport.getBoundingClientRect = () => box(0, 0, 1100, 720);
    context.performance = { now: () => time };
    vm.runInContext('window.devicePixelRatio = ' + (options.ratio || 1), context);
    context.__box = box;
    // Each card is drawn where its geometry and the camera put it; the page fills it below a 42-pixel bar.
    const place = () => vm.runInContext(`
        world.children = world.children.filter(child => child.isConnected);
        for (const item of canvasStates.flatMap(canvas => canvas.board.items)) {
            const view = itemViews.get(item.id);
            if (!view || item.type === 'line') continue;
            const rect = bar => { const { x, y, z } = workspace.camera; return __box(x + item.x * z, y + (item.y + bar) * z, item.w * z, (item.h - bar) * z); };
            view.element.getBoundingClientRect = () => rect(0);
            if (view.site) view.site.content.getBoundingClientRect = () => rect(42);
        }`, context);
    document.elementFromPoint = (x, y) => vm.runInContext(`workspace.items.map(item => itemViews.get(item.id)?.site?.content).find(content => { const r = content?.getBoundingClientRect(); return r && ${x} >= r.left && ${x} <= r.right && ${y} >= r.top && ${y} <= r.bottom; }) || null`, context);
    vm.runInContext('workspace.camera = { x: 0, y: 0, z: 1 }', context);
    const settle = async (steps = 3) => {
        for (let step = 0; step < steps; step++) {
            place(); time += 100;
            if (!step) for (const mutated of booted.mutations) mutated();
            for (const frame of booted.frames.splice(0)) frame(time);
            await new Promise(resolve => setImmediate(resolve));
        }
        return booted.calls.filter(call => call.action === 'website-sync').at(-1)?.payload;
    };
    return { ...booted, settle, commands: () => booted.calls.filter(call => call.action === 'website-command').map(call => call.payload) };
}

test('website addresses are completed and limited to plain HTTP and HTTPS', async () => {
    const { context } = await boot(createWorkspace(), { URL });
    context.URL = URL;
    const open = value => vm.runInContext(`websiteUrl(${JSON.stringify(value)})`, context);
    assert.equal(open(' example.com/docs '), 'https://example.com/docs');
    assert.equal(open('localhost:3000/app'), 'http://localhost:3000/app');
    assert.equal(open('127.0.0.1:8080'), 'http://127.0.0.1:8080/');
    assert.equal(open('example.com:8443'), 'https://example.com:8443/');
    assert.equal(open('http://example.com'), 'http://example.com/');
    for (const [value, message] of [['', /Enter a website/], ['file:///C:/x', /Only HTTP/], ['javascript:alert(1)', /Only HTTP/], ['about:blank', /Only HTTP/],
        ['https://user:pw@example.com', /user name and password/], ['two words', /valid website/], [`https://example.com/${'a'.repeat(5000)}`, /too long/]]) {
        assert.throws(() => open(value), error => message.test(error.message), value);
    }
});

test('imported settings from a browser give website cards bookmarks, searches, and 1Password', async () => {
    const card = website('https://example.com/');
    const profiles = [{ id: 'Chrome:Default', browser: 'Chrome', name: 'Home', bookmarks: 0, search: 'Google', onePassword: null },
        { id: 'Edge:Profile 1', browser: 'Edge', name: 'Work', bookmarks: 2, search: 'Bing', onePassword: '8.1' }];
    const imported = { bookmarks: [{ title: 'Docs', url: 'https://docs.example/' }, { title: '', url: 'https://b.example/' }],
        search: { name: 'Bing', url: 'https://www.bing.com/search?q=%s' }, onePassword: '8.1' };
    let failure = null;
    const { context, elements, calls } = await bootWebsites([card], { URL, respond: (action, payload) => {
        if (action !== 'website-settings') return undefined;
        if (payload.action === 'profiles') return { profiles };
        if (payload.action === 'library') return { bookmarks: [], search: null, onePassword: null };
        if (payload.action === 'import') return failure || imported;
        return undefined;
    } });
    context.URL = URL; context.id = card.id;
    const settings = () => JSON.parse(JSON.stringify(calls.filter(call => call.action === 'website-settings').at(-1).payload));
    const target = value => vm.runInContext(`websiteTarget(${JSON.stringify(value)})`, context);
    assert.equal(elements.get('#browser-setup').hidden, false);
    assert.equal(target('two words'), 'https://www.google.com/search?q=two%20words', 'Google is used until an engine is imported');
    assert.equal(vm.runInContext('itemViews.get(id).site.password.hidden', context), true);

    // The profile with 1Password is chosen first, and each part can be left out.
    await vm.runInContext('openBrowserImport()', context);
    assert.equal(elements.get('#browser-dialog').open, true);
    assert.equal(elements.get('#browser-profile').value, 'Edge:Profile 1');
    assert.equal(elements.get('#browser-one-password').checked, true);
    elements.get('#browser-profile').value = 'Chrome:Default';
    vm.runInContext('renderBrowserProfile()', context);
    assert.deepEqual(['bookmarks', 'search', 'one-password'].map(name => elements.get(`#browser-${name}`).checked), [false, true, false]);
    elements.get('#browser-profile').value = 'Edge:Profile 1';
    vm.runInContext('renderBrowserProfile()', context);
    failure = { error: '1Password could not be added.' };
    await vm.runInContext('importFromBrowser()', context);
    assert.equal(elements.get('#browser-dialog').open, true);
    assert.match(elements.get('#browser-error').textContent, /could not be added/);
    failure = null;
    await vm.runInContext('importFromBrowser()', context);
    assert.deepEqual(settings(), { action: 'import', profile: 'Edge:Profile 1', bookmarks: true, search: true, onePassword: true });
    assert.equal(elements.get('#browser-dialog').open, false);
    const matches = value => vm.runInContext(`matchingBookmarks(${JSON.stringify(value)}).map(bookmark => bookmark.url)`, context).join(' ');
    assert.equal(matches('DOC'), 'https://docs.example/');
    assert.equal(matches('b'), 'https://b.example/', 'the scheme and other sites do not match');
    assert.equal(matches('example'), 'https://docs.example/ https://b.example/');
    assert.equal(matches('docs missing'), ''); assert.equal(matches(' '), '');
    assert.equal(vm.runInContext('itemViews.get(id).site.password.hidden', context), false);

    for (const [value, url] of [['two words', 'two%20words'], ['rust', 'rust'], ['what is a/b?', 'what%20is%20a%2Fb%3F'], ['$& cost', '%24%26%20cost']]) {
        assert.equal(target(value), `https://www.bing.com/search?q=${url}`, value);
    }
    for (const [value, url] of [['example.com/a b', 'https://example.com/a%20b'], ['localhost', 'http://localhost/'], ['localhost:3000', 'http://localhost:3000/'], ['intranet/', 'https://intranet/'], ['http://intranet', 'http://intranet/']]) {
        assert.equal(target(value), url, value);
    }
    assert.throws(() => target(''), /Enter a website/);
    assert.throws(() => target('file:///C:/x'), /Only HTTP/);
});

test('words in an address bar are searched with Google, and addresses are opened', async () => {
    const { context } = await bootWebsites([website('https://example.com/')], { URL });
    context.URL = URL;
    const target = value => vm.runInContext(`websiteTarget(${JSON.stringify(value)})`, context);
    for (const words of ['weather', 'node.js tutorial', 'TCP/IP basics', 'site:github.com', '3.14', 'a@b.com', '50.5%', 'อากาศวันนี้', 'c++: templates']) {
        assert.equal(target(words), `https://www.google.com/search?q=${encodeURIComponent(words)}`, words);
    }
    assert.equal(target('? example.com'), 'https://www.google.com/search?q=example.com');
    for (const [value, url] of [['example.com', 'https://example.com/'], ['node.js', 'https://node.js/'], ['localhost:3000', 'http://localhost:3000/'], ['127.0.0.1', 'http://127.0.0.1/'], ['intranet/', 'https://intranet/']]) assert.equal(target(value), url);
    assert.throws(() => target('javascript:alert(1)'), /Only HTTP/);
    assert.throws(() => target('https://user:pw@example.com'), /user name and password/);
});

test('an address bar suggests searches from Google, only for words and only while the setting is on', async () => {
    const card = website('https://example.com/');
    let answer = async () => ({ suggestions: [] });
    const { context, elements, calls } = await bootWebsites([card], { URL, respond: (action, payload) => (action === 'website-settings' && payload.action === 'suggest' ? answer(payload.text) : undefined) });
    context.URL = URL; context.id = card.id;
    let timers = [];
    context.setTimeout = callback => timers.push(callback); context.clearTimeout = () => { timers = []; };
    const address = vm.runInContext('itemViews.get(id).site.address', context);
    const list = vm.runInContext('itemViews.get(id).site.address.getAttribute("aria-controls")', context);
    const bar = vm.runInContext('itemViews.get(id).element', context).children[0], rows = () => bar.children.find(child => child.id === list).children;
    const titles = () => rows().map(row => row.children[1].textContent);
    const chosen = () => rows().findIndex(row => row.getAttribute('aria-selected') === 'true');
    const type = async text => { address.value = text; address.dispatch('input'); for (const timer of timers.splice(0)) await timer(); };
    const key = name => address.dispatch('keydown', { key: name, stopImmediatePropagation() { this.stopPropagation(); } });
    const asked = () => calls.filter(call => call.payload?.action === 'suggest').map(call => call.payload.text);

    answer = async () => ({ suggestions: ['rust', 'rust lang', 'rust game'] });
    await type('rust');
    assert.deepEqual(asked(), ['rust']);
    assert.deepEqual(titles(), ['rust', 'rust lang', 'rust game'], 'the typed words come first, once');
    assert.equal(rows()[0].children[2].textContent, 'Search with Google');
    assert.equal(chosen(), 0);
    key('ArrowDown');
    assert.equal(address.value, 'rust lang'); assert.equal(chosen(), 1);
    key('ArrowUp');
    assert.equal(address.value, 'rust');
    key('ArrowUp'); key('Escape');
    assert.equal(address.value, 'rust', 'Escape brings the typed words back'); assert.equal(rows().length, 0);

    // An answer that arrives after the list closed, or without a connection, changes nothing.
    let finish; answer = () => new Promise(resolve => { finish = resolve; });
    address.value = 'late'; address.dispatch('input');
    const waiting = timers.splice(0)[0]();
    key('Escape'); finish({ suggestions: ['late show'] }); await waiting;
    assert.equal(rows().length, 0);
    answer = () => Promise.reject(new Error('offline'));
    await type('offline');
    assert.deepEqual(titles(), ['offline']);

    // Addresses are not sent, but can be searched for on purpose.
    const before = asked().length;
    for (const text of ['node.js', 'https://example.com/secret?token=1', 'localhost:3000', '']) await type(text);
    assert.equal(asked().length, before);
    await type('node.js');
    assert.deepEqual(rows().map(row => row.children[2].textContent), ['Open website', 'Search with Google']);

    elements.get('#search-suggestions').onclick();
    assert.equal(elements.get('#search-suggestions').getAttribute('aria-checked'), 'false');
    await type('private');
    elements.get('#search-suggestions').onclick();
    vm.runInContext("showWebsiteLibrary({ bookmarks: [], search: { name: 'Bing', url: 'https://www.bing.com/search?q=%s' }, onePassword: null })", context);
    await type('private');
    assert.equal(asked().length, before, 'off, or with another engine, nothing is sent to Google');
    assert.equal(rows()[0].children[2].textContent, 'Search with Bing');
});

for (const platform of ['win32', 'darwin']) test(`a website is live only while it rests fully in view with nothing above it (${platform})`, async () => {
    const card = website('https://example.com/');
    const { context, elements, settle, document, frames } = await bootWebsites([card], { ratio: 1.5, platform });
    context.URL = URL; context.id = card.id;
    assert.equal((await settle(1)), undefined, 'a page waits until its card holds still');
    let sync = await settle();
    // Physical pixels, rounded inwards so the page never covers the card's edge.
    assert.deepEqual(JSON.parse(JSON.stringify(sync.pages)), [{ id: card.id, url: 'https://example.com/', view: { x: 150, y: 213, w: 1080, h: 717, zoom: 1 } }]);
    const hidden = async (name, change, restore) => {
        vm.runInContext(change, context);
        sync = await settle();
        assert.equal(sync.pages.length, 1, `${name} keeps the page open`);
        assert.equal(sync.pages[0].view, null, name);
        vm.runInContext(restore, context);
        assert.ok((await settle()).pages[0].view, `${name} ended`);
    };
    await hidden('partly out of view', 'workspace.camera.x = -200', 'workspace.camera.x = 0');
    await hidden('below half zoom', 'workspace.camera.z = .49', 'workspace.camera.z = 1');
    await hidden('a drag', 'activeDrags++', 'activeDrags--');
    await hidden('a drawing tool', "setTool('rect')", "setTool('select')");
    await hidden('a note above', "addItem({ ...makeItem('note', { x: 300, y: 300, w: 90, h: 90 }), id: 'above' })", "removeItems(['above'])");
    await hidden('a line across', "addItem({ id: 'line', type: 'line', start: { x: 0, y: 300 }, end: { x: 1000, y: 320 }, arrow: false })", "removeItems(['line'])");
    elements.get('#info-dialog').showModal();
    assert.equal((await settle()).pages[0].view, null, 'a dialog');
    elements.get('#info-dialog').close();
    // A note below the card, and a line that passes beside it, do not matter.
    vm.runInContext("addItem({ ...makeItem('note', { x: 300, y: 300, w: 90, h: 90 }), id: 'below' }); select(id); addItem({ id: 'beside', type: 'line', start: { x: 0, y: 700 }, end: { x: 1000, y: 700 }, arrow: false })", context);
    assert.ok((await settle()).pages[0].view);
    // Once everything rests, the checks stop until something changes.
    await settle(6);
    assert.equal(frames.length, 0);
    // Something this code does not know about still takes the pointer there.
    document.elementFromPoint = () => new Element();
    assert.equal((await settle()).pages[0].view, null);
});

test('website cards save their current address, survive undo, and close their page with the card', async () => {
    const card = website('https://example.com/');
    const { context, event, settle, calls } = await bootWebsites([card]);
    context.URL = URL; context.id = card.id;
    await settle();
    vm.runInContext('recordChange(() => { findItem(id).x = 120; })', context);
    event({ type: 'website', id: card.id, url: 'https://example.com/next', title: 'Next', back: true, forward: false });
    event({ type: 'website', id: card.id, snapshot: 'data:image/jpeg;base64,AAAA' });
    vm.runInContext('undo()', context);
    assert.equal(json(context, 'findItem(id).x'), 100);
    const saved = json(context, 'workspaceSnapshot()');
    assert.deepEqual(saved.items, [{ ...card, text: 'https://example.com/next' }], 'undo keeps the open page, and pictures are not saved');
    vm.runInContext('select(id); duplicateSelection()', context);
    assert.deepEqual(json(context, 'workspace.items.map(item => [item.text, item.website])'), [['https://example.com/next', true], ['https://example.com/next', true]]);
    vm.runInContext('undo(); closeWebsite(findItem(id))', context);
    assert.deepEqual([...(await settle()).pages], []);
    vm.runInContext('undo()', context);
    assert.equal((await settle()).pages[0].url, 'https://example.com/next');
    context.saved = saved;
    vm.runInContext('loadWorkspace(saved)', context);
    await settle(1);
    assert.deepEqual([...calls.filter(call => call.action === 'website-sync').at(-1).payload.pages], [], 'opening a workspace closes the previous pages');
});

test('website cards have no style options or text editing, and Enter types in the page', async () => {
    const card = website('https://example.com/');
    const { context, elements, settle, commands, document } = await bootWebsites([card]);
    context.URL = URL; context.id = card.id;
    vm.runInContext('select(id); startEditing(id); setItemColor("red")', context);
    assert.equal(elements.get('#style-toolbar').hidden, true);
    assert.equal(json(context, 'editing'), null);
    assert.equal(json(context, '"color" in findItem(id)'), false);
    assert.deepEqual(json(context, 'ITEM_DEFAULTS[itemKind(findItem(id))].min'), [320, 200]);
    await settle();
    document.dispatch('keydown', { key: 'Enter', target: canvasTarget('#viewport') });
    await settle();
    assert.deepEqual(commands().map(({ id, action }) => ({ id, action })), [{ id: card.id, action: 'focus' }]);
    assert.equal(elements.get('#focus-toggle').disabled, false);
    vm.runInContext('toggleFocus()', context);
    assert.equal(json(context, 'focused'), card.id);
    assert.equal(json(context, 'itemViews.get(id).element.classList.contains("focused")'), true);
    assert.equal(json(context, '"focused" in (workspaceSnapshot().canvases?.[0] || {})'), false, 'older versions only expect a terminal here');
    // Closing the focused card leaves Focus.
    vm.runInContext('closeWebsite(findItem(id))', context);
    assert.equal(json(context, 'focused'), null);
});

test('blocked requests and failures are explained in the card', async () => {
    const card = website('https://example.com/');
    const { context, event, settle, commands } = await bootWebsites([card]);
    context.URL = URL; context.id = card.id;
    await settle();
    const shown = () => json(context, `({ notice: itemViews.get(id).site.notice.hidden ? null : itemViews.get(id).site.noticeText.textContent, open: !itemViews.get(id).site.noticeOpen.hidden, message: itemViews.get(id).site.message.textContent })`);
    event({ type: 'website', id: card.id, blocked: 'popup', target: 'https://other.example/' });
    assert.deepEqual([shown().notice, shown().open], ['Blocked a new window.', true]);
    vm.runInContext('itemViews.get(id).site.noticeOpen.dispatch("click")', context);
    await settle();
    assert.deepEqual({ ...commands().find(command => command.action === 'navigate') }, { id: card.id, action: 'navigate', url: 'https://other.example/' });
    assert.equal(json(context, 'findItem(id).text'), 'https://other.example/');
    for (const [blocked, detail, text] of [['permission', 'the camera', /access to the camera/], ['download', null, /download/], ['scheme', null, /another app/], ['address', null, /not HTTP/], ['certificate', null, /certificate/], ['load', 'No route to host.', /could not be opened: No route to host\./]]) {
        event({ type: 'website', id: card.id, blocked, detail });
        assert.match(shown().notice, text); assert.equal(shown().open, false);
    }
    event({ type: 'website', id: card.id, failed: 'The page stopped working.' });
    assert.equal(shown().message, 'The page stopped working. Select Reload to try again.');
    assert.equal((await settle()).pages.length, 0, 'a failed page is not reopened by itself');
    vm.runInContext('reloadWebsite(findItem(id))', context);
    assert.equal((await settle()).pages[0].url, 'https://other.example/');
});

test('an offloaded website closes its page and opens again only when asked', async () => {
    const card = website('https://example.com/');
    const { context, event, settle, commands } = await bootWebsites([card]);
    context.URL = URL; context.id = card.id;
    const click = name => vm.runInContext(`itemViews.get(id).site.${name}.dispatch("click")`, context);
    const shown = () => json(context, `(({ site }) => ({ label: site.offload.title, offload: !site.offload.disabled, reload: !site.reload.disabled, picture: !site.picture.hidden, message: site.message.textContent }))(itemViews.get(id))`);
    vm.runInContext('renderWebsite(findItem(id))', context);
    assert.equal(shown().offload, false, 'there is no page to offload yet');
    assert.equal((await settle()).pages.length, 1);
    event({ type: 'website', id: card.id, url: 'https://example.com/next', loading: false, back: true, snapshot: 'data:image/jpeg;base64,AAAA' });
    const offload = async () => {
        click('offload');
        assert.equal((await settle(5)).pages.length, 0, 'the page stays closed while its card is in view');
        assert.deepEqual({ ...shown(), message: '' }, { label: 'Resume website', offload: true, reload: true, picture: false, message: '' });
        assert.match(shown().message, /^Offloaded/);
    };
    await offload();
    event({ type: 'website', id: card.id, snapshot: 'data:image/jpeg;base64,BBBB', failed: 'Late.' });
    assert.match(shown().message, /^Offloaded/, 'a late event from the closed page changes nothing');
    assert.equal(shown().picture, false);
    click('offload');
    assert.equal((await settle()).pages[0].url, 'https://example.com/next');
    assert.equal(shown().label, 'Offload website to free memory');
    await offload();
    click('reload');
    assert.equal((await settle()).pages.length, 1);
    assert.equal(commands().some(command => command.action === 'reload'), false, 'a page that opens again needs no reload');
    click('reload');
    await settle();
    assert.equal(commands().at(-1).action, 'reload');
    await offload();
    vm.runInContext('enterWebsite(findItem(id))', context);
    assert.equal((await settle()).pages.length, 1);
    await offload();
    vm.runInContext(`navigateWebsite(findItem(id), 'other.example')`, context);
    assert.equal((await settle()).pages[0].url, 'https://other.example/');
});

test('tabs in a card are pages of their own, listed along the top or down the left side', async () => {
    const card = website('https://a.example/');
    const { context, event, settle, elements } = await bootWebsites([card]);
    context.URL = URL; context.id = card.id;
    const run = script => vm.runInContext(script, context);
    const tabs = () => json(context, '[findItem(id).text, (findItem(id).tabs || []).map(tab => tab.url), websiteTabs(findItem(id)).findIndex(tab => tab.id === websiteTabId(findItem(id)))]');
    const pages = async () => JSON.parse(JSON.stringify((await settle()).pages)).map(({ id, url, view }) => [id, url, !!view]);
    await settle();
    assert.equal(json(context, 'itemViews.get(id).site.strip.hidden'), true, 'one tab needs no list');

    // A new tab is listed and shown at once, empty, and the page behind it is no longer live.
    const press = key => { context.key = key; run("itemViews.get(id).site.address.dispatch('keydown', { key })"); };
    run('startWebsiteTab(findItem(id))');
    const listed = () => json(context, "itemViews.get(id).site.tabList.children.map(tab => tab.children[0].textContent + (tab.classList.contains('active') ? '*' : ''))");
    const address = () => json(context, 'itemViews.get(id).site.address.value');
    assert.equal(json(context, 'itemViews.get(id).site.strip.hidden'), false);
    assert.deepEqual(listed(), ['a.example', 'New tab*']);
    assert.equal(address(), '');
    assert.match(json(context, 'itemViews.get(id).site.message.textContent'), /^Search Google or enter an address/);
    assert.deepEqual(await pages(), [[card.id, 'https://a.example/', false]]);
    run('startWebsiteTab(findItem(id))');
    assert.equal(listed().length, 2, 'a card has one empty tab');
    // It keeps what was typed while another tab is shown, and is not saved.
    run("itemViews.get(id).site.address.value = 'half'; itemViews.get(id).site.address.dispatch('input', {}); websiteTabShortcut(findItem(id), 'NextTab'); itemViews.get(id).site.address.dispatch('blur', {})");
    assert.deepEqual(listed(), ['a.example*', 'New tab']);
    assert.equal(address(), 'https://a.example/');
    assert.deepEqual(await pages(), [[card.id, 'https://a.example/', true]]);
    assert.equal(json(context, 'workspaceSnapshot().items[0].tabs ?? null'), null);
    run('closeWebsiteTab(findItem(id))');
    assert.match(elements.get('#toast').textContent, /Enter an address in the new tab first/);
    assert.equal(listed().length, 2);
    run("websiteTabShortcut(findItem(id), 'PreviousTab')");
    assert.equal(address(), 'half');
    run("websiteTabShortcut(findItem(id), 'w')");
    assert.deepEqual(listed(), ['a.example*']);
    assert.equal(json(context, 'itemViews.get(id).site.strip.hidden'), true);
    run("startWebsiteTab(findItem(id)); itemViews.get(id).site.address.value = 'file:///C:/'"); press('Enter');
    assert.match(elements.get('#toast').textContent, /Only HTTP/);
    run("itemViews.get(id).site.address.value = 'b.example'"); press('Enter');
    assert.deepEqual(tabs(), ['https://b.example/', ['https://a.example/', 'https://b.example/'], 1]);
    const second = `${card.id}-${json(context, 'findItem(id).tab')}`;
    assert.deepEqual(await pages(), [[card.id, 'https://a.example/', false], [second, 'https://b.example/', true]]);
    assert.equal(json(context, 'itemViews.get(id).site.strip.hidden'), false);

    // A page behind keeps its own address and title; the card shows the page in front.
    event({ type: 'website', id: card.id, url: 'https://a.example/next', title: 'Page A' });
    assert.deepEqual(tabs(), ['https://b.example/', ['https://a.example/next', 'https://b.example/'], 1]);
    assert.deepEqual(json(context, 'itemViews.get(id).site.tabList.children.map(tab => [tab.children[0].textContent, tab.children[0].attributes.get("aria-selected")])'), [['Page A', 'false'], ['b.example', 'true']]);

    // Shortcuts pressed in a page switch, open, and close tabs.
    event({ type: 'website', id: second, shortcut: 'NextTab' });
    assert.equal(tabs()[0], 'https://a.example/next');
    assert.deepEqual((await pages()).map(page => page[2]), [true, false], 'the tab behind keeps its page');
    event({ type: 'website', id: card.id, shortcut: 'PreviousTab' });
    assert.equal(tabs()[0], 'https://b.example/');
    event({ type: 'website', id: second, blocked: 'popup', target: 'https://c.example/' });
    run("itemViews.get(id).site.noticeTab.dispatch('click')");
    assert.deepEqual(tabs(), ['https://c.example/', ['https://a.example/next', 'https://b.example/', 'https://c.example/'], 2]);

    // The side is saved, undo keeps the open tabs, and a copy has pages of its own.
    run('toggleWebsiteTabSide(findItem(id))');
    assert.equal(json(context, 'itemViews.get(id).site.main.classList.contains("vertical")'), true);
    run('recordChange(() => { findItem(id).x = 120; }); closeWebsiteTab(findItem(id), findItem(id).tabs[1].id); undo()');
    assert.deepEqual(tabs(), ['https://c.example/', ['https://a.example/next', 'https://c.example/'], 1]);
    const saved = json(context, 'workspaceSnapshot()').items[0];
    assert.equal(saved.tabSide, 'left');
    assert.deepEqual(Object.keys(saved.tabs[0]), ['id', 'url']);
    run('select(id); duplicateSelection(); setWebsiteAddress(workspace.items[1], "https://copy.example/")');
    assert.equal(tabs()[0], 'https://c.example/');
    run('removeItems([workspace.items[1].id])');

    // Closing the tab in front shows its neighbor, and closing the only one closes the card.
    event({ type: 'website', id: json(context, 'websiteKey(findItem(id))'), shortcut: 'w' });
    assert.deepEqual(tabs(), ['https://a.example/next', ['https://a.example/next'], 0]);
    assert.deepEqual(await pages(), [[card.id, 'https://a.example/', true]]);
    // A closed tab's page ID is not used again.
    const used = json(context, 'websiteTabSerial');
    run("openWebsiteTab(findItem(id), 'd.example')");
    assert.ok(json(context, 'findItem(id).tab') > used);
    run('closeWebsiteTab(findItem(id)); closeWebsiteTab(findItem(id))');
    assert.deepEqual(await pages(), []);
    run('undo()');
    assert.equal(tabs()[0], 'https://a.example/next');
});

test('tabs behind give up their page before a visible one is refused, and Offload closes them all', async () => {
    const urls = Array.from({ length: 9 }, (_, index) => `https://example.com/${index}`);
    const card = website(urls[8], { tabs: urls.map((url, id) => ({ id, url })), tab: 8 });
    const { context, settle } = await bootWebsites([card]);
    context.URL = URL; context.id = card.id;
    assert.equal((await settle()).pages.length, 1, 'a restored tab opens only when it is chosen');
    for (let id = 0; id < 8; id++) { vm.runInContext(`showWebsiteTab(findItem(id), ${id})`, context); await settle(4); }
    const { pages } = await settle();
    assert.equal(pages.length, 8);
    assert.equal(pages.some(page => page.id === `${card.id}-8`), false, 'the tab unused longest closed');
    vm.runInContext('offloadWebsite(findItem(id))', context);
    assert.equal((await settle()).pages.length, 0);
});

test('Ctrl+T, Ctrl+W, and Ctrl+Tab act on the selected website, and never on a terminal', async () => {
    const card = website('https://a.example/', { tabs: [{ id: 0, url: 'https://a.example/' }, { id: 1, url: 'https://b.example/' }], tab: 0 });
    const { context, document } = await bootWebsites([card]);
    context.URL = URL; context.id = card.id;
    const press = (key, values = {}, target = canvasTarget('#viewport')) => {
        let prevented = false;
        document.dispatch('keydown', { key, ctrlKey: true, target, preventDefault() { prevented = true; }, ...values });
        return prevented;
    };
    assert.equal(press('Tab'), false, 'no website is selected');
    vm.runInContext('select(id)', context);
    assert.equal(press('w', {}, canvasTarget('.xterm')), false);
    assert.equal(press('Tab'), true);
    assert.equal(json(context, 'findItem(id).text'), 'https://b.example/');
    assert.equal(press('Tab', { shiftKey: true }), true);
    assert.equal(json(context, 'findItem(id).text'), 'https://a.example/');
    assert.equal(press('t'), true);
    assert.equal(json(context, 'emptyTabShown(findItem(id))'), true);
    assert.equal(press('w', { repeat: true }), true);
    assert.equal(json(context, 'emptyTabShown(findItem(id))'), true, 'a held key closes nothing');
    assert.equal(press('w'), true);
    assert.equal(json(context, 'emptyTabs.size'), 0);
    assert.equal(json(context, 'findItem(id).tabs.length'), 2);
    assert.equal(press('w'), true);
    assert.deepEqual(json(context, 'findItem(id).tabs'), [{ id: 1, url: 'https://b.example/' }]);
});

test('at most eight websites are open; hidden canvases give up the one unused longest', async () => {
    const board = twoCanvases();
    board.cards = []; board.items = Array.from({ length: 10 }, (_, index) => website(`https://example.com/${index}`));
    board.canvases.forEach((canvas, index) => { canvas.cardIds = []; delete canvas.selected; canvas.itemIds = board.items.slice(index * 9, index * 9 + 9).map(item => item.id); canvas.camera = { x: 0, y: 0, z: 1 }; });
    board.items.forEach((item, index) => { item.x = index * 2000; });
    const { context, settle } = await bootWebsites(null, { board });
    context.URL = URL;
    let sync;
    for (let index = 0; index < 9; index++) { vm.runInContext(`workspace.camera.x = 100 - ${index * 2000}`, context); sync = await settle(4); }
    assert.equal(sync.pages.length, 8);
    assert.match(json(context, 'itemViews.get(workspace.items[8].id).site.message.textContent'), /8 websites are already open/);
    vm.runInContext(`switchCanvas('canvas-1'); workspace.camera = { x: 100 - 18000, y: 0, z: 1 }`, context);
    sync = await settle(4);
    assert.equal(sync.pages.length, 8);
    assert.deepEqual([...sync.pages].map(page => page.url).filter(url => /\/[09]$/.test(url)), ['https://example.com/9']);
});

test('browsers, SSH, and other platforms show a placeholder and open no page', async () => {
    for (const [options, text] of [[{ remote: true }, /open in the desktop app/], [{ platform: 'linux' }, /on Windows and macOS only/]]) {
        const card = website('https://example.com/');
        const { context, settle, elements } = await bootWebsites([card], options);
        context.URL = URL; context.id = card.id;
        vm.runInContext('renderWebsite(findItem(id)); select(id); toggleFocus()', context);
        assert.equal(await settle(), undefined);
        assert.match(json(context, 'itemViews.get(id).site.message.textContent'), text);
        assert.equal(json(context, 'focused'), null);
        assert.equal(elements.get('#focus-toggle').disabled, true);
        assert.deepEqual(json(context, 'workspaceSnapshot().items'), [card], 'the card is kept as it was');
    }
});

test('app shortcuts pressed in a page reach the canvas', async () => {
    const card = website('https://example.com/');
    const { context, event, settle, elements } = await bootWebsites([card]);
    context.URL = URL; context.id = card.id;
    await settle();
    const sent = [];
    context.KeyboardEvent = class { constructor(type, values) { Object.assign(this, { type }, values); } };
    elements.get('#viewport').dispatchEvent = event => sent.push([event.key, event.ctrlKey, event.shiftKey]);
    event({ type: 'website', id: card.id, focused: true });
    assert.equal(json(context, 'selected'), card.id, 'a click in a page selects its card');
    event({ type: 'website', id: card.id, shortcut: 'l' });
    assert.equal(json(context, 'itemViews.get(id).site.address.focusCount'), 1);
    event({ type: 'website', id: card.id, shortcut: 'e' });
    assert.ok(elements.get('#viewport').focusCount);
    event({ type: 'website', id: card.id, shortcut: 'f' });
    event({ type: 'website', id: card.id, shortcut: 'PageDown' });
    assert.deepEqual(sent, [['f', true, true], ['PageDown', true, true]]);
});

test('F12 opens the developer tools of the website in use, and nothing else', async () => {
    const card = website('https://example.com/');
    const { context, event, elements, settle, commands, document } = await bootWebsites([card]);
    context.URL = URL; context.id = card.id;
    const press = (target = canvasTarget('#viewport'), values = {}) => {
        let prevented = false;
        document.dispatch('keydown', { key: 'F12', target, preventDefault() { prevented = true; }, ...values });
        return prevented;
    };
    assert.equal(press(), false, 'no website is selected');
    vm.runInContext('select(id)', context);
    assert.equal(press(), true);
    assert.match(elements.get('#toast').textContent, /Open this website first/);
    assert.deepEqual(commands(), []);
    await settle();
    assert.equal(press(canvasTarget('.xterm')), false, 'a terminal keeps the key');
    assert.equal(press(undefined, { shiftKey: true }), false);
    assert.equal(press(undefined, { repeat: true }), true);
    assert.deepEqual(commands(), []);
    assert.equal(press(), true);
    const focusCount = elements.get('#viewport').focusCount;
    event({ type: 'website', id: card.id, shortcut: 'F12' });
    await settle();
    assert.deepEqual(commands().map(({ id, action }) => ({ id, action })), Array(2).fill({ id: card.id, action: 'devtools' }));
    assert.equal(elements.get('#viewport').focusCount, focusCount, 'the page keeps the keyboard');
    // macOS cannot open its inspector, so the card says where to find the page.
    event({ type: 'website', id: card.id, inspectable: true });
    assert.match(json(context, 'itemViews.get(id).site.noticeText.textContent'), /Safari/);
    event({ type: 'website', id: card.id, inspectable: false });
    assert.match(json(context, 'itemViews.get(id).site.noticeText.textContent'), /macOS 13\.3/);
});

test('the footer hints at F12 while a website is selected or in Focus', async () => {
    for (const [platform, usual] of [['win32', /^Drag to explore/], ['darwin', /^Drag or two-finger scroll/], ['linux', /^Drag to explore/]]) {
        const card = website('https://example.com/');
        const { context, elements } = await bootWebsites([card], { platform });
        context.id = card.id;
        const hint = () => elements.get('#footer-hint').textContent;
        const inspect = platform === 'linux' ? usual : /F12/;
        assert.match(hint(), usual);
        vm.runInContext('select(id)', context);
        assert.match(hint(), inspect);
        vm.runInContext('setSelection([])', context);
        assert.match(hint(), usual);
        vm.runInContext('setFocus(id)', context);
        assert.match(hint(), inspect);
        vm.runInContext('closeWebsite(findItem(id))', context);
        assert.match(hint(), usual);
    }
});

test('a pinned website stays live in the dock while the canvas moves, zooms, or shows Focus', async () => {
    const board = splitBoard(0, 700), [a, b] = board.cards.map(card => card.id), card = website('https://example.com/', { x: 1500 });
    board.items.push(card);
    const { context, elements, settle, document } = await bootWebsites(null, { board });
    dockRects(elements);
    context.URL = URL; context.ids = [a, b]; context.id = card.id;
    const site = expression => vm.runInContext(`itemViews.get(id).${expression}`, context);
    assert.equal(await settle(), undefined, 'out of view on the canvas');
    site('site.pin.dispatch("click")');
    assert.deepEqual(json(context, 'dock'), { width: .35, layout: { cardId: card.id } });
    assert.equal(site('element.parentElement'), elements.get('#dock'));
    assert.equal(site('site.pin').attributes.get('aria-pressed'), 'true');
    const ghost = elements.get('#world').children.find(child => child.className === 'pinned-ghost');
    assert.deepEqual([ghost.textContent, ghost.style.left], ['example.com · pinned', '1500px']);
    // The page fills its pane of the dock below the bar.
    const pane = { left: 8, top: 50, width: 369, height: 662, right: 377, bottom: 712 };
    context.__pane = pane;
    vm.runInContext('__box = (left, top, width, height) => __pane', context);
    document.elementFromPoint = () => site('site.content');
    const view = async () => (await settle(4)).pages.find(page => page.id === card.id).view;
    const expected = { x: 8, y: 50, w: 369, h: 662, zoom: 1 };
    const same = async message => assert.deepEqual(JSON.parse(JSON.stringify(await view())), expected, message);
    await same('live in the dock');
    vm.runInContext('workspace.camera = { x: -4000, y: 900, z: .4 }', context);
    await same('the camera does not matter');
    vm.runInContext('setFocus(ids[0], { type: false })', context);
    await same('Focus shows beside the dock');
    vm.runInContext('setFocus(null); select(id)', context);
    vm.runInContext('toggleFocus()', context);
    assert.equal(json(context, 'focused'), null, 'a pinned website has no Focus of its own');
    vm.runInContext('unpinTerminal(id)', context);
    assert.equal(json(context, 'dock'), null);
    assert.equal(site('element.parentElement'), elements.get('#world'));
    assert.equal(site('element.classList.contains("pinned")'), false);
});

test('pinned websites are saved beside the dock older versions read, restored, and leave it when closed', async () => {
    const board = splitBoard(0, 700), [a] = board.cards.map(card => card.id), card = website('https://example.com/');
    board.items.push(card);
    const { context, elements } = await bootWebsites(null, { board, respond: (action, payload) => action === 'remote-layout-save' ? { workspace: payload.workspace } : null });
    context.URL = URL; context.ids = [a]; context.id = card.id;
    vm.runInContext('pinTerminal(id); pinTerminal(ids[0], id, "right")', context);
    const layout = { orientation: 'row', children: [{ cardId: card.id }, { cardId: a }], sizes: [.5, .5] };
    const saved = json(context, 'workspaceSnapshot()');
    assert.deepEqual(saved.canvases[0].dock, { width: .35, layout: { cardId: a } });
    assert.deepEqual(saved.canvases[0].websiteDock, { width: .35, layout });
    // A browser's layout edit keeps this desktop's pins.
    vm.runInContext('layoutDigest = async () => "digest"', context);
    context.command = { action: 'layout', base: 'digest', workspace: structuredClone(saved) };
    delete context.command.workspace.canvases[0].websiteDock;
    await vm.runInContext('applyBrowserLayout(command, titleEpoch)', context);
    assert.deepEqual(json(context, 'workspaceSnapshot().canvases[0].websiteDock.layout'), layout);
    // Reopening pins both again, and a file that an older version saved keeps the terminal pinned.
    context.saved = saved;
    vm.runInContext('loadWorkspace(saved)', context);
    assert.deepEqual(json(context, 'dock.layout'), layout);
    assert.equal(vm.runInContext('itemViews.get(id).element.parentElement', context), elements.get('#dock'));
    context.older = structuredClone(saved); delete context.older.canvases[0].websiteDock;
    vm.runInContext('loadWorkspace(older)', context);
    assert.deepEqual(json(context, 'dock.layout'), { cardId: a });
    // Closing leaves the room to the terminal; undo returns the card to the canvas.
    vm.runInContext('loadWorkspace(saved); closeWebsite(findItem(id))', context);
    assert.deepEqual(json(context, 'dock.layout'), { cardId: a });
    assert.equal(json(context, 'workspaceSnapshot().canvases[0].websiteDock ?? null'), null);
    vm.runInContext('undo()', context);
    assert.deepEqual([json(context, 'isPinned(id)'), vm.runInContext('itemViews.get(id).element.parentElement', context) === elements.get('#world')], [false, true]);
});

test('web media opens on click and remembers the layout and shortcut preference', async () => {
    const values = new Map();
    const localStorage = { getItem: key => values.get(key), setItem: (key, value) => values.set(key, value) };
    const board = createWorkspace(), card = createCard();
    board.cards.push(card);
    const { calls, context, elements } = await boot(board, {
        terminals: true, localStorage, respond: action => action === 'open-link' && { image: 'data:image/png;base64,AQID' }
    });
    assert.equal(elements.get('#preview-internet').checked, false);
    const terminal = vm.runInContext('sessions.values().next().value.terminal', context);
    const url = 'https://cdn.example.org/scene.webp?width=900';
    const image = elements.get('#terminal-image');
    image.decode = async () => {};
    const event = { isTrusted: true, button: 0, clientX: 50, clientY: 20, preventDefault() {} };
    terminal.options.linkHandler.activate(event, url);
    await flush();
    assert.equal(image.hidden, false);
    assert.deepEqual(JSON.parse(JSON.stringify(calls.filter(call => call.action === 'open-link'))), [
        { action: 'open-link', payload: { id: card.id, imagePath: url, internet: true } }
    ]);
    elements.get('#preview-rail').click();
    elements.get('#preview-internet').checked = true;
    elements.get('#preview-internet').onchange();
    const restored = await boot(board, { localStorage });
    assert.equal(restored.elements.get('#preview-internet').checked, true);
    assert.equal(restored.elements.get('#preview-rail').getAttribute('aria-pressed'), 'true');
    const remote = await boot(board, { remote: true, localStorage });
    assert.equal(remote.elements.get('#preview-settings').hidden, true);
});

test('new updates announce demos once and can be reopened from the top bar', async () => {
    const stored = new Map();
    const localStorage = { getItem: key => stored.get(key) ?? null, setItem: (key, value) => stored.set(key, value) };
    const upToDate = { type: 'update', current: '0.2.2', status: { state: 'up-to-date' }, update: null };
    const url = 'https://github.com/yutigi/TerminalCanvas/releases/tag/v0.2.3';
    const update = {
        ...upToDate, status: { state: 'found' },
        update: {
            version: '0.2.3', installable: true, url,
            notes: '## What’s Changed\n* **Preview files** by @dev in https://github.com/yutigi/TerminalCanvas/pull/117',
            announcements: [{ title: 'Previews', summary: 'Click a path.', caption: 'Preview demo', demo: 'previews.gif' }]
        }
    };
    const options = { localStorage, respond: action => action === 'update-demo' && 'data:image/gif;base64,R0lGODlh' };
    const { elements, document, onEvent, calls } = await boot(createWorkspace(), options);
    const announcement = elements.get('#update-announcement');
    const title = elements.get('#update-announcement-title');
    onEvent(upToDate);
    assert.equal(announcement.hidden, true);
    assert.equal(elements.get('#update').hidden, true);
    const focused = document.activeElement;
    onEvent(update);
    assert.equal(announcement.hidden, false);
    assert.equal(title.textContent, 'What’s new in 0.2.3');
    assert.equal(document.activeElement, focused);
    assert.equal(elements.get('#update-announcement-notes').children[0].textContent, 'Preview files (#117)');
    const demo = elements.get('#update-announcement-demos').children[0];
    const [play, download] = demo.children[3].children;
    assert.equal(demo.children[2].hidden, true);
    play.click();
    download.click();
    await flush();
    assert.equal(demo.children[2].src, 'data:image/gif;base64,R0lGODlh');
    assert.deepEqual(structuredClone(calls.filter(call => call.action === 'update-demo' || call.action === 'open-link')), [
        { action: 'update-demo', payload: { version: '0.2.3', file: 'previews.gif' } },
        { action: 'open-link', payload: 'https://github.com/yutigi/TerminalCanvas/releases/download/v0.2.3/previews.zip' }
    ]);
    elements.get('#update-announcement-later').click();
    onEvent(update);
    assert.equal(announcement.hidden, true);
    elements.get('#update').click();
    assert.equal(announcement.hidden, false);
    assert.equal(document.activeElement, title);
    elements.get('#update-announcement-install').click();
    await flush();
    assert.equal(calls.find(call => call.action === 'update-install').payload, '0.2.3');
    assert.equal(calls.at(-1).action, 'close');

    const reopened = await boot(createWorkspace(), options);
    reopened.onEvent(update);
    assert.equal(reopened.elements.get('#update-announcement').hidden, true);
    reopened.onEvent({ ...update, update: { ...update.update, version: '0.2.4', installable: false } });
    assert.equal(reopened.elements.get('#update-announcement').hidden, false);
    assert.equal(reopened.elements.get('#update-announcement-install').textContent, 'Get the update');
});

const editorCard = (text, extra = {}) => ({ id: randomUUID(), type: 'note', x: 100, y: 100, w: 720, h: 520, text, editor: {}, ...extra });
// Boots a board beside a small disk that keeps the host's rules: a path is read only once the user opened
// it, and a save replaces only the version it names. CodeMirror needs a real browser, so a plain text
// holder stands in for it; tests/e2e/editors.test.cjs covers the real one.
async function bootEditors(board, { files = {}, ...options } = {}) {
    const disk = new Map(), opened = new Set(), picks = [];
    let versions = 0;
    const write = (file, text, extra = {}) => disk.set(file, { text, encoding: 'UTF-8', readOnly: false, version: `v${++versions}`, ...extra });
    for (const [file, text] of Object.entries(files)) write(file, text);
    const booted = await boot(board, { CodeMirrorModules: {}, ...options, respond(action, payload) {
        const answer = options.respond?.(action, payload);
        if (answer) return answer;
        if (action === 'editor-pick') { const file = picks.shift(); if (file) opened.add(file); return file ? { path: file } : { canceled: true }; }
        if (action === 'editor-open') {
            if (payload.open) opened.add(payload.path);
            if (!opened.has(payload.path)) return { locked: true };
            return disk.has(payload.path) ? { ...disk.get(payload.path) } : { error: 'This file was not found. It may have been moved or deleted.' };
        }
        if (action === 'editor-save') {
            const current = disk.get(payload.path)?.version || 'missing';
            if (!opened.has(payload.path)) return { error: 'Open this file in its card first.' };
            if (current !== payload.version) return { conflict: true, version: current };
            write(payload.path, payload.text, { encoding: payload.encoding });
            return { version: disk.get(payload.path).version };
        }
        if (action === 'editor-check') return { changes: payload.files.map(file => (!disk.has(file.path) ? file.version === 'missing' ? 'same' : 'missing' : disk.get(file.path).version === file.version ? 'same' : 'changed')) };
        return undefined;
    } });
    const { context } = booted;
    context.__create = (_modules, { text, readOnly, onChange }) => {
        const code = { dom: new Element(), text, saved: text, readOnly, undone: null, focused: 0,
            type(value) { code.text = value; onChange(); }, content: () => ({ text: code.text, mark: code.text }), setSaved(mark) { code.saved = mark; },
            changed: () => code.text !== code.saved, reload(value, { undoable } = {}) { if (undoable) code.undone = code.text; code.text = code.saved = value; },
            setReadOnly(value) { code.readOnly = value; }, lineEndings: () => 'LF', place: () => ({ top: 1, line: 1, column: 1 }), settle() {}, find() {},
            focus() { code.focused++; }, hasFocus: () => false, destroy() { code.destroyed = true; } };
        return code;
    };
    vm.runInContext('window.TerminalCanvasCodeEditor = { create: __create }', context);
    const run = async code => { const result = await vm.runInContext(code, context); for (let i = 0; i < 6; i++) await flush(); return result; };
    return {
        ...booted, disk, write, picks, run,
        open: async file => { picks.push(file); await run('openEditorFile()'); return vm.runInContext('workspace.items.at(-1)', context); },
        file: id => vm.runInContext(`editorFiles.get(${JSON.stringify(id)})`, context),
        view: id => vm.runInContext(`itemViews.get(${JSON.stringify(id)}).file`, context),
        saves: () => booted.calls.filter(call => call.action === 'editor-save').map(call => call.payload),
        answer: async button => { assert.equal(booted.elements.get('#confirm-dialog').open, true, 'asks first'); booted.elements.get(`#confirm-${button}`).click(); for (let i = 0; i < 6; i++) await flush(); }
    };
}
const noticeOf = view => (view.notice.hidden ? null : view.notice.children.map(child => child.textContent));
const press = async (view, label) => { view.notice.children.find(child => child.textContent === label || child.title === label).dispatch('click'); for (let i = 0; i < 6; i++) await flush(); };
const saveKey = { key: 's', ctrlKey: true, metaKey: false, altKey: false, shiftKey: false, repeat: false, isComposing: false };

test('a file opens in an editor card, marks unsaved changes in its title, and saves with Ctrl+S', async () => {
    const file = 'C:\\code\\ไฟล์ one.js', h = await bootEditors(createWorkspace(), { files: { [file]: 'one\r\n' } });
    const item = await h.open(file), view = h.view(item.id), code = h.file(item.id).code;
    assert.deepEqual({ ...item, id: 0, x: 0, y: 0, editor: {} }, { id: 0, type: 'note', x: 0, y: 0, w: 720, h: 520, text: file, editor: {} }, 'only the path and the view are saved');
    assert.equal(view.name.textContent, 'ไฟล์ one.js');
    assert.equal(view.state.textContent, 'UTF-8 · LF');
    assert.equal(code.focused, 1, 'the keyboard moves into a file that was just opened');
    assert.equal(view.save.disabled, true);
    code.type('two\r\n');
    assert.equal(view.name.textContent, 'ไฟล์ one.js ●');
    assert.equal(view.name.getAttribute('aria-label'), 'ไฟล์ one.js, unsaved changes');
    const element = vm.runInContext(`itemViews.get(${JSON.stringify(item.id)}).element`, h.context);
    let prevented = 0;
    element.dispatch('keydown', { ...saveKey, preventDefault() { prevented++; } });
    for (let i = 0; i < 6; i++) await flush();
    assert.equal(prevented, 1);
    assert.equal(h.disk.get(file).text, 'two\r\n');
    assert.equal(view.name.textContent, 'ไฟล์ one.js');
    assert.equal(h.calls.some(call => call.action === 'save'), false, 'the file is saved, not the workspace');
    assert.equal(h.elements.get('#toast').hidden, true);
    // Opening the same file again goes to its card.
    h.picks.push(file); await h.run('openEditorFile()');
    assert.equal(json(h.context, 'workspace.items.length'), 1);
    // Outside an editor the shortcut still saves nothing.
    h.documentListeners.get('keydown')({ ...saveKey, target: new Element(), preventDefault() { prevented++; } });
    assert.equal(prevented, 1);
    assert.equal(h.saves().length, 1);
});

test('a terminal card opens files from its own folder and places the card beside itself', async () => {
    const board = createWorkspace(), card = createCard({ x: 0, y: 0, w: 660, h: 430 }); board.cards.push(card);
    const h = await bootEditors(board, { files: { '/p/a.py': 'x' } });
    h.picks.push('/p/a.py');
    await h.run(`openEditorFile({ terminal: workspace.cards[0] })`);
    assert.deepEqual(structuredClone(h.calls.find(call => call.action === 'editor-pick').payload), { id: card.id });
    const item = json(h.context, 'workspace.items[0]');
    assert.ok(item.x >= 660 && item.y === 0, JSON.stringify(item));
    await h.run('openEditorFile()');
    assert.equal(json(h.context, 'workspace.items.length'), 1, 'canceling the dialog adds nothing');
});

test('a restored workspace opens its files only when asked, and says why one cannot be opened', async () => {
    const board = createWorkspace(), kept = editorCard('/p/kept.md', { editor: { top: 3, line: 4, column: 2 } }), gone = editorCard('/p/gone.md');
    board.items = [kept, gone];
    const h = await bootEditors(board, { files: { '/p/kept.md': '# Kept' } });
    await h.run('0');
    const view = h.view(kept.id), [text, full, actions] = view.message.children;
    assert.equal(full.textContent, '/p/kept.md');
    assert.match(text.textContent, /Open this file to read and edit it here/);
    assert.deepEqual(actions.children.map(button => button.textContent), ['Open file', 'Choose another file…']);
    assert.equal(h.calls.filter(call => call.payload?.open).length, 0);
    assert.deepEqual(json(h.context, 'workspaceSnapshot().items'), [kept, gone], 'the saved view position survives');
    actions.children[0].dispatch('click'); await h.run('0');
    assert.equal(h.file(kept.id).code.text, '# Kept');
    assert.equal(view.message.hidden, true);
    h.view(gone.id).message.children[2].children[0].dispatch('click'); await h.run('0');
    assert.match(h.view(gone.id).message.children[0].textContent, /was not found/);
    h.write('/p/other.md', 'other'); h.picks.push('/p/other.md');
    h.view(gone.id).message.children[2].children[1].dispatch('click'); await h.run('0');
    assert.equal(json(h.context, 'workspace.items[1].text'), '/p/other.md');
    assert.equal(h.file(gone.id).code.text, 'other');
});

test('a file that changes on disk reloads when nothing is unsaved, and otherwise waits for a choice', async () => {
    const h = await bootEditors(createWorkspace(), { files: { '/a.js': 'one' } });
    const item = await h.open('/a.js'), view = h.view(item.id), code = h.file(item.id).code;
    h.write('/a.js', 'agent'); await h.run('checkEditors()');
    assert.equal(code.text, 'agent');
    assert.equal(code.undone, null);
    assert.equal(noticeOf(view), null);

    code.type('mine'); h.write('/a.js', 'agent 2'); await h.run('checkEditors()');
    assert.equal(code.text, 'mine');
    assert.deepEqual(noticeOf(view).slice(0, 3), ['This file changed on disk, and you have unsaved changes.', 'Keep my version', 'Reload from disk']);
    const checks = h.calls.filter(call => call.action === 'editor-open').length;
    await h.run('checkEditors()');
    assert.equal(h.calls.filter(call => call.action === 'editor-open').length, checks, 'a version the user was told about is not read again');
    await press(view, 'Keep my version');
    assert.equal(noticeOf(view), null);
    assert.equal(h.disk.get('/a.js').text, 'agent 2', 'keeping a version does not write it');
    code.type('agent');
    assert.equal(view.name.textContent, 'a.js ●', 'the text that was opened first is no longer what the file holds');
    await h.run(`saveEditor(workspace.items[0])`);
    assert.equal(h.disk.get('/a.js').text, 'agent');

    // Saving over a change that was not seen yet is refused, until the user says so.
    code.type('mine again'); h.write('/a.js', 'agent 3'); await h.run('saveEditor(workspace.items[0])');
    assert.equal(h.disk.get('/a.js').text, 'agent 3');
    assert.deepEqual(noticeOf(view).slice(0, 2), ['This file changed on disk, so your version was not saved.', 'Overwrite']);
    await press(view, 'Reload from disk');
    assert.equal(code.text, 'agent 3');
    assert.equal(code.undone, 'mine again', 'Undo brings the discarded text back');
    code.type('final'); h.write('/a.js', 'agent 4'); await h.run('saveEditor(workspace.items[0])');
    await press(view, 'Overwrite');
    assert.equal(h.disk.get('/a.js').text, 'final');

    // The same text from elsewhere is not a conflict.
    code.type('same'); h.write('/a.js', 'same'); await h.run('checkEditors()');
    assert.equal(noticeOf(view), null);
    assert.equal(view.name.textContent, 'a.js');
    h.disk.delete('/a.js'); await h.run('checkEditors()');
    assert.match(noticeOf(view)[0], /deleted or moved/);
    await press(view, 'Save it again');
    assert.equal(h.disk.get('/a.js').text, 'same');
    assert.equal(noticeOf(view), null);
});

test('a file that can no longer be shown says so once, and follows the disk when it can', async () => {
    let failure = null;
    const h = await bootEditors(createWorkspace(), { files: { '/a.js': 'one' }, respond: action => (action === 'editor-open' ? failure : undefined) });
    const item = await h.open('/a.js'), view = h.view(item.id), code = h.file(item.id).code;
    h.write('/a.js', 'binary'); failure = { error: 'This file is not text.' }; await h.run('checkEditors()');
    assert.match(noticeOf(view)[0], /cannot be shown here\. This file is not text/);
    assert.equal(code.text, 'one');
    await press(view, 'Dismiss message') ; await h.run('checkEditors()');
    assert.equal(noticeOf(view), null, 'a dismissed message stays away');
    h.write('/a.js', 'text again'); failure = null; await h.run('checkEditors()');
    assert.equal(code.text, 'text again');
});

test('a save that fails keeps the changes and offers another try', async () => {
    let failure = { error: 'The file was not saved: the disk is full' };
    const h = await bootEditors(createWorkspace(), { files: { '/a.js': 'one' }, respond: action => (action === 'editor-save' ? failure : undefined) });
    const item = await h.open('/a.js'), view = h.view(item.id);
    h.file(item.id).code.type('two'); await h.run('saveEditor(workspace.items[0])');
    assert.deepEqual(noticeOf(view).slice(0, 2), [failure.error, 'Try again']);
    assert.equal(view.name.textContent, 'a.js ●');
    await h.run('closeEditor(workspace.items[0]), 0'); await h.answer('ok');
    assert.equal(json(h.context, 'workspace.items.length'), 1, 'a card whose changes could not be saved stays open');
    failure = undefined; await press(view, 'Try again');
    assert.equal(h.disk.get('/a.js').text, 'two');
});

for (const [name, remove] of [
    ['its close button', 'void closeEditor(workspace.items[0])'],
    ['the Delete key', 'setSelection([workspace.items[0].id]); deleteSelection()'],
    ['cutting it', 'setSelection([workspace.items[0].id]); copySelection({ cut: true })']
]) test(`removing an editor card with ${name} asks about unsaved changes`, async () => {
    const h = await bootEditors(createWorkspace(), { files: { '/a.js': 'one' } });
    const item = await h.open('/a.js');
    h.file(item.id).code.type('two');
    await h.run(`${remove}; 0`); await h.answer('cancel');
    assert.equal(json(h.context, 'workspace.items.length'), 1);
    assert.equal(h.file(item.id).code.text, 'two');
    await h.run(`${remove}; 0`);
    assert.deepEqual(['ok', 'other', 'cancel'].map(button => h.elements.get(`#confirm-${button}`).textContent), ['Save', 'Don’t save', 'Cancel']);
    await h.answer('ok');
    assert.equal(h.disk.get('/a.js').text, 'two');
    assert.equal(json(h.context, 'workspace.items.length'), 0);
    // Undo brings the card back with the file as it is on disk.
    await h.run('undo()');
    const code = h.file(item.id).code;
    assert.equal(code.text, 'two');
    code.type('three'); await h.run(`${remove}; 0`); await h.answer('other');
    assert.equal(h.disk.get('/a.js').text, 'two');
    assert.equal(json(h.context, 'workspace.items.length'), 0);
    assert.equal(json(h.context, 'editorFiles.size'), 0);
    assert.equal(code.destroyed, true);
});

test('closing the app, replacing the workspace, and deleting a canvas ask about unsaved changes first', async () => {
    const board = twoCanvases(), h = await bootEditors(board, { files: { '/a.js': 'one', '/b.js': 'one' } });
    const first = await h.open('/a.js'), second = await h.open('/b.js');
    for (const item of [first, second]) h.file(item.id).code.type('two');
    const did = action => h.calls.some(call => call.action === action);
    h.onEvent({ type: 'closing', running: 0 }); await h.run('0');
    assert.match(h.elements.get('#confirm-title').textContent, /2 files/);
    assert.match(h.elements.get('#confirm-description').textContent, /“a\.js”, “b\.js”/);
    await h.answer('cancel');
    assert.equal(did('close'), false);
    h.elements.get('#new-workspace').click(); await h.run('0');
    await h.answer('ok'); await h.answer('cancel');
    assert.equal(did('new'), false);
    await h.run('void deleteCanvas(), 0');
    await h.answer('ok'); await h.answer('cancel');
    assert.equal(json(h.context, 'canvasStates.length'), 2);
    // A card that cannot be saved stops the app from closing.
    h.write('/b.js', 'agent');
    h.onEvent({ type: 'closing', running: 0 }); await h.run('0'); await h.answer('ok');
    assert.equal(did('close'), false);
    assert.equal(h.disk.get('/a.js').text, 'two');
    assert.equal(json(h.context, 'selected'), second.id);
    assert.match(h.elements.get('#toast').textContent, /“b\.js” was not saved/);
    h.onEvent({ type: 'closing', running: 0 }); await h.run('0'); await h.answer('other');
    assert.equal(did('close'), true);
    assert.equal(h.disk.get('/b.js').text, 'agent');
    let prevented = 0;
    h.window.dispatch('beforeunload', { preventDefault() { prevented++; } });
    assert.equal(prevented, 1, 'reloading the page asks as well');
});

test('undo, redo, and a browser cannot drop unsaved changes', async () => {
    const h = await bootEditors(createWorkspace(), { files: { '/a.js': 'one' } });
    const item = await h.open('/a.js'), code = h.file(item.id).code;
    code.type('two'); await h.run('undo()');
    assert.equal(json(h.context, 'workspace.items.length'), 1);
    assert.match(h.elements.get('#toast').textContent, /Save or close “a\.js” first/);
    assert.equal(json(h.context, 'boardHistory.undo.length'), 1);
    h.context.TextEncoder = TextEncoder; h.context.crypto = require('node:crypto').webcrypto;
    const edit = async change => {
        h.context.change = change;
        return h.run(`(async () => { const board = workspaceSnapshot(); const base = await layoutDigest(layoutKey(board));
            const command = { base, workspace: JSON.parse(JSON.stringify(board)) }; change(command.workspace); return applyBrowserLayout(command, titleEpoch); })()`);
    };
    for (const change of [board => { board.items = []; }, board => { board.items[0].text = '/other.js'; }, board => { delete board.items[0].editor; }]) {
        assert.match((await edit(change)).warning, /unsaved changes/);
    }
    assert.equal(h.calls.some(call => call.action === 'remote-layout-save'), false);
    // Moving the card keeps the text, although every card is mounted again.
    h.context.accept = true;
    const original = h.bridge.invoke;
    h.bridge.invoke = (action, payload) => (action === 'remote-layout-save' ? Promise.resolve({ workspace: payload.workspace, titleEpoch: payload.epoch }) : original.call(h.bridge, action, payload));
    await edit(board => { board.items[0].x = 900; });
    assert.equal(json(h.context, 'workspace.items[0].x'), 900);
    assert.equal(h.file(item.id).code, code);
    assert.equal(h.view(item.id).name.textContent, 'a.js ●');
    assert.equal(h.view(item.id).content.children.includes(code.dom), true);
    // A browser cannot replace the whole workspace either.
    await h.run(`runRemoteTerminalRequest({ requestId: 'r', titleEpoch, command: { action: 'new-workspace' } })`);
    assert.match(h.calls.filter(call => call.action === 'remote-terminal-reply').at(-1).payload.result.error, /unsaved changes/);
    assert.equal(h.calls.some(call => call.action === 'new'), false);
    await h.run('saveEditor(workspace.items[0])');
    await h.run('undo()');
    assert.equal(json(h.context, 'workspace.items.length'), 0, 'a saved file can go');
});

test('an editor keeps its keys and clipboard from the board, and leaves the app its shortcuts', async () => {
    const h = await bootEditors(createWorkspace(), { files: { '/a.js': 'one' } });
    const item = await h.open('/a.js'), { content } = h.view(item.id);
    const stops = (type, values) => { let stopped = false; content.dispatch(type, { ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, isComposing: false, key: '', ...values, stopPropagation() { stopped = true; } }); return stopped; };
    for (const key of ['Delete', 'Backspace', 'v', 'f', '/', 'Enter', 'Escape']) assert.equal(stops('keydown', { key }), true, key);
    for (const key of ['z', 'y', 'c', 'x', 'd', 'g', 'f', 'a', 'l']) assert.equal(stops('keydown', { key, ctrlKey: true }), true, `Ctrl+${key}`);
    for (const type of ['copy', 'cut', 'paste']) assert.equal(stops(type), true, type);
    for (const key of ['N', 'F', 'E', 'P', 'B', 'H', 'T', 'K', 'PageDown']) assert.equal(stops('keydown', { key, ctrlKey: true, shiftKey: true }), false, `Ctrl+Shift+${key}`);
    assert.equal(stops('keydown', { key: 'o', ctrlKey: true }), false);
    assert.equal(stops('keydown', { key: 'ArrowLeft', ctrlKey: true, altKey: true, shiftKey: true }), false);
    // From the board, Enter goes into the selected file.
    const focused = h.file(item.id).code.focused;
    h.documentListeners.get('keydown')({ key: 'Enter', target: { closest: () => null }, preventDefault() {} });
    assert.equal(h.file(item.id).code.focused, focused + 1);
});

test('read-only files can be read but not changed, and browsers get a placeholder', async () => {
    const h = await bootEditors(createWorkspace(), { files: { '/a.js': 'one' } });
    h.write('/a.js', 'one', { readOnly: true });
    const item = await h.open('/a.js'), view = h.view(item.id);
    assert.equal(h.file(item.id).code.readOnly, true);
    assert.equal(view.state.textContent, 'Read-only');
    assert.match(noticeOf(view)[0], /read-only/);
    assert.equal(view.save.disabled, true);

    for (const role of ['control', 'view']) {
        const board = createWorkspace(), card = editorCard('/p/a.js'); board.items = [card];
        const remote = await bootEditors(board, { remote: true, role, files: { '/p/a.js': 'secret' } });
        await remote.run('0'); await remote.run('openEditorFile()');
        assert.match(remote.view(card.id).message.children[0].textContent, /Files open in the desktop app/);
        assert.equal(remote.view(card.id).message.children[2].children.length, 0);
        assert.equal(remote.view(card.id).close.disabled, role === 'view');
        assert.equal(remote.elements.get('#file-tool').hidden, true);
        assert.equal(remote.calls.some(call => call.action.startsWith('editor-')), false, 'a browser never asks for a file');
    }
});

test('the editor keeps line endings, indentation, and the smallest change between two versions', () => {
    const { readLines, indentation, difference, fileType, languageFor } = require('../src/code-editor.js');
    assert.deepEqual(readLines('a\r\nb\r\nc\nd'), { text: 'a\nb\nc\nd', usual: '\r\n', others: [[5, '\n']] });
    assert.deepEqual(readLines('a\rb\n\r\nc'), { text: 'a\nb\n\nc', usual: '\n', others: [[1, '\r'], [4, '\r\n']] });
    assert.deepEqual(readLines('no break'), { text: 'no break', usual: '\n', others: [] });
    assert.equal(indentation('a\n  b\n    c'), '  ');
    assert.equal(indentation('a\n\tb\n\tc\n    d'), '\t');
    assert.equal(indentation('a'), '    ');
    for (const [before, after] of [['abc', 'abXc'], ['aaa', 'aa'], ['', 'new'], ['same', 'same'], ['old', '']]) {
        const { from, to, insert } = difference(before, after);
        assert.equal(before.slice(0, from) + insert + before.slice(to), after);
        assert.ok(from <= to);
    }
    for (const [file, type] of [['C:\\a\\Main.RS', 'rs'], ['/a/Dockerfile.dev', 'dockerfile'], ['/a/.env.local', 'env'], ['/a/CMakeLists.txt', 'cmake'], ['/a.b/LICENSE', '']]) assert.equal(fileType(file), type);
    assert.ok(languageFor('rs')); assert.equal(languageFor('unknown'), null); assert.equal(languageFor(''), null);
});

test('every language an editor card offers is in the vendored CodeMirror packages', () => {
    const source = fs.readFileSync(path.join(__dirname, '../src/code-editor.js'), 'utf8'), build = fs.readFileSync(path.join(__dirname, '../src-tauri/build.rs'), 'utf8');
    const modes = [...build.match(/const MODES[\s\S]*?\];/)[0].matchAll(/"([\w-]+)"/g)].map(match => match[1]);
    const used = [...source.matchAll(/stream\('([\w-]+)'(?:, '(\w+)')?\)/g)];
    assert.ok(used.length > 20);
    for (const [, mode, name = mode] of used) {
        assert.ok(modes.includes(mode), `${mode} is vendored`);
        assert.equal(typeof require(`@codemirror/legacy-modes/mode/${mode}`)[name], 'object', `${mode} exports ${name}`);
    }
});

test('closing asks about a file that was deleted on disk, because its card holds the only copy', async () => {
    const h = await bootEditors(createWorkspace(), { files: { '/a.js': 'only copy' } });
    const item = await h.open('/a.js'), did = action => h.calls.some(call => call.action === action);
    h.disk.delete('/a.js'); await h.run('checkEditors()');
    assert.equal(h.view(item.id).name.textContent, 'a.js ●');
    h.onEvent({ type: 'closing', running: 0 }); await h.run('0'); await h.answer('cancel');
    assert.equal(did('close'), false);
    await h.run('undo()');
    assert.equal(json(h.context, 'workspace.items.length'), 1, 'undo does not drop it either');
    h.onEvent({ type: 'closing', running: 0 }); await h.run('0'); await h.answer('ok');
    assert.equal(h.disk.get('/a.js').text, 'only copy');
    assert.equal(did('close'), true);
});

test('a deleted file that comes back is shown again without a question when nobody typed in its card', async () => {
    const h = await bootEditors(createWorkspace(), { files: { '/a.js': 'one' } });
    const item = await h.open('/a.js'), view = h.view(item.id);
    h.disk.delete('/a.js'); await h.run('checkEditors()');
    h.write('/a.js', 'other branch'); await h.run('checkEditors()');
    assert.equal(h.file(item.id).code.text, 'other branch');
    assert.equal(noticeOf(view), null);
    assert.equal(view.name.textContent, 'a.js');
});

test('Focus stays on an editor or folder card when a browser changes the layout', async () => {
    const listing = { folders: { '': { entries: [], more: 0 } }, git: null };
    const h = await bootEditors(createWorkspace(), { files: { '/a.js': 'one' },
        respond: action => (action === 'explorer-open' ? { path: '/p' } : action === 'explorer-list' ? listing : undefined) });
    await h.open('/a.js'); await h.run('openExplorer()');
    for (const index of [0, 1]) {
        const id = json(h.context, `workspace.items[${index}].id`);
        await h.run(`setFocus(workspace.items[${index}].id)`);
        await h.run(`remoteWorkspace({ ...JSON.parse(JSON.stringify(workspaceSnapshot())), name: 'Renamed' }, titleEpoch)`);
        assert.equal(json(h.context, 'focused'), id);
        assert.equal(vm.runInContext(`itemViews.get(focused).element.classList.contains('focused')`, h.context), true);
    }
    await h.run(`(() => { const board = JSON.parse(JSON.stringify(workspaceSnapshot())); board.items = []; for (const canvas of board.canvases || []) canvas.itemIds = []; remoteWorkspace(board, titleEpoch); })()`);
    assert.equal(json(h.context, 'focused'), null, 'a card that is gone leaves Focus');
});

test('a duplicated editor card shows the same file and follows what the other one saves', async () => {
    const h = await bootEditors(createWorkspace(), { files: { '/a.js': 'one' } });
    const item = await h.open('/a.js');
    await h.run('setSelection([workspace.items[0].id]); duplicateSelection()');
    const copy = json(h.context, 'workspace.items[1]');
    assert.equal(copy.text, '/a.js');
    assert.notEqual(copy.id, item.id);
    assert.equal(h.file(copy.id).code.text, 'one');
    h.file(item.id).code.type('two'); await h.run('saveEditor(workspace.items[0])'); await h.run('checkEditors()');
    assert.equal(h.file(copy.id).code.text, 'two');
    h.file(copy.id).code.type('three'); h.file(item.id).code.type('four');
    await h.run('saveEditor(workspace.items[0])'); await h.run('saveEditor(workspace.items[1])');
    assert.equal(h.disk.get('/a.js').text, 'four', 'the second save asks first');
    assert.match(noticeOf(h.view(copy.id))[0], /was not saved/);
});

test('an explorer card lists a folder, marks changes, and opens its files', async () => {
    const root = 'C:\\code', opened = [];
    const listing = entries => ({ entries, more: 0 }), entry = (name, dir = false, modified = 0) => ({ name, dir, modified });
    const h = await bootEditors(createWorkspace(), { files: { 'C:\\code\\src\\a.js': 'x' }, respond(action, payload) {
        if (action === 'explorer-open') return payload.pick || payload.open ? { path: root } : { locked: true };
        if (action === 'explorer-list') {
            const folders = { '': listing([entry('src', true), entry('new', true), entry('read.md', false, Date.now() + 60000)]) };
            if (payload.folders.includes('src')) folders.src = listing([entry('a.js')]);
            return { folders, git: { branch: 'main', files: [['src/a.js', 'M'], ['src/gone.js', 'D'], ['new/', 'U']] } };
        }
        if (action === 'editor-link') { opened.push(payload); return { path: payload.reference, folder: false }; }
        if (action === 'editor-open') return { text: 'x', encoding: 'UTF-8', version: 'v1', readOnly: false };
        return undefined;
    } });
    const rows = () => json(h.context, 'itemViews.get(workspace.items[0].id).tree.list.children.map(row => [row.dataset.path, row.className])');
    const click = async path => { vm.runInContext('itemViews.get(workspace.items[0].id).tree.list.children', h.context).find(row => row.dataset.path === path).dispatch('click'); for (let i = 0; i < 12; i++) await flush(); };

    await h.run('openExplorer()');
    assert.deepEqual(rows(), [['src', 'explorer-row directory contains-changes'], ['new', 'explorer-row directory change-U'], ['read.md', 'explorer-row fresh']]);
    await click('src');
    assert.deepEqual(rows().slice(0, 3), [['src', 'explorer-row directory expanded contains-changes'], ['src/a.js', 'explorer-row change-M'], ['src/gone.js', 'explorer-row change-D deleted']]);
    assert.deepEqual(json(h.context, 'workspace.items[0].explorer'), { open: ['src'] }, 'only the open folders are saved');
    await click('src/a.js');
    assert.deepEqual(structuredClone(opened), [{ folder: root, reference: 'C:\\code\\src\\a.js' }]);
    assert.equal(json(h.context, 'workspace.items.length'), 2, 'the file opens in an editor card beside the folder');
});

test('explorer rows mark changes at any depth, and many changes stay quick to show', async () => {
    const { context } = await bootEditors(createWorkspace());
    const dir = name => ({ name, dir: true, modified: 0 }), file = name => ({ name, dir: false, modified: 0 });
    const rows = (git, open, listings) => {
        Object.assign(context, { item: { explorer: { open } }, listed: { since: 0, git, listings } });
        return json(context, 'explorerRows(item, listed)').map(row => [row.path, row.change || (row.contains ? '•' : '')]);
    };
    const listings = { '': { entries: [dir('a'), dir('ab'), dir('new')], more: 0 }, a: { entries: [dir('b'), file('x.js')], more: 0 },
        'a/b': { entries: [], more: 0 }, new: { entries: [dir('deep'), file('y.js')], more: 0 } };
    const files = [['a/b/gone.js', 'D'], ['a/b/c/gone.js', 'D'], ['a/x.js', 'M'], ['new/', 'U'], ['top.js', 'D']];
    assert.deepEqual(rows({ files }, ['a', 'a/b', 'new'], listings), [['a', '•'], ['a/b', '•'], ['a/b/gone.js', 'D'], ['a/x.js', 'M'], ['ab', ''],
        ['new', 'U'], ['new/deep', 'U'], ['new/y.js', 'U'], ['top.js', 'D']]);
    assert.deepEqual(rows({ files: [['', 'U']] }, [], { '': { entries: [dir('a'), file('b')], more: 0 } }), [['a', 'U'], ['b', 'U']], 'the folder is itself untracked');
    // Comparing every row with every change would take tens of millions of steps here.
    const many = Array.from({ length: 20000 }, (_, index) => [`other/deep/path/f${index}`, 'M']);
    const started = performance.now();
    rows({ files: many }, [], { '': { entries: Array.from({ length: 2000 }, (_, index) => dir(`d${index}`)), more: 0 } });
    assert.ok(performance.now() - started < 250, `${Math.round(performance.now() - started)} ms`);
});

test('a folder card that is undone or deleted with its canvas is no longer tracked', async () => {
    const h = await bootEditors(twoCanvases(), { respond: action => (action === 'explorer-open' ? { path: '/p' } : action === 'explorer-list' ? { folders: { '': { entries: [], more: 0 } }, git: null } : undefined) });
    await h.run('openExplorer()');
    assert.equal(json(h.context, 'explorers.size'), 1);
    await h.run('undo()');
    assert.equal(json(h.context, 'explorers.size'), 0);
    await h.run('openExplorer()');
    await h.run('void deleteCanvas(), 0'); await h.answer('ok');
    assert.equal(json(h.context, 'canvasStates.length'), 1);
    assert.equal(json(h.context, 'explorers.size'), 0);
});

test('a restored workspace reads a folder only when asked', async () => {
    const board = createWorkspace();
    board.items = [{ id: randomUUID(), type: 'note', x: 0, y: 0, w: 320, h: 520, text: '/p', explorer: {} }];
    const h = await bootEditors(board, { respond: (action, payload) => (action === 'explorer-open' ? (payload.open ? { path: '/p' } : { locked: true }) : action === 'explorer-list' ? { folders: { '': { entries: [], more: 0 } }, git: null } : undefined) });
    const tree = () => vm.runInContext('itemViews.get(workspace.items[0].id).tree', h.context);
    assert.equal(h.calls.some(call => call.action === 'explorer-list'), false);
    tree().message.children[2].children[0].dispatch('click');
    for (let i = 0; i < 12; i++) await flush();
    assert.equal(tree().message.hidden, true);
    assert.equal(h.calls.filter(call => call.action === 'explorer-list').length, 1);
});

test('a folder card joins a terminal as a split, and leaves it again', async () => {
    const board = createWorkspace(), card = createCard({ x: 0, y: 0, w: 660, h: 430 }); board.cards.push(card);
    const folder = { id: randomUUID(), type: 'note', x: 900, y: 0, w: 320, h: 520, text: '/p', explorer: {} };
    board.items = [folder];
    const h = await bootEditors(board, { respond: action => (action === 'explorer-open' ? { path: '/p' } : action === 'explorer-list' ? { folders: { '': { entries: [], more: 0 } }, git: null } : undefined) });
    h.context.ids = [card.id, folder.id];
    assert.equal(vm.runInContext('bundleTerminal(ids[1], ids[0], "center")', h.context), false, 'a folder card has no tabs');
    assert.equal(vm.runInContext('bundleTerminal(ids[1], ids[0], "left")', h.context), true);
    assert.deepEqual(json(h.context, '[workspace.items[0].w, workspace.cards[0].w]'), [980, 980], 'both keep the bundle rectangle');
    assert.equal(vm.runInContext('itemViews.get(ids[1]).element.classList.contains("bundled")', h.context), true);
    assert.ok(vm.runInContext('parseFloat(itemViews.get(ids[1]).element.style.width) < parseFloat(sessions.get(ids[0]).element.style.width)', h.context), 'each shows in its pane');
    const saved = json(h.context, 'workspaceSnapshot()');
    assert.equal(saved.canvases[0].bundles, undefined, 'versions without folder bundles see none to reject');
    assert.equal(saved.canvases[0].folderBundles.length, 1);
    const reopened = await bootEditors(saved);
    assert.equal(json(reopened.context, 'bundlesOf()').length, 1);
    // Closing the folder ends the bundle, and undo brings both back together.
    vm.runInContext('recordHistory(); removeItems([ids[1]])', h.context);
    assert.equal(json(h.context, 'bundlesOf()').length, 0);
    vm.runInContext('undo()', h.context);
    assert.equal(json(h.context, 'bundlesOf()').length, 1);
    vm.runInContext('unbundleTerminal(ids[1], { x: 2000, y: 100 })', h.context);
    assert.equal(json(h.context, 'bundlesOf()').length, 0);
    assert.ok(json(h.context, 'workspace.items[0].w') < 500, 'it leaves at the size of its pane');
});
