// Networked play (NOTES.md §5). RemoteSim looks like a Simulation to the
// renderer, HUD, chat and inventory screen, but the host owns the world:
//   - Your own player's physics run here every tick (so movement feels
//     instant), and the result plus your input is sent to the host.
//   - Everything else (other players, items, block changes, your inventory,
//     health, time) comes from the host's state messages.
//   - Host teleports (/tp, respawn, a rejected move) snap you there; the next
//     report carries the teleport id to confirm it.
import { Simulation } from '../core/simulation.js';
import { createPlayer, emptyInput, stepPlayer } from '../core/player.js';
import { applyInventoryAction } from '../core/inventoryActions.js';

export const PROTOCOL_VERSION = 1;

// Your own movement sounds are played from local physics; skip the host's copies.
const OWN_MOVEMENT_EVENTS = new Set(['step', 'jump', 'land', 'flyStart', 'flyStop']);
// Host-owned fields copied onto your local player.
const OWN_FROM_HOST = ['inventory', 'cursor', 'health', 'food', 'saturation', 'exhaustion', 'hurtTime', 'lastHurt',
  'gravity', 'useTicks', 'mode', 'spawn', 'dead'];
const PUBLIC_FROM_HOST = ['mining', 'swinging', 'swingTime'];

/** Open the socket and wait for the welcome. Rejects if the host isn't there. */
export function connect(url, name, timeoutMs = 2000) {
  return new Promise((resolve, reject) => {
    let ws;
    try {
      ws = new WebSocket(url);
    } catch (err) {
      reject(err);
      return;
    }
    const timer = setTimeout(() => {
      ws.close();
      reject(new Error('timeout'));
    }, timeoutMs);
    ws.addEventListener('open', () => ws.send(JSON.stringify({ type: 'hello', version: PROTOCOL_VERSION, name })));
    ws.addEventListener('error', () => {
      clearTimeout(timer);
      reject(new Error('connection failed'));
    });
    const onFirst = (e) => {
      const msg = JSON.parse(e.data);
      if (msg.type === 'welcome') {
        clearTimeout(timer);
        ws.removeEventListener('message', onFirst);
        resolve({ ws, welcome: msg });
      } else if (msg.type === 'error') {
        clearTimeout(timer);
        reject(new Error(msg.message));
      }
    };
    ws.addEventListener('message', onFirst);
  });
}

export class RemoteSim extends Simulation {
  constructor(ws, welcome, { loadRadius = 8 } = {}) {
    super({ seed: welcome.seed, loadRadius, chunksPerTick: 3 });
    this.networked = true;
    this.ws = ws;
    this.selfId = welcome.id;
    this.tick = welcome.tick;
    this.dayTime = welcome.dayTime;
    this.world.importEdits(welcome.edits);
    this.ackTeleport = welcome.you.teleportId;
    this.pending = new Map();
    this.reqId = 0;
    this.latestState = null;
    this.netEvents = [];
    this.onChat = null; // (from, text) => void
    this.onDisconnect = null;
    this.connected = true;

    const you = welcome.you;
    const p = createPlayer(you.id, { x: you.x, y: you.y, z: you.z, mode: you.mode });
    Object.assign(p, you);
    p.prevX = p.x; p.prevY = p.y; p.prevZ = p.z;
    this.players.set(p.id, p);
    this.inputs.set(p.id, emptyInput());
    for (const o of welcome.players) this.upsertRemote(o);
    this.loadAround(p, 1, Infinity);

    ws.addEventListener('message', (e) => this.onMessage(JSON.parse(e.data)));
    ws.addEventListener('close', () => {
      this.connected = false;
      this.onDisconnect?.();
    });
  }

  get self() {
    return this.players.get(this.selfId);
  }

  send(msg) {
    if (this.ws.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(msg));
  }

  upsertRemote(o) {
    let p = this.players.get(o.id);
    if (!p) {
      p = createPlayer(o.id, { x: o.x, y: o.y, z: o.z });
      Object.assign(p, o);
      p.prevX = p.x; p.prevY = p.y; p.prevZ = p.z;
      p.prevWalkAnimPos = p.walkAnimPos; p.prevWalkAnimSpeed = p.walkAnimSpeed;
      this.players.set(o.id, p);
      return;
    }
    p.prevX = p.x; p.prevY = p.y; p.prevZ = p.z;
    p.prevWalkAnimPos = p.walkAnimPos; p.prevWalkAnimSpeed = p.walkAnimSpeed;
    Object.assign(p, o);
  }

