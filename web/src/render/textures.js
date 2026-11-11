// Original procedural 16x16 pixel-art textures, drawn into one atlas canvas.
// Every tile is generated from code (seeded noise + simple shapes); no
// external image files are used.
import { makeRng, hashString } from '../core/noise.js';

export const TILE = 16;
export const ATLAS_TILES = 8; // 8x8 grid of tiles → 128x128 atlas

const clampByte = (v) => Math.max(0, Math.min(255, Math.round(v)));

class Pixels {
  constructor(size = TILE) {
    this.size = size;
    this.data = new Uint8ClampedArray(size * size * 4);
  }
  set(x, y, [r, g, b, a = 255]) {
    if (x < 0 || y < 0 || x >= this.size || y >= this.size) return;
    const i = (y * this.size + x) * 4;
    this.data[i] = clampByte(r);
    this.data[i + 1] = clampByte(g);
    this.data[i + 2] = clampByte(b);
    this.data[i + 3] = clampByte(a);
  }
  get(x, y) {
    const i = (y * this.size + x) * 4;
    return [this.data[i], this.data[i + 1], this.data[i + 2], this.data[i + 3]];
  }
  fill(fn) {
    for (let y = 0; y < this.size; y++) for (let x = 0; x < this.size; x++) this.set(x, y, fn(x, y));
    return this;
  }
}

const shade = ([r, g, b, a = 255], f) => [r * f, g * f, b * f, a];
const mixc = (c1, c2, t) => c1.map((v, i) => v + ((c2[i] ?? 255) - v) * t);

/** Base colour with per-pixel brightness jitter. */
function speckle(rng, base, amount) {
  return new Pixels().fill(() => shade(base, 1 + (rng() - 0.5) * amount));
}

/** Scatter `count` small blobs of colour onto p. */
function blobs(p, rng, count, color, maxR = 1.6) {
  for (let i = 0; i < count; i++) {
    const cx = 1 + rng() * 14, cy = 1 + rng() * 14, r = 0.8 + rng() * (maxR - 0.8);
    for (let y = Math.floor(cy - r); y <= cy + r; y++) {
      for (let x = Math.floor(cx - r); x <= cx + r; x++) {
        if ((x - cx) ** 2 + (y - cy) ** 2 <= r * r) p.set(x, y, shade(color, 0.85 + rng() * 0.3));
      }
    }
  }
  return p;
}

const PALETTE = {
  stone: [128, 128, 132],
  dirt: [121, 85, 58],
  grass: [104, 168, 64],
  sand: [222, 208, 160],
  wood: [176, 132, 82],
  bark: [96, 70, 44],
  leaf: [62, 128, 46],
  water: [52, 96, 196],
  snow: [238, 244, 250],
  ice: [150, 190, 240],
};

/** A stem with leaves and a coloured bloom; `style` changes the bloom shape. */
function flower(rng, petal, centre, style) {
  const p = new Pixels().fill(() => [0, 0, 0, 0]);
  const stem = [70, 130, 50];
  for (let y = 7; y < 16; y++) p.set(8, y, shade(stem, 0.9 + rng() * 0.2));
  p.set(7, 11, stem); p.set(6, 10, stem); p.set(9, 13, stem); p.set(10, 12, stem);
  const cx = 8, cy = 5;
  for (let y = 1; y < 10; y++) {
    for (let x = 3; x < 14; x++) {
      const dx = x - cx, dy = y - cy, d = Math.hypot(dx, dy);
      let on = false;
      if (style === 'round') on = d < 3.2;
      else if (style === 'cup') on = d < 3.4 && dy > -2.5;
      else on = (Math.abs(dx) < 1 && Math.abs(dy) < 4) || (Math.abs(dy) < 1 && Math.abs(dx) < 4) || d < 2;
      if (on) p.set(x, y, shade(petal, 0.85 + rng() * 0.25));
    }
  }
  p.set(cx, cy, centre);
  if (style !== 'star') p.set(cx - 1, cy, centre);
  return p;
}

