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
const PORTED = ['dracula', 'one-dark', 'monokai', 'solarized-dark', 'solarized-light', 'nord', 'gruvbox-dark', 'tokyo-night', 'catppuccin-mocha', 'github-dark'];

test('every offered theme has a full palette and readable text, cursor, and ANSI colors', () => {
    assert.deepEqual(Object.keys(themes), styles.TERMINAL_THEMES);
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
    for (const id of PORTED) {
        const theme = themes[id];
        for (const key of ['background', 'foreground', 'cursor', 'cursorAccent', 'selectionBackground', 'accent', ...ansi]) {
            assert.match(theme[key], /^#[0-9a-f]{6}$/i, `${id}.${key}`);
        }
        // Solarized Light's own body text is its lowest, at 4.1.
        assert.ok(contrast(theme.foreground, theme.background) >= 4, `${id} text`);
        // The app's primary buttons put the background color on the accent, and outlines use it on the background.
        assert.ok(contrast(theme.accent, theme.background) >= 4.5, `${id} accent: ${contrast(theme.accent, theme.background).toFixed(2)}`);
    }
});
