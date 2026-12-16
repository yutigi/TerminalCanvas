const test = require('node:test');
const assert = require('node:assert/strict');
const G = require('../src/canvas-geometry.js');

const near = (actual, expected) => {
    for (const axis of ['x', 'y']) assert.ok(Math.abs(actual[axis] - expected[axis]) < 1e-9, `${axis}: ${actual[axis]} != ${expected[axis]}`);
};

test('connectors leave rectangles and ellipses at their borders, or the center when the target is inside', () => {
    const box = { x: 0, y: 0, w: 200, h: 100 };
    near(G.clipToBounds(box, { x: 500, y: 50 }), { x: 200, y: 50 });
    near(G.clipToBounds(box, { x: 100, y: -400 }), { x: 100, y: 0 });
    near(G.clipToBounds(box, { x: 120, y: 60 }), { x: 100, y: 50 });
    const circle = { x: 0, y: 0, w: 100, h: 100 };
    near(G.clipToBounds(circle, { x: 50 + 300, y: 50 + 300 }, true), { x: 50 + 50 / Math.SQRT2, y: 50 + 50 / Math.SQRT2 });
    near(G.clipToBounds({ x: 0, y: 0, w: 0, h: 50 }, { x: 10, y: 10 }), { x: 0, y: 25 });
});

test('lines resolve free points and attached elements', () => {
    const shapes = { a: { bounds: { x: 0, y: 0, w: 100, h: 100 } }, b: { bounds: { x: 300, y: 0, w: 100, h: 100 }, ellipse: true } };
    const lookup = id => shapes[id] || null;
    const both = G.resolveLine({ start: { id: 'a' }, end: { id: 'b' } }, lookup);
    near(both.start, { x: 100, y: 50 });
    near(both.end, { x: 300, y: 50 });
    const free = G.resolveLine({ start: { x: -5, y: 7 }, end: { id: 'a' } }, lookup);
    near(free.start, { x: -5, y: 7 });
    near(free.end, G.clipToBounds(shapes.a.bounds, { x: -5, y: 7 }));
    assert.equal(free.end.x, 0, 'attached end sits on the border facing the free point');
});

test('nested groups select as their outermost group and unwrap one level at a time', () => {
    const elements = [{ id: 'a', groups: ['outer', 'inner'] }, { id: 'b', groups: ['outer', 'inner'] }, { id: 'c', groups: ['outer'] }, { id: 'd' }];
    assert.deepEqual([...G.expandGroups(new Set(['a']), elements)].sort(), ['a', 'b', 'c'], 'an inner member selects the whole outer group');
    assert.deepEqual([...G.selectionUnits(elements)].sort(), ['element:d', 'outer']);
    assert.deepEqual(G.groupPaths(elements, 'top'), [['top', 'outer', 'inner'], ['top', 'outer', 'inner'], ['top', 'outer'], ['top']]);
    assert.deepEqual(G.ungroupPaths(elements), [['inner'], ['inner'], [], []]);
    const afterUngroup = elements.map((e, i) => ({ ...e, groups: G.ungroupPaths(elements)[i] }));
    assert.deepEqual([...G.expandGroups(new Set(['a']), afterUngroup)].sort(), ['a', 'b'], 'the inner group survives');
    assert.deepEqual(G.pruneGroupPaths([{ id: 'a', groups: ['g', 'solo'] }, { id: 'b', groups: ['g'] }, { id: 'c', groups: ['lonely'] }]), [['g'], ['g'], []]);
    const wrapper = [{ id: 'a', groups: ['outer', 'inner'] }, { id: 'b', groups: ['outer', 'inner'] }];
    assert.deepEqual(G.pruneGroupPaths(wrapper), [['inner'], ['inner']], 'a group that only wraps one inner group is removed');
    const chain = [{ id: 'a', groups: ['x', 'y', 'z'] }, { id: 'b', groups: ['x', 'y', 'z'] }, { id: 'c', groups: ['x'] }];
    assert.deepEqual(G.pruneGroupPaths(chain), [['x', 'z'], ['x', 'z'], ['x']], 'a redundant middle level is removed');
});

test('groups expand to every member and leave ungrouped elements alone', () => {
    const elements = [{ id: 'a', groups: ['g1'] }, { id: 'b', groups: ['g1'] }, { id: 'c' }, { id: 'd', groups: ['g2'] }];
    assert.deepEqual([...G.expandGroups(new Set(['a']), elements)].sort(), ['a', 'b']);
    assert.deepEqual([...G.expandGroups(new Set(['c']), elements)], ['c']);
    assert.deepEqual([...G.expandGroups(new Set(['b', 'd']), elements)].sort(), ['a', 'b', 'd']);
});

test('frames contain fully enclosed elements, including nested frames, but not overlapping ones', () => {
    const frame = { id: 'frame', bounds: { x: 0, y: 0, w: 500, h: 400 } };
    const elements = [
        frame,
        { id: 'inner-frame', bounds: { x: 20, y: 20, w: 200, h: 200 } },
        { id: 'nested-note', bounds: { x: 40, y: 40, w: 50, h: 50 } },
        { id: 'edge', bounds: { x: 450, y: 10, w: 100, h: 50 } },
        { id: 'outside', bounds: { x: 900, y: 0, w: 10, h: 10 } }
    ];
    assert.deepEqual(G.frameContents(frame, elements), ['inner-frame', 'nested-note']);
    assert.deepEqual(G.marquee({ x: 30, y: 30, w: 100, h: 100 }, elements), ['nested-note']);
});

test('frames that hold a moving element grow to keep it, innermost first', () => {
    const elements = [
        { id: 'outer', frame: true, bounds: { x: 0, y: 0, w: 1000, h: 800 } },
        { id: 'inner', frame: true, bounds: { x: 40, y: 40, w: 400, h: 300 } },
        { id: 'term', bounds: { x: 60, y: 60, w: 200, h: 100 } },
        { id: 'other', frame: true, bounds: { x: 2000, y: 0, w: 300, h: 300 } }
    ];
    const holders = G.frameHolders(['term'], elements);
    assert.deepEqual(holders.map(h => [h.id, h.holds]), [['inner', ['term']], ['outer', ['inner', 'term']]]);
    const at = bounds => id => (id === 'term' ? { bounds } : { ...elements.find(e => e.id === id), bounds: elements.find(e => e.id === id).bounds });
    // Still inside: nothing grows, even within the padding of an edge.
    assert.deepEqual(G.fitFrames(holders, at({ x: 230, y: 230, w: 200, h: 100 }), { padding: 20 }).map(f => f.bounds),
        [elements[1].bounds, elements[0].bounds]);
    // Past the inner frame's right and bottom edges: it grows to the child plus padding; the outer one is still clear.
    let fitted = G.fitFrames(holders, at({ x: 400, y: 300, w: 200, h: 100 }), { padding: 20 });
    assert.deepEqual(fitted[0].bounds, { x: 40, y: 40, w: 580, h: 380 });
    assert.deepEqual(fitted[1].bounds, elements[0].bounds);
    // Past the top left: the outer frame grows around the inner one and keeps room for its title.
    fitted = G.fitFrames(holders, at({ x: 10, y: 30, w: 200, h: 100 }), { padding: 20, titleSpace: 30 });
    assert.deepEqual(fitted[0].bounds, { x: -10, y: 10, w: 450, h: 330 });
    assert.deepEqual(fitted[1].bounds, { x: -30, y: -40, w: 1030, h: 840 });
});

