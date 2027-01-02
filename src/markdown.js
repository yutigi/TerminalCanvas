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

    function localMedia(src) {
        const path = src.split('#')[0];
        if (VIDEO_EXT.test(path)) return 'video';
        if (IMAGE_EXT.test(path)) return 'image';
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
            if (marker && indent > baseIndent + 1 && items.length) {
                // A deeper marker nests inside the last item.
                const [nested, next] = parseList(lines, i, indent);
                items[items.length - 1].blocks.push(nested);
                i = next;
                continue;
            }
            // A shallower marker belongs to an outer list, so it ends this one.
            if (!marker || indent < baseIndent || indent > baseIndent + 1 || marker.ordered !== ordered) break;
            const item = { lines: [marker.content], blocks: [] };
            const contentIndent = indent + marker.width + marker.space;
            items.push(item);
            i += 1;
            while (i < lines.length) {
                const next = lines[i];
                if (!next.trim()) {
                    let j = i;
                    while (j < lines.length && !lines[j].trim()) j += 1;
                    if (j >= lines.length) { i = j; break; }
                    const jm = listMarker(lines[j]);
                    if (jm && indentWidth(lines[j]) > baseIndent) { i = j; break; }
                    if (jm && jm.ordered === ordered && indentWidth(lines[j]) <= baseIndent + 1) { i = j; break; }
                    break;
                }
                const nm = listMarker(next);
                const nIndent = indentWidth(next);
                if (nm && nIndent > baseIndent) {
                    const [nested, ni] = parseList(lines, i, nIndent);
                    item.blocks.push(nested);
                    i = ni;
                    continue;
                }
                if (nIndent >= contentIndent) {
                    item.lines.push(next.trim());
                    i += 1;
                    continue;
                }
                if (nm) break;
                // Lazy continuation: plain text at a shallower indent still
                // belongs to this item's paragraph.
                item.lines.push(next.trim());
                i += 1;
            }
        }
        return [{
            kind: 'list',
            ordered,
            start: ordered ? first.number : null,
            items: items.map(item => ({
                children: parseInline(item.lines.join('\n')),
                blocks: item.blocks,
            })),
        }, i];
    }

    // A line that ends a paragraph: a heading, fence, thematic break, or a
    // list marker that may interrupt. A bullet only interrupts with content;
    // an ordered list only when it starts at 1, like CommonMark.
    function interruptsParagraph(line) {
        if (/^ {0,3}#{1,6}(?:[ \t]|$)/.test(line)) return true;
        if (/^ {0,3}(?:`{3,}|~{3,})/.test(line)) return true;
        if (isRule(line)) return true;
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
            if (!line.trim()) { i += 1; continue; }
            const fence = /^( {0,3})(`{3,}|~{3,})[ \t]*(.*)$/.exec(line);
            if (fence && !(fence[2][0] === '`' && fence[3].includes('`'))) {
                const marker = fence[2];
                const indent = fence[1].length;
                const lang = fence[3].trim() ? fence[3].trim().split(/[ \t]/)[0] : null;
                const content = [];
                i += 1;
                while (i < lines.length) {
                    const close = /^( {0,3})(`{3,}|~{3,})[ \t]*$/.exec(lines[i]);
                    if (close && close[2][0] === marker[0] && close[2].length >= marker.length) { i += 1; break; }
                    content.push(lines[i].replace(new RegExp('^ {0,' + indent + '}'), ''));
                    i += 1;
                }
                blocks.push({ kind: 'code', lang, text: content.join('\n') });
                continue;
            }
            const heading = /^ {0,3}(#{1,6})(?:[ \t]+([\s\S]*))?$/.exec(line);
            if (heading) {
                const content = (heading[2] ?? '').replace(/[ \t]+#+[ \t]*$/, '').trim();
                blocks.push({ kind: 'heading', level: heading[1].length, children: parseInline(content) });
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

    function matchBracket(text, open) {
        let depth = 0;
        for (let i = open; i < text.length; i += 1) {
            const ch = text[i];
            if (ch === '\\') { i += 1; continue; }
            if (ch === '`') {
                const span = codeSpan(text, i);
                if (span) { i = span.end - 1; continue; }
            }
            if (ch === '[') depth += 1;
            else if (ch === ']' && --depth === 0) return i;
        }
        return -1;
    }

    function matchParen(text, open) {
        let depth = 0;
        for (let i = open; i < text.length; i += 1) {
            const ch = text[i];
            if (ch === '\\') { i += 1; continue; }
            if (ch === '<') {
                const end = text.indexOf('>', i);
                if (end > i && !text.slice(i, end).includes('\n')) { i = end; continue; }
            }
            if (ch === '(') depth += 1;
            else if (ch === ')' && --depth === 0) return i;
        }
        return -1;
    }

    // `[label](dest)` or `![label](dest)` at the given bracket. Returns the
    // pieces plus the index after the closing parenthesis, or null.
    function linkParts(text, open, image) {
        const close = matchBracket(text, open);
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

    function parseInline(text) {
        const nodes = [];
        let buffer = '';
        let i = 0;
        const flush = () => {
            if (buffer) { nodes.push({ kind: 'text', value: buffer }); buffer = ''; }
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
                buffer += ch;
                i += 1;
                continue;
            }
            if (ch === '<') {
                const auto = /^<((?:https?:\/\/)[^<>\s]+)>/i.exec(text.slice(i));
                if (auto && safeLink(auto[1])) {
                    flush();
                    nodes.push({ kind: 'link', href: auto[1], children: [{ kind: 'text', value: auto[1] }] });
                    i += auto[0].length;
                    continue;
                }
                // Raw HTML is literal text, never markup.
                const tag = /^<[a-zA-Z!/?][^>]*>/.exec(text.slice(i));
                if (tag) {
                    buffer += tag[0];
                    i += tag[0].length;
                    continue;
                }
                buffer += ch;
                i += 1;
                continue;
            }
            if ((ch === '!' && text[i + 1] === '[') || ch === '[') {
                const image = ch === '!';
                const parts = linkParts(text, image ? i + 1 : i, image);
                if (parts) {
                    if (image) {
                        const kind = mediaKind(parts.dest);
                        if (kind) {
                            flush();
                            nodes.push({ kind: 'media', media: kind, src: parts.dest, alt: plainText(parseInline(parts.label)) });
                            i = parts.end;
                            continue;
                        }
                        // Not a media reference: show its alt text as plain text.
                        buffer += plainText(parseInline(parts.label));
                        i = parts.end;
                        continue;
                    }
                    const children = parseInline(parts.label);
                    if (safeLink(parts.dest)) {
                        flush();
                        nodes.push({ kind: 'link', href: parts.dest, children });
                    } else {
                        // An unsafe scheme renders as its text, never as a link.
                        nodes.push(...children);
                    }
                    i = parts.end;
                    continue;
                }
                buffer += ch;
                i += 1;
                continue;
            }
            if (ch === '~' && text[i + 1] === '~') {
                const close = text.indexOf('~~', i + 2);
                const inner = close > i + 2 ? text.slice(i + 2, close) : '';
                if (close > i + 2 && !/^\s|\s$/.test(inner)) {
                    flush();
                    nodes.push({ kind: 'del', children: parseInline(inner) });
                    i = close + 2;
                    continue;
                }
                buffer += ch;
                i += 1;
                continue;
            }
            if (ch === '*' || ch === '_') {
                const double = text[i + 1] === ch;
                const delim = double ? ch + ch : ch;
                const before = i > 0 ? text[i - 1] : '';
                const after = text[i + delim.length] ?? '';
                // `_` does not emphasize inside a word, so snake_case survives.
                if (ch === '_' && /\w/.test(before) && /\w/.test(after)) {
                    buffer += ch;
                    i += 1;
                    continue;
                }
                if (!after || /\s/.test(after)) {
                    buffer += ch;
                    i += 1;
                    continue;
                }
                const close = findDelim(text, i + delim.length, delim, ch);
                if (close < 0) {
                    buffer += ch;
                    i += 1;
                    continue;
                }
                flush();
                nodes.push({ kind: double ? 'strong' : 'em', children: parseInline(text.slice(i + delim.length, close)) });
                i = close + delim.length;
                continue;
            }
            if (ch.toLowerCase() === 'h' && /^https?:\/\//i.test(text.slice(i, i + 8))
                && !(i > 0 && /\w/.test(text[i - 1]))) {
                let end = i;
                while (end < text.length && !/\s/.test(text[end]) && text[end] !== '<') end += 1;
                let url = text.slice(i, end);
                url = url.replace(/[.,;:!?'"”’]+$/, '');
                for (const closer of [')', ']', '}']) {
                    while (url.endsWith(closer)) {
                        const open = closer === ')' ? '(' : closer === ']' ? '[' : '{';
                        let depth = 0;
                        for (const c of url) {
                            if (c === closer) depth += 1;
                            else if (c === open) depth -= 1;
                        }
                        if (depth <= 0) break;
                        url = url.slice(0, -1);
                    }
                }
                if (safeLink(url)) {
                    flush();
                    nodes.push({ kind: 'link', href: url, children: [{ kind: 'text', value: url }] });
                    i += url.length;
                    continue;
                }
                buffer += url;
                i += url.length;
                continue;
            }
            buffer += ch;
            i += 1;
        }
        flush();
        return nodes;
    }

    // The index of a closing delimiter run: exactly `delim.length` marker
    // characters, not escaped, not part of a longer run, and preceded by
    // non-space so the content cannot end in whitespace.
    function findDelim(text, from, delim, ch) {
        let i = from;
        while (i < text.length) {
            const at = text.indexOf(delim, i);
            if (at < 0) return -1;
            if (text[at - 1] === ch || text[at + delim.length] === ch) { i = at + 1; continue; }
            let backslashes = 0;
            for (let j = at - 1; j >= 0 && text[j] === '\\'; j -= 1) backslashes += 1;
            if (backslashes % 2 === 1) { i = at + 1; continue; }
            // Space before the run means it cannot close; a later run may.
            if (/\s/.test(text[at - 1] ?? '')) { i = at + 1; continue; }
            return at;
        }
        return -1;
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

    // A click that follows a drag moves the note instead of activating.
    function activatable(element, activate) {
        let press = null;
        // The item drag captures the pointer on pointerdown, which retargets the click to the
        // item; interactive content swallows the press first, like the frame fit button does.
        element.addEventListener('pointerdown', event => { event.stopPropagation(); press = clientPoint(event); });
        element.addEventListener('click', event => {
            if (!event.isTrusted || event.button !== 0) return;
            if (press) {
                const now = clientPoint(event);
                if (Math.hypot(now.x - press.x, now.y - press.y) > 4) return;
            }
            press = null;
            activate(event);
        });
    }

    function renderInline(nodes, handlers) {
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
                    element.append(...renderInline(node.children, handlers));
                    out.push(element);
                    break;
                }
                case 'link': {
                    const link = document.createElement('a');
                    link.className = 'note-link';
                    link.tabIndex = 0;
                    link.append(...renderInline(node.children, handlers));
                    activatable(link, event => {
                        event.preventDefault();
                        handlers.link?.(event, node.href);
                    });
                    link.addEventListener('keydown', event => {
                        if (event.key !== 'Enter' && event.key !== ' ') return;
                        event.preventDefault();
                        handlers.link?.(event, node.href);
                    });
                    out.push(link);
                    break;
                }
                case 'media': {
                    if (node.media === 'video') {
                        const chip = document.createElement('button');
                        chip.type = 'button';
                        chip.className = 'note-video';
                        const play = document.createElement('span');
                        play.className = 'note-video-play';
                        play.textContent = '▶';
                        play.setAttribute('aria-hidden', 'true');
                        const name = document.createElement('span');
                        name.textContent = node.src.split(/[\\/]/).pop() || node.src;
                        chip.append(play, name);
                        chip.title = `Play ${node.src}`;
                        activatable(chip, event => handlers.video?.(event, node.src));
                        out.push(chip);
                    } else {
                        const image = document.createElement('img');
                        image.className = 'note-image';
                        image.alt = node.alt;
                        image.draggable = false;
                        activatable(image, event => handlers.image?.(event, node.src));
                        handlers.load?.(image, node.src);
                        out.push(image);
                    }
                    break;
                }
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