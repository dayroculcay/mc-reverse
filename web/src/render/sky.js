// Sun, moon and stars (NOTES.md §4.7). Motion follows MC's day timeline
// (core/daytime.js); the artwork is original and drawn in code: a round pixel
// sun with a soft halo, a pale cratered moon shaded for its phase, and a
// scattered star field. Everything follows the camera so it stays "at infinity".
import * as THREE from 'three';
import { sunAngle, starBrightness, moonPhase } from '../core/daytime.js';
import { makeRng, hashString } from '../core/noise.js';

const SKY_RADIUS = 90; // inside the camera's far plane; drawn first so terrain covers it
const STAR_COUNT = 900;

function canvasTexture(canvas) {
  const t = new THREE.CanvasTexture(canvas);
  t.magFilter = THREE.NearestFilter;
  t.minFilter = THREE.NearestFilter;
  t.generateMipmaps = false;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** 32x32 pixel sun: bright core, warm rim, stepped halo. */
function drawSun() {
  const n = 32, c = document.createElement('canvas');
  c.width = c.height = n;
  const g = c.getContext('2d');
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const d = Math.hypot(x + 0.5 - n / 2, y + 0.5 - n / 2);
      let col = null;
      if (d < 5) col = 'rgba(255,244,170,1)'; // warm yellow core
      else if (d < 7.5) col = 'rgba(255,222,92,1)';
      else if (d < 9) col = 'rgba(255,178,48,1)'; // orange-gold rim
      else if (d < 12) col = 'rgba(255,200,80,0.45)';
      else if (d < 15.5) col = 'rgba(255,190,70,0.18)';
      if (col) {
        g.fillStyle = col;
        g.fillRect(x, y, 1, 1);
      }
    }
  }
  return c;
}

/**
 * 16x16 pixel moon for one of 8 phases (0 = full, 4 = new). The lit part is
 * the disc minus a shifted "shadow" disc, which gives gibbous and crescent shapes.
 */
function drawMoon(phase) {
  const n = 16, r = 6.2, c = document.createElement('canvas');
  c.width = c.height = n;
  const g = c.getContext('2d');
  const rng = makeRng(hashString('moon'));
  const craters = Array.from({ length: 5 }, () => [4 + rng() * 8, 4 + rng() * 8, 0.8 + rng() * 1.2]);
  // How far the shadow disc is offset: 0 = covers fully (new), 2r = none (full).
  const k = phase <= 4 ? phase / 4 : (8 - phase) / 4; // 0 full → 1 new
  const offset = (1 - k) * 2 * r;
  const waning = phase > 0 && phase < 4; // shadow comes from the east side, then the west
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const px = x + 0.5 - n / 2, py = y + 0.5 - n / 2;
      if (Math.hypot(px, py) > r) continue;
      const sx = waning ? px + offset : px - offset;
      const inShadow = phase !== 0 && Math.hypot(sx, py) < r;
      const crater = craters.some(([cx, cy, cr]) => Math.hypot(x - cx, y - cy) < cr);
      const base = crater ? 196 : 226;
      g.fillStyle = inShadow ? 'rgba(40,48,72,0.55)' : `rgb(${base},${base + 4},${base + 14})`;
      g.fillRect(x, y, 1, 1);
    }
  }
  return c;
}

// Gradient dome: zenith colour overhead, horizon colour at eye level, and a
// warm glow toward the sun when it is low (demo choice, not from MC).
const DOME_VERTEX = `
  varying vec3 vDir;
  void main() {
    vDir = normalize(position);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }`;
const DOME_FRAGMENT = `
  uniform vec3 uZenith;
  uniform vec3 uHorizon;
  uniform vec3 uGlow;
  uniform float uGlowStrength;
  uniform vec3 uSunDir;
  varying vec3 vDir;
  void main() {
    float up = clamp(vDir.y, -1.0, 1.0);
    vec3 col = mix(uHorizon, uZenith, smoothstep(0.0, 0.55, up));
    if (up < 0.0) col = mix(uHorizon, uHorizon * 0.8, smoothstep(0.0, -0.4, up));
    vec2 toSun = normalize(uSunDir.xz + vec2(1e-5));
    vec2 horiz = normalize(vDir.xz + vec2(1e-5));
    float facing = max(dot(horiz, toSun), 0.0);
    float band = 1.0 - smoothstep(0.0, 0.45, abs(up - 0.05));
    col = mix(col, uGlow, uGlowStrength * band * pow(facing, 2.5));
    gl_FragColor = vec4(col, 1.0);
    #include <colorspace_fragment>
  }`;

