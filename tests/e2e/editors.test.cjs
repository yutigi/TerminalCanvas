/* Editor cards in real WebView2, on temporary files only. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { launch, until, click, key, ensureFocus, screenshot } = require('./harness.cjs');
const { choose, startTerminal, withSavedClipboard, clipboardRead } = require('./support.cjs');
const windows = { skip: process.platform !== 'win32', timeout: 120000 };

async function folder(t) {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'tc editor ไฟล์ '));
    t.after(() => fs.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
    return dir;
}
async function start(t, options) {
    const h = await launch({ clean: true, ...options });
    let stopped = false;
    const stop = async () => { if (!stopped) { stopped = true; await h.dispose(); } };
    t.after(stop);
    await h.page.evaluate(() => {
        window.__violations = [];
        document.addEventListener('securitypolicyviolation', event => __violations.push(`${event.violatedDirective} ${event.blockedURI}`));
        minimapVisible = false; renderMinimap();
    });
    return { ...h, stop };
}
const fresh = page => page.evaluate(async () => { loadWorkspace((await invoke('new')).workspace); });
const opened = (page, id) => until(() => page.evaluate(id => { const item = id ? findItem(id) : workspace.items.at(-1); return editorFiles.get(item?.id)?.code && item.id; }, id), 'The file did not open.');
// Opens a file through the toolbar and the (queued) file dialog, and returns its card's ID.
async function open(page, file) {
    const count = await page.evaluate(() => workspace.items.length);
    await choose(page, file);
    await page.evaluate(() => $('#file-tool').click());
    await until(() => page.evaluate(count => workspace.items.length > count, count), 'No card was added.');
    return opened(page);
}
// Brings a card to a fixed place on screen at one zoom.
const show = (page, id, z = 1) => page.evaluate(({ id, z }) => {
    const item = findItem(id);
    workspace.camera = { x: 90 - item.x * z, y: 70 - item.y * z, z }; renderCamera();
    return new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(resolve, 60))));
}, { id, z });
const text = (page, id) => page.evaluate(id => editorFiles.get(id).code.content().text, id);
const title = (page, id) => page.evaluate(id => itemViews.get(id).file.name.textContent, id);
const notice = (page, id) => page.evaluate(id => { const { notice } = itemViews.get(id).file; return notice.hidden ? null : notice.firstChild.textContent; }, id);
const press = (page, id, label) => page.evaluate(({ id, label }) => [...itemViews.get(id).element.querySelectorAll('button')].find(button => button.textContent === label || button.title.startsWith(label)).click(), { id, label });
const answer = async (page, button) => { await until(() => page.evaluate(() => $('#confirm-dialog').open), 'The app did not ask first.'); await page.evaluate(button => $(`#confirm-${button}`).click(), button); };
// Where the browser draws the character at `line` and `column`, and its position in the text.
const character = (page, id, line, column) => page.evaluate(({ id, line, column }) => {
    const view = window.CodeMirrorModules('@codemirror/view').EditorView.findFromDOM(editorFiles.get(id).code.dom);
    const position = view.state.doc.line(line).from + column - 1, { node, offset } = view.domAtPos(position);
    const range = document.createRange(); range.setStart(node, offset); range.setEnd(node, offset + 1);
    const { left, top, width, height } = range.getBoundingClientRect();
    return { position, left, x: left + width * .25, y: top + height / 2 };
}, { id, line, column });
const caret = (page, id) => page.evaluate(id => {
    const view = window.CodeMirrorModules('@codemirror/view').EditorView.findFromDOM(editorFiles.get(id).code.dom);
    const { left, top, height } = view.dom.querySelector('.cm-cursor-primary')?.getBoundingClientRect() || {};
    const { from, to, head } = view.state.selection.main;
    return { from, to, head, left, y: top + height / 2, selected: view.state.sliceDoc(from, to) };
}, id);

test('files open, save with Ctrl+S, and keep their encoding and every line ending', windows, async t => {
    const dir = await folder(t), h = await start(t), { page } = h;
    const utf16 = value => Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(value, 'utf16le')]);
    const files = [
        ['one two.js', Buffer.from('const a = 1;\r\nconst b = 2;\r\n'), Buffer.from('xconst a = 1;\r\nconst b = 2;\r\n'), 'UTF-8 · CRLF'],
        ['โค้ด 漢字.py', Buffer.from('print("สวัสดี")\n'), Buffer.from('xprint("สวัสดี")\n'), 'UTF-8 · LF'],
        ['bom.txt', Buffer.from('\ufeffone\r\ntwo\nthree\r\n'), Buffer.from('\ufeffxone\r\ntwo\nthree\r\n'), 'UTF-8 with BOM · Mixed'],
        ['utf16.ini', utf16('[a]\r\nb=ก\r\n'), utf16('x[a]\r\nb=ก\r\n'), 'UTF-16 LE · CRLF']
    ];
    await fresh(page);
    for (const [name, before, after, state] of files) {
        const file = path.join(dir, name);
        await fs.writeFile(file, before);
        const id = await open(page, file);
        assert.equal(await page.evaluate(id => itemViews.get(id).file.state.textContent, id), state);
        assert.equal(await title(page, id), name);
        await ensureFocus(page);
        await page.keyboard.type('x');
        assert.equal(await title(page, id), `${name} ●`);
        await key(page, 'Control+s');
        await until(async () => await title(page, id) === name, 'The file was not saved.');
        assert.deepEqual(await fs.readFile(file), after, name);
        // Splitting and joining lines keeps the other endings where they were.
        await page.keyboard.press('Enter'); await page.keyboard.press('Control+Shift+Home'); await page.keyboard.press('Delete');
        await key(page, 'Control+s');
        await until(async () => await title(page, id) === name && (await fs.readFile(file)).equals(before), `${name} did not return to its first bytes.`);
    }
    const saved = await page.evaluate(() => workspaceSnapshot().items);
    assert.deepEqual(Object.keys(saved[0]).sort(), ['editor', 'h', 'id', 'text', 'type', 'w', 'x', 'y'], 'the workspace holds no file contents');

    for (const [name, content, message] of [['binary.bin', Buffer.from([1, 0, 2, 0, 0]), /is not text/], ['large.log', Buffer.alloc(5 * 1024 * 1024 + 1, 97), /larger than 5 MB/], ['missing.txt', null, /was not found/]]) {
        const file = path.join(dir, name);
        if (content) await fs.writeFile(file, content);
        await choose(page, file); await page.evaluate(() => $('#file-tool').click());
        await until(() => page.evaluate(name => workspace.items.at(-1).text.endsWith(name) && editorFiles.get(workspace.items.at(-1).id).status === 'failed', name), `${name} was not refused.`);
        assert.match(await page.evaluate(() => itemViews.get(workspace.items.at(-1).id).file.message.textContent), message);
    }
    const locked = path.join(dir, 'locked.txt');
    await fs.writeFile(locked, 'fixed'); await fs.chmod(locked, 0o444);
    t.after(() => fs.chmod(locked, 0o666).catch(() => {}));
    const id = await open(page, locked);
    await ensureFocus(page); await page.keyboard.type('x');
    assert.equal(await text(page, id), 'fixed');
    assert.match(await notice(page, id), /read-only/);
    await fs.chmod(locked, 0o666);
    assert.deepEqual(await page.evaluate(() => __violations), []);
});

test('Focus shows an editor or folder card across the canvas area, and closing it returns', windows, async t => {
    const dir = await folder(t), file = path.join(dir, 'focus.txt'), { page } = await start(t);
    await fs.writeFile(file, 'focus me\n');
    await fresh(page);
    const id = await open(page, file);
    await page.evaluate(dir => showExplorer(dir, { point: { x: 3000, y: 300 } }), dir);
    const explorer = await page.evaluate(() => workspace.items.find(isExplorer).id);
    const filled = id => page.evaluate(id => {
        const box = itemViews.get(id).element.getBoundingClientRect(), area = viewport.getBoundingClientRect();
        const others = workspace.items.filter(item => item.id !== id).every(item => !itemViews.get(item.id).element.getClientRects().length);
        return focused === id && others && Math.abs(box.width - (area.width - 36)) <= 1 && Math.abs(box.height - (area.height - 80)) <= 1;
    }, id);
    for (const target of [id, explorer]) {
        const card = page.locator(`.canvas-item[data-id="${target}"]`);
        await show(page, target);
        await card.getByRole('button', { name: /^Focus (file|folder)$/ }).click();
        assert.ok(await filled(target), 'the card fills the canvas area');
        await card.getByRole('button', { name: 'Back to canvas' }).click();
        assert.equal(await page.evaluate(() => focused), null);
    }
    await show(page, id); await page.evaluate(id => select(id), id); await ensureFocus(page);
    await page.evaluate(id => enterEditor(findItem(id)), id);
    await key(page, 'Control+Shift+F');
    assert.ok(await filled(id), 'the shortcut works while typing in the file');
    await page.locator(`.canvas-item[data-id="${id}"]`).getByRole('button', { name: 'Close file' }).click();
    await until(() => page.evaluate(() => !focused && !viewport.classList.contains('focus-mode')), 'Closing the focused card kept Focus.');
    assert.deepEqual(await page.evaluate(() => __violations), []);
});

test('editor and folder cards pin beside the canvas and bundle with each other', windows, async t => {
    const dir = await folder(t), file = path.join(dir, 'dock.txt'), { page } = await start(t);
    await fs.writeFile(file, 'dock me\n');
    await fresh(page);
    const id = await open(page, file);
    await page.evaluate(dir => showExplorer(dir, { point: { x: 3000, y: 300 } }), dir);
    const explorer = await page.evaluate(() => workspace.items.find(isExplorer).id);
    for (const target of [id, explorer]) {
        const card = page.locator(`.canvas-item[data-id="${target}"]`);
        await show(page, target);
        await card.getByRole('button', { name: 'Pin beside the canvas' }).click();
        assert.ok(await page.evaluate(id => isPinned(id) && itemViews.get(id).element.parentElement.id === 'dock', target));
        assert.equal(await card.getByRole('button', { name: /^Focus/ }).count(), 0, 'a pinned card has no Focus button');
    }
    const snapshot = await page.evaluate(() => workspaceSnapshot().canvases[0]);
    assert.deepEqual(await page.evaluate(() => Geometry.dockTerminals(dock.layout).length), 2);
    assert.ok(snapshot.websiteDock);
    for (const target of [id, explorer]) {
        await page.locator(`.canvas-item[data-id="${target}"]`).getByRole('button', { name: 'Unpin from the dock' }).click();
    }
    assert.equal(await page.evaluate(() => dock), null);
    assert.ok(await page.evaluate(({ id, explorer }) => bundleTerminal(id, explorer, 'right'), { id, explorer }));
    const panes = await page.evaluate(({ id, explorer }) => {
        const box = key => itemViews.get(key).element.getBoundingClientRect();
        return { bundled: bundleOf(id) === bundleOf(explorer), beside: box(id).left >= box(explorer).right - 1,
            saved: workspaceSnapshot().canvases[0].folderBundles.length, text: editorFiles.get(id).code.dom.isConnected };
    }, { id, explorer });
    assert.deepEqual(panes, { bundled: true, beside: true, saved: 1, text: true });
    await page.locator('.bundle-unbundle').click();
    assert.equal(await page.evaluate(() => bundlesOf().length), 0);
    assert.deepEqual(await page.evaluate(() => __violations), []);
});

test('suggestions come from the language and the file, and are taken with Enter or Tab', windows, async t => {
    const dir = await folder(t), file = path.join(dir, 'complete.js'), { page } = await start(t);
    const source = 'const greetingText = 1;\n';
    await fs.writeFile(file, source);
    await fresh(page);
    const id = await open(page, file);
    const list = () => page.evaluate(id => {
        const editor = editorFiles.get(id).code.dom, tooltip = editor.querySelector('.cm-tooltip-autocomplete');
        if (!tooltip) return null;
        const box = tooltip.getBoundingClientRect(), outer = editor.getBoundingClientRect();
        return {
            labels: [...tooltip.querySelectorAll('.cm-completionLabel')].map(label => label.textContent),
            inside: box.left >= outer.left - 1 && box.top >= outer.top - 1 && box.right <= outer.right + 1 && box.bottom <= outer.bottom + 1
        };
    }, id);
    for (const [z, accept] of [[.6, 'Enter'], [1.5, 'Tab']]) {
        await show(page, id, z); await ensureFocus(page);
        await key(page, 'Control+End');
        await page.keyboard.type('gree');
        const shown = await until(list, `No suggestions at ${z}.`);
        assert.deepEqual(shown.labels, ['greetingText'], 'one entry, though the language and the file both know the name');
        assert.ok(shown.inside, `the list is inside the editor at ${z}`);
        await page.waitForTimeout(150); // CodeMirror ignores keys right after it opens the list.
        await key(page, accept);
        assert.equal(await text(page, id), `${source}greetingText`, accept);
        await key(page, 'Control+z'); await key(page, 'Control+z');
        assert.equal(await text(page, id), source);
    }
    await key(page, 'Control+End'); await key(page, 'Control+Space');
    await until(list, 'Ctrl+Space showed nothing.');
    await page.waitForTimeout(150); await key(page, 'Escape');
    assert.equal(await list(), null);
    assert.deepEqual(await page.evaluate(() => __violations), []);
});

test('the cursor, selection, and input methods land where the text is drawn at every zoom', windows, async t => {
    const dir = await folder(t), file = path.join(dir, 'zoom.ts'), { page } = await start(t);
    const source = Array.from({ length: 200 }, (_, line) => `    const ไทย${line} = "漢字 value ${line}"; // note`).join('\n');
    await fs.writeFile(file, source);
    await fresh(page);
    const id = await open(page, file), cdp = await page.context().newCDPSession(page);
    for (const z of [.35, .6, 1, 1.25, 1.5]) {
        await show(page, id, z); await ensureFocus(page);
        const first = await character(page, id, 3, 11), last = await character(page, id, 8, 24);
        for (const spot of [first, last]) {
            await click(page, { x: spot.x, y: spot.y });
            const at = await caret(page, id);
            assert.equal(at.head, spot.position, `click at ${z}`);
            assert.ok(Math.abs(at.left - spot.left) <= 1.5 && Math.abs(at.y - spot.y) <= 2.5, `caret at ${z}: ${JSON.stringify({ at, spot })}`);
        }
        await page.mouse.move(first.x, first.y); await page.mouse.down(); await page.mouse.move(last.x, last.y, { steps: 6 }); await page.mouse.up();
        const dragged = await caret(page, id);
        assert.deepEqual([dragged.from, dragged.to], [first.position, last.position], `drag at ${z}`);
        // An input method composes text at the cursor, then commits it once.
        await click(page, { x: first.x, y: first.y });
        for (const composed of ['に', 'にほ', 'にほん']) await cdp.send('Input.imeSetComposition', { text: composed, selectionStart: composed.length, selectionEnd: composed.length });
        await cdp.send('Input.insertText', { text: '日本' });
        assert.equal(await text(page, id), source.slice(0, first.position) + '日本' + source.slice(first.position), `composition at ${z}`);
        await key(page, 'Control+z');
        assert.equal(await text(page, id), source, `undo at ${z}`);
        assert.equal(await title(page, id), 'zoom.ts');
    }
    assert.equal(await page.evaluate(() => workspace.items.length), 1, 'undo in the editor is not undo on the board');
});

test('editor keys stay in the editor, and the app shortcuts still work from it', windows, async t => {
    const dir = await folder(t), file = path.join(dir, 'keys.txt'), { page } = await start(t);
    await fs.writeFile(file, 'alpha beta alpha');
    await fresh(page);
    const id = await open(page, file);
    await show(page, id); await ensureFocus(page);
    await page.keyboard.type('vhtnrofla/');
    assert.equal(await text(page, id), 'vhtnrofla/alpha beta alpha');
    assert.equal(await page.evaluate(() => activeTool), 'select');
    await key(page, 'Delete'); await key(page, 'Backspace');
    assert.equal(await text(page, id), 'vhtnrofla' + 'lpha beta alpha', 'both keys edit the text');
    assert.equal(await page.evaluate(() => workspace.items.length), 1);
    await key(page, 'Control+Home'); await key(page, 'Control+f');
    await page.keyboard.type('beta'); await key(page, 'Enter');
    assert.equal((await caret(page, id)).selected, 'beta');
    // Saving works from the find panel too.
    await key(page, 'Control+s');
    await until(async () => await title(page, id) === 'keys.txt', 'Ctrl+S in the find panel did not save.');
    await key(page, 'Escape');
    assert.equal(await page.evaluate(id => editorFiles.get(id).code.hasFocus(), id), true);
    await key(page, 'Control+Shift+e');
    assert.equal(await page.evaluate(() => document.activeElement === viewport), true);
    const before = await text(page, id);
    await key(page, 'n');
    assert.equal(await page.evaluate(() => activeTool), 'note', 'board keys work again');
    await key(page, 'Escape'); await key(page, 'Enter');
    await page.keyboard.type('!');
    assert.notEqual(await text(page, id), before, 'Enter goes back into the selected file');
    // From the board, Delete asks before dropping the change.
    await key(page, 'Control+Shift+e'); await key(page, 'Delete');
    await answer(page, 'cancel');
    assert.equal(await page.evaluate(() => workspace.items.length), 1);
    await key(page, 'Delete'); await answer(page, 'other');
    await until(() => page.evaluate(() => workspace.items.length === 0), 'The card was not removed.');
    assert.equal(await fs.readFile(file, 'utf8').then(saved => saved.includes('!')), false);
});

test('cut and paste in an editor move text, not cards', windows, async t => withSavedClipboard(async () => {
    const dir = await folder(t), file = path.join(dir, 'clip.txt'), { page } = await start(t);
    await fs.writeFile(file, 'alpha\r\nbeta');
    await fresh(page);
    const id = await open(page, file);
    await ensureFocus(page);
    await key(page, 'Control+a'); await key(page, 'Control+x');
    await until(async () => await text(page, id) === '', 'Cut did not reach the editor.');
    assert.equal(await clipboardRead(page), 'alpha\nbeta');
    await key(page, 'Control+v'); await key(page, 'Control+v');
    await until(async () => await text(page, id) === 'alpha\r\nbetaalpha\r\nbeta', 'Paste did not reach the editor once each.');
    assert.equal(await page.evaluate(() => workspace.items.length), 1);
}));

test('changes on disk reload a clean file, and never replace unsaved text without asking', windows, async t => {
    const dir = await folder(t), file = path.join(dir, 'shared.md'), { page } = await start(t);
    const lines = Array.from({ length: 300 }, (_, line) => `line ${line + 1}`);
    await fs.writeFile(file, lines.join('\n'));
    await fresh(page);
    const id = await open(page, file);
    await show(page, id);
    const place = () => page.evaluate(id => editorFiles.get(id).code.place(), id);
    await page.evaluate(id => { editorFiles.get(id).code.dom.querySelector('.cm-scroller').scrollTop = 3000; }, id);
    await until(async () => (await place()).top > 100, 'The file did not scroll.');
    const { top } = await place();
    lines[299] = 'changed by an agent';
    await fs.writeFile(file, lines.join('\n'));
    await until(async () => (await text(page, id)).endsWith('changed by an agent'), 'The file did not reload.');
    assert.equal((await place()).top, top, 'the view stays where it was');
    assert.equal(await title(page, id), 'shared.md');

    // Another canvas and back: moving the card between parents keeps its view too.
    await page.evaluate(() => { createCanvas('Second'); }); await page.evaluate(() => { switchCanvas(canvasStates[0].id); });
    await until(async () => (await place()).top === top, 'Switching canvases lost the view.');
    await page.evaluate(() => arrangeCanvasPane(canvasStates[1].id, canvasStates[0].id, 'right')); await page.evaluate(() => { switchCanvas(canvasStates[1].id); });
    await until(async () => (await place()).top === top, 'A tiled canvas lost the view.');
    await page.evaluate(() => { switchCanvas(canvasStates[0].id); });

    await page.evaluate(id => { select(id); enterEditor(findItem(id)); }, id);
    await ensureFocus(page); await page.keyboard.type('mine ');
    const mine = await text(page, id);
    await fs.writeFile(file, 'theirs');
    await until(async () => /unsaved changes/.test(await notice(page, id)), 'The change was not noticed.');
    assert.equal(await text(page, id), mine);
    await screenshot(page, 'editor-conflict');
    await key(page, 'Control+s');
    await until(async () => /was not saved/.test(await notice(page, id)), 'The save was not refused.');
    assert.equal(await fs.readFile(file, 'utf8'), 'theirs');
    await press(page, id, 'Overwrite');
    await until(async () => await fs.readFile(file, 'utf8') === mine, 'The chosen version was not written.');

    await page.keyboard.type('more '); const more = await text(page, id);
    await fs.rm(file);
    await until(async () => /deleted or moved/.test(await notice(page, id)), 'The deletion was not noticed.');
    await press(page, id, 'Dismiss message');
    await page.evaluate(() => checkEditors()); await page.evaluate(() => checkEditors());
    assert.equal(await notice(page, id), null, 'a dismissed message stays away while nothing changes');
    await key(page, 'Control+s');
    await until(async () => await fs.readFile(file, 'utf8').catch(() => '') === more, 'The file was not created again.');
    await fs.writeFile(file, 'theirs again'); await page.keyboard.type('x');
    await until(async () => await notice(page, id), 'The second change was not noticed.');
    await press(page, id, 'Reload from disk');
    await until(async () => await text(page, id) === 'theirs again', 'The file was not reloaded.');
    await page.evaluate(id => enterEditor(findItem(id)), id); await key(page, 'Control+z');
    assert.notEqual(await text(page, id), 'theirs again', 'Undo brings the discarded text back');
    assert.equal(await title(page, id), 'shared.md ●');

    // It brings back how each line ended as well, which the file on disk no longer says.
    const mixed = 'one\r\ntwo\nthree\r\n';
    await key(page, 'Control+s'); await until(async () => await fs.readFile(file, 'utf8') !== 'theirs again', 'The file was not saved.');
    await fs.writeFile(file, mixed); await until(async () => await text(page, id) === mixed, 'The mixed file was not loaded.');
    await page.evaluate(id => enterEditor(findItem(id)), id); await key(page, 'Control+Home'); await page.keyboard.type('my ');
    await fs.writeFile(file, 'plain\n');
    await until(async () => await notice(page, id), 'The third change was not noticed.');
    await press(page, id, 'Reload from disk');
    await until(async () => await text(page, id) === 'plain\n', 'The file was not reloaded.');
    await page.evaluate(id => enterEditor(findItem(id)), id); await key(page, 'Control+z');
    assert.equal(await text(page, id), `my ${mixed}`);
    await key(page, 'Control+y');
    assert.equal(await text(page, id), 'plain\n', 'Redo takes the file from disk again');
});

test('a terminal opens files from its current folder, and the app asks before it closes', windows, async t => {
    const dir = await folder(t), file = path.join(dir, 'notes.txt');
    await fs.writeFile(file, Array.from({ length: 200 }, (_, line) => `note ${line + 1}`).join('\n'));
    const h = await start(t), { page } = h;
    await fresh(page);
    const card = await startTerminal(page, { cwd: dir, x: 0, y: 0 });
    await until(async () => (await h.state()).host.terminals.some(terminal => terminal.id === card.id && terminal.running), 'The terminal did not start.');
    await choose(page, file);
    await page.evaluate(id => sessions.get(id).element.querySelector('[data-action="open-file"]').click(), card.id);
    const id = await opened(page);
    const dialog = (await h.state()).dialogs.at(-1);
    assert.equal(dialog.kind, 'Text');
    assert.equal((await fs.realpath(dialog.default)).toLowerCase(), (await fs.realpath(dir)).toLowerCase());
    assert.ok(await page.evaluate(({ id, card }) => findItem(id).x >= findCard(card).x + findCard(card).w, { id, card: card.id }), 'the card opens beside its terminal');
    await page.evaluate(id => stopTerminal(findCard(id)), card.id);

    await show(page, id);
    await page.evaluate(id => { editorFiles.get(id).code.dom.querySelector('.cm-scroller').scrollTop = 1500; }, id);
    const spot = await until(() => character(page, id, 85, 3), 'Line 85 is not shown.');
    await click(page, { x: spot.x, y: spot.y }); await page.keyboard.type('!');
    const close = () => page.evaluate(() => window.__TAURI__.core.invoke('e2e_request_close'));
    await close(); await answer(page, 'cancel');
    assert.equal(await title(page, id), 'notes.txt ●');
    assert.equal(h.child.exitCode, null);
    await close(); await answer(page, 'ok');
    await h.waitExit();
    assert.match(await fs.readFile(file, 'utf8'), /\nno!te 85\n/);

    // The card comes back, and its file opens only once it is asked for, where it was left.
    await h.stop();
    const again = await start(t, { clean: false }), next = again.page;
    await until(() => next.evaluate(id => editorFiles.get(id)?.status === 'locked', id), 'The card was not restored.');
    await screenshot(next, 'editor-restored');
    await next.evaluate(() => { workspace.camera.z = 1; renderCamera(); });
    await press(next, id, 'Open file'); await opened(next, id);
    await until(() => next.evaluate(id => { const place = editorFiles.get(id).code.place(); return place.line === 85 && place.column === 4 && place.top > 60; }, id), 'The view was not restored.');
    assert.equal(await title(next, id), 'notes.txt');
});
