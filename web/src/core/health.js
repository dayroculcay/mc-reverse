// Health, hunger, fall damage, eating and death (NOTES.md §4.5).
// Constants from MC Attributes (MAX_HEALTH, SAFE_FALL_DISTANCE,
// FALL_DAMAGE_MULTIPLIER), LivingEntity (hurt cooldown), FoodData and
// FoodConstants. Difficulty is fixed at "normal". Creative players are
// invulnerable and never get hungry.
import { itemDef } from './items.js';
import { createItemEntity } from './itemEntity.js';
import { INVENTORY_SIZE } from './inventory.js';

export const HEALTH = Object.freeze({
  max: 20, // Attributes.MAX_HEALTH
  safeFall: 3, // Attributes.SAFE_FALL_DISTANCE
  fallMultiplier: 1, // Attributes.FALL_DAMAGE_MULTIPLIER
  hurtCooldown: 20, // LivingEntity damageCooldownTime after a hit
  hurtGrace: 10, // while cooldown > 10, only damage above the last hit counts
});

export const FOOD = Object.freeze({
  max: 20,
  startSaturation: 5,
  exhaustionPerPoint: 4, // FoodConstants.EXHAUSTION_DROP
  maxExhaustion: 40,
  healCost: 6, // EXHAUSTION_HEAL
  sprintPerMeter: 0.1, // EXHAUSTION_SPRINT
  swimPerMeter: 0.01, // EXHAUSTION_SWIM
  jump: 0.05, // EXHAUSTION_JUMP
  sprintJump: 0.2, // EXHAUSTION_SPRINT_JUMP
  mine: 0.005, // EXHAUSTION_MINE
  regenFood: 18, // heal slowly at food >= 18 ...
  slowRegenTicks: 80, // ... every 80 ticks
  fastRegenTicks: 10, // saturated (food 20 + saturation) heal every 10 ticks
  starveTicks: 80,
  eatTicks: 32, // Consumable.DEFAULT_CONSUME_SECONDS 1.6 s
  useSlowdown: 0.2, // UseEffects.DEFAULT speedMultiplier
});

export const DEATH_DROP_PICKUP_DELAY = 40;

/** Health/food fields added to every player (see player.js createPlayer). */
export function healthState() {
  return {
    health: HEALTH.max,
    food: FOOD.max,
    saturation: FOOD.startSaturation,
    exhaustion: 0,
    foodTimer: 0,
    hurtCooldown: 0,
    lastHurt: 0,
    hurtTime: 0, // ticks since the last hit, for the red flash / tilt (renderer)
    dead: false,
    useTicks: 0, // > 0 while eating
  };
}

const vulnerable = (p) => p.mode === 'survival' && !p.dead;

/** MC LivingEntity.hurtServer cooldown rules. Returns damage actually taken. */
export function hurt(p, amount, cause, events) {
  if (!vulnerable(p) || amount <= 0) return 0;
  let dealt;
  if (p.hurtCooldown > HEALTH.hurtGrace) {
    if (amount <= p.lastHurt) return 0;
    dealt = amount - p.lastHurt;
    p.lastHurt = amount;
  } else {
    dealt = amount;
    p.lastHurt = amount;
    p.hurtCooldown = HEALTH.hurtCooldown;
    p.hurtTime = 0;
  }
  p.health = Math.max(0, p.health - dealt);
  events.push({ type: 'hurt', playerId: p.id, amount: dealt, cause, x: p.x, y: p.y, z: p.z });
  return dealt;
}

/** MC LivingEntity.calculateFallDamage. */
export const fallDamage = (fallDistance) =>
  Math.max(0, Math.floor((fallDistance + 1e-6 - HEALTH.safeFall) * HEALTH.fallMultiplier));

export function addExhaustion(p, amount) {
  if (p.mode !== 'survival') return;
  p.exhaustion = Math.min(p.exhaustion + amount, FOOD.maxExhaustion);
}

function heal(p, amount) {
  p.health = Math.min(HEALTH.max, p.health + amount);
}

/** MC FoodData.tick (normal difficulty, natural regeneration on). */
function tickFood(p, events) {
  if (p.exhaustion > FOOD.exhaustionPerPoint) {
    p.exhaustion -= FOOD.exhaustionPerPoint;
    if (p.saturation > 0) p.saturation = Math.max(p.saturation - 1, 0);
    else p.food = Math.max(p.food - 1, 0);
  }
  const hurtNow = p.health < HEALTH.max;
  if (p.saturation > 0 && hurtNow && p.food >= FOOD.max) {
    if (++p.foodTimer >= FOOD.fastRegenTicks) {
      const spent = Math.min(p.saturation, FOOD.healCost);
      heal(p, spent / FOOD.healCost);
      addExhaustion(p, spent);
      p.foodTimer = 0;
    }
  } else if (p.food >= FOOD.regenFood && hurtNow) {
    if (++p.foodTimer >= FOOD.slowRegenTicks) {
      heal(p, 1);
      addExhaustion(p, FOOD.healCost);
      p.foodTimer = 0;
    }
  } else if (p.food <= 0) {
    if (++p.foodTimer >= FOOD.starveTicks) {
      if (p.health > 1) hurt(p, 1, 'starve', events); // normal difficulty stops at half a heart
      p.foodTimer = 0;
    }
  } else {
    p.foodTimer = 0;
  }
}

