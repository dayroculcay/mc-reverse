// Pigs (NOTES.md §4.9): spawn on grass, wander, never walk off a cliff.
// Behaviour follows MC's WaterAvoidingRandomStrollGoal / RandomStrollGoal /
// LandRandomPos and Mob.getMaxFallDistance; stats from Pig.createAttributes.
import { PHYS, CHUNK_SIZE, WORLD_HEIGHT } from './constants.js';
import { blockDef, GRASS, WATER, AIR } from './blocks.js';
import { collideBox, boxIsFree } from './player.js';

// Farm animals (NOTES.md §4.11): size from EntityTypes, health and speed from
// each animal's createAttributes, spawn weight from BiomeDefaultFeatures.farmAnimals.
export const ANIMALS = Object.freeze({
  sheep: { width: 0.9, height: 1.3, speed: 0.23, health: 8, weight: 12 },
  pig: { width: 0.9, height: 0.9, speed: 0.25, health: 10, weight: 10 },
  chicken: { width: 0.4, height: 0.7, speed: 0.25, health: 4, weight: 10, slowFall: 0.6 }, // Chicken.aiStep
  cow: { width: 0.9, height: 1.4, speed: 0.2, health: 10, weight: 8 }, // AbstractCow
});
const TOTAL_WEIGHT = Object.values(ANIMALS).reduce((n, a) => n + a.weight, 0);

// Hostile mobs (§4.12): size from EntityTypes; health 20 and damage 2 are the
// Monster attribute defaults unless the mob overrides them; follow range 16 (Mob) or 35 (Zombie).
export const HOSTILES = Object.freeze({
  zombie: { width: 0.6, height: 1.95, speed: 0.23, health: 20, damage: 3, follow: 35, burns: true, hostile: true },
  skeleton: { width: 0.6, height: 1.99, speed: 0.25, health: 20, follow: 16, burns: true, hostile: true },
  spider: { width: 1.4, height: 0.9, speed: 0.3, health: 16, damage: 2, follow: 16, dayNeutral: true, hostile: true },
  creeper: { width: 0.6, height: 1.7, speed: 0.25, health: 20, follow: 16, fuse: 30, radius: 3, hostile: true },
});
export const mobStats = (type) => ANIMALS[type] ?? HOSTILES[type] ?? ANIMALS.pig;

export const PIG = Object.freeze({
  ...ANIMALS.pig,
  strollInterval: 120, // RandomStrollGoal.DEFAULT_INTERVAL: ~1 new walk per 120 ticks
  strollRange: 15, // LandRandomPos.getPos(mob, 15, 7)
  strollVertical: 7,
  maxFall: 3, // Mob.getMaxFallDistance with no target (safe fall distance)
  chunkChance: 0.14, // demo choice: share of new chunks that get a group
  groupSize: 4, // farmAnimals: groups of 4
  cap: 40, // demo choice: at most this many animals loaded
});

/** Weighted pick of an animal type (MC WeightedList of SpawnerData). */
export function pickAnimalType(rng) {
  let r = rng() * TOTAL_WEIGHT;
  for (const [type, a] of Object.entries(ANIMALS)) {
    r -= a.weight;
    if (r < 0) return type;
  }
  return 'pig';
}

let nextMobId = 1;

export function createMob(type, x, y, z, rng) {
  return {
    id: nextMobId++, type,
    x, y, z, prevX: x, prevY: y, prevZ: z,
    vx: 0, vy: 0, vz: 0, yaw: rng() * Math.PI * 2, onGround: false,
    target: null, health: mobStats(type).health,
    hurtCooldown: 0, lastHurt: 0, hurtTime: 99, attackCooldown: 0, swell: 0, swingTime: 99,
    walkAnimPos: 0, walkAnimSpeed: 0, prevWalkAnimPos: 0, prevWalkAnimSpeed: 0,
  };
}

export const createPig = (x, y, z, rng) => createMob('pig', x, y, z, rng);

