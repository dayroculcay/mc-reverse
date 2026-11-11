// Movement numbers from NOTES.md §3.2, checked against the simulation.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { flatSim, run, EmptyGenerator } from './helpers.js';
import { STONE, AIR } from '../src/core/blocks.js';
import { boxIsFree, playerAABB } from '../src/core/player.js';

const near = (actual, expected, tol, msg) =>
  assert.ok(Math.abs(actual - expected) <= tol, `${msg}: expected ${expected} ± ${tol}, got ${actual}`);

// yaw = -PI/2 faces +X (see player.js convention).
const EAST = -Math.PI / 2;

test('player rests on the ground', () => {
  const { sim, p } = flatSim();
  run(sim, 'p1', {}, 20);
  assert.equal(p.y, 5);
  assert.ok(p.onGround);
});

test('walking reaches ~0.216 blocks/tick (4.3 m/s)', () => {
  const { sim, p } = flatSim();
  run(sim, 'p1', { forward: 1, yaw: EAST }, 40);
  const x0 = p.x;
  run(sim, 'p1', { forward: 1, yaw: EAST }, 20);
  near((p.x - x0) / 20, 0.2159, 0.001, 'walk speed');
  near(p.z, 0.5, 1e-9, 'no sideways drift');
});

test('sprinting reaches ~0.281 blocks/tick (5.6 m/s)', () => {
  const { sim, p } = flatSim();
  run(sim, 'p1', { forward: 1, sprint: true, yaw: EAST }, 40);
  const x0 = p.x;
  run(sim, 'p1', { forward: 1, sprint: true, yaw: EAST }, 20);
  near((p.x - x0) / 20, 0.2806, 0.001, 'sprint speed');
});

test('crouch-walking is slower', () => {
  const { sim, p } = flatSim();
  run(sim, 'p1', { forward: 1, sneak: true, yaw: EAST }, 40);
  const x0 = p.x;
  run(sim, 'p1', { forward: 1, sneak: true, yaw: EAST }, 20);
  near((p.x - x0) / 20, 0.0648, 0.001, 'sneak speed');
});

test('jump apex is ~1.25 blocks and lands back on the ground', () => {
  const { sim, p } = flatSim();
  run(sim, 'p1', {}, 5);
  sim.setInput('p1', { jump: true });
  let apex = 0;
  for (let i = 0; i < 30; i++) {
    sim.step();
    sim.setInput('p1', {});
    apex = Math.max(apex, p.y - 5);
  }
  near(apex, 1.2522, 0.002, 'jump apex');
  assert.equal(p.y, 5);
  assert.ok(p.onGround);
});

test('cannot jump onto a 2-block wall but can onto a 1-block step', () => {
  const { sim, p, world } = flatSim();
  for (let x = 3; x < 20; x++) for (let z = -2; z <= 2; z++) world.setBlock(x, 5, z, STONE);
  run(sim, 'p1', { forward: 1, jump: true, yaw: EAST }, 40);
  run(sim, 'p1', { forward: 1, yaw: EAST }, 15); // stop jumping, settle
  assert.equal(p.y, 6, 'climbed the 1-block step');
  world.setBlock(16, 6, 0, STONE);
  world.setBlock(16, 7, 0, STONE);
  run(sim, 'p1', { forward: 1, jump: true, yaw: EAST }, 60);
  assert.ok(Math.abs(p.x - (16 - 0.3)) < 1e-9, `stopped by the 2-block wall, x=${p.x}`);
});

test('falling reaches terminal velocity of ~3.92 blocks/tick', () => {
  const { sim, p } = flatSim({ generator: new EmptyGenerator() });
  p.y = 100000;
  run(sim, 'p1', {}, 400);
  const y0 = p.y;
  run(sim, 'p1', {}, 1);
  near(y0 - p.y, 3.92, 0.01, 'terminal speed');
});

