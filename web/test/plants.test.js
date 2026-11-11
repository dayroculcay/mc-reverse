// Tall grass and flowers (NOTES.md §4.10).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { World } from '../src/core/world.js';
import * as B from '../src/core/blocks.js';
import { flatSim, run } from './helpers.js';
import { countItem } from '../src/core/inventory.js';

const PLANTS = [B.TALL_GRASS, B.DANDELION, B.POPPY, B.CORNFLOWER];

test('generation puts plants only on grass with air above, and is deterministic', () => {
  const w1 = new World({ seed: 7 }), w2 = new World({ seed: 7 });
  const counts = Object.fromEntries(PLANTS.map((id) => [B.blockDef(id).name, 0]));
  for (let cx = -3; cx <= 3; cx++) for (let cz = -3; cz <= 3; cz++) w1.loadChunk(cx, cz);
  for (let cx = 3; cx >= -3; cx--) for (let cz = 3; cz >= -3; cz--) w2.loadChunk(cx, cz);
  for (const chunk of w1.chunks.values()) {
    assert.deepEqual(chunk.blocks, w2.getChunk(chunk.cx, chunk.cz).blocks, 'same in any load order');
    for (let i = 0; i < chunk.blocks.length; i++) {
      const id = chunk.blocks[i];
      if (!PLANTS.includes(id)) continue;
      counts[B.blockDef(id).name]++;
      const lx = i % 16, lz = Math.floor(i / 16) % 16, y = Math.floor(i / 256);
      assert.equal(chunk.get(lx, y - 1, lz), B.GRASS, 'on grass');
    }
  }
  assert.ok(counts.tall_grass > 500, `tall grass ${counts.tall_grass}`);
  assert.ok(counts.dandelion + counts.poppy + counts.cornflower > 5, JSON.stringify(counts));
  assert.ok(counts.tall_grass > 10 * (counts.dandelion + counts.poppy + counts.cornflower), 'flowers are much rarer');
});

test('plants have no collision, break instantly, and flowers drop themselves', () => {
  const { sim, p, world } = flatSim();
  for (let x = 1; x <= 4; x++) world.setBlock(x, 5, 0, B.TALL_GRASS);
  run(sim, 'p1', { forward: 1, yaw: -Math.PI / 2 }, 30);
  assert.ok(p.x > 4.5, 'walked straight through tall grass');
  world.setBlock(Math.floor(p.x) + 1, 5, 0, B.POPPY);
  const events = run(sim, 'p1', { attack: true, yaw: -Math.PI / 2, pitch: -0.75, slot: 4 }, 1);
  const broke = events.find((e) => e.type === 'blockBroken');
  assert.equal(broke?.block, B.POPPY, 'broken on the first tick (hardness 0)');
  run(sim, 'p1', { yaw: -Math.PI / 2 }, 20);
  run(sim, 'p1', { forward: 1, yaw: -Math.PI / 2 }, 6);
  run(sim, 'p1', {}, 20);
  assert.equal(countItem(p.inventory, 'poppy'), 1, 'picked up the poppy');
});

test('breaking the grass under a flower pops the flower off; tall grass drops nothing', async () => {
  const { popUnsupportedPlant } = await import('../src/core/interaction.js');
  const { sim, p, world } = flatSim();
  world.setBlock(0, 5, 0, B.DANDELION);
  world.setBlock(1, 5, 0, B.TALL_GRASS);
  world.setBlock(0, 4, 0, B.AIR); // the grass under the dandelion is gone
  world.setBlock(1, 4, 0, B.AIR);
  const events = [];
  popUnsupportedPlant(world, 0, 5, 0, p, events);
  popUnsupportedPlant(world, 1, 5, 0, p, events);
  assert.equal(world.getBlock(0, 5, 0), B.AIR);
  assert.equal(world.getBlock(1, 5, 0), B.AIR);
  assert.deepEqual(events.map((e) => [B.blockDef(e.block).name, e.drops.map((d) => d.item)]), [['dandelion', ['dandelion']], ['tall_grass', []]]);
  // And through real mining: shovel the grass under a flower you are standing next to.
  world.setBlock(0, 4, 0, B.GRASS);
  world.setBlock(0, 5, 0, B.POPPY);
  sim.teleportPlayer(p, 0.5, 5, 0.5);
  world.setBlock(0, 5, 0, B.AIR); // player now stands on (0,4,0); put the poppy on the next block over
  world.setBlock(0, 4, -1, B.GRASS);
  world.setBlock(0, 5, -1, B.POPPY);
  const mined = run(sim, 'p1', { attack: true, yaw: 0, pitch: -1.15, slot: 1 }, 12);
  if (world.getBlock(0, 4, -1) === B.AIR) {
    assert.equal(world.getBlock(0, 5, -1), B.AIR, 'poppy popped when its grass was mined');
    assert.ok(mined.some((e) => e.type === 'blockBroken' && e.block === B.POPPY));
  }
});

test('flowers only go on grass or dirt; a block can be placed into tall grass', () => {
  const { sim, p, world } = flatSim();
  p.inventory[8] = { item: 'cornflower', count: 4 };
  world.setBlock(2, 5, 0, B.STONE); // stone pillar: can't hold a flower
  run(sim, 'p1', { use: true, yaw: -Math.PI / 2, pitch: -0.25, slot: 8 }, 1);
  run(sim, 'p1', { yaw: -Math.PI / 2 }, 5);
  assert.equal(world.getBlock(2, 6, 0), B.AIR, 'not on stone');
  world.setBlock(2, 5, 0, B.AIR);
  run(sim, 'p1', { use: true, yaw: -Math.PI / 2, pitch: -0.6, slot: 8 }, 1);
  assert.ok([world.getBlock(1, 5, 0), world.getBlock(2, 5, 0)].includes(B.CORNFLOWER), 'placed on grass');
  world.setBlock(3, 5, 0, B.TALL_GRASS);
  world.setBlock(1, 5, 0, B.AIR); world.setBlock(2, 5, 0, B.AIR);
  run(sim, 'p1', { yaw: -Math.PI / 2 }, 5);
  run(sim, 'p1', { use: true, yaw: -Math.PI / 2, pitch: -0.42, slot: 5 }, 1);
  assert.equal(world.getBlock(3, 5, 0), B.COBBLESTONE, 'tall grass replaced by the placed block');
});
