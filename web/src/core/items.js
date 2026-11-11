// Items the player can hold. Blocks place; tools mine faster; materials are
// what some blocks drop (NOTES.md §4.3). maxStack follows MC (Item
// DEFAULT_MAX_STACK_SIZE = 64, tools 1, snowballs 16).
import * as B from './blocks.js';

const block = (id) => ({ kind: 'block', block: id, maxStack: 64 });
const tool = (toolType) => ({ kind: 'tool', toolType, speed: 4, maxStack: 1 }); // MC stone-tier speed
const material = (maxStack = 64) => ({ kind: 'material', maxStack });

export const ITEMS = Object.freeze({
  pickaxe: tool('pickaxe'),
  shovel: tool('shovel'),
  axe: tool('axe'),
  grass: block(B.GRASS),
  dirt: block(B.DIRT),
  stone: block(B.STONE),
  cobblestone: block(B.COBBLESTONE),
  planks: block(B.PLANKS),
  log: block(B.LOG),
  leaves: block(B.LEAVES),
  sand: block(B.SAND),
  gravel: block(B.GRAVEL),
  glass: block(B.GLASS),
  snow: block(B.SNOW),
  ice: block(B.ICE),
  coal_ore: block(B.COAL_ORE),
  iron_ore: block(B.IRON_ORE),
  dandelion: block(B.DANDELION),
  poppy: block(B.POPPY),
  cornflower: block(B.CORNFLOWER),
  sandstone: block(B.SANDSTONE),
  coal: material(),
  raw_iron: material(),
  flint: material(),
  stick: material(),
  apple: { ...material(), food: { nutrition: 4, saturationModifier: 0.3 } }, // MC Foods.APPLE
  sapling: material(),
  snowball: material(16),
});

/** Block id → item name for blocks that can be held. */
export const BLOCK_ITEM = Object.freeze(Object.fromEntries(
  Object.entries(ITEMS).filter(([, d]) => d.kind === 'block').map(([name, d]) => [d.block, name]),
));

/** Starting hotbar: [item, count]. Survival counts are real; creative never runs out. */
export const DEFAULT_HOTBAR = Object.freeze([
  ['pickaxe', 1], ['shovel', 1], ['axe', 1], ['grass', 64], ['dirt', 64],
  ['cobblestone', 64], ['planks', 64], ['log', 64], ['glass', 64],
]);

export const itemDef = (name) => (name ? ITEMS[name] ?? null : null);
export const maxStack = (name) => itemDef(name)?.maxStack ?? 64;
