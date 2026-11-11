// Breaking and placing rules from NOTES.md §2.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { flatSim, run } from './helpers.js';
import { AIR, DIRT, STONE, GRASS, BEDROCK, COBBLESTONE } from '../src/core/blocks.js';
import { crackStage } from '../src/core/interaction.js';

const DOWN = -Math.PI / 2;

/** Hold attack on the block under the player until it breaks; return ticks taken. */
function ticksToBreak(sim, p, world, slot, max = 400) {
  const [x, y, z] = [Math.floor(p.x), 4, Math.floor(p.z)];
  sim.setInput('p1', { attack: true, pitch: DOWN, slot });
  for (let t = 1; t <= max; t++) {
    sim.step();
    sim.drainEvents();
    if (world.getBlock(x, y, z) === AIR) return t;
  }
  return Infinity;
}

const slotOf = (p, name) => p.inventory.findIndex((s) => s?.item === name);

test('dirt breaks in ~15 ticks by hand (0.75 s)', () => {
  const { sim, p, world } = flatSim();
  world.setBlock(0, 4, 0, DIRT);
  const t = ticksToBreak(sim, p, world, slotOf(p, 'grass'));
  assert.ok(t >= 15 && t <= 17, `took ${t} ticks`);
});

test('stone takes ~150 ticks by hand but ~12 with a pickaxe', () => {
  let { sim, p, world } = flatSim();
  world.setBlock(0, 4, 0, STONE);
  const hand = ticksToBreak(sim, p, world, slotOf(p, 'dirt'));
  assert.ok(hand >= 150 && hand <= 152, `hand took ${hand}`);
  ({ sim, p, world } = flatSim());
  world.setBlock(0, 4, 0, STONE);
  const pick = ticksToBreak(sim, p, world, slotOf(p, 'pickaxe'));
  assert.ok(pick >= 12 && pick <= 14, `pickaxe took ${pick}`);
});

test('mining in the air is 5x slower', () => {
  const { sim, p, world } = flatSim();
  world.setBlock(0, 4, 0, GRASS);
  sim.setInput('p1', { attack: true, pitch: DOWN, slot: slotOf(p, 'dirt') });
  let t = Infinity;
  for (let i = 1; i < 200; i++) {
    p.y = 6; p.vy = 0; p.onGround = false; // hover one block up for the whole test
    sim.step();
    if (world.getBlock(0, 4, 0) === AIR) { t = i; break; }
  }
  assert.ok(t >= 85 && t <= 95, `hovering took ${t} ticks (on the ground: 18)`);
});

test('bedrock cannot be broken', () => {
  const { sim, p, world } = flatSim();
  world.setBlock(0, 4, 0, BEDROCK);
  assert.equal(ticksToBreak(sim, p, world, slotOf(p, 'pickaxe'), 300), Infinity);
});

test('switching target resets progress; crack stage tracks progress', () => {
  const { sim, p, world } = flatSim();
  world.setBlock(0, 4, 0, STONE);
  run(sim, 'p1', { attack: true, pitch: DOWN, slot: slotOf(p, 'dirt') }, 60);
  assert.ok(p.mining.progress > 0.35 && crackStage(p) >= 3, `progress ${p.mining.progress}`);
  run(sim, 'p1', { attack: false, pitch: DOWN }, 1);
  assert.equal(crackStage(p), -1);
  assert.equal(p.mining.progress, 0);
});

test('5-tick cooldown between broken blocks in creative', () => {
  const { sim, p, world } = flatSim({ mode: 'creative' });
  const events = run(sim, 'p1', { attack: true, pitch: DOWN }, 13);
  const breaks = events.filter((e) => e.type === 'blockBroken').length;
  // tick 1 breaks instantly, then one more every 6 ticks (5 waiting + 1 breaking)
  assert.equal(breaks, 3);
  assert.ok(world.getBlock(0, 2, 0) === AIR || world.getBlock(0, 3, 0) === AIR);
});

test('placing against a face puts the block on that side', () => {
  const { sim, p, world } = flatSim();
  // Look at the side of a pillar 2 blocks east.
  world.setBlock(2, 5, 0, STONE);
  run(sim, 'p1', { use: true, yaw: -Math.PI / 2, pitch: -0.6, slot: slotOf(p, 'cobblestone') }, 1);
  assert.equal(world.getBlock(1, 5, 0), COBBLESTONE, 'placed on the west face of the pillar');
});

test('cannot place a block inside the player', () => {
  const { sim, p, world } = flatSim();
  const events = run(sim, 'p1', { use: true, pitch: DOWN, slot: slotOf(p, 'dirt') }, 1);
  assert.equal(world.getBlock(0, 5, 0), AIR);
  assert.equal(events.filter((e) => e.type === 'blockPlaced').length, 0);
});

test('holding use places every 4 ticks', () => {
  const { sim, p } = flatSim();
  // Look east at the ground ahead: each placement builds toward the player.
  const events = run(sim, 'p1', { use: true, yaw: -Math.PI / 2, pitch: -0.6, slot: slotOf(p, 'dirt') }, 9);
  const placed = events.filter((e) => e.type === 'blockPlaced').length;
  assert.equal(placed, 3, 'ticks 1, 5 and 9');
});

test('nothing happens beyond reach (4.5 blocks)', () => {
  const { sim, p, world } = flatSim();
  world.setBlock(6, 5, 0, STONE); // eye at x=0.5, block face at x=6 → 5.5 away
  const events = run(sim, 'p1', { use: true, yaw: -Math.PI / 2, pitch: 0, slot: slotOf(p, 'dirt') }, 1);
  assert.equal(events.filter((e) => e.type === 'blockPlaced').length, 0);
  assert.equal(p.target, null);
});