  onMessage(msg) {
    switch (msg.type) {
      case 'state':
        this.latestState = msg;
        for (const e of msg.events) {
          // Keep the local world in step immediately so local physics sees new blocks.
          if (e.type === 'blockChanged') {
            if (!this.world.setBlock(e.x, e.y, e.z, e.id, { remote: true })) this.world.importEdits([[e.x, e.y, e.z, e.id]]);
            continue; // the world's own listener already queued a blockChanged event
          }
          if (e.type === 'teleport' && e.playerId === this.selfId) {
            const p = this.self;
            p.x = p.prevX = e.x; p.y = p.prevY = e.y; p.z = p.prevZ = e.z;
            p.vx = p.vy = p.vz = 0;
            p.fallDistance = 0;
            this.ackTeleport = e.id;
            continue;
          }
          if (e.type === 'knockback') {
            if (e.playerId === this.selfId) {
              const p = this.self;
              p.vx = p.vx / 2 + e.vx; p.vz = p.vz / 2 + e.vz; p.vy = Math.min(0.4, p.vy / 2 + e.vy);
            }
            continue;
          }
          if (e.playerId === this.selfId && OWN_MOVEMENT_EVENTS.has(e.type)) continue;
          this.netEvents.push(e);
        }
        break;
      case 'commandResult': {
        const resolve = this.pending.get(msg.req);
        this.pending.delete(msg.req);
        resolve?.({ ok: msg.ok, message: msg.message });
        break;
      }
      case 'chat':
        this.onChat?.(msg.from, msg.text);
        break;
      case 'left':
        if (msg.id !== this.selfId) this.players.delete(msg.id);
        break;
      default:
    }
  }

  /** Apply the newest host state (once per local tick, so interpolation stays smooth). */
  applyState() {
    const s = this.latestState;
    if (!s) return;
    this.latestState = null;
    this.dayTime = s.dayTime;
    if (s.weather) Object.assign(this.weather, s.weather);
    const seen = new Set([this.selfId]);
    for (const o of s.players) {
      seen.add(o.id);
      if (o.id === this.selfId) {
        const p = this.self;
        for (const k of PUBLIC_FROM_HOST) p[k] = o[k];
        p.color = o.color;
        p.name = o.name;
      } else this.upsertRemote(o);
    }
    for (const id of [...this.players.keys()]) if (!seen.has(id)) this.players.delete(id);
    const p = this.self;
    for (const k of OWN_FROM_HOST) if (s.you[k] !== undefined) p[k] = s.you[k];
    const oldMobs = this.mobs;
    this.mobs = new Map();
    for (const m of s.mobs ?? []) {
      const prev = oldMobs.get(m.id);
      this.mobs.set(m.id, {
        ...m, prevX: prev?.x ?? m.x, prevY: prev?.y ?? m.y, prevZ: prev?.z ?? m.z,
        prevWalkAnimPos: prev?.walkAnimPos ?? m.walkAnimPos, prevWalkAnimSpeed: prev?.walkAnimSpeed ?? m.walkAnimSpeed,
      });
    }
    const oldArrows = this.projectiles;
    this.projectiles = new Map();
    for (const a of s.projectiles ?? []) {
      const prev = oldArrows.get(a.id);
      this.projectiles.set(a.id, { ...a, prevX: prev?.x ?? a.x, prevY: prev?.y ?? a.y, prevZ: prev?.z ?? a.z });
    }
    const old = this.items;
    this.items = new Map();
    for (const e of s.items) {
      const prev = old.get(e.id);
      this.items.set(e.id, { ...e, prevX: prev?.x ?? e.x, prevY: prev?.y ?? e.y, prevZ: prev?.z ?? e.z });
    }
  }

  /** One local tick: apply host state, run our own physics, report to the host. */
  step() {
    this.tick++;
    this.dayTime++;
    this.applyState();
    const p = this.self;
    this.loadAround(p, 1, Infinity);
    this.loadAround(p, this.loadRadius, this.chunksPerTick);
    if (this.tick % 40 === 0) this.unloadFar();
    if (!this.areaReady(p) || p.dead) {
      p.prevX = p.x; p.prevY = p.y; p.prevZ = p.z;
      return;
    }
    const input = this.inputs.get(p.id) ?? emptyInput();
    const local = [];
    stepPlayer(this.world, p, input, local);
    for (const e of local) if (OWN_MOVEMENT_EVENTS.has(e.type)) this.events.push(e);
    this.send({
      type: 'tick', tp: this.ackTeleport,
      x: p.x, y: p.y, z: p.z, yaw: p.yaw, pitch: p.pitch,
      onGround: p.onGround, sprinting: p.sprinting, crouching: p.crouching, flying: p.flying,
      horizontalCollision: p.horizontalCollision, input,
    });
  }

  drainEvents() {
    const out = this.events.concat(this.netEvents);
    this.events = [];
    this.netEvents = [];
    return out;
  }

  // ---- requests to the host --------------------------------------------------

  runCommand(id, line) {
    const req = ++this.reqId;
    this.send({ type: 'command', req, line });
    return new Promise((resolve) => {
      this.pending.set(req, resolve);
      setTimeout(() => {
        if (this.pending.delete(req)) resolve({ ok: false, message: 'No reply from the host' });
      }, 5000);
    });
  }

  sendChat(text) {
    this.send({ type: 'chat', text });
  }

  inventoryAction(id, action) {
    // Predict locally (inventory and cursor only) so the screen responds at once;
    // the host's next state message has the final word.
    applyInventoryAction(this.self, action, new Map(), Math.random, []);
    this.send({ type: 'inv', action });
    return true;
  }

  respawn() {
    this.send({ type: 'respawn' });
  }

  setMode(id, mode) {
    this.runCommand(id, `/gamemode ${mode}`);
  }

  kill(id) {
    this.runCommand(id, '/kill');
  }
}
