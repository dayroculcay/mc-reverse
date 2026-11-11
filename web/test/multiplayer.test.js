// End-to-end multiplayer protocol test: a real host (tools/server.mjs) on a
// random port and two WebSocket clients speaking the same messages as the
// browser's RemoteSim (src/client/net.js). NOTES.md §5.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startServer, PROTOCOL_VERSION } from '../tools/server.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Minimal test client: joins, records messages, sends ticks. */
async function client(port, name, origin = `http://127.0.0.1:${port}`) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers: { origin } });
  const c = { ws, states: [], chats: [], results: [], welcome: null, closed: false, tp: 0 };
  ws.addEventListener('close', () => { c.closed = true; });
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data);
    if (m.type === 'welcome') { c.welcome = m; c.tp = m.you.teleportId; c.pos = { x: m.you.x, y: m.you.y, z: m.you.z }; }
    else if (m.type === 'state') {
      c.states.push(m);
      for (const ev of m.events) if (ev.type === 'teleport') { c.tp = ev.id; c.pos = { x: ev.x, y: ev.y, z: ev.z }; }
    } else if (m.type === 'chat') c.chats.push(m);
    else if (m.type === 'commandResult') c.results.push(m);
  });
  await new Promise((ok, fail) => { ws.addEventListener('open', ok); ws.addEventListener('error', fail); });
  ws.send(JSON.stringify({ type: 'hello', version: PROTOCOL_VERSION, name }));
  for (let i = 0; i < 100 && !c.welcome && !c.closed; i++) await sleep(20);
  c.send = (m) => ws.send(JSON.stringify(m));
  c.tick = (extra = {}) => c.send({ type: 'tick', tp: c.tp, ...c.pos, yaw: 0, pitch: 0, onGround: true, input: {}, ...extra });
  c.last = () => c.states.at(-1);
  return c;
}