const TILES = {
  stone: (rng) => {
    const p = speckle(rng, PALETTE.stone, 0.18);
    blobs(p, rng, 5, shade(PALETTE.stone, 0.8), 1.4);
    return p;
  },
  dirt: (rng) => blobs(speckle(rng, PALETTE.dirt, 0.25), rng, 6, shade(PALETTE.dirt, 0.75), 1.1),
  grass_top: (rng) => {
    const p = speckle(rng, PALETTE.grass, 0.22);
    for (let i = 0; i < 14; i++) p.set(Math.floor(rng() * 16), Math.floor(rng() * 16), shade(PALETTE.grass, 1.18));
    return p;
  },
  grass_side: (rng) => {
    const p = TILES.dirt(rng);
    for (let x = 0; x < 16; x++) {
      const depth = 2 + Math.floor(rng() * 3);
      for (let y = 0; y < depth; y++) p.set(x, y, shade(PALETTE.grass, 0.9 + rng() * 0.2));
    }
    return p;
  },
  cobblestone: (rng) => {
    // Rounded stones: nearest of a few random centres, darker at the borders.
    const pts = Array.from({ length: 9 }, () => [rng() * 16, rng() * 16, 0.85 + rng() * 0.3]);
    return new Pixels().fill((x, y) => {
      let d1 = Infinity, d2 = Infinity, tone = 1;
      for (const [px, py, t] of pts) {
        for (const ox of [-16, 0, 16]) {
          for (const oy of [-16, 0, 16]) {
            const d = Math.hypot(x + 0.5 - px - ox, y + 0.5 - py - oy);
            if (d < d1) { d2 = d1; d1 = d; tone = t; } else if (d < d2) d2 = d;
          }
        }
      }
      const edge = d2 - d1 < 1.1 ? 0.55 : 1;
      return shade(PALETTE.stone, tone * edge * (0.95 + rng() * 0.1));
    });
  },
  planks: (rng) => {
    const tones = [1, 0.92, 1.06, 0.96];
    return new Pixels().fill((x, y) => {
      const board = Math.floor(y / 4);
      if (y % 4 === 3) return shade(PALETTE.wood, 0.62);
      const seam = (x + board * 5) % 16 === 0;
      const grain = Math.sin((x + board * 7) * 0.9) > 0.85 ? 0.88 : 1;
      return shade(PALETTE.wood, tones[board] * grain * (seam ? 0.7 : 1) * (0.96 + rng() * 0.08));
    });
  },
  log_side: (rng) => {
    const cols = Array.from({ length: 16 }, () => 0.8 + rng() * 0.35);
    return new Pixels().fill((x, y) => shade(PALETTE.bark, cols[x] * (rng() < 0.08 ? 0.7 : 1) * (y % 5 === 0 && rng() < 0.3 ? 0.8 : 1)));
  },
  log_top: (rng) => new Pixels().fill((x, y) => {
    const d = Math.max(Math.abs(x - 7.5), Math.abs(y - 7.5));
    if (d > 6.5) return shade(PALETTE.bark, 0.9 + rng() * 0.15);
    const ring = Math.floor(Math.hypot(x - 7.5, y - 7.5)) % 2 === 0 ? 1 : 0.86;
    return shade(PALETTE.wood, ring * (0.95 + rng() * 0.1));
  }),
  leaves: (rng) => new Pixels().fill(() => (rng() < 0.22 ? [0, 0, 0, 0] : shade(PALETTE.leaf, 0.75 + rng() * 0.5))),
  sand: (rng) => speckle(rng, PALETTE.sand, 0.1),
  gravel: (rng) => {
    const p = speckle(rng, [118, 112, 108], 0.2);
    blobs(p, rng, 10, [150, 144, 138], 1.5);
    blobs(p, rng, 6, [86, 80, 78], 1.2);
    return p;
  },
  bedrock: (rng) => new Pixels().fill(() => shade([70, 70, 72], 0.5 + rng() * 1.1)),
  water: (rng) => new Pixels().fill((x, y) => {
    const wave = Math.sin((x + y * 0.5) * 0.8) > 0.7 ? 1.25 : 1;
    return [...shade(PALETTE.water, wave * (0.92 + rng() * 0.12)).slice(0, 3), 175];
  }),
  coal_ore: (rng) => blobs(TILES.stone(rng), rng, 5, [38, 38, 40], 1.5),
  iron_ore: (rng) => blobs(TILES.stone(rng), rng, 5, [214, 170, 130], 1.4),
  snow: (rng) => speckle(rng, PALETTE.snow, 0.06),
  glass: (rng) => new Pixels().fill((x, y) => {
    const border = x === 0 || y === 0 || x === 15 || y === 15;
    if (border) return [200, 225, 235, 255];
    const glint = (x - y === 3 || x - y === 4) && x > 3 && x < 11;
    return glint ? [240, 250, 255, 200] : [0, 0, 0, 0 * rng()];
  }),
  sandstone: (rng) => new Pixels().fill((x, y) => {
    // Layered pale sandstone: horizontal bands, a darker seam every 5 rows.
    const band = y % 5 === 4 ? 0.82 : 1 + Math.sin(y * 1.3) * 0.03;
    return shade(PALETTE.sand, band * (0.95 + rng() * 0.06) * 0.97);
  }),
  tall_grass: (rng) => {
    const p = new Pixels().fill(() => [0, 0, 0, 0]);
    for (let b = 0; b < 7; b++) {
      let x = 1 + rng() * 13;
      const h = 6 + Math.floor(rng() * 9), lean = (rng() - 0.5) * 0.5;
      for (let y = 15; y > 15 - h; y--) {
        p.set(Math.round(x), y, shade(PALETTE.grass, 0.75 + (15 - y) / h * 0.45));
        x += lean;
      }
    }
    return p;
  },
  dandelion: (rng) => flower(rng, [250, 214, 40], [255, 245, 150], 'round'),
  poppy: (rng) => flower(rng, [214, 40, 40], [120, 10, 20], 'cup'),
  cornflower: (rng) => flower(rng, [80, 120, 236], [180, 200, 255], 'star'),
  ice: (rng) => new Pixels().fill((x, y) => {
    const streak = (x + y) % 7 === 0 ? 1.15 : 1;
    return [...shade(PALETTE.ice, streak * (0.95 + rng() * 0.1)).slice(0, 3), 200];
  }),
};

