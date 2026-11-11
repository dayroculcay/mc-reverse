// Seeded randomness and gradient noise.
//
// Mirrors the structure described in NOTES.md §1.4: each named noise gets its
// own seed derived from the world seed (like RandomState), a single noise is
// classic 3D gradient (Perlin) noise, and octaves are summed as fBm (like
// NoiseStack). The implementation is written from scratch.

/** 32-bit string hash (FNV-1a). */
export function hashString(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** Mix two 32-bit values into one well-distributed 32-bit value. */
export function mix32(a, b) {
  let h = (a ^ Math.imul(b, 0x9e3779b1)) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}

/** Derive an independent seed for a named noise or feature. */
export const deriveSeed = (worldSeed, name) => mix32(worldSeed >>> 0, hashString(name));

/** Deterministic hash of integer coordinates, returns [0, 1). */
export function hash3(seed, x, y, z) {
  let h = mix32(seed, x | 0);
  h = mix32(h, y | 0);
  h = mix32(h, z | 0);
  return h / 4294967296;
}

/** Small fast seeded PRNG (mulberry32). Returns a function giving [0, 1). */
export function makeRng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// 12 edge-midpoint gradients of a cube.
const GRAD = new Int8Array([
  1, 1, 0, -1, 1, 0, 1, -1, 0, -1, -1, 0,
  1, 0, 1, -1, 0, 1, 1, 0, -1, -1, 0, -1,
  0, 1, 1, 0, -1, 1, 0, 1, -1, 0, -1, -1,
]);

const fade = (t) => t * t * t * (t * (t * 6 - 15) + 10);
const lerp = (a, b, t) => a + (b - a) * t;

/** One octave of 3D gradient noise, roughly in [-1, 1]. */
export class Perlin {
  constructor(seed) {
    const rng = makeRng(seed);
    const p = new Uint8Array(256);
    for (let i = 0; i < 256; i++) p[i] = i;
    for (let i = 255; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [p[i], p[j]] = [p[j], p[i]];
    }
    this.perm = new Uint8Array(512);
    for (let i = 0; i < 512; i++) this.perm[i] = p[i & 255];
    // Random sub-lattice offset so octaves don't share zero crossings at integers.
    this.ox = rng() * 256;
    this.oy = rng() * 256;
    this.oz = rng() * 256;
  }

  grad(hash, x, y, z) {
    const g = (hash % 12) * 3;
    return GRAD[g] * x + GRAD[g + 1] * y + GRAD[g + 2] * z;
  }

  sample(x, y, z) {
    x += this.ox; y += this.oy; z += this.oz;
    const fx = Math.floor(x), fy = Math.floor(y), fz = Math.floor(z);
    const X = fx & 255, Y = fy & 255, Z = fz & 255;
    x -= fx; y -= fy; z -= fz;
    const u = fade(x), v = fade(y), w = fade(z);
    const P = this.perm;
    const A = P[X] + Y, AA = P[A] + Z, AB = P[A + 1] + Z;
    const Bq = P[X + 1] + Y, BA = P[Bq] + Z, BB = P[Bq + 1] + Z;
    return lerp(
      lerp(
        lerp(this.grad(P[AA], x, y, z), this.grad(P[BA], x - 1, y, z), u),
        lerp(this.grad(P[AB], x, y - 1, z), this.grad(P[BB], x - 1, y - 1, z), u),
        v,
      ),
      lerp(
        lerp(this.grad(P[AA + 1], x, y, z - 1), this.grad(P[BA + 1], x - 1, y, z - 1), u),
        lerp(this.grad(P[AB + 1], x, y - 1, z - 1), this.grad(P[BB + 1], x - 1, y - 1, z - 1), u),
        v,
      ),
      w,
    );
  }
}

/**
 * Fractal sum of `octaves` Perlin layers. `scale` is the size in blocks of the
 * lowest-frequency feature. Output is normalised to roughly [-1, 1].
 */
export class Fbm {
  constructor(seed, { octaves = 4, scale = 64, yScale = scale, persistence = 0.5, lacunarity = 2 } = {}) {
    this.layers = [];
    let amp = 1, freq = 1, total = 0;
    for (let i = 0; i < octaves; i++) {
      this.layers.push({ noise: new Perlin(mix32(seed, i)), amp, freq });
      total += amp;
      amp *= persistence;
      freq *= lacunarity;
    }
    this.norm = 1 / total;
    this.inv = 1 / scale;
    this.invY = 1 / yScale;
  }

  sample(x, y, z) {
    const sx = x * this.inv, sy = y * this.invY, sz = z * this.inv;
    let sum = 0;
    for (const { noise, amp, freq } of this.layers) sum += noise.sample(sx * freq, sy * freq, sz * freq) * amp;
    return sum * this.norm;
  }

  sample2(x, z) {
    return this.sample(x, 0, z);
  }
}
