// Hostile mobs (NOTES.md §4.12): spawning in darkness, chasing, melee,
// arrows, creeper fuses and explosions, burning in daylight, despawning, and
// players hitting mobs. Numbers from the decompiled 26.3 code; looks are original.
import { CHUNK_SIZE, WORLD_HEIGHT, REACH } from './constants.js';
import { blockDef, AIR, WATER, BEDROCK } from './blocks.js';
import { blockDrops } from './loot.js';
import { createMob, mobStats, mobBox } from './mobs.js';
import { skyLightFactor } from './daytime.js';
import { hurt } from './health.js';
import { eyeHeight, lookVector, playerAABB } from './player.js';
import { raycast } from './raycast.js';
import { popResource } from './itemEntity.js';
import { itemDef } from './items.js';
import { popUnsupportedPlant } from './interaction.js';

export const SPAWN = Object.freeze({
  weights: { spider: 100, zombie: 95, skeleton: 100, creeper: 100 }, // BiomeDefaultFeatures.monsters
  minDistance: 24, // NaturalSpawner: no spawns closer than 24 blocks to a player
  maxDistance: 44, // demo choice: try within this ring
  cap: 20, // demo choice (MC MobCategory.MONSTER cap is 70 per player area)
  despawnFar: 128, // Mob.checkDespawn: removed instantly beyond 128 blocks
  despawnRandom: 32, // beyond 32 blocks: 1/800 chance per tick
  every: 10, // demo choice: one spawn attempt per player every 10 ticks
});
export const MELEE_COOLDOWN = 20; // MeleeAttackGoal.resetAttackCooldown → adjustedTickDelay(20)
export const ARROW = Object.freeze({ speed: 1.6, gravity: 0.05, drag: 0.99, baseDamage: 2, stuckLife: 100 });
// Player attack damage: fist 1 (Attributes.ATTACK_DAMAGE base); stone-tier tools (Items.STONE_*)
export const ATTACK_DAMAGE = Object.freeze({ hand: 1, pickaxe: 3, shovel: 3.5, axe: 9 });
export const ENTITY_REACH = 3; // Player entity interaction range

let nextProjectileId = 1;

const isDay = (time) => skyLightFactor(time) > 0.5;

/** Is (x, y, z) open to the sky (no opaque block anywhere above)? */
export function skyExposed(world, x, y, z) {
  for (let yy = y; yy < WORLD_HEIGHT; yy++) if (blockDef(world.getBlock(x, yy, z)).opaque) return false;
  return true;
}

/**
 * MC Monster.isDarkEnoughToSpawn: (1) raw sky light (15 under open sky, 0
 * underground) must not exceed random(32); (2) brightness with the night sky
 * darkening must be <= random 0..7 (overworld monsterSpawnLightTest).
 */
export function darkEnoughToSpawn(world, x, y, z, time, rng) {
  const exposed = skyExposed(world, x, y, z);
  const rawSky = exposed ? 15 : 0;
  if (rawSky > Math.floor(rng() * 32)) return false;
  const brightness = exposed ? Math.round(15 * skyLightFactor(time)) : 0; // night ≈ 4, day 15
  return brightness <= Math.floor(rng() * 8);
}

function pickType(rng) {
  const entries = Object.entries(SPAWN.weights);
  let r = rng() * entries.reduce((n, [, w]) => n + w, 0);
  for (const [t, w] of entries) if ((r -= w) < 0) return t;
  return 'zombie';
}

/** One natural-spawn attempt near a player (NaturalSpawner, simplified). */
export function trySpawnHostile(sim, p, rng) {
  const hostiles = [...sim.mobs.values()].filter((m) => mobStats(m.type).hostile).length;
  if (hostiles >= SPAWN.cap) return null;
  const a = rng() * Math.PI * 2;
  const d = SPAWN.minDistance + rng() * (SPAWN.maxDistance - SPAWN.minDistance);
  const x = Math.floor(p.x + Math.cos(a) * d), z = Math.floor(p.z + Math.sin(a) * d);
  if (!sim.world.isLoadedAt(x, z)) return null;
  // A random height in the column: walk down to the first spot with ground and 2 air.
  let y = 2 + Math.floor(rng() * (WORLD_HEIGHT - 4));
  while (y > 1 && !(blockDef(sim.world.getBlock(x, y - 1, z)).solid && !blockDef(sim.world.getBlock(x, y, z)).solid && !blockDef(sim.world.getBlock(x, y + 1, z)).solid)) y--;
  if (y <= 1 || sim.world.getBlock(x, y, z) === WATER) return null;
  for (const q of sim.players.values()) if (Math.hypot(q.x - x, q.y - y, q.z - z) < SPAWN.minDistance) return null;
  if (!darkEnoughToSpawn(sim.world, x, y, z, sim.dayTime, rng)) return null;
  const type = pickType(rng);
  const m = createMob(type, x + 0.5, y, z + 0.5, rng);
  sim.mobs.set(m.id, m);
  return m;
}

