/* Find file references and web addresses in the cells xterm displays, including wrapped scrollback. */
(function (root) {
    'use strict';
    const MEDIA_EXTENSION = /\.(?:png|jpe?g|gif|webp|svg|bmp|tiff?|avif|ico|heic|md|markdown|mp4|mov|m4v|webm)$/i;
    const SCHEME = /^[a-z][a-z\d+.-]*:/i;
    const DRIVE = /^[a-z]:[\\/]/i;
    // Quoted paths can contain spaces. Also accept unquoted absolute
    // paths with spaces when their prefix clearly identifies a path, as in CLI artifact output.
    const TOKENS = /`[^`]+`|"[^"]+"|'[^']+'|(?:[a-z]:[\\/]|~[\\/]|\/)(?![\\/])[^<>`"'()[\]]*?\.(?:png|jpe?g|gif|webp|svg|bmp|tiff?|avif|ico|heic|md|markdown|mp4|mov|m4v|webm)(?=$|[\s<>`"'()[\],;:!?]|\.(?=\s|$))|(?:\\ |[^\s<>`"'()[\]])+/gi;

    function references(text) {
        const found = [];
        for (const { 0: token, index } of text.matchAll(TOKENS)) {
            const quoted = ['`', '"', "'"].includes(token[0]);
            const path = quoted ? token.slice(1, -1) : token.replace(/[.,;:!?]+$/, '');
            if (!MEDIA_EXTENSION.test(path)) continue;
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

    function linksForLine(terminal, y, find = references, through = y) {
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
        })).filter(({ range }) => range.start.y <= through && range.end.y >= y);
    }

    const SUPPORTED = /\.(?:png|jpe?g|gif|webp|md|markdown|mp4|mov|m4v|webm)$/i;
    function internetMedia(path) {
        return /^https?:\/\//i.test(path)
            && (SUPPORTED.test(path.split(/[?#]/)[0])
                || /[?&]format=(?:png|jpe?g|gif|webp)(?:[&#]|$)/i.test(path));
    }

    function previewReferences(text, internet) {
        // Never treat the label of a Markdown link or a piece of a URL as a local file.
        const urls = webReferences(text);
        const local = references(text).filter(({ start, end, path }) =>
            SUPPORTED.test(path) && !/^file:\/\/[^/]/i.test(path)
            && !(text[start - 1] === '[' && text.startsWith('](', end))
            && !urls.some(url => start < url.end && end > url.start));
        if (!internet) return local;
        return local.concat(urls.filter(url => internetMedia(url.path))).sort((a, b) => a.start - b.start);
    }

    // Visit each logical line once, even if just the middle of a wrapped path is on screen.
    // Avoid building cell maps for ordinary output.
    function visibleImages(terminal, internet = false) {
        const buffer = terminal.buffer.active;
        const top = buffer.viewportY, bottom = top + terminal.rows;
        const paths = new Map();
        for (let row = top; row < bottom; row++) {
            const line = buffer.getLine(row);
            if (!line) break;
            const first = row;
            while (row + 1 < bottom && buffer.getLine(row + 1)?.isWrapped) row++;
            if (first === row && !line.isWrapped && !buffer.getLine(row + 1)?.isWrapped
                && !/(?:\.(?:png|jpe?g|gif|webp|md|markdown|mp4|mov|m4v|webm)\b|[?&]format=)/i.test(line.translateToString(true))) continue;
            for (const { text, range } of linksForLine(terminal, first + 1, text => previewReferences(text, internet), row + 1)) {
                paths.delete(text);
                paths.set(text, Math.min(row, range.end.y - 1) - top);
            }
        }
        return Array.from(paths, ([path, row]) => ({ path, row })).slice(-6);
    }

    // Fit into unused cells near the most recent image without reflowing the PTY or moving
    // its cursor. For dense output, use a smaller dismissible overlay away from the prompt.
    function galleryBounds(terminal, width, height, anchor, count, layout = 'smart') {
        const { rows, cols } = terminal, buffer = terminal.buffer.active;
        const cellHeight = height / rows;
        const cursor = buffer.baseY + buffer.cursorY - buffer.viewportY;
        if (layout === 'strip') {
            const h = Math.min(154, height * .34);
            const top = cursor < rows && (cursor + 1) * cellHeight > height - h ? 0 : height - h;
            const w = Math.min(width, count * 264 + (count - 1) * 8);
            return { left: (width - w) / 2, top, width: w, height: h };
        }
        if (layout === 'rail') {
            const w = Math.min(244, width * .36);
            const h = Math.min(height, count * 176);
            const left = cursor < rows && buffer.cursorX * width / cols >= width - w ? 0 : width - w;
            return { left, top: Math.max(0, Math.min(height - h, (anchor + 1) * cellHeight)), width: w, height: h };
        }
        if (layout === 'spotlight') {
            const w = Math.min(width, count > 1 ? 800 : 570);
            const below = cursor < rows / 2;
            const available = cursor >= rows ? height : below ? height - (cursor + 1) * cellHeight : cursor * cellHeight;
            const h = Math.min(height * .60, 420, Math.max(available, height * .32));
            return { left: (width - w) / 2, top: below ? height - h : 0, width: w, height: h };
        }
        const used = Array.from({ length: rows }, (_, row) => {
            const line = buffer.getLine(buffer.viewportY + row);
            const text = line?.translateToString(true) || '';
            // Non-ASCII characters can occupy two columns.
            const end = /^[\x20-\x7e]*$/.test(text) ? text.length : cols;
            return Math.max(end, row === cursor ? buffer.cursorX + 2 : 0);
        });
        const target = Math.min(width, count * 320);
        const maxRows = Math.max(1, Math.floor(Math.min(260, height * .55) / cellHeight));
        let best, score = -Infinity;
        for (let start = 0; start < rows; start++) {
            let occupied = 0;
            for (let end = start; end < Math.min(rows, start + maxRows); end++) {
                occupied = Math.max(occupied, used[end]);
                const left = occupied ? Math.ceil(width * occupied / cols) + 12 : 0;
                const w = Math.min(target, width - left), h = (end - start + 1) * cellHeight;
                if (w < Math.min(156 * count, width * .65) || h < 88) continue;
                const distance = Math.abs(start - anchor - 1);
                const value = w * h / (1 + distance * .08);
                if (value > score) {
                    score = value;
                    best = { left, top: start * cellHeight, width: w, height: h };
                }
            }
        }
        if (best) return best;
        const w = Math.min(width, count * 184), h = Math.min(132, height * .38);
        const below = (anchor + 1) * cellHeight;
        let top = below + h <= height ? below : Math.max(0, anchor * cellHeight - h);
        if (cursor * cellHeight < top + h && (cursor + 1) * cellHeight > top) {
            top = cursor < rows / 2 ? height - h : 0;
        }
        return { left: width - w, top, width: w, height: h };
    }

    const imageLinks = { references, webReferences, linksForLine, visibleImages, galleryBounds, internetMedia };
    if (typeof module !== 'undefined' && module.exports) module.exports = imageLinks;
    else root.TerminalCanvasImageLinks = imageLinks;
})(typeof window === 'undefined' ? globalThis : window);
