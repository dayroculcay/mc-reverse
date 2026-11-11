// The authoritative game simulation: a World plus a set of players, advanced
// in fixed 20 Hz ticks. No DOM, no Three.js — the renderer reads state from
// here and feeds input in. For local multiplayer later, one Simulation can run
// on the host and receive each player's input via setInput().
import { SEA_LEVEL } from './constants.js';
import { World } from './world.js';
import { createPlayer, emptyInput, stepPlayer } from './player.js';
import { updateInteraction } from './interaction.js';
import { toChunkCoord } from './chunk.js';
import { GRASS, SAND } from './blocks.js';
import { TIME_MARKERS } from './daytime.js';
import { runCommand } from './commands.js';
import { popResource, tickItem, mergeItems, pickUpItems } from './itemEntity.js';
import { tickHealth, respawnPlayer, die } from './health.js';
import { applyInventoryAction } from './inventoryActions.js';
import { applyClientMove } from './serverMove.js';
import { spawnAnimalsInChunk, tickMob, mobStats } from './mobs.js';
import { thinkHostile, tickProjectiles, tickHostileSpawning, playerAttack } from './hostiles.js';
import { swingArm } from './player.js';
import { createWeather, tickWeather } from './weather.js';

export class Simulation {
  constructor({ seed = 12345, generator, loadRadius = 6, chunksPerTick = 2 } = {}) {
    this.world = new World({ seed, generator });
    this.players = new Map();
    this.inputs = new Map();
    this.tick = 0;
    this.dayTime = TIME_MARKERS.day; // ticks; see daytime.js
    this.loadRadius = loadRadius;
    this.chunksPerTick = chunksPerTick;
    this.events = []; // events produced since the last drainEvents()
    this.items = new Map(); // dropped item entities by id (itemEntity.js)
    this.mobs = new Map(); // animals and hostiles by id (mobs.js / hostiles.js); simulated only where authoritative
    this.projectiles = new Map(); // arrows (hostiles.js)
    this.weather = createWeather(this.world.rng); // weather.js
    this.world.on((e) => this.events.push(e));
  }

  /** Find a dry, grassy column near the origin (MC: SpawnTargetPoint). */
  findSpawn() {
    const gen = this.world.generator;
    for (let r = 0; r < 64; r++) {
      for (let i = -r; i <= r; i++) {
        for (const [x, z] of [[i * 8, -r * 8], [i * 8, r * 8], [-r * 8, i * 8], [r * 8, i * 8]]) {
          const top = gen.columnTop(x, z);
          if (top.y > SEA_LEVEL && (top.block === GRASS || top.block === SAND)) {
            return { x: x + 0.5, y: top.y + 1, z: z + 0.5 };
          }
        }
      }
    }
    return { x: 0.5, y: 100, z: 0.5 };
  }

  addPlayer(id, opts = {}) {
    const spawn = opts.spawn ?? this.findSpawn();
    const p = createPlayer(id, { ...spawn, mode: opts.mode });
    this.players.set(id, p);
    this.inputs.set(id, emptyInput());
    // Make sure the ground under the new player exists before the first tick.
    this.loadAround(p, 1, Infinity);
    return p;
  }

  removePlayer(id) {
    this.players.delete(id);
    this.inputs.delete(id);
  }

  /** Run a /command for a player. Returns {ok, message}. */
  runCommand(id, line) {
    const p = this.players.get(id);
    if (!p) return { ok: false, message: `No player ${id}` };
    return runCommand(this, p, line);
  }

  /** Apply an inventory-screen action (see inventoryActions.js). */
  inventoryAction(id, action) {
    const p = this.players.get(id);
    if (!p) return false;
    return applyInventoryAction(p, action, this.items, this.world.rng, this.events);
  }

  /** Respawn a dead player (the death screen's button). */
  respawn(id) {
    const p = this.players.get(id);
    if (!p?.dead) return;
    respawnPlayer(p);
    this.teleportPlayer(p, p.spawn.x, p.spawn.y, p.spawn.z);
  }