test('frames keep their starting size when a child is dragged wholly outside, and stay within limits', () => {
    const frame = { id: 'frame', frame: true, bounds: { x: 0, y: 0, w: 500, h: 400 } };
    const holders = G.frameHolders(['note'], [frame, { id: 'note', bounds: { x: 10, y: 10, w: 50, h: 50 } }]);
    const at = bounds => id => (id === 'note' ? { bounds } : frame);
    assert.deepEqual(G.fitFrames(holders, at({ x: 600, y: 10, w: 50, h: 50 }))[0].bounds, frame.bounds);
    assert.deepEqual(G.fitFrames(holders, at({ x: 480, y: 10, w: 50, h: 50 }), { padding: 10 })[0].bounds, { x: 0, y: 0, w: 540, h: 400 });
    // At the size limit the frame keeps its starting side.
    assert.deepEqual(G.fitFrames(holders, at({ x: -900, y: 10, w: 950, h: 50 }), { padding: 0, maxSize: 1200 })[0].bounds, { x: -700, y: 0, w: 1200, h: 400 });
    assert.deepEqual(G.fitFrames(holders, at({ x: 450, y: 10, w: 950, h: 50 }), { padding: 0, maxSize: 1200 })[0].bounds, { x: 0, y: 0, w: 1200, h: 400 });
});

test('moving frames and their contents hold nothing; equal frames nest in a stable order', () => {
    const elements = [
        { id: 'b', frame: true, bounds: { x: 0, y: 0, w: 500, h: 500 } },
        { id: 'a', frame: true, bounds: { x: 0, y: 0, w: 500, h: 500 } },
        { id: 'moving-frame', frame: true, bounds: { x: 10, y: 40, w: 300, h: 300 } },
        { id: 'note', bounds: { x: 20, y: 50, w: 10, h: 10 } }
    ];
    const holders = G.frameHolders(['moving-frame', 'note'], elements);
    assert.deepEqual(holders.map(h => [h.id, h.holds]), [['a', ['moving-frame', 'note']], ['b', ['a', 'moving-frame', 'note']]]);
    assert.deepEqual(G.frameHolders(['note'], [{ id: 'far', frame: true, bounds: { x: 900, y: 0, w: 10, h: 10 } }]), []);
    // A moved frame keeps room for its title inside the frame that holds it, and so does each grown holder.
    const current = id => ({ ...elements.find(e => e.id === id), ...(id === 'moving-frame' ? { bounds: { x: 10, y: 5, w: 300, h: 300 } } : {}) });
    assert.deepEqual(G.fitFrames(holders, current, { padding: 10, titleSpace: 30 }).map(f => f.bounds.y), [-35, -75]);
});

test('fitting a frame wraps its contents snugly, with room for inner frame titles and a minimum size', () => {
    const contents = [
        { bounds: { x: 100, y: 100, w: 200, h: 100 } },
        { bounds: { x: 400, y: 300, w: 100, h: 100 }, frame: true }
    ];
    assert.deepEqual(G.fitFrameToContents(contents, { padding: 10, titleSpace: 30 }), { x: 90, y: 90, w: 420, h: 320 });
    assert.deepEqual(G.fitFrameToContents([contents[1]], { padding: 10, titleSpace: 30 }), { x: 390, y: 260, w: 120, h: 150 });
    assert.deepEqual(G.fitFrameToContents([{ bounds: { x: 0, y: 0, w: 20, h: 20 } }], { padding: 10, min: { w: 120, h: 80 } }), { x: -50, y: -30, w: 120, h: 80 });
    assert.deepEqual(G.fitFrameToContents([{ bounds: { x: 0, y: 0, w: 900, h: 20 } }], { padding: 0, maxSize: 500 }), { x: 0, y: 0, w: 500, h: 20 });
    assert.equal(G.fitFrameToContents([]), null);
});

test('hit testing prefers the highest element and normalizes dragged rectangles', () => {
    const elements = [{ id: 'frame', z: -500, bounds: { x: 0, y: 0, w: 500, h: 500 } }, { id: 'note', z: 3, bounds: { x: 10, y: 10, w: 50, h: 50 } }];
    assert.equal(G.topmostAt({ x: 20, y: 20 }, elements).id, 'note');
    assert.equal(G.topmostAt({ x: 200, y: 200 }, elements).id, 'frame');
    assert.equal(G.topmostAt({ x: 900, y: 900 }, elements), null);
    assert.deepEqual(G.rectFromPoints({ x: 10, y: 50 }, { x: -10, y: 20 }), { x: -10, y: 20, w: 20, h: 30 });
    assert.deepEqual(G.unionBounds([{ x: 0, y: 0, w: 10, h: 10 }, { x: -5, y: 20, w: 5, h: 5 }]), { x: -5, y: 0, w: 15, h: 25 });
    assert.equal(G.unionBounds([]), null);
});

test('rectangles intersect only when they overlap', () => {
    const a = { x: 0, y: 0, w: 10, h: 10 };
    assert.equal(G.intersects(a, { x: 5, y: 5, w: 10, h: 10 }), true);
    assert.equal(G.intersects(a, { x: 10, y: 0, w: 5, h: 5 }), false, 'touching edges do not overlap');
    assert.equal(G.intersects(a, { x: -20, y: -20, w: 5, h: 5 }), false);
});

test('requested terminals open to the right of their parent, then in the next free spot', () => {
    const parent = { x: 0, y: 0, w: 660, h: 430 }, size = { w: 660, h: 430 };
    assert.deepEqual(G.placeBeside(parent, size, [parent]), { x: 740, y: 0 });
    const right = { x: 740, y: 0, w: 660, h: 430 };
    assert.deepEqual(G.placeBeside(parent, size, [parent, right]), { x: 740, y: 510 }, 'below the first sibling');
    const below = { x: 740, y: 510, w: 660, h: 430 };
    assert.deepEqual(G.placeBeside(parent, size, [parent, right, below]), { x: 740, y: -510 }, 'then above');
    const wall = { x: 700, y: -100000, w: 800, h: 200000 };
    assert.deepEqual(G.placeBeside(parent, size, [parent, wall]), { x: 0, y: 510 }, 'the row below when the column is full');
    const everywhere = { x: -100000, y: -100000, w: 200000, h: 200000 };
    assert.deepEqual(G.placeBeside(parent, size, [everywhere]), { x: 740, y: 0 }, 'beside the parent when nothing is free');
});

