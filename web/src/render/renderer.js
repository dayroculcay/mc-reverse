// Three.js view of a Simulation. Reads world and player state, never writes it.
import * as THREE from 'three';
import { CHUNK_SIZE, PHYS, REACH } from '../core/constants.js';
import { chunkKey, toChunkCoord } from '../core/chunk.js';
import { eyeHeight, lookVector } from '../core/player.js';
import { raycast } from '../core/raycast.js';
import { crackStage } from '../core/interaction.js';
import { skyLightFactor, skyColorFactor } from '../core/daytime.js';
import { buildAtlas, buildCrackCanvases } from './textures.js';
import { meshChunk } from './mesher.js';
import { Particles } from './particles.js';
import { Icons } from './icons.js';
import { ItemEntityRenderer } from './itemEntities.js';

const SKY = new THREE.Color(0x9cc8f0);
const NIGHT_SKY = new THREE.Color(0x070b1c); // demo choice: MC's sky goes to black; a deep blue reads better
const WATER_FOG = new THREE.Color(0x2a4f9a);
const BASE_FOV = 70;
const MESH_BUDGET_MS = 8; // time per frame spent rebuilding chunk meshes

function canvasTexture(canvas) {
  const t = new THREE.CanvasTexture(canvas);
  t.magFilter = THREE.NearestFilter;
  t.minFilter = THREE.NearestFilter;
  t.generateMipmaps = false;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export class WorldRenderer {
  constructor(canvas, sim, playerId) {
    this.sim = sim;
    this.world = sim.world;
    this.playerId = playerId;

    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.scene = new THREE.Scene();
    this.scene.background = SKY.clone();
    const far = sim.loadRadius * CHUNK_SIZE;
    this.fogFar = far - 8;
    this.scene.fog = new THREE.Fog(SKY.clone(), far * 0.55, this.fogFar);
    this.camera = new THREE.PerspectiveCamera(BASE_FOV, 1, 0.05, far + 32);
    this.camera.rotation.order = 'YXZ';
    this.fov = BASE_FOV;
    this.eye = PHYS.eyeHeight;

    this.atlas = buildAtlas();
    const map = canvasTexture(this.atlas.canvas);
    this.icons = new Icons(this.atlas);
    this.materials = {
      opaque: new THREE.MeshBasicMaterial({ map, vertexColors: true }),
      cutout: new THREE.MeshBasicMaterial({ map, vertexColors: true, alphaTest: 0.5, side: THREE.DoubleSide }),
      translucent: new THREE.MeshBasicMaterial({
        map, vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide,
      }),
    };

    this.chunkMeshes = new Map(); // key -> {group, version}
    this.dirty = new Set();
    for (const c of this.world.chunks.values()) this.markDirty(c.cx, c.cz, true);
    this.unsubscribe = this.world.on((e) => this.onWorldEvent(e));

    this.buildHighlight();
    this.particles = new Particles(this.scene, this.atlas, this.world);
    this.itemEntities = new ItemEntityRenderer(this.scene, this.atlas, map, this.icons);
    this.bobbing = true; // view bobbing while walking (B toggles)
    this.bob = 0;
    this.resize();
    window.addEventListener('resize', () => this.resize());
  }

  // ---- chunk meshes -----------------------------------------------------------

  markDirty(cx, cz, withNeighbours = false) {
    if (this.world.isChunkLoaded(cx, cz)) this.dirty.add(chunkKey(cx, cz));
    if (withNeighbours) {
      for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        if (this.world.isChunkLoaded(cx + dx, cz + dz)) this.dirty.add(chunkKey(cx + dx, cz + dz));
      }
    }
  }

  onWorldEvent(e) {
    if (e.type === 'chunkLoaded') this.markDirty(e.cx, e.cz, true);
    else if (e.type === 'chunkUnloaded') this.disposeChunk(chunkKey(e.cx, e.cz));
    else if (e.type === 'blockChanged') {
      this.markDirty(e.cx, e.cz);
      // Border blocks change what the neighbour chunk shows too (faces, AO).
      if (e.lx === 0) this.markDirty(e.cx - 1, e.cz);
      if (e.lx === CHUNK_SIZE - 1) this.markDirty(e.cx + 1, e.cz);
      if (e.lz === 0) this.markDirty(e.cx, e.cz - 1);
      if (e.lz === CHUNK_SIZE - 1) this.markDirty(e.cx, e.cz + 1);
      // Rebuild edited chunks right away so the change appears this frame.
      this.rebuildPending = true;
    }
  }

  disposeChunk(key) {
    const entry = this.chunkMeshes.get(key);
    if (!entry) return;
    this.scene.remove(entry.group);
    for (const m of entry.group.children) m.geometry.dispose();
    this.chunkMeshes.delete(key);
    this.dirty.delete(key);
  }

  buildChunk(key) {
    const [cx, cz] = key.split(',').map(Number);
    const chunk = this.world.getChunk(cx, cz);
    if (!chunk) return;
    this.disposeChunk(key);
    const data = meshChunk(this.world, chunk, this.atlas);
    const group = new THREE.Group();
    group.position.set(cx * CHUNK_SIZE, 0, cz * CHUNK_SIZE);
    for (const pass of ['opaque', 'cutout', 'translucent']) {
      const d = data[pass];
      if (!d) continue;
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(d.position, 3));
      g.setAttribute('uv', new THREE.BufferAttribute(d.uv, 2));
      g.setAttribute('color', new THREE.BufferAttribute(d.color, 3));
      g.setIndex(new THREE.BufferAttribute(d.index, 1));
      g.computeBoundingSphere();
      const mesh = new THREE.Mesh(g, this.materials[pass]);
      if (pass === 'translucent') mesh.renderOrder = 1;
      group.add(mesh);
    }
    this.scene.add(group);
    this.chunkMeshes.set(key, { group });
  }

  /** Rebuild dirty chunks, nearest to the player first, within a time budget. */
  rebuildDirty(px, pz) {
    if (!this.dirty.size) return;
    const pcx = toChunkCoord(px), pcz = toChunkCoord(pz);
    const order = [...this.dirty].map((k) => {
      const [cx, cz] = k.split(',').map(Number);
      return [(cx - pcx) ** 2 + (cz - pcz) ** 2, k];
    }).sort((a, b) => a[0] - b[0]);
    const start = performance.now();
    const urgent = this.rebuildPending;
    this.rebuildPending = false;
    for (const [dist, key] of order) {
      // Edits near the player are always rebuilt immediately; the rest wait for budget.
      if (performance.now() - start > MESH_BUDGET_MS && !(urgent && dist <= 2)) break;
      this.dirty.delete(key);
      this.buildChunk(key);
    }
  }

  // ---- block highlight and cracks --------------------------------------------

  buildHighlight() {
    const box = new THREE.BoxGeometry(1.002, 1.002, 1.002);
    this.highlight = new THREE.LineSegments(
      new THREE.EdgesGeometry(box),
      new THREE.LineBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.45 }),
    );
    this.highlight.visible = false;
    this.scene.add(this.highlight);

    this.crackTextures = buildCrackCanvases().map(canvasTexture);
    this.crack = new THREE.Mesh(
      new THREE.BoxGeometry(1.004, 1.004, 1.004),
      new THREE.MeshBasicMaterial({
        map: this.crackTextures[0], transparent: true, depthWrite: false,
        polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
      }),
    );
    this.crack.visible = false;
    this.scene.add(this.crack);
  }

  // ---- per frame ------------------------------------------------------------------

  resize() {
    const w = window.innerWidth, h = window.innerHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  /**
   * @param alpha  0..1 progress between the last tick and the next (interpolation)
   * @param view   {yaw, pitch} from the input controller (newer than the last tick)
   * @param dt     seconds since the last frame
   */
  render(alpha, view, dt) {
    const p = this.sim.players.get(this.playerId);
    if (!p) return;
    const x = p.prevX + (p.x - p.prevX) * alpha;
    const y = p.prevY + (p.y - p.prevY) * alpha;
    const z = p.prevZ + (p.z - p.prevZ) * alpha;
    const k = 1 - Math.exp(-dt * 20);
    this.eye += (eyeHeight(p) - this.eye) * k;
    this.camera.position.set(x, y + this.eye, z);
    this.camera.rotation.set(view.pitch, view.yaw, 0);

    // View bobbing: sway with distance walked, scaled by how fast we move on the ground.
    const step = Math.hypot(p.x - p.prevX, p.z - p.prevZ);
    const target = this.bobbing && p.onGround ? Math.min(0.1, step) : 0;
    this.bob += (target - this.bob) * (1 - Math.exp(-dt * 10));
    if (this.bob > 1e-4) {
      const phase = (p.prevWalkDist + (p.walkDist - p.prevWalkDist) * alpha) * Math.PI;
      this.camera.translateX(Math.sin(phase) * this.bob * 0.5);
      this.camera.translateY(-Math.abs(Math.cos(phase) * this.bob));
      this.camera.rotation.z = Math.sin(phase) * this.bob * 0.06;
    }

    // FOV widening (MC AbstractClientPlayer.getFieldOfViewModifier): x1.1 while
    // flying, and (speed/walkSpeed + 1) / 2 = 1.15 while sprinting.
    const targetFov = BASE_FOV * (p.flying ? 1.1 : 1) * (p.sprinting ? 1.15 : 1);
    if (Math.abs(targetFov - this.fov) > 0.01) {
      this.fov += (targetFov - this.fov) * (1 - Math.exp(-dt * 10));
      this.camera.fov = this.fov;
      this.camera.updateProjectionMatrix();
    }

    // Day/night: dim sky-lit blocks and fade the sky (core/daytime.js).
    const light = skyLightFactor(this.sim.dayTime);
    if (light !== this.light) {
      this.light = light;
      for (const m of Object.values(this.materials)) m.color.setScalar(light);
      this.particles.points.material.color.setScalar(light);
      this.itemEntities.setLight(light);
    }
    const skyNow = this.skyNow ?? (this.skyNow = new THREE.Color());
    skyNow.copy(NIGHT_SKY).lerp(SKY, skyColorFactor(this.sim.dayTime));

    // Underwater fog.
    const fog = this.scene.fog;
    if (p.eyeInWater) {
      fog.color.copy(WATER_FOG).multiplyScalar(light); fog.near = 1; fog.far = 24;
      this.scene.background.copy(fog.color);
    } else {
      fog.color.copy(skyNow); fog.near = this.fogFar * 0.55; fog.far = this.fogFar;
      this.scene.background.copy(skyNow);
    }

    this.rebuildDirty(x, z);

    // Highlight follows the camera every frame; the tick uses the same ray.
    const d = lookVector(view.yaw, view.pitch);
    const hit = raycast(this.world, x, y + this.eye, z, d.x, d.y, d.z, REACH);
    this.target = hit;
    if (hit) {
      this.highlight.position.set(hit.x + 0.5, hit.y + 0.5, hit.z + 0.5);
      this.highlight.visible = true;
    } else this.highlight.visible = false;

    const stage = crackStage(p);
    if (stage >= 0) {
      this.crack.position.set(p.mining.x + 0.5, p.mining.y + 0.5, p.mining.z + 0.5);
      this.crack.material.map = this.crackTextures[stage];
      this.crack.visible = true;
    } else this.crack.visible = false;

    this.particles.update(dt);
    this.itemEntities.update(this.sim.items, alpha);
    this.renderer.render(this.scene, this.camera);
  }

  stats() {
    const info = this.renderer.info.render;
    return { meshes: this.chunkMeshes.size, pending: this.dirty.size, triangles: info.triangles, calls: info.calls };
  }
}
