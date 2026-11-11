// Turns one chunk of block ids into vertex buffers. Pure function of world
// data; the renderer wraps the result in Three.js meshes.
//
// Shading is baked into vertex colours:
//   face direction  top 1.0, north/south 0.8, east/west 0.6, bottom 0.5
//   ambient occlusion  darker where a vertex touches solid neighbours
//   sky exposure       faces the sky can't reach (caves, overhangs) are darker
import { CHUNK_SIZE, WORLD_HEIGHT } from '../core/constants.js';
import { BLOCKS, AIR, WATER, LEAVES } from '../core/blocks.js';
import { BLOCK_FACES } from './textures.js';

const P = CHUNK_SIZE + 2; // padded width (1-block border from neighbours)
const H = WORLD_HEIGHT;

// Corners listed bottom-left, bottom-right, top-right, top-left as seen from
// outside, so (0,1,2)(0,2,3) is counter-clockwise.
const FACES = [
  { n: [1, 0, 0], tex: 1, shade: 0.6, c: [[1, 0, 1], [1, 0, 0], [1, 1, 0], [1, 1, 1]] },
  { n: [-1, 0, 0], tex: 1, shade: 0.6, c: [[0, 0, 0], [0, 0, 1], [0, 1, 1], [0, 1, 0]] },
  { n: [0, 1, 0], tex: 0, shade: 1.0, c: [[0, 1, 1], [1, 1, 1], [1, 1, 0], [0, 1, 0]] },
  { n: [0, -1, 0], tex: 2, shade: 0.5, c: [[1, 0, 1], [0, 0, 1], [0, 0, 0], [1, 0, 0]] },
  { n: [0, 0, 1], tex: 1, shade: 0.8, c: [[0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]] },
  { n: [0, 0, -1], tex: 1, shade: 0.8, c: [[1, 0, 0], [0, 0, 0], [0, 1, 0], [1, 1, 0]] },
];
const AO_LEVELS = [0.5, 0.68, 0.84, 1.0];
const SHADOW = 0.45;

const opaque = new Uint8Array(BLOCKS.length);
const pass = new Uint8Array(BLOCKS.length); // 0 none, 1 opaque, 2 cutout, 3 translucent
for (const b of BLOCKS) {
  opaque[b.id] = b.opaque ? 1 : 0;
  pass[b.id] = b.id === AIR ? 0 : b.liquid || b.name === 'ice' ? 3 : b.opaque ? 1 : 2;
}

class Buffers {
  constructor() {
    this.pos = []; this.uv = []; this.col = []; this.idx = []; this.count = 0;
  }
  quad(verts, uvs, light, flip) {
    const base = this.count;
    for (let i = 0; i < 4; i++) {
      this.pos.push(...verts[i]);
      this.uv.push(...uvs[i]);
      this.col.push(light[i], light[i], light[i]);
    }
    // Flip the diagonal so AO gradients interpolate evenly.
    if (flip) this.idx.push(base + 1, base + 2, base + 3, base + 1, base + 3, base);
    else this.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
    this.count += 4;
  }
  build() {
    if (!this.count) return null;
    return {
      position: new Float32Array(this.pos),
      uv: new Float32Array(this.uv),
      color: new Float32Array(this.col),
      index: this.count > 65535 ? new Uint32Array(this.idx) : new Uint16Array(this.idx),
    };
  }
}

/**
 * Two diagonal planes for plants, nudged by a per-position offset like MC's
 * BlockBehaviour.OffsetType (so a field of grass doesn't look gridded).
 */
function crossQuads(buf, x, y, z, uv, light, wx, wz) {
  let h = Math.imul(wx, 0x2f0b3a49) ^ Math.imul(wz, 0x19e3779b);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  const ox = ((h & 15) / 15 - 0.5) * 0.4, oz = (((h >>> 4) & 15) / 15 - 0.5) * 0.4;
  const a = 0.15, b = 0.85;
  const L = [light, light, light, light];
  const v = (px, py, pz) => [x + px + ox, y + py, z + pz + oz];
  buf.quad([v(a, 0, a), v(b, 0, b), v(b, 1, b), v(a, 1, a)], uv, L, false);
  buf.quad([v(a, 0, b), v(b, 0, a), v(b, 1, a), v(a, 1, b)], uv, L, false);
}