test('terminals requested from outside open centered in view, or in the nearest free grid cell', () => {
    const size = { w: 600, h: 400 }, center = { x: 1000, y: 500 };
    assert.deepEqual(G.placeNear(center, size, []), { x: 700, y: 300 });
    const middle = { x: 700, y: 300, w: 600, h: 400 };
    const spot = G.placeNear(center, size, [middle]);
    assert.equal(G.intersects({ ...spot, ...size }, middle), false);
    assert.equal(Math.max(Math.abs(spot.x - 700) / 680, Math.abs(spot.y - 300) / 480), 1, 'the first ring around the center');
    const everywhere = { x: -100000, y: -100000, w: 200000, h: 200000 };
    assert.deepEqual(G.placeNear(center, size, [everywhere]), { x: 700, y: 300 });
});

// A 3 x 2 grid of 660 x 430 cards, 40 px apart.
const grid = ['a', 'b', 'c', 'd', 'e', 'f'].map((id, i) => ({ id, bounds: { x: (i % 3) * 700, y: Math.floor(i / 3) * 470, w: 660, h: 430 } }));
const from = (list, id) => list.find(c => c.id === id).bounds;
const others = (list, id) => list.filter(c => c.id !== id);
const go = (list, id, direction) => G.nearestInDirection(from(list, id), direction, others(list, id));

test('directional navigation moves along rows and columns and stops at the edges', () => {
    assert.equal(go(grid, 'a', 'right'), 'b');
    assert.equal(go(grid, 'b', 'right'), 'c');
    assert.equal(go(grid, 'c', 'right'), null);
    assert.equal(go(grid, 'a', 'left'), null);
    assert.equal(go(grid, 'a', 'up'), null);
    assert.equal(go(grid, 'b', 'down'), 'e');
    assert.equal(go(grid, 'e', 'up'), 'b');
    assert.equal(go(grid, 'f', 'left'), 'e');
    assert.equal(G.nearestInDirection(from(grid, 'a'), 'sideways', others(grid, 'a')), null);
    assert.equal(G.nearestInDirection(null, 'right', grid), null);
    assert.equal(G.nearestInDirection(from(grid, 'a'), 'right', []), null);
});

test('a missing neighbor in the beam falls back to the nearest diagonal, never to one far off-axis', () => {
    // Only the diagonal is left to the right of `a`; it lies within 45 degrees (700 along, 470 across).
    const sparse = grid.filter(c => ['a', 'e', 'd'].includes(c.id));
    assert.equal(go(sparse, 'a', 'right'), 'e');
    // From `d`, `a` is straight up; the diagonal `e` is not up at all.
    assert.equal(go(sparse, 'd', 'up'), 'a');
    // A column with small offsets: the card below is never "right" of the one above.
    const column = [{ id: 'top', bounds: { x: 0, y: 0, w: 600, h: 400 } }, { id: 'below', bounds: { x: 30, y: 440, w: 600, h: 400 } }];
    assert.equal(go(column, 'top', 'right'), null);
    assert.equal(go(column, 'top', 'down'), 'below');
    // A nearby diagonal beats a beam card far away; the gap across counts double.
    const mixed = [{ id: 'o', bounds: { x: 0, y: 0, w: 100, h: 100 } }, { id: 'far', bounds: { x: 2000, y: 0, w: 100, h: 100 } }, { id: 'near', bounds: { x: 150, y: 120, w: 100, h: 100 } }];
    assert.equal(go(mixed, 'o', 'right'), 'near');
});

test('ties break by alignment, distance, then top-left and ID, independent of input order', () => {
    const origin = { id: 'o', bounds: { x: 0, y: 200, w: 100, h: 100 } };
    // Two cards at the same gap overlapping the beam: the one better aligned with the line of travel wins.
    const aligned = [origin, { id: 'high', bounds: { x: 200, y: 120, w: 100, h: 100 } }, { id: 'level', bounds: { x: 200, y: 210, w: 100, h: 100 } }];
    assert.equal(go(aligned, 'o', 'right'), 'level');
    // Mirror images above and below tie on every distance; the upper one wins either way round.
    const mirrored = [origin, { id: 'z-below', bounds: { x: 200, y: 260, w: 100, h: 100 } }, { id: 'z-above', bounds: { x: 200, y: 140, w: 100, h: 100 } }];
    assert.equal(go(mirrored, 'o', 'right'), 'z-above');
    assert.equal(G.nearestInDirection(origin.bounds, 'right', others(mirrored, 'o').reverse()), 'z-above');
    // Identical rectangles fall back to the ID.
    const same = { x: 200, y: 200, w: 100, h: 100 };
    const twins = [origin, { id: 'b', bounds: { ...same } }, { id: 'a', bounds: { ...same } }];
    assert.equal(go(twins, 'o', 'right'), 'a');
    assert.equal(G.nearestInDirection(origin.bounds, 'right', others(twins, 'o').reverse()), 'a');
});

test('oversized and overlapping cards stay reachable in both directions', () => {
    const cards = [
        { id: 'huge', bounds: { x: 0, y: 0, w: 2400, h: 1800 } },
        { id: 'inside', bounds: { x: 1800, y: 600, w: 400, h: 300 } },
        { id: 'beside', bounds: { x: 2500, y: 0, w: 660, h: 430 } }
    ];
    assert.equal(go(cards, 'huge', 'right'), 'inside');
    assert.equal(go(cards, 'inside', 'left'), 'huge');
    assert.equal(go(cards, 'inside', 'right'), 'beside');
    // The oversized card's edge is 100 px away and overlaps the beam; the small one is further and lower.
    assert.equal(go(cards, 'beside', 'left'), 'huge');
    assert.equal(go(cards, 'huge', 'down'), null);
});

test('cards with exactly the same center are ordered so each reaches the other', () => {
    // Concentric: the larger card's corner is nearer the top left, so it comes first.
    const nested = [{ id: 'outer', bounds: { x: -200, y: -200, w: 1060, h: 830 } }, { id: 'inner', bounds: { x: 0, y: 0, w: 660, h: 430 } }];
    const reach = (list, id, direction) => G.nearestInDirection(from(list, id), direction, others(list, id), id);
    assert.deepEqual(['left', 'up', 'right', 'down'].map(d => reach(nested, 'inner', d)), ['outer', 'outer', null, null]);
    assert.deepEqual(['left', 'up', 'right', 'down'].map(d => reach(nested, 'outer', d)), [null, null, 'inner', 'inner']);
    // Identical rectangles fall back to the ID of the card moved from.
    const same = { x: 100, y: 100, w: 400, h: 300 };
    const stacked = [{ id: 'a', bounds: { ...same } }, { id: 'b', bounds: { ...same } }];
    assert.equal(reach(stacked, 'a', 'right'), 'b');
    assert.equal(reach(stacked, 'a', 'left'), null);
    assert.equal(reach(stacked, 'b', 'left'), 'a');
    assert.equal(reach(stacked, 'b', 'down'), null);
    // A card on the same line but off to the side is not "ahead" when the centers differ.
    const level = [{ id: 'o', bounds: { x: 0, y: 0, w: 100, h: 100 } }, { id: 'side', bounds: { x: 0, y: 300, w: 100, h: 100 } }];
    assert.equal(reach(level, 'o', 'right'), null);
});

