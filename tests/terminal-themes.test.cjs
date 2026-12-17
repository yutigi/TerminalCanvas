const test = require('node:test');
const assert = require('node:assert/strict');
const themes = require('../src/terminal-themes.js');
const styles = require('../src/item-styles.js');
const ansi = ['black', 'red', 'green', 'yellow', 'blue', 'magenta', 'cyan', 'white',
    'brightBlack', 'brightRed', 'brightGreen', 'brightYellow', 'brightBlue', 'brightMagenta', 'brightCyan', 'brightWhite'];
const rgb = hex => hex.slice(1, 7).match(/../g).map(part => parseInt(part, 16) / 255);
const luminance = hex => rgb(hex).map(c => c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4)
    .reduce((sum, c, i) => sum + c * [.2126, .7152, .0722][i], 0);
const contrast = (a, b) => (Math.max(luminance(a), luminance(b)) + .05) / (Math.min(luminance(a), luminance(b)) + .05);
const blend = (a, b, weight) => '#' + rgb(a).map((v, i) => Math.round((v * weight + rgb(b)[i] * (1 - weight)) * 255).toString(16).padStart(2, '0')).join('');

// Ports of popular themes keep their published palettes, whose dim blacks and low-contrast accents are part
// of their look (Solarized is low-contrast by design); they are checked separately below.
// Every port names an accent for the app; the Terminal Canvas themes use their cursor instead.
const PORTED = Object.keys(themes).filter(id => themes[id].accent);

