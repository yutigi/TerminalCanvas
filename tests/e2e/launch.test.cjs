const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { launch, until, hasOutputLine, ensureFocus, psQuote, screenshot, root } = require('./harness.cjs');
const { input, startTerminal } = require('./support.cjs');
const windows = { skip: process.platform !== 'win32', timeout: 180000 };
const directory = (page, card) => page.evaluate(card => invoke('duplicate-directory', card), card);

test('a program in a terminal opens a started terminal beside it, joined by an arrow', windows, async t => {
    const h = await launch({ clean: true }); t.after(() => h.dispose());
    const project = await fs.mkdtemp(path.join(root, '.cache', 'tauri-launch-'));
    const child = path.join(project, 'child folder');
    await fs.mkdir(child);
    await h.page.evaluate(async () => loadWorkspace((await invoke('new')).workspace));
    const parent = await startTerminal(h.page, { title: 'Agent', cwd: project });
    await until(async () => !(await directory(h.page, parent)).warning, 'The parent shell did not become idle.');
    await input(h.page, parent.id, `& $env:TC_HOOK new-terminal --title Helper --cwd ${psQuote('child folder')} --command 'Write-Output CHILD_STARTED_OK'; Write-Output "HOOK_EXIT=$LASTEXITCODE"\r`);
    await until(async () => hasOutputLine(await h.output(parent.id), 'HOOK_EXIT=0'), 'tc-hook new-terminal did not succeed.');
    await until(async () => (await h.page.evaluate(() => workspace.cards.length)) === 2, 'The requested terminal was not created.');
    const [, helper] = await h.page.evaluate(() => workspace.cards);
    assert.equal(helper.title, 'Helper');
    assert.equal(helper.cwd, child);
    assert.ok(helper.x >= parent.x + parent.w, 'The new terminal opens to the right of its parent.');
    const arrows = await h.page.evaluate(() => workspace.items.filter(item => item.type === 'line'));
    assert.deepEqual(arrows.map(({ start, end, arrow }) => ({ start, end, arrow })), [{ start: { id: parent.id }, end: { id: helper.id }, arrow: true }]);
    await until(async () => hasOutputLine(await h.output(helper.id), 'CHILD_STARTED_OK'), 'The requested terminal did not run its command.');
    assert.equal((await h.state()).host.running, 2);
    await screenshot(h.page, 'agent-launch');

    await until(async () => !(await directory(h.page, helper)).warning, 'The helper did not return to its prompt.');
    await input(h.page, parent.id, `& $env:TC_HOOK send-input --to ${psQuote(helper.id)} --text 'Write-Output BRIDGE_INPUT_OK' --enter\r`);
    await until(async () => hasOutputLine(await h.output(helper.id), 'BRIDGE_INPUT_OK'), 'The bridge did not write to the running helper.');
    await until(async () => !(await directory(h.page, helper)).warning, 'The helper did not finish processing input.');
    await input(h.page, helper.id, '& $env:TC_HOOK send-message --parent --text "Helper finished"\r');
    await until(async () => !(await directory(h.page, parent)).warning, 'The parent did not finish sending input.');
    const mailbox = path.join(project, 'mailbox.json');
    await input(h.page, parent.id, `& $env:TC_HOOK receive-messages --wait 10 --json | Set-Content -LiteralPath ${psQuote(mailbox)}\r`);
    const received = await until(async () => JSON.parse(await fs.readFile(mailbox, 'utf8')), 'The parent could not receive the helper message.');
    assert.equal(received.status, 'received');
    assert.deepEqual(received.messages.map(({ from, text }) => ({ from, text })), [{ from: helper.id, text: 'Helper finished' }]);

    // A shell exit finalizes the log with the original exit code and leaves a fresh shell on the card.
    const report = path.join(project, 'report.json');
    await input(h.page, parent.id, `& $env:TC_HOOK new-terminal --title Logged --command 'Write-Output LOGGED_LINE; exit 5' --log --json | Set-Content -LiteralPath ${psQuote(report)}\r`);
    const answer = await until(async () => JSON.parse(await fs.readFile(report, 'utf8').catch(() => 'null')), 'tc-hook did not report the opened terminal.');
    const logged = (await h.page.evaluate(() => workspace.cards))[2];
    assert.equal(answer.status, 'opened', JSON.stringify(answer));
    assert.equal(answer.card, logged.id);
    assert.equal(answer.parent, parent.id);
    const text = await until(async () => {
        const log = await fs.readFile(answer.log, 'utf8').catch(() => '');
        return log.includes('exited with code 5') && log;
    }, 'The output log did not record the exit.');
    assert.match(text, /^LOGGED_LINE$/m);
    assert.match(text, /\[Terminal Canvas: the process exited with code 5\]\n$/);
    await until(async () => !(await directory(h.page, logged)).warning, 'The replacement shell did not reach its prompt.');
    await input(h.page, logged.id, 'Write-Output (40 + 2)\r');
    await until(async () => hasOutputLine(await h.output(logged.id), '42'), 'The replacement shell did not accept input.');
    assert.equal(await h.page.evaluate(id => sessions.get(id).status, logged.id), 'running');

    // An explicit finish request stops only the terminal that sent it and keeps its output visible.
    await input(h.page, helper.id, '& $env:TC_HOOK finish 7\r');
    await until(() => h.page.evaluate(id => window.__e2eEvents.some(event =>
        event.type === 'exit' && event.id === id && event.exitCode === 7), helper.id), 'The terminal did not finish.');
    assert.equal(await h.page.evaluate(id => sessions.get(id).status, helper.id), 'exited');
    assert.equal((await h.state()).host.running, 2);

    // A refused request reports a non-zero exit and opens nothing.
    await input(h.page, parent.id, `& $env:TC_HOOK new-terminal --cwd ${psQuote('missing folder')}; Write-Output "REFUSED_EXIT=$LASTEXITCODE"\r`);
    await until(async () => hasOutputLine(await h.output(parent.id), 'REFUSED_EXIT=2'), 'A missing folder was not refused.');
    assert.equal(await h.page.evaluate(() => workspace.cards.length), 3);
});

