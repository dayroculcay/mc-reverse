// 2D icons for any item (hotbar, inventory, dropped flat items). Cached per item.
import { itemDef } from '../core/items.js';
import { blockDef } from '../core/blocks.js';
import { BLOCK_FACES, drawToolIcon, drawMaterialIcon } from './textures.js';

/** Small isometric cube drawn from the block's atlas tiles. */
function cubeIcon(atlas, blockName, size = 32) {
  const [top, side] = BLOCK_FACES[blockName];
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d');
  g.imageSmoothingEnabled = false;
  const s = size / 32;
  const t = atlas.tileCanvas(top), sd = atlas.tileCanvas(side);
  const face = (img, a, b, cc, d, e, f, dark) => {
    g.save();
    g.setTransform(a * s, b * s, cc * s, d * s, e * s, f * s);
    g.drawImage(img, 0, 0);
    if (dark) {
      g.fillStyle = `rgba(0,0,0,${dark})`;
      g.fillRect(0, 0, 16, 16);
    }
    g.restore();
  };
  face(t, 0.875, 0.4375, -0.875, 0.4375, 16, 1, 0); // top
  face(sd, 0.875, 0.4375, 0, 1, 2, 8, 0.2); // left
  face(sd, 0.875, -0.4375, 0, 1, 16, 15, 0.4); // right
  return c;
}

export class Icons {
  constructor(atlas) {
    this.atlas = atlas;
    this.cache = new Map();
  }

  /** Canvas icon for an item name (16x16 for flat items, 32x32 for blocks). */
  get(name) {
    let c = this.cache.get(name);
    if (c) return c;
    const def = itemDef(name);
    if (def?.kind === 'block' && blockDef(def.block).shape === 'cross') {
      c = document.createElement('canvas');
      c.width = c.height = 32;
      const g = c.getContext('2d');
      g.imageSmoothingEnabled = false;
      g.drawImage(this.atlas.tileCanvas(BLOCK_FACES[blockDef(def.block).name][1]), 0, 0, 32, 32);
    } else if (def?.kind === 'block') c = cubeIcon(this.atlas, blockDef(def.block).name);
    else if (def?.kind === 'tool') c = drawToolIcon(def.toolType);
    else c = drawMaterialIcon(name);
    this.cache.set(name, c);
    return c;
  }
}
