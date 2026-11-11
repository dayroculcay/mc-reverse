// Block drops, item entities and pickup (NOTES.md §4.3).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { flatSim, run } from './helpers.js';
import * as B from '../src/core/blocks.js';
import { blockDrops } from '../src/core/loot.js';
import { addItem, createInventory, countItem, INVENTORY_SIZE } from '../src/core/inventory.js';
import { createItemEntity, tickItem, mergeItems, ITEM } from '../src/core/itemEntity.js';
import { makeRng } from '../src/core/noise.js';

const DOWN = -Math.PI / 2;
const slotOf = (p, name) => p.inventory.findIndex((s) => s?.item === name);

/** Mine the block under the player with the given hotbar slot until it breaks. */
function mineBelow(sim, p, slot) {
  const events = [];
  sim.setInput('p1', { attack: true, pitch: DOWN, slot });
  for (let t = 0; t < 400; t++) {
    sim.step();
    const ev = sim.drainEvents();
    events.push(...ev);
    if (ev.some((e) => e.type === 'blockBroken')) break;
  }
  sim.setInput('p1', { pitch: DOWN, slot });
  return events;
}

test('loot tables: no-silk-touch branch of the MC tables', () => {
  const rng = makeRng(1);
  assert.deepEqual(blockDrops(B.STONE, rng), [{ item: 'cobblestone', count: 1 }]);
  assert.deepEqual(blockDrops(B.GRASS, rng), [{ item: 'dirt', count: 1 }]);
  assert.deepEqual(blockDrops(B.COAL_ORE, rng), [{ item: 'coal', count: 1 }]);
  assert.deepEqual(blockDrops(B.IRON_ORE, rng), [{ item: 'raw_iron', count: 1 }]);
  assert.deepEqual(blockDrops(B.SNOW, rng), [{ item: 'snowball', count: 4 }]);
  assert.deepEqual(blockDrops(B.GLASS, rng), []);
  assert.deepEqual(blockDrops(B.ICE, rng), []);
  assert.deepEqual(blockDrops(B.BEDROCK, rng), []);
  let flint = 0, saplings = 0, empty = 0;
  for (let i = 0; i < 20000; i++) {
    if (blockDrops(B.GRAVEL, rng)[0].item === 'flint') flint++;
    const leaves = blockDrops(B.LEAVES, rng);
    if (leaves.some((d) => d.item === 'sapling')) saplings++;
    if (!leaves.length) empty++;
  }
  assert.ok(Math.abs(flint / 20000 - 0.1) < 0.01, `flint rate ${flint / 20000}`);
  assert.ok(Math.abs(saplings / 20000 - 0.05) < 0.008, `sapling rate ${saplings / 20000}`);
  assert.ok(empty / 20000 > 0.9, 'leaves usually drop nothing');
});

test('breaking dirt drops one dirt item that is picked up after the 10-tick delay', () => {
  const { sim, p } = flatSim();
  p.inventory[4] = null; // empty the dirt slot so the pickup is easy to see
  const events = mineBelow(sim, p, slotOf(p, 'shovel'));
  assert.equal(sim.items.size, 1);
  const item = [...sim.items.values()][0];
  assert.equal(item.item, 'dirt');
  // Spawned with 10; items then tick once in the same game tick as the break
  // (MC also handles the player's action before ticking entities).
  assert.equal(item.pickupDelay, ITEM.blockDropPickupDelay - 1, 'fresh drops wait 10 ticks');
  const all = [...events];
  for (let t = 0; t < 30 && sim.items.size; t++) { sim.step(); all.push(...sim.drainEvents()); }
  assert.equal(sim.items.size, 0, 'picked up');
  const pickup = all.find((e) => e.type === 'itemPickup');
  assert.equal(pickup.item, 'dirt');
  assert.equal(countItem(p.inventory, 'dirt'), 1);
});

test('the pickup delay is respected even when standing on the item', () => {
  const { sim, p } = flatSim();
  sim.spawnItem(createItemEntity({ item: 'coal', count: 1, x: p.x, y: p.y, z: p.z, pickupDelay: 10 }));
  run(sim, 'p1', {}, 9);
  assert.equal(countItem(p.inventory, 'coal'), 0, 'not yet');
  run(sim, 'p1', {}, 2);
  assert.equal(countItem(p.inventory, 'coal'), 1);
});