test('two linked Codex cards receive their own tasks and accept terminal input', windows, async t => {
    const cache = path.join(root, '.cache');
    await fs.mkdir(cache, { recursive: true });
    const project = await fs.mkdtemp(path.join(cache, 'tauri-codex-workers-'));
    const tools = path.join(project, 'tools');
    await fs.mkdir(tools);
    const workers = [
        { title: 'API reviewer', folder: 'api worker', task: 'Review API error handling' },
        { title: 'UI reviewer', folder: 'ui worker', task: 'Review form validation' }
    ];
    await Promise.all(workers.map(worker => fs.mkdir(path.join(project, worker.folder))));
    // The stand-in uses the actual terminal and mailbox, but never loads a user's CLI config.
    await fs.writeFile(path.join(tools, 'codex.cmd'), '@echo off\r\n"%TC_E2E_NODE%" "%~dp0worker.cjs" %*\r\n');
    await fs.writeFile(path.join(tools, 'worker.cjs'), `
const { execFileSync } = require('node:child_process');
const { createInterface } = require('node:readline');
const args = process.argv.slice(2);
while (args[0] === '-c') args.splice(0, 2);
if (args.length !== 1) throw new Error('Expected an interactive launch with one prompt');
const message = execFileSync(process.env.TC_HOOK, ['send-message', '--parent', '--text', args[0], '--json'], { encoding: 'utf8' });
if (JSON.parse(message).status !== 'delivered') throw new Error(message);
console.log('READY ' + args[0]);
createInterface({ input: process.stdin }).on('line', line => console.log('REPLY ' + line));
`);
    const pathKey = Object.keys(process.env).find(key => key.toLowerCase() === 'path') || 'Path';
    const h = await launch({ clean: true, env: { [pathKey]: tools + path.delimiter + process.env[pathKey], TC_E2E_NODE: process.execPath } });
    t.after(() => h.dispose());
    await h.page.evaluate(async () => loadWorkspace((await invoke('new')).workspace));
    const lead = await startTerminal(h.page, { title: 'Lead', cwd: project });
    await until(async () => !(await directory(h.page, lead)).warning, 'The lead shell did not become idle.');

    const ids = [];
    for (const [index, { title, folder, task }] of workers.entries()) {
        const report = path.join(project, `launch-${index}.json`);
        const command = psQuote(`codex ${psQuote(task)}`);
        await input(h.page, lead.id, `& $env:TC_HOOK new-terminal --profile codex --title ${psQuote(title)} --cwd ${psQuote(folder)} --command ${command} --json | Set-Content -LiteralPath ${psQuote(report)}\r`);
        const answer = await until(async () => JSON.parse(await fs.readFile(report, 'utf8')), `No launch response for ${title}.`);
        assert.equal(answer.status, 'opened', JSON.stringify(answer));
        assert.equal(answer.parent, lead.id);
        assert.ok(answer.card);
        assert.equal(answer.log, undefined);
        ids.push(answer.card);
        await until(async () => hasOutputLine(await h.output(answer.card), `READY ${task}`), `Codex stand-in did not start for ${title}.`);
    }
    assert.equal(new Set(ids).size, workers.length);
    const { cards, items } = await h.page.evaluate(() => workspace);
    assert.deepEqual(cards.slice(1).map(({ id, title, cwd, profile }) => ({ id, title, cwd, profile })),
        workers.map(({ title, folder }, index) => ({ id: ids[index], title, cwd: path.join(project, folder), profile: 'codex' })));
    assert.deepEqual(items.filter(item => item.type === 'line').map(({ start, end, arrow, hook }) => ({ start, end, arrow, hook })),
        ids.map(id => ({ start: { id: lead.id }, end: { id }, arrow: true, hook: undefined })));

    const mailbox = path.join(project, 'mailbox.json');
    await input(h.page, lead.id, `& $env:TC_HOOK receive-messages --wait 10 --json | Set-Content -LiteralPath ${psQuote(mailbox)}\r`);
    const received = await until(async () => JSON.parse(await fs.readFile(mailbox, 'utf8')), 'The lead did not receive worker messages.');
    assert.equal(received.status, 'received');
    assert.deepEqual(received.messages.map(({ from, text }) => ({ from, text })),
        workers.map(({ task }, index) => ({ from: ids[index], text: task })));

    await ensureFocus(h.page);
    for (const [index, id] of ids.entries()) {
        await h.page.evaluate(id => setFocus(id), id);
        await until(() => h.page.evaluate(id => sessions.get(id).element.contains(document.activeElement), id), 'The worker did not take keyboard focus.');
        await h.page.keyboard.type(`followup-${index}`);
        await h.page.keyboard.press('Enter');
        await until(async () => hasOutputLine(await h.output(id), `REPLY followup-${index}`), 'The foreground worker did not accept keyboard input.');
    }
    await h.page.evaluate(() => { setFocus(null); fitCanvas(); });
    await screenshot(h.page, 'interactive-codex-workers');
});