/** Which tile each block face uses: [top, side, bottom]. */
export const BLOCK_FACES = {
  stone: ['stone', 'stone', 'stone'],
  grass: ['grass_top', 'grass_side', 'dirt'],
  dirt: ['dirt', 'dirt', 'dirt'],
  cobblestone: ['cobblestone', 'cobblestone', 'cobblestone'],
  planks: ['planks', 'planks', 'planks'],
  bedrock: ['bedrock', 'bedrock', 'bedrock'],
  sand: ['sand', 'sand', 'sand'],
  gravel: ['gravel', 'gravel', 'gravel'],
  water: ['water', 'water', 'water'],
  log: ['log_top', 'log_side', 'log_top'],
  leaves: ['leaves', 'leaves', 'leaves'],
  coal_ore: ['coal_ore', 'coal_ore', 'coal_ore'],
  iron_ore: ['iron_ore', 'iron_ore', 'iron_ore'],
  snow: ['snow', 'snow', 'snow'],
  glass: ['glass', 'glass', 'glass'],
  ice: ['ice', 'ice', 'ice'],
  sandstone: ['sandstone', 'sandstone', 'sandstone'],
  tall_grass: ['tall_grass', 'tall_grass', 'tall_grass'],
  dandelion: ['dandelion', 'dandelion', 'dandelion'],
  poppy: ['poppy', 'poppy', 'poppy'],
  cornflower: ['cornflower', 'cornflower', 'cornflower'],
};

/**
 * Build the atlas. Returns { canvas, uv(name) → {u0, v0, u1, v1} in Three.js
 * texture space (v up), tileCanvas(name) }.
 */
