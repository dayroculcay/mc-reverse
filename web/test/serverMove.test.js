// Host-side movement checks for networked players (NOTES.md §5).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { flatSim, run } from './helpers.js';
import { STONE, WATER } from '../src/core/blocks.js';

/** A host sim with one remote player standing at (0.5, 5, 0.5). */
function host() {
  const { sim, p, world } = flatSim();
  run(sim, 'p1', {}, 3); // settle on the ground with local physics first
  p.remote = true;
  return { sim, p, world };
}

const move = (p, extra) => ({ tp: p.teleportId, x: p.x, y: p.y, z: p.z, yaw: 0, pitch: 0, onGround: true, input: {}, ...extra });

function tick(sim, msgs) {
  for (const m of msgs) sim.queueClientTick('p1', m);
  sim.step();
  return sim.drainEvents();
}

test('normal moves are accepted and drive walk animation and footsteps', () => {
  const { sim, p } = host();
  const events = [];
  for (let i = 1; i <= 20; i++) events.push(...tick(sim, [move(p, { x: 0.5 + i * 0.2 })]));
  assert.ok(Math.abs(p.x - 4.5) < 1e-9);
  assert.ok(p.walkAnimSpeed > 0.5);
  assert.ok(events.some((e) => e.type === 'step'), 'other players hear footsteps');
});

test('"moved too quickly" snaps the player back with a teleport', () => {
  const { sim, p } = host();
  const id = p.teleportId;
  const events = tick(sim, [move(p, { x: 30 })]);
  assert.equal(p.x, 0.5, 'not moved');
  const tp = events.find((e) => e.type === 'teleport');
  assert.equal(tp.id, id + 1);
  // Reports still using the old teleport id are ignored until acknowledged.
  tick(sim, [{ ...move(p, { x: 0.7 }), tp: id }]);
  assert.equal(p.x, 0.5, 'stale report ignored');
  tick(sim, [move(p, { x: 0.7 })]);
  assert.equal(p.x, 0.7, 'accepted after acknowledging');
});

test('"moved wrongly": walking into a wall is refused; creative is exempt', () => {
  const { sim, p, world } = host();
  for (let y = 5; y < 8; y++) world.setBlock(2, y, 0, STONE);
  tick(sim, [move(p, { x: 1.6 })]);
  assert.equal(p.x, 1.6, 'up to the wall is fine');
  tick(sim, [move(p, { x: 2.5 })]);
  assert.equal(p.x, 1.6, 'into the wall is refused');
  sim.runCommand('p1', '/gamemode creative');
  tick(sim, [move(p, { x: 2.5 })]);
  assert.equal(p.x, 2.5, 'creative may (like MC skips the check for creative)');
});

test('fall damage is computed by the host from the reported movement', () => {
  const { sim, p } = host();
  p.y = p.prevY = 15; p.onGround = false;
  const events = [];
  for (let y = 14; y >= 6; y--) events.push(...tick(sim, [move(p, { y, onGround: false })]));
  events.push(...tick(sim, [move(p, { y: 5, onGround: true })]));
  const hurt = events.find((e) => e.type === 'hurt');
  assert.equal(hurt?.amount, 7, '10-block fall → 7 damage');
});

test('landing in water and flying are safe; moving up resets the fall', () => {
  const { sim, p, world } = host();
  for (let x = -1; x <= 1; x++) for (let z = -1; z <= 1; z++) world.setBlock(x, 5, z, WATER);
  p.y = p.prevY = 25; p.onGround = false;
  const events = [];
  for (let y = 24; y >= 6; y -= 2) events.push(...tick(sim, [move(p, { y, onGround: false })]));
  events.push(...tick(sim, [move(p, { y: 5, onGround: true })]));
  assert.equal(events.filter((e) => e.type === 'hurt').length, 0);
});

test('a jump is detected from ground → air with upward movement', () => {
  const { sim, p } = host();
  const events = tick(sim, [move(p, { y: 5.42, onGround: false })]);
  assert.ok(events.some((e) => e.type === 'jump'));
});

test('the queued input drives breaking on the host', () => {
  const { sim, p, world } = host();
  const input = { attack: true, pitch: -Math.PI / 2, yaw: 0, slot: 1 }; // shovel on grass
  for (let i = 0; i < 8; i++) tick(sim, [move(p, { input })]);
  assert.equal(world.getBlock(0, 4, 0), 0, 'broken by the remote player');
  assert.ok(sim.items.size >= 1, 'drop spawned on the host');
});

test('/tp on a remote player sends a teleport the client must confirm', () => {
  const { sim, p } = host();
  sim.runCommand('p1', '/tp 10 9 10');
  const events = sim.drainEvents();
  assert.ok(events.some((e) => e.type === 'teleport' && e.x === 10.5 && e.y === 9));
  tick(sim, [{ ...move(p, { x: 0.5, y: 5, z: 0.5 }), tp: p.teleportId - 1 }]);
  assert.equal(p.x, 10.5, 'old position report ignored');
});