  /**
   * Move a player from the host side (/tp, respawn, a rejected move). Bumps
   * teleportId and emits an event so a networked client snaps to it
   * (MC ClientboundPlayerPositionPacket + ServerboundAcceptTeleportationPacket).
   */
  teleportPlayer(p, x, y, z) {
    p.x = p.prevX = x;
    p.y = p.prevY = y;
    p.z = p.prevZ = z;
    p.vx = p.vy = p.vz = 0;
    p.fallDistance = 0;
    p.teleportId++;
    this.events.push({ type: 'teleport', playerId: p.id, id: p.teleportId, x, y, z });
  }

  /**
   * Queue a networked client's tick: its movement report plus the input it
   * used, processed in order on the next step() (players with p.remote).
   */
  queueClientTick(id, msg) {
    const p = this.players.get(id);
    if (!p) return;
    (p.moveQueue ??= []).push(msg);
    if (p.moveQueue.length > 20) p.moveQueue.splice(0, p.moveQueue.length - 20); // a stalled client can't flood us
  }

  /** Kill a player immediately (/kill). */
  kill(id) {
    const p = this.players.get(id);
    if (p && !p.dead) die(p, this.events, this.items, this.world.rng);
  }

  setMode(id, mode) {
    const p = this.players.get(id);
    if (!p) return;
    p.mode = mode;
    if (mode !== 'creative') p.flying = false; // only creative may fly
  }

  /** Latest input for a player; it is reused every tick until replaced. */
  setInput(id, input) {
    this.inputs.set(id, { ...emptyInput(), ...input });
  }

  /** Load up to `budget` missing chunks within `radius` of p, nearest first. */
  loadAround(p, radius, budget) {
    const pcx = toChunkCoord(p.x), pcz = toChunkCoord(p.z);
    const missing = [];
    for (let dx = -radius; dx <= radius; dx++) {
      for (let dz = -radius; dz <= radius; dz++) {
        if (dx * dx + dz * dz > radius * radius + 1) continue;
        if (!this.world.isChunkLoaded(pcx + dx, pcz + dz)) missing.push([dx * dx + dz * dz, pcx + dx, pcz + dz]);
      }
    }
    missing.sort((a, b) => a[0] - b[0]);
    let loaded = 0;
    for (const [, cx, cz] of missing) {
      if (loaded >= budget) break;
      const chunk = this.world.loadChunk(cx, cz);
      if (!this.networked && this.spawnMobs !== false) spawnAnimalsInChunk(this.world, chunk, this.world.rng, this.mobs);
      loaded++;
    }
    return loaded;
  }

  /** Unload chunks far from every player. Edits are kept in world.edits. */
  unloadFar() {
    const keep = this.loadRadius + 2;
    for (const chunk of [...this.world.chunks.values()]) {
      let near = false;
      for (const p of this.players.values()) {
        const dx = chunk.cx - toChunkCoord(p.x), dz = chunk.cz - toChunkCoord(p.z);
        if (Math.abs(dx) <= keep && Math.abs(dz) <= keep) {
          near = true;
          break;
        }
      }
      if (!near) this.world.unloadChunk(chunk.cx, chunk.cz);
    }
  }

  /** Players only simulate once the chunks around them exist (MC freezes them too). */
  areaReady(p) {
    for (const [dx, dz] of [[0, 0], [-2, -2], [2, -2], [-2, 2], [2, 2]]) {
      if (!this.world.isLoadedAt(Math.floor(p.x + dx), Math.floor(p.z + dz))) return false;
    }
    return true;
  }

