const assert = require('node:assert/strict');
const test = require('node:test');
const { Terminal } = require('@xterm/xterm');
const { references, linksForLine } = require('../src/terminal-image-links.js');

test('session output links local image paths and skips URLs and non-image filenames', () => {
    const text = 'Saved /tmp/project files/screenshot.png and `C:\\Work folder\\chart.JPEG`. '
        + 'Read(./charts/chart.webp) "drafts/a chart.svg" ~/images/a.gif ./my\\ chart.png '
        + 'file:///tmp/some%20image.png https://example.com/a.png //example.com/a.png '
        + 'smb://server/a.png \\\\server\\images\\a.png /tmp/chart.png.exe';
    const found = references(text);
    assert.deepEqual(found.map(({ path }) => path), [
        '/tmp/project files/screenshot.png', 'C:\\Work folder\\chart.JPEG', './charts/chart.webp',
        'drafts/a chart.svg', '~/images/a.gif', './my chart.png', 'file:///tmp/some%20image.png'
    ]);
    assert.deepEqual(found.map(({ start, end }) => text.slice(start, end)), [
        '/tmp/project files/screenshot.png', 'C:\\Work folder\\chart.JPEG', './charts/chart.webp',
        'drafts/a chart.svg', '~/images/a.gif', './my\\ chart.png', 'file:///tmp/some%20image.png'
    ]);
});

test('session image links cover a softly wrapped path using xterm cell coordinates', async t => {
    const terminal = new Terminal({ cols: 16, rows: 6 });
    t.after(() => terminal.dispose());
    const path = '/tmp/資料/a chart.png';
    await new Promise(resolve => terminal.write(`图 🙂 \x1b[32m${path}\x1b[0m\r\nNext row`, resolve));
    const expected = [{ text: path, range: { start: { x: 6, y: 1 }, end: { x: 10, y: 2 } } }];
    assert.deepEqual(linksForLine(terminal, 1), expected);
    assert.deepEqual(linksForLine(terminal, 2), expected);
    assert.deepEqual(linksForLine(terminal, 3), []);
});
