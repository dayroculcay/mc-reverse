// Three.js view of a Simulation. Reads world and player state, never writes it.
import * as THREE from 'three';
import { CHUNK_SIZE, PHYS, REACH } from '../core/constants.js';
import { chunkKey, toChunkCoord } from '../core/chunk.js';
import { eyeHeight, lookVector } from '../core/player.js';
import { raycast } from '../core/raycast.js';
import { crackStage } from '../core/interaction.js';
import { skyLightFactor, skyColorFactor, sunDirection } from '../core/daytime.js';
import { buildAtlas, buildCrackCanvases } from './textures.js';
import { meshChunk } from './mesher.js';
import { Particles } from './particles.js';
import { Icons } from './icons.js';
import { ItemEntityRenderer } from './itemEntities.js';
import { PlayerModel, ROVER_PALETTES } from './playerModel.js';
import { HandRenderer } from './hand.js';
import { SkyRenderer } from './sky.js';
import { MobRenderer } from './mobs.js';
import { RainRenderer } from './rain.js';
import { CloudRenderer } from './clouds.js';
import { rainyLightFactor, rainySky, rainyFog } from '../core/weather.js';
import { blockDef } from '../core/blocks.js';
import { swingProgress } from '../core/player.js';

const SKY = new THREE.Color(0x9cc8f0);
const NIGHT_SKY = new THREE.Color(0x070b1c);
const HORIZON_DAY = new THREE.Color(0xc8e0f5); // horizon is paler than the zenith (demo choice)
const HORIZON_NIGHT = new THREE.Color(0x111a33);
const DUSK_GLOW = new THREE.Color(0xff8a3d); // demo choice: warm horizon glow at sunrise/sunset // demo choice: MC's sky goes to black; a deep blue reads better
const WATER_FOG = new THREE.Color(0x2a4f9a);
const BASE_FOV = 70;
const MESH_BUDGET_MS = 8; // time per frame spent rebuilding chunk meshes
const THIRD_PERSON_DISTANCE = 4; // MC Camera DEFAULT_CAMERA_DISTANCE
export const CAMERA_MODES = ['first person', 'third person (back)', 'third person (front)']; // MC CameraType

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
    this.hand = new HandRenderer(this.atlas, map, this.icons);
    this.sky = new SkyRenderer(this.scene);
    this.mobRenderer = new MobRenderer(this.scene);
    this.rain = new RainRenderer(this.scene, this.world);
    this.clouds = new CloudRenderer(this.scene);
    this.playerModels = new Map(); // player id → PlayerModel
    this.cameraMode = 0; // index into CAMERA_MODES (F5 cycles)
    // Lights only affect the Lambert-shaded player models; blocks bake their shading.
    this.ambient = new THREE.AmbientLight(0xffffff, 0.75);
    this.sun = new THREE.DirectionalLight(0xffffff, 1.1);
    this.sun.position.set(0.4, 1, 0.3);
    this.scene.add(this.ambient, this.sun);
    this.renderer.autoClear = false; // world, then the hand on top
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
    this.hand?.setAspect(w / h);
  }

  cycleCamera() {
    this.cameraMode = (this.cameraMode + 1) % CAMERA_MODES.length;
    return CAMERA_MODES[this.cameraMode];
  }

  /**
   * Third-person distance with wall clipping (MC Camera.getMaxZoom): cast 8
   * rays from points 0.1 around the eye and stop at the nearest hit.
   */
  maxZoom(ex, ey, ez, dir, dist) {
    const solid = (id) => blockDef(id).solid || blockDef(id).opaque;
    for (let i = 0; i < 8; i++) {
      const ox = ((i & 1) * 2 - 1) * 0.1, oy = (((i >> 1) & 1) * 2 - 1) * 0.1, oz = (((i >> 2) & 1) * 2 - 1) * 0.1;
      const hit = raycast(this.world, ex + ox, ey + oy, ez + oz, dir.x, dir.y, dir.z, dist, solid);
      if (hit && hit.distance < dist) dist = hit.distance;
    }
    return Math.max(0, dist - 0.05);
  }

  /** Create, pose and remove models for every player (yourself only in third person). */
  updatePlayerModels(alpha, view) {
    let index = 0;
    for (const [id, p] of this.sim.players) {
      const colorIndex = (Number.isInteger(p.color) ? p.color : index) % ROVER_PALETTES.length;
      let model = this.playerModels.get(id);
      if (model && model.colorIndex !== colorIndex) {
        this.scene.remove(model.root);
        model.dispose();
        model = null;
      }
      if (!model) {
        model = new PlayerModel(ROVER_PALETTES[colorIndex]);
        model.colorIndex = colorIndex;
        this.playerModels.set(id, model);
        this.scene.add(model.root);
      }
      index++;
      const local = id === this.playerId;
      if (!local) model.setName(p.name ?? id);
      if (p.dead && !local) {
        model.root.visible = false;
        continue;
      }
      model.root.visible = !local || this.cameraMode !== 0;
      if (!model.root.visible) continue;
      model.update({
        x: p.prevX + (p.x - p.prevX) * alpha,
        y: p.prevY + (p.y - p.prevY) * alpha,
        z: p.prevZ + (p.z - p.prevZ) * alpha,
        yaw: local ? view.yaw : p.yaw,
        pitch: local ? view.pitch : p.pitch,
        walkPos: p.prevWalkAnimPos + (p.walkAnimPos - p.prevWalkAnimPos) * alpha,
        walkSpeed: p.prevWalkAnimSpeed + (p.walkAnimSpeed - p.prevWalkAnimSpeed) * alpha,
        swing: swingProgress(p, alpha),
        crouching: p.crouching,
        flying: p.flying,
      });
    }
    for (const [id, model] of this.playerModels) {
      if (!this.sim.players.has(id)) {
        this.scene.remove(model.root);
        model.dispose();
        this.playerModels.delete(id);
      }
    }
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
    this.bobOffset = { x: 0, y: 0 };
    if (this.bob > 1e-4 && this.cameraMode === 0) {
      const phase = (p.prevWalkDist + (p.walkDist - p.prevWalkDist) * alpha) * Math.PI;
      this.bobOffset = { x: Math.sin(phase) * this.bob * 0.5, y: -Math.abs(Math.cos(phase) * this.bob) };
      this.camera.translateX(this.bobOffset.x);
      this.camera.translateY(this.bobOffset.y);
      this.camera.rotation.z = Math.sin(phase) * this.bob * 0.06;
    }

    // Hurt tilt: a quick sideways roll right after taking damage (original effect).
    if (p.hurtTime < 10 && p.lastHurt > 0) {
      const t = (p.hurtTime + alpha) / 10;
      this.camera.rotation.z += Math.sin(t * Math.PI) * (1 - t) * 0.25;
    }
    if (p.dead) this.camera.rotation.z = 0.35; // lying on the ground

    // F5 third-person views: pull the camera back (or around to the front).
    if (this.cameraMode !== 0) {
      const f = lookVector(view.yaw, view.pitch);
      const front = this.cameraMode === 2;
      const dir = front ? f : { x: -f.x, y: -f.y, z: -f.z };
      const dist = this.maxZoom(x, y + this.eye, z, dir, THIRD_PERSON_DISTANCE);
      this.camera.position.set(x + dir.x * dist, y + this.eye + dir.y * dist, z + dir.z * dist);
      if (front) this.camera.rotation.set(-view.pitch, view.yaw + Math.PI, 0);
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
    const rainLevel = this.sim.weather?.rainLevel ?? 0;
    const light = rainyLightFactor(skyLightFactor(this.sim.dayTime), rainLevel);
    if (light !== this.light) {
      this.light = light;
      for (const m of Object.values(this.materials)) m.color.setScalar(light);
      this.particles.points.material.color.setScalar(light);
      this.itemEntities.setLight(light);
      this.ambient.intensity = 0.75 * light;
      this.sun.intensity = 1.1 * light;
    }
    const skyNow = this.skyNow ?? (this.skyNow = new THREE.Color());
    const dayMix = skyColorFactor(this.sim.dayTime);
    skyNow.copy(NIGHT_SKY).lerp(SKY, dayMix); // zenith
    const horizon = this.horizonNow ?? (this.horizonNow = new THREE.Color());
    horizon.copy(HORIZON_NIGHT).lerp(HORIZON_DAY, dayMix);
    // Warm glow toward the sun while it is close to the horizon (within ~20°).
    const sunDir = sunDirection(this.sim.dayTime);
    const glow = Math.max(0, 1 - Math.abs(sunDir.y) / 0.35);
    const fogColor = this.fogNow ?? (this.fogNow = new THREE.Color());
    fogColor.copy(horizon).lerp(DUSK_GLOW, 0.25 * glow * (1 - rainLevel));
    if (rainLevel > 0) {
      // WeatherAttributes.RAIN: sky blends to grey, fog darkens.
      rainySky(skyNow, rainLevel);
      rainySky(horizon, rainLevel);
      rainyFog(fogColor, rainLevel);
    }

    // Underwater fog.
    const fog = this.scene.fog;
    if (p.eyeInWater) {
      fog.color.copy(WATER_FOG).multiplyScalar(light); fog.near = 1; fog.far = 24;
      this.scene.background.copy(fog.color);
    } else {
      fog.color.copy(fogColor); fog.near = this.fogFar * 0.55; fog.far = this.fogFar;
      this.scene.background.copy(fogColor); // only seen if the dome is hidden
    }

    this.rebuildDirty(x, z);
    this.sky.update(this.camera, this.sim.dayTime, !p.eyeInWater, { zenith: skyNow, horizon, glow: glow * 0.85 * (1 - rainLevel * 0.8), sunDir, rain: rainLevel });
    this.rain.update(this.camera.position, rainLevel, dt, !p.eyeInWater);
    this.clouds.update(this.camera, this.sim.dayTime + alpha, light, rainLevel, !p.eyeInWater);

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
    this.mobRenderer.update(this.sim.mobs, alpha);
    this.mobRenderer.updateArrows(this.sim.projectiles, alpha);
    this.updatePlayerModels(alpha, view);
    this.renderer.clear();
    this.renderer.render(this.scene, this.camera);
    if (this.cameraMode === 0 && this.showHand !== false) {
      this.hand.update(p, alpha, dt, this.bobOffset, this.light ?? 1);
      this.renderer.clearDepth();
      this.renderer.render(this.hand.scene, this.hand.camera);
    }
  }

  stats() {
    const info = this.renderer.info.render;
    return { meshes: this.chunkMeshes.size, pending: this.dirty.size, triangles: info.triangles, calls: info.calls };
  }
}