test('with nothing to move from, the card under or nearest the point is chosen deterministically', () => {
    assert.equal(G.nearestToPoint({ x: 1000, y: 200 }, grid), 'b');
    assert.equal(G.nearestToPoint({ x: -500, y: 2000 }, grid), 'd');
    // A point between two cards picks the nearer edge, then the top-left one on an exact tie.
    assert.equal(G.nearestToPoint({ x: 680, y: 200 }, grid), 'a');
    assert.equal(G.nearestToPoint({ x: 680, y: 200 }, [...grid].reverse()), 'a');
    assert.equal(G.nearestToPoint({ x: 0, y: 0 }, []), null);
});

test('revealing a card pans as little as possible, keeps zoom, and shows the header of oversized cards', () => {
    const view = { width: 1000, height: 700 }, inset = { left: 72, top: 24, right: 24, bottom: 88 };
    const card = { x: 0, y: 0, w: 400, h: 300 };
    // Already in view: nothing moves.
    assert.deepEqual(G.revealCamera({ x: 100, y: 100, z: 1 }, card, view, inset), { x: 100, y: 100, z: 1 });
    // Off to the right and below: its far edges come to the insets.
    assert.deepEqual(G.revealCamera({ x: 900, y: 600, z: 1 }, card, view, inset), { x: 1000 - 24 - 400, y: 700 - 88 - 300, z: 1 });
    // Off to the left and above at half zoom: its near edges come to the insets.
    assert.deepEqual(G.revealCamera({ x: -500, y: -500, z: .5 }, card, view, inset), { x: 72, y: 24, z: .5 });
    // Larger than the view: its top-left corner, with the header, is shown.
    const huge = { x: 1000, y: 1000, w: 2400, h: 1800 };
    assert.deepEqual(G.revealCamera({ x: 0, y: 0, z: 1 }, huge, view, inset), { x: 72 - 1000, y: 24 - 1000, z: 1 });
    assert.deepEqual(G.revealCamera({ x: 72 - 1000, y: 24 - 1000, z: 1 }, huge, view, inset), { x: 72 - 1000, y: 24 - 1000, z: 1 });
    // The camera stays inside the canvas bounds, and a tiny view ignores the insets.
    assert.deepEqual(G.revealCamera({ x: 0, y: 0, z: 1.5 }, { x: 100000, y: -100000, w: 400, h: 300 }, view, inset), { x: -100000, y: 100000, z: 1.5 });
    assert.deepEqual(G.revealCamera({ x: 500, y: 0, z: 1 }, card, { width: 50, height: 700 }, inset), { x: 0, y: 24, z: 1 });
});

test('revealing a card also clears the overlays over the canvas, moving as little as possible', () => {
    const view = { width: 1000, height: 700 }, inset = { left: 24, top: 24, right: 24, bottom: 24 };
    const minimap = { x: 740, y: 480, w: 260, h: 220 }, tools = { x: 0, y: 200, w: 70, h: 300 };
    const card = { x: 0, y: 0, w: 400, h: 300 };
    const onScreen = camera => ({ x: camera.x + card.x * camera.z, y: camera.y + card.y * camera.z, w: card.w * camera.z, h: card.h * camera.z });
    // Off to the lower right, the plain reveal would put it under the minimap; it stops just above it,
    // which moves less than stopping to its left.
    const lowerRight = G.revealCamera({ x: 900, y: 600, z: 1 }, card, view, inset, [minimap, tools]);
    assert.deepEqual(lowerRight, { x: 1000 - 24 - 400, y: 480 - 300, z: 1 });
    assert.equal(G.intersects(onScreen(lowerRight), minimap), false);
    // Already in view but partly under the minimap: it moves out from under it.
    assert.deepEqual(G.revealCamera({ x: 500, y: 300, z: 1 }, card, view, inset, [minimap]), { x: 500, y: 180, z: 1 });
    // Already clear: nothing moves.
    assert.deepEqual(G.revealCamera({ x: 200, y: 100, z: 1 }, card, view, inset, [minimap, tools]), { x: 200, y: 100, z: 1 });
    // Off to the left beside the left toolbar: it stops to the toolbar's right.
    assert.deepEqual(G.revealCamera({ x: -900, y: 250, z: 1 }, card, view, inset, [minimap, tools]), { x: 70, y: 250, z: 1 });
    // Too large to clear them all: it is shown within the insets alone, header first.
    const huge = { x: 0, y: 0, w: 2400, h: 1800 };
    assert.deepEqual(G.revealCamera({ x: 500, y: 500, z: 1 }, huge, view, inset, [minimap, tools]), { x: 24, y: 24, z: 1 });
});

test('clearing an overlay never pushes the card past the edge of a small view', () => {
    // The Windows CI window: going below the minimap leaves too little height, so stopping to its left wins
    // even though it moves farther.
    const view = { width: 786, height: 523 }, inset = { left: 24, top: 24, right: 24, bottom: 24 };
    const tools = { x: 0, y: 94, w: 77, h: 336 }, toolbar = { x: 205, y: 439, w: 375, h: 76 }, minimap = { x: 535, y: 260, w: 252, h: 194 };
    const card = { x: 2200, y: 0, w: 660, h: 430 };
    const camera = G.revealCamera({ x: 120, y: 60, z: .65 }, card, view, inset, [tools, toolbar, minimap]);
    const shown = { x: camera.x + card.x * camera.z, y: camera.y + card.y * camera.z, w: card.w * camera.z, h: card.h * camera.z };
    assert.equal(camera.z, .65);
    assert.ok(shown.x >= 0 && shown.y >= 0 && shown.x + shown.w <= view.width && shown.y + shown.h <= view.height, JSON.stringify(shown));
    for (const box of [tools, toolbar, minimap]) assert.equal(G.intersects(shown, box), false);
});