export function buildAtlas() {
  const size = TILE * ATLAS_TILES;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');
  const slots = new Map();
  let i = 0;
  for (const [name, draw] of Object.entries(TILES)) {
    const p = draw(makeRng(hashString(name)));
    const tx = i % ATLAS_TILES, ty = Math.floor(i / ATLAS_TILES);
    ctx.putImageData(new ImageData(p.data, TILE, TILE), tx * TILE, ty * TILE);
    slots.set(name, { tx, ty });
    i++;
  }
  const inset = 0.01 / size;
  return {
    canvas,
    uv(name) {
      const { tx, ty } = slots.get(name);
      return {
        u0: tx / ATLAS_TILES + inset,
        u1: (tx + 1) / ATLAS_TILES - inset,
        v0: 1 - (ty + 1) / ATLAS_TILES + inset,
        v1: 1 - ty / ATLAS_TILES - inset,
      };
    },
    tileCanvas(name) {
      const { tx, ty } = slots.get(name);
      const c = document.createElement('canvas');
      c.width = c.height = TILE;
      c.getContext('2d').drawImage(canvas, tx * TILE, ty * TILE, TILE, TILE, 0, 0, TILE, TILE);
      return c;
    },
  };
}

/** Ten crack overlays (stages 0-9), each with more cracks than the last. */
export function buildCrackCanvases() {
  const rng = makeRng(hashString('cracks'));
  const lines = [];
  for (let i = 0; i < 40; i++) {
    let x = 7.5 + (rng() - 0.5) * 4, y = 7.5 + (rng() - 0.5) * 4;
    const angle = rng() * Math.PI * 2;
    const pts = [];
    for (let s = 0; s < 6 + rng() * 6; s++) {
      pts.push([Math.floor(x), Math.floor(y)]);
      x += Math.cos(angle + (rng() - 0.5) * 1.4);
      y += Math.sin(angle + (rng() - 0.5) * 1.4);
    }
    lines.push(pts);
  }
  const out = [];
  for (let stage = 0; stage < 10; stage++) {
    const p = new Pixels();
    const n = 3 + stage * 4;
    for (let i = 0; i < n; i++) for (const [x, y] of lines[i]) p.set(x, y, [20, 20, 20, 200]);
    const c = document.createElement('canvas');
    c.width = c.height = TILE;
    c.getContext('2d').putImageData(new ImageData(p.data, TILE, TILE), 0, 0);
    out.push(c);
  }
  return out;
}

/** Simple original tool icons (16x16) for the hotbar. */
export function drawToolIcon(type) {
  const p = new Pixels();
  const handle = [134, 96, 58];
  const metal = [176, 180, 188];
  const dark = [90, 92, 98];
  for (let i = 2; i < 13; i++) p.set(i, 15 - i, handle); // diagonal handle
  if (type === 'pickaxe') {
    for (let i = 0; i < 9; i++) {
      const x = 4 + i, y = 2 + Math.round(Math.abs(i - 4) * 0.6);
      p.set(x, y, metal); p.set(x, y + 1, dark);
    }
  } else if (type === 'shovel') {
    for (let y = 1; y < 6; y++) for (let x = 10; x < 15; x++) if (Math.abs(x - 12) + Math.abs(y - 3) < 4) p.set(x, y, y > 3 ? dark : metal);
  } else if (type === 'axe') {
    for (let y = 1; y < 7; y++) for (let x = 9; x < 14; x++) if (x - 9 < y + 1 && !(x === 13 && y > 4)) p.set(x, y, x < 11 ? dark : metal);
  }
  const c = document.createElement('canvas');
  c.width = c.height = TILE;
  c.getContext('2d').putImageData(new ImageData(p.data, TILE, TILE), 0, 0);
  return c;
}