/** Knock a player back; networked players get it as an event to apply locally. */
export function knockbackPlayer(sim, p, dx, dz, strength) {
  const len = Math.hypot(dx, dz) || 1;
  const vx = (dx / len) * strength, vz = (dz / len) * strength, vy = 0.4; // LivingEntity.knockback
  if (p.remote) sim.events.push({ type: 'knockback', playerId: p.id, vx, vy, vz });
  else {
    p.vx = p.vx / 2 + vx;
    p.vz = p.vz / 2 + vz;
    p.vy = Math.min(0.4, p.vy / 2 + vy);
  }
}

function nearestTarget(sim, m, range) {
  let best = null, bestD = range;
  for (const p of sim.players.values()) {
    if (p.dead || p.mode !== 'survival') continue;
    const d = Math.hypot(p.x - m.x, p.y - m.y, p.z - m.z);
    if (d < bestD) { best = p; bestD = d; }
  }
  return best;
}

function lineOfSight(world, ax, ay, az, bx, by, bz) {
  const d = Math.hypot(bx - ax, by - ay, bz - az);
  const hit = raycast(world, ax, ay, az, bx - ax, by - ay, bz - az, d, (id) => blockDef(id).opaque);
  return !hit;
}

/** Damage a mob, with a 10-tick grace like players; returns damage dealt. */
export function hurtMob(sim, m, amount, fromX, fromZ, cause) {
  if (m.hurtCooldown > 10 && amount <= m.lastHurt) return 0;
  const dealt = m.hurtCooldown > 10 ? amount - m.lastHurt : amount;
  m.lastHurt = amount;
  if (m.hurtCooldown <= 10) m.hurtCooldown = 20;
  m.hurtTime = 0;
  m.health -= dealt;
  const dx = m.x - fromX, dz = m.z - fromZ, len = Math.hypot(dx, dz) || 1;
  m.vx = m.vx / 2 + (dx / len) * 0.4;
  m.vz = m.vz / 2 + (dz / len) * 0.4;
  m.vy = Math.min(0.4, m.vy / 2 + 0.4);
  sim.events.push({ type: 'mobHurt', id: m.id, mobType: m.type, x: m.x, y: m.y, z: m.z, cause });
  if (m.health <= 0) {
    sim.mobs.delete(m.id);
    sim.events.push({ type: 'mobDeath', id: m.id, mobType: m.type, x: m.x, y: m.y, z: m.z });
  }
  return dealt;
}

/**
 * Player attack: the first mob along the look ray within reach (MC entity
 * interaction range 3), if nearer than the targeted block. Returns true if a mob was hit.
 */
export function playerAttack(sim, p) {
  const eyeY = p.y + eyeHeight(p);
  const d = lookVector(p.yaw, p.pitch);
  const block = raycast(sim.world, p.x, eyeY, p.z, d.x, d.y, d.z, REACH);
  let best = null, bestT = Math.min(ENTITY_REACH, block ? block.distance : Infinity);
  for (const m of sim.mobs.values()) {
    const b = mobBox(m);
    // Ray/box slab test.
    let t0 = 0, t1 = bestT;
    for (const [o, dir, lo, hi] of [[p.x, d.x, b.minX, b.maxX], [eyeY, d.y, b.minY, b.maxY], [p.z, d.z, b.minZ, b.maxZ]]) {
      if (Math.abs(dir) < 1e-9) { if (o < lo || o > hi) { t0 = Infinity; break; } continue; }
      let a = (lo - o) / dir, c = (hi - o) / dir;
      if (a > c) [a, c] = [c, a];
      t0 = Math.max(t0, a); t1 = Math.min(t1, c);
      if (t0 > t1) break;
    }
    if (t0 <= t1 && t0 < bestT) { best = m; bestT = t0; }
  }
  if (!best) return false;
  const tool = itemDef(p.inventory[p.slot]?.item);
  const dmg = tool?.kind === 'tool' ? ATTACK_DAMAGE[tool.toolType] : ATTACK_DAMAGE.hand;
  hurtMob(sim, best, dmg, p.x, p.z, 'player');
  return true;
}