test('split panes share the room side by side or stacked, with gaps for the dividers', () => {
    const area = { x: 18, y: 60, w: 1010, h: 610 };
    assert.deepEqual(G.splitLayout(area, { orientation: 'row', sizes: [.5, .5] }, 10), {
        panes: [{ x: 18, y: 60, w: 500, h: 610 }, { x: 528, y: 60, w: 500, h: 610 }],
        dividers: [{ x: 518, y: 60, w: 10, h: 610 }]
    });
    // Shares are scaled to fill the room, whatever they add up to.
    const stacked = G.splitLayout(area, { orientation: 'column', sizes: [.5, .25, .25] }, 5);
    assert.deepEqual(stacked.panes.map(pane => [pane.y, pane.h]), [[60, 300], [365, 150], [520, 150]]);
    assert.deepEqual(stacked.dividers.map(divider => [divider.y, divider.h, divider.w]), [[360, 5, 1010], [515, 5, 1010]]);
    assert.deepEqual(G.splitLayout(area, { orientation: 'row', sizes: [.01, .01] }, 10).panes.map(pane => pane.w), [500, 500]);
});

test('moving a divider changes only its two panes, which keep a minimum size', () => {
    const near = (actual, expected) => actual.forEach((value, index) => assert.ok(Math.abs(value - expected[index]) < 1e-9, `${actual} != ${expected}`));
    near(G.moveSplitDivider([.25, .25, .5], 0, 100, 1000), [.35, .15, .5]);
    near(G.moveSplitDivider([1, 1], 0, -100, 1000), [.4, .6], 'shares come back normalized');
    // Neither neighbour goes below `min` pixels, or 2% of the room when that is more.
    near(G.moveSplitDivider([.5, .5], 0, -900, 1000, 120), [.12, .88]);
    near(G.moveSplitDivider([.5, .5], 0, 9000, 10000, 120), [.98, .02]);
    // Two panes smaller together than twice the minimum share what they have equally.
    near(G.moveSplitDivider([.9, .06, .04], 1, 50, 1000, 120), [.9, .05, .05]);
    near(G.moveSplitDivider([.5, .5], 1, 50, 1000), [.5, .5], 'no divider after the last pane');
    near(G.moveSplitDivider([.5, .5], 0, 50, 0), [.5, .5], 'no room, no change');
});

const leaf = cardId => ({ cardId });
test('pinning builds nested splits: beside the whole dock, or sharing one pane\'s room', () => {
    let dock = null;
    for (const id of ['a', 'b', 'c']) dock = G.dockInsert(dock, id);
    assert.deepEqual(dock, { orientation: 'column', children: [leaf('a'), leaf('b'), leaf('c')], sizes: [1 / 3, 1 / 3, 1 / 3] });
    dock = G.dockInsert(dock, 'd', 'b', 'right');
    assert.deepEqual(dock.children[1], { orientation: 'row', children: [leaf('b'), leaf('d')], sizes: [.5, .5] });
    // Splitting a pane in its parent's direction adds a sibling instead of nesting.
    dock = G.dockInsert(dock, 'e', 'b', 'left');
    assert.deepEqual(dock.children[1], { orientation: 'row', children: [leaf('e'), leaf('b'), leaf('d')], sizes: [.25, .25, .5] });
    assert.equal(G.dockDepth(dock), 2);
    // Pinning a pinned terminal again moves it.
    dock = G.dockInsert(dock, 'a', 'd', 'top');
    assert.deepEqual(G.dockLeaves(dock), ['e', 'b', 'a', 'd', 'c']);
    assert.deepEqual(dock.sizes.map(size => Math.round(size * 1000) / 1000), [.5, .5]);
    assert.deepEqual(G.dockInsert(null, 'x', 'missing', 'left'), leaf('x'));
    assert.deepEqual(G.dockInsert(leaf('a'), 'b', null, 'right'), { orientation: 'row', children: [leaf('a'), leaf('b')], sizes: [.5, .5] });
    assert.deepEqual(G.dockInsert(leaf('a'), 'b', 'a', 'top'), { orientation: 'column', children: [leaf('b'), leaf('a')], sizes: [.5, .5] });
});

test('dragging an active dock tab can split its own pane without moving the other tabs', () => {
    const stacked = { cardId: 'a', tabs: ['a', 'b', 'c'] };
    assert.deepEqual(G.dockInsert(stacked, 'a', 'c', 'right'), {
        orientation: 'row', sizes: [.5, .5],
        children: [{ cardId: 'b', tabs: ['b', 'c'] }, { cardId: 'a' }]
    });
});

test('unpinning collapses splits and lets the rest share the room', () => {
    const dock = { orientation: 'row', sizes: [.2, .8], children: [leaf('a'), { orientation: 'column', sizes: [.5, .5], children: [leaf('b'), { orientation: 'row', sizes: [.5, .5], children: [leaf('c'), leaf('d')] }] }] };
    // Removing b leaves the row c|d in the outer row, so it joins it with its share of the room.
    assert.deepEqual(G.dockRemove(dock, 'b'), { orientation: 'row', children: [leaf('a'), leaf('c'), leaf('d')], sizes: [.2, .4, .4] });
    assert.deepEqual(G.dockRemove(dock, 'a'), dock.children[1]);
    assert.equal(G.dockRemove(leaf('a'), 'a'), null);
    assert.deepEqual(G.dockRemove(dock, 'missing'), G.dockFlatten(dock));
    assert.equal(G.dockRemove(null, 'a'), null);
});

test('the dock lays out every pane and divider, and a divider moves within its own split', () => {
    const dock = { orientation: 'column', sizes: [.5, .5], children: [leaf('a'), { orientation: 'row', sizes: [.5, .5], children: [leaf('b'), leaf('c')] }] };
    const { panes, dividers } = G.dockLayout(dock, { x: 8, y: 8, w: 408, h: 708 }, 8);
    assert.deepEqual(Object.fromEntries(panes), { a: { x: 8, y: 8, w: 408, h: 350 }, b: { x: 8, y: 366, w: 200, h: 350 }, c: { x: 216, y: 366, w: 200, h: 350 } });
    assert.deepEqual(dividers, [
        { rect: { x: 208, y: 366, w: 8, h: 350 }, path: [1], index: 0, orientation: 'row', room: 400 },
        { rect: { x: 8, y: 358, w: 408, h: 8 }, path: [], index: 0, orientation: 'column', room: 700 }
    ]);
    const resized = G.dockResize(dock, [1], 0, 100, 400);
    assert.deepEqual(resized.children[1].sizes, [.75, .25]);
    assert.deepEqual(resized.sizes, [.5, .5], 'other splits keep their shares');
    assert.deepEqual(G.dockResize(leaf('a'), [], 0, 10, 100), leaf('a'));
    assert.deepEqual(G.dockLayout(null, { x: 0, y: 0, w: 1, h: 1 }), { panes: new Map(), dividers: [] });
});

test('a drop lands on the side of a pane nearest the pointer, relative to its size', () => {
    const rect = { x: 0, y: 0, w: 400, h: 100 };
    assert.equal(G.dropSide(rect, { x: 10, y: 50 }), 'left');
    assert.equal(G.dropSide(rect, { x: 380, y: 50 }), 'right');
    assert.equal(G.dropSide(rect, { x: 200, y: 20 }), 'top');
    assert.equal(G.dropSide(rect, { x: 120, y: 80 }), 'bottom');
});

