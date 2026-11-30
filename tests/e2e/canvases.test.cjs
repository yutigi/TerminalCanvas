const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { launch, until, key, screenshot, root, psQuote, hasOutputLine } = require('./harness.cjs');
const { startTerminal, input } = require('./support.cjs');
const windows = { skip: process.platform !== 'win32', timeout: 180000 };

test('native canvas tabs split and resize live boards while terminal tabs retain shell output', windows, async t => {
    const h = await launch({ clean: true }); t.after(() => h.dispose());
    const first = await startTerminal(h.page, { title: 'Build shell', cwd: root });
    const second = await startTerminal(h.page, { title: 'Test shell', cwd: root });
    const canvas = await h.page.evaluate(([first, second]) => {
        select(first); select(second, { additive: true });
        return activeCanvas.id;
    }, [first.id, second.id]);
    await h.page.getByRole('button', { name: 'Stack tabs' }).click();
    const dockTabs = h.page.getByRole('tablist', { name: 'Pinned terminal tabs' });
    assert.equal(await dockTabs.getByRole('tab').count(), 2);
    assert.equal(await h.page.locator(`.terminal-card[data-id="${first.id}"]`).isVisible(), false);
    await input(h.page, first.id, "[Console]::WriteLine('STACK_TAB_OUTPUT')\r");
    await until(async () => hasOutputLine(await h.output(first.id), 'STACK_TAB_OUTPUT'), 'The hidden terminal tab stopped receiving output.');
    await dockTabs.getByRole('tab', { name: /Build shell/ }).click();
    assert.equal(await h.page.locator(`.terminal-card[data-id="${first.id}"]`).isVisible(), true);
    const buildCard = h.page.locator(`.terminal-card[data-id="${first.id}"]`);
    const testCard = h.page.locator(`.terminal-card[data-id="${second.id}"]`);
    const target = await buildCard.boundingBox();
    await dockTabs.getByRole('tab', { name: /Build shell/ }).dragTo(buildCard, {
        targetPosition: { x: Math.floor(target.width / 2), y: Math.floor(target.height - 10) }
    });
    assert.equal(await dockTabs.count(), 0);
    assert.equal(await testCard.isVisible(), true);
    assert.ok((await buildCard.boundingBox()).y > (await testCard.boundingBox()).y);
    assert.equal((await h.state()).host.running, 2);
    await h.page.evaluate(([first, second]) => setSelection([first, second]), [second.id, first.id]);
    await h.page.getByRole('button', { name: 'Stack tabs' }).click();
    await h.page.locator('#canvas-tab-add').click();
    const third = await startTerminal(h.page, { title: 'Review shell', cwd: root });
    await h.page.getByRole('button', { name: 'Arrange canvas panes' }).click();
    await h.page.locator('#canvas-tile-target').selectOption(canvas);
    await h.page.getByRole('button', { name: 'Split right' }).click();
    const pane = h.page.locator('#canvas-stage .canvas-preview');
    const divider = h.page.getByRole('separator', { name: 'Resize canvas panes' });
    const before = (await pane.boundingBox()).width;
    await divider.press('ArrowLeft');
    assert.ok((await pane.boundingBox()).width > before);
    await until(async () => await h.page.locator(`.terminal-card[data-id="${first.id}"]`).isVisible(), 'Pinned tab was not visible in its tiled canvas.');
    const cameras = await h.page.evaluate(() => canvasStates.map(canvas => ({ ...canvas.board.camera })));
    const right = await pane.locator('.viewport').boundingBox();
    const start = { x: Math.round(right.x + right.width * .65), y: Math.round(right.y + right.height * .4) };
    await h.page.mouse.move(start.x, start.y);
    await h.page.mouse.down();
    await h.page.mouse.move(start.x + 40, start.y + 30, { steps: 4 });
    await h.page.mouse.up();
    assert.equal(await h.page.evaluate(() => activeCanvas.id), canvas);
    assert.deepEqual(await h.page.evaluate(() => canvasStates.map(canvas => canvas.board.camera)),
        [{ ...cameras[0], x: cameras[0].x + 40, y: cameras[0].y + 30 }, cameras[1]]);
    assert.equal(await h.page.locator(`.terminal-card[data-id="${third.id}"]`).isVisible(), true);
    await h.page.evaluate(() => invoke('autosave', workspace));
    assert.equal((await h.state()).host.running, 3);
    assert.deepEqual(h.errors, []);
    await screenshot(h.page, 'canvas-and-terminal-tabs');

    const tabs = h.page.getByRole('tablist', { name: 'Canvases', exact: true });
    const preview = await pane.boundingBox();
    await tabs.getByRole('tab', { name: /Canvas 1/ }).dragTo(pane, {
        targetPosition: { x: Math.floor(preview.width / 2), y: Math.floor(preview.height - 10) }
    });
    assert.equal(await h.page.evaluate(() => workspaceSnapshot().canvasLayout.orientation), 'column');
    await h.page.getByRole('button', { name: 'Arrange canvas panes' }).click();
    await h.page.getByRole('button', { name: 'Hide active pane' }).click();
    assert.equal(await pane.count(), 0);
    assert.equal(await h.page.evaluate(() => workspaceSnapshot().canvasLayout), undefined);
    assert.equal((await h.state()).host.running, 3);
});