export const mobBox = (m, x = m.x, y = m.y, z = m.z) => box(m, x, y, z);
const box = (m, x = m.x, y = m.y, z = m.z) => {
  const t = mobStats(m.type);
  const h = t.width / 2;
  return { minX: x - h, minY: y, minZ: z - h, maxX: x + h, maxY: y + t.height, maxZ: z + h };
};

const solid = (world, x, y, z) => blockDef(world.getBlock(x, y, z)).solid;

/** Highest standable y (feet) in column (x, z) between y0 - range and y0 + range, or null. */
function standY(world, x, z, y0, range) {
  for (let y = Math.min(WORLD_HEIGHT - 2, Math.floor(y0) + range); y >= Math.max(1, Math.floor(y0) - range); y--) {
    if (solid(world, x, y - 1, z) && !solid(world, x, y, z) && !solid(world, x, y + 1, z)) return y;
  }
  return null;
}

/** Spawn a group of one animal type on grass in a freshly loaded chunk (sometimes). */
export function spawnAnimalsInChunk(world, chunk, rng, mobs) {
  if (mobs.size >= PIG.cap || rng() >= PIG.chunkChance) return [];
  const out = [];
  const type = pickAnimalType(rng);
  const count = Math.min(PIG.groupSize, PIG.cap - mobs.size);
  for (let n = 0; n < count * 4 && out.length < count; n++) {
    const lx = 1 + Math.floor(rng() * (CHUNK_SIZE - 2)), lz = 1 + Math.floor(rng() * (CHUNK_SIZE - 2));
    let y = WORLD_HEIGHT - 2;
    while (y > 1 && !blockDef(chunk.get(lx, y, lz)).solid && chunk.get(lx, y, lz) !== WATER) y--;
    // Animals spawn on grass with room above (MC Animal.checkAnimalSpawnRules → grass tag).
    if (chunk.get(lx, y, lz) !== GRASS || blockDef(chunk.get(lx, y + 1, lz)).solid || blockDef(chunk.get(lx, y + 2, lz)).solid) continue;
    const pig = createMob(type, chunk.cx * CHUNK_SIZE + lx + 0.5, y + 1, chunk.cz * CHUNK_SIZE + lz + 0.5, rng);
    mobs.set(pig.id, pig);
    out.push(pig);
  }
  return out;
}

export const spawnPigsInChunk = spawnAnimalsInChunk;

/** WaterAvoidingRandomStrollGoal: a land spot within 15 blocks / 7 up-down, preferring grass. */
function pickStrollTarget(world, m, rng) {
  let fallback = null;
  for (let i = 0; i < 10; i++) {
    const x = Math.floor(m.x) + Math.floor(rng() * (2 * PIG.strollRange + 1)) - PIG.strollRange;
    const z = Math.floor(m.z) + Math.floor(rng() * (2 * PIG.strollRange + 1)) - PIG.strollRange;
    if (!world.isLoadedAt(x, z)) continue;
    const y = standY(world, x, z, m.y, PIG.strollVertical);
    if (y === null || world.getBlock(x, y, z) === WATER || world.getBlock(x, y - 1, z) === WATER) continue;
    const t = { x: x + 0.5, y, z: z + 0.5 };
    if (world.getBlock(x, y - 1, z) === GRASS) return t; // Animal.getWalkTargetValue favours grass
    fallback ??= t;
  }
  return fallback;
}

/** Would stepping to (x, z) mean a drop bigger than maxFall, or into water? */
function unsafeAhead(world, x, y, z) {
  const bx = Math.floor(x), bz = Math.floor(z), by = Math.floor(y + 0.01);
  for (let d = 0; d <= PIG.maxFall + 1; d++) {
    const id = world.getBlock(bx, by - 1 - d, bz);
    if (id === WATER) return true;
    if (blockDef(id).solid) return d > PIG.maxFall;
  }
  return true;
}

