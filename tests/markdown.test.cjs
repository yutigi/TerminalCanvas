const assert = require('node:assert/strict');
const test = require('node:test');
const { parse, plainText, safeLink, mediaKind } = require('../src/markdown.js');

// The tree must stay JSON-serializable so it is pure data, never DOM.
const pure = text => {
    const tree = parse(text);
    assert.deepEqual(JSON.parse(JSON.stringify(tree)), tree);
    return tree;
};

test('headings, paragraphs and soft breaks become blocks', () => {
    const tree = pure('# Title\n\nfirst\nsecond\n\n## Deep ##\n');
    assert.deepEqual(tree[0], { kind: 'heading', level: 1, children: [{ kind: 'text', value: 'Title' }] });
    assert.deepEqual(tree[1], {
        kind: 'paragraph',
        children: [{ kind: 'text', value: 'first' }, { kind: 'break' }, { kind: 'text', value: 'second' }],
    });
    assert.deepEqual(tree[2], { kind: 'heading', level: 2, children: [{ kind: 'text', value: 'Deep' }] });
    assert.deepEqual(pure('#Not a heading'), [{ kind: 'paragraph', children: [{ kind: 'text', value: '#Not a heading' }] }]);
    assert.deepEqual(pure('#######'), [{ kind: 'paragraph', children: [{ kind: 'text', value: '#######' }] }]);
});

test('bold, italic, strikethrough and escapes parse; words with underscores stay literal', () => {
    assert.deepEqual(pure('**b** _i_ *i* __B__ ~~d~~'), [
        { kind: 'paragraph', children: [
            { kind: 'strong', children: [{ kind: 'text', value: 'b' }] },
            { kind: 'text', value: ' ' },
            { kind: 'em', children: [{ kind: 'text', value: 'i' }] },
            { kind: 'text', value: ' ' },
            { kind: 'em', children: [{ kind: 'text', value: 'i' }] },
            { kind: 'text', value: ' ' },
            { kind: 'strong', children: [{ kind: 'text', value: 'B' }] },
            { kind: 'text', value: ' ' },
            { kind: 'del', children: [{ kind: 'text', value: 'd' }] },
        ] },
    ]);
    assert.equal(plainText(parse('snake_case_word and A_B_C')), 'snake_case_word and A_B_C');
    assert.equal(plainText(parse('\\*literal\\* and \\_not em\\_')), '*literal* and _not em_');
    // A run preceded by space cannot close, and the nearest opener wins, as in CommonMark.
    assert.deepEqual(parse('*a *b*')[0].children, [{ kind: 'text', value: '*a ' }, { kind: 'em', children: [{ kind: 'text', value: 'b' }] }]);
    assert.equal(plainText(parse('*a *')), '*a *');
    assert.equal(plainText(parse('a ** b')), 'a ** b');
    // A line starting with "* " is a bullet list, as in CommonMark.
    assert.equal(pure('* spaced *')[0].kind, 'list');
});

test('inline code spans keep their content literal', () => {
    assert.deepEqual(parse('use `npm ci` now')[0].children, [
        { kind: 'text', value: 'use ' },
        { kind: 'code', value: 'npm ci' },
        { kind: 'text', value: ' now' },
    ]);
    assert.equal(parse('``a ` b``')[0].children[0].value, 'a ` b');
    // One leading and trailing space are trimmed, but not when the content is only spaces.
    assert.equal(parse('` a `')[0].children[0].value, 'a');
    assert.equal(parse('`  `')[0].children[0].value, '  ');
    // A soft break inside a span becomes a space, like CommonMark.
    assert.equal(parse('`a\nb`')[0].children[0].value, 'a b');
    assert.equal(plainText(parse('unclosed ` span')), 'unclosed ` span');
});

