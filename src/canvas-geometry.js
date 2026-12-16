/* Pure canvas geometry shared by the renderer and dependency-free tests. */
(function (root) {
    'use strict';
    const center = b => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 });
    function rectFromPoints(a, b) {
        return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(b.x - a.x), h: Math.abs(b.y - a.y) };
    }
    const containsPoint = (b, p) => p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h;
    const intersects = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
    const containsRect = (outer, inner) => inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.w <= outer.x + outer.w && inner.y + inner.h <= outer.y + outer.h;
    // The point where a ray from the element's center toward `toward` leaves its rectangle or ellipse.
    function clipToBounds(b, toward, ellipse = false) {
        const c = center(b), dx = toward.x - c.x, dy = toward.y - c.y;
        const rx = b.w / 2, ry = b.h / 2;
        if ((!dx && !dy) || !rx || !ry) return c;
        const t = ellipse
            ? 1 / Math.sqrt((dx / rx) ** 2 + (dy / ry) ** 2)
            : Math.min(dx ? rx / Math.abs(dx) : Infinity, dy ? ry / Math.abs(dy) : Infinity);
        if (t >= 1) return c; // `toward` lies inside the element; keep the connector visible from the center.
        return { x: c.x + dx * t, y: c.y + dy * t };
    }
    // `lookup(id)` returns `{ bounds, ellipse }` for an attachable element, or null when it is gone.
    function resolveLine(line, lookup) {
        const target = end => (end.id ? lookup(end.id) : null);
        const start = target(line.start), end = target(line.end);
        const anchor = (shape, raw) => (shape ? center(shape.bounds) : { x: raw.x, y: raw.y });
        const a = anchor(start, line.start), b = anchor(end, line.end);
        return {
            start: start ? clipToBounds(start.bounds, b, start.ellipse) : a,
            end: end ? clipToBounds(end.bounds, a, end.ellipse) : b
        };
    }
    function boundsOfPoints(points) {
        const xs = points.map(p => p.x), ys = points.map(p => p.y);
        const x = Math.min(...xs), y = Math.min(...ys);
        return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
    }
    function unionBounds(list) {
        if (!list.length) return null;
        return boundsOfPoints(list.flatMap(b => [{ x: b.x, y: b.y }, { x: b.x + b.w, y: b.y + b.h }]));
    }
    // `elements` are `{ id, groups?, bounds?, z? }`, with `groups` listed outermost first.
    // Grouped elements always select together as their outermost group.
    const outerGroup = e => e.groups?.[0];
    function expandGroups(ids, elements) {
        const groups = new Set(elements.filter(e => ids.has(e.id) && outerGroup(e)).map(outerGroup));
        const result = new Set(ids);
        for (const e of elements) if (groups.has(outerGroup(e))) result.add(e.id);
        return result;
    }
    // The units a selection is made of: each outermost group once, plus every ungrouped element.
    function selectionUnits(elements) {
        return new Set(elements.map(e => outerGroup(e) ?? `element:${e.id}`));
    }
    // Wrapping whole units in a new outermost group keeps the nesting a tree.
    function groupPaths(elements, group) {
        return elements.map(e => [group, ...(e.groups || [])]);
    }
    function ungroupPaths(elements) {
        return elements.map(e => (e.groups || []).slice(1));
    }
    // A group needs at least two direct parts: inner groups or elements. One that holds a single
    // element, or only wraps one inner group, no longer groups anything and is removed.
    function pruneGroupPaths(elements) {
        const parts = new Map();
        for (const e of elements) {
            (e.groups || []).forEach((group, index) => {
                if (!parts.has(group)) parts.set(group, new Set());
                parts.get(group).add(e.groups[index + 1] ?? `element:${e.id}`);
            });
        }
        return elements.map(e => (e.groups || []).filter(group => parts.get(group).size > 1));
    }
    // Everything fully inside a frame travels with it, including nested frames and their contents.
    function frameContents(frame, elements) {
        return elements.filter(e => e.id !== frame.id && e.bounds && containsRect(frame.bounds, e.bounds)).map(e => e.id);
    }
    // The frames that hold part of a gesture when it begins. `moving` are the IDs being moved or
    // resized; `elements` are `{ id, bounds, frame? }` without lines. A frame holds every moving
    // element fully inside it, and every smaller holder inside it, so nested frames grow together.
    // Frames that move themselves hold nothing. The result runs innermost first, as `fitFrames` needs.
    function frameHolders(moving, elements) {
        const ids = new Set(moving), area = b => b.w * b.h;
        const children = elements.filter(e => ids.has(e.id) && e.bounds);
        const holders = elements
            .filter(e => e.frame && !ids.has(e.id) && e.bounds && children.some(c => containsRect(e.bounds, c.bounds)))
            .sort((a, b) => area(a.bounds) - area(b.bounds) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
        return holders.map((frame, index) => ({
            id: frame.id,
            bounds: { ...frame.bounds },
            holds: [
                ...holders.slice(0, index).filter(inner => containsRect(frame.bounds, inner.bounds)).map(inner => inner.id),
                ...children.filter(c => containsRect(frame.bounds, c.bounds)).map(c => c.id)
            ]
        }));
    }
    // New bounds for `holders` (from `frameHolders`) that keep what each holds inside it. A frame
    // never shrinks below its bounds when the gesture began. A side moves out only once a child
    // passes it, and then stays `padding` beyond the child; a held frame also keeps `titleSpace`
    // above it for its title. A child dragged wholly outside a frame's starting bounds has left it
    // and no longer counts. `current(id)` returns `{ bounds, frame? }` as the element is now.
    function fitFrames(holders, current, { padding = 24, titleSpace = 28, maxSize = 200000, limit = 100000 } = {}) {
        const fitted = new Map();
        for (const holder of holders) {
            const start = holder.bounds;
            let left = start.x, top = start.y, right = start.x + start.w, bottom = start.y + start.h;
            for (const id of holder.holds) {
                const child = fitted.has(id) ? { bounds: fitted.get(id), frame: true } : current(id);
                const b = child?.bounds;
                if (!b || !intersects(start, b)) continue;
                const childTop = b.y - (child.frame ? titleSpace : 0);
                if (b.x < start.x) left = Math.min(left, b.x - padding);
                if (childTop < start.y) top = Math.min(top, childTop - padding);
                if (b.x + b.w > start.x + start.w) right = Math.max(right, b.x + b.w + padding);
                if (b.y + b.h > start.y + start.h) bottom = Math.max(bottom, b.y + b.h + padding);
            }
            left = Math.max(left, -limit); top = Math.max(top, -limit);
            // A frame at the size limit keeps its starting side and gives up the side that grew.
            if (right - left > maxSize) { if (left < start.x) left = right - maxSize; else right = left + maxSize; }
            if (bottom - top > maxSize) { if (top < start.y) top = bottom - maxSize; else bottom = top + maxSize; }
            fitted.set(holder.id, { x: left, y: top, w: right - left, h: bottom - top });
        }
        return holders.map(holder => ({ id: holder.id, bounds: fitted.get(holder.id) }));
    }
    // The bounds that fit a frame snugly around `contents` (`{ bounds, frame? }`): `padding` clear of
    // them on every side, with `titleSpace` above a frame inside it for that frame's title. The fit
    // grows or shrinks the frame; a fit smaller than `min` grows around its center. Null when empty.
    function fitFrameToContents(contents, { padding = 24, titleSpace = 28, min = { w: 0, h: 0 }, maxSize = 200000, limit = 100000 } = {}) {
        const boxes = contents.filter(c => c.bounds).map(({ bounds: b, frame }) => (frame ? { ...b, y: b.y - titleSpace, h: b.h + titleSpace } : b));
        if (!boxes.length) return null;
        const box = unionBounds(boxes);
        let x = box.x - padding, y = box.y - padding, w = box.w + 2 * padding, h = box.h + 2 * padding;
        if (w < min.w) { x -= (min.w - w) / 2; w = min.w; }
        if (h < min.h) { y -= (min.h - h) / 2; h = min.h; }
        return {
            x: Math.max(-limit, Math.min(limit, x)), y: Math.max(-limit, Math.min(limit, y)),
            w: Math.min(maxSize, w), h: Math.min(maxSize, h)
        };
    }
    function marquee(rect, elements) {
        return elements.filter(e => e.bounds && containsRect(rect, e.bounds)).map(e => e.id);
    }
    function topmostAt(point, elements) {
        return [...elements].filter(e => e.bounds && containsPoint(e.bounds, point)).sort((a, b) => (b.z || 0) - (a.z || 0))[0] || null;
    }
    // A free spot of `size` beside `parent`, `gap` clear of every rectangle in `taken`. Tries the
    // column to the right first (level with the parent, then below, then above), then the row below.
    function placeBeside(parent, size, taken, gap = 80) {
        const padded = b => ({ x: b.x - gap / 2, y: b.y - gap / 2, w: b.w + gap, h: b.h + gap });
        const free = spot => !taken.some(b => intersects(padded(b), spot));
        const right = parent.x + parent.w + gap, below = parent.y + parent.h + gap;
        const candidates = [];
        for (let step = 0; step < 8; step++) {
            const offset = Math.ceil(step / 2) * (size.h + gap) * (step % 2 ? 1 : -1);
            candidates.push({ x: right, y: parent.y + offset });
        }
        for (let step = 0; step < 4; step++) candidates.push({ x: parent.x + step * (size.w + gap), y: below });
        return candidates.find(spot => free({ ...spot, ...size })) || { x: right, y: parent.y };
    }
    // A free spot of `size` centered on `point` if possible, else the nearest free cell of a grid
    // around it, ring by ring. Falls back to `point` itself when nothing nearby is free.
    function placeNear(point, size, taken, gap = 80) {
        const padded = b => ({ x: b.x - gap / 2, y: b.y - gap / 2, w: b.w + gap, h: b.h + gap });
        const origin = { x: point.x - size.w / 2, y: point.y - size.h / 2 };
        for (let ring = 0; ring <= 4; ring++) {
            for (let row = -ring; row <= ring; row++) {
                for (let col = -ring; col <= ring; col++) {
                    if (Math.max(Math.abs(row), Math.abs(col)) !== ring) continue;
                    const spot = { x: origin.x + col * (size.w + gap), y: origin.y + row * (size.h + gap) };
                    if (!taken.some(b => intersects(padded(b), { ...spot, ...size }))) return spot;
                }
            }
        }
        return origin;
    }
    // Keyboard navigation between terminals. `candidates` are `{ id, bounds }`; the result is an ID or null.
    // Results never depend on the order of `candidates`: every tie ends at the top-left card, then the
    // lower ID, so the same layout always answers the same way.
    const compareKeys = (a, b) => {
        for (let i = 0; i < a.key.length; i++) if (a.key[i] !== b.key[i]) return a.key[i] - b.key[i];
        return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    };
    const best = ranked => (ranked.length ? ranked.sort(compareKeys)[0].id : null);
    const AXES = { left: ['x', -1], right: ['x', 1], up: ['y', -1], down: ['y', 1] };
    const SIZE = { x: 'w', y: 'h' };
    // How far `b` lies outside `a`'s span on `axis`: zero when the spans overlap or touch.
    const spanGap = (a, b, axis) => Math.max(0, b[axis] - (a[axis] + a[SIZE[axis]]), a[axis] - (b[axis] + b[SIZE[axis]]));
    // The nearest candidate in `direction` ('left', 'right', 'up', 'down') from the rectangle `from`.
    // A candidate counts when its center lies past `from`'s center in that direction and it either
    // overlaps `from`'s span across the direction (its "beam") or sits within 45 degrees of it, so a
    // card one column over and far below is not "right". Candidates rank by the gap along the
    // direction plus twice the gap across it, then by how far their centers are off the line of
    // travel, then by how far along it they are. Overlapping and oversized cards have zero gaps, so
    // a card partly under another is still reachable. A card with exactly `from`'s center lies in no
    // direction, so the pair is ordered instead: the one nearer the top left, then the one with the lower
    // ID (`fromId` is `from`'s), comes first and is reached with left and up; the other with right and down.
    function nearestInDirection(from, direction, candidates, fromId) {
        const axes = AXES[direction];
        if (!from || !axes) return null;
        const [major, sign] = axes, minor = major === 'x' ? 'y' : 'x', origin = center(from);
        const ranked = [];
        for (const { id, bounds: b } of candidates) {
            const c = center(b), along = (c[major] - origin[major]) * sign, across = Math.abs(c[minor] - origin[minor]);
            if (along < 0) continue;
            if (along === 0) {
                if (c[minor] !== origin[minor]) continue;
                const order = b.y - from.y || b.x - from.x || (id < fromId ? -1 : id > fromId ? 1 : 0);
                if (order * sign <= 0) continue;
            }
            const offBeam = spanGap(from, b, minor);
            if (offBeam > 0 && across > along) continue;
            const ahead = Math.max(0, sign > 0 ? b[major] - (from[major] + from[SIZE[major]]) : from[major] - (b[major] + b[SIZE[major]]));
            ranked.push({ id, key: [ahead + 2 * offBeam, across, along, b.y, b.x] });
        }
        return best(ranked);
    }
    // With nothing to move from, the candidate nearest `point`: zero for every card under it, then the
    // closest center.
    function nearestToPoint(point, candidates) {
        return best(candidates.map(({ id, bounds: b }) => {
            const dx = Math.max(0, b.x - point.x, point.x - (b.x + b.w)), dy = Math.max(0, b.y - point.y, point.y - (b.y + b.h));
            const c = center(b);
            return { id, key: [Math.hypot(dx, dy), Math.hypot(c.x - point.x, c.y - point.y), b.y, b.x] };
        }));
    }
    // The camera that shows `bounds` inside the viewport, kept `inset` clear of its edges, moving as
    // little as possible and never zooming. Something already in view stays put. Something larger
    // than the view on an axis has its top or left edge, and so its header, brought into view.
    // `avoid` lists rectangles in view coordinates that cover the canvas, such as toolbars and the
    // minimap. The card is also kept beside, above, or below each one, whichever moves least; when no
    // placement clears them all, it is shown within `inset` alone.
    function revealCamera(camera, bounds, view, inset = {}, avoid = []) {
        const { z } = camera;
        const axis = (position, start, size, length, before = 0, after = 0) => {
            let low = before, high = length - after;
            if (high - low < 1) { low = 0; high = length; }
            const near = position + start * z, far = near + size * z;
            if (far - near > high - low || near < low) return position + low - near;
            if (far > high) return position + high - far;
            return position;
        };
        const clamp = n => Math.max(-100000, Math.min(100000, n));
        const place = edges => ({
            x: clamp(axis(camera.x, bounds.x, bounds.w, view.width, edges.left, edges.right)),
            y: clamp(axis(camera.y, bounds.y, bounds.h, view.height, edges.top, edges.bottom)), z
        });
        const shown = c => ({ x: c.x + bounds.x * z, y: c.y + bounds.y * z, w: bounds.w * z, h: bounds.h * z });
        const moved = c => Math.abs(c.x - camera.x) + Math.abs(c.y - camera.y);
        // Widened insets must still hold the whole card; otherwise it would only clear the overlays by
        // running off the far edge of the view.
        const fits = ({ left = 0, top = 0, right = 0, bottom = 0 }) =>
            bounds.w * z <= view.width - left - right && bounds.h * z <= view.height - top - bottom;
        let found = null;
        // Each overlay the card still covers is cleared from one of its four sides by widening that inset;
        // a side that leaves no room for the card is skipped. There are only a few overlays, so trying
        // every combination stays cheap.
        const search = (edges, depth) => {
            if (depth > 0 && !fits(edges)) return;
            const next = place(edges), box = avoid.find(b => intersects(shown(next), b));
            if (!box) { if (!found || moved(next) < moved(found)) found = next; return; }
            if (depth >= avoid.length) return;
            const { left = 0, top = 0, right = 0, bottom = 0 } = edges;
            for (const side of [
                { left: Math.max(left, box.x + box.w) }, { right: Math.max(right, view.width - box.x) },
                { top: Math.max(top, box.y + box.h) }, { bottom: Math.max(bottom, view.height - box.y) }
            ]) {
                const wider = { left, top, right, bottom, ...side };
                if (view.width - wider.left - wider.right >= 1 && view.height - wider.top - wider.bottom >= 1) search(wider, depth + 1);
            }
        };
        search(inset, 0);
        return found || place(inset);
    }
    // Split view. `sizes` are each pane's share of the room, scaled to fill `area` side by side
    // (`orientation: 'row'`) or stacked ('column'), with `gap` pixels between panes for the dividers.
    function splitLayout(area, { orientation, sizes }, gap = 0) {
        const row = orientation === 'row', total = sizes.reduce((sum, size) => sum + size, 0) || 1;
        const room = Math.max(0, (row ? area.w : area.h) - gap * (sizes.length - 1));
        const panes = [], dividers = [];
        let offset = row ? area.x : area.y;
        sizes.forEach((size, index) => {
            const extent = room * size / total;
            panes.push(row ? { x: offset, y: area.y, w: extent, h: area.h } : { x: area.x, y: offset, w: area.w, h: extent });
            offset += extent;
            if (index === sizes.length - 1) return;
            dividers.push(row ? { x: offset, y: area.y, w: gap, h: area.h } : { x: area.x, y: offset, w: area.w, h: gap });
            offset += gap;
        });
        return { panes, dividers };
    }
    // Shares after moving the divider behind pane `index` by `delta` pixels of a `room` pixels long.
    // Only its two neighbours change; each keeps `min` pixels and 2% of the room, or half of what the
    // two have together if that is less. The result sums to 1.
    function moveSplitDivider(sizes, index, delta, room, min = 0) {
        const total = sizes.reduce((sum, size) => sum + size, 0) || 1;
        const shares = sizes.map(size => size / total);
        if (!(room > 0) || index < 0 || index >= shares.length - 1) return shares;
        const pair = shares[index] + shares[index + 1], floor = Math.min(Math.max(min / room, .02), pair / 2);
        const first = Math.max(floor, Math.min(pair - floor, shares[index] + delta / room));
        shares[index] = first; shares[index + 1] = pair - first;
        return shares;
    }
    // The dock: terminals pinned beside the canvas in nested splits. A node is a pinned terminal
    // `{ cardId }` or a split `{ orientation: 'row' | 'column', children, sizes }` of two or more nodes
    // sharing its room, as in `splitLayout`. Nesting stops at DOCK_DEPTH splits.
    const DOCK_DEPTH = 32;
    const dockLeaves = node => (!node ? [] : node.cardId ? [node.cardId] : node.children.flatMap(dockLeaves));
    const dockTerminals = node => (!node ? [] : node.cardId ? node.tabs || [node.cardId] : node.children.flatMap(dockTerminals));
    const dockPane = (node, id) => {
        if (!node) return null;
        if (node.cardId) return (node.tabs || [node.cardId]).includes(id) ? node : null;
        for (const child of node.children) {
            const pane = dockPane(child, id);
            if (pane) return pane;
        }
        return null;
    };
    const replaceDockPane = (node, id, leaf) => (node.cardId ? (node.cardId === id ? leaf : node)
        : { ...node, children: node.children.map(child => replaceDockPane(child, id, leaf)) });
    const dockDepth = node => (!node || node.cardId ? 0 : 1 + Math.max(...node.children.map(dockDepth)));
    const shares = sizes => { const total = sizes.reduce((sum, size) => sum + size, 0) || 1; return sizes.map(size => size / total); };
    // A split never holds a split of its own orientation: those children join it, keeping their room.
    function dockFlatten(node) {
        if (!node || node.cardId) return node;
        const children = [], sizes = [], outerShares = shares(node.sizes);
        node.children.map(dockFlatten).forEach((child, index) => {
            const share = outerShares[index];
            if (child.cardId || child.orientation !== node.orientation) { children.push(child); sizes.push(share); return; }
            shares(child.sizes).forEach((inner, at) => { children.push(child.children[at]); sizes.push(share * inner); });
        });
        return { orientation: node.orientation, children, sizes };
    }
    // Every pinned terminal's rectangle (`panes`, by card ID) and every divider: its rectangle, the
    // path of child indexes to its split, the child before it, and the length of the split's room.
    function dockLayout(node, area, gap = 0) {
        const panes = new Map(), dividers = [];
        const visit = (node, area, path) => {
            if (node.cardId) { panes.set(node.cardId, area); return; }
            const { panes: rects, dividers: lines } = splitLayout(area, node, gap);
            const room = Math.max(0, (node.orientation === 'row' ? area.w : area.h) - gap * (node.children.length - 1));
            node.children.forEach((child, index) => visit(child, rects[index], [...path, index]));
            lines.forEach((rect, index) => dividers.push({ rect, path, index, orientation: node.orientation, room }));
        };
        if (node) visit(node, area, []);
        return { panes, dividers };
    }
    // `tree` with `cardId` pinned on `side` ('left', 'right', 'top', 'bottom') of the pane of `target`,
    // which gives it half its room; without a target that is in the tree, beside the whole dock.
    function dockInsert(tree, cardId, target = null, side = 'bottom') {
        const leaf = { cardId };
        tree = dockRemove(tree, cardId);
        if (!tree) return leaf;
        target = dockPane(tree, target)?.cardId ?? null;
        const orientation = side === 'left' || side === 'right' ? 'row' : 'column', first = side === 'left' || side === 'top';
        const beside = node => ({ orientation, children: first ? [leaf, node] : [node, leaf], sizes: [.5, .5] });
        if (target === null) {
            // Beside the whole dock, the newcomer takes an equal share of a split of its orientation.
            if (tree.cardId || tree.orientation !== orientation) return beside(tree);
            const count = tree.children.length + 1, rest = shares(tree.sizes).map(size => size * (count - 1) / count);
            return { ...tree, children: first ? [leaf, ...tree.children] : [...tree.children, leaf], sizes: first ? [1 / count, ...rest] : [...rest, 1 / count] };
        }
        const visit = node => (node.cardId ? (node.cardId === target ? beside(node) : node) : { ...node, children: node.children.map(visit) });
        return dockFlatten(visit(tree));
    }
    // `tree` without `cardId`. A split left with one child gives way to it, and the other children
    // share the freed room in proportion. Null when no terminal is left.
    function dockRemove(tree, cardId) {
        if (!tree) return null;
        if (tree.cardId) {
            if (!tree.tabs) return tree.cardId === cardId ? null : tree;
            const index = tree.tabs.indexOf(cardId);
            if (index < 0) return tree;
            const tabs = tree.tabs.filter(id => id !== cardId);
            if (tabs.length === 1) return { cardId: tabs[0] };
            return { cardId: tree.cardId === cardId ? tabs[Math.min(index, tabs.length - 1)] : tree.cardId, tabs };
        }
        const kept = tree.children.map((child, index) => [dockRemove(child, cardId), tree.sizes[index]]).filter(([child]) => child);
        if (!kept.length) return null;
        if (kept.length === 1) return kept[0][0];
        return dockFlatten({ orientation: tree.orientation, children: kept.map(([child]) => child), sizes: shares(kept.map(([, size]) => size)) });
    }
    // `tree` after moving the divider behind child `index` of the split at `path`, as `moveSplitDivider`.
    function dockResize(tree, path, index, delta, room, min = 0) {
        const visit = (node, depth) => (depth === path.length
            ? { ...node, sizes: moveSplitDivider(node.sizes, index, delta, room, min) }
            : { ...node, children: node.children.map((child, at) => (at === path[depth] ? visit(child, depth + 1) : child)) });
        return tree && !tree.cardId ? visit(tree, 0) : tree;
    }
    // The side of `rect` that `point` is nearest to, relative to the rectangle's size.
    function dropSide(rect, point) {
        const distances = {
            left: (point.x - rect.x) / rect.w, right: (rect.x + rect.w - point.x) / rect.w,
            top: (point.y - rect.y) / rect.h, bottom: (rect.y + rect.h - point.y) / rect.h
        };
        return Object.keys(distances).reduce((best, side) => (distances[side] < distances[best] ? side : best));
    }
    // Where a terminal dropped at `point` over `rect` goes: 'center' in the middle half of both axes,
    // which shares the pane as a tab, and otherwise the nearest side, as `dropSide`.
    function dropZone(rect, point) {
        const u = (point.x - rect.x) / rect.w, v = (point.y - rect.y) / rect.h;
        return u > .25 && u < .75 && v > .25 && v < .75 ? 'center' : dropSide(rect, point);
    }
    // `tree` with `cardId` as the shown tab of the pane of `target`, after that pane's other tabs.
    function dockAddTab(tree, cardId, target) {
        if (cardId === target) return tree;
        tree = dockRemove(tree, cardId);
        const pane = dockPane(tree, target);
        if (!pane) return tree;
        return replaceDockPane(tree, pane.cardId, { cardId, tabs: [...(pane.tabs || [pane.cardId]), cardId] });
    }
    // A pane of a dock or bundle layout: a terminal, or two or more tabs, each taken from `available`.
    const dockLeaf = available => ({ cardId, tabs }) => {
        if (tabs == null) return available.delete(cardId) ? { cardId } : null;
        if (!Array.isArray(tabs) || tabs.length < 2 || !tabs.includes(cardId) || !tabs.every(id => available.delete(id))) return null;
        return { cardId, tabs: [...tabs] };
    };
    function validPaneTree(tree, leafKey, parseLeaf) {
        const node = (value, depth) => {
            if (!value || typeof value !== 'object') return null;
            if (leafKey in value) return parseLeaf(value);
            const { orientation, children, sizes } = value;
            // `depth` splits enclose this one.
            if (depth >= DOCK_DEPTH || !['row', 'column'].includes(orientation) || !Array.isArray(children) || children.length < 2 || !Array.isArray(sizes)
                || sizes.length !== children.length || !sizes.every(size => typeof size === 'number' && size > 0 && size <= 1)) return null;
            const nodes = children.map(child => node(child, depth + 1));
            return nodes.every(Boolean) ? { orientation, children: nodes, sizes: [...sizes] } : null;
        };
        return node(tree, 0);
    }
    function validDock(dock, cardIds) {
        const available = new Set(cardIds);
        const width = dock?.width;
        if (typeof width !== 'number' || !(width >= .05 && width <= .95)) return null;
        const layout = validPaneTree(dock.layout, 'cardId', dockLeaf(available));
        return layout ? { width, layout } : null;
    }
    // Bundles: terminals sharing one card on the canvas, `{ id, layout }` with a layout like the dock's.
    // A bundle holds two or more terminals of `cardIds`, none of them in `exclude` (pinned) or in an
    // earlier bundle, under an ID of its own. Others are left out.
    function validBundles(bundles, cardIds, exclude = []) {
        if (!Array.isArray(bundles)) return [];
        const available = new Set(cardIds), ids = new Set(), result = [];
        for (const id of exclude) available.delete(id);
        for (const bundle of bundles) {
            const id = bundle?.id;
            if (typeof id !== 'string' || !/^[A-Za-z0-9-]{1,80}$/.test(id) || ids.has(id)) continue;
            const remaining = new Set(available), layout = validPaneTree(bundle.layout, 'cardId', dockLeaf(remaining));
            if (!layout || dockTerminals(layout).length < 2) continue;
            ids.add(id); result.push({ id, layout });
            for (const card of dockTerminals(layout)) available.delete(card);
        }
        return result;
    }
    // Arrange. `cards` are the elements to arrange, `{ id, x, y, w, h }` in board order (terminal cards, or a selection
    // that may include board items), and `links` are `{ from, to }` IDs. Cards joined
    // by links form left-to-right flows: a card's column is its longest path from a card with no incoming link,
    // and each branch stacks below the first one, so a chain stays on one row. A link that closes a cycle and a
    // self-link are ignored. Each set of linked cards gets its own section, in order of its first card, and the
    // unconnected cards follow in a grid. Sizes never change. The result is `[{ id, x, y }]` in card order and
    // depends only on card order, sizes, links, and the cards' top-left corner, which it keeps, so arranging
    // its own output changes nothing. The whole layout then moves down until no card overlaps an `obstacles`
    // rectangle.
    const ARRANGE_GAP = { column: 120, branch: 60, section: 120, grid: 60, clear: 40 };
    function arrangeCards(cards, links = [], obstacles = []) {
        if (!cards.length) return [];
        const gap = ARRANGE_GAP, count = cards.length;
        const index = new Map(cards.map((card, i) => [card.id, i]));
        const out = cards.map(() => new Set()), into = cards.map(() => new Set());
        for (const { from, to } of links) {
            const a = index.get(from), b = index.get(to);
            if (a === undefined || b === undefined || a === b) continue;
            out[a].add(b); into[b].add(a);
        }
        const linked = v => out[v].size > 0 || into[v].size > 0;
        // Depth-first from cards without incoming links, then from any card left on a cycle. A link back to
        // a card still being visited closes a cycle; dropping those leaves an acyclic flow. The first visit
        // to each card defines the tree that places branches.
        const visiting = 1, done = 2, state = new Array(count).fill(0);
        const kept = cards.map(() => []), branches = cards.map(() => []), roots = [], finished = [];
        const visit = v => {
            state[v] = visiting;
            for (const w of [...out[v]].sort((a, b) => a - b)) {
                if (state[w] === visiting) continue;
                kept[v].push(w);
                if (!state[w]) { branches[v].push(w); visit(w); }
            }
            state[v] = done; finished.push(v);
        };
        for (let v = 0; v < count; v++) if (linked(v) && !into[v].size && !state[v]) { roots.push(v); visit(v); }
        for (let v = 0; v < count; v++) if (linked(v) && !state[v]) { roots.push(v); visit(v); }
        // Reverse finishing order is a topological order of the kept links.
        const column = new Array(count).fill(0);
        for (const v of finished.reverse()) for (const w of kept[v]) column[w] = Math.max(column[w], column[v] + 1);
        const band = new Array(count).fill(0);
        const measure = v => {
            const stacked = branches[v].reduce((sum, w, i) => sum + measure(w) + (i ? gap.branch : 0), 0);
            return (band[v] = Math.max(cards[v].h, stacked));
        };
        // Sets of linked cards, found from links in either direction, in order of their first card.
        const parent = cards.map((_, i) => i);
        const find = v => (parent[v] === v ? v : (parent[v] = find(parent[v])));
        out.forEach((targets, a) => targets.forEach(b => { parent[find(a)] = find(b); }));
        const sections = new Map();
        for (const root of roots) {
            const key = find(root);
            if (!sections.has(key)) sections.set(key, { first: count, roots: [], members: [] });
            sections.get(key).roots.push(root);
        }
        for (let v = 0; v < count; v++) if (linked(v)) {
            const section = sections.get(find(v));
            section.members.push(v); section.first = Math.min(section.first, v);
        }
        const position = new Array(count);
        const offsets = (sizes, spacing) => sizes.reduce((list, size, i) => [...list, i ? list[i - 1] + sizes[i - 1] + spacing : 0], []);
        let top = 0;
        for (const section of [...sections.values()].sort((a, b) => a.first - b.first)) {
            const widths = [];
            for (const v of section.members) widths[column[v]] = Math.max(widths[column[v]] || 0, cards[v].w);
            const left = offsets(Array.from(widths, w => w || 0), gap.column);
            const place = (v, y) => {
                position[v] = { x: left[column[v]], y };
                for (const w of branches[v]) { place(w, y); y += band[w] + gap.branch; }
            };
            for (const root of section.roots) { const height = measure(root); place(root, top); top += height + gap.branch; }
            top += gap.section - gap.branch;
        }
        const loose = cards.map((_, v) => v).filter(v => !linked(v));
        if (loose.length) {
            const across = Math.ceil(Math.sqrt(loose.length)), widths = [], heights = [];
            loose.forEach((v, i) => {
                const c = i % across, r = Math.floor(i / across);
                widths[c] = Math.max(widths[c] || 0, cards[v].w); heights[r] = Math.max(heights[r] || 0, cards[v].h);
            });
            const xs = offsets(widths, gap.grid), ys = offsets(heights, gap.grid);
            loose.forEach((v, i) => { position[v] = { x: xs[i % across], y: top + ys[Math.floor(i / across)] }; });
        }
        const origin = { x: Math.round(Math.min(...cards.map(c => c.x))), y: Math.round(Math.min(...cards.map(c => c.y))) };
        const rect = (v, shift) => ({ x: origin.x + position[v].x, y: origin.y + position[v].y + shift, w: cards[v].w, h: cards[v].h });
        const padded = b => ({ x: b.x - gap.clear, y: b.y - gap.clear, w: b.w + gap.clear * 2, h: b.h + gap.clear * 2 });
        let shift = 0;
        for (let moved = true; moved;) {
            moved = false;
            for (let v = 0; v < count && !moved; v++) {
                const card = rect(v, shift), hit = obstacles.find(b => intersects(padded(b), card));
                // Whole pixels keep the moved layout's corner where the next Arrange reads it.
                if (hit) { shift = Math.ceil(hit.y + hit.h + gap.clear - origin.y - position[v].y); moved = true; }
            }
        }
        return cards.map((card, v) => ({ id: card.id, x: origin.x + position[v].x, y: origin.y + position[v].y + shift }));
    }
    // Snapping. Rectangles, `threshold` (a fixed screen distance divided by the zoom), and `grid`
    // (0 for none) are in world units. Each axis snaps on its own: to the nearest target line within
    // `threshold`, otherwise to the grid. A rectangle's lines on an axis are its two edges and its
    // middle; edges snap to edges and middles to middles. A tie goes to the smaller move, then the
    // move toward lower coordinates, so the order of `targets` never matters.
    const SNAP_AXES = { x: { start: 'x', size: 'w', across: 'y', depth: 'h' }, y: { start: 'y', size: 'h', across: 'x', depth: 'w' } };
    const SNAP_EPSILON = 1e-6;
    const snapLines = (r, axis) => { const { start, size } = SNAP_AXES[axis]; return [r[start], r[start] + r[size] / 2, r[start] + r[size]]; };
    const closer = (offset, best) => !best || Math.abs(offset) < Math.abs(best.offset) || (Math.abs(offset) === Math.abs(best.offset) && offset < best.offset);
    // Adding zero turns a rounded -0 into 0.
    const toGrid = (value, grid) => Math.round(value / grid) * grid + 0;
    // Where a moved rectangle lands: `{ x, y, guides }`.
    function snapMove(rect, targets, { threshold = 0, grid = 0 } = {}) {
        const result = { ...rect };
        for (const axis of ['x', 'y']) {
            const { start, size } = SNAP_AXES[axis], own = snapLines(rect, axis);
            let best = null;
            for (const target of targets) {
                snapLines(target, axis).forEach((line, j) => own.forEach((mine, i) => {
                    const offset = line - mine;
                    if ((i === 1) === (j === 1) && Math.abs(offset) <= threshold && closer(offset, best)) best = { offset, line, i };
                }));
            }
            if (best) result[start] = best.line - best.i * rect[size] / 2;
            else if (grid > 0) result[start] = toGrid(rect[start], grid);
        }
        return { x: result.x, y: result.y, guides: snapGuides(result, targets) };
    }
    // The size a rectangle resized from its bottom-right corner snaps to: `{ w, h, guides }`. Its right
    // and bottom edges snap to target edges, and its width and height to target sizes, on the listed
    // `axes`. A size outside `min`..`max` is never chosen; the caller still clamps the result.
    // `gap` places the markers that show a matched size, beside the two rectangles' edges.
    function snapResize(rect, targets, { threshold = 0, grid = 0, axes = ['x', 'y'], min = {}, max = {}, gap = 0 } = {}) {
        const result = { ...rect };
        for (const axis of axes) {
            const { start, size } = SNAP_AXES[axis];
            const fits = value => value >= (min[size] ?? 0) && value <= (max[size] ?? Infinity);
            let best = null;
            const consider = value => {
                const offset = value - rect[size];
                if (fits(value) && Math.abs(offset) <= threshold && closer(offset, best)) best = { offset, value };
            };
            for (const target of targets) {
                consider(target[start] - rect[start]);
                consider(target[start] + target[size] - rect[start]);
                consider(target[size]);
            }
            if (best) result[size] = best.value;
            else if (grid > 0) {
                const end = rect[start] + rect[size];
                const sizes = [toGrid(end, grid), Math.floor(end / grid) * grid, Math.ceil(end / grid) * grid].map(line => line - rect[start]).filter(fits);
                if (sizes.length) result[size] = sizes.reduce((a, b) => (Math.abs(b - rect[size]) < Math.abs(a - rect[size]) ? b : a));
            }
        }
        return { w: result.w, h: result.h, guides: snapGuides(result, targets, { sizes: axes, gap }) };
    }
    // The guides for `rect` where it now lies: `{ x1, y1, x2, y2 }` segments, one along each line it
    // shares with a target, spanning both. For each axis in `sizes`, the nearest target of the same
    // width (x) or height (y) gets a marker beside its top or left edge, and so does `rect`; markers
    // carry `size: true`.
    function snapGuides(rect, targets, { sizes = [], gap = 0 } = {}) {
        const guides = [];
        for (const axis of ['x', 'y']) {
            const { across, depth } = SNAP_AXES[axis], own = snapLines(rect, axis), spans = new Map();
            for (const target of targets) {
                snapLines(target, axis).forEach((line, j) => own.forEach((mine, i) => {
                    if ((i === 1) !== (j === 1) || Math.abs(line - mine) > SNAP_EPSILON) return;
                    const [from, to] = spans.get(mine) || [rect[across], rect[across] + rect[depth]];
                    spans.set(mine, [Math.min(from, target[across]), Math.max(to, target[across] + target[depth])]);
                }));
            }
            for (const [at, [from, to]] of [...spans].sort((a, b) => a[0] - b[0])) {
                guides.push(axis === 'x' ? { x1: at, y1: from, x2: at, y2: to } : { x1: from, y1: at, x2: to, y2: at });
            }
        }
        const c = center(rect), distance = b => Math.hypot(center(b).x - c.x, center(b).y - c.y);
        const nearer = (a, b) => distance(b) < distance(a) || (distance(b) === distance(a) && (b.y - a.y || b.x - a.x) < 0);
        for (const axis of sizes) {
            const { size } = SNAP_AXES[axis];
            const same = targets.filter(target => Math.abs(target[size] - rect[size]) <= SNAP_EPSILON);
            if (!same.length) continue;
            for (const r of [rect, same.reduce((a, b) => (nearer(a, b) ? b : a))]) {
                guides.push(axis === 'x' ? { x1: r.x, y1: r.y - gap, x2: r.x + r.w, y2: r.y - gap, size: true }
                    : { x1: r.x - gap, y1: r.y, x2: r.x - gap, y2: r.y + r.h, size: true });
            }
        }
        return guides;
    }
    const geometry = {
        center, rectFromPoints, containsPoint, containsRect, intersects, clipToBounds, resolveLine, boundsOfPoints, unionBounds,
        outerGroup, expandGroups, selectionUnits, groupPaths, ungroupPaths, pruneGroupPaths, frameContents, frameHolders, fitFrames, fitFrameToContents, marquee, topmostAt,
        placeBeside, placeNear, nearestInDirection, nearestToPoint, revealCamera, snapMove, snapResize, snapGuides, arrangeCards, ARRANGE_GAP,
        splitLayout, moveSplitDivider,
        DOCK_DEPTH, dockLeaves, dockTerminals, dockPane, replaceDockPane, dockDepth, dockFlatten, dockLayout, dockInsert,
        dockRemove, dockResize, dropSide, dropZone, dockAddTab, validPaneTree, validDock, validBundles
    };
    if (typeof module !== 'undefined' && module.exports) module.exports = geometry;
    else root.TerminalCanvasGeometry = geometry;
})(typeof window === 'undefined' ? globalThis : window);