  /** Advance the whole simulation by one tick. */
  step() {
    this.tick++;
    this.dayTime++;
    tickWeather(this.weather, this.world.rng);
    let budget = this.chunksPerTick;
    for (const p of this.players.values()) budget -= this.loadAround(p, 1, Infinity);
    for (const p of this.players.values()) {
      if (budget <= 0) break;
      budget -= this.loadAround(p, this.loadRadius, budget);
    }
    if (this.tick % 40 === 0) this.unloadFar();

    const all = [...this.players.values()];
    for (const p of all) {
      const input = this.inputs.get(p.id) ?? emptyInput();
      if (!this.areaReady(p)) {
        p.prevX = p.x; p.prevY = p.y; p.prevZ = p.z;
        continue;
      }
      if (p.dead) {
        p.prevX = p.x; p.prevY = p.y; p.prevZ = p.z;
        continue; // waiting for respawn()
      }
      const start = this.events.length;
      if (p.remote) {
        this.stepRemotePlayer(p, all, start);
        continue;
      }
      stepPlayer(this.world, p, input, this.events);
      this.interact(p, input, all);
      tickHealth(p, input, this.events.slice(start), this.events, this.items, this.world.rng);
      p.lastInput = input;
    }

    // Dropped items: physics, merging, despawning, then pickup.
    for (const item of [...this.items.values()]) {
      if (!this.world.isLoadedAt(Math.floor(item.x), Math.floor(item.z))) continue; // frozen in unloaded chunks
      if (!tickItem(this.world, item)) this.items.delete(item.id);
    }
    mergeItems(this.items, this.tick);
    if (this.hostileSpawning !== false) tickHostileSpawning(this, this.world.rng);
    for (const m of [...this.mobs.values()]) {
      if (!this.world.isLoadedAt(Math.floor(m.x), Math.floor(m.z))) continue; // frozen in unloaded chunks
      if (mobStats(m.type).hostile && !thinkHostile(this, m, this.world.rng)) continue;
      if (!this.mobs.has(m.id)) continue;
      if (!tickMob(this.world, m, this.world.rng)) this.mobs.delete(m.id);
    }
    tickProjectiles(this);
    for (const p of all) pickUpItems(this.items, p, this.events);
  }

  /** Breaking/placing for one input, spawning any drops. */
  interact(p, input, all) {
    // A fresh left click hits a mob in reach before any block behind it.
    if (input.attack && !p.lastInput?.attack && !p.dead && playerAttack(this, p)) {
      swingArm(p);
      input = { ...input, attack: false };
    }
    const before = this.events.length;
    updateInteraction(this.world, p, input, p.lastInput, all, this.events);
    for (let i = before; i < this.events.length; i++) {
      const e = this.events[i];
      if (e.type === 'blockBroken') for (const d of e.drops ?? []) this.spawnItem(popResource(e.x, e.y, e.z, d.item, d.count, this.world.rng));
    }
  }

  /** A networked player: apply each queued client tick, then health once. */
  stepRemotePlayer(p, all, start) {
    const queue = p.moveQueue ?? [];
    p.moveQueue = [];
    p.prevX = p.x; p.prevY = p.y; p.prevZ = p.z;
    p.prevWalkAnimPos = p.walkAnimPos;
    p.prevWalkAnimSpeed = p.walkAnimSpeed;
    let input = p.lastInput;
    for (const msg of queue) {
      input = { ...emptyInput(), ...msg.input };
      const result = applyClientMove(this.world, p, msg, this.events);
      if (result.snapBack) this.teleportPlayer(p, p.x, p.y, p.z);
      if (input.slot >= 0 && input.slot < 9) p.slot = input.slot;
      p.yaw = Number.isFinite(input.yaw) ? input.yaw : p.yaw;
      p.pitch = Number.isFinite(input.pitch) ? input.pitch : p.pitch;
      this.interact(p, input, all);
      p.lastInput = input;
    }
    // Keep the arm swing and eating timers running at the host's tick rate.
    if (p.swinging && ++p.swingTime >= 6) { p.swinging = false; p.swingTime = 0; }
    tickHealth(p, input, this.events.slice(start), this.events, this.items, this.world.rng);
  }

  spawnItem(entity) {
    this.items.set(entity.id, entity);
    return entity;
  }

  /** Take and clear the events produced since the last call. */
  drainEvents() {
    const out = this.events;
    this.events = [];
    return out;
  }

  /** Plain-object copy of all players (for debugging or sending over a network). */
  snapshot() {
    return {
      tick: this.tick,
      players: [...this.players.values()].map((p) => structuredClone({ ...p, lastInput: undefined })),
      items: [...this.items.values()].map((e) => ({ ...e })),
    };
  }
}