/** Copy the chunk plus a 1-block border of its neighbours into a padded array. */
function gatherBlocks(world, chunk) {
  const pad = new Uint8Array(P * P * H);
  const ox = chunk.cx * CHUNK_SIZE, oz = chunk.cz * CHUNK_SIZE;
  const src = chunk.blocks;
  for (let y = 0; y < H; y++) {
    for (let z = -1; z <= CHUNK_SIZE; z++) {
      for (let x = -1; x <= CHUNK_SIZE; x++) {
        const inside = x >= 0 && z >= 0 && x < CHUNK_SIZE && z < CHUNK_SIZE;
        pad[(y * P + (z + 1)) * P + (x + 1)] = inside
          ? src[(y * CHUNK_SIZE + z) * CHUNK_SIZE + x]
          : world.getBlock(ox + x, y, oz + z);
      }
    }
  }
  return pad;
}

/**
 * @param world  core World
 * @param chunk  core Chunk
 * @param atlas  from buildAtlas()
 * @returns {{opaque, cutout, translucent}} each null or {position, uv, color, index}
 */
export function meshChunk(world, chunk, atlas) {
  const pad = gatherBlocks(world, chunk);
  const at = (x, y, z) => (y < 0 ? 1 : y >= H ? AIR : pad[(y * P + (z + 1)) * P + (x + 1)]);

  // Highest opaque block per padded column, for sky exposure.
  const sky = new Int16Array(P * P).fill(-1);
  for (let z = -1; z <= CHUNK_SIZE; z++) {
    for (let x = -1; x <= CHUNK_SIZE; x++) {
      for (let y = H - 1; y >= 0; y--) {
        const id = at(x, y, z);
        if (opaque[id] || id === WATER) { sky[(z + 1) * P + (x + 1)] = y; break; }
      }
    }
  }
  const lit = (x, y, z) => y > sky[(z + 1) * P + (x + 1)];

  const uvCache = new Map();
  const uvFor = (blockName, face) => {
    const key = blockName + face;
    let r = uvCache.get(key);
    if (!r) {
      const t = atlas.uv(BLOCK_FACES[blockName][face]);
      r = [[t.u0, t.v0], [t.u1, t.v0], [t.u1, t.v1], [t.u0, t.v1]];
      uvCache.set(key, r);
    }
    return r;
  };

  const out = [null, new Buffers(), new Buffers(), new Buffers()];
  for (let y = 0; y < H; y++) {
    for (let z = 0; z < CHUNK_SIZE; z++) {
      for (let x = 0; x < CHUNK_SIZE; x++) {
        const id = at(x, y, z);
        const bucket = pass[id];
        if (!bucket) continue;
        const name = BLOCKS[id].name;
        if (BLOCKS[id].shape === 'cross') {
          crossQuads(out[2], x, y, z, uvFor(name, 1), lit(x, y, z) ? 0.95 : 0.95 * SHADOW, chunk.cx * CHUNK_SIZE + x, chunk.cz * CHUNK_SIZE + z);
          continue;
        }
        const isWater = id === WATER;
        const waterTop = isWater && at(x, y + 1, z) !== WATER;
        for (const f of FACES) {
          const [nx, ny, nz] = f.n;
          const nb = at(x + nx, y + ny, z + nz);
          if (opaque[nb]) continue;
          if (nb === id && id !== LEAVES) continue; // water/glass/ice: no inner faces
          if (isWater && pass[nb] && nb !== AIR) continue; // water hides behind non-air
          const exposed = lit(x + nx, y + ny, z + nz) || (ny === 0 && y + ny >= H);
          const verts = [], light = [];
          for (const [cx, cy, cz] of f.c) {
            let vy = y + cy;
            if (waterTop && cy === 1) vy -= 0.1;
            verts.push([x + cx, vy, z + cz]);
            let ao = 3;
            if (bucket !== 3) {
              // Neighbours in the layer in front of the face, toward this corner.
              const d = [cx * 2 - 1, cy * 2 - 1, cz * 2 - 1];
              const ax = f.n.map((v, i) => (v === 0 ? i : -1)).filter((i) => i >= 0);
              const base = [x + nx, y + ny, z + nz];
              const s1 = [...base]; s1[ax[0]] += d[ax[0]];
              const s2 = [...base]; s2[ax[1]] += d[ax[1]];
              const cn = [...base]; cn[ax[0]] += d[ax[0]]; cn[ax[1]] += d[ax[1]];
              const a = opaque[at(...s1)], b = opaque[at(...s2)], c = opaque[at(...cn)];
              ao = a && b ? 0 : 3 - (a + b + c);
            }
            light.push(f.shade * AO_LEVELS[ao] * (exposed ? 1 : SHADOW));
          }
          const flip = light[0] + light[2] < light[1] + light[3];
          out[bucket].quad(verts, uvFor(name, f.tex), light, flip);
        }
      }
    }
  }
  return { opaque: out[1].build(), cutout: out[2].build(), translucent: out[3].build() };
}
