// Player inventory: 36 slots, 0-8 are the hotbar (MC Inventory). Each slot is
// null or {item, count}. Plain data so it can be saved or sent over a network.
import { maxStack } from './items.js';

export const INVENTORY_SIZE = 36;
export const HOTBAR_SIZE = 9;

export function createInventory(hotbar = []) {
  const slots = new Array(INVENTORY_SIZE).fill(null);
  hotbar.forEach((entry, i) => {
    const [item, count] = entry ?? [];
    if (item && count > 0) slots[i] = { item, count };
  });
  return slots;
}

const hasSpaceFor = (slot, item) => slot && slot.item === item && slot.count < maxStack(item);

/**
 * Add items, MC Inventory.add order: top up the selected slot if it holds the
 * same item, then any other stack of that item (slot order), then fill empty
 * slots. Returns how many could not fit.
 */
export function addItem(slots, item, count, selected = 0) {
  let left = count;
  const fill = (i) => {
    const room = maxStack(item) - slots[i].count;
    const n = Math.min(room, left);
    slots[i].count += n;
    left -= n;
  };
  if (hasSpaceFor(slots[selected], item)) fill(selected);
  for (let i = 0; i < slots.length && left > 0; i++) if (hasSpaceFor(slots[i], item)) fill(i);
  for (let i = 0; i < slots.length && left > 0; i++) {
    if (!slots[i]) {
      slots[i] = { item, count: 0 };
      fill(i);
    }
  }
  return left;
}

/** Remove up to n items from one slot. Returns how many were removed. */
export function removeFromSlot(slots, i, n = 1) {
  const s = slots[i];
  if (!s) return 0;
  const taken = Math.min(n, s.count);
  s.count -= taken;
  if (s.count <= 0) slots[i] = null;
  return taken;
}

export function countItem(slots, item) {
  return slots.reduce((sum, s) => sum + (s?.item === item ? s.count : 0), 0);
}
