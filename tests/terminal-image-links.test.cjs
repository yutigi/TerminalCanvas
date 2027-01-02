const assert = require('node:assert/strict');
const test = require('node:test');
const { Terminal } = require('@xterm/xterm');
const { references, webReferences, linksForLine, visibleImages, galleryBounds, localImage, fileName } = require('../src/terminal-image-links.js');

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

test('automatic previews follow wrapped output into and out of the viewport', async t => {
    const terminal = new Terminal({ cols: 16, rows: 3 });
    t.after(() => terminal.dispose());
    const path = '/tmp/資料/a chart.png';
    await new Promise(resolve => terminal.write(`Saved ${path}\r\nA\r\nB\r\nC`, resolve));
    assert.deepEqual(visibleImages(terminal), []);
    terminal.scrollLines(-1);
    assert.deepEqual(visibleImages(terminal), [{ path, row: 0 }]);
    terminal.scrollToTop();
    assert.deepEqual(visibleImages(terminal), [{ path, row: 1 }]);
    terminal.scrollToBottom();
    assert.deepEqual(visibleImages(terminal), []);
});

test('automatic previews deduplicate local rasters and ignore web links and Markdown labels', async t => {
    const terminal = new Terminal({ cols: 100, rows: 6 });
    t.after(() => terminal.dispose());
    const lines = ['a.png b.jpg', '[external.png](https://example.com/chart.png) file://server/chart.png',
        '![label.png](./chart.WEBP) //server/a.gif drop.svg', 'a.png'];
    await new Promise(resolve => terminal.write(lines.join('\r\n'), resolve));
    assert.deepEqual(visibleImages(terminal), [
        { path: 'b.jpg', row: 0 }, { path: './chart.WEBP', row: 2 }, { path: 'a.png', row: 3 }
    ]);
    await new Promise(resolve => terminal.write('\r\n1.png 2.png 3.png 4.png 5.png 6.png 7.png', resolve));
    assert.deepEqual(visibleImages(terminal).map(item => item.path), ['2.png', '3.png', '4.png', '5.png', '6.png', '7.png']);
});

test('a label over a hidden file link is previewed, as Codex prints generated images', async t => {
    const terminal = new Terminal({ cols: 60, rows: 10 });
    t.after(() => terminal.dispose());
    const link = (uri, label) => `\x1b]8;;${uri}\x07${label}\x1b]8;;\x07`;
    const show = async text => {
        await new Promise(resolve => terminal.write('\x1bc' + text, resolve));
        return visibleImages(terminal);
    };
    const till = 'file:///D:/work/a%20pose/till.png', plant = 'file:///D:/work/plant.webp';
    assert.deepEqual(await show(`  ${link(till, 'Generated image')}\r\n- ${link(plant, '圖 Plant')} and ${link('file:///tmp/notes.txt', 'notes')}`),
        [{ path: till, row: 0 }, { path: plant, row: 1 }]);
    assert.deepEqual(await show(link(till, 'A label that is long enough to wrap onto the next terminal row')), [{ path: till, row: 1 }]);

    // A printed path and a link to the same file are one image, in either order.
    assert.deepEqual(await show(`Viewed D:\\work\\a pose\\till.png\r\n${link(till, 'Till')}`), [{ path: till, row: 1 }]);
    assert.deepEqual(await show(`${link(till, 'Till')}\r\nViewed d:\\work\\a pose\\till.png`), [{ path: 'd:\\work\\a pose\\till.png', row: 1 }]);
    await show(`${link(till, 'Till')}\r\n./till.png`);
    assert.deepEqual(visibleImages(terminal, false, 'D:\\work\\a pose\\'), [{ path: './till.png', row: 1 }]);
    assert.deepEqual(visibleImages(terminal, false, 'D:\\work'), [{ path: till, row: 0 }, { path: './till.png', row: 1 }]);
    // The address is what opens, whatever file name its label shows.
    assert.deepEqual(await show(`${link(till, 'other.png')} beside.png`), [{ path: till, row: 0 }, { path: 'beside.png', row: 0 }]);
    assert.deepEqual(await show(link('https://example.com/chart.png', 'chart.png')), []);
    assert.deepEqual(visibleImages(terminal, true), [{ path: 'https://example.com/chart.png', row: 0 }]);
    // Other machines are never read, and redrawn text leaves no link behind.
    assert.deepEqual(await show(link('file://server/share/chart.png', 'Chart')), []);
    assert.deepEqual(await show(`${link(till, 'Till')}\r\x1b[2KDone`), []);
});

test('only local images qualify for thumbnails, and labels are readable file names', () => {
    for (const path of ['a.png', 'C:\\b.JPEG', '~/c.gif', 'file:///tmp/d.webp']) assert.equal(localImage(path), true, path);
    for (const path of ['https://e.com/a.png', 'file://server/a.png', 'notes.md', 'clip.mp4']) assert.equal(localImage(path), false, path);
    assert.equal(fileName('file:///D:/a%20pose/till%20%E5%9C%96.png'), 'till 圖.png');
    assert.equal(fileName('D:\\shots\\take #1.png'), 'take #1.png');
    assert.equal(fileName('https://e.com/a.png?width=9#x'), 'a.png');
    assert.equal(fileName('file:///D:/100%.png'), '100%.png');
});