/** Creeper explosion (MC Explosion): break blocks, hurt and push players and mobs. */
export function explode(sim, x, y, z, radius, rng) {
  const world = sim.world;
  const r = radius;
  for (let bx = Math.floor(x - r - 1); bx <= x + r + 1; bx++) {
    for (let by = Math.floor(y - r - 1); by <= y + r + 1; by++) {
      for (let bz = Math.floor(z - r - 1); bz <= z + r + 1; bz++) {
        const id = world.getBlock(bx, by, bz);
        if (id === AIR || id === WATER || id === BEDROCK) continue;
        const dist = Math.hypot(bx + 0.5 - x, by + 0.5 - y, bz + 0.5 - z);
        // Ray strength falls off with distance and harder blocks resist more (simplified).
        const strength = r * (0.7 + rng() * 0.6) - dist - Math.min(blockDef(id).hardness, 3) * 0.3;
        if (strength <= 0) continue;
        if (!world.setBlock(bx, by, bz, AIR, { action: 'explosion' })) continue;
        // Explosion decay: each block drops with probability 1/radius.
        if (rng() < 1 / r) for (const dr of blockDrops(id, rng)) sim.spawnItem(popResource(bx, by, bz, dr.item, dr.count, rng));
        popUnsupportedPlant(world, bx, by + 1, bz, null, sim.events);
      }
    }
  }
  // Damage: impact = 1 - dist / (2r); damage = (impact² + impact) / 2 * 7 * 2r + 1 (exposure taken as 1).
  const hitAll = (cx, cy, cz, apply) => {
    const dist = Math.hypot(cx - x, cy - y, cz - z);
    if (dist >= 2 * r) return;
    const impact = 1 - dist / (2 * r);
    apply(Math.floor((impact * impact + impact) / 2 * 7 * 2 * r + 1), impact);
  };
  for (const p of sim.players.values()) {
    if (p.dead) continue;
    hitAll(p.x, p.y + 0.9, p.z, (dmg, impact) => {
      hurt(p, dmg, 'explosion', sim.events);
      knockbackPlayer(sim, p, p.x - x, p.z - z, impact * 1.2);
    });
  }
  for (const m of [...sim.mobs.values()]) hitAll(m.x, m.y + 0.5, m.z, (dmg) => hurtMob(sim, m, dmg, x, z, 'explosion'));
  sim.events.push({ type: 'explosion', x, y, z, radius: r });
}

function spawnArrow(sim, m, target, rng) {
  const sx = m.x, sy = m.y + 1.5, sz = m.z;
  const tx = target.x, ty = target.y + 1.8 / 3, tz = target.z; // MC aims at getY(0.3333): a third of the body height
  const dx = tx - sx, dz = tz - sz, h = Math.hypot(dx, dz);
  // AbstractSkeleton.performRangedAttack aims a little above the target, by distance * 0.2.
  const dy = ty - sy + h * 0.2;
  const len = Math.hypot(dx, dy, dz) || 1;
  const spread = 0.0075 * 6; // inaccuracy 14 - difficulty(normal 2) * 4 = 6
  const a = {
    id: nextProjectileId++, x: sx, y: sy, z: sz, prevX: sx, prevY: sy, prevZ: sz,
    vx: (dx / len + (rng() - 0.5) * spread) * ARROW.speed,
    vy: (dy / len + (rng() - 0.5) * spread) * ARROW.speed,
    vz: (dz / len + (rng() - 0.5) * spread) * ARROW.speed,
    stuck: 0, owner: m.id,
  };
  sim.projectiles.set(a.id, a);
  sim.events.push({ type: 'bowShot', x: sx, y: sy, z: sz });
}

/** Arrows: gravity 0.05, drag 0.99 (AbstractArrow); damage ceil(speed * 2) on a player. */
export function tickProjectiles(sim) {
  for (const a of [...sim.projectiles.values()]) {
    a.prevX = a.x; a.prevY = a.y; a.prevZ = a.z;
    if (a.stuck) {
      if (++a.stuck > ARROW.stuckLife) sim.projectiles.delete(a.id);
      continue;
    }
    const speed = Math.hypot(a.vx, a.vy, a.vz);
    const hit = raycast(sim.world, a.x, a.y, a.z, a.vx, a.vy, a.vz, speed, (id) => blockDef(id).solid);
    // Players along this tick's path?
    let victim = null;
    for (const p of sim.players.values()) {
      if (p.dead) continue;
      const b = playerAABB(p);
      for (let s = 0; s <= 4; s++) {
        const t = s / 4;
        const px = a.x + a.vx * t, py = a.y + a.vy * t, pz = a.z + a.vz * t;
        if (px > b.minX - 0.1 && px < b.maxX + 0.1 && py > b.minY && py < b.maxY && pz > b.minZ - 0.1 && pz < b.maxZ + 0.1) { victim = p; break; }
      }
      if (victim) break;
    }
    if (victim) {
      hurt(victim, Math.ceil(speed * ARROW.baseDamage), 'arrow', sim.events);
      knockbackPlayer(sim, victim, a.vx, a.vz, 0.3);
      sim.projectiles.delete(a.id);
      continue;
    }
    if (hit) {
      a.x += a.vx * hit.distance / speed; a.y += a.vy * hit.distance / speed; a.z += a.vz * hit.distance / speed;
      a.stuck = 1;
      continue;
    }
    a.x += a.vx; a.y += a.vy; a.z += a.vz;
    a.vx *= ARROW.drag; a.vy = a.vy * ARROW.drag - ARROW.gravity; a.vz *= ARROW.drag;
    if (a.y < -64) sim.projectiles.delete(a.id);
  }
}