/** Eat the held food item (MC FoodData.eat: food += nutrition, saturation += n*mod*2). */
function finishEating(p, events) {
  const slot = p.inventory[p.slot];
  const food = itemDef(slot?.item)?.food;
  if (!food) return;
  p.food = Math.min(FOOD.max, p.food + food.nutrition);
  p.saturation = Math.min(p.food, p.saturation + food.nutrition * food.saturationModifier * 2);
  slot.count--;
  if (slot.count <= 0) p.inventory[p.slot] = null;
  events.push({ type: 'ate', playerId: p.id, item: slot.item, x: p.x, y: p.y, z: p.z });
}

/** True if the held item is food and the player can eat it now (MC Player.canEat). */
export function canEatHeld(p) {
  const food = itemDef(p.inventory[p.slot]?.item)?.food;
  return Boolean(food) && !p.dead && (p.mode === 'creative' || p.food < FOOD.max);
}

/**
 * Per-tick bookkeeping after movement: fall damage from landing events,
 * exhaustion from movement/jumps/mining, eating, food, death.
 * `moved` is the horizontal distance moved this tick.
 */
export function tickHealth(p, input, tickEvents, events, items, rng) {
  if (p.dead) return;
  if (p.hurtCooldown > 0) p.hurtCooldown--;
  p.hurtTime++;

  for (const e of tickEvents) {
    if (e.playerId !== p.id) continue;
    if (e.type === 'land') hurt(p, fallDamage(e.fallDistance), 'fall', events);
    else if (e.type === 'jump') addExhaustion(p, p.sprinting ? FOOD.sprintJump : FOOD.jump);
    else if (e.type === 'blockBroken') addExhaustion(p, FOOD.mine);
  }
  const moved = Math.hypot(p.x - p.prevX, p.z - p.prevZ);
  if (p.inWater) addExhaustion(p, moved * FOOD.swimPerMeter);
  else if (p.sprinting) addExhaustion(p, moved * FOOD.sprintPerMeter);

  // Eating: hold use with food for 32 ticks.
  if (input.use && canEatHeld(p)) {
    p.useTicks++;
    if (p.useTicks % 4 === 0 && p.useTicks < FOOD.eatTicks) events.push({ type: 'eating', playerId: p.id, x: p.x, y: p.y, z: p.z });
    if (p.useTicks >= FOOD.eatTicks) {
      finishEating(p, events);
      p.useTicks = 0;
    }
  } else {
    p.useTicks = 0;
  }

  if (p.mode === 'survival') tickFood(p, events);
  else {
    p.health = HEALTH.max;
    p.food = FOOD.max;
  }

  if (p.health <= 0) die(p, events, items, rng);
}

/** Death: drop the whole inventory (MC Inventory.dropAll, keepInventory off). */
export function die(p, events, items, rng = Math.random) {
  p.dead = true;
  p.health = 0;
  p.useTicks = 0;
  p.flying = false;
  const stacks = [...p.inventory, p.cursor];
  p.cursor = null;
  for (let i = 0; i < stacks.length; i++) {
    const s = stacks[i];
    if (!s) continue;
    const a = rng() * Math.PI * 2, sp = rng() * 0.2;
    const e = createItemEntity({
      item: s.item, count: s.count, rng,
      x: p.x, y: p.y + 1.3, z: p.z,
      vx: Math.cos(a) * sp, vy: 0.2, vz: Math.sin(a) * sp, // demo values: scatter in a ring
      pickupDelay: DEATH_DROP_PICKUP_DELAY,
    });
    items.set(e.id, e);
    if (i < INVENTORY_SIZE) p.inventory[i] = null;
  }
  events.push({ type: 'death', playerId: p.id, x: p.x, y: p.y, z: p.z });
}

/** Bring a dead player back at their spawn point with full health and food. */
export function respawnPlayer(p) {
  Object.assign(p, healthState());
  p.x = p.prevX = p.spawn.x;
  p.y = p.prevY = p.spawn.y;
  p.z = p.prevZ = p.spawn.z;
  p.vx = p.vy = p.vz = 0;
  p.fallDistance = 0;
  p.mining.active = false;
}
