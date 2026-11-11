// The well in multiplayer: same blocks for everyone, and edits to it sync (NOTES.md §4.14).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startServer, PROTOCOL_VERSION } from '../tools/server.mjs';
import { SANDSTONE, WATER } from '../src/core/blocks.js';
import { World } from '../src/core/world.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const WELL = { x: 197, z: 281, roofY: 54 }; // nearest well to spawn on seed 12345

async function join2(port, name) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers: { origin: `http://127.0.0.1:${port}` } });
  const c = { ws, states: [], tp: 0 };
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data);
    if (m.type === 'welcome') { c.welcome = m; c.tp = m.you.teleportId; c.pos = { x: m.you.x, y: m.you.y, z: m.you.z }; }
    if (m.type === 'state') {
      c.states.push(m);
      for (const ev of m.events) if (ev.type === 'teleport') { c.tp = ev.id; c.pos = { x: ev.x, y: ev.y, z: ev.z }; }
    }
  });
  await new Promise((ok) => ws.addEventListener('open', ok));
  ws.send(JSON.stringify({ type: 'hello', version: PROTOCOL_VERSION, name }));
  for (let i = 0; i < 100 && !c.welcome; i++) await sleep(20);
  c.send = (m) => ws.send(JSON.stringify(m));
  c.tick = (input = {}) => c.send({ type: 'tick', tp: c.tp, ...c.pos, yaw: 0, pitch: 0, onGround: true, input });
  return c;
}

test('both players get the same well, and mining it syncs', async (t) => {
  // Every client generates terrain locally from the seed: the well must come out identical.
  const a = new World({ seed: 12345 }).loadChunk(Math.floor(WELL.x / 16), Math.floor(WELL.z / 16));
  const b = new World({ seed: 12345 }).loadChunk(Math.floor(WELL.x / 16), Math.floor(WELL.z / 16));
  assert.deepEqual(a.blocks, b.blocks);
  assert.equal(a.get(WELL.x & 15, WELL.roofY, WELL.z & 15), SANDSTONE, 'roof');
  assert.equal(a.get(WELL.x & 15, WELL.roofY - 4, WELL.z & 15), WATER, 'water');

  const saveDir = await mkdtemp(join(tmpdir(), 'voxel-well-'));
  const host = await startServer({ port: 0, seed: 12345, saveDir, quiet: true, fresh: true });
  t.after(async () => { await host.stop(); await rm(saveDir, { recursive: true, force: true }); });
  const alice = await join2(host.port, 'alice');
  const bob = await join2(host.port, 'bob');
  alice.send({ type: 'command', req: 1, line: `/tp ${WELL.x} ${WELL.roofY + 1} ${WELL.z}` });
  for (let i = 0; i < 40; i++) { alice.tick(); bob.tick(); await sleep(30); } // chunks load around alice on the host
  const before = bob.states.length;
  const input = { attack: true, pitch: -Math.PI / 2 + 0.01, yaw: 0, slot: 0 }; // pickaxe straight down at the roof
  for (let i = 0; i < 14; i++) { alice.tick(input); bob.tick(); await sleep(55); }
  await sleep(150);
  const events = bob.states.slice(before).flatMap((s) => s.events);
  assert.ok(events.some((e) => e.type === 'blockChanged' && e.old === SANDSTONE && e.id === 0 && e.x === WELL.x && e.z === WELL.z),
    'bob saw alice mine the well roof');
  alice.ws.close(); bob.ws.close();
});