/** One tick of pig AI and physics. */
export function tickMob(world, m, rng) {
  m.prevX = m.x; m.prevY = m.y; m.prevZ = m.z;
  m.prevWalkAnimPos = m.walkAnimPos;
  m.prevWalkAnimSpeed = m.walkAnimSpeed;

  m.swingTime = (m.swingTime ?? 99) + 1;
  if (!mobStats(m.type).hostile) {
    if (m.hurtCooldown > 0) m.hurtCooldown--;
    m.hurtTime = (m.hurtTime ?? 99) + 1;
  }
  // RandomStrollGoal: on average once per interval, choose somewhere to walk (not while chasing).
  if (!m.target && !m.chasing && rng() * PIG.strollInterval < 1) m.target = pickStrollTarget(world, m, rng);

  let forward = 0;
  if (m.target) {
    const dx = m.target.x - m.x, dz = m.target.z - m.z;
    const dist = Math.hypot(dx, dz);
    if (dist < 0.6) { if (!m.chasing) m.target = null; }
    else {
      // Turn toward the target, at most 90° per tick (MC MoveControl.rotlerp).
      const want = Math.atan2(-dx, -dz);
      let diff = ((want - m.yaw + Math.PI) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2) - Math.PI;
      diff = Math.max(-Math.PI / 2, Math.min(Math.PI / 2, diff));
      m.yaw += diff;
      // Cliff and water check one step ahead: give up rather than fall.
      const ax = m.x - Math.sin(m.yaw) * 0.75, az = m.z - Math.cos(m.yaw) * 0.75;
      if (m.onGround && unsafeAhead(world, ax, m.y, az)) m.target = null;
      else forward = 1;
    }
  }

  // Movement like a player (same drag/gravity), mob speed 0.25 as acceleration scale.
  const friction = m.onGround ? blockDef(world.getBlock(Math.floor(m.x), Math.floor(m.y - 0.5), Math.floor(m.z))).friction : 1;
  if (forward) {
    const speed = mobStats(m.type).speed;
    const accel = m.onGround ? speed * speed : 0.02 * speed;
    m.vx += -Math.sin(m.yaw) * accel;
    m.vz += -Math.cos(m.yaw) * accel;
  }
  if (!boxIsFree(world, box(m))) m.y = Math.floor(m.y) + 1; // pushed out if a block was placed on it
  const want = { x: m.vx, y: m.vy, z: m.vz };
  const got = collideBox(world, box(m), want.x, want.y, want.z);
  m.x += got.x; m.y += got.y; m.z += got.z;
  const hitH = got.x !== want.x || got.z !== want.z;
  m.onGround = want.y < 0 && got.y !== want.y;
  if (got.x !== want.x) m.vx = 0;
  if (got.y !== want.y) m.vy = 0;
  if (got.z !== want.z) m.vz = 0;
  // Hop up one-block steps on the way (MC JumpControl when the path climbs).
  if (hitH && m.onGround && forward && !unsafeAhead(world, m.x - Math.sin(m.yaw) * 0.75, m.y + 1, m.z - Math.cos(m.yaw) * 0.75)) m.vy = PHYS.jumpVelocity;
  m.vy = (m.vy - PHYS.gravity) * PHYS.verticalDrag;
  // Chickens flutter: falling speed x0.6 every tick (MC Chicken.aiStep).
  const slowFall = mobStats(m.type).slowFall;
  if (slowFall && !m.onGround && m.vy < 0) m.vy *= slowFall;
  m.vx *= friction * PHYS.horizontalDrag;
  m.vz *= friction * PHYS.horizontalDrag;

  // Walk animation (same as players: WalkAnimationState).
  const d = Math.hypot(m.x - m.prevX, m.z - m.prevZ);
  m.walkAnimSpeed += (Math.min(d * 4, 1) - m.walkAnimSpeed) * 0.4;
  m.walkAnimPos += m.walkAnimSpeed;
  return m.y > -64;
}
