/* Location snapshots (#99): camera positions saved to the slots 1 to 9, like camera bookmarks in a
   strategy game. Pure list operations, shared by the renderer and dependency-free tests. The host
   validates the saved list in tc-core; this keeps the renderer's copy in the same shape. */
(function (root) {
    'use strict';
    const SLOTS = 9, COORDINATE = 100000, NAME_LIMIT = 100;
    const ID = /^[A-Za-z0-9-]{1,80}$/;
    const finite = (value, min, max) => typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;
    const validCamera = camera => !!camera && finite(camera.x, -COORDINATE, COORDINATE)
        && finite(camera.y, -COORDINATE, COORDINATE) && finite(camera.z, .35, 1.5);
    // Names follow canvas names: one line of at most 100 UTF-16 units, trimmed; empty means none.
    function locationName(value) {
        if (typeof value !== 'string' || value.length > NAME_LIMIT || /[\x00-\x1f]/.test(value)) return null;
        return value.trim();
    }
    // The slots of `raw` that name one of `canvases` ({ id, cardIds }), sorted by slot. A malformed
    // entry, a second entry for a slot, or a slot on a deleted canvas is dropped; so is a terminal no
    // longer on the slot's canvas, while the slot itself is kept.
    function validLocations(raw, canvases) {
        if (!Array.isArray(raw)) return [];
        const owners = new Map(canvases.map(canvas => [canvas.id, new Set(canvas.cardIds)]));
        const taken = new Set(), locations = [];
        for (const entry of raw) {
            const slot = entry?.slot;
            if (!Number.isInteger(slot) || slot < 1 || slot > SLOTS || taken.has(slot)) continue;
            if (typeof entry.canvasId !== 'string' || !owners.has(entry.canvasId) || !validCamera(entry.camera)) continue;
            const name = entry.name == null ? '' : locationName(entry.name);
            if (name === null) continue;
            taken.add(slot);
            const { x, y, z } = entry.camera;
            locations.push({ slot, canvasId: entry.canvasId, camera: { x, y, z },
                ...(name ? { name } : {}),
                ...(typeof entry.cardId === 'string' && ID.test(entry.cardId) && owners.get(entry.canvasId).has(entry.cardId) ? { cardId: entry.cardId } : {}) });
        }
        return locations.sort((a, b) => a.slot - b.slot);
    }
    // Saving over a slot replaces it. A name stays while the slot stays on the same canvas.
    function setLocation(locations, location) {
        const previous = locations.find(entry => entry.slot === location.slot);
        const name = location.name ?? (previous?.canvasId === location.canvasId ? previous.name : undefined);
        const next = { slot: location.slot, canvasId: location.canvasId, camera: { ...location.camera },
            ...(name ? { name } : {}), ...(location.cardId ? { cardId: location.cardId } : {}) };
        return [...locations.filter(entry => entry.slot !== location.slot), next].sort((a, b) => a.slot - b.slot);
    }
    const clearLocation = (locations, slot) => locations.filter(entry => entry.slot !== slot);
    function renameLocation(locations, slot, value) {
        const name = locationName(value);
        if (name === null) return null;
        return locations.map(entry => {
            if (entry.slot !== slot) return entry;
            const { name: _old, ...rest } = entry;
            return name ? { ...rest, name } : rest;
        });
    }
    // Ctrl/Cmd+1 to 9 jumps and Ctrl/Cmd+Shift+1 to 9 saves. The physical digit key is read, so
    // layouts whose digits need Shift (AZERTY) and Shift's symbols (!, @) both work. Alt is never part
    // of the chord: Ctrl+Alt is AltGr on many layouts, which types characters into terminals.
    function locationKey(event) {
        if (!(event.ctrlKey || event.metaKey) || event.altKey) return null;
        const match = /^Digit([1-9])$/.exec(event.code || '');
        return match ? { slot: Number(match[1]), save: !!event.shiftKey } : null;
    }
    // Whether two cameras show the same view, so pressing a slot's keys again returns from it.
    const sameCamera = (a, b) => !!a && !!b && Math.abs(a.x - b.x) < .5 && Math.abs(a.y - b.y) < .5 && Math.abs(a.z - b.z) < .001;
    const locations = { SLOTS, validLocations, setLocation, clearLocation, renameLocation, locationName, locationKey, sameCamera, validCamera };
    if (typeof module !== 'undefined' && module.exports) module.exports = locations;
    else root.TerminalCanvasLocations = locations;
})(typeof window === 'undefined' ? globalThis : window);