test('walking into a wall stops at the wall face', () => {
  const { sim, p, world } = flatSim();
  for (let y = 5; y < 8; y++) for (let z = -2; z <= 2; z++) world.setBlock(4, y, z, STONE);
  run(sim, 'p1', { forward: 1, yaw: EAST }, 40);
  near(p.x, 3.7, 1e-6, 'x at wall');
  assert.ok(p.horizontalCollision);
  assert.equal(p.vx, 0);
});

test('sliding along a wall when moving diagonally', () => {
  const { sim, p, world } = flatSim();
  for (let y = 5; y < 8; y++) for (let z = -10; z <= 10; z++) world.setBlock(2, y, z, STONE);
  run(sim, 'p1', { forward: 1, yaw: EAST - Math.PI / 4 }, 40); // north-east
  near(p.x, 1.7, 1e-6, 'held at wall');
  assert.ok(p.z > 3, `kept sliding along z, z=${p.z}`);
});

test('crouching does not walk off a ledge', () => {
  const { sim, p, world } = flatSim();
  for (let x = 2; x < 8; x++) for (let z = -3; z <= 3; z++) for (let y = 1; y <= 4; y++) world.setBlock(x, y, z, AIR);
  run(sim, 'p1', { forward: 1, sneak: true, yaw: EAST }, 80);
  assert.equal(p.y, 5, 'still on top');
  assert.ok(p.x < 2 + 0.3, `edge guard held, x=${p.x}`);
  run(sim, 'p1', { forward: 1, yaw: EAST }, 20);
  assert.ok(p.y < 5, 'walks off when not crouching');
});

test('player never ends inside a block on random input over real terrain', async () => {
  const { Simulation } = await import('../src/core/simulation.js');
  const sim = new Simulation({ seed: 7, loadRadius: 3, chunksPerTick: 20 });
  const p = sim.addPlayer('p1');
  let seed = 1;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  let input = {};
  for (let t = 0; t < 3000; t++) {
    if (t % 15 === 0) {
      input = {
        forward: rnd() < 0.8 ? 1 : -1, strafe: Math.round(rnd() * 2 - 1),
        jump: rnd() < 0.5, sprint: rnd() < 0.5, sneak: rnd() < 0.15, yaw: rnd() * Math.PI * 2,
      };
      sim.setInput('p1', input);
    }
    sim.step();
    sim.drainEvents();
    assert.ok(Number.isFinite(p.x + p.y + p.z), 'position is finite');
    assert.ok(boxIsFree(sim.world, playerAABB(p)), `inside a block at tick ${t}: ${p.x}, ${p.y}, ${p.z}`);
  }
});

test('double-tapping forward within 7 ticks starts sprinting', () => {
  const { sim, p } = flatSim();
  run(sim, 'p1', { forward: 1, yaw: EAST }, 2);
  run(sim, 'p1', { yaw: EAST }, 3);
  assert.equal(p.sprinting, false, 'single tap does not sprint');
  run(sim, 'p1', { forward: 1, yaw: EAST }, 1);
  assert.equal(p.sprinting, true, 'second tap 5 ticks later sprints');
  run(sim, 'p1', { yaw: EAST }, 1);
  assert.equal(p.sprinting, false, 'releasing forward stops sprinting');
});

test('a second tap after the window does not sprint', () => {
  const { sim, p } = flatSim();
  run(sim, 'p1', { forward: 1, yaw: EAST }, 1);
  run(sim, 'p1', { yaw: EAST }, 8);
  run(sim, 'p1', { forward: 1, yaw: EAST }, 5);
  assert.equal(p.sprinting, false);
});

test('holding the sprint key sprints; crouching stops it', () => {
  const { sim, p } = flatSim();
  run(sim, 'p1', { forward: 1, sprint: true, yaw: EAST }, 2);
  assert.equal(p.sprinting, true);
  run(sim, 'p1', { forward: 1, sneak: true, yaw: EAST }, 1);
  assert.equal(p.sprinting, false);
});
