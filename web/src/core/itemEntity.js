// Dropped items lying in the world (NOTES.md §4.3), modelled on MC's
// ItemEntity: 0.25-block box, gravity 0.04, drag 0.98, no bounce on normal blocks,
// pickup delay 10 ticks after a block drop, merging with nearby identical
// stacks, despawn after 6000 ticks.
import { WATER, blockDef } from './blocks.js';
import { maxStack } from './items.js';
import { addItem } from './inventory.js';
import { collideBox, playerAABB, boxIsFree } from './player.js';

export const ITEM = Object.freeze({
  size: 0.25, // EntityTypes ITEM sized(0.25, 0.25)
  gravity: 0.04, // ItemEntity.getDefaultGravity
  drag: 0.98, // Entity.getAirDrag
  waterDrag: 0.99, // setUnderwaterMovement → setFluidMovement(0.99)
  waterLift: 5e-4, // added while vy < 0.06
  blockDropPickupDelay: 10, // setDefaultPickUpDelay
  lifetime: 6000, // ticks (5 minutes)
  mergeRadius: 0.5, // bounding box inflated (0.5, 0, 0.5)
  pickupReachXZ: 1, // player box inflated (1, 0.5, 1)
  pickupReachY: 0.5,
});

let nextId = 1;

export function createItemEntity({ item, count, x, y, z, vx = 0, vy = 0, vz = 0, pickupDelay = 0, rng = Math.random }) {
  return {
    id: nextId++,
    item, count,
    x, y, z, prevX: x, prevY: y, prevZ: z,
    vx, vy, vz,
    onGround: false,
    age: 0,
    pickupDelay,
    bobOffset: rng() * Math.PI * 2, // MC bobOffs, used by the renderer
  };
}

/** Spawn a block's drop at its position (MC Block.popResource). */
export function popResource(bx, by, bz, item, count, rng) {
  const half = ITEM.size / 2;
  const r = (lo, hi) => lo + rng() * (hi - lo);
  return createItemEntity({
    item, count, rng,
    x: bx + 0.5 + r(-0.25, 0.25),
    y: by + 0.5 + r(-0.25, 0.25) - half,
    z: bz + 0.5 + r(-0.25, 0.25),
    vx: rng() * 0.2 - 0.1, vy: 0.2, vz: rng() * 0.2 - 0.1, // ItemEntity constructor
    pickupDelay: ITEM.blockDropPickupDelay,
  });
}

export function itemBox(e, x = e.x, y = e.y, z = e.z) {
  const h = ITEM.size / 2;
  return { minX: x - h, minY: y, minZ: z - h, maxX: x + h, maxY: y + ITEM.size, maxZ: z + h };
}

const overlap = (a, b) =>
  a.maxX > b.minX && a.minX < b.maxX && a.maxY > b.minY && a.minY < b.maxY && a.maxZ > b.minZ && a.minZ < b.maxZ;

/** One tick of item physics. Returns false when the item should be removed. */
export function tickItem(world, e) {
  if (e.pickupDelay > 0) e.pickupDelay--;
  e.prevX = e.x; e.prevY = e.y; e.prevZ = e.z;

  const inWater = world.getBlock(Math.floor(e.x), Math.floor(e.y + 0.1), Math.floor(e.z)) === WATER;
  if (inWater) {
    e.vx *= ITEM.waterDrag;
    e.vz *= ITEM.waterDrag;
    e.vy = e.vy + (e.vy < 0.06 ? ITEM.waterLift : 0);
  } else {
    e.vy -= ITEM.gravity;
  }

  // Stuck inside a block (e.g. one was placed on top of it): pop up out of it,
  // a simple stand-in for MC's moveTowardsClosestSpace.
  if (!boxIsFree(world, itemBox(e))) {
    e.y = Math.floor(e.y) + 1;
    e.vy = 0;
  }

  const want = { x: e.vx, y: e.vy, z: e.vz };
  const got = collideBox(world, itemBox(e), want.x, want.y, want.z);
  e.x += got.x; e.y += got.y; e.z += got.z;
  e.onGround = want.y < 0 && got.y !== want.y;
  if (got.x !== want.x) e.vx = 0;
  if (got.y !== want.y) e.vy = 0;
  if (got.z !== want.z) e.vz = 0;

  const friction = ITEM.drag * (e.onGround ? blockDef(world.getBlock(Math.floor(e.x), Math.floor(e.y - 0.5), Math.floor(e.z))).friction : 1);
  e.vx *= friction;
  e.vy *= ITEM.drag;
  e.vz *= friction;
  // MC also flips any remaining downward speed by -0.5 on the ground, but on
  // ordinary blocks landing already zeroed it (bounciness 0 in
  // Entity.restituteMovementAfterCollisions), so items simply come to rest.

  e.age++;
  return e.age < ITEM.lifetime && e.y > -64;
}

/** Merge item stacks of the same kind that touch (MC mergeWithNeighbours). */
export function mergeItems(items, tick) {
  const list = [...items.values()];
  for (const a of list) {
    if (!items.has(a.id) || a.count >= maxStack(a.item)) continue;
    const moved = Math.floor(a.prevX) !== Math.floor(a.x) || Math.floor(a.prevY) !== Math.floor(a.y) || Math.floor(a.prevZ) !== Math.floor(a.z);
    if (tick % (moved ? 2 : 40) !== 0) continue;
    const box = itemBox(a);
    box.minX -= ITEM.mergeRadius; box.maxX += ITEM.mergeRadius;
    box.minZ -= ITEM.mergeRadius; box.maxZ += ITEM.mergeRadius;
    for (const b of list) {
      if (b === a || !items.has(b.id) || b.item !== a.item || !overlap(box, itemBox(b))) continue;
      // The bigger stack absorbs the smaller one (MC tryToMerge).
      const [into, from] = a.count >= b.count ? [a, b] : [b, a];
      const n = Math.min(maxStack(into.item) - into.count, from.count);
      if (n <= 0) continue;
      into.count += n;
      from.count -= n;
      into.pickupDelay = Math.max(into.pickupDelay, from.pickupDelay);
      into.age = Math.min(into.age, from.age);
      if (from.count <= 0) items.delete(from.id);
      if (!items.has(a.id)) break;
    }
  }
}

/** Let a player pick up touching items (MC Player.aiStep → ItemEntity.playerTouch). */
export function pickUpItems(items, p, events) {
  if (p.dead) return;
  const reach = playerAABB(p);
  reach.minX -= ITEM.pickupReachXZ; reach.maxX += ITEM.pickupReachXZ;
  reach.minZ -= ITEM.pickupReachXZ; reach.maxZ += ITEM.pickupReachXZ;
  reach.minY -= ITEM.pickupReachY; reach.maxY += ITEM.pickupReachY;
  for (const e of items.values()) {
    if (e.pickupDelay > 0 || !overlap(reach, itemBox(e))) continue;
    const left = addItem(p.inventory, e.item, e.count, p.slot);
    const taken = e.count - left;
    if (taken <= 0) continue;
    events.push({ type: 'itemPickup', playerId: p.id, item: e.item, count: taken, x: e.x, y: e.y, z: e.z, entityId: e.id });
    if (left === 0) items.delete(e.id);
    else e.count = left;
  }
}