test('native background canvases retain processes, backpressure, output, cwd and viewport; deletion stops only their processes', windows, async t => {
    const h = await launch({ clean: true }); t.after(() => h.dispose());
    const first = await startTerminal(h.page, { title: 'Background output', cwd: root });
    const firstCanvas = await h.page.evaluate(() => {
        workspace.camera = { x: 83, y: -51, z: .8 }; select(workspace.cards[0].id);
        globalThis.originalTerminal = sessions.get(workspace.cards[0].id).terminal;
        return activeCanvas.id;
    });
    const pid = (await h.state()).host.terminals.find(card => card.id === first.id).pid;
    await key(h.page, 'Control+Shift+k');
    const secondCanvas = await h.page.evaluate(() => activeCanvas.id);
    assert.notEqual(firstCanvas, secondCanvas);
    const second = await startTerminal(h.page, { title: 'Foreground shell', cwd: root });
    await h.page.selectOption('#workspace-theme', 'paper');
    await h.page.evaluate(id => { select(id); setTerminalTheme('current'); }, second.id);
    assert.deepEqual(await h.page.evaluate(() => [...sessions.values()].map(s => s.terminal.options.theme.background)), ['#faf7f0', '#15191f']);
    await until(async () => (await h.state()).host.terminals.every(card => card.cwd), 'Shell folders did not become available.');
    // More than the 256,000-unit high-water mark; fewer than 5,000 visual lines of scrollback.
    // The relocated test kit includes tests, but does not ship the renderer's src directory.
    const backgroundCwd = path.join(root, 'tests');
    await input(h.page, first.id, `Set-Location -LiteralPath ${psQuote(backgroundCwd)}; for ($i=0; $i -lt 600; $i++) { [Console]::WriteLine(('BG{0:D4}:' -f $i) + ('x' * 480)) }; [Console]::WriteLine('BACKGROUND_OUTPUT_COMPLETE')\r`);
    try {
        await until(async () => hasOutputLine(await h.output(first.id), 'BACKGROUND_OUTPUT_COMPLETE'), 'Hidden output stalled under backpressure.', 30000);
    } catch (error) {
        t.diagnostic(JSON.stringify((await h.state()).host.terminals));
        t.diagnostic((await h.output(first.id)).slice(-2500));
        throw error;
    }
    await until(async () => (await h.state()).host.terminals.find(card => card.id === first.id).cwd === backgroundCwd, 'Hidden cwd polling stopped.');
    await until(async () => await h.page.evaluate(id => sessions.get(id).terminal._core._renderService._isPaused, first.id), 'Hidden xterm painting did not pause.');
    const state = await h.state();
    assert.equal(state.host.running, 2);
    assert.equal(state.host.terminals.find(card => card.id === first.id).pid, pid);
    assert.match(await h.page.locator('#canvas-list').textContent(), /New output/);
    assert.equal(await h.page.locator('#canvas-activity').isVisible(), true);
    await screenshot(h.page, 'multiple-canvases-activity');
    await h.page.evaluate(() => { workspace.camera = { x: -17, y: 25, z: 1.2 }; });
    await h.page.selectOption('#canvas-list', firstCanvas);
    assert.deepEqual(await h.page.evaluate(() => workspace.camera), { x: 83, y: -51, z: .8 });
    assert.equal(await h.page.evaluate(() => sessions.get(workspace.cards[0].id).terminal === originalTerminal), true);
    assert.equal(await h.page.locator('#workspace-theme').inputValue(), 'paper');
    const output = await h.page.evaluate(id => {
        const buffer = sessions.get(id).terminal.buffer.active;
        return Array.from({ length: buffer.length }, (_, line) => buffer.getLine(line)?.translateToString(true) || '').join('\n');
    }, first.id);
    const compact = output.replace(/\n/g, '');
    for (let index = 0; index < 600; index++) assert.ok(compact.includes(`BG${String(index).padStart(4, '0')}:` + 'x'.repeat(480)), `Missing background line ${index}`);
    assert.ok(output.includes('BACKGROUND_OUTPUT_COMPLETE'));
    await until(async () => !await h.page.evaluate(id => sessions.get(id).terminal._core._renderService._isPaused, first.id), 'Shown xterm did not resume painting.');
    await screenshot(h.page, 'multiple-canvases');
    await h.page.locator('#canvas-delete').click();
    assert.match(await h.page.locator('#confirm-description').textContent(), /1 running terminal/);
    await h.page.locator('#confirm-cancel').click();
    assert.equal((await h.state()).host.running, 2);
    await h.page.locator('#canvas-delete').click(); await h.page.locator('#confirm-ok').click();
    await until(async () => (await h.state()).host.running === 1, 'Deleting a live canvas did not stop its process.');
    assert.equal(await h.page.evaluate(() => activeCanvas.id), secondCanvas);
    assert.deepEqual(await h.page.evaluate(() => workspace.camera), { x: -17, y: 25, z: 1.2 });
    assert.equal((await h.state()).host.terminals.find(card => card.id === second.id).running, true);
    assert.equal(await h.page.evaluate(() => sessions.size), 1);
});

