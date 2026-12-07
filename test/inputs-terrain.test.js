import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createGamepadReader } from '../src/gamepad.js';
import { TERRAIN_COLUMNS, stitchTerrainRows } from '../src/terrain.js';

test('terrain strips with extra lot and tower columns share every edge of the standard boundary', () => {
  const detail = [...TERRAIN_COLUMNS, -101, -92, -79, -62, 17, 30, 49].sort((a, b) => a - b);
  for (const rows of [[TERRAIN_COLUMNS, detail], [detail, TERRAIN_COLUMNS]]) {
    const [first, second] = rows;
    const vertices = [...first.map((x) => [x, 0]), ...second.map((x) => [x, 1])];
    const indices = [];
    stitchTerrainRows(indices, first, second, 0, first.length);
    const edges = new Map();
    const edgeKey = (a, b) => a < b ? a + '/' + b : b + '/' + a;
    for (let i = 0; i < indices.length; i += 3) {
      const [a, b, c] = indices.slice(i, i + 3);
      const [x, z] = vertices[a];
      const [bx, bz] = vertices[b];
      const [cx, cz] = vertices[c];
      assert.ok((bx - x) * (cz - z) - (bz - z) * (cx - x) > 0);
      for (const [u, v] of [[a, b], [b, c], [c, a]]) {
        const key = edgeKey(u, v);
        edges.set(key, (edges.get(key) ?? 0) + 1);
      }
    }
    const exterior = new Set();
    for (const [row, start] of [[first, 0], [second, first.length]]) {
      for (let i = 1; i < row.length; i++) {
        if (row[i] !== 4) exterior.add(edgeKey(start + i - 1, start + i));
      }
    }
    for (const offset of [-900, -4, 4, 900]) {
      exterior.add(edgeKey(first.indexOf(offset), first.length + second.indexOf(offset)));
    }
    assert.deepEqual(new Set([...edges].filter(([, count]) => count === 1).map(([edge]) => edge)), exterior);
    assert.ok([...edges.values()].every((count) => count <= 2));
  }
});

test('standard gamepad inputs retain trigger pressure, ignore stick drift and act once per button press', () => {
  const device = { index: 1, connected: true, mapping: 'standard', axes: [0.1, 0, -0.6, 0],
    buttons: Array.from({ length: 16 }, () => ({ pressed: false, value: 0 })) };
  const pads = [null, device];
  const read = createGamepadReader({ getGamepads: () => pads });
  device.buttons[7].value = 0.4;
  device.buttons[6].value = 0.25;
  device.buttons[0].pressed = device.buttons[11].pressed = true;
  const first = read();
  assert.equal(first.gas, 0.4);
  assert.equal(first.brake, 0.25);
  assert.equal(first.steer, 0);
  assert.ok(first.lookX < 0);
  assert.equal(first.toggleAutopilot, true);
  assert.equal(first.centerCamera, true);
  device.buttons[14].pressed = device.buttons[2].pressed = true;
  const held = read();
  assert.equal(held.toggleAutopilot, false);
  assert.equal(held.centerCamera, false);
  assert.equal(held.steer, -1);
  assert.equal(held.reverse, 1);
  pads[1] = null;
  assert.equal(read().gas, 0);
  assert.equal(read().reverse, 0);
});
