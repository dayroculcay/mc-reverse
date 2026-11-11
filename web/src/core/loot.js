// What a block drops when broken (NOTES.md §4.3). Mirrors the non-silk-touch,
// no-fortune branch of MC's loot tables in data/minecraft/loot_table/blocks/.
import * as B from './blocks.js';

const one = (item) => () => [{ item, count: 1 }];

const TABLES = {
  [B.STONE]: one('cobblestone'), // silk touch would give stone
  [B.GRASS]: one('dirt'), // silk touch would give grass
  [B.DIRT]: one('dirt'),
  [B.COBBLESTONE]: one('cobblestone'),
  [B.PLANKS]: one('planks'),
  [B.SAND]: one('sand'),
  [B.LOG]: one('log'),
  [B.COAL_ORE]: one('coal'),
  [B.IRON_ORE]: one('raw_iron'),
  [B.SNOW]: () => [{ item: 'snowball', count: 4 }],
  [B.GRAVEL]: (rng) => [{ item: rng() < 0.1 ? 'flint' : 'gravel', count: 1 }],
  [B.LEAVES]: (rng) => {
    // Shears/silk touch would give the leaves block; the demo has neither.
    const out = [];
    if (rng() < 0.05) out.push({ item: 'sapling', count: 1 });
    if (rng() < 0.02) out.push({ item: 'stick', count: 1 + Math.floor(rng() * 2) });
    if (rng() < 0.005) out.push({ item: 'apple', count: 1 }); // oak leaves only in MC
    return out;
  },
  [B.SANDSTONE]: one('sandstone'),
  [B.DANDELION]: one('dandelion'),
  [B.POPPY]: one('poppy'),
  [B.CORNFLOWER]: one('cornflower'),
  // Tall grass drops nothing here (MC: wheat seeds 12.5 %; the demo has no seeds).
  // Glass and ice drop nothing without silk touch; bedrock and water never drop.
};

/** @returns {{item: string, count: number}[]} */
export function blockDrops(blockId, rng = Math.random) {
  return TABLES[blockId]?.(rng) ?? [];
}
