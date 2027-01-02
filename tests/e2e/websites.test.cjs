/* Website cards on real WebView2 pages. Every page comes from the local servers below. */
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs/promises');
const path = require('node:path');
const { chromium } = require('playwright-core');
const { launch, until, freePort, probeCdp, ensureFocus, screenshot } = require('./harness.cjs');
const windows = { skip: process.platform !== 'win32', timeout: 180000 };

const PAGE = `<!doctype html><title>Fixture home</title><body style="margin:0;background:#2563eb;color:#fff;font:20px sans-serif">
<button id="count" style="position:absolute;left:40px;top:40px;width:200px;height:60px" onclick="this.textContent = ++window.clicks">0</button>
<input id="field" style="position:absolute;left:40px;top:130px;width:200px;height:30px">
<script>window.clicks = 0;</script>`;
async function serve(t) {
    const requests = [];
    const server = http.createServer((request, response) => {
        requests.push(request.url);
        if (request.url === '/file') {
            response.writeHead(200, { 'content-type': 'application/octet-stream', 'content-disposition': 'attachment; filename="fixture.bin"' });
            return response.end('data');
        }
        response.writeHead(200, { 'content-type': 'text/html', 'x-frame-options': 'DENY',
            'content-security-policy': "frame-ancestors 'none'", 'set-cookie': 'fixture=1' });
        response.end(request.url === '/' ? PAGE : `<!doctype html><title>${request.url}</title><body>${request.url}`);
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
    return { origin: `http://127.0.0.1:${server.address().port}`, requests };
}
async function start(t, options = {}) {
    const port = await freePort();
    const h = await launch({ clean: true, ...options, env: { TC_E2E_WEBSITE_CDP_PORT: String(port), ...options.env } });
    let browser, stopped = false;
    const stop = async () => { if (stopped) return; stopped = true; await browser?.close().catch(() => {}); await h.dispose(); };
    t.after(stop);
    await h.page.evaluate(async () => loadWorkspace((await invoke('new')).workspace));
    // A page goes live only where nothing covers it, and CI screens are small: hide the minimap, and show
    // a card whole at a zoom that leaves room for the toolbars on either side of it.
    await h.page.evaluate(() => {
        minimapVisible = false; renderMinimap();
        window.__showWebsite = (id, maxZoom = 1) => {
            const area = viewport.getBoundingClientRect(), item = findItem(id);
            const below = area.bottom - $('.canvas-toolbar').getBoundingClientRect().top + 8;
            const beside = $('.create-toolbar').getBoundingClientRect().right - area.left + 8;
            const z = Math.min(maxZoom, (area.height - 2 * below) / item.h, (area.width - 2 * beside) / item.w);
            workspace.camera = { x: viewport.clientWidth / 2 - (item.x + item.w / 2) * z, y: viewport.clientHeight / 2 - (item.y + item.h / 2) * z, z };
            renderCamera();
        };
    });
    return {
        h, page: h.page, port, stop,
        // Developer tools windows, which the website browser lists among its own targets.
        devtools: async () => (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).filter(target => target.url.startsWith('devtools://')).length,
        count: () => h.page.evaluate(() => window.__TAURI__.core.invoke('e2e_websites')),
        // The website's own page, through the test-only debugging port of the website browser.
        async site(url) {
            if (!browser) {
                await until(() => probeCdp(port), 'The website browser did not expose CDP.');
                browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
            }
            return until(() => browser.contexts().flatMap(context => context.pages()).find(page => page.url() === url), `No page shows ${url}.`);
        }
    };
}
const add = (page, url) => page.evaluate(url => { const { id } = addWebsite(url, viewportCenterWorld()); __showWebsite(id); return id; }, url);
const live = (page, id) => until(() => page.evaluate(id => !!websitePages.get(id)?.live && !websitePages.get(id).loading, id), 'The website did not become live.')
    .catch(async error => { throw new Error(`${error.message} ${await page.evaluate(id => {
        const box = element => { const { left, top, right, bottom } = element.getBoundingClientRect(); return [left, top, right, bottom].map(Math.round); };
        return JSON.stringify({ page: { ...websitePages.get(id), picture: undefined }, activeDrags, card: box(itemViews.get(id).site.content), viewport: box(viewport),
            overlays: [...document.querySelectorAll(WEBSITE_OVERLAYS)].filter(visibleRect).map(element => [element.id || element.className, box(element)]) });
    }, id)}`); });
const snapshot = (page, id) => until(() => page.evaluate(id => websitePages.get(id)?.opened && !websitePages.get(id).live && !!websitePages.get(id).picture, id), 'The card did not show a snapshot.');
const notice = (page, id, pattern) => until(() => page.evaluate(({ id, source }) => new RegExp(source).test(websitePages.get(id)?.notice?.text || ''), { id, source: pattern.source }), `No notice matches ${pattern}.`);

// WebView2 page zoom changes the site's CSS pixel size. Compare both views in physical pixels.
function fillsCard(page, id, web) {
    return until(async () => {
        const card = await page.evaluate(id => {
            const { width, height } = itemViews.get(id).site.content.getBoundingClientRect();
            return { width: width * devicePixelRatio, height: height * devicePixelRatio, ratio: devicePixelRatio,
                zoom: websitePage(findItem(id))?.live?.zoom };
        }, id);
        const site = await web.evaluate(() => ({ width: innerWidth * devicePixelRatio, height: innerHeight * devicePixelRatio, ratio: devicePixelRatio }));
        if (Math.abs(card.width - site.width) <= 2 + site.ratio && Math.abs(card.height - site.height) <= 2 + site.ratio
            && Math.abs(site.ratio / card.ratio - card.zoom) < .01) return card;
        return false;
    }, 'The page does not fill its card at the card zoom.');
}

test('a site that refuses framing opens in a card, is interactive, and is saved, hidden, restored, and closed', windows, async t => {
    const { origin } = await serve(t), { h, page, count, site } = await start(t);
    await page.locator('#website-tool').click();
    await page.locator('#website-url').fill('file:///C:/Windows/win.ini');
    await page.locator('#website-form button[type=submit]').click();
    assert.match(await page.locator('#website-error').textContent(), /Only HTTP and HTTPS/);
    await page.locator('#website-url').fill(origin.replace('http://', ''));
    await page.locator('#website-form button[type=submit]').click();
    const id = await page.evaluate(() => { const { id } = workspace.items[0]; __showWebsite(id); return id; });
    await live(page, id);
    const web = await site(`${origin}/`);
    await web.locator('#count').click();
    assert.equal(await web.evaluate(() => window.clicks), 1);
    assert.equal(await count(), 1);
    // The page fills the card's content area, at the display's scale.
    await fillsCard(page, id, web);

    // Moving away and back keeps the running page; its card shows a picture meanwhile.
    await page.evaluate(() => { workspace.camera.x -= 5000; renderCamera(); });
    await snapshot(page, id);
    await page.evaluate(() => { workspace.camera.x += 5000; renderCamera(); });
    await live(page, id);
    assert.equal(await web.evaluate(() => window.clicks), 1);

    // Zoom scales the page with its card, and the lowest zoom shows only pictures.
    await page.evaluate(id => __showWebsite(id, .6), id);
    await live(page, id);
    assert.equal((await fillsCard(page, id, web)).zoom, .6);
    await page.evaluate(() => { workspace.camera.z = .45; renderCamera(); });
    await snapshot(page, id);
    await screenshot(page, 'website-snapshot');
    await page.evaluate(() => { fitCanvas(); });
    await live(page, id);

    // Switching canvases hides the page without closing it.
    await page.evaluate(() => { createCanvas('Other'); });
    await snapshot(page, id);
    assert.equal(await count(), 1);
    await page.evaluate(() => switchCanvas(canvasStates[0].id));
    await live(page, id);

    // Navigation inside the page is what the workspace saves.
    await web.evaluate(() => { location.href = '/next'; });
    await until(() => page.evaluate(({ id, url }) => findItem(id).text === url, { id, url: `${origin}/next` }), 'The new address was not kept.');
    await until(() => page.evaluate(id => websitePages.get(id).back, id), 'Back did not become available.');
    await page.evaluate(id => itemViews.get(id).site.back.click(), id);
    await until(() => page.evaluate(({ id, url }) => findItem(id).text === url, { id, url: `${origin}/` }), 'Back did not return.');
    await page.evaluate(({ id, url }) => navigateWebsite(findItem(id), url), { id, url: `${origin}/saved` });
    await until(() => page.evaluate(({ id, url }) => websitePages.get(id).title === '/saved' && findItem(id).text === url, { id, url: `${origin}/saved` }), 'The address bar did not navigate.');
    const saved = await page.evaluate(() => workspaceSnapshot());
    const item = saved.items.find(item => item.id === id);
    assert.equal(item.type, 'note'); assert.equal(item.website, true); assert.equal(item.text, `${origin}/saved`);
    assert.equal(JSON.stringify(saved).includes('data:image'), false, 'Pictures are never saved.');

    // A duplicate is a separate page. Closing both frees them.
    // On a small screen its offset puts it under a toolbar, where a page does not open.
    const copy = await page.evaluate(id => {
        select(id); duplicateSelection();
        const copy = workspace.items.find(item => item.id !== id).id;
        __showWebsite(copy);
        return copy;
    }, id);
    await until(async () => {
        // The page that just navigated can still report the keyboard, which brings its card back over the duplicate.
        await page.evaluate(copy => { if (selected !== copy) select(copy); }, copy);
        return await count() === 2;
    }, 'The duplicate did not open.');
    await page.evaluate(() => { for (const item of [...workspace.items]) closeWebsite(item); });
    await until(async () => await count() === 0, 'Closed cards kept their pages.');
    await page.evaluate(saved => loadWorkspace(saved), saved);
    await live(page, id);
    assert.equal(await count(), 1);
    assert.equal(await page.evaluate(id => websitePages.get(id).title, id), '/saved');
    assert.deepEqual(h.errors, []);
});

test('a website cannot reach the app or leave HTTP, and every blocked request is explained', windows, async t => {
    const { origin, requests } = await serve(t), { page, count, site } = await start(t);
    const id = await add(page, `${origin}/`);
    await live(page, id);
    // Before the test connects to the website browser: its connection handles downloads itself.
    await page.evaluate(({ id, url }) => navigateWebsite(findItem(id), url), { id, url: `${origin}/file` });
    await notice(page, id, /download/);
    await until(() => page.evaluate(({ id, url }) => findItem(id).text === url, { id, url: `${origin}/` }), 'The address did not return to the page.');
    const web = await site(`${origin}/`);
    const reach = await web.evaluate(async () => {
        const attempt = async task => { try { return String(await task()); } catch (error) { return `blocked: ${error.name}`; } };
        return {
            globals: ['__TAURI__', '__TAURI_INTERNALS__', 'terminalCanvas', 'ipc'].filter(name => name in window),
            // Accepted and dropped: web messages are off and nothing listens. Host objects are off too.
            hostObject: await attempt(() => { window.chrome.webview.postMessage('{"cmd":"initialize"}'); return window.chrome.webview.hostObjects.sync.app.name; }),
            ipc: await attempt(async () => (await fetch('http://ipc.localhost/initialize', { method: 'POST', body: '{}' })).status),
            app: await attempt(async () => (await fetch('http://tauri.localhost/index.html')).status),
            asset: await attempt(async () => (await fetch('http://tc-asset.localhost/images/a.png')).status)
        };
    });
    assert.deepEqual(reach.globals, []);
    for (const key of ['hostObject', 'ipc', 'app', 'asset']) assert.match(reach[key], /^blocked/, `${key}: ${reach[key]}`);

    const blocked = async (script, pattern) => {
        await page.evaluate(id => { websitePages.get(id).notice = null; }, id);
        // A user gesture, so the browser's own popup and protocol blocking is not what stops it.
        await web.evaluate(script => { document.querySelector('#count').onclick = new Function(script); }, script);
        await web.mouse.click(140, 70);
        await notice(page, id, pattern);
        assert.equal(web.url(), `${origin}/`);
    };
    await blocked(`window.open('/popup')`, /new window/);
    assert.equal(await page.evaluate(id => websitePages.get(id).notice.target, id), `${origin}/popup`);
    assert.equal(requests.includes('/popup'), false);
    await blocked(`navigator.geolocation.getCurrentPosition(() => {}, () => {})`, /your location/);
    await blocked(`location.href = 'tc-fixture-app:open'`, /another app|not HTTP/);
    await blocked(`location.href = 'http://user:secret@127.0.0.1:1/'`, /not HTTP/);
    // The page asks to close itself; only the card's button does that.
    await web.evaluate(() => { window.close(); });
    assert.equal(await count(), 1);
    // Requests the renderer itself sends are checked again by the host.
    for (const url of ['file:///C:/', 'javascript:alert(1)', 'http://tauri.localhost@evil.example/']) {
        const error = await page.evaluate(url => invoke('website-command', { id: 'x', action: 'navigate', url }).then(() => null, error => error.message), url);
        assert.equal(error, 'Invalid website request.', url);
    }
    // "Open here" follows the blocked window in the same card.
    await blocked(`window.open('/popup')`, /new window/);
    await page.evaluate(id => itemViews.get(id).site.noticeOpen.dispatchEvent(new MouseEvent('click')), id);
    await until(() => page.evaluate(({ id, url }) => findItem(id).text === url, { id, url: `${origin}/popup` }), 'Open here did not navigate.');
});

test('a page gives way to everything drawn above it, and the keyboard moves predictably', windows, async t => {
    const { origin } = await serve(t), { h, page, count, site } = await start(t);
    const id = await add(page, `${origin}/`);
    await live(page, id);
    const web = await site(`${origin}/`);
    const cover = async (name, show, hide) => {
        await page.evaluate(show); await snapshot(page, id).catch(error => { throw new Error(`${name}: ${error.message}`); });
        await page.evaluate(hide); await live(page, id).catch(error => { throw new Error(`${name} closed: ${error.message}`); });
    };
    await cover('dialog', () => $('#info-dialog').showModal(), () => $('#info-dialog').close());
    await cover('canvas menu', () => { const area = viewport.getBoundingClientRect(); openCanvasMenu({ x: area.left + area.width / 2, y: area.top + area.height / 2 }); }, () => closeCanvasMenu());
    await cover('note above', () => { const { x, y } = viewportCenterWorld(); addItem({ ...makeItem('note', { x, y, w: 90, h: 90 }) }); }, () => undo());
    await cover('line across', () => { const { x, y } = viewportCenterWorld(); addItem({ id: newId(), type: 'line', start: { x: x - 900, y }, end: { x: x + 900, y }, arrow: false }); }, () => undo());

    // A drag shows the picture until the card rests again.
    const bar = await page.evaluate(id => { const box = itemViews.get(id).site.state.getBoundingClientRect(), item = itemViews.get(id).element.getBoundingClientRect(); return { x: item.left + 3, y: box.top + 2 }; }, id);
    await ensureFocus(page);
    const before = await page.evaluate(id => findItem(id).x, id);
    await page.mouse.move(bar.x, bar.y); await page.mouse.down(); await page.mouse.move(bar.x - 60, bar.y - 10, { steps: 4 });
    await until(() => page.evaluate(id => !websitePages.get(id).live, id), 'The page stayed live while moving.');
    await page.mouse.up();
    await live(page, id);
    assert.notEqual(await page.evaluate(id => findItem(id).x, id), before);

    // Enter types in the selected website; the page keeps the keys, and leaving returns to the board.
    await page.evaluate(() => viewport.focus());
    await web.evaluate(() => document.querySelector('#field').focus());
    await page.keyboard.press('Enter');
    // The host's own events, because the debugging connection reports every page as focused.
    const focus = () => page.evaluate(id => window.__e2eEvents.filter(event => event.type === 'website' && event.id === id && 'focused' in event).at(-1)?.focused, id);
    await until(async () => await focus() === true, 'The page did not take the keyboard.');
    // Hiding a page that has the keyboard returns it to the board.
    await page.evaluate(() => $('#info-dialog').showModal());
    await until(async () => await focus() === false, 'The board did not take the keyboard back.');
    await page.evaluate(() => $('#info-dialog').close());
    await live(page, id);

    // Focus uses the whole canvas area.
    await page.evaluate(id => { select(id); toggleFocus(); }, id);
    await live(page, id);
    const focusedCard = await fillsCard(page, id, web);
    assert.ok(focusedCard.width / focusedCard.ratio > await page.evaluate(() => viewport.clientWidth - 80), 'Focus did not enlarge the page.');
    await screenshot(page, 'website-focus');
    await page.evaluate(() => toggleFocus());
    await live(page, id);

    // Nine pages: the ninth waits, because every other one is on the visible canvas.
    await page.evaluate(async ({ origin }) => {
        workspace.camera = { x: 0, y: 0, z: 1 };
        for (let index = 1; index < 9; index++) addWebsite(`${origin}/page-${index}`, { x: index * 3000, y: 500 });
    }, { origin });
    for (let index = 1; index < 9; index++) {
        const other = await page.evaluate(index => { const { id } = workspace.items[index]; __showWebsite(id); return id; }, index);
        if (index < 8) await live(page, other);
        else await until(() => page.evaluate(id => websitePages.get(id).limited, other), 'The ninth website was not held back.');
    }
    assert.equal(await count(), 8);
    // Nine pages on two canvases: the one unused longest on the hidden canvas closes.
    await page.evaluate(({ origin }) => { createCanvas('More'); __showWebsite(addWebsite(`${origin}/more`, viewportCenterWorld()).id); }, { origin });
    await live(page, await page.evaluate(() => workspace.items[0].id));
    assert.equal(await count(), 8);
    assert.equal(await page.evaluate(id => websitePages.get(id).opened, id), false);
    assert.deepEqual(h.errors, []);
});

test('Reload loads the page again, and Offload closes it until it is resumed', windows, async t => {
    const { origin, requests } = await serve(t), { h, page, count, site } = await start(t);
    const id = await add(page, `${origin}/`);
    await live(page, id);
    const web = await site(`${origin}/`);
    await web.locator('#count').click();
    const loads = () => requests.filter(url => url === '/').length, before = loads();
    const press = name => page.evaluate(({ id, name }) => itemViews.get(id).site[name].click(), { id, name });
    await press('reload');
    await until(() => loads() === before + 1, 'Reload did not request the page.');
    await until(() => web.evaluate(() => window.clicks === 0).catch(() => false), 'Reload kept the old page.');
    await live(page, id);
    await press('offload');
    await until(async () => await count() === 0, 'Offload kept the page.');
    await screenshot(page, 'website-offloaded');
    await new Promise(resolve => setTimeout(resolve, 600));
    assert.equal(await count(), 0, 'The page opened again by itself.');
    await press('offload');
    await live(page, id);
    assert.equal(await count(), 1);
    assert.equal(loads(), before + 2);
    assert.deepEqual(h.errors, []);
});

test('tabs keep their own running pages, along the top and down the left side', windows, async t => {
    const { origin } = await serve(t), { h, page, count, site } = await start(t);
    const id = await add(page, `${origin}/`);
    const front = () => until(() => page.evaluate(id => { const shown = websitePage(findItem(id)); return !!shown?.live && !shown.loading; }, id), 'The tab in front did not become live.');
    await front();
    const web = await site(`${origin}/`);
    await web.locator('#count').click();
    await page.locator('.website-bar [aria-label^="New tab"]').click();
    // The empty tab shows at once, in place of the page, and typing goes to its address.
    assert.deepEqual(await page.locator('.website-tab-label').allTextContents(), ['Fixture home', 'New tab']);
    await until(() => page.evaluate(id => !websitePages.get(id).live, id), 'The page still covers the empty tab.');
    assert.match(await page.locator('.website-message').textContent(), /^Search Google or enter an address/);
    await screenshot(page, 'website-empty-tab');
    await page.keyboard.type(`${origin}/second`);
    await page.keyboard.press('Enter');
    await front();
    assert.equal(await count(), 2);
    const second = await site(`${origin}/second`);
    // The page fills what the list of tabs leaves, on either side.
    const fits = () => fillsCard(page, id, second);
    await fits();
    await until(() => page.evaluate(id => [...itemViews.get(id).site.tabList.children].map(tab => tab.textContent).join() === 'Fixture home,/second', id), 'The tabs did not show their titles.');
    await screenshot(page, 'website-tabs-top');
    const { width } = await page.evaluate(id => itemViews.get(id).site.content.getBoundingClientRect().toJSON(), id);
    await page.evaluate(id => itemViews.get(id).site.tabSide.click(), id);
    await until(() => page.evaluate(({ id, width }) => itemViews.get(id).site.content.getBoundingClientRect().width < width - 80, { id, width }), 'The tabs did not move to the side.');
    await front(); await fits();
    await screenshot(page, 'website-tabs-left');
    // A real click on the first tab returns to its running page.
    await page.locator('.website-tab-label').first().click();
    await front();
    assert.equal(await page.evaluate(id => findItem(id).text, id), `${origin}/`);
    assert.equal(await web.evaluate(() => window.clicks), 1);
    // The saved tabs pass the host's checks and come back, each page opening when it is chosen.
    const saved = await page.evaluate(() => workspaceSnapshot());
    assert.equal(saved.items[0].tabs.length, 2);
    await page.locator('.website-tab-close').nth(1).click();
    await until(async () => await count() === 1, 'The closed tab kept its page.');
    assert.equal(await page.evaluate(id => itemViews.get(id).site.strip.hidden, id), true);
    await page.evaluate(saved => loadWorkspace(saved), saved);
    await front();
    assert.equal(await count(), 1);
    assert.equal(await page.evaluate(id => itemViews.get(id).site.main.classList.contains('vertical'), id), true);
    assert.deepEqual(h.errors, []);
});

test('F12 opens developer tools for the selected website only', windows, async t => {
    const { origin } = await serve(t), { h, page, count, devtools } = await start(t);
    const id = await add(page, `${origin}/`);
    await live(page, id);
    await page.evaluate(() => { setSelection([]); viewport.focus(); });
    await page.keyboard.press('F12');
    await page.evaluate(id => select(id), id);
    assert.equal(await devtools(), 0);
    await page.keyboard.press('F12');
    await until(async () => await devtools() === 1, 'The developer tools did not open.');
    // They belong to the page, and close with it.
    await page.evaluate(id => closeWebsite(findItem(id)), id);
    await until(async () => await count() === 0 && await devtools().catch(() => 0) === 0, 'The developer tools outlived their page.');
    assert.deepEqual(h.errors, []);
});

test('a pinned website keeps its page in the dock, whatever the canvas does, and is restored there', windows, async t => {
    const { origin } = await serve(t), { h, page, count, site } = await start(t);
    const id = await add(page, `${origin}/`);
    await live(page, id);
    const web = await site(`${origin}/`);
    await web.locator('#count').click();
    await page.evaluate(id => itemViews.get(id).site.pin.click(), id);
    const docked = async () => {
        await live(page, id);
        const { content, dock } = await page.evaluate(id => {
            const box = element => { const { left, top, right, bottom, width } = element.getBoundingClientRect(); return { left, top, right, bottom, width }; };
            return { content: box(itemViews.get(id).site.content), dock: box($('#dock')) };
        }, id);
        assert.ok(content.left >= dock.left && content.right <= dock.right && content.top >= dock.top && content.bottom <= dock.bottom, JSON.stringify({ content, dock }));
        await fillsCard(page, id, web);
        return content;
    };
    await docked();
    assert.equal(await web.evaluate(() => window.clicks), 1, 'Pinning keeps the running page.');
    await screenshot(page, 'website-pinned');
    // The canvas moves, zooms out, and gets a card over the old place; the page stays live.
    await page.evaluate(() => { workspace.camera = { x: -5000, y: 300, z: .4 }; renderCamera(); addItem(makeItem('note', { x: 0, y: 0, w: 200, h: 200 })); });
    await docked();
    // A dialog still hides it.
    await page.evaluate(() => $('#info-dialog').showModal());
    await snapshot(page, id);
    await page.evaluate(() => $('#info-dialog').close());
    // The page follows the dock's width.
    const wide = (await docked()).width;
    await page.evaluate(() => { resizeDock(120); changed(); });
    assert.ok((await docked()).width > wide + 60);

    // Dragging its bar onto the canvas unpins it.
    const saved = await page.evaluate(() => workspaceSnapshot());
    assert.equal(saved.canvases[0].dock, undefined);
    assert.equal(saved.canvases[0].websiteDock.layout.cardId, id);
    const grip = await page.evaluate(id => { const box = itemViews.get(id).element.getBoundingClientRect(), area = viewport.getBoundingClientRect(); return { x: box.left + 3, y: box.top + 20, toX: area.left + area.width / 2, toY: area.top + area.height / 2 }; }, id);
    await ensureFocus(page);
    await page.mouse.move(grip.x, grip.y); await page.mouse.down(); await page.mouse.move(grip.toX, grip.toY, { steps: 5 }); await page.mouse.up();
    await until(() => page.evaluate(id => !isPinned(id) && itemViews.get(id).element.parentElement === world, id), 'The website was not unpinned.');

    // Opening what was saved pins the page again.
    const checked = await page.evaluate(async saved => { await loadWorkspace(saved); return isPinned(saved.items[0].id); }, saved);
    assert.equal(checked, true);
    await live(page, id);
    await page.evaluate(id => closeWebsite(findItem(id)), id);
    await until(async () => await count() === 0, 'The closed website kept its page.');
    assert.equal(await page.evaluate(() => $('#dock').hidden), true);
    assert.deepEqual(h.errors, []);
});

test('words typed in an address bar are completed by a suggestion server, which never sees an address', windows, async t => {
    const asked = [];
    const server = http.createServer((request, response) => {
        const query = new URL(request.url, 'http://x').searchParams.get('q');
        asked.push({ query, headers: Object.keys(request.headers) });
        response.writeHead(200, { 'content-type': 'text/javascript; charset=UTF-8' });
        response.end(JSON.stringify([query, [query, `${query} อากาศ`, `${query} two`], [], {}]));
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
    const { origin } = await serve(t);
    const { h, page } = await start(t, { env: { TC_E2E_SUGGEST_URL: `http://127.0.0.1:${server.address().port}/complete` } });
    const id = await add(page, `${origin}/`);
    await live(page, id);
    const address = page.locator('.website-address'), rows = page.locator('.website-suggestions:visible li');
    await address.fill('');
    await address.pressSequentially('rust');
    await until(async () => await rows.count() === 3, 'The suggestions did not show.');
    await snapshot(page, id);
    await screenshot(page, 'website-search-suggestions');
    assert.equal(await rows.first().textContent(), 'rustSearch with Google');
    await page.keyboard.press('ArrowDown');
    assert.equal(await address.inputValue(), 'rust อากาศ');
    await page.keyboard.press('Escape'); await page.keyboard.press('Escape');
    await live(page, id);
    assert.equal(asked.at(-1).query, 'rust');
    assert.ok(asked.every(({ headers }) => !headers.includes('cookie') && !headers.includes('referer')));

    // An address is not sent, and Enter opens a search. The engine is a local one, so nothing leaves the computer.
    const before = asked.length;
    await address.fill(`${origin}/private`);
    await new Promise(resolve => setTimeout(resolve, 400));
    assert.equal(asked.length, before);
    await page.evaluate(url => { websiteLibrary.search = { name: 'Local', url }; }, `${origin}/find?q=%s`);
    await address.fill('two words');
    await page.keyboard.press('Enter');
    await until(() => page.evaluate(({ id, url }) => findItem(id).text === url, { id, url: `${origin}/find?q=two%20words` }), 'The search did not open.');
    await live(page, id);
    assert.deepEqual(h.errors, []);
});

// A stand-in for an installed 1Password, in the browser folders test builds read instead of the user's.
async function installBrowser(profile, version) {
    const edge = path.join(profile, 'home/browsers/Microsoft/Edge/User Data'), folder = path.join(edge, 'Default/Extensions/dppgmdbiimibapkepcbdbmkaabgiofem', `${version}_0`);
    const write = async (file, value) => { await fs.mkdir(path.dirname(file), { recursive: true }); await fs.writeFile(file, typeof value === 'string' ? value : JSON.stringify(value)); };
    await write(path.join(edge, 'Local State'), { profile: { info_cache: { Default: { name: 'Fixture' } } } });
    await write(path.join(edge, 'Default/Preferences'), { default_search_provider_data: { template_url_data: { short_name: 'Fixture search', url: 'http://127.0.0.1:9/find?q={searchTerms}' } } });
    await write(path.join(edge, 'Default/Bookmarks'), { roots: { bookmark_bar: { children: [{ name: 'Fixture docs', url: 'https://docs.example/' }, { name: 'Script', url: 'javascript:1' }] } } });
    // The key keeps the ID the same in every folder, as the real extension's does.
    await write(path.join(folder, 'manifest.json'), { manifest_version: 3, name: 'Fixture', version, action: { default_popup: 'popup.html' }, permissions: ['storage', 'tabs'],
        key: 'MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEA' + 'q'.repeat(341) + 'QIDAQAB', background: { service_worker: 'worker.js' },
        content_scripts: [{ matches: ['<all_urls>'], js: ['content.js'] }] });
    await write(path.join(folder, 'content.js'), `document.documentElement.dataset.extension = '${version}';`);
    await write(path.join(folder, 'popup.html'), '<!doctype html><title>Fixture vault</title><body>Vault');
    await write(path.join(folder, 'worker.js'), `
        chrome.runtime.onMessage.addListener((message, sender, reply) => {
            async function handle() {
                if (message === 'open-page') {
                    await chrome.storage.local.set({ kept: 1 });
                    await chrome.tabs.create({ url: 'popup.html?second' });
                    return true;
                }
                return (await chrome.storage.local.get('kept')).kept;
            }
            handle().then(value => reply({ value }), error => reply({ error: error.message }));
            return true;
        });
    `);
}
test('settings import from a browser: bookmarks, searches, sign-ins that last, and an extension that updates', windows, async t => {
    const { origin } = await serve(t);
    let first = await start(t), { h, page } = first;
    const menu = async (page, id) => { await page.locator('#settings').click(); await page.locator(id).click(); };
    await installBrowser(h.profile, '1.0');
    await menu(page, '#browser-setup');
    await page.locator('#browser-dialog[open]').waitFor();
    assert.match(await page.locator('#browser-bookmarks-detail').textContent(), /^1 found/);
    assert.match(await page.locator('#browser-search-detail').textContent(), /^Fixture search/);
    assert.match(await page.locator('#browser-one-password-detail').textContent(), /^Version 1\.0/);
    await screenshot(page, 'browser-import');
    await page.locator('#browser-import').click();
    await until(() => page.evaluate(() => !$('#browser-dialog').open || $('#browser-error').textContent), 'The import did not finish.');
    assert.equal(await page.locator('#browser-error').textContent(), '');
    assert.equal(await page.evaluate(() => websiteTarget('two words')), 'http://127.0.0.1:9/find?q=two%20words');

    const id = await add(page, `${origin}/`);
    await live(page, id);
    let web = await first.site(`${origin}/`);
    assert.equal(await web.evaluate(() => document.documentElement.dataset.extension), '1.0', 'the extension runs in the page');
    await web.evaluate(() => { document.cookie = 'kept=1; max-age=86400'; });
    // Typing suggests bookmarks over a picture of the page, which is live again once the list closes.
    const address = page.locator('.website-address');
    await address.fill('');
    await address.pressSequentially('fixture');
    await snapshot(page, id);
    await screenshot(page, 'website-suggestions');
    await page.keyboard.press('ArrowDown');
    assert.equal(await page.locator('.website-suggestions [aria-selected=true]').textContent(), 'Fixture docshttps://docs.example/');
    await page.keyboard.press('Escape');
    assert.equal(await address.inputValue(), 'fixture', 'Escape closes only the list');
    await page.keyboard.press('Escape');
    assert.equal(await address.inputValue(), `${origin}/`);
    await live(page, id);
    await page.evaluate(url => { websiteLibrary.bookmarks[0].url = url; }, `${origin}/bookmarked`);
    await address.fill('');
    await address.pressSequentially('fixture');
    await page.keyboard.press('ArrowDown'); await page.keyboard.press('Enter');
    await until(() => page.evaluate(({ id, url }) => findItem(id).text === url, { id, url: `${origin}/bookmarked` }), 'The bookmark did not open.');
    await live(page, id);
    web = await first.site(`${origin}/bookmarked`);

    // The button opens the extension's window once. A website cannot open it.
    const vaults = async instance => (await (await fetch(`http://127.0.0.1:${instance.port}/json/list`)).json())
        .filter(target => target.url.includes('/popup.html'));
    const openVault = async instance => {
        await instance.page.locator('.website-bar [aria-label="1Password"]').click();
        return until(async () => (await vaults(instance)).find(target => target.url.endsWith('/popup.html')), 'The extension window did not open.');
    };
    // Sending a message from the extension window also wakes a suspended service worker.
    const sendToWorker = async (instance, target, message) => {
        const popup = await instance.site(target.url);
        const result = await popup.evaluate(message => chrome.runtime.sendMessage(message), message);
        assert.equal(result.error, undefined);
        return result.value;
    };
    const vault = await openVault(first);
    await page.evaluate(() => invoke('website-settings', { action: 'one-password' }));
    await web.evaluate(url => { window.open(url); }, vault.url);
    await notice(page, id, /Blocked a new window/);
    assert.equal((await vaults(first)).length, 1);
    // The extension itself can open its pages.
    assert.equal(await sendToWorker(first, vault, 'open-page'), true);
    await until(async () => (await vaults(first)).some(target => target.url.endsWith('/popup.html?second')), 'The extension could not open its page.');
    await new Promise(resolve => setTimeout(resolve, 1500));

    // The next start keeps the sign-in, and follows the browser's update of the extension.
    await first.stop();
    await installBrowser(h.profile, '1.1');
    const second = await start(t, { clean: false });
    page = second.page;
    await until(() => page.evaluate(() => websiteLibrary.search?.name === 'Fixture search'), 'The import was not kept.');
    await until(async () => JSON.parse(await fs.readFile(path.join(h.profile, 'browser-import.json'), 'utf8')).onePassword.version === '1.1', 'The extension was not updated.');
    const again = await add(page, `${origin}/`);
    await live(page, again);
    web = await second.site(`${origin}/`);
    assert.match(await web.evaluate(() => document.cookie), /kept=1/);
    assert.equal(await web.evaluate(() => document.documentElement.dataset.extension), '1.1');
    const updatedVault = await openVault(second);
    assert.equal(await sendToWorker(second, updatedVault, 'read-storage'), 1, 'an update keeps the extension signed in');

    // Signing out clears cookies, and removing the import takes the extension away.
    await menu(page, '#website-sign-out');
    await page.locator('#confirm-ok').click();
    await until(async () => !/kept=1/.test(await web.evaluate(() => document.cookie)), 'The cookies were not removed.');
    await menu(page, '#browser-setup');
    await page.locator('#browser-forget').click();
    await until(() => page.evaluate(() => !$('#browser-dialog').open && !websiteLibrary.onePassword), 'The import was not removed.');
    await page.evaluate(id => reloadWebsite(findItem(id)), again);
    await until(() => web.evaluate(() => document.readyState === 'complete' && !document.documentElement.dataset.extension).catch(() => false), 'The extension still runs.');
});
