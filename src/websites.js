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
// What is open now, by page ID (see `websiteKey`). Never saved, and kept when a card's elements are rebuilt.
const websitePages = new Map();
const websitesLive = () => !!bridge && !bridge.remote && ['win32', 'darwin'].includes(pointerPlatform);
const websiteItems = () => canvasStates.flatMap(canvas => canvas.board.items).filter(isWebsite);
/* Each tab is a page of its own. `item.text` is always the address of the tab in front, and `item.tabs`
   exists only once a card has had a second tab. Tab 0, the first, keeps the card's ID for its page. */
const WEBSITE_TAB_LIMIT = 32;
const websiteTabs = item => item.tabs || [{ id: 0, url: item.text }];
const websiteTabId = item => (item.tabs ? item.tab : 0);
const websiteKey = (item, id = websiteTabId(item)) => (id ? `${item.id}-${id}` : item.id);
// A card's empty tab, at the end of its list until an address is entered: `{ active, text }` by card ID.
// It has no address to save, so it lasts for the session only.
const EMPTY_TAB = 'new';
const emptyTabs = new Map();
const emptyTabShown = item => !!emptyTabs.get(item.id)?.active;
// The tabs as listed, and the one the card shows, counting the empty one.
const listedTabs = item => (emptyTabs.has(item.id) ? [...websiteTabs(item), { id: EMPTY_TAB }] : websiteTabs(item));
const shownTabId = item => (emptyTabShown(item) ? EMPTY_TAB : websiteTabId(item));
const websiteTyped = item => (emptyTabShown(item) ? emptyTabs.get(item.id).text : item.text);
// The page of the tab in front.
const websitePage = item => websitePages.get(websiteKey(item));
// The card and tab a page belongs to.
function websiteOwner(key) {
    for (const item of websiteItems()) for (const tab of websiteTabs(item)) if (websiteKey(item, tab.id) === key) return { item, tab };
    return null;
}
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
// The engine words are searched with: Google, unless another was imported.
const GOOGLE_SEARCH = { name: 'Google', url: 'https://www.google.com/search?q=%s' };
const searchEngine = () => websiteLibrary.search || GOOGLE_SEARCH;
const searchAddress = words => websiteUrl(searchEngine().url.replaceAll('%s', encodeURIComponent(words)));
// The words to search for in what was typed in an address bar, or '' when it is an address.
function websiteWords(input) {
    const value = String(input ?? '').trim(), host = value.split(/[/?#]/)[0];
    // As in Chrome, a leading question mark always searches.
    if (value.startsWith('?')) return value.slice(1).trim();
    if (/^(?:site|define|related|filetype|intitle|inurl|intext):/i.test(value)) return value;
    if (/\s/.test(host) || (!/[.:]/.test(host) && !/^localhost$/i.test(host) && (host === value || /\s/.test(value)))) return value;
    // Decimal numbers and email addresses are not websites.
    if (/^\d*\.\d+$/.test(value) || /^[^\s/:@]+@[^\s/:@]+$/.test(value)) return value;
    if (/^[a-z][a-z\d+.-]*:/i.test(value)) return '';
    try { new URL(`https://${value}`); return ''; } catch { return value; }
}
// The address for what was typed in an address bar: a website, or a search.
function websiteTarget(input) {
    const words = websiteWords(input);
    return words ? searchAddress(words) : websiteUrl(input);
}
function websiteLabel(url) {
    try { return new URL(url).host; } catch { return 'Website'; }
}

/* ---------- Taken over from Chrome or Edge ---------- */
let websiteLibrary = { bookmarks: [], search: null, onePassword: null }, websiteProfiles = [], browserBusy = false;
function showWebsiteLibrary(library) {
    websiteLibrary = library;
    for (const item of websiteItems()) renderWebsite(item);
}
// Bookmarks that contain every typed word, those whose title or site starts with it first.
const WEBSITE_SUGGESTIONS = 6;
function matchingBookmarks(input) {
    const text = String(input ?? '').trim().toLowerCase(), words = text.split(/\s+/);
    if (!text) return [];
    const starts = ({ title, url }) => title.toLowerCase().startsWith(text) || websiteLabel(url).replace(/^www\./, '').startsWith(text);
    const found = websiteLibrary.bookmarks.filter(({ title, url }) => { const all = `${title} ${url}`.toLowerCase(); return words.every(word => all.includes(word)); });
    return [...found.filter(starts), ...found.filter(bookmark => !starts(bookmark))].slice(0, WEBSITE_SUGGESTIONS);
}
// Google's suggestions are asked for only while words are typed, never for an address. This is a
// preference of this webview profile, and starts on.
const SUGGEST_PREFERENCE_KEY = 'terminal-canvas.search-suggestions.v1';
const SUGGEST_DELAY = 120;
const WEBSITE_CHOICES = 8;
let searchSuggestions = true;
try { searchSuggestions = JSON.parse(window.localStorage.getItem(SUGGEST_PREFERENCE_KEY)) !== false; }
catch { /* Malformed or unavailable storage keeps the default. */ }
const suggestsSearches = () => searchSuggestions && websitesLive() && /^https:\/\/(?:www\.)?google\.[a-z.]+\/search\?/.test(searchEngine().url);
function renderSearchSuggestions() {
    $('#search-suggestions').setAttribute('aria-checked', String(searchSuggestions));
    $('#search-suggestions-state').textContent = searchSuggestions ? 'On' : 'Off';
}
function toggleSearchSuggestions() {
    searchSuggestions = !searchSuggestions;
    try { window.localStorage.setItem(SUGGEST_PREFERENCE_KEY, JSON.stringify(searchSuggestions)); }
    catch { /* A blocked or full store must not prevent changing the setting. */ }
    renderSearchSuggestions();
    toast(searchSuggestions ? 'Words typed in a website address bar are sent to Google for suggestions.' : 'Nothing is sent to Google until you search.');
}
// What the list under an address field offers: first what Enter opens, then bookmarks and suggested
// searches, and for an address a search for the same text.
function websiteChoices(input, suggested = []) {
    const text = String(input ?? '').trim(), words = websiteWords(text), choices = [];
    if (!text) return choices;
    const add = (title, detail, address, details = {}) => { try { choices.push({ title, detail, url: address(), ...details }); } catch { /* Not an address that can be opened. */ } };
    const search = (title, detail, details) => add(title, detail, () => searchAddress(title), { search: true, ...details });
    const engine = `Search with ${searchEngine().name}`;
    if (words) search(words, engine, { typed: true }); else add(text, 'Open website', () => websiteUrl(text), { typed: true });
    const others = suggested.filter(title => title.toLowerCase() !== words.toLowerCase());
    for (const { title, url } of matchingBookmarks(text).slice(0, others.length ? 3 : WEBSITE_SUGGESTIONS)) add(title || websiteLabel(url), url, () => url);
    for (const title of others.slice(0, WEBSITE_CHOICES - choices.length)) search(title, '');
    if (!words && !/^[a-z][a-z\d+.-]*:\/\//i.test(text) && choices[0]?.typed) search(text, engine);
    return choices;
}
// Shows those choices below an address field while typing. Over a card, the list covers the page, which
// shows its picture until the list closes. Call this before adding other key handlers to the field.
let websiteListSerial = 0, pointerPressed = false;
window.addEventListener('pointerdown', () => { pointerPressed = true; }, true);
for (const type of ['pointerup', 'pointercancel']) window.addEventListener(type, () => { pointerPressed = false; }, true);
function suggestAddresses(input, open) {
    const list = document.createElement('ul'); list.className = 'website-suggestions'; list.hidden = true;
    list.id = `website-suggestions-${++websiteListSerial}`; list.setAttribute('role', 'listbox'); list.setAttribute('aria-label', 'Suggestions');
    for (const [name, value] of [['role', 'combobox'], ['aria-autocomplete', 'list'], ['aria-controls', list.id], ['aria-expanded', 'false']]) input.setAttribute(name, value);
    let shown = [], active = -1, typed = '', suggested = [], asked = 0, timer = 0;
    const mark = index => {
        active = index;
        [...list.children].forEach((row, at) => row.setAttribute('aria-selected', String(at === index)));
        if (index < 0) input.removeAttribute('aria-activedescendant'); else input.setAttribute('aria-activedescendant', `${list.id}-${index}`);
    };
    const show = choices => {
        shown = choices; list.hidden = !shown.length; input.setAttribute('aria-expanded', String(!list.hidden));
        list.replaceChildren(...shown.map(({ title, detail, url, search }, index) => {
            const row = document.createElement('li'), sign = document.createElement('i'), name = document.createElement('span'), about = document.createElement('span');
            row.id = `${list.id}-${index}`; row.setAttribute('role', 'option'); row.title = search ? title : url;
            sign.innerHTML = icon(search ? 'search' : 'globe'); name.textContent = title; about.textContent = detail; row.append(sign, name, about);
            // Before the field loses the keyboard, which closes the list.
            row.addEventListener('pointerdown', event => { event.preventDefault(); event.stopPropagation(); if (event.button === 0) { input.value = url; close(); open(); } });
            return row;
        }));
        mark(shown[0]?.typed ? 0 : -1);
    };
    // Also drops an answer that is still on its way.
    const close = () => { clearTimeout(timer); asked++; suggested = []; show([]); };
    const ask = words => {
        clearTimeout(timer);
        const serial = ++asked;
        if (!words || !suggestsSearches()) return;
        timer = setTimeout(async () => {
            let found;
            // Without a connection, typing works as before.
            try { found = (await invoke('website-settings', { action: 'suggest', text: words })).suggestions; } catch { return; }
            // A choice being made with the arrow keys must not move.
            if (serial !== asked || active > 0 || !Array.isArray(found)) return;
            suggested = found; show(websiteChoices(typed, suggested));
        }, SUGGEST_DELAY);
    };
    input.addEventListener('input', () => {
        typed = input.value;
        const words = websiteWords(typed);
        // Those that still fit stay until the next answer, so the list does not flicker.
        suggested = words && suggestsSearches() ? suggested.filter(title => title.toLowerCase().startsWith(words.toLowerCase())) : [];
        show(websiteChoices(typed, suggested)); ask(words);
    });
    // In the dialog the list pushes the buttons down. It stays until a press on one of them has become a click.
    input.addEventListener('blur', () => {
        if (!pointerPressed) { close(); return; }
        const released = () => {
            for (const type of ['pointerup', 'pointercancel']) window.removeEventListener(type, released, true);
            setTimeout(() => { if (document.activeElement !== input) close(); });
        };
        for (const type of ['pointerup', 'pointercancel']) window.addEventListener(type, released, true);
    });
    input.addEventListener('keydown', event => {
        if (event.isComposing) return;
        if (!shown.length) { if (event.key === 'Enter') close(); return; }
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            mark(event.key === 'ArrowDown' ? (active + 1) % shown.length : (active < 1 ? shown.length : active) - 1);
            const choice = shown[active];
            input.value = choice.typed ? typed : choice.search ? choice.title : choice.url;
        }
        // The field's own Enter then opens the address.
        else if (event.key === 'Enter') { const choice = shown[active]; if (choice && !choice.typed) input.value = choice.url; close(); return; }
        else if (event.key === 'Escape') { input.value = typed; close(); }
        else return;
        event.preventDefault(); event.stopImmediatePropagation();
    });
    return list;
}
async function openBrowserImport() {
    if (!ready || browserBusy || !websitesLive() || document.querySelector('dialog[open]')) return;
    const { profiles } = await invoke('website-settings', { action: 'profiles' });
    if (document.querySelector('dialog[open]')) return;
    websiteProfiles = profiles;
    $('#browser-profile').replaceChildren(...profiles.map(({ id, browser, name }) => {
        const option = document.createElement('option'); option.value = id; option.textContent = `${browser} – ${name}`;
        return option;
    }));
    // Starts with the profile that has the most to offer.
    const best = [...profiles].sort((a, b) => !!b.onePassword - !!a.onePassword || b.bookmarks - a.bookmarks)[0];
    if (best) $('#browser-profile').value = best.id;
    showBrowserError(profiles.length ? '' : 'No Chrome or Edge profile was found on this computer.');
    renderBrowserProfile();
    $('#browser-dialog').showModal();
}
function showBrowserError(message) { $('#browser-error').textContent = message; $('#browser-error').hidden = !message; }
function renderBrowserProfile() {
    const profile = websiteProfiles.find(({ id }) => id === $('#browser-profile').value), { bookmarks, search, onePassword } = websiteLibrary;
    $('#browser-profile').disabled = !profile;
    for (const [name, found, detail] of [
        ['bookmarks', !!profile?.bookmarks, profile?.bookmarks ? `${profile.bookmarks} found. Suggested while you type an address.` : 'None in this profile.'],
        ['search', !!profile, profile ? `${profile.search}. Words typed in an address bar are searched with it.` : ''],
        ['one-password', !!profile?.onePassword, hostPlatform !== 'win32' ? 'Available on Windows only.' : profile?.onePassword ? `Version ${profile.onePassword}. Uses a copy of the extension; you sign in to it once here.` : 'The extension is not installed in this profile.']
    ]) {
        const box = $(`#browser-${name}`);
        box.disabled = !found; box.checked = found;
        $(`#browser-${name}-detail`).textContent = detail;
    }
    $('#browser-forget').hidden = !bookmarks.length && !search && !onePassword;
    renderBrowserImport();
}
function renderBrowserImport() {
    $('#browser-import').disabled = browserBusy || !['bookmarks', 'search', 'one-password'].some(name => $(`#browser-${name}`).checked);
    $('#browser-import').textContent = browserBusy ? 'Importing…' : 'Import';
    $('#browser-forget').disabled = browserBusy;
}
async function changeWebsiteLibrary(request, notice) {
    if (browserBusy) return;
    browserBusy = true; showBrowserError(''); renderBrowserImport();
    try {
        showWebsiteLibrary(await invoke('website-settings', request));
        $('#browser-dialog').close();
        toast(notice);
    } catch (error) {
        // Bookmarks and the search engine may have been imported before 1Password failed.
        showBrowserError(error.message);
        await invoke('website-settings', { action: 'library' }).then(showWebsiteLibrary, () => {});
    } finally { browserBusy = false; renderBrowserImport(); }
}
function importFromBrowser() {
    const [bookmarks, search, onePassword] = ['bookmarks', 'search', 'one-password'].map(name => $(`#browser-${name}`).checked);
    return changeWebsiteLibrary({ action: 'import', profile: $('#browser-profile').value, bookmarks, search, onePassword },
        onePassword ? 'Imported. Sign in to 1Password in its window, then reload open websites.' : 'Imported for website cards.');
}
async function signOutWebsites() {
    if (!websitesLive() || !await confirmAction('Sign out of all websites?', 'This removes the cookies and saved data of every website card. Chrome and Edge are not affected.', 'Sign out')) return;
    await invoke('website-settings', { action: 'sign-out' });
    toast('Signed out. Reload open websites to see it.');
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
        offload: button('power', 'Offload website to free memory', () => { if (websitePage(item)?.offloaded) resumeWebsite(item); else offloadWebsite(item); }),
        address: document.createElement('input'),
        state: document.createElement('span'),
        password: button('lock', '1Password', () => run(() => invoke('website-settings', { action: 'one-password' }))),
        pin: button('pin', 'Pin beside the canvas', () => { if (isPinned(item.id)) unpinTerminal(item.id); else pinTerminal(item.id); }),
        focus: button('maximize', 'Focus website', () => setFocus(focused === item.id ? null : item.id)),
        close: button('x', 'Close website', () => closeWebsite(item)),
        notice: document.createElement('div'),
        noticeText: document.createElement('span'),
        noticeOpen: document.createElement('button'),
        noticeTab: document.createElement('button'),
        main: document.createElement('div'),
        strip: document.createElement('div'),
        tabList: document.createElement('div'),
        tabViews: new Map(),
        newTab: button('plus', 'New tab (Ctrl+T)', () => startWebsiteTab(item)),
        tabSide: button('columns', 'Show tabs on the left', () => toggleWebsiteTabSide(item)),
        content: document.createElement('div'),
        picture: document.createElement('img'),
        message: document.createElement('p')
    };
    site.focus.dataset.action = 'focus';
    const { address, notice, noticeText, noticeOpen, noticeTab, main, strip, tabList, content, picture, message } = site;
    address.className = 'website-address'; address.type = 'text'; address.spellcheck = false;
    address.maxLength = WEBSITE_URL_MAX; address.setAttribute('aria-label', 'Website address');
    address.setAttribute('autocomplete', 'off');
    const openAddress = () => { if (emptyTabShown(item)) openWebsiteTab(item, address.value); else navigateWebsite(item, address.value); };
    const suggestions = suggestAddresses(address, openAddress);
    address.addEventListener('keydown', event => {
        if (event.key === 'Enter' && !event.isComposing) { event.preventDefault(); openAddress(); }
        if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); address.value = websiteTyped(item); viewport.focus({ preventScroll: true }); }
    });
    address.addEventListener('input', () => { if (emptyTabShown(item)) emptyTabs.get(item.id).text = address.value; });
    address.addEventListener('blur', () => { address.value = websiteTyped(item); });
    site.state.className = 'website-state';
    notice.className = 'website-notice'; notice.setAttribute('role', 'status');
    noticeOpen.type = 'button'; noticeOpen.className = 'button'; noticeOpen.textContent = 'Open here';
    noticeOpen.addEventListener('click', event => {
        event.stopPropagation();
        const target = websitePage(item)?.notice?.target;
        if (target) navigateWebsite(item, target);
    });
    noticeTab.type = 'button'; noticeTab.className = 'button'; noticeTab.textContent = 'Open in new tab';
    noticeTab.addEventListener('click', event => {
        event.stopPropagation();
        const page = websitePage(item), target = page?.notice?.target;
        if (target && openWebsiteTab(item, target)) page.notice = null;
    });
    notice.append(noticeText, noticeOpen, noticeTab, button('x', 'Dismiss message', () => {
        const page = websitePage(item);
        if (page) page.notice = null;
        renderWebsite(item);
    }));
    content.className = 'website-content';
    picture.className = 'website-picture'; picture.alt = ''; picture.draggable = false;
    message.className = 'website-message';
    content.append(picture, message);
    main.className = 'website-main'; strip.className = 'website-tabs';
    tabList.className = 'website-tab-list'; tabList.setAttribute('role', 'tablist'); tabList.setAttribute('aria-label', 'Website tabs');
    // A plain wheel scrolls a row of tabs sideways.
    tabList.addEventListener('wheel', event => {
        if (event.ctrlKey || event.metaKey || item.tabSide === 'left' || tabList.scrollWidth <= tabList.clientWidth) return;
        tabList.scrollLeft += event.deltaX || event.deltaY; event.preventDefault(); event.stopPropagation();
    }, { passive: false });
    strip.append(tabList, site.tabSide);
    const body = document.createElement('div'); body.className = 'website-body';
    body.append(notice, content); main.append(strip, body);
    bar.append(site.back, site.forward, site.reload, address, site.state, site.password, site.newTab, site.offload, site.pin, site.focus, site.close, suggestions);
    // Using a control neither drags the card nor pans the canvas, but still selects the card.
    for (const control of [site.back, site.forward, site.reload, address, site.password, site.newTab, site.offload, site.pin, site.focus, site.close, tabList, site.tabSide, notice]) {
        control.addEventListener('pointerdown', event => {
            event.stopPropagation();
            if (event.button === 0 && !focused && selected !== item.id) select(item.id, { type: false });
        });
    }
    view.site = site;
    el.append(bar, main);
    watchWebsites();
}
// One tab in a card's list. Its elements stay while it is open, so a click is never lost to a redraw.
function mountWebsiteTab(item, site, id) {
    const root = document.createElement('div'), label = document.createElement('button'), close = document.createElement('button');
    root.className = 'website-tab'; root.setAttribute('role', 'presentation');
    label.type = 'button'; label.className = 'website-tab-label'; label.setAttribute('role', 'tab');
    label.addEventListener('click', event => { event.stopPropagation(); showWebsiteTab(item, id); enterWebsite(item); });
    label.addEventListener('keydown', event => {
        if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
        const ids = listedTabs(item).map(tab => tab.id), at = ids.indexOf(id), vertical = item.tabSide === 'left';
        const target = { [vertical ? 'ArrowUp' : 'ArrowLeft']: ids.at(at - 1), [vertical ? 'ArrowDown' : 'ArrowRight']: ids[(at + 1) % ids.length], Home: ids[0], End: ids.at(-1) }[event.key];
        if (event.key === 'Delete') closeWebsiteTab(item, id);
        else if (target !== undefined) showWebsiteTab(item, target);
        else return;
        event.preventDefault(); event.stopPropagation();
        site.tabViews.get(shownTabId(item))?.label.focus({ preventScroll: true });
    });
    close.type = 'button'; close.className = 'website-tab-close'; close.innerHTML = icon('x'); close.tabIndex = -1;
    close.addEventListener('click', event => { event.stopPropagation(); closeWebsiteTab(item, id); viewport.focus({ preventScroll: true }); });
    root.addEventListener('auxclick', event => { if (event.button === 1) { event.preventDefault(); event.stopPropagation(); closeWebsiteTab(item, id); } });
    root.append(label, close);
    return { root, label, close };
}
function renderWebsiteTabs(item, site) {
    const tabs = listedTabs(item), active = shownTabId(item), vertical = item.tabSide === 'left', readOnly = !!bridge?.remote;
    site.newTab.disabled = readOnly;
    site.strip.hidden = tabs.length < 2;
    site.main.classList.toggle('vertical', vertical);
    site.tabList.setAttribute('aria-orientation', vertical ? 'vertical' : 'horizontal');
    const side = vertical ? 'Show tabs along the top' : 'Show tabs on the left';
    site.tabSide.innerHTML = icon(vertical ? 'rows' : 'columns'); site.tabSide.title = side; site.tabSide.setAttribute('aria-label', side);
    site.tabSide.disabled = readOnly;
    for (const id of [...site.tabViews.keys()]) if (!tabs.some(tab => tab.id === id)) site.tabViews.delete(id);
    for (const { id, url } of tabs) {
        let view = site.tabViews.get(id);
        if (!view) site.tabViews.set(id, view = mountWebsiteTab(item, site, id));
        const page = websitePages.get(websiteKey(item, id)), name = id === EMPTY_TAB ? 'New tab' : page?.title || websiteTabLabel(url), current = id === active;
        view.root.classList.toggle('active', current);
        view.label.textContent = name; view.label.title = url ? `${name}\n${url}` : name;
        view.label.setAttribute('aria-selected', String(current)); view.label.tabIndex = current ? 0 : -1;
        view.label.disabled = view.close.disabled = readOnly;
        view.close.title = 'Close tab'; view.close.setAttribute('aria-label', `Close tab ${name}`);
    }
    // Tabs are only added and removed, never reordered, so the elements move only when the list changes.
    const roots = tabs.map(tab => site.tabViews.get(tab.id).root);
    if (roots.length !== site.tabList.children.length || roots.some((root, index) => site.tabList.children[index] !== root)) site.tabList.replaceChildren(...roots);
    if (site.shownTab !== active) { site.shownTab = active; revealWebsiteTab(site.tabList, site.tabViews.get(active).root); }
}
// Scrolls the list itself; `scrollIntoView` would also scroll the canvas.
function revealWebsiteTab(list, tab) {
    for (const [offset, size, view, scroll] of [['offsetLeft', 'offsetWidth', 'clientWidth', 'scrollLeft'], ['offsetTop', 'offsetHeight', 'clientHeight', 'scrollTop']]) {
        if (tab[offset] < list[scroll]) list[scroll] = tab[offset];
        else if (tab[offset] + tab[size] > list[scroll] + list[view]) list[scroll] = tab[offset] + tab[size] - list[view];
    }
}
function websiteTabLabel(url) {
    try { const { host, pathname } = new URL(url); return pathname === '/' ? host : host + pathname; } catch { return 'Website'; }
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
    const empty = emptyTabShown(item), page = empty ? null : websitePage(item), open = !!page?.opened, readOnly = websiteReadOnly();
    renderWebsiteTabs(item, site);
    if (document.activeElement !== site.address) site.address.value = websiteTyped(item);
    site.address.placeholder = `Search ${searchEngine().name} or enter an address`; site.address.setAttribute('aria-label', empty ? 'Address for the new tab' : 'Website address');
    site.address.title = empty ? '' : page?.title || item.text;
    site.address.readOnly = !!bridge?.remote;
    site.password.hidden = !websiteLibrary.onePassword;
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
    site.noticeOpen.hidden = site.noticeTab.hidden = !page?.notice?.target;
    site.picture.hidden = !page?.picture;
    if (page?.picture && site.picture.src !== page.picture) site.picture.src = page.picture;
    site.message.textContent = empty ? `Search ${searchEngine().name} or enter an address above.` : websiteMessage(page);
    site.message.hidden = !site.message.textContent;
}

