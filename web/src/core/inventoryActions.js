// Inventory screen actions (NOTES.md §4.6), run by the simulation so a
// multiplayer host can apply them for any player. Rules follow MC
// AbstractContainerMenu.doClick (PICKUP / QUICK_MOVE / clicks outside),
// InventoryMenu.quickMoveStack, AbstractContainerMenu.removed and Player.drop.
//
// Slots: 0-8 hotbar, 9-35 main inventory. p.cursor is the stack "carried"
// by the mouse (null when empty).
import { ITEMS, maxStack } from './items.js';
import { addItem, HOTBAR_SIZE, INVENTORY_SIZE } from './inventory.js';
import { createItemEntity } from './itemEntity.js';
import { eyeHeight, lookVector } from './player.js';

export const THROW = Object.freeze({
  fromEye: 0.3, // spawn at eye height - 0.3
  speed: 0.3, // along the look direction
  pickupDelay: 40,
});

const PRIMARY = 0; // left click
const SECONDARY = 1; // right click

/** Left/right click on an inventory slot (MC ClickType PICKUP). */
function clickSlot(p, i, button) {
  const slot = p.inventory[i];
  const carried = p.cursor;
  if (!carried) {
    if (!slot) return;
    // Take all (left) or half rounded up (right).
    const n = button === PRIMARY ? slot.count : Math.ceil(slot.count / 2);
    p.cursor = { item: slot.item, count: n };
    slot.count -= n;
    if (slot.count <= 0) p.inventory[i] = null;
    return;
  }
  if (!slot) {
    // Place all (left) or one (right).
    const n = button === PRIMARY ? carried.count : 1;
    p.inventory[i] = { item: carried.item, count: n };
    carried.count -= n;
  } else if (slot.item === carried.item) {
    // Same item: add as much as fits (left) or one (right).
    const room = maxStack(slot.item) - slot.count;
    const n = Math.min(room, button === PRIMARY ? carried.count : 1);
    slot.count += n;
    carried.count -= n;
  } else {
    // Different item: swap.
    p.inventory[i] = carried;
    p.cursor = slot;
    return;
  }
  if (carried.count <= 0) p.cursor = null;
}

/** Move stack i into [from, to) — merge into matching stacks first, then empties (MC moveItemStackTo). */
function moveStack(p, i, from, to) {
  const s = p.inventory[i];
  if (!s) return;
  for (let j = from; j < to && s.count > 0; j++) {
    const t = p.inventory[j];
    if (j === i || !t || t.item !== s.item) continue;
    const n = Math.min(maxStack(t.item) - t.count, s.count);
    t.count += n;
    s.count -= n;
  }
  for (let j = from; j < to && s.count > 0; j++) {
    if (j === i || p.inventory[j]) continue;
    p.inventory[j] = { item: s.item, count: s.count };
    s.count = 0;
  }
  if (s.count <= 0) p.inventory[i] = null;
}

/** Shift-click (MC InventoryMenu.quickMoveStack): hotbar ↔ main inventory. */
function quickMove(p, i) {
  if (i < HOTBAR_SIZE) moveStack(p, i, HOTBAR_SIZE, INVENTORY_SIZE);
  else moveStack(p, i, 0, HOTBAR_SIZE);
}

/** Number key while hovering a slot: swap it with that hotbar slot (MC ClickType SWAP). */
function swapWithHotbar(p, i, h) {
  if (h < 0 || h >= HOTBAR_SIZE || i === h) return;
  [p.inventory[i], p.inventory[h]] = [p.inventory[h], p.inventory[i]];
}

/** Throw a stack in front of the player (MC Player.drop). */
export function throwStack(p, stack, items, rng) {
  if (!stack || stack.count <= 0) return;
  const d = lookVector(p.yaw, p.pitch);
  const jitter = () => (rng() - 0.5) * 0.04; // small demo-chosen spread
  const e = createItemEntity({
    item: stack.item, count: stack.count, rng,
    x: p.x, y: p.y + eyeHeight(p) - THROW.fromEye, z: p.z,
    vx: d.x * THROW.speed + jitter(), vy: d.y * THROW.speed + 0.1, vz: d.z * THROW.speed + jitter(),
    pickupDelay: THROW.pickupDelay,
  });
  items.set(e.id, e);
  return e;
}

/**
 * Apply one inventory action for player p. Returns true if anything changed.
 *   {type: 'click', slot, button: 0|1, shift}
 *   {type: 'clickOutside', button}            drop cursor (left: all, right: one)
 *   {type: 'swap', slot, hotbar}              number key over a slot
 *   {type: 'creativeTake', item, button}      creative palette (left: full stack, right: one)
 *   {type: 'creativeTrash'}                   creative: put the cursor stack back in the palette
 *   {type: 'dropHeld', all}                   Q / Ctrl+Q in game
 *   {type: 'close'}                           cursor goes back into the inventory, or is dropped
 */
export function applyInventoryAction(p, a, items, rng, events) {
  if (p.dead) return false;
  switch (a.type) {
    case 'click':
      if (!Number.isInteger(a.slot) || a.slot < 0 || a.slot >= INVENTORY_SIZE) return false;
      if (a.shift && !p.cursor) quickMove(p, a.slot);
      else clickSlot(p, a.slot, a.button === SECONDARY ? SECONDARY : PRIMARY);
      return true;
    case 'clickOutside': {
      if (!p.cursor) return false;
      const n = a.button === SECONDARY ? 1 : p.cursor.count;
      throwStack(p, { item: p.cursor.item, count: n }, items, rng);
      p.cursor.count -= n;
      if (p.cursor.count <= 0) p.cursor = null;
      events.push({ type: 'itemThrown', playerId: p.id, x: p.x, y: p.y, z: p.z });
      return true;
    }
    case 'swap':
      swapWithHotbar(p, a.slot, a.hotbar);
      return true;
    case 'creativeTake': {
      if (p.mode !== 'creative' || !ITEMS[a.item]) return false;
      if (p.cursor && p.cursor.item !== a.item) p.cursor = null; // creative: clicking the palette clears the cursor
      const n = a.button === SECONDARY ? 1 : maxStack(a.item);
      p.cursor = { item: a.item, count: Math.min(maxStack(a.item), (p.cursor?.count ?? 0) + n) };
      return true;
    }
    case 'creativeTrash':
      if (p.mode !== 'creative') return false;
      p.cursor = null;
      return true;
    case 'dropHeld': {
      const s = p.inventory[p.slot];
      if (!s) return false;
      const n = a.all ? s.count : 1;
      throwStack(p, { item: s.item, count: n }, items, rng);
      s.count -= n;
      if (s.count <= 0) p.inventory[p.slot] = null;
      events.push({ type: 'itemThrown', playerId: p.id, x: p.x, y: p.y, z: p.z });
      return true;
    }
    case 'close': {
      if (!p.cursor) return false;
      // MC AbstractContainerMenu.removed → placeItemBackInInventory, else drop.
      const left = addItem(p.inventory, p.cursor.item, p.cursor.count, p.slot);
      if (left > 0) throwStack(p, { item: p.cursor.item, count: left }, items, rng);
      p.cursor = null;
      return true;
    }
    default:
      return false;
  }
}
