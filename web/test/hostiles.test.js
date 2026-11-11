// Hostile mobs (NOTES.md §4.12).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { flatSim, run } from './helpers.js';
import { createMob, HOSTILES } from '../src/core/mobs.js';
import { darkEnoughToSpawn, explode, trySpawnHostile } from '../src/core/hostiles.js';
import { makeRng } from '../src/core/noise.js';
import * as B from '../src/core/blocks.js';

function hostSim(time = 18000) {
  const r = flatSim();
  r.sim.dayTime = time;
  r.sim.hostileSpawning = false; // tests place mobs themselves
  for (const m of [...r.sim.mobs.values()]) r.sim.mobs.delete(m.id); // no animals in the way
  return r;
}
const add = (sim, type, x, z, y = 5) => { const m = createMob(type, x, y, z, makeRng(1)); sim.mobs.set(m.id, m); return m; };

test('darkness rule: surface never at noon, ~25% at midnight, caves always', () => {
  const { world } = flatSim();
  const rng = makeRng(2);
  let noon = 0, night = 0, cave = 0;
  for (let i = 0; i < 4000; i++) {
    if (darkEnoughToSpawn(world, 3, 5, 3, 6000, rng)) noon++;
    if (darkEnoughToSpawn(world, 3, 5, 3, 18000, rng)) night++;
  }
  world.setBlock(3, 9, 3, B.STONE); // a roof makes it "underground"
  for (let i = 0; i < 1000; i++) if (darkEnoughToSpawn(world, 3, 5, 3, 6000, rng)) cave++;
  assert.equal(noon, 0);
  assert.ok(night > 600 && night < 1500, `night ${night}/4000 (expected ~25%)`);
  assert.equal(cave, 1000, 'covered spots are always dark enough');
});

test('natural spawning happens at night and keeps 24 blocks away', () => {
  const { sim, p } = hostSim(18000);
  const rng = makeRng(3);
  let spawned = 0;
  for (let i = 0; i < 400; i++) if (trySpawnHostile(sim, p, rng)) spawned++;
  assert.ok(spawned > 3, `spawned ${spawned}`);
  for (const m of sim.mobs.values()) assert.ok(Math.hypot(m.x - p.x, m.z - p.z) >= 23.5);
  const day = hostSim(6000);
  let dayCount = 0;
  for (let i = 0; i < 400; i++) if (trySpawnHostile(day.sim, day.p, rng)) dayCount++;
  assert.equal(dayCount, 0, 'no surface spawns by day on open flat land');
});

test('zombie chases and hits for 3 every 20 ticks, with knockback', () => {
  const { sim, p } = hostSim();
  add(sim, 'zombie', p.x + 6, p.z);
  const events = run(sim, 'p1', {}, 80);
  const hits = events.filter((e) => e.type === 'hurt' && e.cause === 'zombie');
  assert.ok(hits.length >= 2, `hits ${hits.length}`);
  assert.ok(hits.every((h) => h.amount === 3));
  assert.ok(p.health <= 20 - 6 + 2, 'took damage (some healing allowed)');
});

test('skeleton shoots arrows that hurt the player', () => {
  const { sim, p } = hostSim();
  add(sim, 'skeleton', p.x + 9, p.z);
  const events = run(sim, 'p1', {}, 120);
  assert.ok(events.some((e) => e.type === 'bowShot'), 'shot');
  assert.ok(events.some((e) => e.type === 'hurt' && e.cause === 'arrow'), 'an arrow hit');
});

test('creeper hisses, explodes after the 30-tick fuse, breaks blocks and hurts', () => {
  const { sim, p, world } = hostSim();
  add(sim, 'creeper', p.x + 2, p.z);
  const events = run(sim, 'p1', {}, 45);
  const hiss = events.findIndex((e) => e.type === 'hiss');
  const boom = events.findIndex((e) => e.type === 'explosion');
  assert.ok(hiss >= 0 && boom > hiss, 'hiss then explosion');
  assert.ok(events.some((e) => e.type === 'hurt' && e.cause === 'explosion' && e.amount >= 10));
  let holes = 0;
  for (let x = -3; x <= 6; x++) for (let z = -4; z <= 4; z++) if (world.getBlock(x, 4, z) === B.AIR) holes++;
  assert.ok(holes > 5, `crater blocks ${holes}`);
});

test('creeper defuses when you get more than 7 blocks away', () => {
  const { sim, p } = hostSim();
  const c = add(sim, 'creeper', p.x + 2, p.z);
  run(sim, 'p1', {}, 10);
  assert.ok(c.swell > 0, 'started swelling');
  sim.teleportPlayer(p, p.x - 12, 5, p.z);
  run(sim, 'p1', {}, 30);
  assert.equal(c.swell, 0, 'fuse wound down');
  assert.ok(sim.mobs.has(c.id), 'did not explode');
});

test('players kill mobs: an axe (9) takes 3 hits on a zombie, respecting the hurt cooldown', () => {
  const { sim, p } = hostSim(6000); // daytime: but give the zombie a roof so it doesn't burn
  const z = add(sim, 'zombie', p.x, p.z - 1.5);
  sim.world.setBlock(Math.floor(z.x), 8, Math.floor(z.z), B.STONE);
  z.attackCooldown = 1e9; // keep it from hitting back for this test
  const look = { yaw: 0, pitch: -0.2, slot: 2 }; // axe
  let deaths = 0;
  for (let i = 0; i < 6 && sim.mobs.has(z.id); i++) {
    const ev = run(sim, 'p1', { ...look, attack: true }, 1).concat(run(sim, 'p1', look, 11));
    deaths += ev.filter((e) => e.type === 'mobDeath').length;
    z.x = p.x; z.z = p.z - 1.5; z.vx = z.vz = 0;
  }
  assert.equal(deaths, 1);
  assert.equal(z.health <= 0, true);
});

test('zombies burn in daylight under open sky', () => {
  const { sim, p } = hostSim(6000);
  const z = add(sim, 'zombie', p.x + 20, p.z);
  run(sim, 'p1', {}, 100);
  assert.ok(z.health < HOSTILES.zombie.health, `health ${z.health}`);
});

test('/summon places a mob in front of the player', () => {
  const { sim, p } = hostSim();
  assert.equal(sim.runCommand('p1', '/summon creeper').ok, true);
  assert.equal(sim.runCommand('p1', '/summon minecraft:zombie ~5 ~ ~').ok, true);
  assert.equal(sim.runCommand('p1', '/summon dragon').ok, false);
  const types = [...sim.mobs.values()].map((m) => m.type).sort();
  assert.deepEqual(types, ['creeper', 'zombie']);
  assert.ok([...sim.mobs.values()].some((m) => m.type === 'zombie' && Math.abs(m.x - (p.x + 5)) < 1e-9));
});