test('fenced code blocks stay raw and never parse inline content', () => {
    const tree = pure('```js\nconst a = 1 * 2;\n```\n');
    assert.deepEqual(tree, [{ kind: 'code', lang: 'js', text: 'const a = 1 * 2;' }]);
    assert.deepEqual(pure('~~~\n# not a heading\n~~~\n'), [{ kind: 'code', lang: null, text: '# not a heading' }]);
    // Content indent up to the fence indent is stripped; an unclosed fence runs to the end.
    assert.deepEqual(pure('  ```\n  code\n    text\n  ```'), [{ kind: 'code', lang: null, text: 'code\n  text' }]);
    assert.deepEqual(pure('```\nabc'), [{ kind: 'code', lang: null, text: 'abc' }]);
    // A backtick fence whose info string contains a backtick is not a fence.
    assert.equal(parse('```js`\nx')[0].kind, 'paragraph');
});

test('bullet and ordered lists nest, wrap and continue lazily', () => {
    const tree = pure('- a\n  - b\n    - c\n- d\n\n1. one\n2. two\n');
    assert.equal(tree[0].kind, 'list');
    assert.equal(tree[0].ordered, false);
    assert.equal(tree[0].items.length, 2);
    assert.equal(plainText(tree[0].items[0].children), 'a');
    const nested = tree[0].items[0].blocks[0];
    assert.equal(nested.ordered, false);
    assert.equal(plainText(nested.items[0].children), 'b');
    assert.equal(plainText(nested.items[0].blocks[0].items[0].children), 'c');
    assert.equal(plainText(tree[0].items[1].children), 'd');
    assert.equal(tree[1].ordered, true);
    assert.equal(tree[1].start, 1);
    assert.equal(plainText(pure('3. c\n4. d')[0].items[1].children), 'd');
    assert.equal(pure('3. c\n4. d')[0].start, 3);
    // Text dedented under a nested list is a lazy continuation of that item,
    // like CommonMark; a dedented marker continues the outer list.
    const lazy = pure('- a\n  - b\nc\n');
    assert.deepEqual(lazy[0].items[0].blocks[0].items[0].children, [
        { kind: 'text', value: 'b' }, { kind: 'break' }, { kind: 'text', value: 'c' },
    ]);
    const dedent = pure('- a\n  - b\n- c\n');
    assert.equal(dedent[0].items.length, 2);
    assert.equal(plainText(dedent[0].items[1].children), 'c');
    // Multi-line item text and lazy continuation stay with the item.
    const wrap = pure('- first\n  second\nwrapped\n- next\n');
    assert.equal(wrap[0].items.length, 2);
    assert.equal(plainText(wrap[0].items[0].children), 'first second wrapped');
    // Different markers at one level start separate lists.
    const mixed = pure('- a\n\n1. b\n');
    assert.equal(mixed.length, 2);
    assert.equal(mixed[0].ordered, false);
    assert.equal(mixed[1].ordered, true);
});

test('only real list lines interrupt a paragraph', () => {
    assert.equal(pure('text\n- item').length, 2);
    assert.equal(pure('text\n2. item').length, 1);
    assert.equal(pure('text\n- ').length, 1);
    assert.equal(pure('text\n1. item').length, 2);
    assert.equal(pure('text\n---\nmore').length, 3);
    assert.deepEqual(pure('---')[0], { kind: 'rule' });
    assert.deepEqual(pure('* * *')[0], { kind: 'rule' });
    assert.equal(pure('- item')[0].kind, 'list');
    assert.equal(pure('a - b')[0].kind, 'paragraph');
});

