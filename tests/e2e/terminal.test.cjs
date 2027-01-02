const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { launch, until, hasOutputLine, sendInput, click, key, screenshot, root } = require('./harness.cjs');
const { withSavedClipboard, fixtureScene, cellPoint, placeSelectionFixture, writeTerminal, clipboardRead, clipboardWrite, input, startTerminal } = require('./support.cjs');
const windows = { skip: process.platform !== 'win32', timeout: 180000 };
const normalize = text => text.replace(/\r\n/g, '\n');
const expectedSelection = (lines, from, to) => from.row === to.row ? lines[from.row].slice(from.col, to.col + 1)
    : [lines[from.row].slice(from.col), ...lines.slice(from.row + 1, to.row), lines[to.row].slice(0, to.col + 1)].join('\n');

for (const scale of [1, 1.25, 1.5]) {
test(`native terminal selection, copying, SGR reports and scrolling (display scale ${scale})`, windows, async t => {
    await withSavedClipboard(async () => {
        const h = await launch({ clean: true, scale }); t.after(() => h.dispose());
        const cards = await fixtureScene(h.page, [{ title: 'Selection terminal', x: 0, y: 0 }, { title: 'Wide terminal', x: 1400, y: 900 }]);
        await h.page.evaluate(() => { if (minimapVisible) document.querySelector('#minimap-toggle').click(); });
        assert.equal(await h.page.locator('#minimap').isHidden(), true, 'The selection fixture needs unobstructed text; minimap navigation has its own native case');
        await h.page.evaluate(id => { const card = workspace.cards.find(card => card.id === id); card.w = 1000; card.h = 600; renderGeometry(card); }, cards[1].id);
        const alphabet = 'abcdefghijklmnopqrstuvwxyz0123456789ABCDEFGHIJ';
        const lines = Array.from({ length: 12 }, (_, row) => `row${String(row).padStart(2, '0')} ${alphabet.slice(row % 5)} |${row}`);
        for (const card of cards) await writeTerminal(h.page, card.id, lines.join('\r\n'));
        const cases = [
            { index: 0, z: 1, x: 140, y: 80 }, { index: 0, z: .65, x: 420, y: 230 },
            { index: 1, z: .8, x: 160, y: 60 }, { index: 1, z: 1.5, x: 120, y: 40 },
            { index: 0, z: .45, x: 700, y: 400 }, { index: 1, focus: true }
        ];
        const selections = [
            { from: { col: 3, row: 2 }, to: { col: 17, row: 2 } },
            { from: { col: 20, row: 1 }, to: { col: 9, row: 6 } },
            { from: { col: 0, row: 0 }, to: { col: 36, row: 10 } }
        ];
        for (const current of cases) {
            const card = cards[current.index];
            const fitted = await placeSelectionFixture(h.page, card.id, current);
            for (const { from, to } of selections) {
                for (const backward of [false, true]) {
                    let a = await cellPoint(h.page, card.id, from.col, from.row, .25);
                    let b = await cellPoint(h.page, card.id, to.col, to.row, .75);
                    if (backward) [a, b] = [b, a];
                    assert.ok(a.visible && b.visible, JSON.stringify({ current, fitted, a, b }));
                    await sendInput(h.page, async () => {
                        await h.page.mouse.move(a.x, a.y); await h.page.mouse.down();
                        await h.page.mouse.move(b.x, b.y, { steps: 4 }); await h.page.mouse.up();
                    }, { point: b });
                    const expected = expectedSelection(lines, from, to);
                    await until(async () => normalize(await h.page.evaluate(id => sessions.get(id).terminal.getSelection(), card.id)) === expected,
                        `Pointer selection mismatch: ${JSON.stringify({ current, from, to, backward })}`);
                }
            }
            await h.page.evaluate(id => sessions.get(id).terminal.focus(), card.id);
            await key(h.page, 'Control+Shift+c');
            await until(async () => await clipboardRead(h.page) === expectedSelection(lines, selections[2].from, selections[2].to), 'Native selection copy failed.');
            await h.page.evaluate(id => {
                window.__reports = []; window.__reportListener = sessions.get(id).terminal.onData(data => window.__reports.push(data));
            }, card.id);
            await writeTerminal(h.page, card.id, '\x1b[?1000h\x1b[?1006h');
            const point = await cellPoint(h.page, card.id, 30, 7);
            await click(h.page, point);
            await until(async () => (await h.page.evaluate(() => window.__reports)).length >= 2, 'SGR mouse report was not delivered.');
            assert.equal((await h.page.evaluate(() => window.__reports))[0], '\x1b[<0;31;8M');
            await h.page.evaluate(() => window.__reportListener.dispose());
            await writeTerminal(h.page, card.id, '\x1b[?1006l\x1b[?1000l');
        }
        await h.page.evaluate(() => { setFocus(null); workspace.camera = { x: 300, y: 150, z: .65 }; renderCamera(); });
        await writeTerminal(h.page, cards[0].id, Array.from({ length: 80 }, (_, i) => '\r\nscroll ' + i).join(''));
        const bottom = await h.page.evaluate(id => sessions.get(id).terminal.buffer.active.viewportY, cards[0].id);
        assert.ok(bottom > 0);
        const wheel = await cellPoint(h.page, cards[0].id, 20, 5);
        await h.page.mouse.move(wheel.x, wheel.y); await h.page.mouse.wheel(0, -240);
        await until(async () => (await h.page.evaluate(id => sessions.get(id).terminal.buffer.active.viewportY, cards[0].id)) < bottom, 'Wheel did not scroll terminal scrollback.');
        // Over a terminal that is not selected, Ctrl+wheel zooms the canvas rather than that terminal's text.
        const anchor = cards[1];
        await h.page.evaluate(({ card, other }) => { select(other); workspace.camera = { x: 200 - card.x * .65, y: 100 - card.y * .65, z: .65 }; renderCamera(); }, { card: anchor, other: cards[0].id });
        const point = await cellPoint(h.page, anchor.id, 40, 9);
        assert.ok(point.visible);
        const worldPoint = () => h.page.evaluate(point => {
            const r = viewport.getBoundingClientRect(), c = workspace.camera;
            return { x: (point.x - r.left - c.x) / c.z, y: (point.y - r.top - c.y) / c.z };
        }, point);
        const before = await worldPoint();
        await h.page.mouse.move(point.x, point.y); await h.page.keyboard.down('Control');
        try { await h.page.mouse.wheel(0, -120); } finally { await h.page.keyboard.up('Control'); }
        await until(async () => (await h.page.evaluate(() => workspace.camera.z)) !== .65, 'Ctrl+wheel did not zoom the canvas.');
        const after = await worldPoint();
        assert.ok(Math.abs(before.x - after.x) < 1 && Math.abs(before.y - after.y) < 1, 'Canvas zoom must stay anchored at the native pointer.');
        assert.equal(await h.page.evaluate(id => sessions.get(id).terminal.options.fontSize, anchor.id), 12);
        await screenshot(h.page, `terminal-selection-${scale}`);
    });
});
}

