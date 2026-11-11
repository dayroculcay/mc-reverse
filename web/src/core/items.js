// Items the player can hold. The demo has infinite blocks and three generic
// tools so that mining speeds (BlockBehaviour.getDestroyProgress) can be tried
// with and without the "correct tool".
import * as B from './blocks.js';

export const ITEMS = Object.freeze({
  pickaxe: { kind: 'tool', toolType: 'pickaxe', speed: 4 }, // MC stone-tier speed
  shovel: { kind: 'tool', toolType: 'shovel', speed: 4 },
  axe: { kind: 'tool', toolType: 'axe', speed: 4 },
  grass: { kind: 'block', block: B.GRASS },
  dirt: { kind: 'block', block: B.DIRT },
  stone: { kind: 'block', block: B.STONE },
  cobblestone: { kind: 'block', block: B.COBBLESTONE },
  planks: { kind: 'block', block: B.PLANKS },
  log: { kind: 'block', block: B.LOG },
  leaves: { kind: 'block', block: B.LEAVES },
  sand: { kind: 'block', block: B.SAND },
  gravel: { kind: 'block', block: B.GRAVEL },
  glass: { kind: 'block', block: B.GLASS },
  snow: { kind: 'block', block: B.SNOW },
  ice: { kind: 'block', block: B.ICE },
});

export const DEFAULT_HOTBAR = Object.freeze([
  'pickaxe', 'shovel', 'axe', 'grass', 'dirt', 'cobblestone', 'planks', 'log', 'glass',
]);

export const itemDef = (name) => (name ? ITEMS[name] ?? null : null);