test('a requested watcher opens one linked shell, logs its output, and stops without the watched terminal', windows, async t => {
    const h = await launch({ clean: true }); t.after(() => h.dispose());
    const project = await fs.mkdtemp(path.join(root, '.cache', 'tauri-watcher-'));
    await h.page.evaluate(async () => loadWorkspace((await invoke('new')).workspace));
    const source = await startTerminal(h.page, { title: 'Source', cwd: project });
    await until(async () => !(await directory(h.page, source)).warning, 'The source shell did not become idle.');

    // The launch the skill's section 6 prescribes, with a harmless watch command.
    const report = path.join(project, 'watcher.json');
    const watch = 'while ($true) { Write-Output WATCH_TICK; Start-Sleep -Milliseconds 500 }';
    await input(h.page, source.id, `& $env:TC_HOOK new-terminal --profile shell --title 'Watcher: Source' --command ${psQuote(watch)} --log --json | Set-Content -LiteralPath ${psQuote(report)}\r`);
    const answer = await until(async () => JSON.parse(await fs.readFile(report, 'utf8')), 'No watcher launch response.');
    assert.equal(answer.status, 'opened', JSON.stringify(answer));
    assert.equal(answer.parent, source.id);
    assert.ok(answer.card && answer.card !== source.id);
    assert.ok(answer.log);
    const { cards, items } = await h.page.evaluate(() => workspace);
    assert.deepEqual(cards.map(({ id, title, profile }) => ({ id, title, profile })),
        [{ id: source.id, title: 'Source', profile: source.profile }, { id: answer.card, title: 'Watcher: Source', profile: 'shell' }]);
    assert.deepEqual(items.filter(item => item.type === 'line').map(({ start, end, arrow }) => ({ start, end, arrow })),
        [{ start: { id: source.id }, end: { id: answer.card }, arrow: true }]);
    await until(async () => /^WATCH_TICK$/m.test(await fs.readFile(answer.log, 'utf8').catch(() => '')), 'The watcher log has no output.');

    // The watched terminal stays usable while the watcher runs.
    await until(async () => !(await directory(h.page, source)).warning, 'The source shell did not return to its prompt.');
    await input(h.page, source.id, 'Write-Output (40 + 2)\r');
    await until(async () => hasOutputLine(await h.output(source.id), '42'), 'The source shell did not accept input.');

    // Ctrl+C sent to the watcher's card ends its command only.
    const stop = path.join(project, 'stop.json');
    await input(h.page, source.id, `[char]3 | & $env:TC_HOOK send-input --to ${psQuote(answer.card)} --stdin --json | Set-Content -LiteralPath ${psQuote(stop)}\r`);
    const stopped = await until(async () => JSON.parse(await fs.readFile(stop, 'utf8')), 'No stop response.');
    assert.equal(stopped.status, 'sent', JSON.stringify(stopped));
    assert.equal(stopped.card, answer.card);
    const watcher = cards[1];
    await until(async () => !(await directory(h.page, watcher)).warning, 'The watcher command did not stop.');
    const ticks = async () => ((await fs.readFile(answer.log, 'utf8')).match(/^WATCH_TICK$/gm) || []).length;
    const before = await ticks();
    await new Promise(resolve => setTimeout(resolve, 2000));
    assert.equal(await ticks(), before, 'The watcher kept printing after Ctrl+C.');
    assert.deepEqual(await h.page.evaluate(ids => ids.map(id => sessions.get(id).status), [source.id, answer.card]), ['running', 'running']);
    assert.equal((await h.state()).host.running, 2);
    assert.equal(await h.page.evaluate(() => workspace.cards.length), 2);
    await screenshot(h.page, 'shell-watcher');
});