test('native Ctrl+wheel and Ctrl+0 scale terminal text, resize the real PTY, and save the size', windows, async t => {
    const h = await launch({ clean: true }); t.after(() => h.dispose());
    const card = await h.page.evaluate(async () => {
        loadWorkspace((await invoke('new')).workspace);
        const { card } = await invoke('create-card', { title: 'Text size', x: 20, y: 20 });
        workspace.cards.push(card); mount(card); renderCamera(); select(card.id);
        await start(card);
        return card;
    });
    await until(async () => !(await h.page.evaluate(card => invoke('duplicate-directory', card), card)).warning, 'Integrated PowerShell did not reach an idle prompt.');
    const grid = () => h.page.evaluate(id => {
        const terminal = sessions.get(id).terminal;
        return { saved: workspace.cards[0].fontSize ?? null, font: terminal.options.fontSize, cols: terminal.cols, z: workspace.camera.z };
    }, card.id);
    // PowerShell's own window width proves the refitted grid reached ConPTY.
    let probes = 0;
    const shellWidth = async () => {
        const marker = `WIDTH_${++probes}_`;
        await input(h.page, card.id, `Write-Output ("${marker}" + $Host.UI.RawUI.WindowSize.Width)\r`);
        const match = await until(async () => (await h.output(card.id)).replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '').match(new RegExp(`${marker}(\\d+)`)),
            'PowerShell did not report its width.');
        return Number(match[1]);
    };
    const ctrlWheel = async (point, deltaY) => {
        await h.page.mouse.move(point.x, point.y); await h.page.keyboard.down('Control');
        try { await h.page.mouse.wheel(0, deltaY); } finally { await h.page.keyboard.up('Control'); }
    };
    const initial = await grid();
    assert.deepEqual([initial.saved, initial.font], [null, 12]);
    assert.equal(await shellWidth(), initial.cols);
    await ctrlWheel(await cellPoint(h.page, card.id, 10, 2), -200);
    await until(async () => (await grid()).font === 14, 'Ctrl+wheel did not scale the selected terminal.');
    const larger = await grid();
    assert.equal(larger.saved, 14);
    assert.ok(larger.cols < initial.cols, 'Larger text leaves fewer columns.');
    assert.equal(larger.z, initial.z, 'Scaling text must not zoom the canvas.');
    await until(async () => await shellWidth() === larger.cols, 'ConPTY did not receive the refitted width.');
    await screenshot(h.page, 'terminal-text-size');

    await h.page.evaluate(id => setFocus(id), card.id);
    await h.page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await ctrlWheel(await cellPoint(h.page, card.id, 10, 2), 100);
    await until(async () => (await grid()).font === 13, 'Ctrl+wheel did not scale the terminal in Focus mode.');
    await h.page.evaluate(id => sessions.get(id).terminal.focus(), card.id);
    await key(h.page, 'Control+0');
    await until(async () => (await grid()).font === 12, 'Ctrl+0 did not reset the text size.');
    const reset = await grid();
    assert.equal(reset.saved, null, 'The default size is left out of the card.');
    // Ctrl+0 must not also type a 0 ahead of the next command.
    await until(async () => await shellWidth() === reset.cols, 'ConPTY did not receive the reset width.');

    await ctrlWheel(await cellPoint(h.page, card.id, 10, 2), -600);
    await until(async () => (await grid()).font === 18, 'Ctrl+wheel did not scale the terminal to 18.');
    await h.page.evaluate(() => setFocus(null));
    const file = path.join(h.profile, 'workspace.terminalcanvas');
    await until(async () => JSON.parse(await fs.readFile(file, 'utf8').catch(() => 'null'))?.cards?.[0]?.fontSize === 18, 'The text size was not autosaved.');
});