test('two clients share one world through the host', async (t) => {
  const saveDir = await mkdtemp(join(tmpdir(), 'voxel-mp-'));
  const host = await startServer({ port: 0, seed: 777, saveDir, quiet: true, fresh: true });
  t.after(async () => {
    await host.stop();
    await rm(saveDir, { recursive: true, force: true });
  });
  const port = host.port;

  await t.test('a page from another origin cannot connect', async () => {
    const evil = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers: { origin: 'http://evil.example' } });
    const outcome = await new Promise((ok) => {
      evil.addEventListener('open', () => ok('open'));
      evil.addEventListener('error', () => ok('rejected'));
    });
    assert.equal(outcome, 'rejected');
  });

  const a = await client(port, 'alice');
  const b = await client(port, 'bob');
  assert.ok(a.welcome && b.welcome, 'both welcomed');
  assert.equal(a.welcome.seed, 777);
  assert.notEqual(a.welcome.id, b.welcome.id);
  assert.notEqual(a.welcome.you.color, b.welcome.you.color, 'different colours');

  await t.test('each client sees the other move', async () => {
    for (let i = 1; i <= 10; i++) {
      a.pos = { ...a.pos, x: a.welcome.you.x + i * 0.2 };
      a.tick();
      b.tick();
      await sleep(55);
    }
    await sleep(100);
    const alice = b.last().players.find((p) => p.id === a.welcome.id);
    assert.ok(Math.abs(alice.x - (a.welcome.you.x + 2)) < 1e-6, `bob sees alice at x=${alice.x}`);
    assert.ok(alice.walkAnimSpeed > 0.3, 'walking animation state is shared');
  });

  await t.test('a block broken by one player reaches the other', async () => {
    const before = b.states.length;
    const input = { attack: true, pitch: -Math.PI / 2, yaw: 0, slot: 1 }; // shovel straight down
    for (let i = 0; i < 12; i++) { a.tick({ input }); b.tick(); await sleep(55); }
    a.tick({ input: {} });
    await sleep(150);
    const events = b.states.slice(before).flatMap((s) => s.events);
    assert.ok(events.some((e) => e.type === 'blockChanged' && e.id === 0), 'bob got the block change');
    assert.ok(events.some((e) => e.type === 'blockBroken' && e.playerId === a.welcome.id), 'bob got the break event (sound/particles)');
  });

  await t.test('chat is broadcast; commands answer only the sender', async () => {
    a.send({ type: 'chat', text: 'hello bob' });
    a.send({ type: 'command', req: 7, line: '/time set night' });
    await sleep(200);
    assert.ok(b.chats.some((m) => m.from === 'alice' && m.text === 'hello bob'));
    assert.deepEqual(a.results.at(-1), { type: 'commandResult', req: 7, ok: true, message: 'Set the time to 13000' });
    assert.equal(b.results.length, 0);
    assert.ok(b.last().dayTime >= 13000 && b.last().dayTime < 13100, 'time change seen by everyone');
  });

  await t.test('/tp sends a teleport that must be confirmed', async () => {
    b.send({ type: 'command', req: 1, line: '/tp ~ ~20 ~' });
    await sleep(150);
    const target = b.pos.y;
    b.tick({ tp: b.tp - 1, y: 5 }); // stale report from before the teleport
    await sleep(120);
    const bob = a.last().players.find((p) => p.id === b.welcome.id);
    assert.equal(bob.y, target, 'stale report ignored');
    b.tick();
    await sleep(120);
  });

  await t.test('a plant broken by one player disappears for the other', async () => {
    const { DANDELION } = await import('../src/core/blocks.js');
    const before = b.states.length;
    const [x, y, z] = [Math.floor(a.pos.x), Math.floor(a.pos.y), Math.floor(a.pos.z)];
    host.sim.world.setBlock(x, y, z, DANDELION); // at alice's feet; she looks straight down at it
    await sleep(100);
    const input = { attack: true, pitch: -Math.PI / 2 + 0.01, yaw: 0, slot: 4 };
    a.tick({ input }); await sleep(60); a.tick({ input: {} }); await sleep(150);
    const events = b.states.slice(before).flatMap((s) => s.events);
    assert.ok(events.some((e) => e.type === 'blockChanged' && e.id === 0 && e.old === DANDELION), 'bob saw the dandelion vanish');
  });

  await t.test('pigs are part of the shared state', async () => {
    assert.ok(Array.isArray(b.last().mobs));
    const ids = (c) => c.last().mobs.map((m) => m.id).sort().join(',');
    assert.equal(ids(a), ids(b), 'both clients see the same animals');
    for (const m of b.last().mobs) assert.ok(['pig', 'cow', 'sheep', 'chicken', 'zombie', 'skeleton', 'spider', 'creeper'].includes(m.type), m.type);
  });

  await t.test('a zombie hit reaches its victim as hurt + knockback, only for that player', async () => {
    const { createMob } = await import('../src/core/mobs.js');
    const alice = host.sim.players.get(a.welcome.id);
    const z = createMob('zombie', alice.x + 1, alice.y, alice.z, Math.random);
    host.sim.mobs.set(z.id, z);
    const aBefore = a.states.length, bBefore = b.states.length;
    for (let i = 0; i < 6; i++) { a.tick(); b.tick(); await sleep(55); }
    const aEvents = a.states.slice(aBefore).flatMap((s) => [...s.events, ...(s.you.health < 20 ? [{ type: 'lowHealth' }] : [])]);
    const bEvents = b.states.slice(bBefore).flatMap((s) => s.events);
    assert.ok(aEvents.some((e) => e.type === 'knockback' && e.playerId === a.welcome.id), 'alice got her knockback');
    assert.ok(aEvents.some((e) => e.type === 'hurt' && e.amount === 3), 'zombie hit for 3');
    assert.ok(!bEvents.some((e) => e.type === 'knockback'), 'bob did not get alice\'s knockback');
    assert.ok(b.last().mobs.some((m) => m.type === 'zombie'), 'bob sees the zombie');
    host.sim.mobs.delete(z.id);
  });

  await t.test('/weather rain from one player makes it rain for everyone', async () => {
    a.send({ type: 'command', req: 31, line: '/weather rain' });
    for (let i = 0; i < 4; i++) { a.tick(); b.tick(); await sleep(55); }
    assert.equal(b.last().weather.raining, true);
    assert.ok(b.last().weather.rainLevel > 0, 'rain level ramping up for bob');
    a.send({ type: 'command', req: 32, line: '/weather clear' });
    await sleep(120);
    assert.equal(b.last().weather.raining, false);
  });

  await t.test('private state (inventory, health) only goes to its owner', async () => {
    const s = b.last();
    assert.ok(Array.isArray(s.you.inventory) && s.you.health > 0);
    for (const p of s.players) assert.equal(p.inventory, undefined);
  });

  await t.test('a player is saved by name and restored on rejoin', async () => {
    a.pos = { ...a.pos, x: a.pos.x + 0.1 };
    a.tick();
    await sleep(120);
    const left = a.pos.x;
    a.ws.close();
    await sleep(200);
    assert.ok(b.chats.some((m) => m.from === null && /alice left/.test(m.text)));
    const again = await client(port, 'alice');
    assert.ok(Math.abs(again.welcome.you.x - left) < 1e-6, 'came back where she left');
    again.ws.close();
  });

  b.ws.close();
  await sleep(100);
  await host.save();
  const file = JSON.parse(await readFile(join(saveDir, 'world-777.json'), 'utf8'));
  assert.ok(file.edits.length >= 1 && file.players.alice && file.players.bob, 'world and players saved to disk');
});