test('a drop in the middle of a pane joins it as a tab, and near an edge splits it', () => {
    const rect = { x: 100, y: 0, w: 400, h: 200 };
    assert.equal(G.dropZone(rect, { x: 300, y: 100 }), 'center');
    assert.equal(G.dropZone(rect, { x: 201, y: 51 }), 'center');
    assert.equal(G.dropZone(rect, { x: 200, y: 100 }), 'left', 'the middle half excludes its edge');
    assert.equal(G.dropZone(rect, { x: 480, y: 100 }), 'right');
    assert.equal(G.dropZone(rect, { x: 300, y: 10 }), 'top');
    assert.equal(G.dropZone(rect, { x: 300, y: 190 }), 'bottom');
});

test('a terminal added as a tab becomes the shown tab of its target, leaving its old pane', () => {
    const tree = { orientation: 'row', children: [leaf('a'), leaf('b'), leaf('c')], sizes: [.5, .25, .25] };
    assert.deepEqual(G.dockAddTab(tree, 'c', 'a'), { orientation: 'row', children: [{ cardId: 'c', tabs: ['a', 'c'] }, leaf('b')], sizes: [2 / 3, 1 / 3] });
    const tabs = G.dockAddTab(G.dockAddTab(tree, 'c', 'a'), 'b', 'a');
    assert.deepEqual(tabs, { cardId: 'b', tabs: ['a', 'c', 'b'] });
    assert.deepEqual(G.dockAddTab(tabs, 'a', 'c'), { cardId: 'a', tabs: ['c', 'b', 'a'] }, 'moving a tab to the end');
    assert.deepEqual(G.dockAddTab(tree, 'a', 'a'), tree);
    assert.deepEqual(G.dockAddTab(tree, 'z', 'missing'), tree);
});

test('stored bundles keep two or more terminals each, never shared or pinned', () => {
    const ids = ['a', 'b', 'c', 'd', 'e'];
    const row = { id: 'one', layout: { orientation: 'row', children: [leaf('a'), { cardId: 'c', tabs: ['b', 'c'] }], sizes: [1, .25] } };
    const pair = { id: 'two', layout: { orientation: 'column', children: [leaf('d'), leaf('e')], sizes: [.5, .5] } };
    assert.deepEqual(G.validBundles([row, pair], ids), [row, pair]);
    assert.deepEqual(G.validBundles([row, pair], ids, ['e']), [row], 'a pinned terminal leaves its bundle out');
    assert.deepEqual(G.validBundles([row, { ...pair, id: 'one' }], ids), [row], 'IDs are unique');
    assert.deepEqual(G.validBundles([row, { id: 'three', layout: { ...pair.layout, children: [leaf('a'), leaf('e')] } }, pair], ids), [row, pair],
        'a terminal belongs to one bundle; a broken bundle takes none of its terminals');
    for (const broken of [
        { id: 'x', layout: leaf('a') }, { id: 'x', layout: { cardId: 'a', tabs: ['a'] } }, { id: '', layout: pair.layout },
        { id: 'not valid', layout: pair.layout }, { id: 7, layout: pair.layout }, { id: 'x' }, { id: 'x', layout: { ...pair.layout, children: [leaf('d'), leaf('z')] } }, null
    ]) assert.deepEqual(G.validBundles([broken], ids), [], JSON.stringify(broken));
    assert.deepEqual(G.validBundles('row', ids), []);
    assert.deepEqual(G.validBundles(undefined, ids), []);
});

test('stored docks keep their shape only when every part is valid', () => {
    const ids = ['a', 'b', 'c'];
    const dock = { width: .35, layout: { orientation: 'row', children: [leaf('a'), leaf('b')], sizes: [1, .25] } };
    assert.deepEqual(G.validDock(dock, ids), dock);
    for (const broken of [
        { ...dock, width: .96 }, { ...dock, width: .04 }, { width: .3 }, { ...dock, layout: leaf('z') },
        { ...dock, layout: { ...dock.layout, children: [leaf('a'), leaf('a')] } },
        { ...dock, layout: { ...dock.layout, orientation: 'grid' } },
        { ...dock, layout: { ...dock.layout, children: [leaf('a')], sizes: [1] } },
        { ...dock, layout: { ...dock.layout, sizes: [0, 1] } }, { ...dock, layout: { ...dock.layout, sizes: [1.5, 1] } }, null
    ]) assert.equal(G.validDock(broken, ids), null, JSON.stringify(broken));
    const nest = depth => (depth ? { orientation: 'row', children: [leaf(`n${depth}`), nest(depth - 1)], sizes: [.5, .5] } : leaf('n0'));
    const many = Array.from({ length: G.DOCK_DEPTH + 2 }, (_, index) => `n${index}`);
    assert.ok(G.validDock({ width: .5, layout: nest(G.DOCK_DEPTH) }, many));
    assert.equal(G.validDock({ width: .5, layout: nest(G.DOCK_DEPTH + 1) }, many), null);
});
// Arrange: cards `{ id, x, y, w, h }`, links `{ from, to }`. Results are `{ id, x, y }` in card order.
const GAP = G.ARRANGE_GAP;
const card = (id, w = 660, h = 430, x = 0, y = 0) => ({ id, x, y, w, h });
const links = pairs => pairs.map(([from, to]) => ({ from, to }));
const arranged = (cards, list = [], obstacles = []) => {
    const placed = G.arrangeCards(cards, list, obstacles);
    return { placed, at: id => placed.find(p => p.id === id) };
};
const noOverlaps = (cards, placed) => {
    const boxes = placed.map((p, i) => ({ id: p.id, x: p.x, y: p.y, w: cards[i].w, h: cards[i].h }));
    for (const a of boxes) for (const b of boxes) if (a !== b) assert.equal(G.intersects(a, b), false, `${a.id} overlaps ${b.id}`);
};
// Arranges, then arranges the result again, which must change nothing.
const rerun = (cards, list, obstacles = []) => {
    const first = G.arrangeCards(cards, list, obstacles);
    const moved = cards.map((c, i) => ({ ...c, x: first[i].x, y: first[i].y }));
    assert.deepEqual(G.arrangeCards(moved, list, obstacles), first, 'arranging the result again changes nothing');
    return first;
};

test('a chain of mixed sizes reads left to right on one row, keeping the top-left corner', () => {
    const cards = [card('c', 500, 300, 900, 900), card('a', 660, 430, 120, 80), card('b', 800, 600, 400, 2000)];
    const { placed, at } = arranged(cards, links([['a', 'b'], ['b', 'c']]));
    assert.deepEqual(placed.map(p => p.id), ['c', 'a', 'b'], 'results follow card order');
    assert.deepEqual(at('a'), { id: 'a', x: 120, y: 80 });
    assert.deepEqual(at('b'), { id: 'b', x: 120 + 660 + GAP.column, y: 80 });
    assert.deepEqual(at('c'), { id: 'c', x: 120 + 660 + GAP.column + 800 + GAP.column, y: 80 });
    noOverlaps(cards, placed);
});

