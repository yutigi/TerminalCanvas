/* Website cards (#107): live web pages on the board. Loaded after items.js; functions read renderer
   state when called.

   A card is saved as a sticky note whose text is the page's address, marked with `website: true`, so
   older versions still open the workspace. The page itself is a native view the desktop host owns. It
   sits above this whole document and ignores CSS, so this file decides which pages may be live: one
   that is moving, partly out of view, covered, or zoomed out too far shows a picture of itself. */
'use strict';
const WEBSITE_LIMIT = 8;
const WEBSITE_URL_MAX = 4096;
const WEBSITE_ZOOM_MIN = .5;
// How long a card must hold still before its page is live again.
const WEBSITE_SETTLE = 150;
const isWebsite = item => item?.type === 'note' && item.website === true;
// What is open now, by card ID. Never saved, and kept when a card's elements are rebuilt.
const websitePages = new Map();
const websitesLive = () => !!bridge && !bridge.remote && ['win32', 'darwin'].includes(pointerPlatform);
const websiteItems = () => canvasStates.flatMap(canvas => canvas.board.items).filter(isWebsite);
const findWebsite = id => websiteItems().find(item => item.id === id);
const websiteReadOnly = () => !!bridge?.remote && !remoteController();

// The address to open for what was typed. Without a scheme, this computer's own servers use HTTP.
function websiteUrl(input) {
    let value = String(input ?? '').trim();
    if (!value) throw new Error('Enter a website address.');
    if (!/^[a-z][a-z\d+.-]*:/i.test(value) || /^[\w.-]+:\d+(?:[/?#]|$)/.test(value)) {
        const local = /^(?:localhost|[\w.-]+\.localhost|127(?:\.\d+){3}|\[::1\])(?:[:/?#]|$)/i.test(value);
        value = `${local ? 'http' : 'https'}://${value}`;
    }
    let url;
    try { url = new URL(value); } catch { throw new Error('Enter a valid website address, such as https://example.com.'); }
    if (!['http:', 'https:'].includes(url.protocol) || !url.hostname) throw new Error('Only HTTP and HTTPS websites can be opened.');
    if (url.username || url.password) throw new Error('Remove the user name and password from the address.');
    if (url.href.length > WEBSITE_URL_MAX) throw new Error('This address is too long.');
    return url.href;
}
function websiteLabel(url) {
    try { return new URL(url).host; } catch { return 'Website'; }
}

/* ---------- The card ---------- */
function mountWebsite(item, el, view) {
    const button = (name, label, action) => {
        const control = document.createElement('button');
        control.type = 'button'; control.className = 'icon-button'; control.innerHTML = icon(name);
        control.title = label; control.setAttribute('aria-label', label);
        control.addEventListener('click', event => { event.stopPropagation(); action(); });
        return control;
    };
    const bar = document.createElement('div'); bar.className = 'website-bar';
    const site = {
        back: button('back', 'Back', () => websiteCommand(item, 'back')),
        forward: button('forward', 'Forward', () => websiteCommand(item, 'forward')),
        reload: button('refresh', 'Reload', () => reloadWebsite(item)),
        offload: button('power', 'Offload website to free memory', () => { if (websitePages.get(item.id)?.offloaded) resumeWebsite(item); else offloadWebsite(item); }),
        address: document.createElement('input'),
        state: document.createElement('span'),
        pin: button('pin', 'Pin beside the canvas', () => { if (isPinned(item.id)) unpinTerminal(item.id); else pinTerminal(item.id); }),
        focus: button('maximize', 'Focus website', () => setFocus(focused === item.id ? null : item.id)),
        close: button('x', 'Close website', () => closeWebsite(item)),
        notice: document.createElement('div'),
        noticeText: document.createElement('span'),
        noticeOpen: document.createElement('button'),
        content: document.createElement('div'),
        picture: document.createElement('img'),
        message: document.createElement('p')
    };
    site.focus.dataset.action = 'focus';
    const { address, notice, noticeText, noticeOpen, content, picture, message } = site;
    address.className = 'website-address'; address.type = 'text'; address.spellcheck = false;
    address.maxLength = WEBSITE_URL_MAX; address.setAttribute('aria-label', 'Website address');
    address.setAttribute('autocomplete', 'off');
    address.addEventListener('keydown', event => {
        if (event.key === 'Enter' && !event.isComposing) { event.preventDefault(); navigateWebsite(item, address.value); }
        if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); address.value = item.text; viewport.focus({ preventScroll: true }); }
    });
    address.addEventListener('blur', () => { address.value = item.text; });
    site.state.className = 'website-state';
    notice.className = 'website-notice'; notice.setAttribute('role', 'status');
    noticeOpen.type = 'button'; noticeOpen.className = 'button'; noticeOpen.textContent = 'Open here';
    noticeOpen.addEventListener('click', event => {
        event.stopPropagation();
        const target = websitePages.get(item.id)?.notice?.target;
        if (target) navigateWebsite(item, target);
    });
    notice.append(noticeText, noticeOpen, button('x', 'Dismiss message', () => {
        const page = websitePages.get(item.id);
        if (page) page.notice = null;
        renderWebsite(item);
    }));
    content.className = 'website-content';
    picture.className = 'website-picture'; picture.alt = ''; picture.draggable = false;
    message.className = 'website-message';
    content.append(picture, message);
    bar.append(site.back, site.forward, site.reload, address, site.state, site.offload, site.pin, site.focus, site.close);
    // Using a control neither drags the card nor pans the canvas, but still selects the card.
    for (const control of [site.back, site.forward, site.reload, address, site.offload, site.pin, site.focus, site.close, notice]) {
        control.addEventListener('pointerdown', event => {
            event.stopPropagation();
            if (event.button === 0 && !focused && selected !== item.id) select(item.id, { type: false });
        });
    }
    view.site = site;
    el.append(bar, notice, content);
    watchWebsites();
}
function websiteMessage(page) {
    if (bridge?.remote) return 'Websites open in the desktop app. This card keeps its place and address.';
    if (!websitesLive()) return 'Live websites are available on Windows and macOS only. This card keeps its place and address.';
    if (page?.failed) return `${page.failed} Select Reload to try again.`;
    if (page?.offloaded) return 'Offloaded to free memory. Select Resume or Reload to open this page again.';
    if (page?.limited) return `${WEBSITE_LIMIT} websites are already open. Close or offload one to open this page.`;
    if (page?.picture) return '';
    return page?.opened ? 'Loading…' : 'Zoom in and bring the whole card into view to open this website.';
}
function renderWebsite(item) {
    const site = itemViews.get(item.id)?.site;
    if (!site) return;
    const page = websitePages.get(item.id), open = !!page?.opened, readOnly = websiteReadOnly();
    if (document.activeElement !== site.address) site.address.value = item.text;
    site.address.title = page?.title || item.text;
    site.address.readOnly = !!bridge?.remote;
    site.focus.disabled = !websitesLive();
    site.back.disabled = !open || !page.back;
    site.forward.disabled = !open || !page.forward;
    site.reload.disabled = !websitesLive() || (!open && !page?.failed && !page?.offloaded);
    const offloaded = !!page?.offloaded;
    site.offload.disabled = !open && !offloaded;
    site.offload.title = offloaded ? 'Resume website' : 'Offload website to free memory';
    site.offload.setAttribute('aria-label', site.offload.title); site.offload.setAttribute('aria-pressed', String(offloaded));
    site.close.disabled = readOnly;
    const pinned = isPinned(item.id);
    site.pin.title = pinned ? 'Unpin from the dock' : 'Pin beside the canvas';
    site.pin.setAttribute('aria-label', site.pin.title); site.pin.setAttribute('aria-pressed', String(pinned));
    const focusLabel = focused === item.id ? 'Back to canvas' : 'Focus website';
    site.focus.title = focusLabel; site.focus.setAttribute('aria-label', focusLabel);
    site.state.textContent = !open ? '' : page.loading ? 'Loading…' : page.live ? '' : 'Snapshot';
    site.state.title = site.state.textContent === 'Snapshot' ? 'This is a picture of the page. The page itself shows again when the whole card is in view, at 50% zoom or more, with nothing over it.' : '';
    site.notice.hidden = !page?.notice;
    if (page?.notice) site.noticeText.textContent = page.notice.text;
    site.noticeOpen.hidden = !page?.notice?.target;
    site.picture.hidden = !page?.picture;
    if (page?.picture && site.picture.src !== page.picture) site.picture.src = page.picture;
    site.message.textContent = websiteMessage(page);
    site.message.hidden = !site.message.textContent;
}

/* ---------- Actions ---------- */
function setWebsiteAddress(item, url) {
    if (item.text === url) return;
    item.text = url;
    placeDockGhost(item);
    changed();
}
function navigateWebsite(item, input) {
    if (bridge?.remote) return;
    let url;
    try { url = websiteUrl(input); } catch (error) { toast(error.message); return; }
    const page = websitePages.get(item.id);
    setWebsiteAddress(item, url);
    if (page) {
        page.notice = null;
        page.failed = null;
        page.offloaded = false;
        websiteCommand(item, 'navigate', { url });
        enterWebsite(item);
    }
    viewport.focus({ preventScroll: true });
    renderWebsite(item); watchWebsites();
}
function websiteCommand(item, action, details = {}) {
    if (!websitePages.get(item.id)?.opened) return;
    run(() => invoke('website-command', { id: item.id, action, ...details }));
}
function reloadWebsite(item) {
    const page = websitePages.get(item.id);
    if (page?.offloaded) resumeWebsite(item);
    else if (page?.failed) { page.failed = null; renderWebsite(item); watchWebsites(); }
    else websiteCommand(item, 'reload');
}
// Closes the page to free its memory and keeps the card. Unlike a page closed to make room, it opens
// again only when asked. Its picture goes too, since it may be older than what the page last showed.
function offloadWebsite(item) {
    const page = websitePages.get(item.id);
    if (!page?.opened) return;
    Object.assign(page, { offloaded: true, opened: false, live: null, back: false, forward: false, loading: false, picture: null, notice: null, focusUntil: 0, focusAfterSync: false });
    renderWebsite(item); watchWebsites();
}
function resumeWebsite(item) {
    const page = websitePages.get(item.id);
    if (!page?.offloaded) return;
    page.offloaded = false;
    renderWebsite(item); watchWebsites();
}
function closeWebsite(item) {
    if (websiteReadOnly() || boardBusy()) return;
    if (focused === item.id) setFocus(null);
    recordHistory(); removeItems([item.id]);
    viewport.focus({ preventScroll: true });
}
// Types in a website once its page is live. A page that takes longer does not take the keyboard later.
const WEBSITE_FOCUS_WAIT = 2000;
function enterWebsite(item) {
    const page = websitePages.get(item.id);
    if (!page || page.failed) return;
    resumeWebsite(item);
    page.focusUntil = performance.now() + WEBSITE_FOCUS_WAIT;
    watchWebsites();
}
// Ctrl+L, from a page or with its card selected.
function editWebsiteAddress(item) {
    const address = itemViews.get(item?.id)?.site?.address;
    if (!address) return false;
    address.focus({ preventScroll: true }); address.select();
    return true;
}
// F12, from a page or with its card selected. False when no website is meant, so the key stays unused.
function openWebsiteDevtools(item) {
    if (!isWebsite(item) || !websitesLive()) return false;
    if (websitePages.get(item.id)?.opened) websiteCommand(item, 'devtools');
    else if (websitePages.get(item.id)?.offloaded) toast('Resume this website first.');
    else toast('Open this website first: zoom in and bring the whole card into view.');
    return true;
}
let websitePoint = null;
function openWebsiteDialog(point = null) {
    if (!ready || focused || boardBusy() || websiteReadOnly()) return;
    closeCanvasMenu();
    websitePoint = point || viewportCenterWorld();
    $('#website-url').value = ''; $('#website-error').hidden = true;
    $('#website-dialog').showModal(); $('#website-url').focus();
}
function submitWebsite() {
    let url;
    try { url = websiteUrl($('#website-url').value); }
    catch (error) { $('#website-error').textContent = error.message; $('#website-error').hidden = false; $('#website-url').focus(); return; }
    $('#website-dialog').close();
    addWebsite(url, websitePoint);
}
function addWebsite(url, point) {
    const { w, h } = ITEM_DEFAULTS.website;
    return addItem({ id: newId(), type: 'note', x: clampCoordinate(Math.round(point.x - w / 2)), y: clampCoordinate(Math.round(point.y - h / 2)), w, h, text: url, website: true });
}

/* ---------- Which pages are open and live ---------- */
const WEBSITE_OVERLAYS = '.canvas-toolbar,.create-toolbar,.style-toolbar,.terminal-style,.minimap,.canvas-menu,.settings-menu,.exit-focus,.split-layout,.remote-banner,#toast,#dock-drop,#canvas-pane-drop';
const visibleRect = element => { const rect = element.getBoundingClientRect(); return rect.width > 0 && rect.height > 0 ? rect : null; };
const rectsOverlap = (a, b) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
const boardGesture = () => activeDrags > 0 || !!minimapDrag || !!canvasDragId || !!draggedDockTab || activeTool !== 'select' || !!document.querySelector('dialog[open]');
// Whether the segment from `a` to `b` touches a rectangle, by clipping it to each side in turn.
function segmentTouches(a, b, rect) {
    let from = 0, to = 1;
    const dx = b.x - a.x, dy = b.y - a.y;
    for (const [delta, room] of [[-dx, a.x - rect.left], [dx, rect.right - a.x], [-dy, a.y - rect.top], [dy, rect.bottom - a.y]]) {
        if (delta === 0) { if (room < 0) return false; continue; }
        const at = room / delta;
        if (delta < 0) from = Math.max(from, at); else to = Math.min(to, at);
        if (from > to) return false;
    }
    return true;
}
// Whether anything on the board or in the app's controls is drawn over `rect`, the page's place on screen.
function websiteCovered(item, content, rect, overlays) {
    if (overlays.some(overlay => rectsOverlap(rect, overlay))) return true;
    // Nothing on the board is drawn over the dock.
    if (!focused && !isPinned(item.id)) {
        const own = itemViews.get(item.id).element, depth = Number(own.style.zIndex) || 0;
        for (const element of world.children) {
            if (element === own || (Number(element.style.zIndex) || 0) < depth || ['line-layer', 'draft', 'selection-box', 'snap-guides'].includes(element.id)) continue;
            const other = visibleRect(element);
            if (other && rectsOverlap(rect, other)) return true;
        }
        const area = viewport.getBoundingClientRect(), { x, y, z } = workspace.camera;
        const onScreen = point => ({ x: area.left + x + point.x * z, y: area.top + y + point.y * z });
        for (const line of workspace.items) {
            if (line.type !== 'line') continue;
            const { start, end } = linePoints(line);
            if (segmentTouches(onScreen(start), onScreen(end), rect)) return true;
        }
    }
    // Anything else that takes the pointer there, such as a control added later.
    return [[.02, .02], [.5, .02], [.98, .02], [.02, .5], [.5, .5], [.98, .5], [.02, .98], [.5, .98], [.98, .98]].some(([across, down]) => {
        const top = document.elementFromPoint(rect.left + rect.width * across, rect.top + rect.height * down);
        return !top || !content.contains(top);
    });
}
// Where a card's page can be live now, or null. `ratio` is the display's physical pixels per CSS pixel.
function websiteView(item, area, overlays, ratio) {
    const view = itemViews.get(item.id), rect = view?.site && visibleRect(view.site.content);
    // A pinned page keeps its size, and stays in view beside a card in Focus.
    const pinned = isPinned(item.id), zoom = focused || pinned ? 1 : workspace.camera.z;
    if (!rect || zoom < WEBSITE_ZOOM_MIN || (focused && focused !== item.id && !pinned)) return null;
    if (pinned) area = $('#dock').getBoundingClientRect();
    if (rect.left < area.left || rect.top < area.top || rect.right > area.right || rect.bottom > area.bottom) return null;
    if (websiteCovered(item, view.site.content, rect, overlays)) return null;
    const x = Math.ceil(rect.left * ratio), y = Math.ceil(rect.top * ratio);
    return { x, y, w: Math.max(1, Math.floor(rect.right * ratio) - x), h: Math.max(1, Math.floor(rect.bottom * ratio) - y), zoom: Math.round(zoom * 1000) / 1000 };
}
// Makes room for another page by closing the one unused longest on a canvas that is not shown.
function makeWebsiteRoom() {
    if ([...websitePages.values()].filter(page => page.opened).length < WEBSITE_LIMIT) return true;
    const hidden = canvasStates.filter(canvas => !isCanvasVisible(canvas)).flatMap(canvas => canvas.board.items)
        .map(item => websitePages.get(item.id)).filter(page => page?.opened).sort((a, b) => a.used - b.used);
    if (!hidden.length) return false;
    Object.assign(hidden[0], { opened: false, live: null, back: false, forward: false, loading: false });
    return true;
}
let websiteFrame = false, websiteWake = 0, websiteObserver = null, websiteSent = '[]', websiteSequence = 0;
// Checks the pages on the next frame, and on each frame after it until everything has come to rest.
// Anything that can move, cover, or uncover a card starts this again, so an idle canvas costs nothing.
function watchWebsites() {
    if (!websitesLive()) return;
    websiteWake = performance.now();
    if (!websiteObserver) {
        websiteObserver = new MutationObserver(watchWebsites);
        websiteObserver.observe(document.body, { subtree: true, attributeFilter: ['class', 'style', 'hidden', 'open', 'd'] });
        for (const list of [world, $('#line-layer')]) websiteObserver.observe(list, { childList: true });
        for (const type of ['resize', 'scroll', 'transitionend', 'pointerup', 'pointercancel', 'dragend']) window.addEventListener(type, watchWebsites, true);
    }
    nextWebsiteCheck();
}
function nextWebsiteCheck() {
    if (websiteFrame) return;
    websiteFrame = true;
    requestAnimationFrame(updateWebsites);
}
function updateWebsites() {
    websiteFrame = false;
    const now = performance.now();
    let waiting = activeDrags > 0;
    const items = websiteItems(), kept = new Set(items.map(item => item.id));
    for (const id of [...websitePages.keys()]) if (!kept.has(id)) websitePages.delete(id);
    const shown = ready && !boardGesture() ? workspace.items.filter(isWebsite) : [];
    const area = shown.length ? viewport.getBoundingClientRect() : null;
    const overlays = shown.length ? [...document.querySelectorAll(WEBSITE_OVERLAYS)].map(visibleRect).filter(Boolean) : [];
    const views = new Map(shown.map(item => [item.id, websiteView(item, area, overlays, window.devicePixelRatio || 1)]));
    for (const item of items) {
        let page = websitePages.get(item.id);
        if (!page) websitePages.set(item.id, page = { opened: false, live: null, used: 0 });
        const view = views.get(item.id) || null, key = JSON.stringify(view), before = `${page.opened}${!!page.live}${!!page.limited}`;
        if (key !== page.place) { page.place = key; page.since = now; page.live = null; }
        if (view && !page.live && !page.failed && !page.offloaded && now - page.since >= WEBSITE_SETTLE) {
            if (!page.opened) {
                page.limited = !makeWebsiteRoom();
                if (!page.limited) Object.assign(page, { opened: true, url: item.text, loading: true });
            }
            if (page.opened) { page.live = view; page.used = now; }
        }
        if (page.focusUntil && (page.live || now > page.focusUntil)) { page.focusAfterSync = !!page.live; page.focusUntil = 0; }
        waiting ||= !!page.focusUntil || (!!view && !page.live && !page.failed && !page.offloaded && !page.limited);
        if (before !== `${page.opened}${!!page.live}${!!page.limited}`) renderWebsite(item);
    }
    sendWebsites();
    if (items.length && (waiting || now - websiteWake < WEBSITE_SETTLE * 2)) nextWebsiteCheck();
}
// Tells the host the whole state whenever it changes; a page that is no longer listed is closed.
function sendWebsites() {
    const pages = [...websitePages].filter(([, page]) => page.opened).map(([id, page]) => ({ id, url: page.url, view: page.live }));
    const sent = JSON.stringify(pages);
    const focusing = [...websitePages].filter(([, page]) => page.focusAfterSync).map(([id, page]) => { page.focusAfterSync = false; return id; });
    if (sent === websiteSent && !focusing.length) return;
    websiteSent = sent;
    run(async () => {
        await invoke('website-sync', { seq: ++websiteSequence, pages });
        for (const id of focusing) await invoke('website-command', { id, action: 'focus' });
    });
}

/* ---------- What the host reports ---------- */
const WEBSITE_NOTICES = {
    popup: () => 'Blocked a new window.',
    permission: event => `Blocked access to ${event.detail}.`,
    download: () => 'Blocked a download. Open the page in your browser to download files.',
    scheme: () => 'Blocked a link that opens another app.',
    address: () => 'Blocked a page that is not HTTP or HTTPS.',
    load: event => `This page could not be opened: ${event.detail}`,
    certificate: () => 'This website’s certificate is not trusted, so it was not opened.'
};
function websiteEvent(event) {
    const item = findWebsite(event.id), page = websitePages.get(event.id);
    if (!item || !page) return;
    if (event.shortcut) { websiteShortcut(item, event.shortcut); return; }
    if (event.focused) {
        // A click in a page selects its card, which this document never sees.
        if (!focused && selected !== item.id && findItem(item.id)) select(item.id, { type: false });
        return;
    }
    // Sent before the host closed the page.
    if (page.offloaded) return;
    for (const key of ['loading', 'back', 'forward', 'title']) if (event[key] !== undefined) page[key] = event[key];
    if (event.loading) page.notice = null;
    if (event.url) setWebsiteAddress(item, event.url);
    if (event.snapshot) page.picture = event.snapshot;
    if (event.blocked) page.notice = { text: WEBSITE_NOTICES[event.blocked]?.(event) || 'Blocked a request.', target: event.target || null };
    if (event.inspectable !== undefined) {
        page.notice = { text: event.inspectable ? 'Ready to inspect. In Safari, open the Develop menu, choose this Mac, then this page.' : 'Inspecting a website needs macOS 13.3 or later.', target: null };
    }
    if (event.failed) {
        // The host closed the page. Reload opens it again at its current address.
        Object.assign(page, { failed: event.failed, opened: false, live: null, back: false, forward: false, loading: false, picture: null });
        watchWebsites();
    }
    renderWebsite(item);
}
// The few app shortcuts that work while a page has the keyboard. The host has already returned it here,
// except for F12, which leaves it with the page.
function websiteShortcut(item, key) {
    if (!findItem(item.id)) return;
    if (key === 'l') { editWebsiteAddress(item); return; }
    if (key === 'F12') { openWebsiteDevtools(item); return; }
    if (!focused) select(item.id, { type: false });
    viewport.focus({ preventScroll: true });
    if (key !== 'e') viewport.dispatchEvent(new KeyboardEvent('keydown', { key, ctrlKey: true, shiftKey: true, bubbles: true, cancelable: true }));
}
