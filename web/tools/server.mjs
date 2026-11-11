// Game host: serves the web page and runs the one authoritative Simulation
// for every connected browser (NOTES.md §5).
//
//   node tools/server.mjs [--lan] [--port 8080] [--seed 12345] [--fresh]
//
// Without --lan it only listens on this computer (127.0.0.1). With --lan it
// listens on all interfaces so other devices on your network can join.
import { createServer } from 'node:http';
import { readFile, stat, writeFile, mkdir, rename } from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { networkInterfaces } from 'node:os';
import { fileURLToPath } from 'node:url';
import { acceptUpgrade } from './ws.mjs';
import { Simulation } from '../src/core/simulation.js';
import { TICK_MS } from '../src/core/constants.js';
import { createPlayer } from '../src/core/player.js';
import { INVENTORY_SIZE } from '../src/core/inventory.js';
import { itemDef } from '../src/core/items.js';

export const PROTOCOL_VERSION = 1;

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.png': 'image/png',
};
const PALETTE_COUNT = 4;
const SAVE_INTERVAL_MS = 30000;
const NAME_RE = /^[A-Za-z0-9_-]{1,16}$/;

// Fields every client sees about every player.
const PUBLIC_FIELDS = ['id', 'name', 'color', 'x', 'y', 'z', 'yaw', 'pitch', 'crouching', 'flying', 'sprinting', 'onGround',
  'swinging', 'swingTime', 'walkAnimPos', 'walkAnimSpeed', 'dead', 'mode', 'mining', 'slot'];
// Extra fields only the owner sees.
const PRIVATE_FIELDS = ['inventory', 'cursor', 'health', 'food', 'saturation', 'exhaustion', 'hurtTime', 'lastHurt',
  'gravity', 'useTicks', 'mode', 'spawn', 'teleportId', 'dead'];
// What is saved per player name.
const SAVED_FIELDS = ['x', 'y', 'z', 'yaw', 'pitch', 'inventory', 'health', 'food', 'saturation', 'mode', 'gravity', 'spawn', 'slot'];

const pick = (obj, keys) => Object.fromEntries(keys.map((k) => [k, obj[k]]));
const finite = (v, d = 0) => (Number.isFinite(v) ? v : d);
const validInventory = (inv) => Array.isArray(inv) && inv.length === INVENTORY_SIZE
  && inv.every((s) => s === null || (itemDef(s?.item) && Number.isInteger(s.count) && s.count > 0));

function parseArgs(argv) {
  const args = { lan: false, port: 8080, seed: 12345, fresh: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--lan') args.lan = true;
    else if (a === '--fresh') args.fresh = true;
    else if (a === '--port') args.port = Number(argv[++i]);
    else if (a === '--seed') args.seed = Number(argv[++i]);
  }
  return args;
}