test('branches stack below the first branch in card order, and a merge lands right of both parents', () => {
    // a -> b, a -> c, b -> d, c -> d, c -> e: a diamond with an extra branch from c.
    const cards = ['a', 'b', 'c', 'd', 'e'].map(id => card(id, 400, id === 'b' ? 500 : 300));
    const { placed, at } = arranged(cards, links([['c', 'e'], ['a', 'c'], ['b', 'd'], ['a', 'b'], ['c', 'd']]));
    const column = n => n * (400 + GAP.column);
    assert.deepEqual(at('a'), { id: 'a', x: column(0), y: 0 });
    assert.deepEqual(at('b'), { id: 'b', x: column(1), y: 0 }, 'the first branch continues the row');
    assert.deepEqual(at('d'), { id: 'd', x: column(2), y: 0 }, 'd is reached first through b and sits right of both parents');
    assert.deepEqual(at('c'), { id: 'c', x: column(1), y: 500 + GAP.branch }, 'the second branch starts below the first');
    assert.deepEqual(at('e'), { id: 'e', x: column(2), y: 500 + GAP.branch });
    noOverlaps(cards, placed);
});

test('cycles and self-links are laid out once, from the first card of a cycle with no way in', () => {
    const cards = ['b', 'a', 'c'].map(id => card(id, 300, 200));
    const list = links([['a', 'b'], ['b', 'c'], ['c', 'a'], ['a', 'a'], ['c', 'c']]);
    const { at } = arranged(cards, list);
    const column = n => n * (300 + GAP.column);
    assert.deepEqual([at('b'), at('c'), at('a')].map(p => [p.x, p.y]), [[column(0), 0], [column(1), 0], [column(2), 0]],
        'b is first in card order, then c, and a closes the cycle');
    // A flow that enters a cycle starts from its source instead.
    const entered = arranged([...cards, card('s', 300, 200)], [...list, { from: 's', to: 'a' }]);
    assert.deepEqual(['s', 'a', 'b', 'c'].map(id => entered.at(id).x), [0, 1, 2, 3].map(column));
    assert.deepEqual(arranged([card('x', 300, 200, 5, 5)], links([['x', 'x']])).at('x'), { id: 'x', x: 5, y: 5 },
        'a self-link alone leaves the card unconnected');
    rerun(cards, list);
});

test('separate flows stack in order of their first card, with unconnected cards in a grid below', () => {
    const cards = [card('loose1', 300, 200), card('f2a', 500, 250), card('f1a', 400, 300), card('loose2', 600, 100),
        card('f1b', 400, 350), card('f2b', 450, 250), card('loose3', 200, 400), card('loose4', 300, 150)];
    const list = links([['f1a', 'f1b'], ['f2a', 'f2b']]);
    const { placed, at } = arranged(cards, list);
    assert.deepEqual(at('f2a'), { id: 'f2a', x: 0, y: 0 }, 'f2a comes first in card order');
    assert.deepEqual(at('f2b'), { id: 'f2b', x: 500 + GAP.column, y: 0 });
    const second = 250 + GAP.section;
    assert.deepEqual(at('f1a'), { id: 'f1a', x: 0, y: second });
    assert.deepEqual(at('f1b'), { id: 'f1b', x: 400 + GAP.column, y: second });
    // Two columns as wide as their widest card, and two rows as tall as their tallest card.
    const grid = second + 350 + GAP.section, left = 300 + GAP.grid, lower = grid + 200 + GAP.grid;
    assert.deepEqual(['loose1', 'loose2', 'loose3', 'loose4'].map(id => [at(id).x, at(id).y]),
        [[0, grid], [left, grid], [0, lower], [left, lower]]);
    noOverlaps(cards, placed);
    rerun(cards, list);
});

test('without connectors Arrange is a grid in card order', () => {
    // Columns are as wide as their widest card (a and c), rows as tall as their tallest (a and b).
    const cards = [card('a', 660, 430, 50, 60), card('b', 300, 800, -400, 900), card('c', 900, 200, 10, 10)];
    assert.deepEqual(G.arrangeCards(cards), [{ id: 'a', x: -400, y: 10 }, { id: 'b', x: -400 + 900 + GAP.grid, y: 10 },
        { id: 'c', x: -400, y: 10 + 800 + GAP.grid }]);
    assert.deepEqual(G.arrangeCards([], links([['a', 'b']])), []);
});

test('Arrange ignores link order, links to other items, and duplicate links', () => {
    const cards = ['a', 'b', 'c', 'd'].map((id, i) => card(id, 300 + i * 50, 200 + i * 40));
    const list = links([['a', 'b'], ['a', 'c'], ['c', 'd'], ['b', 'd']]);
    const expected = G.arrangeCards(cards, list);
    assert.deepEqual(G.arrangeCards(cards, [...list].reverse()), expected);
    assert.deepEqual(G.arrangeCards(cards, [...list, ...list, { from: 'a', to: 'gone' }, { from: 'note', to: 'b' }]), expected);
});

test('mixed sizes never overlap and repeated runs are stable, from any starting corner', () => {
    // A deterministic pseudo-random board: sizes, positions, and links vary, including cycles and self-links.
    let seed = 7;
    const next = n => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
    for (let round = 0; round < 40; round++) {
        const cards = Array.from({ length: 3 + next(14) }, (_, i) => card(`t${i}`, 280 + next(900), 180 + next(700),
            next(5000) - 2500 + .5, next(5000) - 2500 + .25));
        const list = Array.from({ length: next(cards.length * 2) }, () => ({ from: `t${next(cards.length)}`, to: `t${next(cards.length)}` }));
        const placed = rerun(cards, list);
        noOverlaps(cards, placed);
        assert.deepEqual([Math.min(...placed.map(p => p.x)), Math.min(...placed.map(p => p.y))],
            [Math.round(Math.min(...cards.map(c => c.x))), Math.round(Math.min(...cards.map(c => c.y)))]);
    }
});

test('the arranged cards move down clear of other items and stay there on the next run', () => {
    const cards = [card('a', 400, 300, 100, 100), card('b', 400, 300, 2000, 100), card('c', 400, 300, 0, 0)];
    const list = links([['a', 'b']]);
    // A note inside the flow's row, and a label below it where c would land after the first move.
    const note = { x: 700, y: 150, w: 200, h: 200 }, label = { x: 0, y: 900, w: 100, h: 20.5 };
    const placed = rerun(cards, list, [note, label]);
    for (const [i, p] of placed.entries()) for (const item of [note, label]) {
        const padded = { x: item.x - GAP.clear, y: item.y - GAP.clear, w: item.w + GAP.clear * 2, h: item.h + GAP.clear * 2 };
        assert.equal(G.intersects({ ...p, w: cards[i].w, h: cards[i].h }, padded), false, `${p.id} covers an item`);
    }
    assert.equal(Math.min(...placed.map(p => p.x)), 0, 'the layout keeps its left edge');
    assert.ok(Number.isInteger(Math.min(...placed.map(p => p.y))), 'the moved corner stays on whole pixels');
    assert.deepEqual(G.arrangeCards(cards, list, [{ x: 5000, y: 5000, w: 10, h: 10 }]), G.arrangeCards(cards, list),
        'an item away from the cards changes nothing');
});