test('Ctrl+X Ctrl+S and Ctrl+O reach the program in a terminal, on the canvas and in Focus', windows, async t => {
    // Claude Code sends a queued message at once on the chord, and shows its transcript on Ctrl+O.
    const h = await launch({ clean: true }); t.after(() => h.dispose());
    const [card] = await fixtureScene(h.page, [{ title: 'Chord fixture' }]);
    await h.page.evaluate(id => {
        const s = sessions.get(id); s.status = 'running'; window.__inputs = [];
        s.terminal.onData(data => window.__inputs.push(data));
    }, card.id);
    for (const focus of [false, true]) {
        await h.page.evaluate(({ id, focus }) => { setFocus(focus ? id : null); window.__inputs = []; sessions.get(id).terminal.focus(); }, { id: card.id, focus });
        for (const chord of ['Control+x', 'Control+s', 'Control+o']) await key(h.page, chord);
        assert.deepEqual(await h.page.evaluate(() => window.__inputs), ['\x18', '\x13', '\x0f']);
    }
    assert.deepEqual(h.errors, []);
});

test('native terminal clipboard shortcuts paste once, preserve native fields, and interrupt real processes', windows, async t => {
    await withSavedClipboard(async () => {
        const h = await launch({ clean: true }); t.after(() => h.dispose());
        const [card] = await fixtureScene(h.page, [{ title: 'Clipboard fixture' }]);
        await h.page.evaluate(id => {
            const s = sessions.get(id); s.status = 'running'; window.__inputs = [];
            s.terminal.onData(data => window.__inputs.push(data));
        }, card.id);
        for (const focus of [false, true]) {
            await h.page.evaluate(({ id, focus }) => { setFocus(focus ? id : null); const s = sessions.get(id); s.terminal.reset(); s.terminal.focus(); }, { id: card.id, focus });
            await writeTerminal(h.page, card.id, '\x1b[2J\x1b[HSelected terminal text\r\nSecond line');
            for (const chord of ['Control+c', 'Control+Shift+c']) {
                await clipboardWrite(h.page, 'old clipboard');
                await h.page.evaluate(id => { window.__inputs = []; const t = sessions.get(id).terminal; t.select(0, 0, 22); t.focus(); }, card.id);
                await key(h.page, chord);
                await until(async () => await clipboardRead(h.page) === 'Selected terminal text', 'Copy did not reach the OS clipboard.');
                assert.deepEqual(await h.page.evaluate(() => window.__inputs), []);
            }
            await h.page.evaluate(id => sessions.get(id).terminal.clearSelection(), card.id);
            await key(h.page, 'Control+Shift+c');
            assert.equal(await clipboardRead(h.page), 'Selected terminal text');
            assert.deepEqual(await h.page.evaluate(() => window.__inputs), []);
            await key(h.page, 'Control+c');
            assert.deepEqual(await h.page.evaluate(() => window.__inputs), ['\x03']);
            for (const bracketed of [false, true]) {
                await writeTerminal(h.page, card.id, `\x1b[?2004${bracketed ? 'h' : 'l'}`);
                for (const chord of ['Control+v', 'Control+Shift+v']) {
                    for (const selection of [false, true]) {
                        await clipboardWrite(h.page, 'first\r\nsecond\nthird');
                        await h.page.evaluate(({ id, selection }) => {
                            window.__inputs = []; const t = sessions.get(id).terminal;
                            if (selection) t.select(0, 0, 8); else t.clearSelection(); t.focus();
                        }, { id: card.id, selection });
                        await key(h.page, chord);
                        await until(async () => (await h.page.evaluate(() => window.__inputs)).length > 0, 'Native paste did not reach xterm.');
                        await new Promise(resolve => setTimeout(resolve, 100));
                        const expected = bracketed ? '\x1b[200~first\rsecond\rthird\x1b[201~' : 'first\rsecond\rthird';
                        assert.deepEqual(await h.page.evaluate(() => window.__inputs), [expected]);
                    }
                }
            }
            if (!focus) {
                // Far past the old 64,000-character limit and just under the 1 MB clipboard limit.
                const large = 'ไทย 🚀 '.repeat(149795) + 'end\nline';
                await clipboardWrite(h.page, large);
                await h.page.evaluate(id => { window.__inputs = []; const t = sessions.get(id).terminal; t.clearSelection(); t.focus(); }, card.id);
                await key(h.page, 'Control+v');
                await until(async () => (await h.page.evaluate(() => window.__inputs)).length > 0, 'Large native paste did not reach xterm.');
                await new Promise(resolve => setTimeout(resolve, 100));
                assert.deepEqual(await h.page.evaluate(() => window.__inputs), ['\x1b[200~' + large.replace('\n', '\r') + '\x1b[201~']);
            }
            // Focus mode hides the sidebar. Reach its search through the keyboard before testing
            // native field editing, so a failed focus() on a hidden input cannot leave keys in xterm.
            await key(h.page, 'Control+Shift+e');
            await key(h.page, '/');
            assert.equal(await h.page.locator('#search').isVisible(), true);
            assert.equal(await h.page.locator('#search').evaluate(field => document.activeElement === field), true);
            assert.equal(await h.page.evaluate(() => !!focused), focus, 'Search preserves the terminal view');
            await h.page.evaluate(() => { const field = document.querySelector('#search'); field.value = 'outside terminal'; field.select(); window.__inputs = []; });
            await key(h.page, 'Control+c');
            await until(async () => await clipboardRead(h.page) === 'outside terminal', 'Native text-field copy failed.');
            await clipboardWrite(h.page, 'native paste'); await key(h.page, 'Control+v');
            assert.equal(await h.page.locator('#search').inputValue(), 'native paste');
            assert.deepEqual(await h.page.evaluate(() => window.__inputs), []);
        }
        await h.page.evaluate(async () => loadWorkspace((await invoke('new')).workspace));
        for (const focus of [false, true]) {
            const real = await startTerminal(h.page, { title: 'Real interruption' });
            await until(async () => !(await h.page.evaluate(card => invoke('duplicate-directory', card), real)).warning, 'Shell was not ready.');
            await h.page.evaluate(({ id, focus }) => { setFocus(focus ? id : null); sessions.get(id).terminal.focus(); }, { id: real.id, focus });
            const marker = `BLOCKING_${focus}`;
            await input(h.page, real.id, `Write-Output '${marker}'; Start-Sleep -Seconds 30\r`);
            await until(async () => hasOutputLine(await h.output(real.id), marker), 'Blocking command did not start.');
            await key(h.page, 'Control+c');
            // Keyup confirms browser dispatch, not completion of PowerShell's
            // asynchronous pipeline cancellation. Its prompt must return before
            // the next command can avoid being discarded with interrupted input.
            try {
                await until(async () => !(await h.page.evaluate(card => invoke('duplicate-directory', card), real)).warning,
                    'The native interrupt did not return PowerShell to its prompt.', 10000);
            } catch (error) {
                throw new Error(`${error.message}\n${(await h.output(real.id)).slice(-3000)}`, { cause: error });
            }
            await input(h.page, real.id, `Write-Output 'RESUMED_${focus}'\r`);
            await until(async () => hasOutputLine(await h.output(real.id), `RESUMED_${focus}`), 'Shell did not resume after a native interrupt.');
            await h.page.evaluate(id => invoke('stop', { id }), real.id);
        }
        await screenshot(h.page, 'clipboard');
    });
});