export class SkyRenderer {
  constructor(scene) {
    this.group = new THREE.Group(); // follows the camera
    this.domeUniforms = {
      uZenith: { value: new THREE.Color() },
      uHorizon: { value: new THREE.Color() },
      uGlow: { value: new THREE.Color(0xff8a3d) },
      uGlowStrength: { value: 0 },
      uSunDir: { value: new THREE.Vector3(0, 1, 0) },
    };
    this.dome = new THREE.Mesh(
      new THREE.SphereGeometry(SKY_RADIUS * 1.25, 32, 16),
      new THREE.ShaderMaterial({
        uniforms: this.domeUniforms, vertexShader: DOME_VERTEX, fragmentShader: DOME_FRAGMENT,
        side: THREE.BackSide, depthWrite: false, fog: false,
      }),
    );
    this.dome.renderOrder = -20;
    this.group.add(this.dome);
    this.rotor = new THREE.Group(); // turns with the sun angle around the north-south (z) axis
    this.group.add(this.rotor);
    scene.add(this.group);

    const mat = (map, additive) => new THREE.MeshBasicMaterial({
      map, transparent: true, depthWrite: false, fog: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    });

    // Normal (not additive) blending so the sun keeps its yellow instead of washing out to white.
    this.sun = new THREE.Mesh(new THREE.PlaneGeometry(26, 26), mat(canvasTexture(drawSun()), false));
    this.sun.position.set(0, SKY_RADIUS, 0);
    this.sun.rotation.x = Math.PI / 2; // face down toward the viewer
    this.moonTextures = Array.from({ length: 8 }, (_, i) => canvasTexture(drawMoon(i)));
    this.moon = new THREE.Mesh(new THREE.PlaneGeometry(13, 13), mat(this.moonTextures[0], false));
    this.moon.position.set(0, -SKY_RADIUS, 0);
    this.moon.rotation.x = -Math.PI / 2; // face up toward the viewer
    this.moon.rotation.z = Math.PI;

    // Stars: fixed random directions on the sphere, a few slightly bigger/brighter.
    const rng = makeRng(hashString('stars'));
    const pos = new Float32Array(STAR_COUNT * 3);
    const col = new Float32Array(STAR_COUNT * 3);
    for (let i = 0; i < STAR_COUNT; i++) {
      const u = rng() * 2 - 1, a = rng() * Math.PI * 2, s = Math.sqrt(1 - u * u);
      pos.set([Math.cos(a) * s * SKY_RADIUS * 1.05, u * SKY_RADIUS * 1.05, Math.sin(a) * s * SKY_RADIUS * 1.05], i * 3);
      const b = 0.55 + rng() * 0.45;
      col.set([b, b, b * (0.95 + rng() * 0.1)], i * 3);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    this.starMaterial = new THREE.PointsMaterial({
      size: 1.6, sizeAttenuation: false, vertexColors: true, transparent: true, depthWrite: false, fog: false, opacity: 0,
    });
    this.stars = new THREE.Points(g, this.starMaterial);

    this.rotor.add(this.stars, this.sun, this.moon);
    for (const o of [this.sun, this.moon, this.stars]) o.renderOrder = -10; // before terrain
    this.phase = -1;
  }

  /**
   * @param camera   the world camera (sky stays centred on it)
   * @param time     sim.dayTime (ticks)
   * @param visible  false underwater
   * @param colors   {zenith, horizon, glow (0..1), sunDir}
   */
  update(camera, time, visible, colors) {
    if (colors) {
      this.domeUniforms.uZenith.value.copy(colors.zenith);
      this.domeUniforms.uHorizon.value.copy(colors.horizon);
      this.domeUniforms.uGlowStrength.value = colors.glow;
      this.domeUniforms.uSunDir.value.set(colors.sunDir.x, colors.sunDir.y, colors.sunDir.z);
      this.rain = colors.rain ?? 0;
    }
    this.group.visible = visible;
    if (!visible) return;
    this.group.position.copy(camera.position);
    // Sun angle 0 = overhead at noon; positive turns toward the west (-X).
    this.rotor.rotation.z = sunAngle(time);
    // Rain hides the stars (STAR_BRIGHTNESS set to 0) and fades the sun and moon.
    this.starMaterial.opacity = Math.min(1, starBrightness(time) * 2) * (1 - (this.rain ?? 0));
    this.sun.material.opacity = 1 - (this.rain ?? 0);
    this.moon.material.opacity = 1 - (this.rain ?? 0);
    this.stars.visible = this.starMaterial.opacity > 0.01;
    const phase = moonPhase(time);
    if (phase !== this.phase) {
      this.phase = phase;
      this.moon.material.map = this.moonTextures[phase];
      this.moon.material.needsUpdate = true;
    }
  }
}
