// DOM overlay: hotbar, debug panel, underwater tint, loading and pause screens.
import { itemDef } from '../core/items.js';
import { blockDef } from '../core/blocks.js';
import { toChunkCoord, toLocal } from '../core/chunk.js';
import { BLOCK_FACES, drawToolIcon } from '../render/textures.js';

/** Small isometric cube icon from the atlas tiles. */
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
  // top (rhombus), left and right sides
  face(t, 0.875, 0.4375, -0.875, 0.4375, 16, 1, 0);
  face(sd, 0.875, 0.4375, 0, 1, 2, 8, 0.2);
  face(sd, 0.875, -0.4375, 0, 1, 16, 15, 0.4);
  return c;
}

export class Hud {
  constructor(atlas, player) {
    this.atlas = atlas;
    this.player = player;
    this.el = {
      hotbar: document.getElementById('hotbar'),
      label: document.getElementById('item-label'),
      debug: document.getElementById('debug'),
      water: document.getElementById('underwater'),
      pause: document.getElementById('pause'),
      loading: document.getElementById('loading'),
      mode: document.getElementById('mode'),
      hint: document.getElementById('hint'),
    };
    this.showDebug = false;
    this.slots = [];
    for (const name of player.hotbar) {
      const slot = document.createElement('div');
      slot.className = 'slot';
      const item = itemDef(name);
      const icon = item.kind === 'tool' ? drawToolIcon(item.toolType) : cubeIcon(atlas, blockDef(item.block).name);
      icon.className = 'icon';
      slot.appendChild(icon);
      this.el.hotbar.appendChild(slot);
      this.slots.push(slot);
    }
    this.lastSlot = -1;
    this.labelTimer = 0;
    this.frames = 0;
    this.fps = 0;
    this.fpsTime = performance.now();
  }

  setPaused(paused) {
    this.el.pause.hidden = !paused;
  }

  /** Briefly show a message above the hotbar. */
  toast(text) {
    this.el.label.textContent = text;
    this.el.label.style.opacity = 1;
    this.labelTimer = 1.5;
  }

  setHint(text) {
    this.el.hint.textContent = text;
    this.el.hint.hidden = !text;
  }

  update(dt, { sim, renderer, audio, loading }) {
    const p = this.player;
    this.el.loading.hidden = !loading;
    if (p.slot !== this.lastSlot) {
      this.slots.forEach((s, i) => s.classList.toggle('selected', i === p.slot));
      this.lastSlot = p.slot;
      this.el.label.textContent = p.hotbar[p.slot];
      this.el.label.style.opacity = 1;
      this.labelTimer = 1.5;
    }
    if (this.labelTimer > 0 && (this.labelTimer -= dt) <= 0) this.el.label.style.opacity = 0;
    this.el.water.hidden = !p.eyeInWater;
    this.el.mode.textContent = [
      p.mode === 'creative' ? 'Creative (G)' : '',
      audio?.muted ? 'Sound off (M)' : '',
    ].filter(Boolean).join('   ');

    this.frames++;
    const now = performance.now();
    if (now - this.fpsTime >= 500) {
      this.fps = Math.round((this.frames * 1000) / (now - this.fpsTime));
      this.frames = 0;
      this.fpsTime = now;
    }

    this.el.debug.hidden = !this.showDebug;
    if (!this.showDebug) return;
    const f = (v, n = 3) => v.toFixed(n);
    const yawDeg = ((((-p.yaw * 180) / Math.PI) % 360) + 360) % 360; // 0 = north (-Z), clockwise
    const facing = ['north (-Z)', 'east (+X)', 'south (+Z)', 'west (-X)'][Math.round(yawDeg / 90) % 4];
    const t = renderer.target;
    const r = renderer.stats();
    const bx = Math.floor(p.x), bz = Math.floor(p.z);
    this.el.debug.textContent = [
      `${this.fps} fps   tick ${sim.tick}   seed ${sim.world.seed}`,
      `XYZ ${f(p.x)} / ${f(p.y)} / ${f(p.z)}`,
      `Block ${bx} ${Math.floor(p.y)} ${bz}   chunk ${toChunkCoord(p.x)} ${toChunkCoord(p.z)} [${toLocal(bx)} ${toLocal(bz)}]`,
      `Facing ${facing}  yaw ${f(yawDeg, 1)}°  pitch ${f((p.pitch * 180) / Math.PI, 1)}°`,
      `Vel ${f(p.vx)} ${f(p.vy)} ${f(p.vz)}   speed ${f(Math.hypot(p.x - p.prevX, p.z - p.prevZ) * 20, 2)} m/s`,
      `onGround ${p.onGround}  sprint ${p.sprinting}  crouch ${p.crouching}  water ${p.inWater}  flying ${p.flying}`,
      `hCollision ${p.horizontalCollision}  fall ${f(p.fallDistance, 2)}  jumpDelay ${p.jumpDelay}`,
      `Mode ${p.mode}  held ${p.hotbar[p.slot]}`,
      t ? `Target ${blockDef(t.block).name} @ ${t.x} ${t.y} ${t.z}  face ${t.face.x},${t.face.y},${t.face.z}  dist ${f(t.distance, 2)}`
        : 'Target none',
      `Mining ${p.mining.active ? `${f(p.mining.progress * 100, 0)}% (${p.mining.ticks} ticks)` : '-'}  breakDelay ${p.breakDelay}`,
      `Chunks loaded ${sim.world.chunks.size}  meshed ${r.meshes}  pending ${r.pending}`,
      `Draw calls ${r.calls}  triangles ${r.triangles}`,
    ].join('\n');
  }
}
