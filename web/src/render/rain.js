// Rain streaks around the camera (original effect). Each drop falls until it
// reaches the first opaque block or water in its column, so roofs and caves
// stay dry. The number of visible drops scales with the rain level.
import * as THREE from 'three';
import { blockDef, WATER } from '../core/blocks.js';
import { WORLD_HEIGHT } from '../core/constants.js';

const DROPS = 1400;
const RADIUS = 14;
const FALL = 0.9; // blocks per frame at 60 fps, scaled by dt
const STREAK = 0.6;

export class RainRenderer {
  constructor(scene, world) {
    this.world = world;
    this.pos = new Float32Array(DROPS * 6);
    this.drops = Array.from({ length: DROPS }, () => ({ x: 0, y: -1e5, z: 0, floor: 0, speed: 1 }));
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    this.geometry = g;
    this.material = new THREE.LineBasicMaterial({ color: 0x9fb6d8, transparent: true, opacity: 0.55, depthWrite: false });
    this.lines = new THREE.LineSegments(g, this.material);
    this.lines.frustumCulled = false;
    scene.add(this.lines);
    this.tops = new Map();
  }

  /** Highest blocking y in a column (cached for the frame). */
  top(x, z) {
    const key = `${x},${z}`;
    let t = this.tops.get(key);
    if (t !== undefined) return t;
    t = -1;
    for (let y = WORLD_HEIGHT - 1; y >= 0; y--) {
      const id = this.world.getBlock(x, y, z);
      if (blockDef(id).opaque || blockDef(id).solid || id === WATER) { t = y + 1; break; }
    }
    this.tops.set(key, t);
    return t;
  }

  respawn(d, cam, fromTop) {
    d.x = cam.x + (Math.random() * 2 - 1) * RADIUS;
    d.z = cam.z + (Math.random() * 2 - 1) * RADIUS;
    d.floor = this.top(Math.floor(d.x), Math.floor(d.z));
    d.y = fromTop ? cam.y + 10 + Math.random() * 4 : cam.y - 6 + Math.random() * 20;
    d.speed = 0.85 + Math.random() * 0.3;
  }

  update(cam, rainLevel, dt, visible) {
    this.tops.clear();
    const active = visible ? Math.floor(DROPS * rainLevel) : 0;
    this.lines.visible = active > 0;
    if (!active) return;
    const step = FALL * dt * 60;
    for (let i = 0; i < DROPS; i++) {
      const d = this.drops[i];
      const j = i * 6;
      if (i >= active) {
        this.pos[j + 1] = this.pos[j + 4] = -1e5;
        continue;
      }
      if (d.y < -1e4 || Math.abs(d.x - cam.x) > RADIUS + 2 || Math.abs(d.z - cam.z) > RADIUS + 2) this.respawn(d, cam, false);
      d.y -= step * d.speed;
      if (d.y < d.floor || d.y < cam.y - 10) this.respawn(d, cam, true);
      if (d.y < d.floor) { this.pos[j + 1] = this.pos[j + 4] = -1e5; continue; } // whole column covered here
      this.pos[j] = d.x; this.pos[j + 1] = d.y; this.pos[j + 2] = d.z;
      this.pos[j + 3] = d.x; this.pos[j + 4] = d.y + STREAK; this.pos[j + 5] = d.z;
    }
    this.geometry.attributes.position.needsUpdate = true;
  }
}