test('http and https links become links and every other scheme stays text', () => {
    assert.deepEqual(pure('[GitHub](https://github.com)')[0].children, [
        { kind: 'link', href: 'https://github.com', children: [{ kind: 'text', value: 'GitHub' }] },
    ]);
    assert.deepEqual(pure('[**bold** docs](http://a.dev/x)')[0].children[0].children, [
        { kind: 'strong', children: [{ kind: 'text', value: 'bold' }] },
        { kind: 'text', value: ' docs' },
    ]);
    for (const uri of ['javascript:alert(1)', 'mailto:a@b.com', 'data:text/html,hi', 'file:///etc/passwd', 'https://user@github.com']) {
        const children = pure(`[text](${uri})`)[0].children;
        assert.deepEqual(children, [{ kind: 'text', value: 'text' }], uri);
    }
    assert.equal(plainText(pure('[text](javascript:alert(1))')[0].children), 'text');
    // Titles after the destination are ignored. Angle brackets keep spaces,
    // but the host would refuse a spaced URL, so it stays text.
    assert.equal(pure('[a](https://x.dev "Title")')[0].children[0].href, 'https://x.dev');
    assert.equal(pure('[a](<https://x.dev/a b>)')[0].children[0].kind, 'text');
    // Parentheses inside a destination are balanced.
    assert.equal(pure('[a](https://x.dev/wiki/Rust_(language))')[0].children[0].href, 'https://x.dev/wiki/Rust_(language)');
    // A bracketed link needs its parenthesis; otherwise the text stays literal.
    assert.equal(plainText(pure('[a] (b)')[0].children), '[a] (b)');
    assert.equal(plainText(pure('[unclosed](b')[0].children), '[unclosed](b');
});

test('autolinks and bare URLs become links with trailing punctuation trimmed', () => {
    assert.deepEqual(pure('<https://x.dev/a?b=1&c=2>')[0].children, [
        { kind: 'link', href: 'https://x.dev/a?b=1&c=2', children: [{ kind: 'text', value: 'https://x.dev/a?b=1&c=2' }] },
    ]);
    assert.deepEqual(pure('<javascript:alert(1)>')[0].children, [{ kind: 'text', value: '<javascript:alert(1)>' }]);
    assert.equal(pure('see https://x.dev/a.')[0].children[1].href, 'https://x.dev/a');
    assert.equal(pure('(https://x.dev/a), ')[0].children[1].href, 'https://x.dev/a');
    assert.equal(pure('go https://x.dev/wiki/A_(b) now')[0].children[1].href, 'https://x.dev/wiki/A_(b)');
    assert.equal(pure('go https://x.dev/a)) now')[0].children[1].href, 'https://x.dev/a');
    assert.equal(pure('xhttps://x.dev/a')[0].children[0].value, 'xhttps://x.dev/a');
    assert.equal(pure('visit HTTPS://X.DEV/a')[0].children[1].href, 'HTTPS://X.DEV/a');
});

test('image and video syntax classify media; anything else shows its alt text', () => {
    assert.deepEqual(pure('![Chart](charts/a.png)')[0].children, [
        { kind: 'media', media: 'image', src: 'charts/a.png', alt: 'Chart' },
    ]);
    assert.deepEqual(pure('![**b** alt](clip.MP4)')[0].children, [
        { kind: 'media', media: 'video', src: 'clip.MP4', alt: 'b alt' },
    ]);
    assert.equal(pure('![alt](https://x.dev/a.png?format=png)')[0].children[0].media, 'image');
    assert.equal(pure('![alt](<my photo.png>)')[0].children[0].src, 'my photo.png');
    // Backslashes in a destination stay literal, so Windows paths survive.
    assert.equal(pure('![alt](C:\\photos\\.cache\\a.png)')[0].children[0].src, 'C:\\photos\\.cache\\a.png');
    // Paths with spaces need angle brackets, like the host's own link rules.
    assert.equal(pure('![alt](my photo.png)')[0].children[0].kind, 'text');
    for (const src of ['notes.txt', 'https://x.dev/page', 'javascript:a.png', 'mailto:a@b.png', 'C:a.png']) {
        assert.equal(pure(`![alt](${src})`)[0].children[0].kind, 'text', src);
        assert.equal(pure(`![alt](${src})`)[0].children[0].value, 'alt', src);
    }
    assert.equal(plainText(pure('![alt](notes.txt)')[0].children), 'alt');
});

test('raw HTML in a note stays literal text', () => {
    assert.equal(plainText(pure('<script>alert(1)</script>')[0].children), '<script>alert(1)</script>');
    assert.equal(plainText(pure('<b onclick="x">hi</b>')[0].children), '<b onclick="x">hi</b>');
    assert.equal(plainText(pure('<img src=x onerror=alert(1)>')[0].children), '<img src=x onerror=alert(1)>');
    assert.equal(plainText(pure('a < b > c')[0].children), 'a < b > c');
});