export async function startServer({ port = 8080, lan = false, seed = 12345, fresh = false, root, saveDir, quiet = false } = {}) {
  root = resolve(root ?? fileURLToPath(new URL('..', import.meta.url)));
  saveDir = saveDir ?? join(root, 'saves');
  const savePath = join(saveDir, `world-${seed}.json`);
  const log = (...a) => quiet || console.log(...a);

  // ---- world + saved players ------------------------------------------------
  const sim = new Simulation({ seed, loadRadius: 6, chunksPerTick: 6 });
  let saved = { players: {} };
  if (!fresh && existsSync(savePath)) {
    try {
      saved = JSON.parse(readFileSync(savePath, 'utf8'));
      if (Array.isArray(saved.edits)) sim.world.importEdits(saved.edits);
      if (Number.isFinite(saved.dayTime)) sim.dayTime = saved.dayTime;
      if (saved.weather && Number.isFinite(saved.weather.rainLevel)) Object.assign(sim.weather, saved.weather);
      saved.players ??= {};
      log(`Loaded ${savePath} (${saved.edits?.length ?? 0} edits, ${Object.keys(saved.players).length} players)`);
    } catch (err) {
      log(`Could not read ${savePath}: ${err.message}. Starting a new world.`);
      saved = { players: {} };
    }
  }
  const defaultSpawn = sim.findSpawn();

  async function save() {
    for (const p of sim.players.values()) saved.players[p.name] = pick(p, SAVED_FIELDS);
    const data = { version: 1, seed, dayTime: sim.dayTime, weather: sim.weather, edits: sim.world.exportEdits(), players: saved.players };
    await mkdir(saveDir, { recursive: true });
    const tmp = `${savePath}.tmp`;
    await writeFile(tmp, JSON.stringify(data));
    await rename(tmp, savePath); // atomic replace: a crash mid-write can't corrupt the save
  }

  // ---- clients -------------------------------------------------------------
  const clients = new Map(); // id → {conn, player}
  let nextId = 1;
  let colorIndex = 0;
  const broadcast = (msg, except) => {
    const text = JSON.stringify(msg);
    for (const [id, c] of clients) if (id !== except) c.conn.send(text);
  };
  const systemChat = (text) => broadcast({ type: 'chat', from: null, text });

  function joinPlayer(conn, hello) {
    let base = typeof hello.name === 'string' && NAME_RE.test(hello.name) ? hello.name : `Player${Math.floor(Math.random() * 9000 + 1000)}`;
    let name = base;
    for (let n = 2; [...clients.values()].some((c) => c.player.name === name); n++) name = `${base}${n}`;
    const id = `p${nextId++}`;
    const p = createPlayer(id, { ...defaultSpawn });
    p.spawn = { ...defaultSpawn };
    p.name = name;
    p.remote = true;
    p.color = colorIndex++ % PALETTE_COUNT;
    const old = saved.players[name];
    if (old) {
      for (const k of SAVED_FIELDS) if (old[k] !== undefined) p[k] = old[k];
      if (!validInventory(p.inventory)) p.inventory = createPlayer('x').inventory;
      p.prevX = p.x = finite(p.x, defaultSpawn.x);
      p.prevY = p.y = finite(p.y, defaultSpawn.y);
      p.prevZ = p.z = finite(p.z, defaultSpawn.z);
    }
    sim.players.set(id, p);
    sim.inputs.set(id, {});
    sim.loadAround(p, 2, Infinity);
    clients.set(id, { conn, player: p });
    conn.send(JSON.stringify({
      type: 'welcome',
      version: PROTOCOL_VERSION,
      id,
      seed,
      tick: sim.tick,
      dayTime: sim.dayTime,
      edits: sim.world.exportEdits(),
      you: { ...pick(p, PUBLIC_FIELDS), ...pick(p, PRIVATE_FIELDS) },
      players: [...sim.players.values()].filter((o) => o.id !== id).map((o) => pick(o, PUBLIC_FIELDS)),
    }));
    systemChat(`${name} joined the game`);
    log(`+ ${name} (${id}) — ${clients.size} online`);
    return id;
  }

  function leave(id) {
    const c = clients.get(id);
    if (!c) return;
    clients.delete(id);
    saved.players[c.player.name] = pick(c.player, SAVED_FIELDS);
    sim.removePlayer(id);
    broadcast({ type: 'left', id });
    systemChat(`${c.player.name} left the game`);
    log(`- ${c.player.name} (${id}) — ${clients.size} online`);
  }

  function onMessage(id, msg) {
    const c = clients.get(id);
    if (!c || typeof msg !== 'object' || msg === null) return;
    const p = c.player;
    switch (msg.type) {
      case 'tick':
        sim.queueClientTick(id, {
          tp: msg.tp, x: msg.x, y: msg.y, z: msg.z, yaw: msg.yaw, pitch: msg.pitch,
          onGround: msg.onGround, sprinting: msg.sprinting, crouching: msg.crouching, flying: msg.flying,
          horizontalCollision: msg.horizontalCollision, input: typeof msg.input === 'object' ? msg.input : {},
        });
        break;
      case 'command': {
        const line = String(msg.line ?? '').slice(0, 256);
        const result = sim.runCommand(id, line);
        c.conn.send(JSON.stringify({ type: 'commandResult', req: msg.req, ...result }));
        break;
      }
      case 'chat': {
        const text = String(msg.text ?? '').slice(0, 256).trim();
        if (text) broadcast({ type: 'chat', from: p.name, text });
        break;
      }
      case 'inv':
        if (msg.action && typeof msg.action === 'object') sim.inventoryAction(id, msg.action);
        break;
      case 'respawn':
        sim.respawn(id);
        break;
      default:
    }
  }

  // ---- tick loop -----------------------------------------------------------
  let lastSave = Date.now();
  function tick() {
    sim.step();
    const events = sim.drainEvents();
    const items = [...sim.items.values()].map((e) => ({
      id: e.id, item: e.item, count: e.count, x: e.x, y: e.y, z: e.z, age: e.age, bobOffset: e.bobOffset,
    }));
    const players = [...sim.players.values()].map((p) => pick(p, PUBLIC_FIELDS));
    const mobs = [...sim.mobs.values()].map((m) => ({
      id: m.id, type: m.type, x: m.x, y: m.y, z: m.z, yaw: m.yaw, walkAnimPos: m.walkAnimPos, walkAnimSpeed: m.walkAnimSpeed,
      hurtTime: m.hurtTime, swell: m.swell, swingTime: m.swingTime, burning: m.burning,
    }));
    const projectiles = [...sim.projectiles.values()].map((a) => ({ id: a.id, x: a.x, y: a.y, z: a.z, vx: a.vx, vy: a.vy, vz: a.vz }));
    for (const [id, c] of clients) {
      const p = c.player;
      c.conn.send(JSON.stringify({
        type: 'state', tick: sim.tick, dayTime: sim.dayTime, players, items, mobs, projectiles,
        weather: { raining: sim.weather.raining, rainLevel: sim.weather.rainLevel },
        you: pick(p, PRIVATE_FIELDS),
        events: events.filter((e) => (e.type !== 'teleport' && e.type !== 'knockback') || e.playerId === id),
      }));
    }
    if (Date.now() - lastSave > SAVE_INTERVAL_MS) {
      lastSave = Date.now();
      save().catch((err) => log(`Save failed: ${err.message}`));
    }
  }
  // Fixed 20 Hz with drift correction.
  let next = performance.now();
  let timer;
  const loop = () => {
    next += TICK_MS;
    let guard = 0;
    while (performance.now() >= next - TICK_MS && guard++ < 5) {
      tick();
      if (performance.now() < next) break;
      next += TICK_MS;
    }
    timer = setTimeout(loop, Math.max(0, next - performance.now()));
  };
  timer = setTimeout(loop, TICK_MS);

  // ---- HTTP + WebSocket ------------------------------------------------------
  const server = createServer(async (req, res) => {
    try {
      let path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
      if (path.endsWith('/')) path += 'index.html';
      const file = normalize(join(root, path));
      if (file !== root && !file.startsWith(root + sep)) throw Object.assign(new Error('forbidden'), { code: 'EACCES' });
      if (file.startsWith(join(root, 'saves') + sep)) throw Object.assign(new Error('forbidden'), { code: 'EACCES' });
      if (!(await stat(file)).isFile()) throw Object.assign(new Error('not a file'), { code: 'ENOENT' });
      res.writeHead(200, { 'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream', 'Cache-Control': 'no-store' });
      res.end(await readFile(file));
    } catch (err) {
      res.writeHead(err.code === 'EACCES' ? 403 : 404, { 'Content-Type': 'text/plain' });
      res.end(err.code === 'EACCES' ? 'Forbidden' : 'Not found');
    }
  });

  server.on('upgrade', (req, socket) => {
    if (new URL(req.url, 'http://x').pathname !== '/ws') {
      socket.destroy();
      return;
    }
    const conn = acceptUpgrade(req, socket);
    if (!conn) return;
    let id = null;
    conn.on('message', (text) => {
      let msg;
      try {
        msg = JSON.parse(text);
      } catch {
        return;
      }
      if (id === null) {
        if (msg?.type !== 'hello' || msg.version !== PROTOCOL_VERSION) {
          conn.send(JSON.stringify({ type: 'error', message: 'Version mismatch: reload the page' }));
          conn.close();
          return;
        }
        id = joinPlayer(conn, msg);
      } else onMessage(id, msg);
    });
    conn.on('close', () => id && leave(id));
  });

  const host = lan ? '0.0.0.0' : '127.0.0.1';
  await new Promise((ok, fail) => {
    server.once('error', fail);
    server.listen(port, host, ok);
  });
  const actualPort = server.address().port;

  log(`Voxel Sandbox host running (seed ${seed}).`);
  log(`  On this computer: http://localhost:${actualPort}/`);
  if (lan) {
    for (const list of Object.values(networkInterfaces())) {
      for (const a of list ?? []) if (a.family === 'IPv4' && !a.internal) log(`  On your network:  http://${a.address}:${actualPort}/`);
    }
  } else log('  (Only this computer can join. Use "npm run lan" to let other devices on your network join.)');

  async function stop() {
    clearTimeout(timer);
    for (const c of clients.values()) c.conn.close();
    await save().catch(() => {});
    await new Promise((ok) => server.close(ok));
  }
  return { sim, server, port: actualPort, stop, save, clients };
}

// Run directly.
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = parseArgs(process.argv.slice(2));
  const host = await startServer(args);
  const shutdown = async () => {
    console.log('\nSaving world…');
    await host.stop();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