test('native hyperlink clicks use the validated OS boundary and browser accelerators stay disabled', windows, async t => {
    const h = await launch({ clean: true }); t.after(() => h.dispose());
    const [card] = await fixtureScene(h.page, [{ title: 'Hyperlinks' }]);
    await h.page.evaluate(() => { window.__confirmations = 0; window.confirm = () => { window.__confirmations++; return false; }; });
    await writeTerminal(h.page, card.id, '\x1b]8;;https://github.com/yutigi/TerminalCanvas\x07GitHub\x1b]8;;\x07\r\n\x1b]8;;file:///C:/Windows/notepad.exe\x07Unsafe\x1b]8;;\x07');
    assert.deepEqual((await h.state()).links, []);
    for (const row of [0, 1]) {
        const point = await cellPoint(h.page, card.id, 2, row);
        await h.page.mouse.move(point.x, point.y); await new Promise(resolve => setTimeout(resolve, 150));
        assert.equal((await h.state()).links.length, row);
        await click(h.page, point);
        if (row === 0) await until(async () => (await h.state()).links.length === 1, 'Hyperlink click did not reach the host.');
        else await new Promise(resolve => setTimeout(resolve, 150));
        assert.deepEqual((await h.state()).links, ['https://github.com/yutigi/TerminalCanvas']);
        assert.equal(await h.page.evaluate(() => window.__confirmations), 0);
    }
    // The file link opened an image preview with an error, which covers the next row.
    await key(h.page, 'Escape');
    await h.page.locator('#terminal-image-preview').waitFor({ state: 'hidden' });
    await writeTerminal(h.page, card.id, '\r\nSee https://example.com/plain.');
    const plain = await cellPoint(h.page, card.id, 8, 2);
    await h.page.mouse.move(plain.x, plain.y); await new Promise(resolve => setTimeout(resolve, 150));
    await click(h.page, plain);
    await until(async () => (await h.state()).links.length === 2, 'A click on a plain address did not reach the host.');
    assert.equal((await h.state()).links[1], 'https://example.com/plain');
    await h.page.evaluate(() => { window.__reloadSentinel = 'same-page'; viewport.focus(); });
    for (const chord of ['F5', 'Control+r', 'Control+f', 'Control+p']) {
        await key(h.page, chord);
        await new Promise(resolve => setTimeout(resolve, 150));
        assert.equal(await h.page.evaluate(() => window.__reloadSentinel), 'same-page', `${chord} must not reload or replace the app.`);
        assert.equal(await h.page.evaluate(() => document.hasFocus()), true);
    }
    await screenshot(h.page, 'links');
});

