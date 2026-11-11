// Terrain determinism, world edits and the raycast.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { World } from '../src/core/world.js';
import { FlatGenerator, TerrainGenerator } from '../src/core/terrain.js';
import { raycast } from '../src/core/raycast.js';
import * as B from '../src/core/blocks.js';
import { Fbm } from '../src/core/noise.js';
import { WORLD_HEIGHT, SEA_LEVEL } from '../src/core/constants.js';

test('noise is deterministic and roughly in [-1, 1]', () => {
  const a = new Fbm(42, { octaves: 4, scale: 32 });
  const b = new Fbm(42, { octaves: 4, scale: 32 });
  let min = Infinity, max = -Infinity;
  for (let i = 0; i < 5000; i++) {
    const v = a.sample(i * 1.7, i * 0.3, i * -2.1);
    assert.equal(v, b.sample(i * 1.7, i * 0.3, i * -2.1));
    min = Math.min(min, v);
    max = Math.max(max, v);
  }
  assert.ok(min > -1 && max < 1 && max - min > 0.5, `range ${min}..${max}`);
});

test('same seed gives identical chunks, different seed does not', () => {
  const a = new World({ seed: 99 }).loadChunk(3, -2);
  const b = new World({ seed: 99 }).loadChunk(3, -2);
  const c = new World({ seed: 100 }).loadChunk(3, -2);
  assert.deepEqual(a.blocks, b.blocks);
  assert.notDeepEqual(a.blocks, c.blocks);
});

test('chunk contents do not depend on load order (trees cross borders)', () => {
  const w1 = new World({ seed: 7 });
  const w2 = new World({ seed: 7 });
  const coords = [];
  for (let x = -2; x <= 2; x++) for (let z = -2; z <= 2; z++) coords.push([x, z]);
  for (const [x, z] of coords) w1.loadChunk(x, z);
  for (const [x, z] of [...coords].reverse()) w2.loadChunk(x, z);
  for (const [x, z] of coords) assert.deepEqual(w1.getChunk(x, z).blocks, w2.getChunk(x, z).blocks);
});

test('terrain has bedrock floor, water at sea level, and trees somewhere', () => {
  const w = new World({ seed: 7 });
  let logs = 0, water = 0;
  for (let cx = -4; cx < 4; cx++) {
    for (let cz = -4; cz < 4; cz++) {
      const ch = w.loadChunk(cx, cz);
      for (let i = 0; i < ch.blocks.length; i++) {
        if (ch.blocks[i] === B.LOG) logs++;
        if (ch.blocks[i] === B.WATER) water++;
      }
      assert.equal(ch.get(0, 0, 0), B.BEDROCK);
      for (let y = SEA_LEVEL + 1; y < WORLD_HEIGHT; y++) assert.notEqual(ch.get(5, y, 5), B.WATER);
    }
  }
  assert.ok(logs > 0, 'some trees');
  assert.ok(water > 0, 'some water');
});

test('columnTop matches the generated chunk', () => {
  const w = new World({ seed: 7 });
  const gen = w.generator;
  assert.ok(gen instanceof TerrainGenerator);
  const ch = w.loadChunk(0, 0);
  for (const [x, z] of [[0, 0], [7, 9], [15, 15]]) {
    const top = gen.columnTop(x, z);
    let y = WORLD_HEIGHT - 1;
    while (y > 0 && !(B.blockDef(ch.get(x, y, z)).solid && ![B.LOG, B.LEAVES].includes(ch.get(x, y, z)))) y--;
    assert.equal(top.y, y, `column ${x},${z}`);
  }
});

test('edits survive unload and reload', () => {
  const w = new World({ seed: 1, generator: new FlatGenerator(4) });
  w.loadChunk(0, 0);
  w.setBlock(3, 10, 3, B.PLANKS);
  w.setBlock(3, 4, 3, B.AIR);
  w.unloadChunk(0, 0);
  assert.equal(w.getBlock(3, 10, 3), B.AIR, 'unloaded reads as air');
  w.loadChunk(0, 0);
  assert.equal(w.getBlock(3, 10, 3), B.PLANKS);
  assert.equal(w.getBlock(3, 4, 3), B.AIR);
  assert.deepEqual(w.exportEdits().sort(), [[3, 10, 3, B.PLANKS], [3, 4, 3, B.AIR]].sort());
});

test('setBlock emits an event with the cause', () => {
  const w = new World({ seed: 1, generator: new FlatGenerator(4) });
  w.loadChunk(-1, -1);
  const seen = [];
  w.on((e) => seen.push(e));
  w.setBlock(-1, 4, -16, B.SAND, { playerId: 'p1' });
  assert.equal(seen.length, 1);
  assert.deepEqual(
    { x: seen[0].x, y: seen[0].y, z: seen[0].z, id: seen[0].id, cx: seen[0].cx, lx: seen[0].lx, lz: seen[0].lz, playerId: seen[0].playerId },
    { x: -1, y: 4, z: -16, id: B.SAND, cx: -1, lx: 15, lz: 0, playerId: 'p1' },
  );
});

test('raycast hits the right block and face', () => {
  const w = new World({ seed: 1, generator: new FlatGenerator(4) });
  w.loadChunk(0, 0);
  w.loadChunk(-1, 0);
  const down = raycast(w, 0.5, 10, 0.5, 0, -1, 0, 10);
  assert.deepEqual([down.x, down.y, down.z], [0, 4, 0]);
  assert.deepEqual(down.face, { x: 0, y: 1, z: 0 });
  assert.ok(Math.abs(down.distance - 5) < 1e-9);

  w.setBlock(-3, 6, 2, B.STONE);
  const west = raycast(w, 0.5, 6.5, 2.5, -1, 0, 0, 10);
  assert.deepEqual([west.x, west.y, west.z], [-3, 6, 2]);
  assert.deepEqual(west.face, { x: 1, y: 0, z: 0 });

  assert.equal(raycast(w, 0.5, 10, 0.5, 0, -1, 0, 4.5), null, 'out of reach');
  assert.equal(raycast(w, 0.5, 10, 0.5, 0, 1, 0, 10), null, 'nothing above');
});

test('importEdits applies to loaded and not-yet-loaded chunks', () => {
  const src = new World({ seed: 1, generator: new FlatGenerator(4) });
  src.loadChunk(0, 0);
  src.loadChunk(5, 5);
  src.setBlock(1, 7, 1, B.GLASS);
  src.setBlock(85, 4, 85, B.AIR);
  const saved = JSON.parse(JSON.stringify(src.exportEdits()));

  const dst = new World({ seed: 1, generator: new FlatGenerator(4) });
  dst.loadChunk(0, 0);
  const seen = [];
  dst.on((e) => seen.push(e));
  dst.importEdits([...saved, [2, 2, 2, 999], [2, 500, 2, B.STONE]]); // bad entries are skipped
  assert.equal(dst.getBlock(1, 7, 1), B.GLASS, 'loaded chunk updated now');
  assert.equal(seen.length, 1, 'one change event for the loaded chunk');
  dst.loadChunk(5, 5);
  assert.equal(dst.getBlock(85, 4, 85), B.AIR, 'unloaded chunk gets the edit on load');
  assert.equal(dst.getBlock(2, 2, 2), B.DIRT, 'invalid id ignored (flat world has dirt at y=2)');
});
