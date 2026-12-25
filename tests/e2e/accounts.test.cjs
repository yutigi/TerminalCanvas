/* The account dialog's custom endpoint, against a local model server. */
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { launch, until, screenshot } = require('./harness.cjs');
const windows = { skip: process.platform !== 'win32', timeout: 180000 };

test('a custom endpoint offers its models to choose from, and the choice is saved', windows, async t => {
    const asked = [];
    const server = http.createServer((request, response) => {
        asked.push({ url: request.url, key: request.headers.authorization });
        response.writeHead(200, { 'content-type': 'application/json' });
        response.end(JSON.stringify({ object: 'list', data: [{ id: 'big-coder.gguf' }, { id: 'small' }] }));
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
    const url = `http://127.0.0.1:${server.address().port}`;
    const h = await launch({ clean: true }); t.after(() => h.dispose());
    const { page } = h;
    await page.evaluate(async () => {
        loadWorkspace((await invoke('new')).workspace);
        const { card } = await invoke('create-card', { profile: 'claude' });
        workspace.cards.push(card); mount(card); setStatus(card, 'exited');
        await openAccountDialog(card);
    });
    await page.locator('#account-name').fill('Local');
    await page.locator('#account-add').click();
    await page.locator('#account-endpoint summary').click();
    await page.locator('#endpoint-key').fill('sk-test');
    await page.locator('#endpoint-url').fill(`${url}/v1`);
    await page.locator('#endpoint-url').press('Tab');
    const model = page.locator('#endpoint-model-choice'), typed = page.locator('#endpoint-model');
    await until(() => model.isVisible(), 'The models were not listed.');
    assert.deepEqual(asked.at(-1), { url: '/v1/models', key: 'Bearer sk-test' });
    assert.equal(await typed.isVisible(), false);
    await model.selectOption({ label: 'Type a name…' });
    assert.equal(await typed.evaluate(input => input === document.activeElement), true);
    await model.selectOption({ label: 'big-coder.gguf' });
    await page.locator('#endpoint-fast-model-choice').selectOption({ label: 'small' });
    await model.scrollIntoViewIfNeeded();
    await screenshot(page, 'account-models');
    await page.locator('#account-save').click();
    await until(async () => !await page.locator('#account-dialog').isVisible(), 'The account was not saved.');
    assert.deepEqual(await page.evaluate(async () => (await invoke('claude-accounts', {})).endpoints.Local),
        { url, model: 'big-coder.gguf', fastModel: 'small', contextTokens: '', hasKey: true });
    // Opening the account again lists the models with the saved key.
    const before = asked.length;
    await page.evaluate(() => openAccountDialog(workspace.cards[0]));
    await until(() => model.isVisible(), 'The saved endpoint was not asked.');
    assert.equal(asked.length, before + 1);
    assert.equal(asked.at(-1).key, 'Bearer sk-test');
    assert.equal(await model.evaluate(select => select.selectedOptions[0].textContent), 'big-coder.gguf');
});
