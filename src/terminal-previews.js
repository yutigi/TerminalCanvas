/* Desktop preview resources. The host validates and reads bytes, never the webview. */
(function (root) {
    'use strict';

    // Bound memory and reuse recent downloads when a URL scrolls back into view.
    function downloadCache() {
        const entries = new Map();
        const budget = 24 * 1024 * 1024;
        let size = 0;
        function remove(key) {
            size -= entries.get(key).size;
            entries.delete(key);
        }
        async function get(key, load) {
            const hit = entries.get(key);
            if (hit && hit.expires > Date.now()) return hit.promise;
            if (hit) remove(key);
            const item = { promise: load(), size: 0, expires: Date.now() + 300000 };
            entries.set(key, item);
            try {
                const result = await item.promise;
                if (entries.get(key) !== item) return result;
                item.size = (result.image || result.markdown || result.video || '').length;
                size += item.size;
                if (item.size > budget) remove(key);
                while (entries.size > 12 || size > budget) remove(entries.keys().next().value);
                return result;
            } catch (error) {
                if (entries.get(key) === item) remove(key);
                throw error;
            }
        }
        return { get, clear() { entries.clear(); size = 0; } };
    }

    function markdown(html) {
        const article = document.createElement('article');
        article.className = 'terminal-markdown';
        // The native Markdown parser escapes HTML and omits all link/image destinations.
        article.innerHTML = html;
        return article;
    }

    function video(data, controls) {
        const comma = data.indexOf(',');
        const encoded = data.slice(comma + 1);
        const bytes = Uint8Array.fromBase64 ? Uint8Array.fromBase64(encoded) : Uint8Array.from(atob(encoded), c => c.charCodeAt(0));
        const clip = document.createElement('video');
        clip.controls = controls;
        clip.muted = !controls;
        clip.playsInline = true;
        clip.preload = 'auto';
        clip.src = URL.createObjectURL(new Blob([bytes], { type: data.slice(5, data.indexOf(';')) }));
        return clip;
    }

    function release(clip) {
        clip.pause();
        URL.revokeObjectURL(clip.src);
        clip.removeAttribute('src');
        clip.load();
    }

    function frame(source, width, height) {
        const canvas = document.createElement('canvas');
        const scale = Math.min(1, 800 / width, 600 / height);
        canvas.width = Math.max(1, Math.round(scale * width));
        canvas.height = Math.max(1, Math.round(scale * height));
        canvas.getContext('2d').drawImage(source, 0, 0, canvas.width, canvas.height);
        return canvas;
    }

    async function thumbnail(result) {
        if (result.markdown !== undefined) return markdown(result.markdown);
        if (result.video) {
            const clip = video(result.video, false);
            let timer;
            try {
                await new Promise((resolve, reject) => {
                    clip.onloadeddata = resolve;
                    clip.onerror = reject;
                    timer = setTimeout(reject, 6000);
                });
                return frame(clip, clip.videoWidth, clip.videoHeight);
            } finally {
                clearTimeout(timer);
                release(clip);
            }
        }
        const source = new Image();
        source.src = result.image;
        await source.decode();
        return frame(source, source.naturalWidth, source.naturalHeight);
    }

    const previews = { downloadCache, markdown, video, release, thumbnail };
    if (typeof module !== 'undefined' && module.exports) module.exports = previews;
    else root.TerminalCanvasPreviews = previews;
})(typeof window === 'undefined' ? globalThis : window);
