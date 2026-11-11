// Small block-debris particles for breaking and mining. Colours are sampled
// from the block's own texture tile, so debris matches the block.
import * as THREE from 'three';
import { blockDef } from '../core/blocks.js';
import { BLOCK_FACES, TILE } from './textures.js';

const MAX = 600;
const GRAVITY = 18; // blocks / s²

export class Particles {
  constructor(scene, atlas, world) {
    this.world = world;
    this.atlas = atlas;
    this.palettes = new Map(); // block name → [[r,g,b], ...]
    this.pos = new Float32Array(MAX * 3);
    this.col = new Float32Array(MAX * 3);
    this.vel = new Float32Array(MAX * 3);
    this.life = new Float32Array(MAX); // seconds left; 0 = free
    this.next = 0;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('color', new THREE.BufferAttribute(this.col, 3).setUsage(THREE.DynamicDrawUsage));
    this.geometry = g;
    this.points = new THREE.Points(g, new THREE.PointsMaterial({ size: 0.11, vertexColors: true, sizeAttenuation: true }));
    this.points.frustumCulled = false;
    scene.add(this.points);
    for (let i = 0; i < MAX; i++) this.pos[i * 3 + 1] = -1e5; // park unused particles out of sight
  }

  palette(name) {
    let p = this.palettes.get(name);
    if (p) return p;
    const tile = this.atlas.tileCanvas(BLOCK_FACES[name][1]);
    const data = tile.getContext('2d').getImageData(0, 0, TILE, TILE).data;
    p = [];
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] > 128) p.push([(data[i] / 255) ** 2.2, (data[i + 1] / 255) ** 2.2, (data[i + 2] / 255) ** 2.2]);
    }
    if (!p.length) p.push([0.8, 0.85, 0.9]);
    this.palettes.set(name, p);
    return p;
  }

  spawn(x, y, z, vx, vy, vz, color, life) {
    const i = this.next;
    this.next = (this.next + 1) % MAX;
    this.pos.set([x, y, z], i * 3);
    this.vel.set([vx, vy, vz], i * 3);
    this.col.set(color, i * 3);
    this.life[i] = life;
  }

  /** Debris burst filling the block (on break). */
  burst(bx, by, bz, blockId, count = 24) {
    const def = blockDef(blockId);
    if (!BLOCK_FACES[def.name] || def.liquid) return;
    const pal = this.palette(def.name);
    for (let n = 0; n < count; n++) {
      const ox = Math.random(), oy = Math.random(), oz = Math.random();
      this.spawn(
        bx + ox, by + oy, bz + oz,
        (ox - 0.5) * 3, 1.5 + Math.random() * 2.5, (oz - 0.5) * 3,
        pal[Math.floor(Math.random() * pal.length)], 0.5 + Math.random() * 0.5,
      );
    }
  }

  /** A couple of chips flying off the struck face (while mining). */
  chips(bx, by, bz, blockId, face) {
    const def = blockDef(blockId);
    if (!BLOCK_FACES[def.name] || def.liquid || !face) return;
    const pal = this.palette(def.name);
    for (let n = 0; n < 3; n++) {
      // A random point on the face, nudged just outside it.
      const r = () => 0.1 + Math.random() * 0.8;
      const px = face.x ? (face.x > 0 ? 1.02 : -0.02) : r();
      const py = face.y ? (face.y > 0 ? 1.02 : -0.02) : r();
      const pz = face.z ? (face.z > 0 ? 1.02 : -0.02) : r();
      this.spawn(
        bx + px, by + py, bz + pz,
        face.x * 1.5 + (Math.random() - 0.5), 1 + Math.random() * 1.5 + face.y, face.z * 1.5 + (Math.random() - 0.5),
        pal[Math.floor(Math.random() * pal.length)], 0.3 + Math.random() * 0.3,
      );
    }
  }

  update(dt) {
    const { pos, vel, life, world } = this;
    let any = false;
    for (let i = 0; i < MAX; i++) {
      if (life[i] <= 0) continue;
      any = true;
      life[i] -= dt;
      const j = i * 3;
      if (life[i] <= 0) {
        pos[j + 1] = -1e5;
        continue;
      }
      vel[j + 1] -= GRAVITY * dt;
      const nx = pos[j] + vel[j] * dt, ny = pos[j + 1] + vel[j + 1] * dt, nz = pos[j + 2] + vel[j + 2] * dt;
      if (blockDef(world.getBlock(Math.floor(nx), Math.floor(ny), Math.floor(nz))).solid) {
        // Hit something: stop and slide a little, like settling dust.
        vel[j] *= 0.3; vel[j + 1] = 0; vel[j + 2] *= 0.3;
      } else {
        pos[j] = nx; pos[j + 1] = ny; pos[j + 2] = nz;
      }
    }
    if (any || this.wasActive) {
      this.geometry.attributes.position.needsUpdate = true;
      this.geometry.attributes.color.needsUpdate = true;
    }
    this.wasActive = any;
  }

  handleEvents(events) {
    for (const e of events) {
      if (e.type === 'blockBroken') this.burst(e.x, e.y, e.z, e.block);
      else if (e.type === 'explosion') {
        for (let n = 0; n < 90; n++) {
          const a = Math.random() * Math.PI * 2, u = Math.random() * 2 - 1, s = Math.sqrt(1 - u * u), v = 3 + Math.random() * 5;
          const g = 0.25 + Math.random() * 0.5;
          this.spawn(e.x, e.y, e.z, Math.cos(a) * s * v, u * v + 2, Math.sin(a) * s * v, [g, g, g], 0.5 + Math.random() * 0.7);
        }
      } else if (e.type === 'mobDeath') {
        for (let n = 0; n < 24; n++) {
          this.spawn(e.x + Math.random() - 0.5, e.y + Math.random(), e.z + Math.random() - 0.5,
            (Math.random() - 0.5) * 1.5, 1 + Math.random() * 2, (Math.random() - 0.5) * 1.5, [0.85, 0.85, 0.85], 0.5 + Math.random() * 0.4);
        }
      }
      else if (e.type === 'blockHit') this.chips(e.x, e.y, e.z, e.block, e.face);
    }
  }
}