const target = process.env.CARGO_TARGET_DIR || path.join(root, 'target');
const hook = path.resolve(root, target, 'debug/tc-hook.exe');
// Runs tc-hook as a program outside the canvas would, against the isolated test profile.
async function outsideHook(args, cwd) {
    const env = { ...process.env, TERMINAL_CANVAS_DATA: path.join(root, '.cache', 'tauri-smoke-profile') };
    for (const name of ['TC_LAUNCH_DIR', 'TC_CARD_ID', 'TC_HOOK']) delete env[name];
    try {
        const { stdout } = await promisify(execFile)(hook, ['new-terminal', '--json', ...args], { cwd, env });
        return JSON.parse(stdout);
    } catch (error) { return JSON.parse(error.stdout || '{}'); }
}

test('Command Prompt cards and programs outside the canvas open terminals too', windows, async t => {
    const h = await launch({ clean: true }); t.after(() => h.dispose());
    const project = await fs.mkdtemp(path.join(root, '.cache', 'tauri-launch-outside-'));
    await h.page.evaluate(async () => loadWorkspace((await invoke('new')).workspace));
    const cmd = await startTerminal(h.page, { title: 'Command Prompt', cwd: project, command: 'cmd.exe' });
    await until(async () => (await h.output(cmd.id)).includes('>'), 'cmd did not show a prompt.');
    await input(h.page, cmd.id, `"%TC_HOOK%" new-terminal --title "From cmd" --command "Write-Output CMD_CHILD_OK" & echo CMD_EXIT=%ERRORLEVEL%\r`);
    await until(async () => (await h.page.evaluate(() => workspace.cards.length)) === 2, async () => `cmd could not open a terminal:
${await h.output(cmd.id)}`);
    const fromCmd = (await h.page.evaluate(() => workspace.cards))[1];
    await until(async () => hasOutputLine(await h.output(fromCmd.id), 'CMD_CHILD_OK'), 'The terminal opened from cmd did not run.');
    assert.deepEqual(await h.page.evaluate(() => workspace.items.map(({ start, end }) => ({ start, end }))), [{ start: { id: cmd.id }, end: { id: fromCmd.id } }]);

    // A harness outside the canvas, naming a parent from TC_CARD_ID, gets the arrow too.
    const named = await outsideHook(['--title', 'Outside child', '--parent', cmd.id, '--command', 'Write-Output OUTSIDE_CHILD_OK'], project);
    assert.equal(named.status, 'opened', JSON.stringify(named));
    assert.equal(named.via, 'app');
    await until(async () => (await h.page.evaluate(() => workspace.cards.length)) === 3, 'The outside request with a parent did not open.');
    const child = (await h.page.evaluate(() => workspace.cards))[2];
    assert.equal(named.card, child.id);
    await until(async () => hasOutputLine(await h.output(child.id), 'OUTSIDE_CHILD_OK'), 'The outside child did not run.');
    assert.equal((await h.page.evaluate(() => workspace.items)).filter(item => item.end.id === child.id && item.start.id === cmd.id).length, 1);

    // Without a parent, it opens on its own with no arrow.
    const alone = await outsideHook(['--title', 'Standalone'], project);
    assert.equal(alone.status, 'opened', JSON.stringify(alone));
    await until(async () => (await h.page.evaluate(() => workspace.cards.length)) === 4, 'The standalone request did not open.');
    const standalone = (await h.page.evaluate(() => workspace.cards))[3];
    assert.equal(standalone.title, 'Standalone');
    assert.equal((await h.page.evaluate(() => workspace.items)).some(item => item.end.id === standalone.id), false);
    assert.equal((await h.state()).host.running, 4);
    await screenshot(h.page, 'agent-launch-outside');
});
