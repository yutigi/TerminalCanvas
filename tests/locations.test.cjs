const test = require('node:test');
const assert = require('node:assert/strict');
const Locations = require('../src/locations.js');

const canvases = [{ id: 'first', cardIds: ['a', 'b'] }, { id: 'second', cardIds: ['c'] }];
const camera = { x: 10, y: -20, z: .8 };

test('valid locations keep slots 1 to 9 on existing canvases, sorted, with one entry per slot', () => {
    const raw = [
        { slot: 4, canvasId: 'second', camera, name: '  API  ', cardId: 'c', extra: true },
        { slot: 1, canvasId: 'first', camera: { x: -100000, y: 100000, z: .35 } },
        { slot: 4, canvasId: 'first', camera },
        { slot: 9, canvasId: 'first', camera: { x: 0, y: 0, z: 1.5 }, name: '' }
    ];
    assert.deepEqual(Locations.validLocations(raw, canvases), [
        { slot: 1, canvasId: 'first', camera: { x: -100000, y: 100000, z: .35 } },
        { slot: 4, canvasId: 'second', camera, name: 'API', cardId: 'c' },
        { slot: 9, canvasId: 'first', camera: { x: 0, y: 0, z: 1.5 } }
    ]);
    for (const raw of [undefined, null, {}, 'slots']) assert.deepEqual(Locations.validLocations(raw, canvases), []);
});

test('invalid slots, cameras, and names are dropped, as are deleted canvases and moved terminals', () => {
    const bad = [
        null, 'one', { canvasId: 'first', camera }, { slot: 0, canvasId: 'first', camera }, { slot: 10, canvasId: 'first', camera },
        { slot: 1.5, canvasId: 'first', camera }, { slot: '2', canvasId: 'first', camera }, { slot: 3, canvasId: 'deleted', camera },
        { slot: 3, camera }, { slot: 3, canvasId: 'first' }, { slot: 3, canvasId: 'first', camera: { ...camera, z: 2 } },
        { slot: 3, canvasId: 'first', camera: { ...camera, x: 100001 } }, { slot: 3, canvasId: 'first', camera: { ...camera, y: NaN } },
        { slot: 3, canvasId: 'first', camera, name: 'x'.repeat(101) }, { slot: 3, canvasId: 'first', camera, name: 'two\nlines' },
        { slot: 3, canvasId: 'first', camera, name: 7 }
    ];
    assert.deepEqual(Locations.validLocations(bad, canvases), []);
    // A terminal on another canvas, closed, or with a malformed ID is dropped; the slot stays.
    for (const cardId of ['c', 'gone', 'not valid', 5]) {
        assert.deepEqual(Locations.validLocations([{ slot: 2, canvasId: 'first', camera, cardId }], canvases),
            [{ slot: 2, canvasId: 'first', camera }]);
    }
    // Names keep the UTF-16 limit of canvas names.
    assert.equal(Locations.validLocations([{ slot: 1, canvasId: 'first', camera, name: '😀'.repeat(50) }], canvases).length, 1);
    assert.equal(Locations.validLocations([{ slot: 1, canvasId: 'first', camera, name: '😀'.repeat(51) }], canvases).length, 0);
});

test('saving replaces a slot, keeps its name on the same canvas, and clearing or renaming changes only that slot', () => {
    let list = Locations.setLocation([], { slot: 3, canvasId: 'first', camera, cardId: 'a' });
    list = Locations.setLocation(list, { slot: 1, canvasId: 'second', camera });
    assert.deepEqual(list.map(entry => entry.slot), [1, 3]);
    list = Locations.renameLocation(list, 3, ' Build ');
    assert.equal(list[1].name, 'Build');
    const moved = { x: 1, y: 2, z: 1 };
    list = Locations.setLocation(list, { slot: 3, canvasId: 'first', camera: moved });
    assert.deepEqual(list[1], { slot: 3, canvasId: 'first', camera: moved, name: 'Build' }, 'the name stays, the terminal goes');
    list = Locations.setLocation(list, { slot: 3, canvasId: 'second', camera: moved });
    assert.equal(list[1].name, undefined, 'a slot saved on another canvas starts unnamed');
    assert.notEqual(list[1].camera, moved, 'the slot keeps its own copy of the camera');
    assert.deepEqual(Locations.renameLocation(Locations.renameLocation(list, 1, 'A'), 1, '   ')[0], list[0], 'an empty name removes it');
    assert.equal(Locations.renameLocation(list, 1, 'x'.repeat(101)), null);
    assert.deepEqual(Locations.clearLocation(list, 1).map(entry => entry.slot), [3]);
    assert.deepEqual(Locations.clearLocation(list, 5), list);
});

test('location keys read the physical digit with Ctrl or Cmd, Shift saving, and never Alt', () => {
    const key = values => Locations.locationKey({ ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, ...values });
    assert.deepEqual(key({ ctrlKey: true, code: 'Digit1', key: '1' }), { slot: 1, save: false });
    assert.deepEqual(key({ metaKey: true, code: 'Digit9', key: '9' }), { slot: 9, save: false });
    assert.deepEqual(key({ ctrlKey: true, shiftKey: true, code: 'Digit2', key: '@' }), { slot: 2, save: true });
    // AZERTY: the 1 key types & unshifted.
    assert.deepEqual(key({ ctrlKey: true, code: 'Digit1', key: '&' }), { slot: 1, save: false });
    for (const values of [{ code: 'Digit1' }, { shiftKey: true, code: 'Digit1' }, { ctrlKey: true, altKey: true, code: 'Digit1' },
        { ctrlKey: true, code: 'Digit0' }, { ctrlKey: true, code: 'Numpad1' }, { ctrlKey: true, code: 'KeyA' }, { ctrlKey: true }]) {
        assert.equal(key(values), null, JSON.stringify(values));
    }
});

test('the same camera allows rounding, while a pan or zoom is a different view', () => {
    assert.ok(Locations.sameCamera(camera, { x: 10.2, y: -20.4, z: .8 }));
    assert.ok(!Locations.sameCamera(camera, { ...camera, x: 11 }));
    assert.ok(!Locations.sameCamera(camera, { ...camera, z: .81 }));
    assert.ok(!Locations.sameCamera(camera, null));
});
