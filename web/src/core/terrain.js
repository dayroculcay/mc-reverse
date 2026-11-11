// Terrain generator: a simplified take on NoiseBasedChunkGenerator (NOTES.md §1).
//
// Pipeline per chunk, in the same order as MC's TERRAIN + FEATURES stages:
//   1. Density. 2D "climate" noise (continentalness, erosion, ridges) is mapped
//      through a spline to a target surface height and a squash factor
//      (MC: TerrainProvider offset/factor). Density = (height - y) * squash
//      + 3D fBm (MC: slopedCheese), then min()'d with cheese and spaghetti
//      cave fields, plus top and bottom slides. Sampled every 4x8x4 blocks
//      and trilinearly interpolated (MC: InterpolatedFunction 4, 8).
//   2. Fill. density > 0 → stone; otherwise water at or below sea level above
//      the first surface, air elsewhere (a much simpler stand-in for Aquifer).
//   3. Surface. Replace the top layers with grass/dirt, sand, gravel, bare
//      stone or snow (MC: MaterialSystem).
//   4. Features. Ore veins, then trees. Trees are planned from a deterministic
//      per-column hash, so a chunk can draw the parts of its neighbours' trees
//      that hang over its border without those neighbours being generated
//      (MC uses ChunkPyramid neighbour dependencies instead).
import { CHUNK_SIZE, WORLD_HEIGHT, SEA_LEVEL, CELL_XZ, CELL_Y } from './constants.js';
import { Fbm, deriveSeed, hash3, makeRng, mix32 } from './noise.js';
import * as B from './blocks.js';
import { Chunk } from './chunk.js';

