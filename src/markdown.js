/* Markdown rendering for notes and text labels.
 *
 * A deliberately small subset: ATX headings, bold, italic, strikethrough,
 * inline code, fenced code blocks, bullet and ordered lists (nested), links,
 * bare http/https URLs, images and video files. Blockquotes, tables, indented
 * code and raw HTML are not supported: a note can come from untrusted AI
 * output, so every element is built with createElement and textContent and
 * raw HTML in a note is shown as literal text. Only http/https URLs become
 * links; other schemes render as their text. Media is classified by extension
 * and loaded through the host's preview rules, which validate every path and
 * URL again before reading it.
 *
 * parse() is pure and returns a JSON-serializable tree so the Node tests can
 * exercise it. render() builds DOM and only runs in the browser.
 */
(function (root) {
    'use strict';

    const IMAGE_EXT = /\.(?:png|jpe?g|gif|webp)$/i;
    const VIDEO_EXT = /\.(?:mp4|mov|m4v|webm)$/i;
    const FORMAT_QUERY = /[?&]format=(?:png|jpe?g|gif|webp)(?:[&#]|$)/i;
    const PUNCTUATION = /[!"#$%&'()*+,\-./:;<=>?[\]^_`{|}~]/;

    // Nesting beyond these limits stays literal, so no note can overflow the stack.
    const MAX_LABEL_DEPTH = 16;
    const MAX_EMPHASIS_DEPTH = 16;
    // The host refuses longer references, and the bound keeps unclosed links cheap to skip.
    const MAX_DESTINATION = 4200;
    const WORD = /[\p{L}\p{N}_]/u;
    const SYMBOL = /[\p{P}\p{S}]/u;

    const isRemote = src => /^https?:\/\//i.test(src);
    const fileName = src => src.split(/[\\/]/).pop() || src;

    // The same schemes and shapes the host accepts before opening a link.
    function safeLink(uri) {
        if (typeof uri !== 'string' || !/^https?:\/\//i.test(uri)) return false;
        if (/[\u0000-\u0020\u007f]/.test(uri)) return false;
        try {
            const url = new URL(uri);
            return url.hostname !== '' && url.username === '' && url.password === '';
        } catch {
            return false;
        }
    }

    // What a media reference can become, decided before any host request so a
    // note never asks the host to read something it would refuse. Local paths
    // may be absolute, ~/-relative, file:/// URLs, or relative to the app
    // folder; the host applies the real rules. Spaces need angle brackets in
    // the link syntax, like `![alt](<my photo.png>)`.
    function mediaKind(src) {
        if (typeof src !== 'string' || src === '' || /[\u0000-\u001f\u007f]/.test(src)) return null;
        if (/^https?:\/\//i.test(src)) {
            if (src.includes(' ')) return null;
            const base = src.split(/[?#]/)[0];
            if (VIDEO_EXT.test(base)) return 'video';
            if (IMAGE_EXT.test(base) || FORMAT_QUERY.test(src)) return 'image';
            return null;
        }
        // A single letter before the colon is a drive: C:\x and C:/x are
        // absolute, C:x is not, and the host rejects it. A scheme such as
        // mailto: is not local either.
        if (/^[a-zA-Z]:/.test(src)) return /^[a-zA-Z]:[\\/]/.test(src) ? localMedia(src) : null;
        if (/^[a-zA-Z][a-zA-Z0-9+.-]+:/.test(src) && !/^file:/i.test(src)) return null;
        return localMedia(src);
    }

    // `#` and `?` are ordinary file name characters to the host, which also
    // refuses file: URLs with a fragment or query, so the whole text decides.
    function localMedia(src) {
        if (VIDEO_EXT.test(src)) return 'video';
        if (IMAGE_EXT.test(src)) return 'image';
        return null;
    }

    function indentWidth(line) {
        let width = 0;
        while (width < line.length) {
            if (line[width] === ' ') width += 1;
            else if (line[width] === '\t') width += 4 - (width % 4);
            else break;
        }
        return width;
    }

    function listMarker(line) {
        // Any leading indent is allowed so nested lists can align under their
        // parent's content; the caller decides what the indent means.
        const m = /^([ \t]*)([-*+]|\d{1,9}[.)])(?:([ \t]+)([\s\S]*))?$/.exec(line);
        if (!m) return null;
        const ordered = /\d/.test(m[2][0]);
        return {
            indent: indentWidth(m[1]),
            ordered,
            number: ordered ? parseInt(m[2], 10) : null,
            width: m[2].length,
            space: m[3] ? m[3].length : 1,
            content: m[4] ?? '',
        };
    }

    // Removes up to `width` columns of leading whitespace.
    function dedent(line, width) {
        let column = 0;
        let at = 0;
        while (at < line.length && column < width && (line[at] === ' ' || line[at] === '\t')) {
            column += line[at] === '\t' ? 4 - (column % 4) : 1;
            at += 1;
        }
        return ' '.repeat(Math.max(0, column - width)) + line.slice(at);
    }

    function fenceOpen(line) {
        const m = /^ {0,3}(`{3,}|~{3,})[ \t]*(.*)$/.exec(line);
        // A backtick fence cannot have a backtick in its info string.
        if (!m || (m[1][0] === '`' && m[2].includes('`'))) return null;
        return { marker: m[1], lang: m[2].trim() ? m[2].trim().split(/[ \t]/)[0] : null };
    }

    // Reads the code after the opening fence on line `start`, whose column is `indent`.
    function parseFence(lines, start, fence, indent) {
        const content = [];
        let i = start + 1;
        while (i < lines.length) {
            const line = dedent(lines[i], indent);
            i += 1;
            const close = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(line);
            if (close && close[1][0] === fence.marker[0] && close[1].length >= fence.marker.length) break;
            content.push(line);
        }
        return [{ kind: 'code', lang: fence.lang, text: content.join('\n') }, i];
    }

    function parseHeading(line) {
        const m = /^ {0,3}(#{1,6})(?:[ \t]+([\s\S]*))?$/.exec(line);
        if (!m) return null;
        let content = (m[2] ?? '').trim();
        // A closing run of # is dropped when a space separates it from the text.
        let end = content.length;
        while (end > 0 && content[end - 1] === '#') end -= 1;
        if (end === 0 || /[ \t]/.test(content[end - 1])) content = content.slice(0, end).trimEnd();
        return { kind: 'heading', level: m[1].length, children: parseInline(content) };
    }

    // A heading, rule or fence, which ends the text before it.
    const startsBlock = line => /^ {0,3}#{1,6}(?:[ \t]|$)/.test(line) || isRule(line) || !!fenceOpen(line);

    function parseList(lines, start, baseIndent) {
        const first = listMarker(lines[start]);
        const ordered = first.ordered;
        const items = [];
        let i = start;
        while (i < lines.length) {
            const line = lines[i];
            if (!line.trim()) {
                // A blank line only continues the list when a marker follows.
                let j = i;
                while (j < lines.length && !lines[j].trim()) j += 1;
                if (j < lines.length && listMarker(lines[j]) && indentWidth(lines[j]) >= baseIndent) {
                    i = j;
                    continue;
                }
                break;
            }
            const marker = listMarker(line);
            const indent = indentWidth(line);
            // `* * *` looks like a marker but is a rule.
            if (isRule(line.trimStart())) break;
            if (marker && indent > baseIndent + 1 && items.length) {
                // A deeper marker nests inside the last item.
                const [nested, next] = parseList(lines, i, indent);
                items[items.length - 1].blocks.push(nested);
                i = next;
                continue;
            }
            // A shallower marker belongs to an outer list, so it ends this one.
            if (!marker || indent < baseIndent || indent > baseIndent + 1 || marker.ordered !== ordered) break;
            const item = { lines: [], blocks: [] };
            // What is indented at least this far is part of the item, even after a blank line.
            const inner = baseIndent + 2;
            items.push(item);
            // The text being collected: the item's own first, then a paragraph for each later part.
            let text = item.lines;
            const opening = fenceOpen(marker.content);
            if (opening) {
                const [code, next] = parseFence(lines, i, opening, indent + marker.width + marker.space);
                item.blocks.push(code);
                text = null;
                i = next;
            } else {
                text.push(marker.content);
                i += 1;
            }
            while (i < lines.length) {
                const next = lines[i];
                if (!next.trim()) {
                    let j = i;
                    while (j < lines.length && !lines[j].trim()) j += 1;
                    if (j >= lines.length) { i = j; break; }
                    const jm = listMarker(lines[j]);
                    if (jm && indentWidth(lines[j]) > baseIndent) { i = j; break; }
                    if (jm && jm.ordered === ordered && indentWidth(lines[j]) <= baseIndent + 1) { i = j; break; }
                    if (!jm && indentWidth(lines[j]) >= inner) { i = j; text = null; continue; }
                    break;
                }
                const nIndent = indentWidth(next);
                const body = next.trimStart();
                if (startsBlock(body)) {
                    if (nIndent < inner) break;
                    const fence = fenceOpen(body);
                    if (fence) {
                        const [code, after] = parseFence(lines, i, fence, nIndent);
                        item.blocks.push(code);
                        i = after;
                    } else {
                        item.blocks.push(parseHeading(body) ?? { kind: 'rule' });
                        i += 1;
                    }
                    text = null;
                    continue;
                }
                const nm = listMarker(next);
                if (nm && nIndent > baseIndent) {
                    const [nested, ni] = parseList(lines, i, nIndent);
                    item.blocks.push(nested);
                    text = null;
                    i = ni;
                    continue;
                }
                if (nm) break;
                if (!text) {
                    // Only indented text goes on after a block or a blank line.
                    if (nIndent < inner) break;
                    text = [];
                    item.blocks.push({ kind: 'paragraph', lines: text });
                }
                // Lazy continuation: plain text at a shallower indent still
                // belongs to the paragraph before it.
                text.push(next.trim());
                i += 1;
            }
        }
        return [{
            kind: 'list',
            ordered,
            start: ordered ? first.number : null,
            items: items.map(item => ({
                children: parseInline(item.lines.join('\n')),
                blocks: item.blocks.map(block => block.lines
                    ? { kind: 'paragraph', children: parseInline(block.lines.join('\n')) } : block),
            })),
        }, i];
    }

    // A line that ends a paragraph: a heading, fence, thematic break, or a
    // list marker that may interrupt. A bullet only interrupts with content;
    // an ordered list only when it starts at 1, like CommonMark.
    function interruptsParagraph(line) {
        if (startsBlock(line)) return true;
        const marker = listMarker(line);
        return !!marker && (marker.ordered ? marker.number === 1 : marker.content.trim() !== '');
    }

    function isRule(line) {
        return /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/.test(line);
    }

    function parseBlocks(lines) {
        const blocks = [];
        let i = 0;
        while (i < lines.length) {
            const line = lines[i];
            if (!line.trim()) {
                const from = i;
                while (i < lines.length && !lines[i].trim()) i += 1;
                // One blank line separates blocks; the author's extra ones stay visible.
                const extra = i - from - (blocks.length ? 1 : 0);
                if (extra > 0 && i < lines.length) blocks.push({ kind: 'space', lines: extra });
                continue;
            }
            const fence = fenceOpen(line);
            if (fence) {
                const [code, next] = parseFence(lines, i, fence, indentWidth(line));
                blocks.push(code);
                i = next;
                continue;
            }
            const heading = parseHeading(line);
            if (heading) {
                blocks.push(heading);
                i += 1;
                continue;
            }
            if (isRule(line)) {
                blocks.push({ kind: 'rule' });
                i += 1;
                continue;
            }
            const marker = listMarker(line);
            if (marker) {
                const [list, next] = parseList(lines, i, marker.indent);
                blocks.push(list);
                i = next;
                continue;
            }
            // Paragraph: collect until a blank line or a line that starts a block.
            const paragraph = [line];
            i += 1;
            while (i < lines.length && lines[i].trim()) {
                if (interruptsParagraph(lines[i])) break;
                paragraph.push(lines[i]);
                i += 1;
            }
            blocks.push({ kind: 'paragraph', children: parseInline(paragraph.join('\n')) });
        }
        return blocks;
    }

    function codeSpan(text, start) {
        let run = 0;
        while (text[start + run] === '`') run += 1;
        let i = start + run;
        while (i < text.length) {
            if (text[i] !== '`') { i += 1; continue; }
            let close = 0;
            while (text[i + close] === '`') close += 1;
            if (close === run) {
                let content = text.slice(start + run, i).replace(/\n/g, ' ');
                if (content.length >= 2 && content.startsWith(' ') && content.endsWith(' ') && content.trim()) {
                    content = content.slice(1, -1);
                }
                return { end: i + close, content };
            }
            i += close;
        }
        return null;
    }

    // Pairs every `[` with its `]` in one pass, skipping escapes and code spans.
    function pairBrackets(text) {
        const pairs = new Map();
        const open = [];
        for (let i = 0; i < text.length; i += 1) {
            const ch = text[i];
            if (ch === '\\') i += 1;
            else if (ch === '`') {
                const span = codeSpan(text, i);
                if (span) i = span.end - 1;
                else while (text[i + 1] === '`') i += 1;
            } else if (ch === '[') open.push(i);
            else if (ch === ']' && open.length) pairs.set(open.pop(), i);
        }
        return pairs;
    }

    function matchParen(text, open) {
        const limit = Math.min(text.length, open + MAX_DESTINATION);
        let depth = 0;
        let i = open;
        // Parentheses inside a leading `<…>` destination do not count.
        const angle = /^\([ \t]*<[^<>\n]*>/.exec(text.slice(open, limit));
        if (angle) { depth = 1; i = open + angle[0].length; }
        for (; i < limit; i += 1) {
            const ch = text[i];
            if (ch === '\\') { i += 1; continue; }
            if (ch === '(') depth += 1;
            else if (ch === ')' && --depth === 0) return i;
        }
        return -1;
    }

    // `[label](dest)` or `![label](dest)` at the given bracket. Returns the
    // pieces plus the index after the closing parenthesis, or null.
    function linkParts(text, open, image, brackets) {
        const close = brackets.get(open) ?? -1;
        if (close < 0 || text[close + 1] !== '(') return null;
        const paren = matchParen(text, close + 1);
        if (paren < 0) return null;
        const label = text.slice(open + 1, close);
        if (!image && !label.trim()) return null;
        let dest = text.slice(close + 2, paren).trim();
        if (dest.startsWith('<') && dest.endsWith('>') && dest.length > 1) {
            // Angle brackets keep spaces; matchParen already kept newlines out.
            dest = dest.slice(1, -1);
        } else {
            dest = /^(\S*)/.exec(dest)[1];
        }
        // Backslashes stay literal: a Windows path such as `D:\dir\.cache\a.png`
        // must survive exactly, and matchParen already skips escaped markers.
        if (/[\u0000-\u001f\u007f]/.test(dest)) return null;
        return { label, dest, end: paren + 1 };
    }

    // Joins neighbouring text and drops spent delimiters.
    function tidy(nodes) {
        const out = [];
        for (const node of nodes) {
            const last = out[out.length - 1];
            if (node.kind !== 'text') out.push(node);
            else if (last?.kind === 'text') last.value += node.value;
            else if (node.value) out.push({ kind: 'text', value: node.value });
        }
        return out;
    }

    // The end of a bare URL: trailing punctuation, emphasis markers and
    // unbalanced closing brackets belong to the text around it.
    function trimUrl(url) {
        const openers = { ')': '(', ']': '[', '}': '{' };
        const surplus = { ')': 0, ']': 0, '}': 0 };
        for (const ch of url) {
            if (ch in surplus) surplus[ch] += 1;
            else for (const closer in openers) if (ch === openers[closer]) surplus[closer] -= 1;
        }
        let end = url.length;
        for (; end > 0; end -= 1) {
            const ch = url[end - 1];
            if (/[.,;:!?'"”’*_~]/.test(ch)) continue;
            if (!(surplus[ch] > 0)) break;
            surplus[ch] -= 1;
        }
        return url.slice(0, end);
    }

    // `inLink` text belongs to a link's label: it never holds another link, so
    // one click opens one page.
    function parseInline(text, inLink = false, labelDepth = 0) {
        if (labelDepth > MAX_LABEL_DEPTH) return text ? [{ kind: 'text', value: text }] : [];
        const nodes = [];
        const brackets = text.includes('](') ? pairBrackets(text) : new Map();
        const label = (value, linked) => parseInline(value, linked, labelDepth + 1);
        // Emphasis follows CommonMark's delimiter runs: `openers` holds the runs that may
        // still open, and `floors` how far down a failed search already looked, which
        // keeps long notes linear.
        const openers = [];
        const floors = new Map();
        const depths = new Map();
        let buffer = '';
        let nextAngle = -1;
        let i = 0;
        const flush = () => {
            if (buffer) { nodes.push({ kind: 'text', value: buffer }); buffer = ''; }
        };
        const closeRun = (ch, count, canOpen) => {
            while (count > 0) {
                const key = `${ch}${canOpen}${count % 3}`;
                const floor = floors.get(key) ?? 0;
                let at = openers.length - 1;
                for (; at >= floor; at -= 1) {
                    const run = openers[at];
                    if (run.ch !== ch) continue;
                    // "Rule of three": `**a*b**` keeps its inner `*`.
                    if ((canOpen || run.canClose) && (run.size + count) % 3 === 0 && (run.size % 3 || count % 3)) continue;
                    break;
                }
                if (at < floor) { floors.set(key, openers.length); return count; }
                const run = openers[at];
                const children = tidy(nodes.slice(run.node + 1));
                const depth = 1 + children.reduce((deepest, node) => Math.max(deepest, depths.get(node) ?? 0), 0);
                if (depth > MAX_EMPHASIS_DEPTH) {
                    // Everything opened so far stays literal, rather than being tried again by each later run.
                    openers.length = 0;
                    floors.clear();
                    return count;
                }
                const used = run.left > 1 && count > 1 ? 2 : 1;
                const wrapped = { kind: used === 2 ? 'strong' : 'em', children };
                depths.set(wrapped, depth);
                run.left -= used;
                count -= used;
                nodes[run.node].value = ch.repeat(run.left);
                nodes.length = run.node + (run.left ? 1 : 0);
                nodes.push(wrapped);
                openers.length = at + (run.left ? 1 : 0);
                for (const [name, value] of floors) floors.set(name, Math.min(value, openers.length));
            }
            return 0;
        };
        while (i < text.length) {
            const ch = text[i];
            if (ch === '\\' && PUNCTUATION.test(text[i + 1] ?? '')) {
                buffer += text[i + 1];
                i += 2;
                continue;
            }
            if (ch === '\n') {
                flush();
                nodes.push({ kind: 'break' });
                i += 1;
                continue;
            }
            if (ch === '`') {
                const span = codeSpan(text, i);
                if (span) {
                    flush();
                    nodes.push({ kind: 'code', value: span.content });
                    i = span.end;
                    continue;
                }
                // The whole unmatched run is text, so it is scanned only once.
                while (text[i] === '`') { buffer += '`'; i += 1; }
                continue;
            }
            if (ch === '<') {
                if (nextAngle < i) {
                    nextAngle = text.indexOf('>', i);
                    if (nextAngle < 0) nextAngle = Infinity;
                }
                if (nextAngle < Infinity && /[a-zA-Z!/?]/.test(text[i + 1])) {
                    const inner = text.slice(i + 1, nextAngle);
                    if (!inner.includes('<') && safeLink(inner)) {
                        flush();
                        const value = { kind: 'text', value: inner };
                        nodes.push(inLink ? value : { kind: 'link', href: inner, children: [value] });
                    } else {
                        // Raw HTML is literal text, never markup.
                        buffer += `<${inner}>`;
                    }
                    i = nextAngle + 1;
                    continue;
                }
                buffer += ch;
                i += 1;
                continue;
            }
            if ((ch === '!' && text[i + 1] === '[') || ch === '[') {
                const image = ch === '!';
                const parts = linkParts(text, image ? i + 1 : i, image, brackets);
                if (parts) {
                    i = parts.end;
                    if (image) {
                        const kind = mediaKind(parts.dest);
                        const alt = plainText(label(parts.label, true));
                        // A link cannot hold a second control, so a clip in one shows its name.
                        if (!kind) buffer += alt;
                        else if (kind === 'video' && inLink) buffer += alt || fileName(parts.dest);
                        else {
                            flush();
                            nodes.push({ kind: 'media', media: kind, src: parts.dest, alt });
                        }
                        continue;
                    }
                    flush();
                    if (!inLink && safeLink(parts.dest)) {
                        nodes.push({ kind: 'link', href: parts.dest, children: label(parts.label, true) });
                    } else {
                        // An unsafe scheme renders as its text, never as a link.
                        nodes.push(...label(parts.label, inLink));
                    }
                    continue;
                }
                buffer += ch;
                i += 1;
                continue;
            }
            if (ch === '~' && text[i + 1] === '~') {
                const close = text.indexOf('~~', i + 2);
                const inner = close > i + 2 ? text.slice(i + 2, close) : '';
                if (inner && !/^\s|\s$/.test(inner)) {
                    flush();
                    nodes.push({ kind: 'del', children: label(inner, inLink) });
                    i = close + 2;
                    continue;
                }
                buffer += ch;
                i += 1;
                continue;
            }
            if (ch === '*' || ch === '_') {
                let end = i;
                while (text[end] === ch) end += 1;
                const before = text[i - 1] ?? ' ';
                const after = text[end] ?? ' ';
                const spaceBefore = /\s/.test(before), spaceAfter = /\s/.test(after);
                const symbolBefore = SYMBOL.test(before), symbolAfter = SYMBOL.test(after);
                const left = !spaceAfter && (!symbolAfter || spaceBefore || symbolBefore);
                const right = !spaceBefore && (!symbolBefore || spaceAfter || symbolAfter);
                let canOpen = left, canClose = right;
                if (ch === '_') {
                    // `_` does not emphasize inside a word, so snake_case survives, and neither
                    // inside a file name such as `__init__.py` or `src/_build`.
                    canOpen = left && (!right || symbolBefore)
                        && !(/[./\\-]/.test(before) && WORD.test(text[i - 2] ?? ''));
                    canClose = right && (!left || symbolAfter)
                        && !(/[./\\-]/.test(after) && WORD.test(text[end + 1] ?? ''));
                }
                flush();
                const size = end - i;
                const rest = canClose ? closeRun(ch, size, canOpen) : size;
                if (rest) {
                    if (canOpen) openers.push({ ch, size, left: rest, canClose, node: nodes.length });
                    nodes.push({ kind: 'text', value: ch.repeat(rest) });
                }
                i = end;
                continue;
            }
            if ((ch === 'h' || ch === 'H') && isRemote(text.slice(i, i + 8))
                && !(i > 0 && /\w/.test(text[i - 1]) && text[i - 1] !== '_')) {
                let end = i;
                while (end < text.length && !/\s/.test(text[end]) && text[end] !== '<') end += 1;
                const url = trimUrl(text.slice(i, end));
                if (!inLink && safeLink(url)) {
                    flush();
                    nodes.push({ kind: 'link', href: url, children: [{ kind: 'text', value: url }] });
                } else {
                    buffer += url;
                }
                i += url.length;
                continue;
            }
            buffer += ch;
            i += 1;
        }
        flush();
        return tidy(nodes);
    }

    function plainText(nodes) {
        let text = '';
        for (const node of nodes) {
            if (node.kind === 'text' || node.kind === 'code') text += node.value;
            else if (node.kind === 'break') text += ' ';
            else if (node.children) text += plainText(node.children);
        }
        return text;
    }

    function parse(text) {
        return parseBlocks(String(text ?? '').split(/\r\n|\r|\n/));
    }

    // Rendering ------------------------------------------------------------

    function clientPoint(event) {
        const pointer = root.TerminalCanvasPointer;
        return pointer && typeof pointer.clientPoint === 'function'
            ? pointer.clientPoint(event)
            : { x: event.clientX, y: event.clientY };
    }

    // The last press on a link, image or chip. The press still reaches the item, so those
    // elements select and drag their note; that drag captures the pointer, which retargets
    // the click to the item, so clicks are matched to their press at the window.
    let press = null;
    let watching = false;
    function watchPresses() {
        if (watching) return;
        watching = true;
        root.addEventListener('pointerdown', () => { press = null; }, true);
        root.addEventListener('click', event => {
            // Keyboard activation (detail 0) belongs to the focused element itself.
            if (!press || press.done || event.button !== 0 || event.detail === 0) return;
            const { element, activate, x, y, shift } = press;
            press.done = true;
            event.preventDefault();
            event.stopPropagation();
            const now = clientPoint(event);
            // A click that ends a drag, extends the selection, or is the second of a
            // double-click does not activate. The distance is the one that starts a drag.
            if (!event.isTrusted || shift || event.detail > 1) return;
            if (Math.abs(now.x - x) + Math.abs(now.y - y) > 3) return;
            activate(event, element);
        }, true);
        // Double-clicking a link must not open the editor as well.
        root.addEventListener('dblclick', event => {
            if (press) { event.preventDefault(); event.stopPropagation(); }
        }, true);
    }

    function activatable(element, activate) {
        watchPresses();
        element.addEventListener('pointerdown', event => {
            if (event.button !== 0) return;
            press = { element, activate, ...clientPoint(event), shift: event.shiftKey, done: false };
        });
        // Clicks without a press come from the keyboard or assistive technology.
        element.addEventListener('click', event => {
            if (!event.isTrusted || event.button !== 0) return;
            event.preventDefault();
            event.stopPropagation();
            activate(event, element);
        });
    }

    function linkElement(href, children, handlers) {
        const link = document.createElement('a');
        link.className = 'note-link';
        link.tabIndex = 0;
        link.setAttribute('role', 'link');
        link.title = href;
        link.append(...children);
        const open = event => handlers.link?.(event, href);
        activatable(link, open);
        link.addEventListener('keydown', event => {
            if ((event.key !== 'Enter' && event.key !== ' ') || event.ctrlKey || event.metaKey || event.altKey) return;
            event.preventDefault();
            // The board would take Enter as entering the selected terminal.
            event.stopPropagation();
            if (!event.repeat) open(event);
        });
        return link;
    }

    function missingMedia(text, title) {
        const missing = document.createElement('span');
        missing.className = 'note-media-missing';
        missing.textContent = text;
        missing.title = title;
        return missing;
    }

    // `handlers.media(src)` decides how a reference may appear: 'load' it, show its
    // address as a 'link', or say that it is 'unavailable' here.
    function renderMedia(node, handlers, inLink) {
        const mode = handlers.media?.(node.src) ?? 'load';
        const name = node.alt || (isRemote(node.src) ? node.src : fileName(node.src));
        if (mode === 'link') {
            const text = document.createTextNode(name);
            return inLink ? text : linkElement(node.src, [text], handlers);
        }
        if (mode === 'unavailable') return missingMedia(`${name} (desktop app only)`, node.src);
        if (node.media === 'video') {
            const chip = document.createElement('button');
            chip.type = 'button';
            chip.className = 'note-video';
            const play = document.createElement('span');
            play.className = 'note-video-play';
            play.textContent = '▶';
            play.setAttribute('aria-hidden', 'true');
            const title = document.createElement('span');
            title.textContent = fileName(node.src);
            chip.append(play, title);
            chip.title = `Play ${node.src}`;
            activatable(chip, (event, element) => handlers.video?.(event, node.src, element));
            return chip;
        }
        const image = document.createElement('img');
        image.className = 'note-image';
        image.alt = node.alt;
        image.draggable = false;
        // An image inside a link opens that link.
        const enlarge = (event, element) => handlers.image?.(event, node.src, element);
        if (!inLink) activatable(image, enlarge);
        handlers.load?.(image, node.src, error => {
            const missing = missingMedia(node.alt || 'Image unavailable', error?.message ?? '');
            // Clicking still tries the full preview, which allows larger images.
            if (!inLink) activatable(missing, enlarge);
            image.replaceWith(missing);
        });
        return image;
    }

    function renderInline(nodes, handlers, inLink = false) {
        const out = [];
        for (const node of nodes) {
            switch (node.kind) {
                case 'text': out.push(document.createTextNode(node.value)); break;
                case 'break': out.push(document.createElement('br')); break;
                case 'code': {
                    const code = document.createElement('code');
                    code.textContent = node.value;
                    out.push(code);
                    break;
                }
                case 'strong': case 'em': case 'del': {
                    const element = document.createElement(node.kind);
                    element.append(...renderInline(node.children, handlers, inLink));
                    out.push(element);
                    break;
                }
                case 'link':
                    out.push(linkElement(node.href, renderInline(node.children, handlers, true), handlers));
                    break;
                case 'media':
                    out.push(renderMedia(node, handlers, inLink));
                    break;
            }
        }
        return out;
    }

    function renderBlock(block, handlers) {
        switch (block.kind) {
            case 'heading': {
                const heading = document.createElement(`h${block.level}`);
                heading.append(...renderInline(block.children, handlers));
                return heading;
            }
            case 'code': {
                const pre = document.createElement('pre');
                const code = document.createElement('code');
                if (block.lang) code.dataset.lang = block.lang;
                code.textContent = block.text;
                pre.append(code);
                return pre;
            }
            case 'space': {
                const space = document.createElement('div');
                space.textContent = '\n'.repeat(block.lines);
                return space;
            }
            case 'rule':
                return document.createElement('hr');
            case 'paragraph': {
                const paragraph = document.createElement('p');
                paragraph.append(...renderInline(block.children, handlers));
                return paragraph;
            }
            case 'list': {
                const list = document.createElement(block.ordered ? 'ol' : 'ul');
                if (block.ordered && block.start > 1) list.start = block.start;
                for (const item of block.items) {
                    const li = document.createElement('li');
                    li.append(...renderInline(item.children, handlers));
                    for (const nested of item.blocks) li.append(renderBlock(nested, handlers));
                    list.append(li);
                }
                return list;
            }
        }
        return document.createElement('span');
    }

    function render(into, text, handlers = {}) {
        if (!into || typeof document === 'undefined') return;
        into.textContent = '';
        const blocks = parse(text);
        if (!blocks.length) return;
        into.append(...blocks.map(block => renderBlock(block, handlers)));
    }

    const markdown = { parse, render, safeLink, mediaKind, plainText };
    if (typeof module !== 'undefined' && module.exports) module.exports = markdown;
    else root.TerminalCanvasMarkdown = markdown;
})(typeof window === 'undefined' ? globalThis : window);