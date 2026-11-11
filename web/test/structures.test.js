// Sandstone well (NOTES.md §4.14).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TerrainGenerator } from '../src/core/terrain.js';
import { Chunk } from '../src/core/chunk.js';
import * as B from '../src/core/blocks.js';
import { World } from '../src/core/world.js';

test('wells are picked for about 1 chunk in 1000 (RarityFilter.onAverageOnceEvery(1000))', () => {
  const gen = new TerrainGenerator(12345);
  let n = 0;
  const N = 200 * 200;
  for (let cx = -100; cx < 100; cx++) for (let cz = -100; cz < 100; cz++) if (gen.wellCandidate(cx, cz)) n++;
  assert.ok(n > N / 1000 * 0.7 && n < N / 1000 * 1.3, `${n} candidates in ${N} chunks`);
});

test('a well needs surface sand above sea level with solid ground under a 5x5 area', () => {
  const gen = new TerrainGenerator(1);
  gen.wellCandidate = () => ({ lx: 8, lz: 8 });
  const sandFlat = (holeUnder) => {
    const c = new Chunk(0, 0);
    for (let x = 0; x < 16; x++) for (let z = 0; z < 16; z++) for (let y = 0; y <= 60; y++) c.set(x, y, z, y === 60 ? B.SAND : B.STONE);
    if (holeUnder) c.set(9, 59, 9, B.AIR);
    c.set(8, 61, 8, B.TALL_GRASS);
    return c;
  };
  const c = sandFlat(false);
  assert.equal(gen.placeWell(c), true);
  assert.equal(c.get(8, 60, 8), B.WATER, 'water in the middle');
  assert.equal(c.get(8, 59, 8), B.SANDSTONE, 'basin floor');
  assert.equal(c.get(7, 63, 7), B.SANDSTONE, 'pillar');
  assert.equal(c.get(8, 64, 8), B.SANDSTONE, 'roof');
  assert.equal(c.get(8, 61, 8), B.AIR, 'space above the water is clear');
  assert.equal(gen.placeWell(sandFlat(true)), false, 'air under the base → no well');
  const grass = sandFlat(false);
  grass.set(8, 60, 8, B.GRASS);
  assert.equal(gen.placeWell(grass), false, 'not on grass');
});

test('wells generate identically for every client (chunk-local, seeded)', () => {
  const gen = new TerrainGenerator(12345);
  let found = null;
  for (let r = 0; r < 120 && !found; r++) for (let cx = -r; cx <= r && !found; cx++) for (const cz of [-r, r]) {
    if (!gen.wellCandidate(cx, cz)) continue;
    const w = new World({ seed: 12345 });
    const ch = w.loadChunk(cx, cz);
    if (ch.blocks.includes(B.SANDSTONE)) { found = [cx, cz, ch.blocks]; break; }
  }
  assert.ok(found, 'found a generated well');
  const again = new World({ seed: 12345 }).loadChunk(found[0], found[1]);
  assert.deepEqual(again.blocks, found[2]);
});