test('every offered theme has a full palette and readable text, cursor, and ANSI colors', () => {
    // Custom is the workspace's own palette, so it has no built-in one.
    assert.deepEqual([...Object.keys(themes), 'custom'], styles.TERMINAL_THEMES);
    for (const [id, theme] of Object.entries(themes)) {
        if (PORTED.includes(id)) continue;
        for (const key of ['background', 'foreground', 'cursor', 'selectionBackground', ...ansi]) {
            assert.match(theme[key], /^#[0-9a-f]{6}([0-9a-f]{2})?$/i, `${id}.${key}`);
        }
        for (const key of ['foreground', 'cursor', ...ansi]) {
            // Preserve Current exactly: black and brightBlack are its original subdued colors.
            const minimum = id === 'current' && key === 'black' ? 1.3 : id === 'current' && key === 'brightBlack' ? 3.7 : 4.5;
            assert.ok(contrast(theme[key], theme.background) >= minimum, `${id}.${key}: ${contrast(theme[key], theme.background).toFixed(2)}`);
        }
        const selection = theme.selectionBackground.length === 9
            ? blend(theme.selectionBackground, theme.background, parseInt(theme.selectionBackground.slice(7), 16) / 255)
            : theme.selectionBackground;
        assert.ok(contrast(theme.selectionForeground || theme.foreground, selection) >= 4.5, `${id} selection`);
        if (theme.cursorAccent) assert.ok(contrast(theme.cursorAccent, theme.cursor) >= 4.5);
    }
});

test('titles and action/status colors remain legible on each tinted title bar', () => {
    const palette = ['#e59a91', '#e8b07a', '#dfc68c', '#b5d69a', '#94b5e8', '#baa0da', '#9ca3b1'];
    for (const color of palette) {
        const background = blend(color, '#242a32', .2);
        assert.ok(contrast('#f0f4fa', background) >= 4.5, color);
        assert.ok(contrast('#8d98a9', background) >= 3, `action icons on ${color}`);
        assert.ok(contrast('#c8d1dc', background) >= 4.5, `idle status on ${color}`);
        assert.ok(contrast('#c8ecb5', background) >= 4.5, `running status on ${color}`);
    }
});

test('both theme menus offer every theme, in order', () => {
    const html = require('node:fs').readFileSync(require('node:path').join(__dirname, '../src/index.html'), 'utf8');
    for (const id of ['workspace-theme', 'terminal-theme']) {
        const menu = html.match(new RegExp(`<select id="${id}">(.*?)</select>`))[1];
        const values = [...menu.matchAll(/<option value="([^"]*)"/g)].map(match => match[1]).filter(Boolean);
        assert.deepEqual(values, styles.TERMINAL_THEMES, id);
    }
});

test('ported themes keep full palettes, readable text, and an accent the app can put text on', () => {
    // Spot checks against the published palettes guard against accidental edits.
    assert.deepEqual([themes.dracula.background, themes.dracula.magenta, themes.nord.cyan, themes['solarized-dark'].yellow, themes['gruvbox-dark'].brightYellow],
        ['#282a36', '#ff79c6', '#88c0d0', '#b58900', '#fabd2f']);
    assert.deepEqual([themes['catppuccin-latte'].background, themes['rose-pine'].magenta, themes['kanagawa-wave'].blue, themes['ayu-mirage'].yellow, themes['night-owl'].background],
        ['#eff1f5', '#c4a7e7', '#7e9cd8', '#facc6e', '#011627']);
    assert.equal(PORTED.length, 41);
    for (const id of PORTED) {
        const theme = themes[id];
        for (const key of ['background', 'foreground', 'cursor', 'cursorAccent', 'selectionBackground', 'accent', ...ansi]) {
            assert.match(theme[key], /^#[0-9a-f]{6}$/i, `${id}.${key}`);
        }
        // Solarized Light's own body text is its lowest, at 4.1.
        assert.ok(contrast(theme.foreground, theme.background) >= 4, `${id} text`);
        // The app's primary buttons put the background color on the accent, and outlines use it on the background.
        assert.ok(contrast(theme.accent, theme.background) >= 4.5, `${id} accent: ${contrast(theme.accent, theme.background).toFixed(2)}`);
        // Some published terminal palettes select with the text color itself; those draw selected text in the background color.
        if (theme.selectionForeground) assert.match(theme.selectionForeground, /^#[0-9a-f]{6}$/i, `${id}.selectionForeground`);
        const selected = contrast(theme.selectionForeground || theme.foreground, theme.selectionBackground);
        assert.ok(selected >= 3, `${id} selection: ${selected.toFixed(2)}`);
    }
});

test('light themes darken the item palette so colored labels, shapes, and lines stay legible', () => {
    const css = require('node:fs').readFileSync(require('node:path').join(__dirname, '../src/styles.css'), 'utf8');
    const palette = Object.fromEntries([...css.matchAll(/\.app-light :is\(\[data-color="(\w+)"\],\.color-\1\)\{--item-color:(#[0-9a-f]{6})\}/g)].map(match => [match[1], match[2]]));
    assert.deepEqual(Object.keys(palette), styles.COLORS);
    // The canvas is the theme background darkened 4%, as `.app-themed.app-light` mixes it.
    const canvas = hex => '#' + rgb(hex).map(v => Math.round(v * .96 * 255).toString(16).padStart(2, '0')).join('');
    const light = Object.entries(themes).filter(([, theme]) => luminance(theme.background) > .5);
    assert.ok(light.length >= 4);
    for (const [id, theme] of light) {
        for (const [color, value] of Object.entries(palette)) {
            for (const surface of [theme.background, canvas(theme.background)]) {
                assert.ok(contrast(value, surface) >= 4.5, `${color} on ${id}: ${contrast(value, surface).toFixed(2)}`);
            }
        }
    }
});

test('Dracula Official matches the Dracula palette and names its own interface colors', () => {
    const official = themes['dracula-official'], { ui, accent, ...palette } = official;
    const { accent: _, ...dracula } = themes.dracula;
    assert.deepEqual(palette, dracula, 'the terminal palette is the official Dracula one');
    assert.equal(accent, '#ff79c6');
    for (const [area, colors] of Object.entries(ui)) {
        for (const [key, value] of Object.entries(colors)) assert.match(value, /^#[0-9a-f]{6}$/, `${area}.${key}`);
    }
    assert.ok(contrast(ui.app['button-fg'], ui.app.button) >= 4.5, 'button text');
    assert.ok(contrast(official.foreground, ui.app.panel) >= 4.5 && contrast(official.foreground, ui.card.header) >= 4.5, 'text on bars');
});

test('the custom theme names every color a built-in theme passes to the terminal and the app', () => {
    const keys = new Set(Object.values(themes).flatMap(theme => Object.keys(theme)));
    for (const key of ['background', 'foreground', 'cursor', 'selectionBackground', 'accent', ...ansi]) assert.ok(keys.has(key), key);
    assert.deepEqual(styles.CUSTOM_THEME_KEYS, ['background', 'foreground', 'cursor', 'selectionBackground', 'accent', ...ansi]);
});
