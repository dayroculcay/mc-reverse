// Inventory screen rules (NOTES.md §4.6).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { flatSim, run } from './helpers.js';
import { countItem } from '../src/core/inventory.js';

const act = (sim, a) => sim.inventoryAction('p1', a);

test('left click takes / places the whole stack; right click takes half (rounded up) / places one', () => {
  const { sim, p } = flatSim();
  p.inventory[20] = { item: 'sand', count: 7 };
  act(sim, { type: 'click', slot: 20, button: 1 });
  assert.deepEqual(p.cursor, { item: 'sand', count: 4 }, 'right click takes ceil(7/2)');
  assert.deepEqual(p.inventory[20], { item: 'sand', count: 3 });
  act(sim, { type: 'click', slot: 21, button: 1 });
  assert.deepEqual(p.inventory[21], { item: 'sand', count: 1 }, 'right click places one');
  act(sim, { type: 'click', slot: 20, button: 0 });
  assert.deepEqual(p.inventory[20], { item: 'sand', count: 6 }, 'left click on same item merges');
  assert.equal(p.cursor, null);
  act(sim, { type: 'click', slot: 20, button: 0 });
  assert.deepEqual(p.cursor, { item: 'sand', count: 6 }, 'left click takes all');
  act(sim, { type: 'click', slot: 3, button: 0 }); // slot 3 holds 64 grass
  assert.deepEqual(p.cursor, { item: 'grass', count: 64 }, 'different item swaps');
  assert.deepEqual(p.inventory[3], { item: 'sand', count: 6 });
});

test('merging stops at the max stack size', () => {
  const { sim, p } = flatSim();
  p.inventory[20] = { item: 'dirt', count: 60 };
  p.cursor = { item: 'dirt', count: 10 };
  act(sim, { type: 'click', slot: 20, button: 0 });
  assert.equal(p.inventory[20].count, 64);
  assert.deepEqual(p.cursor, { item: 'dirt', count: 6 });
});

test('shift-click moves hotbar ↔ main, merging into matching stacks first', () => {
  const { sim, p } = flatSim();
  p.inventory[30] = { item: 'planks', count: 10 };
  act(sim, { type: 'click', slot: 6, button: 0, shift: true }); // 64 planks from the hotbar
  assert.equal(p.inventory[6], null);
  assert.equal(p.inventory[30].count, 64, 'topped up the existing stack');
  assert.deepEqual(p.inventory[9], { item: 'planks', count: 10 }, 'rest to the first empty main slot');
  act(sim, { type: 'click', slot: 9, button: 0, shift: true });
  assert.deepEqual(p.inventory[6], { item: 'planks', count: 10 }, 'main → first free hotbar slot');
});

test('number keys swap the hovered slot with a hotbar slot', () => {
  const { sim, p } = flatSim();
  p.inventory[25] = { item: 'coal', count: 3 };
  act(sim, { type: 'swap', slot: 25, hotbar: 0 });
  assert.deepEqual(p.inventory[0], { item: 'coal', count: 3 });
  assert.deepEqual(p.inventory[25], { item: 'pickaxe', count: 1 });
});

test('clicking outside throws the cursor (left: all, right: one) with a 40-tick pickup delay', () => {
  const { sim, p } = flatSim();
  p.cursor = { item: 'sand', count: 5 };
  act(sim, { type: 'clickOutside', button: 1 });
  assert.equal(p.cursor.count, 4);
  act(sim, { type: 'clickOutside', button: 0 });
  assert.equal(p.cursor, null);
  const thrown = [...sim.items.values()];
  assert.deepEqual(thrown.map((e) => e.count).sort(), [1, 4]);
  assert.ok(thrown.every((e) => e.pickupDelay === 40));
  run(sim, 'p1', {}, 30);
  assert.equal(countItem(p.inventory, 'sand'), 0, 'not picked straight back up');
});

test('Q drops one from the held slot, Ctrl+Q the whole stack, thrown forward', () => {
  const { sim, p } = flatSim();
  run(sim, 'p1', { yaw: -Math.PI / 2, slot: 4 }, 1);
  act(sim, { type: 'dropHeld', all: false });
  assert.equal(p.inventory[4].count, 63);
  act(sim, { type: 'dropHeld', all: true });
  assert.equal(p.inventory[4], null);
  run(sim, 'p1', { yaw: -Math.PI / 2, slot: 4 }, 25);
  for (const e of sim.items.values()) assert.ok(e.x > p.x + 1, `thrown east, x=${e.x.toFixed(2)}`);
});

test('closing returns the cursor stack to the inventory, or drops what does not fit', () => {
  const { sim, p } = flatSim();
  p.cursor = { item: 'gravel', count: 3 };
  act(sim, { type: 'close' });
  assert.equal(p.cursor, null);
  assert.equal(countItem(p.inventory, 'gravel'), 3);
  for (let i = 0; i < 36; i++) p.inventory[i] = { item: 'stick', count: 64 };
  p.cursor = { item: 'gravel', count: 2 };
  act(sim, { type: 'close' });
  assert.equal([...sim.items.values()].find((e) => e.item === 'gravel')?.count, 2, 'full inventory → dropped');
});

test('creative palette: left takes a full stack, right one; survival cannot use it', () => {
  const { sim, p } = flatSim();
  assert.equal(act(sim, { type: 'creativeTake', item: 'ice', button: 0 }), false);
  sim.runCommand('p1', '/gamemode creative');
  act(sim, { type: 'creativeTake', item: 'ice', button: 0 });
  assert.deepEqual(p.cursor, { item: 'ice', count: 64 });
  act(sim, { type: 'creativeTrash' });
  act(sim, { type: 'creativeTake', item: 'snowball', button: 1 });
  assert.deepEqual(p.cursor, { item: 'snowball', count: 1 });
  assert.equal(act(sim, { type: 'creativeTake', item: 'diamond', button: 0 }), false, 'unknown items rejected');
});

test('dying with a stack on the cursor drops it too', () => {
  const { sim, p } = flatSim();
  p.cursor = { item: 'flint', count: 2 };
  sim.kill('p1');
  assert.equal(p.cursor, null);
  assert.ok([...sim.items.values()].some((e) => e.item === 'flint'));
});
