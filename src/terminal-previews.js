/* Desktop preview resources. The host validates and reads bytes, never the webview. */
(function (root) {
    'use strict';

    // Bound memory and reuse recent image and Markdown downloads when clicked again.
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
                if (result.video) {
                    // Video URLs refer to the host's most recent previews and can be evicted.
                    remove(key);
                    return result;
                }
                item.size = (result.image || result.markdown || '').length;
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

    function video(url) {
        const clip = document.createElement('video');
        clip.controls = true;
        clip.playsInline = true;
        clip.preload = 'metadata';
        clip.src = url;
        return clip;
    }

    function release(clip) {
        clip.pause();
        clip.removeAttribute('src');
        clip.load();
    }

    const previews = { downloadCache, markdown, video, release };
    if (typeof module !== 'undefined' && module.exports) module.exports = previews;
    else root.TerminalCanvasPreviews = previews;
})(typeof window === 'undefined' ? globalThis : window);