/**
 * Hostile "brain" for one tick, run before the shared movement in mobs.js.
 * Sets m.target (where to walk) and handles attacks, fuses, burning, despawning.
 */
export function thinkHostile(sim, m, rng) {
  const s = mobStats(m.type);
  const world = sim.world;
  if (m.hurtCooldown > 0) m.hurtCooldown--;
  m.hurtTime = (m.hurtTime ?? 99) + 1;
  if (m.attackCooldown > 0) m.attackCooldown--;

  // Despawning (Mob.checkDespawn): far from everyone → gone.
  let nearest = Infinity;
  for (const p of sim.players.values()) nearest = Math.min(nearest, Math.hypot(p.x - m.x, p.z - m.z));
  if (nearest > SPAWN.despawnFar || (nearest > SPAWN.despawnRandom && rng() < 1 / 800)) {
    sim.mobs.delete(m.id);
    return false;
  }

  // Burning in daylight under open sky (zombies and skeletons): 1 damage per second.
  const day = isDay(sim.dayTime);
  if (s.burns && day && sim.tick % 20 === 0 && skyExposed(world, Math.floor(m.x), Math.floor(m.y + 1), Math.floor(m.z))) {
    hurtMob(sim, m, 1, m.x, m.z, 'burn');
    if (!sim.mobs.has(m.id)) return false;
    m.burning = true;
  } else if (!day) m.burning = false;

  // Spiders don't pick fights in daylight.
  const target = s.dayNeutral && day ? null : nearestTarget(sim, m, s.follow);
  if (!target) {
    if (m.chasing) { m.target = null; m.chasing = false; }
    if (m.type === 'creeper' && m.swell > 0) m.swell--;
    return true;
  }
  const dx = target.x - m.x, dz = target.z - m.z;
  const dist = Math.hypot(dx, target.y - m.y, dz);
  m.chasing = true;

  if (m.type === 'skeleton') {
    // RangedBowAttackGoal(speed 1.0, interval 20, range 15): close in to ~10 blocks, then shoot.
    m.target = dist > 10 ? { x: target.x, y: target.y, z: target.z } : null;
    m.yaw = Math.atan2(-dx, -dz);
    if (dist <= 15 && m.attackCooldown === 0 && lineOfSight(world, m.x, m.y + 1.5, m.z, target.x, target.y + 1.5, target.z)) {
      spawnArrow(sim, m, target, rng);
      m.attackCooldown = 20;
      m.swingTime = 0;
    }
    return true;
  }

  m.target = { x: target.x, y: target.y, z: target.z };
  if (m.type === 'creeper') {
    // SwellGoal: swell while within 3 blocks (dist² < 9), stop beyond 7 (dist² > 49); 30-tick fuse.
    if (dist < 3) {
      if (m.swell === 0) sim.events.push({ type: 'hiss', id: m.id, x: m.x, y: m.y, z: m.z });
      m.swell++;
      m.target = null; // stands still while swelling
      if (m.swell >= s.fuse) {
        sim.mobs.delete(m.id);
        explode(sim, m.x, m.y + 0.5, m.z, s.radius, rng);
        return false;
      }
    } else if (dist > 7 && m.swell > 0) m.swell--;
    else if (m.swell > 0 && dist >= 3) m.swell = Math.max(0, m.swell - 1);
    return true;
  }

  // Zombie / spider melee: within reach, every 20 ticks.
  const reach = s.width / 2 + 0.3 + 1.0;
  if (Math.hypot(dx, dz) < reach && Math.abs(target.y - m.y) < 1.6 && m.attackCooldown === 0) {
    if (hurt(target, s.damage, m.type, sim.events) > 0) knockbackPlayer(sim, target, dx, dz, 0.4);
    m.attackCooldown = MELEE_COOLDOWN;
    m.swingTime = 0;
  }
  return true;
}

/** Natural spawning, run by the authoritative simulation. */
export function tickHostileSpawning(sim, rng) {
  if (sim.tick % SPAWN.every !== 0) return;
  for (const p of sim.players.values()) if (!p.dead) trySpawnHostile(sim, p, rng);
}

export { CHUNK_SIZE };