const LEVELS = WORLD_HEIGHT / CELL_Y + 1; // corner samples per column
const SNOW_LINE = 92;
const ROCK_LINE = 84;
const TOP_SLIDE_START = 108;
const BOTTOM_SLIDE_END = 6;

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const lerp = (a, b, t) => a + (b - a) * t;
const smoothstep = (a, b, v) => {
  const t = clamp((v - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};

// Continentalness → base surface height (like TerrainProvider's offset spline).
const HEIGHT_SPLINE = [
  [-1.0, 20], [-0.45, 26], [-0.22, 38], [-0.1, 46], [-0.02, 50],
  [0.15, 55], [0.35, 62], [0.6, 70], [1.0, 78],
];

function spline(points, v) {
  if (v <= points[0][0]) return points[0][1];
  for (let i = 1; i < points.length; i++) {
    const [x1, y1] = points[i];
    if (v <= x1) {
      const [x0, y0] = points[i - 1];
      const t = (v - x0) / (x1 - x0);
      return lerp(y0, y1, t * t * (3 - 2 * t));
    }
  }
  return points[points.length - 1][1];
}

export class TerrainGenerator {
  constructor(seed) {
    this.seed = seed >>> 0;
    const n = (name, opts) => new Fbm(deriveSeed(this.seed, name), opts);
    this.continents = n('continents', { octaves: 5, scale: 640 });
    this.erosion = n('erosion', { octaves: 4, scale: 420 });
    this.ridges = n('ridges', { octaves: 3, scale: 260 });
    this.detail = n('detail3d', { octaves: 4, scale: 72, yScale: 44 });
    this.cheese = n('caves/cheese', { octaves: 2, scale: 52, yScale: 30 });
    this.spagA = n('caves/spaghetti_a', { octaves: 2, scale: 80, yScale: 56 });
    this.spagB = n('caves/spaghetti_b', { octaves: 2, scale: 80, yScale: 56 });
    this.forest = n('forest', { octaves: 2, scale: 200 });
    this.snowJitter = n('snow_jitter', { octaves: 2, scale: 24 });
    this.floorNoise = n('ocean_floor', { octaves: 2, scale: 22 });
    this.treeSeed = deriveSeed(this.seed, 'features/trees');
    this.oreSeed = deriveSeed(this.seed, 'features/ores');
    this.bedrockSeed = deriveSeed(this.seed, 'bedrock');
    this.plantSeed = deriveSeed(this.seed, 'features/plants');
    this.wellSeed = deriveSeed(this.seed, 'features/well');
    this.wellRarity = 1000; // MiscOverworldPlacements.DESERT_WELL: RarityFilter.onAverageOnceEvery(1000)
    this.grassPatches = n('grass_patches', { octaves: 2, scale: 40 });
    this.flowerPatches = n('flower_patches', { octaves: 2, scale: 28 });
    this.flowerKind = n('flower_kind', { octaves: 1, scale: 60 });
    this.cornerCache = new Map();
  }

  // ---- 1. density -------------------------------------------------------

  /** Climate → {height, squash} for a column (2D, no y). */
  columnParams(x, z) {
    const c = clamp(this.continents.sample2(x, z) * 2.0 + 0.12, -1, 1); // biased toward land
    const e = clamp(this.erosion.sample2(x, z) * 1.8 + 0.5, 0, 1); // 0 = rugged, 1 = flat
    const ridge = 1 - Math.abs(this.ridges.sample2(x, z) * 1.8); // 1 on ridge lines
    const peaks = clamp(ridge, 0, 1) ** 2;
    const inland = smoothstep(-0.05, 0.35, c);
    const height = spline(HEIGHT_SPLINE, c) + peaks * (1 - e) ** 1.5 * inland * 64;
    // High squash → flat ground; low squash lets the 3D noise carve overhangs.
    const squash = lerp(0.06, 0.32, e) * lerp(1, 0.7, inland * (1 - e));
    return { height, squash };
  }

  /** Raw density at a grid corner. Positive means solid. */
  cornerDensity(x, y, z, params) {
    let d = (params.height - y) * params.squash + this.detail.sample(x, y, z);

    // Caves (MC: cheese / spaghetti, combined with min()).
    const depth = params.height - y; // how far below the expected surface
    const cheese = (this.cheese.sample(x, y, z) + 0.33) * 7 + Math.max(0, 12 - depth) * 0.5;
    const a = this.spagA.sample(x, y, z);
    const b = this.spagB.sample(x, y, z);
    let spaghetti = (Math.sqrt(a * a + b * b) - 0.08) * 14;
    if (params.height < SEA_LEVEL + 3) spaghetti += Math.max(0, 8 - depth) * 0.6; // no holes in sea floors
    d = Math.min(d, cheese, spaghetti);

    // Slides (MC: slideOverworld): fade to air at the top, to solid at the bottom.
    if (y > TOP_SLIDE_START) d = lerp(d, -3, (y - TOP_SLIDE_START) / (WORLD_HEIGHT - TOP_SLIDE_START));
    if (y < BOTTOM_SLIDE_END) d = lerp(d, 3, (BOTTOM_SLIDE_END - y) / BOTTOM_SLIDE_END);
    return d;
  }

  /** Densities at every CELL_Y level of the corner column (gx, gz), cached. */
  cornerColumn(gx, gz) {
    const key = `${gx},${gz}`;
    let col = this.cornerCache.get(key);
    if (col) return col;
    const x = gx * CELL_XZ, z = gz * CELL_XZ;
    const params = this.columnParams(x, z);
    col = new Float32Array(LEVELS);
    for (let k = 0; k < LEVELS; k++) col[k] = this.cornerDensity(x, k * CELL_Y, z, params);
    if (this.cornerCache.size > 8192) this.cornerCache.clear();
    this.cornerCache.set(key, col);
    return col;
  }

  /** Interpolated density for every y in block column (x, z). */
  columnDensity(x, z, out = new Float32Array(WORLD_HEIGHT)) {
    const gx = Math.floor(x / CELL_XZ), gz = Math.floor(z / CELL_XZ);
    const tx = (x - gx * CELL_XZ) / CELL_XZ, tz = (z - gz * CELL_XZ) / CELL_XZ;
    const c00 = this.cornerColumn(gx, gz), c10 = this.cornerColumn(gx + 1, gz);
    const c01 = this.cornerColumn(gx, gz + 1), c11 = this.cornerColumn(gx + 1, gz + 1);
    const levels = new Float32Array(LEVELS);
    for (let k = 0; k < LEVELS; k++) {
      levels[k] = lerp(lerp(c00[k], c10[k], tx), lerp(c01[k], c11[k], tx), tz);
    }
    for (let y = 0; y < WORLD_HEIGHT; y++) {
      const k = Math.floor(y / CELL_Y);
      out[y] = lerp(levels[k], levels[k + 1], (y - k * CELL_Y) / CELL_Y);
    }
    return out;
  }

  // ---- 2 + 3. fill and surface -------------------------------------------

  /** Surface layers (top first) for a column whose first solid block is at ty. */
  surfaceLayers(x, z, ty) {
    if (ty < SEA_LEVEL) {
      return ty < SEA_LEVEL - 8 && this.floorNoise.sample2(x, z) > 0.15
        ? [B.GRAVEL, B.GRAVEL]
        : [B.SAND, B.SAND, B.SAND];
    }
    if (ty <= SEA_LEVEL + 2) return [B.SAND, B.SAND, B.SAND];
    const jitter = this.snowJitter.sample2(x, z) * 8;
    if (ty > SNOW_LINE + jitter) return [B.SNOW];
    if (ty > ROCK_LINE + jitter) return [B.STONE];
    return [B.GRASS, B.DIRT, B.DIRT, B.DIRT];
  }

  /** Block ids for column (x, z), bottom to top. Also returns the surface y. */
  columnBlocks(x, z, out = new Uint8Array(WORLD_HEIGHT), dens = new Float32Array(WORLD_HEIGHT)) {
    this.columnDensity(x, z, dens);
    let surfaceY = -1;
    let layers = null;
    let inFirstRun = false;
    for (let y = WORLD_HEIGHT - 1; y >= 0; y--) {
      if (dens[y] > 0) {
        if (surfaceY < 0) {
          surfaceY = y;
          layers = this.surfaceLayers(x, z, y);
          inFirstRun = true;
        }
        const i = surfaceY - y;
        out[y] = inFirstRun && i < layers.length ? layers[i] : B.STONE;
      } else {
        if (surfaceY >= 0) inFirstRun = false;
        out[y] = surfaceY < 0 && y <= SEA_LEVEL ? B.WATER : B.AIR;
      }
    }
    out[0] = B.BEDROCK;
    for (let y = 1; y <= 3; y++) {
      if (hash3(this.bedrockSeed, x, y, z) < (4 - y) / 4) out[y] = B.BEDROCK;
    }
    return { blocks: out, surfaceY };
  }

  /** Top solid block of a column without generating a chunk. */
  columnTop(x, z) {
    const { blocks, surfaceY } = this.columnBlocks(x, z);
    return { y: surfaceY, block: surfaceY >= 0 ? blocks[surfaceY] : B.AIR };
  }

  // ---- 4. features -------------------------------------------------------

  placeOres(chunk) {
    const rng = makeRng(mix32(this.oreSeed, mix32(chunk.cx, chunk.cz)));
    const veins = [
      { block: B.COAL_ORE, count: 14, size: 8, minY: 5, maxY: 100 },
      { block: B.IRON_ORE, count: 8, size: 6, minY: 5, maxY: 60 },
    ];
    for (const v of veins) {
      for (let i = 0; i < v.count; i++) {
        let x = Math.floor(rng() * CHUNK_SIZE);
        let y = v.minY + Math.floor(rng() * (v.maxY - v.minY));
        let z = Math.floor(rng() * CHUNK_SIZE);
        for (let s = 0; s < v.size; s++) {
          if (chunk.get(x, y, z) === B.STONE) chunk.blocks[Chunk.index(x, y, z)] = v.block;
          const axis = Math.floor(rng() * 3), dir = rng() < 0.5 ? -1 : 1;
          if (axis === 0) x = clamp(x + dir, 0, CHUNK_SIZE - 1);
          else if (axis === 1) y = clamp(y + dir, 1, WORLD_HEIGHT - 1);
          else z = clamp(z + dir, 0, CHUNK_SIZE - 1);
        }
      }
    }
  }

  treeChance(x, z) {
    const f = this.forest.sample2(x, z);
    return f > 0.12 ? 0.04 : f > -0.15 ? 0.006 : 0;
  }

  /** Deterministic tree plan for column (x, z), or null. */
  planTree(x, z) {
    if (hash3(this.treeSeed, x, 0, z) >= this.treeChance(x, z)) return null;
    const top = this.columnTop(x, z);
    if (top.block !== B.GRASS || top.y + 9 >= WORLD_HEIGHT) return null;
    const height = 4 + Math.floor(hash3(this.treeSeed, x, 1, z) * 3);
    return { x, z, y: top.y, height };
  }

  /** Write the blocks of `tree` that fall inside `chunk`. */
  drawTree(chunk, tree) {
    const ox = chunk.cx * CHUNK_SIZE, oz = chunk.cz * CHUNK_SIZE;
    const put = (wx, y, wz, id, onlyInto) => {
      const lx = wx - ox, lz = wz - oz;
      if (lx < 0 || lz < 0 || lx >= CHUNK_SIZE || lz >= CHUNK_SIZE) return;
      const cur = chunk.get(lx, y, lz);
      if (onlyInto(cur)) chunk.blocks[Chunk.index(lx, y, lz)] = id;
    };
    const intoAir = (cur) => cur === B.AIR;
    const intoAirOrLeaves = (cur) => cur === B.AIR || cur === B.LEAVES;
    const { x, y, z, height } = tree;
    const topY = y + height;
    // Leaves: two wide layers then two narrow ones, corners trimmed by hash.
    for (let ly = topY - 2; ly <= topY + 1; ly++) {
      const r = ly <= topY - 1 ? 2 : 1;
      for (let dx = -r; dx <= r; dx++) {
        for (let dz = -r; dz <= r; dz++) {
          const corner = Math.abs(dx) === r && Math.abs(dz) === r;
          if (corner && (ly === topY + 1 || hash3(this.treeSeed, x + dx, ly, z + dz) < 0.5)) continue;
          put(x + dx, ly, z + dz, B.LEAVES, intoAir);
        }
      }
    }
    for (let ly = y + 1; ly <= topY; ly++) put(x, ly, z, B.LOG, intoAirOrLeaves);
    put(x, y, z, B.DIRT, () => true);
  }

  placeTrees(chunk) {
    const ox = chunk.cx * CHUNK_SIZE, oz = chunk.cz * CHUNK_SIZE;
    const trees = [];
    for (let x = ox - 2; x < ox + CHUNK_SIZE + 2; x++) {
      for (let z = oz - 2; z < oz + CHUNK_SIZE + 2; z++) {
        const t = this.planTree(x, z);
        if (t) trees.push(t);
      }
    }
    // Same global order in every chunk, so overlapping trees resolve identically.
    trees.sort((a, b) => a.x - b.x || a.z - b.z);
    for (const t of trees) this.drawTree(chunk, t);
  }

  /**
   * Tall grass and flowers on grass blocks with air above (NOTES.md §4.10).
   * A per-column version of MC's patch features: grass is common, denser where
   * the patch noise is high (PATCH_GRASS_PLAIN uses 5 or 10 patches per chunk);
   * flowers come in rare single-colour clumps (FLOWER_DEFAULT ~1 in 32 chunks).
   */
  placePlants(chunk) {
    const ox = chunk.cx * CHUNK_SIZE, oz = chunk.cz * CHUNK_SIZE;
    for (let lz = 0; lz < CHUNK_SIZE; lz++) {
      for (let lx = 0; lx < CHUNK_SIZE; lx++) {
        let y = WORLD_HEIGHT - 2;
        while (y > 0 && chunk.get(lx, y, lz) === B.AIR) y--;
        if (chunk.get(lx, y, lz) !== B.GRASS || chunk.get(lx, y + 1, lz) !== B.AIR) continue;
        const wx = ox + lx, wz = oz + lz;
        const r = hash3(this.plantSeed, wx, y, wz);
        const flowers = this.flowerPatches.sample2(wx, wz);
        let id = B.AIR;
        if (flowers > 0.42 && r < 0.3) {
          const k = this.flowerKind.sample2(wx, wz);
          id = k < -0.15 ? B.POPPY : k < 0.2 ? B.DANDELION : B.CORNFLOWER;
        } else if (r < (this.grassPatches.sample2(wx, wz) > 0 ? 0.28 : 0.1)) {
          id = B.TALL_GRASS;
        }
        if (id !== B.AIR) chunk.blocks[Chunk.index(lx, y + 1, lz)] = id;
      }
    }
  }

  /** Is this chunk picked for a well? (rarity roll, like RarityFilter) Returns local x/z or null. */
  wellCandidate(cx, cz) {
    if (hash3(this.wellSeed, cx, 0, cz) * this.wellRarity >= 1) return null;
    // InSquarePlacement.spread: a random spot in the chunk (kept 2 from the edge so the
    // 5x5 well never crosses into a neighbour chunk).
    return {
      lx: 2 + Math.floor(hash3(this.wellSeed, cx, 1, cz) * (CHUNK_SIZE - 4)),
      lz: 2 + Math.floor(hash3(this.wellSeed, cx, 2, cz) * (CHUNK_SIZE - 4)),
    };
  }

  /**
   * A small sandstone well (NOTES.md §4.14). Rarity and placement test follow
   * MC's DESERT_WELL; the block layout is the demo's own design.
   */
  placeWell(chunk) {
    const spot = this.wellCandidate(chunk.cx, chunk.cz);
    if (!spot) return false;
    const { lx, lz } = spot;
    // HEIGHTMAP then OffsetPlacement.of(DOWN): the top solid block (plants don't count).
    let y = WORLD_HEIGHT - 2;
    while (y > 0 && !B.blockDef(chunk.get(lx, y, lz)).solid) y--;
    // BlockPredicate: that block is sand, and the 5x5 volume 1-2 below it has no air.
    if (chunk.get(lx, y, lz) !== B.SAND || y <= SEA_LEVEL) return false;
    for (let dx = -2; dx <= 2; dx++) for (let dz = -2; dz <= 2; dz++) for (let dy = -2; dy <= -1; dy++) {
      if (!B.blockDef(chunk.get(lx + dx, y + dy, lz + dz)).solid) return false;
    }
    const set = (dx, dy, dz, id) => { chunk.blocks[Chunk.index(lx + dx, y + dy, lz + dz)] = id; };
    for (let dx = -2; dx <= 2; dx++) {
      for (let dz = -2; dz <= 2; dz++) {
        set(dx, 0, dz, B.SANDSTONE); // platform
        for (let dy = 1; dy <= 5; dy++) set(dx, dy, dz, B.AIR); // clear the space above
      }
    }
    set(0, -1, 0, B.SANDSTONE); // basin floor
    set(0, 0, 0, B.WATER); // water in the middle
    for (const [dx, dz] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) set(dx, 1, dz, B.SANDSTONE); // low rim
    for (const [dx, dz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) for (let dy = 1; dy <= 3; dy++) set(dx, dy, dz, B.SANDSTONE); // pillars
    for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) set(dx, 4, dz, B.SANDSTONE); // roof
    return true;
  }

  // ---- entry point -------------------------------------------------------

  generateChunk(chunk) {
    const ox = chunk.cx * CHUNK_SIZE, oz = chunk.cz * CHUNK_SIZE;
    const col = new Uint8Array(WORLD_HEIGHT);
    const dens = new Float32Array(WORLD_HEIGHT);
    for (let lz = 0; lz < CHUNK_SIZE; lz++) {
      for (let lx = 0; lx < CHUNK_SIZE; lx++) {
        this.columnBlocks(ox + lx, oz + lz, col, dens);
        for (let y = 0; y < WORLD_HEIGHT; y++) chunk.blocks[Chunk.index(lx, y, lz)] = col[y];
      }
    }
    this.placeOres(chunk);
    this.placeTrees(chunk);
    this.placePlants(chunk);
    this.placeWell(chunk);
    chunk.version++;
  }
}

/** Flat test world: bedrock, stone to y=3, dirt, grass at `height`. */
export class FlatGenerator {
  constructor(height = 4) {
    this.height = height;
  }

  generateChunk(chunk) {
    for (let lz = 0; lz < CHUNK_SIZE; lz++) {
      for (let lx = 0; lx < CHUNK_SIZE; lx++) {
        for (let y = 0; y <= this.height; y++) {
          const id = y === 0 ? B.BEDROCK : y === this.height ? B.GRASS : y >= this.height - 2 ? B.DIRT : B.STONE;
          chunk.blocks[Chunk.index(lx, y, lz)] = id;
        }
      }
    }
    chunk.version++;
  }

  columnTop() {
    return { y: this.height, block: B.GRASS };
  }
}
