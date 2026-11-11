// Pigs: spawning, wandering, cliff avoidance, multiplayer sync (NOTES.md §4.9).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { World } from '../src/core/world.js';
import { FlatGenerator } from '../src/core/terrain.js';
import { createPig, tickMob, spawnPigsInChunk, PIG } from '../src/core/mobs.js';
import { makeRng } from '../src/core/noise.js';
import * as B from '../src/core/blocks.js';

function flatWorld(r = 3) {
  const w = new World({ seed: 1, generator: new FlatGenerator(4) });
  for (let x = -r; x <= r; x++) for (let z = -r; z <= r; z++) w.loadChunk(x, z);
  return w;
}

test('pigs spawn on grass with room above, never elsewhere', () => {
  const w = flatWorld(1);
  const rng = makeRng(3), mobs = new Map();
  for (let i = 0; i < 200; i++) spawnPigsInChunk(w, w.getChunk(0, 0), rng, mobs);
  assert.ok(mobs.size > 0 && mobs.size <= PIG.cap);
  for (const m of mobs.values()) assert.equal(w.getBlock(Math.floor(m.x), Math.floor(m.y) - 1, Math.floor(m.z)), B.GRASS);
  const sand = new World({ seed: 1, generator: { generateChunk(c) { for (let x = 0; x < 16; x++) for (let z = 0; z < 16; z++) c.set(x, 4, z, B.SAND); }, columnTop: () => ({ y: 4 }) } });
  const none = new Map();
  for (let i = 0; i < 200; i++) spawnPigsInChunk(sand, sand.loadChunk(0, 0), rng, none);
  assert.equal(none.size, 0, 'no pigs on sand');
});

test('pigs wander (RandomStrollGoal) and land on their feet', () => {
  const w = flatWorld();
  const rng = makeRng(9);
  const pig = createPig(0.5, 5, 0.5, rng);
  let moved = 0;
  for (let t = 0; t < 2000; t++) {
    tickMob(w, pig, rng);
    moved += Math.hypot(pig.x - pig.prevX, pig.z - pig.prevZ);
  }
  assert.ok(moved > 10, `walked ${moved.toFixed(1)} blocks in 100 s`);
  assert.equal(Math.round(pig.y * 1000) / 1000, 5, 'still on the ground');
});

test('pigs never walk off a cliff higher than 3 blocks', () => {
  const w = flatWorld();
  // A 9x9 plateau at y=5..14 (standing height 15) surrounded by a 10-block drop.
  for (let x = -4; x <= 4; x++) for (let z = -4; z <= 4; z++) for (let y = 5; y < 15; y++) w.setBlock(x, y, z, B.STONE);
  for (let x = -4; x <= 4; x++) for (let z = -4; z <= 4; z++) w.setBlock(x, 14, z, B.GRASS);
  for (let seed = 1; seed <= 6; seed++) {
    const rng = makeRng(seed);
    const pig = createPig(0.5, 15, 0.5, rng);
    let lowest = 15;
    for (let t = 0; t < 4000; t++) {
      tickMob(w, pig, rng);
      if (pig.onGround) lowest = Math.min(lowest, pig.y);
    }
    assert.ok(lowest >= 15 - 1e-6, `seed ${seed}: pig fell to y=${lowest}`);
  }
});
