const assert = require('node:assert/strict');
const test = require('node:test');
const { Terminal } = require('@xterm/xterm');
const { references, webReferences, linksForLine } = require('../src/terminal-image-links.js');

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

test('plain web addresses are found without the punctuation around them', () => {
    const found = text => webReferences(text).map(({ path, start, end }) => {
        assert.equal(text.slice(start, end), path);
        return path;
    });
    assert.deepEqual(found('See https://example.com/a?b=1&c=%20#d. (http://localhost:3000/) "HTTPS://Example.com/x", or <https://e.com/y>!'),
        ['https://example.com/a?b=1&c=%20#d', 'http://localhost:3000/', 'HTTPS://Example.com/x', 'https://e.com/y']);
    assert.deepEqual(found('https://en.wikipedia.org/wiki/Rust_(language) http://[::1]:8080/ **https://b.com/**'),
        ['https://en.wikipedia.org/wiki/Rust_(language)', 'http://[::1]:8080/', 'https://b.com/']);
    assert.deepEqual(found('[docs](https://c.com/d) [https://f.com](https://f.com) \u2502https://g.com/h\u2502 https://i.com\u3002'),
        ['https://c.com/d', 'https://f.com', 'https://g.com/h', 'https://i.com']);
    assert.deepEqual(found('https:// http://] file:///tmp/a.png javascript:alert(1) ftp://a.com xhttps://a.com example.com'), []);
});

test('a softly wrapped web address stays one link', async t => {
    const terminal = new Terminal({ cols: 16, rows: 6 });
    t.after(() => terminal.dispose());
    const url = 'https://example.com/pull/117';
    await new Promise(resolve => terminal.write(`PR: ${url}.\r\nNext`, resolve));
    const expected = [{ text: url, range: { start: { x: 5, y: 1 }, end: { x: 16, y: 2 } } }];
    assert.deepEqual(linksForLine(terminal, 1, webReferences), expected);
    assert.deepEqual(linksForLine(terminal, 2, webReferences), expected);
    assert.deepEqual(linksForLine(terminal, 3, webReferences), []);
});
