// Creative flight (NOTES.md §4.2) and the /attribute command.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { flatSim, run } from './helpers.js';

const EAST = -Math.PI / 2;
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg}: expected ${b} ± ${tol}, got ${a}`);

/** Press jump for one tick, release for `gap` ticks, press again for one tick. */
function doubleTapJump(sim, gap, extra = {}) {
  run(sim, 'p1', { ...extra, jump: true }, 1);
  run(sim, 'p1', { ...extra }, gap);
  run(sim, 'p1', { ...extra, jump: true }, 1);
}

test('double-tapping jump in creative starts flying; tapping again stops', () => {
  const { sim, p } = flatSim({ mode: 'creative' });
  run(sim, 'p1', {}, 3);
  const events = [];
  sim.setInput('p1', { jump: true }); sim.step(); events.push(...sim.drainEvents());
  sim.setInput('p1', {}); for (let i = 0; i < 3; i++) { sim.step(); events.push(...sim.drainEvents()); }
  sim.setInput('p1', { jump: true }); sim.step(); events.push(...sim.drainEvents());
  assert.equal(p.flying, true);
  assert.ok(events.some((e) => e.type === 'flyStart'));
  run(sim, 'p1', {}, 10);
  assert.ok(p.y > 5.5, `hovering above the ground, y=${p.y}`);
  const y = p.y;
  run(sim, 'p1', {}, 20);
  near(p.y, y, 1e-6, 'no gravity while flying');
  doubleTapJump(sim, 3);
  assert.equal(p.flying, false, 'second double-tap stops flying');
  run(sim, 'p1', {}, 40);
  assert.equal(p.y, 5, 'falls back down');
});

test('the second tap must come within the 7-tick window', () => {
  // MC sets jumpTriggerTime = 7 on the first press and decrements it at the
  // end of every tick (Player.aiStep runs after the toggle check), so the
  // second press may come at most 6 ticks later: 5 released ticks in between.
  const { sim, p } = flatSim({ mode: 'creative' });
  run(sim, 'p1', {}, 3);
  doubleTapJump(sim, 5);
  assert.equal(p.flying, true, 'second press 6 ticks after the first toggles');
  const s2 = flatSim({ mode: 'creative' });
  run(s2.sim, 'p1', {}, 3);
  doubleTapJump(s2.sim, 6);
  assert.equal(s2.p.flying, false, 'second press 7 ticks after the first is too slow');
});

test('survival players cannot fly, and /gamemode survival ends flight', () => {
  const { sim, p } = flatSim();
  run(sim, 'p1', {}, 3);
  doubleTapJump(sim, 2);
  assert.equal(p.flying, false);
  sim.runCommand('p1', '/gamemode creative');
  run(sim, 'p1', {}, 20);
  doubleTapJump(sim, 2);
  assert.equal(p.flying, true);
  sim.runCommand('p1', '/gamemode survival');
  assert.equal(p.flying, false);
});

test('flying speeds match MC: ~0.544 b/t level, ~1.09 sprinting, 0.375 up', () => {
  const { sim, p } = flatSim({ mode: 'creative' });
  run(sim, 'p1', {}, 3);
  doubleTapJump(sim, 2);
  run(sim, 'p1', { jump: true }, 40);
  const y0 = p.y;
  run(sim, 'p1', { jump: true }, 10);
  near((p.y - y0) / 10, 0.375, 0.002, 'climb rate (Space held)');
  run(sim, 'p1', {}, 20);
  run(sim, 'p1', { forward: 1, yaw: EAST }, 60);
  let x0 = p.x;
  run(sim, 'p1', { forward: 1, yaw: EAST }, 10);
  near((p.x - x0) / 10, 0.5445, 0.002, 'flying speed (10.9 m/s)');
  run(sim, 'p1', { forward: 1, sprint: true, yaw: EAST }, 60);
  x0 = p.x;
  run(sim, 'p1', { forward: 1, sprint: true, yaw: EAST }, 10);
  near((p.x - x0) / 10, 1.089, 0.004, 'sprint-flying speed (21.8 m/s)');
  assert.equal(p.fallDistance, 0, 'no fall distance while flying');
});

test('Shift descends instead of crouching, and landing ends flight', () => {
  const { sim, p } = flatSim({ mode: 'creative' });
  run(sim, 'p1', {}, 3);
  doubleTapJump(sim, 2);
  run(sim, 'p1', { jump: true }, 20);
  assert.ok(p.y > 10);
  sim.setInput('p1', { sneak: true });
  const events = [];
  for (let i = 0; i < 80 && p.flying; i++) { sim.step(); events.push(...sim.drainEvents()); assert.equal(p.crouching, false); }
  assert.equal(p.flying, false, 'touching down ends flight');
  assert.equal(p.y, 5);
  assert.ok(events.some((e) => e.type === 'flyStop'));
  run(sim, 'p1', { sneak: true }, 1);
  assert.equal(p.crouching, true, 'Shift crouches again once on the ground');
});

test('/attribute @s minecraft:gravity works like /gravity, clamping like MC', () => {
  const { sim, p } = flatSim();
  const cmd = (line) => sim.runCommand('p1', line);
  assert.equal(cmd('/attribute @s minecraft:gravity base set 0.02').ok, true);
  assert.equal(p.gravity, 0.02);
  assert.match(cmd('/attribute @s minecraft:gravity get').message, /0\.02/);
  assert.match(cmd('/attribute @s gravity base get 100').message, /\b2\b/, 'scale multiplies, short id accepted');
  assert.match(cmd('/attribute p1 minecraft:gravity base set 5').message, /clamped/);
  assert.equal(p.gravity, 1, 'clamped to max like RangedAttribute.sanitizeValue');
  assert.equal(cmd('/attribute @s minecraft:gravity base reset').ok, true);
  assert.equal(p.gravity, 0.08);
  assert.equal(cmd('/attribute @s minecraft:movement_speed base set 1').ok, false);
  assert.equal(cmd('/attribute @a minecraft:gravity base set 0.1').ok, false);
  assert.equal(cmd('/attribute @s minecraft:gravity base set fast').ok, false);
  assert.equal(cmd('/attribute @s minecraft:gravity modifier add x 1 add_value').ok, false);
  assert.equal(p.gravity, 0.08, 'failed commands change nothing');
});
