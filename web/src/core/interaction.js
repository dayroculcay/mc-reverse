// Breaking and placing blocks (NOTES.md §2).
//
// Merges MC's client logic (MultiPlayerGameMode: progress, 5-tick cooldown)
// with the server checks (ServerPlayerGameMode / BlockItem.place: reach,
// replaceable target, no overlap with any player). The simulation is
// authoritative, so a future multiplayer host simply runs this for every player.
import {
  REACH, BREAK_COOLDOWN_TICKS, PLACE_REPEAT_TICKS, BLOCK_HIT_EVENT_INTERVAL, WORLD_HEIGHT,
} from './constants.js';
import { blockDef, AIR, GRASS, DIRT } from './blocks.js';
import { itemDef } from './items.js';
import { removeFromSlot } from './inventory.js';
import { blockDrops } from './loot.js';
import { canEatHeld } from './health.js';
import { raycast } from './raycast.js';
import { eyeHeight, lookVector, playerAABB, swingArm } from './player.js';

/** Name of the item in the selected hotbar slot, or null. */
export function heldItemName(p) {
  return p.inventory[p.slot]?.item ?? null;
}

export function heldItem(p) {
  return itemDef(heldItemName(p));
}

/** MC Player.hasCorrectToolForDrops. */
export function hasCorrectToolForDrops(p, blockId) {
  const block = blockDef(blockId);
  const item = heldItem(p);
  return !block.requiresTool || (item?.kind === 'tool' && item.toolType === block.tool);
}

/** Progress added per tick of mining (MC BlockBehaviour.getDestroyProgress). */
export function destroyProgressPerTick(p, blockId) {
  const block = blockDef(blockId);
  if (block.hardness < 0) return 0; // unbreakable
  if (block.hardness === 0) return Infinity;
  const item = heldItem(p);
  const effectiveTool = item?.kind === 'tool' && block.tool === item.toolType;
  // MC Player.getDestroySpeed
  let speed = effectiveTool ? item.speed : 1;
  if (p.eyeInWater) speed /= 5;
  if (!p.onGround) speed /= 5;
  return speed / block.hardness / (hasCorrectToolForDrops(p, blockId) ? 30 : 100);
}

export function targetBlock(world, p) {
  const d = lookVector(p.yaw, p.pitch);
  return raycast(world, p.x, p.y + eyeHeight(p), p.z, d.x, d.y, d.z, REACH);
}

function resetMining(p) {
  p.mining.active = false;
  p.mining.progress = 0;
  p.mining.ticks = 0;
}

function breakBlock(world, p, hit, events) {
  if (!world.setBlock(hit.x, hit.y, hit.z, AIR, { playerId: p.id, action: 'break' })) return;
  // Survival + the right tool → loot (MC ServerPlayerGameMode.destroyBlock →
  // Block.playerDestroy). Creative breaks never drop anything.
  const drops = p.mode === 'survival' && hasCorrectToolForDrops(p, hit.block) ? blockDrops(hit.block, world.rng) : [];
  events.push({ type: 'blockBroken', playerId: p.id, x: hit.x, y: hit.y, z: hit.z, block: hit.block, drops });
  popUnsupportedPlant(world, hit.x, hit.y + 1, hit.z, p, events);
}

/** A plant whose ground is gone breaks too (MC BushBlock.canSurvive → updateShape). */
export function popUnsupportedPlant(world, x, y, z, p, events) {
  const id = world.getBlock(x, y, z);
  if (!blockDef(id).plant || canPlantSurvive(world, x, y, z)) return;
  if (!world.setBlock(x, y, z, AIR, { playerId: p?.id, action: 'break' })) return;
  const drops = p?.mode === 'creative' ? [] : blockDrops(id, world.rng);
  events.push({ type: 'blockBroken', playerId: p?.id ?? null, x, y, z, block: id, drops });
}

/** Plants grow on grass or dirt (MC BushBlock.mayPlaceOn: dirt-like blocks). */
export function canPlantSurvive(world, x, y, z) {
  const below = world.getBlock(x, y - 1, z);
  return below === GRASS || below === DIRT;
}

/** MC startDestroyBlock: begin mining a new target (or break it instantly). */
function startMining(world, p, hit, events) {
  if (p.mode === 'creative') {
    breakBlock(world, p, hit, events);
    p.breakDelay = BREAK_COOLDOWN_TICKS;
    resetMining(p);
    return;
  }
  if (destroyProgressPerTick(p, hit.block) >= 1) {
    breakBlock(world, p, hit, events);
    resetMining(p);
    return;
  }
  Object.assign(p.mining, { active: true, x: hit.x, y: hit.y, z: hit.z, progress: 0, ticks: 0 });
  events.push({ type: 'blockHit', playerId: p.id, x: hit.x, y: hit.y, z: hit.z, block: hit.block, face: hit.face });
}