test('moves snap to the grid, or to a nearby target line, one axis at a time', () => {
    const rect = { x: 101, y: 37, w: 100, h: 50 };
    assert.deepEqual(G.snapMove(rect, [], { grid: 24 }), { x: 96, y: 48, guides: [] });
    assert.deepEqual(G.snapMove(rect, [], {}), { x: 101, y: 37, guides: [] }, 'no grid and no targets leaves it alone');
    assert.equal(Object.is(G.snapMove({ x: -1, y: -11, w: 10, h: 10 }, [], { grid: 24 }).x, 0), true, 'never -0');
    // The right edge is 3 from the target's left edge: the target wins over the grid on x only.
    const target = { x: 200, y: 0, w: 100, h: 100 };
    const moved = G.snapMove({ x: 97, y: 305, w: 100, h: 40 }, [target], { threshold: 5, grid: 24 });
    assert.deepEqual({ x: moved.x, y: moved.y }, { x: 100, y: 312 });
    assert.deepEqual(moved.guides, [{ x1: 200, y1: 0, x2: 200, y2: 352 }]);
    // A target line beats a closer grid line while it is within the threshold.
    assert.equal(G.snapMove({ x: 98, y: 0, w: 200, h: 10 }, [{ x: 103, y: 500, w: 50, h: 50 }], { threshold: 5, grid: 24 }).x, 103);
    assert.equal(G.snapMove({ x: 97.9, y: 0, w: 200, h: 10 }, [{ x: 103, y: 500, w: 50, h: 50 }], { threshold: 5, grid: 24 }).x, 96);
});

test('edges snap to edges and middles to middles, and ties never depend on target order', () => {
    const wide = { x: 0, y: 0, w: 100, h: 100 };
    // Middle 247 is 3 from the target's middle 250.
    assert.equal(G.snapMove({ x: 217, y: 400, w: 60, h: 10 }, [{ x: 200, y: 0, w: 100, h: 100 }], { threshold: 5 }).x, 220);
    // A left edge 2 from the target's middle does not snap to it.
    assert.equal(G.snapMove({ x: 52, y: 400, w: 30, h: 10 }, [wide], { threshold: 5 }).x, 52);
    // Exactly at the threshold snaps; just past it does not.
    assert.equal(G.snapMove({ x: 105, y: 400, w: 10, h: 10 }, [wide], { threshold: 5 }).x, 100);
    assert.equal(G.snapMove({ x: 105.5, y: 400, w: 10, h: 10 }, [wide], { threshold: 5 }).x, 105.5);
    // Equally near lines on both sides: the move toward lower coordinates wins either way round.
    const left = { x: 0, y: 0, w: 95, h: 10 }, right = { x: 105, y: 0, w: 50, h: 10 };
    for (const targets of [[left, right], [right, left]]) assert.equal(G.snapMove({ x: 100, y: 400, w: 1000, h: 10 }, targets, { threshold: 5 }).x, 95);
});

test('guides span every target that shares a line, one per line', () => {
    const a = { x: 0, y: -300, w: 100, h: 100 }, b = { x: 0, y: 500, w: 40, h: 40 }, c = { x: 300, y: 0, w: 50, h: 120 };
    const { x, y, guides } = G.snapMove({ x: 2, y: 3, w: 200, h: 120 }, [a, b, c], { threshold: 5 });
    assert.deepEqual({ x, y }, { x: 0, y: 0 });
    assert.deepEqual(guides, [
        { x1: 0, y1: -300, x2: 0, y2: 540 },
        { x1: 0, y1: 0, x2: 350, y2: 0 },
        { x1: 0, y1: 60, x2: 350, y2: 60 },
        { x1: 0, y1: 120, x2: 350, y2: 120 }
    ]);
});

test('resizes snap the far edges to target edges and the size to target sizes, within limits', () => {
    const target = { x: 300, y: 0, w: 200, h: 150 };
    const matched = G.snapResize({ x: 0, y: 0, w: 203, h: 97 }, [target], { threshold: 5, gap: 10 });
    assert.deepEqual({ w: matched.w, h: matched.h }, { w: 200, h: 97 });
    assert.deepEqual(matched.guides, [
        { x1: 0, y1: 0, x2: 500, y2: 0 },
        { x1: 0, y1: -10, x2: 200, y2: -10, size: true },
        { x1: 300, y1: -10, x2: 500, y2: -10, size: true }
    ]);
    // The bottom edge meets the target's bottom edge.
    assert.equal(G.snapResize({ x: 0, y: 0, w: 100, h: 147 }, [target], { threshold: 5 }).h, 150);
    // The grid places the far edge on a grid line; the start edge stays where it is.
    assert.deepEqual(G.snapResize({ x: 10, y: 10, w: 100, h: 100 }, [], { grid: 24 }), { w: 110, h: 110, guides: [] });
    // A size below the minimum is never chosen: the grid line above it is used instead.
    const small = G.snapResize({ x: 0, y: 0, w: 395, h: 300 }, [{ x: 385, y: 900, w: 10, h: 10 }], { threshold: 8, grid: 24, min: { w: 400, h: 280 } });
    assert.equal(small.w, 408);
    // Nor above the maximum.
    assert.equal(G.snapResize({ x: 0, y: 0, w: 2398, h: 300 }, [], { grid: 24, max: { w: 2390 } }).w, 2376);
    // Only the listed axes snap, and only they get size markers.
    const image = G.snapResize({ x: 0, y: 0, w: 198, h: 147 }, [target], { threshold: 5, axes: ['x'] });
    assert.deepEqual({ w: image.w, h: image.h }, { w: 200, h: 147 });
    assert.equal(image.guides.filter(guide => guide.size).length, 2);
});

test('a matched size is marked against the nearest target of that size', () => {
    const near = { x: 300, y: 0, w: 100, h: 50 }, far = { x: 3000, y: 0, w: 100, h: 50 };
    for (const targets of [[near, far], [far, near]]) {
        const markers = G.snapGuides({ x: 0, y: 200, w: 100, h: 80 }, targets, { sizes: ['x', 'y'], gap: 6 }).filter(guide => guide.size);
        assert.deepEqual(markers, [
            { x1: 0, y1: 194, x2: 100, y2: 194, size: true },
            { x1: 300, y1: -6, x2: 400, y2: -6, size: true }
        ]);
    }
});
