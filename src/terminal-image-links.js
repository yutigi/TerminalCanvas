/* Find image references and web addresses in the cells xterm displays, including wrapped scrollback. */
(function (root) {
    'use strict';
    const IMAGE_EXTENSION = /\.(?:png|jpe?g|gif|webp|svg|bmp|tiff?|avif|ico|heic)$/i;
    const SCHEME = /^[a-z][a-z\d+.-]*:/i;
    const DRIVE = /^[a-z]:[\\/]/i;
    // Quoted paths can contain spaces. Also accept unquoted absolute
    // paths with spaces when their prefix clearly identifies a path, as in CLI artifact output.
    const TOKENS = /`[^`]+`|"[^"]+"|'[^']+'|(?:[a-z]:[\\/]|~[\\/]|\/)(?![\\/])[^<>`"'()[\]]*?\.(?:png|jpe?g|gif|webp|svg|bmp|tiff?|avif|ico|heic)(?=$|[\s<>`"'()[\],;:!?]|\.(?=\s|$))|(?:\\ |[^\s<>`"'()[\]])+/gi;

    function references(text) {
        const found = [];
        for (const { 0: token, index } of text.matchAll(TOKENS)) {
            const quoted = ['`', '"', "'"].includes(token[0]);
            const path = quoted ? token.slice(1, -1) : token.replace(/[.,;:!?]+$/, '');
            if (!IMAGE_EXTENSION.test(path)) continue;
            if (SCHEME.test(path) && !DRIVE.test(path) && !/^file:/i.test(path)) continue;
            if (/^(?:\/\/|\\\\)/.test(path)) continue;
            const start = index + Number(quoted);
            found.push({ path: quoted ? path : path.replaceAll('\\ ', ' '), start, end: start + path.length });
        }
        return found;
    }

    // Stops at quotes, table borders, and full-width punctuation, which end an address in prose.
    const WEB = /\bhttps?:\/\/[^\s<>"`{}|\\^\u2500-\u259f\u3000-\u303f\uff00-\uff0f\uff1a-\uff1f]+/gi;

    function webReferences(text) {
        const found = [];
        for (const { 0: token, index } of text.matchAll(WEB)) {
            // Markdown can repeat the address as its own label: [address](address).
            let url = token.split('](')[0];
            for (;;) {
                const last = url.at(-1), open = { ')': '(', ']': '[' }[last];
                const extra = open ? url.split(last).length > url.split(open).length : /[.,;:!?'*]/.test(last);
                if (!extra) break;
                url = url.slice(0, -1);
            }
            if (URL.canParse(url)) found.push({ path: url, start: index, end: index + url.length });
        }
        return found;
    }

    function linksForLine(terminal, y, find = references) {
        const buffer = terminal.buffer.active;
        let first = y - 1, last = first;
        if (!buffer.getLine(first)) return [];
        const maxRows = Math.ceil(4096 / terminal.cols) + 1;
        while (first > 0 && buffer.getLine(first).isWrapped) {
            if (last - --first >= maxRows) return [];
        }
        while (buffer.getLine(last + 1)?.isWrapped) {
            if (++last - first >= maxRows) return [];
        }

        let text = '';
        const starts = [], ends = [];
        const cell = buffer.getNullCell();
        for (let row = first; row <= last; row++) {
            const line = buffer.getLine(row);
            const width = Math.min(terminal.cols, line.length);
            for (let col = 0; col < width; col++) {
                const value = line.getCell(col, cell);
                const columns = value.getWidth();
                if (columns === 0) continue;
                const chars = value.getChars();
                // xterm can leave the last cell empty when a wide character wraps.
                if (!chars && col === width - 1 && row < last && buffer.getLine(row + 1).getCell(0)?.getWidth() === 2) break;
                const start = { x: col + 1, y: row + 1 }, end = { x: col + columns, y: row + 1 };
                for (let i = 0; i < Math.max(1, chars.length); i++) {
                    starts.push(start);
                    ends.push(end);
                }
                text += chars || ' ';
            }
        }
        return find(text).map(({ path, start, end }) => ({
            text: path, range: { start: starts[start], end: ends[end - 1] }
        })).filter(({ range }) => range.start.y <= y && range.end.y >= y);
    }

    const imageLinks = { references, webReferences, linksForLine };
    if (typeof module !== 'undefined' && module.exports) module.exports = imageLinks;
    else root.TerminalCanvasImageLinks = imageLinks;
})(typeof window === 'undefined' ? globalThis : window);
