// Health, hunger, fall damage, eating, death (NOTES.md §4.5).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { flatSim, run } from './helpers.js';
import { fallDamage, hurt, HEALTH, FOOD } from '../src/core/health.js';
import { WATER } from '../src/core/blocks.js';
import { countItem } from '../src/core/inventory.js';

/**
 * Drop the player from `height` blocks above the ground (y=5) and return the
 * fall damage dealt (from the hurt event, so natural healing doesn't hide it).
 */
function dropFrom(sim, p, height) {
  p.y = p.prevY = 5 + height;
  p.vy = 0;
  const events = run(sim, 'p1', {}, 80);
  return events.filter((e) => e.type === 'hurt' && e.cause === 'fall').reduce((n, e) => n + e.amount, 0);
}

test('fall damage = floor(distance - 3): 3 blocks safe, 4 → 1, 10 → 7', () => {
  assert.equal(fallDamage(3), 0);
  assert.equal(fallDamage(3.9), 0);
  assert.equal(fallDamage(4), 1);
  assert.equal(fallDamage(10), 7);
  const cases = [[3, 0], [4, 1], [10, 7]];
  for (const [h, dmg] of cases) {
    const { sim, p } = flatSim();
    run(sim, 'p1', {}, 2);
    assert.equal(dropFrom(sim, p, h), dmg, `fall of ${h}`);
  }
});

test('a 23-block fall kills and drops the inventory', () => {
  const { sim, p } = flatSim();
  run(sim, 'p1', {}, 2);
  const events = [];
  p.y = p.prevY = 28;
  sim.setInput('p1', {});
  for (let i = 0; i < 80; i++) { sim.step(); events.push(...sim.drainEvents()); }
  assert.equal(p.dead, true);
  assert.ok(events.some((e) => e.type === 'death'));
  assert.equal(countItem(p.inventory, 'dirt'), 0, 'inventory emptied');
  assert.ok([...sim.items.values()].some((e) => e.item === 'dirt' && e.count === 64), 'items scattered on the ground');
  run(sim, 'p1', { forward: 1 }, 10);
  assert.equal(p.y, 5, 'dead players do not move');
  sim.respawn('p1');
  assert.equal(p.dead, false);
  assert.equal(p.health, HEALTH.max);
  assert.equal(p.food, FOOD.max);
});

test('landing in water or flying/creative takes no fall damage', () => {
  let { sim, p, world } = flatSim();
  for (let x = -2; x <= 2; x++) for (let z = -2; z <= 2; z++) for (let y = 5; y <= 6; y++) world.setBlock(x, y, z, WATER);
  run(sim, 'p1', {}, 2);
  p.y = p.prevY = 30;
  const events = run(sim, 'p1', {}, 120);
  assert.equal(events.filter((e) => e.type === 'hurt').length, 0, 'water breaks the fall');
  ({ sim, p } = flatSim({ mode: 'creative' }));
  run(sim, 'p1', {}, 2);
  assert.equal(dropFrom(sim, p, 30), 0, 'creative is invulnerable');
});

test('hurt cooldown: within 10 ticks only the excess over the last hit counts', () => {
  const { p } = flatSim();
  const ev = [];
  assert.equal(hurt(p, 4, 'test', ev), 4);
  p.hurtCooldown = 15;
  assert.equal(hurt(p, 3, 'test', ev), 0, 'smaller hit ignored');
  assert.equal(hurt(p, 6, 'test', ev), 2, 'bigger hit deals the difference');
  assert.equal(p.health, 14);
  p.hurtCooldown = 10;
  assert.equal(hurt(p, 1, 'test', ev), 1, 'after the grace period hits count fully');
});

test('sprinting burns exhaustion: saturation goes first, then food', () => {
  const { sim, p } = flatSim();
  p.saturation = 0;
  // 0.1 exhaustion per metre sprinted; ~5.6 m/s → a food point every ~7 s.
  run(sim, 'p1', { forward: 1, sprint: true, yaw: -Math.PI / 2 }, 20 * 16);
  assert.ok(p.food <= 18 && p.food >= 16, `food ${p.food}`);
});

test('regeneration: food >= 18 heals 1 every 80 ticks; full food + saturation heals fast', () => {
  const { sim, p } = flatSim();
  p.health = 10; p.food = 18; p.saturation = 0;
  run(sim, 'p1', {}, 80);
  assert.equal(p.health, 11);
  p.food = 20; p.saturation = 5;
  p.exhaustion = 0; // the heal above added 6 exhaustion, which would cost a saturation point first
  p.foodTimer = 0;
  run(sim, 'p1', {}, 10);
  assert.ok(Math.abs(p.health - (11 + 5 / 6)) < 1e-9, `saturated heal ${p.health}`);
});

test('starving at 0 food hurts every 80 ticks but stops at 1 health (normal difficulty)', () => {
  const { sim, p } = flatSim();
  p.food = 0; p.saturation = 0; p.health = 3;
  run(sim, 'p1', {}, 80);
  assert.equal(p.health, 2);
  run(sim, 'p1', {}, 400);
  assert.equal(p.health, 1);
  assert.equal(p.dead, false);
});

test('eating an apple takes 32 ticks and restores 4 food / 2.4 saturation', () => {
  const { sim, p, world } = flatSim();
  p.food = 10; p.saturation = 0;
  p.inventory[8] = { item: 'apple', count: 2 };
  const edits = world.exportEdits().length;
  run(sim, 'p1', { use: true, slot: 8 }, 31);
  assert.equal(p.food, 10, 'not yet');
  run(sim, 'p1', { use: true, slot: 8 }, 1);
  assert.equal(p.food, 14);
  assert.ok(Math.abs(p.saturation - 2.4) < 1e-6);
  assert.equal(p.inventory[8].count, 1);
  assert.equal(world.exportEdits().length, edits, 'holding food never places a block');
  p.food = 20;
  run(sim, 'p1', { use: true, slot: 8 }, 40);
  assert.equal(p.inventory[8].count, 1, "can't eat when full");
});

test('/kill kills; creative players ignore damage', () => {
  const { sim, p } = flatSim();
  assert.equal(sim.runCommand('p1', '/kill').ok, true);
  assert.equal(p.dead, true);
  sim.respawn('p1');
  sim.runCommand('p1', '/gamemode creative');
  const ev = [];
  assert.equal(hurt(p, 50, 'test', ev), 0);
});
