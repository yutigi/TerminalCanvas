/* Explorer cards and terminal file links in real WebView2, on temporary files only. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { launch, until, click, screenshot } = require('./harness.cjs');
const { choose, startTerminal, input, cellPoint } = require('./support.cjs');
const windows = { skip: process.platform !== 'win32', timeout: 120000 };
const git = (cwd, ...args) => promisify(execFile)('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd, windowsHide: true });

async function project(t) {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'tc explorer ไฟล์ '));
    t.after(() => fs.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
    await fs.mkdir(path.join(dir, 'src'));
    await fs.writeFile(path.join(dir, 'src', 'main.js'), Array.from({ length: 80 }, (_, line) => `const value${line + 1} = ${line + 1};`).join('\n'));
    await fs.writeFile(path.join(dir, 'src', 'old.js'), 'gone soon\n');
    await git(dir, 'init', '--quiet', '--initial-branch=main'); await git(dir, 'add', '.'); await git(dir, 'commit', '--quiet', '-m', 'start');
    return dir;
}
async function start(t) {
    const h = await launch({ clean: true });
    t.after(() => h.dispose());
    await h.page.evaluate(async () => {
        window.__violations = [];
        document.addEventListener('securitypolicyviolation', event => __violations.push(`${event.violatedDirective} ${event.blockedURI}`));
        minimapVisible = false; renderMinimap();
        loadWorkspace((await invoke('new')).workspace);
    });
    return h;
}
const editorOf = (page, name) => page.evaluate(name => {
    const item = workspace.items.find(item => item.editor && item.text.endsWith(name)), code = item && editorFiles.get(item.id)?.code;
    return code && { text: code.content().text, place: code.place() };
}, name);

test('a folder card marks Git and new changes, and opens files and images', windows, async t => {
    const dir = await project(t), h = await start(t), { page } = h;
    await choose(page, dir);
    await page.evaluate(() => $('#explorer-tool').click());
    const rows = () => page.evaluate(() => {
        const item = workspace.items.find(item => item.explorer);
        return item && [...itemViews.get(item.id).tree.list.children].map(row => `${row.dataset.path} ${row.className.replace('explorer-row', '').trim()}`.trim());
    });
    const row = name => page.evaluate(name => [...document.querySelectorAll('.explorer-row')].find(row => row.dataset.path === name).click(), name);
    await until(async () => (await rows())?.length, 'The folder was not listed.');
    assert.deepEqual(await rows(), ['src directory']);
    assert.equal(await page.evaluate(() => itemViews.get(workspace.items[0].id).tree.branch.textContent), 'main');
    await row('src');
    await until(async () => (await rows()).length === 3, 'The folder did not open.');

    await fs.appendFile(path.join(dir, 'src', 'main.js'), '\n// changed');
    await fs.rm(path.join(dir, 'src', 'old.js'));
    await page.screenshot({ path: path.join(dir, 'picture.png') });
    await until(async () => (await rows()).includes('picture.png change-U fresh'), 'Changes did not appear.');
    assert.deepEqual(await rows(), ['src directory expanded contains-changes', 'src/main.js change-M fresh', 'src/old.js change-D deleted', 'picture.png change-U fresh']);

    await row('picture.png');
    await page.locator('#terminal-image-dialog #terminal-image').waitFor();
    await page.keyboard.press('Escape');
    await row('src/main.js');
    await until(() => editorOf(page, 'main.js'), 'The file did not open.');
    await screenshot(page, 'explorer-card');
    assert.deepEqual(await page.evaluate(() => workspaceSnapshot().items.find(item => item.explorer).explorer), { open: ['src'] });
    assert.deepEqual(await page.evaluate(() => __violations), []);
});

test('a path printed in a terminal opens its file at that line', windows, async t => {
    const dir = await project(t), h = await start(t), { page } = h;
    const card = await startTerminal(page, { cwd: path.join(dir, 'src'), x: 0, y: 0 });
    await until(async () => (await h.state()).host.terminals.some(terminal => terminal.id === card.id && terminal.running), 'The terminal did not start.');
    await page.evaluate(() => { workspace.camera = { x: 90, y: 70, z: 1 }; renderCamera(); });
    // Printed from the top of the repository, as build tools often do.
    await input(page, card.id, "Clear-Host; Write-Output 'src/main.js:42:7'\r");
    const row = await until(() => page.evaluate(id => {
        const { terminal } = sessions.get(id), buffer = terminal.buffer.active;
        const found = Array.from({ length: terminal.rows }, (_, row) => buffer.getLine(buffer.viewportY + row)?.translateToString(true)).indexOf('src/main.js:42:7');
        return found < 0 ? null : { found };
    }, card.id), 'The path was not printed.');
    const point = await cellPoint(page, card.id, 4, row.found);
    await page.mouse.move(point.x, point.y);
    await page.locator('.xterm-cursor-pointer').waitFor();
    await click(page, point);
    const opened = await until(() => editorOf(page, 'main.js'), 'The file did not open.');
    assert.deepEqual([opened.place.line, opened.place.column], [42, 7]);
    await screenshot(page, 'terminal-file-link');
    // A running shell would keep the temporary folder from being removed.
    await page.evaluate(id => stopTerminal(findCard(id)), card.id);
    assert.deepEqual(await page.evaluate(() => __violations), []);
});

test('a folder card dragged onto a terminal splits its card, and drags out again', windows, async t => {
    const dir = await project(t), h = await start(t), { page } = h;
    const card = await startTerminal(page, { cwd: dir, x: 0, y: 0 });
    await until(async () => (await h.state()).host.terminals.some(terminal => terminal.id === card.id && terminal.running), 'The terminal did not start.');
    await page.evaluate(id => sessions.get(id).element.querySelector('[data-action="open-folder"]').click(), card.id);
    const folder = await until(() => page.evaluate(() => workspace.items.find(item => item.explorer && explorers.get(item.id)?.status === 'open')?.id), 'The folder did not open.');
    await page.evaluate(() => { workspace.camera = { x: 130, y: 110, z: .6 }; renderCamera(); });
    const boxes = () => page.evaluate(([card, folder]) => {
        const box = element => { const { x, y, width, height } = element.getBoundingClientRect(); return { x, y, width, height }; };
        return { card: box(sessions.get(card).element), folder: box(itemViews.get(folder).element), bundles: bundlesOf().length };
    }, [card.id, folder]);
    const drag = async (from, to) => { await page.mouse.move(from.x, from.y); await page.mouse.down(); await page.mouse.move(to.x, to.y, { steps: 12 }); await page.mouse.up(); };
    let now = await boxes();
    await drag({ x: now.folder.x + 60, y: now.folder.y + 12 }, { x: now.card.x + 20, y: now.card.y + now.card.height / 2 });
    await until(async () => (await boxes()).bundles === 1, 'They did not split.');
    await page.waitForTimeout(300);
    now = await boxes();
    assert.ok(now.folder.x + now.folder.width <= now.card.x + 1, JSON.stringify(now));
    await screenshot(page, 'explorer-split');
    assert.equal((await page.evaluate(() => workspaceSnapshot().canvases[0].folderBundles)).length, 1);
    await page.evaluate(() => invoke('autosave', workspaceSnapshot()));
    await drag({ x: now.folder.x + 60, y: now.folder.y + 12 }, { x: now.card.x + now.card.width + 120, y: now.card.y + 12 });
    await until(async () => (await boxes()).bundles === 0, 'The folder did not leave the split.');
    await page.evaluate(id => stopTerminal(findCard(id)), card.id);
    assert.deepEqual(await page.evaluate(() => __violations), []);
});