test('stone mined by hand drops nothing; with a pickaxe drops cobblestone', () => {
  let { sim, p } = flatSim();
  sim.world.setBlock(0, 4, 0, B.STONE);
  mineBelow(sim, p, slotOf(p, 'dirt'));
  assert.equal(sim.world.getBlock(0, 4, 0), B.AIR, 'broken');
  assert.equal(sim.items.size, 0, 'wrong tool: no drop (requiresCorrectToolForDrops)');
  ({ sim, p } = flatSim());
  sim.world.setBlock(0, 4, 0, B.STONE);
  mineBelow(sim, p, slotOf(p, 'pickaxe'));
  assert.equal([...sim.items.values()][0]?.item, 'cobblestone');
});

test('creative breaking drops nothing', () => {
  const { sim, p } = flatSim({ mode: 'creative' });
  mineBelow(sim, p, 0);
  assert.equal(sim.items.size, 0);
});

test('item physics: falls with gravity 0.04 / drag 0.98 and comes to rest on the ground', () => {
  const { sim } = flatSim();
  const e = createItemEntity({ item: 'dirt', count: 1, x: 5.5, y: 20, z: 5.5 });
  tickItem(sim.world, e);
  assert.ok(Math.abs(e.y - (20 - 0.04)) < 1e-9, 'first tick falls 0.04');
  assert.ok(Math.abs(e.vy - -0.04 * 0.98) < 1e-9);
  for (let i = 0; i < 200; i++) tickItem(sim.world, e);
  assert.equal(e.y, 5, 'rests on top of the grass at y=5');
  assert.equal(e.vy, 0, 'no bounce on ordinary blocks');
  assert.ok(e.onGround);
});

test('items despawn after 6000 ticks', () => {
  const { sim } = flatSim();
  const e = createItemEntity({ item: 'dirt', count: 1, x: 5.5, y: 5, z: 5.5 });
  e.age = ITEM.lifetime - 2;
  assert.equal(tickItem(sim.world, e), true);
  assert.equal(tickItem(sim.world, e), false);
});

test('nearby stacks of the same item merge; different items do not', () => {
  const items = new Map();
  for (const [x, item, count] of [[0.5, 'dirt', 3], [0.9, 'dirt', 5], [1.2, 'sand', 1], [5, 'dirt', 1]]) {
    const e = createItemEntity({ item, count, x, y: 5, z: 0.5 });
    items.set(e.id, e);
  }
  mergeItems(items, 40);
  const left = [...items.values()].map((e) => `${e.item}:${e.count}`).sort();
  assert.deepEqual(left, ['dirt:1', 'dirt:8', 'sand:1']);
});

test('inventory add: selected slot, then existing stacks, then empty slots', () => {
  const inv = createInventory([['dirt', 60], ['sand', 10], null, ['dirt', 64]]);
  assert.equal(addItem(inv, 'dirt', 10, 0), 0);
  assert.deepEqual(inv[0], { item: 'dirt', count: 64 }, 'topped up first');
  assert.deepEqual(inv[2], { item: 'dirt', count: 6 }, 'then first empty slot');
  assert.equal(addItem(inv, 'snowball', 20, 0), 0);
  assert.deepEqual([inv[4], inv[5]], [{ item: 'snowball', count: 16 }, { item: 'snowball', count: 4 }], 'snowballs stack to 16');
  const full = createInventory(Array.from({ length: INVENTORY_SIZE }, () => ['stick', 64]));
  assert.equal(addItem(full, 'coal', 3, 0), 3, 'full inventory leaves the rest on the ground');
});

test('a full inventory leaves the item on the ground', () => {
  const { sim, p } = flatSim();
  for (let i = 0; i < INVENTORY_SIZE; i++) p.inventory[i] = { item: 'stick', count: 64 };
  sim.spawnItem(createItemEntity({ item: 'coal', count: 2, x: p.x, y: p.y, z: p.z }));
  run(sim, 'p1', {}, 5);
  assert.equal(sim.items.size, 1);
});

test('placing uses up items in survival, not in creative; empty hands cannot place', () => {
  const { sim, p, world } = flatSim();
  const slot = slotOf(p, 'planks');
  p.inventory[slot].count = 2;
  const place = () => run(sim, 'p1', { use: true, yaw: -Math.PI / 2, pitch: -0.6, slot }, 1).concat(run(sim, 'p1', { yaw: -Math.PI / 2, pitch: -0.6, slot }, 1));
  place();
  assert.equal(p.inventory[slot].count, 1);
  place();
  assert.equal(p.inventory[slot], null, 'slot emptied');
  const before = world.exportEdits().length;
  place();
  assert.equal(world.exportEdits().length, before, 'nothing left to place');
  sim.runCommand('p1', '/gamemode creative');
  p.inventory[slot] = { item: 'planks', count: 1 };
  place();
  place();
  assert.equal(p.inventory[slot].count, 1, 'creative does not consume');
});