test('terminal images show thumbnails, and media opens on click inside the native canvas and Focus view', windows, async t => {
    const h = await launch({ clean: true }); t.after(() => h.dispose());
    const folder = await fs.mkdtemp(path.join(root, '.cache', 'terminal-image-'));
    t.after(() => fs.rm(folder, { recursive: true, force: true }));
    const filename = 'session chart.png';
    const image = path.join(folder, filename);
    // The relocated test kit has no src folder to take an image from.
    await h.page.screenshot({ path: image });
    await fs.copyFile(path.join(__dirname, 'fixtures', 'terminal-preview.webm'), path.join(folder, 'sample.webm'));
    const card = await startTerminal(h.page, { title: 'Session images', cwd: folder, x: 0, y: 0 });
    await until(async () => !(await h.page.evaluate(card => invoke('duplicate-directory', card), card)).warning,
        'The source terminal did not become idle.');
    const claude = `\x1b]8;;${pathToFileURL(image).href}\x07[Image #1]\x1b]8;;\x07`;
    const sample = `${claude}\r\nSaved \`${filename}\`\r\nmissing.png\r\nsample.webm`;
    // Entering Focus resizes the running shell, and ConPTY then repaints its own screen over text that
    // only xterm has. Write the sample again until it stays.
    const showSample = () => until(async () => {
        await writeTerminal(h.page, card.id, `\x1bc${sample}`);
        await new Promise(resolve => setTimeout(resolve, 300));
        return h.page.evaluate(({ id, expected }) => {
            const buffer = sessions.get(id).terminal.buffer.active;
            return buffer.baseY === 0 && expected.every((text, row) => buffer.getLine(row).translateToString(true) === text);
        }, { id: card.id, expected: ['[Image #1]', `Saved \`${filename}\``, 'missing.png', 'sample.webm'] });
    }, 'The sample output did not stay in the terminal.');

    const preview = h.page.locator('#terminal-image-preview');
    const dialog = h.page.locator('#terminal-image-dialog');
    const rendered = h.page.locator('#terminal-image');
    for (const [row, focus, col] of [[0, false, 3], [1, true, 10], [2, true, 3]]) {
        await placeSelectionFixture(h.page, card.id, { focus, x: 145, y: 65, z: .8 });
        await showSample();
        const shortcut = h.page.getByRole('button', { name: `Preview ${filename}`, exact: true });
        await shortcut.waitFor({ state: 'visible' });
        const thumbnail = shortcut.locator('canvas');
        await thumbnail.waitFor({ state: 'visible' });
        assert.ok(await thumbnail.evaluate(el => el.clientHeight > 0 && el.width > 1 && el.getContext('2d').getImageData(el.width / 2, el.height / 2, 1, 1).data[3] === 255));
        for (const name of ['missing.png', 'sample.webm']) {
            assert.equal(await h.page.getByRole('button', { name: `Preview ${name}`, exact: true }).locator('canvas').count(), 0);
        }
        assert.equal(await preview.isVisible(), false);
        assert.equal(await rendered.getAttribute('src'), null);
        assert.deepEqual((await h.state()).links, []);
        const point = await cellPoint(h.page, card.id, col, row);
        assert.ok(point.visible);
        await h.page.mouse.move(point.x, point.y); await new Promise(resolve => setTimeout(resolve, 150));
        await click(h.page, point);
        await preview.waitFor({ state: 'visible' });
        assert.ok(await preview.evaluate((el, id) => el.closest('.terminal-card').dataset.id === id, card.id));
        if (row === 2) {
            await h.page.getByText('Image file not found.', { exact: true }).waitFor();
            assert.equal(await rendered.isVisible(), false);
        } else {
            await rendered.waitFor({ state: 'visible' });
            assert.ok(await rendered.evaluate(img => img.naturalWidth > 0));
            if (focus) {
                await screenshot(h.page, 'terminal-image-focus');
                await h.page.getByRole('button', { name: 'Enlarge image' }).click();
                await dialog.waitFor({ state: 'visible' });
            }
        }
        await key(h.page, 'Escape');
        await preview.waitFor({ state: 'hidden' });
        await dialog.waitFor({ state: 'hidden' });
        await h.page.waitForFunction(id => sessions.get(id).terminal.element.contains(document.activeElement), card.id);
    }
    await h.page.getByRole('button', { name: `Preview ${filename}`, exact: true }).click();
    await dialog.waitFor({ state: 'visible' });
    assert.ok(await rendered.evaluate(img => img.naturalWidth > 0));
    await key(h.page, 'Escape');
    await dialog.waitFor({ state: 'hidden' });
    await h.page.getByRole('button', { name: 'Preview sample.webm', exact: true }).click();
    await h.page.waitForFunction(() => {
        const video = document.querySelector('#terminal-image-dialog video');
        return video?.readyState >= HTMLMediaElement.HAVE_METADATA && video.videoWidth === 16;
    });
    assert.match(await dialog.locator('video').getAttribute('src'), /^\/terminal-preview-video\//);
    await key(h.page, 'Escape');
    await dialog.waitFor({ state: 'hidden' });

    // Codex prints only a label over the link. Send one from a real program, through ConPTY.
    await input(h.page, card.id, `Clear-Host; $e = [char]27; "$e]8;;${pathToFileURL(image).href}$e\\Generated image$e]8;;$e\\"\r`);
    await until(() => h.page.evaluate(id => {
        const { terminal } = sessions.get(id), buffer = terminal.buffer.active;
        return Array.from({ length: terminal.rows }, (_, row) => buffer.getLine(buffer.viewportY + row)?.translateToString(true)).includes('Generated image');
    }, card.id), 'The linked label was not printed.');
    await h.page.waitForFunction(uri => {
        const tiles = [...document.querySelectorAll('.terminal-gallery-item')];
        return tiles.length === 1 && tiles[0].title === uri && tiles[0].querySelector('canvas')?.clientHeight > 0;
    }, pathToFileURL(image).href);
    await screenshot(h.page, 'terminal-image-linked-label');
    await h.page.evaluate(() => { $('#preview-thumbnails').checked = false; $('#preview-thumbnails').onchange(); });
    await h.page.waitForFunction(() => document.querySelector('.terminal-gallery-item') && !document.querySelector('.terminal-gallery-item canvas'));
    await input(h.page, card.id, "Write-Output 'IMAGE_PREVIEW_ALIVE'\r");
    await until(async () => hasOutputLine(await h.output(card.id), 'IMAGE_PREVIEW_ALIVE'), 'The source terminal stopped accepting input.');
});