test('gallery fits beside short lines and keeps the prompt clear on a full terminal', async t => {
    const terminal = new Terminal({ cols: 80, rows: 16 });
    t.after(() => terminal.dispose());
    await new Promise(resolve => terminal.write('a.png\r\n$ ', resolve));
    const bounds = galleryBounds(terminal, 800, 320, 0, 1);
    assert.ok(bounds.left >= 30 || bounds.top >= 40);
    assert.ok(bounds.left + bounds.width <= 800 && bounds.top + bounds.height <= 320);
    await new Promise(resolve => terminal.write(('\r\n' + 'x'.repeat(80)).repeat(16), resolve));
    const overlay = galleryBounds(terminal, 800, 320, 12, 3);
    assert.ok(overlay.top + overlay.height <= 300);
});

test('files and public media links are distinct, including signed URLs split across rows', async t => {
    const terminal = new Terminal({ cols: 25, rows: 14 });
    t.after(() => terminal.dispose());
    const url = 'https://cdn.example.org/art.png?width=600&key=demo';
    const lines = ['"draft one.md" ./sample.mp4', '![chart.png](' + url + ')', 'https://cdn.example.org/assets?format=webp',
        'https://example.org/page', 'C:\\Clips\\test.mov', 'https://example.org/note.md', 'https://example.org/video.webm'];
    await new Promise(resolve => terminal.write(lines.join('\r\n'), resolve));
    assert.deepEqual(visibleImages(terminal).map(item => item.path), ['draft one.md', './sample.mp4', 'C:\\Clips\\test.mov']);
    assert.deepEqual(visibleImages(terminal, true).map(item => item.path), [
        './sample.mp4', url, lines[2], lines[4], lines[5], lines[6]
    ]);
});

test('all layout choices stay within the terminal for small and large cards', async t => {
    const terminal = new Terminal({ cols: 40, rows: 12 });
    t.after(() => terminal.dispose());
    for (const [width, height] of [[380, 196], [1150, 630]]) {
        for (const layout of ['smart', 'strip', 'rail', 'spotlight']) {
            const box = galleryBounds(terminal, width, height, 5, 3, layout);
            assert.ok(box.left >= 0 && box.top >= 0 && box.width > 0 && box.height > 0);
            assert.ok(box.left + box.width <= width && box.top + box.height <= height, layout);
        }
    }
});

test('web preview cache shares concurrent requests, drops errors and clears explicitly', async () => {
    const cache = require('../src/terminal-previews.js').downloadCache();
    let calls = 0;
    const load = async () => ({ image: 'download-' + ++calls });
    const results = await Promise.all([cache.get('a', load), cache.get('a', load)]);
    assert.equal(results[0], results[1]);
    assert.equal(await cache.get('a', load), results[0]);
    cache.clear();
    await assert.rejects(cache.get('a', async () => { throw Error('offline'); }));
    assert.equal((await cache.get('a', load)).image, 'download-2');
});

test('source and text file references keep their line and skip addresses and other words', () => {
    const { codeReferences, location } = require('../src/terminal-image-links.js');
    const found = text => codeReferences(text).map(({ path, start, end }) => {
        assert.equal(text.slice(start, end), path);
        return path;
    });
    assert.deepEqual(found('error --> src/main.rs:12:5'), ['src/main.rs:12:5']);
    assert.deepEqual(found('\u23fa Update(src/renderer.js) src/a.ts(3,4): bad. a/b.go#L7-L9.'), ['src/renderer.js', 'src/a.ts(3,4)', 'a/b.go#L7-L9']);
    assert.deepEqual(found(String.raw`at D:\code\My Files\x.py:3 and .\src\b.ts, Makefile, --config=tsconfig.json`),
        [String.raw`D:\code\My Files\x.py:3`, String.raw`.\src\b.ts`, 'Makefile', 'tsconfig.json']);
    // Words between two paths never join them.
    assert.deepEqual(found('cd /d/x && node src/a.js "a b.txt"'), ['src/a.js', 'a b.txt']);
    assert.deepEqual(found('https://example.com/a.js //host/b.js smb://host/c.js version 1.2.3, e.g. chart.png done.'), []);
    assert.deepEqual(location('src/main.rs:12:5'), { path: 'src/main.rs', line: 12, column: 5 });
    assert.deepEqual(location('a.ts(3,4)'), { path: 'a.ts', line: 3, column: 4 });
    assert.deepEqual(location('file:///tmp/a.js#L7-L9'), { path: 'file:///tmp/a.js', line: 7, column: undefined });
    assert.deepEqual(location('plain.js'), { path: 'plain.js' });
});