test('safeLink mirrors the host rules for links', () => {
    for (const uri of ['https://github.com', 'http://localhost:4174/x', 'HTTPS://X.DEV/a']) assert.ok(safeLink(uri), uri);
    for (const uri of ['', 'javascript:alert(1)', 'mailto:a@b.com', 'data:text/html,hi', 'file:///x', '//github.com',
        'https://', 'https://user:pass@github.com', 'https://github.com/a b', 'https://github.com/\u0000', ' https://x.dev']) {
        assert.equal(safeLink(uri), false, uri);
    }
});

test('mediaKind classifies local and remote media the host accepts', () => {
    for (const src of ['a.png', 'C:\\photos\\a.JPEG', '~/a.webp', '/tmp/a.gif', 'file:///tmp/a.png', './dir/a.png',
        'https://x.dev/a.png', 'https://x.dev/a?format=webp#z', 'my photo.png']) {
        assert.equal(mediaKind(src), 'image', src);
    }
    for (const src of ['clip.mp4', 'https://x.dev/clip.mp4', 'https://x.dev/a.mov', '~/vid.webm', 'C:\\v\\a.m4v']) {
        assert.equal(mediaKind(src), 'video', src);
    }
    for (const src of ['', 'notes.txt', 'https://x.dev/page', 'https://x.dev/a.exe', 'mailto:a.png', 'C:a.png',
        'smb://server/a.png', 'https://x.dev/a b.png', 'a.png\nb']) assert.equal(mediaKind(src), null, src);
});

test('empty and plain input parse to nothing or plain paragraphs', () => {
    assert.deepEqual(parse(''), []);
    assert.deepEqual(parse(undefined), []);
    assert.deepEqual(parse('just words'), [{ kind: 'paragraph', children: [{ kind: 'text', value: 'just words' }] }]);
    // Long note text stays linear and whole.
    const many = Array.from({ length: 400 }, (_, n) => `## Step ${n}\n\n- item ${n}\n`).join('\n');
    assert.equal(pure(many).length, 800);
});

// A compact form of inline nodes, so nesting reads at a glance.
const shape = nodes => nodes.map(node => node.kind === 'text' ? node.value : node.kind === 'break' ? '\n'
    : node.kind === 'media' ? `<${node.media}:${node.src}>` : node.kind === 'code' ? `\`${node.value}\`` : `${node.kind}(${shape(node.children)})`).join('');
const inline = text => shape(pure(text)[0].children);

test('text around a refused link keeps its order', () => {
    assert.equal(inline('See [me](mailto:a@b.c) now'), 'See me now');
    assert.equal(inline('Read **the** [docs](./README.md) first'), 'Read strong(the) docs first');
});

test('nested and crossing emphasis follows CommonMark', () => {
    assert.equal(inline('***both***'), 'em(strong(both))');
    assert.equal(inline('**a *b***'), 'strong(a em(b))');
    assert.equal(inline('*a **b***'), 'em(a strong(b))');
    assert.equal(inline('***a** b*'), 'em(strong(a) b)');
    assert.equal(inline('*foo**bar*'), 'em(foo**bar)');
    assert.equal(inline('**https://x.dev/a**, ok'), 'strong(link(https://x.dev/a)), ok');
    assert.equal(inline('**bold [l](https://x.dev)**'), 'strong(bold link(l))');
});

test('underscores in names stay', () => {
    for (const text of ['run _build.sh or my_script', '_private_var', '__init__.py', 'src/__init__.py', 'a/_b_/c', 'MY_ENV_']) {
        assert.equal(inline(text), text);
    }
    assert.equal(inline('(_it_), __so__.'), '(em(it)), strong(so).');
});

test('a link never holds another link or control', () => {
    assert.equal(inline('[https://a.dev](https://a.dev)'), 'link(https://a.dev)');
    assert.equal(inline('[a [b](https://b.dev) <https://c.dev>](https://a.dev)'), 'link(a b https://c.dev)');
    assert.equal(inline('[![logo](a.png)](https://a.dev)'), 'link(<image:a.png>)');
    assert.equal(inline('[![](a.mp4)](https://a.dev)'), 'link(a.mp4)');
});