/** Original 16x16 icons for non-block items (materials dropped by blocks). */
export function drawMaterialIcon(name) {
  const p = new Pixels();
  const rng = makeRng(hashString('icon:' + name));
  const lump = (base, hi, lo, cx = 7.5, cy = 8.5, rx = 5, ry = 4.2) => {
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const d = ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 + (rng() - 0.5) * 0.35;
        if (d < 1) p.set(x, y, d < 0.35 && x < cx && y < cy ? hi : d > 0.75 ? lo : shade(base, 0.9 + rng() * 0.2));
      }
    }
  };
  switch (name) {
    case 'coal': lump([46, 46, 50], [96, 96, 104], [20, 20, 22]); break;
    case 'raw_iron': lump([196, 160, 126], [232, 206, 178], [128, 96, 72]); break;
    case 'flint': {
      for (let y = 3; y < 14; y++) for (let x = 4; x < 12; x++) {
        if (Math.abs(x - 8) + Math.abs(y - 8) * 0.8 < 5.5) p.set(x, y, x + y < 14 ? [120, 120, 126] : [64, 64, 70]);
      }
      break;
    }
    case 'stick': for (let i = 2; i < 14; i++) { p.set(i, 15 - i, [150, 108, 64]); p.set(i + 1, 15 - i, [104, 74, 44]); } break;
    case 'apple': {
      lump([196, 40, 44], [240, 120, 120], [130, 20, 24], 7.5, 9.5, 5, 4.6);
      p.set(8, 3, [96, 70, 40]); p.set(8, 4, [96, 70, 40]); p.set(9, 3, [70, 150, 60]); p.set(10, 2, [70, 150, 60]);
      break;
    }
    case 'sapling': {
      for (let y = 8; y < 15; y++) p.set(8, y, [110, 80, 48]);
      lump([70, 140, 52], [120, 190, 90], [40, 92, 32], 8, 6.5, 4.5, 4);
      break;
    }
    case 'snowball': lump([236, 242, 250], [255, 255, 255], [180, 196, 214], 8, 8, 4.6, 4.6); break;
    default: lump([200, 0, 200], [255, 120, 255], [120, 0, 120]); // unknown item: obvious magenta
  }
  const c = document.createElement('canvas');
  c.width = c.height = TILE;
  c.getContext('2d').putImageData(new ImageData(p.data, TILE, TILE), 0, 0);
  return c;
}

/**
 * Original status-bar icons, 9x9 pixel art: a heart for health and a round
 * "ration bun" for food. Each comes in full, half and empty variants.
 */
export function drawStatusIcons() {
  const HEART = [
    '.##...##.',
    '####.####',
    '#########',
    '#########',
    '.#######.',
    '..#####..',
    '...###...',
    '....#....',
    '.........',
  ];
  const BUN = [
    '...###...',
    '.#######.',
    '##.#.#.##',
    '#########',
    '#########',
    '#########',
    '.#######.',
    '..#####..',
    '.........',
  ];
  const make = (shape, fill, hi, outline, part) => {
    const c = document.createElement('canvas');
    c.width = c.height = 9;
    const g = c.getContext('2d');
    for (let y = 0; y < 9; y++) {
      for (let x = 0; x < 9; x++) {
        const ch = shape[y][x];
        if (ch === '.') continue;
        const filled = part === 'full' || (part === 'half' && x < 4.5);
        g.fillStyle = filled ? (y < 3 && x > 0 && x < 4 ? hi : fill) : outline;
        g.fillRect(x, y, 1, 1);
      }
    }
    return c;
  };
  return {
    heart: {
      full: make(HEART, '#d8323c', '#ff8a8a', '#3a1418', 'full'),
      half: make(HEART, '#d8323c', '#ff8a8a', '#3a1418', 'half'),
      empty: make(HEART, '#d8323c', '#ff8a8a', '#3a1418', 'empty'),
    },
    food: {
      full: make(BUN, '#c98a3c', '#f2c27a', '#3a2814', 'full'),
      half: make(BUN, '#c98a3c', '#f2c27a', '#3a2814', 'half'),
      empty: make(BUN, '#c98a3c', '#f2c27a', '#3a2814', 'empty'),
    },
  };
}

export { mixc };
