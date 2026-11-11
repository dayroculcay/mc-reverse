// Headless terrain preview: prints a top-down map and a vertical slice.
// Usage: node tools/preview.mjs [seed] [centerX] [centerZ]
import { Simulation } from '../src/core/simulation.js';
import { WORLD_HEIGHT, SEA_LEVEL } from '../src/core/constants.js';
import * as B from '../src/core/blocks.js';

const seed = Number(process.argv[2] ?? 12345);
const sim = new Simulation({ seed });
const gen = sim.world.generator;
const spawn = sim.findSpawn();
const cx = Number(process.argv[3] ?? Math.floor(spawn.x));
const cz = Number(process.argv[4] ?? Math.floor(spawn.z));

const SYMBOL = {
  [B.WATER]: '~', [B.SAND]: '.', [B.GRAVEL]: ':', [B.GRASS]: '"', [B.STONE]: '#',
  [B.SNOW]: '*', [B.DIRT]: '%', [B.LOG]: '|', [B.LEAVES]: '&', [B.AIR]: ' ',
  [B.BEDROCK]: '=', [B.COAL_ORE]: 'c', [B.IRON_ORE]: 'i',
};

console.log(`seed ${seed}, spawn ${spawn.x}, ${spawn.y}, ${spawn.z}`);
console.log(`Top-down, 1 char = 4 blocks, centred on ${cx},${cz}. ~ water . sand " grass # stone * snow`);
const t0 = performance.now();
for (let z = cz - 128; z < cz + 128; z += 8) {
  let row = '';
  for (let x = cx - 256; x < cx + 256; x += 4) {
    const top = gen.columnTop(x, z);
    row += top.y < SEA_LEVEL ? '~' : (SYMBOL[top.block] ?? '?');
  }
  console.log(row);
}

console.log(`\nVertical slice along x at z=${cz} (x ${cx - 60}..${cx + 59}), y ${WORLD_HEIGHT - 1}..0, rows every 2 blocks`);
const columns = [];
for (let x = cx - 60; x < cx + 60; x++) columns.push(gen.columnBlocks(x, cz).blocks.slice());
for (let y = WORLD_HEIGHT - 1; y >= 0; y -= 2) {
  let row = '';
  for (const col of columns) row += SYMBOL[col[y]] ?? '?';
  console.log(String(y).padStart(3) + ' ' + row);
}

const t1 = performance.now();
const N = 25;
for (let i = 0; i < N; i++) sim.world.loadChunk(100 + i, 100);
const t2 = performance.now();
console.log(`\npreview ${(t1 - t0).toFixed(0)} ms; chunk generation ${((t2 - t1) / N).toFixed(1)} ms per chunk`);