/* ---------- Actions ---------- */
function setWebsiteAddress(item, url, id = websiteTabId(item)) {
    const tab = websiteTabs(item).find(tab => tab.id === id);
    if (!tab || tab.url === url) return;
    tab.url = url;
    if (id === websiteTabId(item)) item.text = url;
    placeDockGhost(item);
    changed();
}
// IDs are never used again while the app runs, or a new tab could take over a closed tab's page.
let websiteTabSerial = 0;
function showWebsiteTab(item, id) {
    const tab = listedTabs(item).find(tab => tab.id === id);
    if (bridge?.remote || !tab || id === shownTabId(item)) return;
    const empty = emptyTabs.get(item.id);
    if (empty) empty.active = id === EMPTY_TAB;
    // Nothing to save: the card's address stays as it is.
    if (id === EMPTY_TAB || id === websiteTabId(item)) { renderWebsite(item); watchWebsites(); return; }
    item.tab = id; item.text = tab.url;
    placeDockGhost(item);
    changed(); renderWebsite(item); watchWebsites();
}
// Opens an address in a new tab after the one in front, or in the empty tab when that is shown. False when it could not.
function openWebsiteTab(item, input) {
    if (bridge?.remote) return false;
    let url;
    try { url = websiteTarget(input); } catch (error) { toast(error.message); return false; }
    const tabs = websiteTabs(item);
    if (tabs.length >= WEBSITE_TAB_LIMIT) { toast(`A website card can have up to ${WEBSITE_TAB_LIMIT} tabs.`); return false; }
    const id = websiteTabSerial = Math.max(websiteTabSerial, ...tabs.map(tab => tab.id)) + 1;
    if (!item.tabs) Object.assign(item, { tabs, tab: 0 });
    const empty = emptyTabShown(item);
    tabs.splice(empty ? tabs.length : tabs.findIndex(tab => tab.id === item.tab) + 1, 0, { id, url });
    if (empty) emptyTabs.delete(item.id);
    if (websitesLive()) websitePages.set(websiteKey(item, id), { opened: false, live: null, used: 0 });
    showWebsiteTab(item, id);
    enterWebsite(item);
    viewport.focus({ preventScroll: true });
    return true;
}
// Closes a tab and shows the one after it, or the last. A card's only tab closes the card, which undo restores.
function closeWebsiteTab(item, id = shownTabId(item)) {
    if (bridge?.remote) return;
    if (id === EMPTY_TAB) { emptyTabs.delete(item.id); renderWebsite(item); watchWebsites(); return; }
    const tabs = websiteTabs(item), at = tabs.findIndex(tab => tab.id === id);
    if (at < 0) return;
    // A card is saved by its address, so it cannot be left with the empty tab alone.
    if (tabs.length === 1 && emptyTabs.has(item.id)) { toast('Enter an address in the new tab first, or close that tab.'); return; }
    if (tabs.length === 1) { closeWebsite(item); return; }
    if (id === item.tab) {
        const next = tabs[at + 1] || tabs[at - 1];
        if (emptyTabShown(item)) Object.assign(item, { tab: next.id, text: next.url });
        else showWebsiteTab(item, next.id);
    }
    tabs.splice(at, 1);
    changed(); renderWebsite(item); watchWebsites();
}
function toggleWebsiteTabSide(item) {
    if (bridge?.remote || !item.tabs) return;
    if (item.tabSide === 'left') delete item.tabSide; else item.tabSide = 'left';
    changed(); renderWebsite(item); watchWebsites();
}
// Shows a card's empty tab, adding it first, and waits for its address. A card has at most one.
function startWebsiteTab(item) {
    if (!itemViews.get(item.id)?.site || bridge?.remote) return;
    if (!emptyTabs.has(item.id)) {
        if (websiteTabs(item).length >= WEBSITE_TAB_LIMIT) { toast(`A website card can have up to ${WEBSITE_TAB_LIMIT} tabs.`); return; }
        emptyTabs.set(item.id, { active: false, text: '' });
    }
    showWebsiteTab(item, EMPTY_TAB);
    editWebsiteAddress(item);
}
// Ctrl+T, Ctrl+W, Ctrl+Tab, and Ctrl+Shift+Tab, from a page or with its card selected.
function websiteTabShortcut(item, key) {
    if (key === 't') { startWebsiteTab(item); return; }
    if (key === 'w') closeWebsiteTab(item);
    else {
        const ids = listedTabs(item).map(tab => tab.id), at = ids.indexOf(shownTabId(item));
        showWebsiteTab(item, key === 'NextTab' ? ids[(at + 1) % ids.length] : ids.at(at - 1));
    }
    viewport.focus({ preventScroll: true });
    if (findItem(item.id)) enterWebsite(item);
}
function navigateWebsite(item, input) {
    if (bridge?.remote) return;
    let url;
    try { url = websiteTarget(input); } catch (error) { toast(error.message); return; }
    const page = websitePage(item);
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
    if (!websitePage(item)?.opened) return;
    run(() => invoke('website-command', { id: websiteKey(item), action, ...details }));
}
function reloadWebsite(item) {
    const page = websitePage(item);
    if (page?.offloaded) resumeWebsite(item);
    else if (page?.failed) { page.failed = null; renderWebsite(item); watchWebsites(); }
    else websiteCommand(item, 'reload');
}
// Closes the page to free its memory and keeps the card. Unlike a page closed to make room, it opens
// again only when asked. Its picture goes too, since it may be older than what the page last showed.
function offloadWebsite(item) {
    const page = websitePage(item);
    if (!page?.opened) return;
    // Its other tabs close too, and open again when chosen.
    for (const { id } of websiteTabs(item)) {
        const other = websitePages.get(websiteKey(item, id));
        if (other && other !== page) Object.assign(other, { opened: false, live: null, back: false, forward: false, loading: false, picture: null });
    }
    Object.assign(page, { offloaded: true, opened: false, live: null, back: false, forward: false, loading: false, picture: null, notice: null, focusUntil: 0, focusAfterSync: false });
    renderWebsite(item); watchWebsites();
}
function resumeWebsite(item) {
    const page = websitePage(item);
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
    if (emptyTabShown(item)) { editWebsiteAddress(item); return; }
    const page = websitePage(item);
    if (!page || page.failed) return;
    resumeWebsite(item);
    page.focusUntil = performance.now() + WEBSITE_FOCUS_WAIT;
    watchWebsites();
}
// Ctrl+L, from a page or with its card selected.
function editWebsiteAddress(item) {
    const address = itemViews.get(item?.id)?.site?.address;
    if (!address) return false;
    address.value = websiteTyped(item);
    address.focus({ preventScroll: true }); address.select();
    return true;
}
// F12, from a page or with its card selected. False when no website is meant, so the key stays unused.
function openWebsiteDevtools(item) {
    if (!isWebsite(item) || !websitesLive()) return false;
    if (emptyTabShown(item)) toast('Enter an address in the new tab first.');
    else if (websitePage(item)?.opened) websiteCommand(item, 'devtools');
    else if (websitePage(item)?.offloaded) toast('Resume this website first.');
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
    try { url = websiteTarget($('#website-url').value); }
    catch (error) { $('#website-error').textContent = error.message; $('#website-error').hidden = false; $('#website-url').focus(); return; }
    $('#website-dialog').close();
    addWebsite(url, websitePoint);
}
function addWebsite(url, point) {
    const { w, h } = ITEM_DEFAULTS.website;
    return addItem({ id: newId(), type: 'note', x: clampCoordinate(Math.round(point.x - w / 2)), y: clampCoordinate(Math.round(point.y - h / 2)), w, h, text: url, website: true });
}

