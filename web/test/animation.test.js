// Arm swing and walk animation state (NOTES.md §4.4).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { flatSim, run } from './helpers.js';
import { swingProgress } from '../src/core/player.js';

const EAST = -Math.PI / 2;

test('a click swings the arm for 6 ticks, even at air', () => {
  const { sim, p } = flatSim();
  run(sim, 'p1', { attack: true, pitch: 1.2 }, 1); // looking at the sky
  assert.equal(p.swinging, true);
  const seen = [];
  sim.setInput('p1', { pitch: 1.2 });
  for (let i = 0; i < 8; i++) { sim.step(); seen.push(p.swinging); }
  assert.deepEqual(seen.slice(0, 5), [true, true, true, true, true]);
  assert.equal(p.swinging, false, 'done after 6 ticks');
  assert.equal(swingProgress(p), 0);
});

test('holding attack on a block keeps re-swinging every 3 ticks', () => {
  const { sim, p } = flatSim();
  let starts = 0, prev = 99;
  sim.setInput('p1', { attack: true, pitch: -Math.PI / 2, slot: 4 });
  for (let i = 0; i < 12; i++) {
    sim.step();
    if (p.swingTime < prev) starts++;
    prev = p.swingTime;
  }
  assert.ok(starts >= 3, `swings restarted ${starts} times in 12 ticks`);
});

test('walk animation speed rises toward 1 while walking and decays when stopping', () => {
  const { sim, p } = flatSim();
  run(sim, 'p1', { forward: 1, yaw: EAST }, 20);
  assert.ok(p.walkAnimSpeed > 0.8, `speed ${p.walkAnimSpeed}`);
  const pos = p.walkAnimPos;
  run(sim, 'p1', { yaw: EAST }, 30);
  assert.ok(p.walkAnimSpeed < 0.01);
  assert.ok(p.walkAnimPos > pos, 'phase advanced');
});