test('native recovery restores every canvas, last active canvas, order, items and focus with stopped terminals', windows, async () => {
    const h = await launch({ clean: true });
    let saved;
    try {
        const first = await startTerminal(h.page, { title: 'Remembered first', cwd: root });
        await h.page.evaluate(id => {
            select(id); setTerminalTheme('paper'); setTerminalTheme('midnight', true);
            workspace.camera = { x: 11, y: 22, z: .65 }; setFocus(id);
            createCanvas('Project two');
            addItem(makeItem('note', { x: 50, y: 60, w: 200, h: 200 }));
            workspace.items[0].text = 'Persist every canvas';
            workspace.camera = { x: -90, y: 70, z: 1.25 }; reorderCanvas(-1);
        }, first.id);
        await startTerminal(h.page, { title: 'Remembered second', cwd: root });
        saved = await h.page.evaluate(async () => { await invoke('autosave', workspace); return workspaceSnapshot(); });
    } finally { await h.dispose(); }
    const reopened = await launch();
    try {
        const restored = await reopened.page.evaluate(() => workspaceSnapshot());
        assert.deepEqual(restored, saved);
        assert.equal((await reopened.state()).host.running, 0);
        assert.equal(await reopened.page.evaluate(() => sessions.size), 2);
        assert.equal(await reopened.page.locator('#workspace-theme').inputValue(), 'midnight');
        assert.deepEqual(await reopened.page.evaluate(() => [...sessions.values()].map(s => s.terminal.options.theme.background)).then(backgrounds => backgrounds.sort()), ['#101827', '#faf7f0']);
        await reopened.page.selectOption('#canvas-list', saved.canvases[1].id);
        assert.equal(await reopened.page.evaluate(() => focused), saved.canvases[1].focused);
        assert.deepEqual(await reopened.page.evaluate(() => workspace.camera), saved.canvases[1].camera);
        assert.equal(await reopened.page.locator('#sidebar').isVisible(), false, 'Restoring a focused canvas also restores its automatic sidebar hiding.');
    } finally { await reopened.dispose(); }
});
