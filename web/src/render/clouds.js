// Clouds (NOTES.md §4.15): a flat layer of blocky clouds that drifts along +X
// at MC's speed (CloudRenderer: 0.03 blocks per tick). The pattern is original:
// seeded noise thresholded into square cells. Driven by the shared game time,
// so every player sees the same clouds in the same places.
import * as THREE from 'three';
import { Fbm, hashString } from '../core/noise.js';

export const CLOUD_HEIGHT = 118; // MC uses 192.33 in a 384-high world; scaled to sit above our peaks
export const CLOUD_DRIFT = 0.03; // blocks per tick
const CELL = 8; // blocks per cloud cell
const GRID = 128; // cells in the repeating pattern (1024 blocks)

function cloudCanvas() {
  const c = document.createElement('canvas');
  c.width = c.height = GRID;
  const g = c.getContext('2d');
  const n = new Fbm(hashString('clouds'), { octaves: 3, scale: 14 });
  const img = g.createImageData(GRID, GRID);
  for (let y = 0; y < GRID; y++) {
    for (let x = 0; x < GRID; x++) {
      // Sample on a torus so the pattern tiles seamlessly.
      const a = (x / GRID) * Math.PI * 2, b = (y / GRID) * Math.PI * 2;
      const v = n.sample(Math.cos(a) * 20, Math.sin(a) * 20 + Math.cos(b) * 20, Math.sin(b) * 20);
      const i = (y * GRID + x) * 4;
      img.data[i] = img.data[i + 1] = img.data[i + 2] = 255;
      img.data[i + 3] = v > 0.12 ? 210 : 0;
    }
  }
  g.putImageData(img, 0, 0);
  return c;
}

export class CloudRenderer {
  constructor(scene) {
    const tex = new THREE.CanvasTexture(cloudCanvas());
    tex.magFilter = THREE.NearestFilter;
    tex.minFilter = THREE.NearestFilter;
    tex.generateMipmaps = false;
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    this.texture = tex;
    this.size = GRID * CELL;
    this.material = new THREE.MeshBasicMaterial({
      map: tex, transparent: true, opacity: 0.85, depthWrite: false, side: THREE.DoubleSide, fog: true,
    });
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(this.size, this.size), this.material);
    this.mesh.rotation.x = -Math.PI / 2;
    this.mesh.renderOrder = 2;
    scene.add(this.mesh);
  }

  /**
   * @param camera   world camera (the layer stays centred over it)
   * @param time     sim.dayTime in ticks (shared by all players)
   * @param light    sky light factor (dims clouds at night)
   * @param rain     rain level 0..1 (greyer, heavier clouds)
   */
  update(camera, time, light, rain, visible) {
    this.mesh.visible = visible;
    if (!visible) return;
    const cx = camera.position.x, cz = camera.position.z;
    this.mesh.position.set(cx, CLOUD_HEIGHT, cz);
    // World-space texture offset: the pattern drifts +X with time but stays fixed in the world.
    const drift = time * CLOUD_DRIFT;
    this.texture.offset.set((cx - drift) / this.size, -cz / this.size);
    const b = Math.max(0.18, light) * (1 - 0.35 * rain);
    this.material.color.setRGB(b, b, b * (1.02 - 0.05 * rain));
    this.material.opacity = 0.85 + 0.1 * rain;
  }
}
