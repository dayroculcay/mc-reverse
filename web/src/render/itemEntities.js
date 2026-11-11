// Draws dropped item entities (core/itemEntity.js). Block items are small
// textured cubes; other items are flat icons. Bob, spin and the number of
// copies for bigger stacks follow MC's ItemEntityRenderer.
import * as THREE from 'three';
import { itemDef } from '../core/items.js';
import { blockDef } from '../core/blocks.js';
import { BLOCK_FACES } from './textures.js';

const CUBE = 0.25; // EntityTypes ITEM sized(0.25, 0.25)
const FLAT = 0.4;
const HOVER = 0.0625; // ITEM_MIN_HOVER_HEIGHT

/** MC ItemClusterRenderState.getRenderedAmount */
export function renderedAmount(count) {
  if (count <= 1) return 1;
  if (count <= 16) return 2;
  if (count <= 32) return 3;
  return count <= 48 ? 4 : 5;
}

export class ItemEntityRenderer {
  constructor(scene, atlas, atlasTexture, icons) {
    this.scene = scene;
    this.atlas = atlas;
    this.icons = icons;
    this.blockMaterial = new THREE.MeshBasicMaterial({ map: atlasTexture, alphaTest: 0.5 });
    this.flatMaterials = new Map();
    this.geometries = new Map();
    this.flatGeometry = new THREE.PlaneGeometry(FLAT, FLAT);
    this.groups = new Map(); // entity id → {group, item, copies}
    this.light = 1;
  }

  cubeGeometry(blockName) {
    let g = this.geometries.get(blockName);
    if (g) return g;
    g = new THREE.BoxGeometry(CUBE, CUBE, CUBE);
    const [top, side, bottom] = BLOCK_FACES[blockName].map((t) => this.atlas.uv(t));
    const uv = g.attributes.uv;
    // BoxGeometry face order: +x, -x, +y, -y, +z, -z (4 vertices each).
    const faces = [side, side, top, bottom, side, side];
    for (let f = 0; f < 6; f++) {
      const r = faces[f];
      for (let v = 0; v < 4; v++) {
        const i = f * 4 + v;
        uv.setXY(i, r.u0 + uv.getX(i) * (r.u1 - r.u0), r.v0 + uv.getY(i) * (r.v1 - r.v0));
      }
    }
    this.geometries.set(blockName, g);
    return g;
  }

  flatMaterial(name) {
    let m = this.flatMaterials.get(name);
    if (m) return m;
    const tex = new THREE.CanvasTexture(this.icons.get(name));
    tex.magFilter = tex.minFilter = THREE.NearestFilter;
    tex.generateMipmaps = false;
    tex.colorSpace = THREE.SRGBColorSpace;
    m = new THREE.MeshBasicMaterial({ map: tex, alphaTest: 0.5, side: THREE.DoubleSide });
    m.color.setScalar(this.light);
    this.flatMaterials.set(name, m);
    return m;
  }

  build(e) {
    const def = itemDef(e.item);
    const isBlock = def?.kind === 'block' && blockDef(def.block).shape !== 'cross';
    const group = new THREE.Group();
    const copies = renderedAmount(e.count);
    for (let i = 0; i < copies; i++) {
      const mesh = isBlock
        ? new THREE.Mesh(this.cubeGeometry(blockDef(def.block).name), this.blockMaterial)
        : new THREE.Mesh(this.flatGeometry, this.flatMaterial(e.item));
      if (i > 0) {
        // Deterministic scatter per entity so copies don't jitter between frames.
        const h = (k) => (Math.sin(e.id * 12.9898 + i * 78.233 + k * 37.719) * 43758.5453) % 1;
        if (isBlock) mesh.position.set(h(1) * 0.15, h(2) * 0.15, h(3) * 0.15);
        else mesh.position.set(h(1) * 0.08, h(2) * 0.08, -i * 0.04);
      }
      group.add(mesh);
    }
    this.scene.add(group);
    return { group, item: e.item, copies, isBlock };
  }

  setLight(light) {
    this.light = light;
    this.blockMaterial.color.setScalar(light);
    for (const m of this.flatMaterials.values()) m.color.setScalar(light);
  }

  update(items, alpha) {
    for (const [id, entry] of this.groups) {
      if (!items.has(id)) {
        this.scene.remove(entry.group);
        this.groups.delete(id);
      }
    }
    for (const e of items.values()) {
      let entry = this.groups.get(e.id);
      if (entry && (entry.item !== e.item || entry.copies !== renderedAmount(e.count))) {
        this.scene.remove(entry.group);
        entry = null;
      }
      if (!entry) {
        entry = this.build(e);
        this.groups.set(e.id, entry);
      }
      const t = e.age + alpha;
      const bob = Math.sin(t / 10 + e.bobOffset) * 0.1 + 0.1; // MC ItemEntityRenderer
      const lift = (entry.isBlock ? CUBE / 2 : FLAT / 2) + HOVER;
      entry.group.position.set(
        e.prevX + (e.x - e.prevX) * alpha,
        e.prevY + (e.y - e.prevY) * alpha + bob + lift,
        e.prevZ + (e.z - e.prevZ) * alpha,
      );
      entry.group.rotation.y = t / 20 + e.bobOffset; // MC ItemEntity.getSpin
    }
  }
}