test('headings, rules and fences end or join a list item by their indent', () => {
    assert.deepEqual(pure('- a\n## Head').map(block => block.kind), ['list', 'heading']);
    assert.deepEqual(pure('* a\n* * *\nb').map(block => block.kind), ['list', 'rule', 'paragraph']);
    assert.deepEqual(pure('- a\n```\nx\n```').map(block => block.kind), ['list', 'code']);
    const steps = pure('1. Install\n   ```sh\n   npm ci\n     # x\n   ```\n   then\n\n   ## More\n\n   last\n2. Run\n\nafter');
    assert.deepEqual(steps.map(block => block.kind), ['list', 'paragraph']);
    assert.equal(steps[0].items.length, 2);
    const [first] = steps[0].items;
    assert.equal(shape(first.children), 'Install');
    assert.deepEqual(first.blocks.map(block => block.kind), ['code', 'paragraph', 'heading', 'paragraph']);
    assert.deepEqual(first.blocks[0], { kind: 'code', lang: 'sh', text: 'npm ci\n  # x' });
    assert.equal(shape(first.blocks[1].children), 'then');
    // A blank line before the fence, and a fence right after the marker.
    assert.equal(pure('- a\n\n  ```\n  x\n  ```\n- b')[0].items[0].blocks[0].text, 'x');
    assert.deepEqual(pure('- ```\n  x\n  ```')[0].items[0], { children: [], blocks: [{ kind: 'code', lang: null, text: 'x' }] });
});

test('paths with # are classified by their real extension', () => {
    assert.equal(mediaKind('C:\\C#\\chart.png'), 'image');
    assert.equal(mediaKind('C:\\C#\\clip.mp4'), 'video');
    assert.equal(mediaKind('a.png#x'), null);
});

test('spacing survives: runs of spaces, indentation and extra blank lines', () => {
    assert.equal(inline('Name    Age\n  Ann   30'), 'Name    Age\n  Ann   30');
    assert.deepEqual(pure('a\n\n\n\nb').map(block => block.lines ?? block.kind), ['paragraph', 2, 'paragraph']);
    assert.deepEqual(pure('\na\n\n').map(block => block.lines ?? block.kind), [1, 'paragraph']);
});

test('hostile notes parse quickly, without deep trees or a stack overflow', () => {
    const depth = nodes => nodes.reduce((max, node) => Math.max(max, 1 + depth(node.children ?? [])), 0);
    const fill = (unit, tail = '') => unit.repeat(Math.floor(100000 / (unit.length + tail.length))) + tail.repeat(Math.floor(100000 / (unit.length + tail.length)));
    for (const [unit, tail] of [['[', '](u)'], ['[', '](https://a.dev)'], ['![', '](a.png)'], ['['], ['[a]('], ['[a](<'], ['*a ', 'a* '], ['**a ', 'a** '],
        ['*a '], ['_a ', 'a_ '], ['*a**b'], ['`'], ['` `` '], ['<a'], ['<'], ['~~a '], ['~'], ['*'], ['# ' + ' '.repeat(50000) + 'x'], ['# ' + '#'.repeat(50000) + 'x'],
        ['https://a.dev/' + ')'.repeat(50000)], ['https://a.dev/' + '.'.repeat(50000) + 'x'], ['\n'], ['- '], ['- a\n\n\n']]) {
        const started = performance.now(), tree = parse(fill(unit, tail));
        const name = JSON.stringify(unit.slice(0, 20));
        assert.ok(performance.now() - started < 1500, `${name} took ${Math.round(performance.now() - started)} ms`);
        for (const block of tree) assert.ok(depth(block.children ?? []) < 300, name);
    }
    // Lists nested as deep as a note allows.
    parse(Array.from({ length: 300 }, (_, n) => ' '.repeat(n * 2) + '- a').join('\n'));
});