/* ---------- Which pages are open and live ---------- */
const WEBSITE_OVERLAYS = '.canvas-toolbar,.create-toolbar,.style-toolbar,.terminal-style,.minimap,.canvas-menu,.settings-menu,.exit-focus,.split-layout,.remote-banner,.website-suggestions,#update-announcement,#toast,#dock-drop,#canvas-pane-drop';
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
// Makes room for another page by closing the one unused longest in a tab or canvas that is not shown.
function makeWebsiteRoom() {
    if ([...websitePages.values()].filter(page => page.opened).length < WEBSITE_LIMIT) return true;
    const shown = new Set(canvasStates.filter(isCanvasVisible).flatMap(canvas => canvas.board.items).filter(isWebsite).map(item => websiteKey(item)));
    const hidden = [...websitePages].filter(([key, page]) => page.opened && !shown.has(key)).map(([, page]) => page).sort((a, b) => a.used - b.used);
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
    const items = websiteItems(), tabs = items.flatMap(item => websiteTabs(item).map(tab => ({ item, tab, pageKey: websiteKey(item, tab.id) })));
    const kept = new Set(tabs.map(({ pageKey }) => pageKey));
    for (const id of [...websitePages.keys()]) if (!kept.has(id)) websitePages.delete(id);
    for (const id of [...emptyTabs.keys()]) if (!items.some(item => item.id === id)) emptyTabs.delete(id);
    const shown = ready && !boardGesture() ? workspace.items.filter(isWebsite) : [];
    const area = shown.length ? viewport.getBoundingClientRect() : null;
    const overlays = shown.length ? [...document.querySelectorAll(WEBSITE_OVERLAYS)].map(element => {
        const rect = visibleRect(element), canvas = element.closest('.viewport');
        if (!rect || !canvas) return rect;
        // Toolbars can extend past a narrow canvas, but the viewport clips them at its edge.
        const clip = canvas.getBoundingClientRect();
        const left = Math.max(rect.left, clip.left), right = Math.min(rect.right, clip.right);
        const top = Math.max(rect.top, clip.top), bottom = Math.min(rect.bottom, clip.bottom);
        return left < right && top < bottom ? { left, right, top, bottom } : null;
    }).filter(Boolean) : [];
    const views = new Map(shown.map(item => [item.id, websiteView(item, area, overlays, window.devicePixelRatio || 1)]));
    for (const { item, tab, pageKey } of tabs) {
        let page = websitePages.get(pageKey);
        if (!page) websitePages.set(pageKey, page = { opened: false, live: null, used: 0 });
        const view = (tab.id === shownTabId(item) && views.get(item.id)) || null, key = JSON.stringify(view), before = `${page.opened}${!!page.live}${!!page.limited}`;
        if (key !== page.place) { page.place = key; page.since = now; page.live = null; }
        if (view && !page.live && !page.failed && !page.offloaded && now - page.since >= WEBSITE_SETTLE) {
            if (!page.opened) {
                page.limited = !makeWebsiteRoom();
                if (!page.limited) Object.assign(page, { opened: true, url: tab.url, loading: true });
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
    const page = websitePages.get(event.id), owner = page && websiteOwner(event.id);
    if (!owner) return;
    const { item, tab } = owner;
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
    if (event.url) setWebsiteAddress(item, event.url, tab.id);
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
    if (['t', 'w', 'NextTab', 'PreviousTab'].includes(key)) { websiteTabShortcut(item, key); return; }
    viewport.focus({ preventScroll: true });
    if (key !== 'e') viewport.dispatchEvent(new KeyboardEvent('keydown', { key, ctrlKey: true, shiftKey: true, bubbles: true, cancelable: true }));
}