/** MC continueDestroyBlock: called every tick the button stays down. */
function continueMining(world, p, hit, events) {
  if (p.breakDelay > 0) {
    p.breakDelay--;
    return;
  }
  if (p.mode === 'creative') {
    startMining(world, p, hit, events);
    return;
  }
  const m = p.mining;
  if (!(m.active && m.x === hit.x && m.y === hit.y && m.z === hit.z)) {
    startMining(world, p, hit, events);
    return;
  }
  m.progress += destroyProgressPerTick(p, hit.block);
  m.ticks++;
  if (m.ticks % BLOCK_HIT_EVENT_INTERVAL === 0) {
    events.push({ type: 'blockHit', playerId: p.id, x: hit.x, y: hit.y, z: hit.z, block: hit.block, face: hit.face });
  }
  if (m.progress >= 1) {
    breakBlock(world, p, hit, events);
    resetMining(p);
    p.breakDelay = BREAK_COOLDOWN_TICKS;
  }
}

/** MC BlockItem.place + BlockPlaceContext + CollisionGetter.isUnobstructed. */
export function tryPlace(world, p, hit, players, events) {
  const item = heldItem(p);
  if (!hit || item?.kind !== 'block') return false;
  const clickedReplaceable = blockDef(world.getBlock(hit.x, hit.y, hit.z)).replaceable;
  const tx = clickedReplaceable ? hit.x : hit.x + hit.face.x;
  const ty = clickedReplaceable ? hit.y : hit.y + hit.face.y;
  const tz = clickedReplaceable ? hit.z : hit.z + hit.face.z;
  if (ty < 0 || ty >= WORLD_HEIGHT || !world.isLoadedAt(tx, tz)) return false;
  if (!blockDef(world.getBlock(tx, ty, tz)).replaceable) return false;
  const placed = blockDef(item.block);
  if (placed.plant && !canPlantSurvive(world, tx, ty, tz)) return false;
  if (placed.solid) {
    for (const other of players) {
      const b = playerAABB(other);
      const e = 1e-7;
      if (b.maxX > tx + e && b.minX < tx + 1 - e && b.maxY > ty + e && b.minY < ty + 1 - e && b.maxZ > tz + e && b.minZ < tz + 1 - e) {
        return false;
      }
    }
  }
  if (!world.setBlock(tx, ty, tz, item.block, { playerId: p.id, action: 'place' })) return false;
  if (p.mode !== 'creative') removeFromSlot(p.inventory, p.slot, 1); // MC ItemStack.consume (not in creative)
  events.push({ type: 'blockPlaced', playerId: p.id, x: tx, y: ty, z: tz, block: item.block });
  return true;
}

/** Run breaking and placing for one player for one tick. */
export function updateInteraction(world, p, input, prevInput, players, events) {
  const hit = targetBlock(world, p);
  p.target = hit;

  // Breaking (Minecraft.startAttack / continueAttack). A click always swings,
  // even at air; holding the button keeps swinging while mining.
  if (input.attack && !prevInput.attack) swingArm(p);
  else if (input.attack && hit && p.mode !== 'creative') swingArm(p);
  if (input.attack) {
    if (!hit) resetMining(p);
    else if (!prevInput.attack) startMining(world, p, hit, events);
    else continueMining(world, p, hit, events);
  } else {
    resetMining(p);
    p.breakDelay = 0;
  }

  // Placing (Minecraft.startUseItem): instant on click, then every 4 ticks while held.
  if (p.useCooldown > 0) p.useCooldown--;
  // Holding food uses it (eating is handled in health.js) instead of placing.
  if (input.use && (!prevInput.use || p.useCooldown === 0) && !canEatHeld(p) && !heldItem(p)?.food) {
    p.useCooldown = PLACE_REPEAT_TICKS;
    if (tryPlace(world, p, hit, players, events)) {
      p.target = targetBlock(world, p);
      swingArm(p);
    }
  }
}

/** Crack overlay stage 0-9, or -1 when not mining (MC getDestroyStage). */
export function crackStage(p) {
  return p.mining.active && p.mining.progress > 0 ? Math.min(9, Math.floor(p.mining.progress * 10)) : -1;
}
