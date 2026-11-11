// DOM overlay: hotbar, debug panel, underwater tint, loading and pause screens.
import { blockDef } from '../core/blocks.js';
import { toChunkCoord, toLocal } from '../core/chunk.js';
import { HOTBAR_SIZE } from '../core/inventory.js';
import { drawStatusIcons } from '../render/textures.js';
import { HEALTH, FOOD } from '../core/health.js';
import { timeOfDay, moonPhase, MOON_PHASES } from '../core/daytime.js';

const itemLabel = (name) => name.replace(/_/g, ' ');

export class Hud {
  constructor(icons, player) {
    this.icons = icons;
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
      hearts: document.getElementById('hearts'),
      food: document.getElementById('food'),
      bars: document.getElementById('status-bars'),
      hurt: document.getElementById('hurt-flash'),
      death: document.getElementById('death'),
    };
    this.statusIcons = drawStatusIcons();
    this.makeBar(this.el.hearts, HEALTH.max / 2);
    this.makeBar(this.el.food, FOOD.max / 2);
    this.statusKey = '';
    this.showDebug = false;
    this.slots = [];
    for (let i = 0; i < HOTBAR_SIZE; i++) {
      const slot = document.createElement('div');
      slot.className = 'slot';
      this.el.hotbar.appendChild(slot);
      this.slots.push(slot);
    }
    this.hotbarKey = '';
    this.lastSlot = -1;
    this.labelTimer = 0;
    this.frames = 0;
    this.fps = 0;
    this.fpsTime = performance.now();
  }

  makeBar(el, n) {
    for (let i = 0; i < n; i++) {
      const c = document.createElement('canvas');
      c.width = c.height = 9;
      el.appendChild(c);
    }
  }

  /** Fill a bar of 10 icons from a 0..20 value (2 points per icon). */
  fillBar(el, icons, value, rightToLeft) {
    const cells = [...el.children];
    cells.forEach((c, i) => {
      const idx = rightToLeft ? cells.length - 1 - i : i;
      const v = value - idx * 2;
      const img = v >= 2 ? icons.full : v >= 1 ? icons.half : icons.empty;
      const g = c.getContext('2d');
      g.clearRect(0, 0, 9, 9);
      g.drawImage(img, 0, 0);
    });
  }

  renderStatus(p) {
    const show = p.mode === 'survival';
    this.el.bars.hidden = !show;
    this.el.death.hidden = !p.dead;
    // Red flash for 10 ticks after a hit.
    this.el.hurt.style.opacity = p.hurtTime < 10 && p.lastHurt > 0 && !p.dead ? String(0.35 * (1 - p.hurtTime / 10)) : '0';
    if (!show) return;
    const key = `${Math.ceil(p.health)}|${p.food}`;
    if (key === this.statusKey) return;
    this.statusKey = key;
    this.fillBar(this.el.hearts, this.statusIcons.heart, Math.ceil(p.health), false);
    this.fillBar(this.el.food, this.statusIcons.food, p.food, true); // food drains from the left, like MC
  }

  /** Redraw hotbar slots only when their contents change. */
  renderHotbar(p) {
    const key = p.inventory.slice(0, HOTBAR_SIZE).map((s) => (s ? `${s.item}:${s.count}` : '-')).join('|') + p.mode;
    if (key === this.hotbarKey) return;
    this.hotbarKey = key;
    for (let i = 0; i < HOTBAR_SIZE; i++) {
      const s = p.inventory[i];
      const slot = this.slots[i];
      slot.replaceChildren();
      if (!s) continue;
      const icon = this.icons.get(s.item).cloneNode();
      icon.getContext('2d').drawImage(this.icons.get(s.item), 0, 0);
      icon.className = 'icon';
      slot.appendChild(icon);
      if (s.count > 1 && p.mode !== 'creative') {
        const n = document.createElement('span');
        n.className = 'count';
        n.textContent = s.count;
        slot.appendChild(n);
      }
    }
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
    this.renderHotbar(p);
    this.renderStatus(p);
    if (p.slot !== this.lastSlot) {
      this.slots.forEach((s, i) => s.classList.toggle('selected', i === p.slot));
      this.lastSlot = p.slot;
      const held = p.inventory[p.slot];
      this.toast(held ? itemLabel(held.item) : '');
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
      `${this.fps} fps   tick ${sim.tick}   seed ${sim.world.seed}   time ${timeOfDay(Math.floor(sim.dayTime))} (day ${Math.floor(sim.dayTime / 24000)}, ${MOON_PHASES[moonPhase(sim.dayTime)]})`,
      `XYZ ${f(p.x)} / ${f(p.y)} / ${f(p.z)}`,
      `Block ${bx} ${Math.floor(p.y)} ${bz}   chunk ${toChunkCoord(p.x)} ${toChunkCoord(p.z)} [${toLocal(bx)} ${toLocal(bz)}]`,
      `Facing ${facing}  yaw ${f(yawDeg, 1)}°  pitch ${f((p.pitch * 180) / Math.PI, 1)}°`,
      `Vel ${f(p.vx)} ${f(p.vy)} ${f(p.vz)}   speed ${f(Math.hypot(p.x - p.prevX, p.z - p.prevZ) * 20, 2)} m/s`,
      `onGround ${p.onGround}  sprint ${p.sprinting}  crouch ${p.crouching}  water ${p.inWater}  flying ${p.flying}`,
      `hCollision ${p.horizontalCollision}  fall ${f(p.fallDistance, 2)}  jumpDelay ${p.jumpDelay}`,
      `Health ${f(p.health, 2)}  food ${p.food}  saturation ${f(p.saturation, 2)}  exhaustion ${f(p.exhaustion, 2)}`,
      `Mode ${p.mode}  held ${p.inventory[p.slot] ? `${p.inventory[p.slot].item} x${p.inventory[p.slot].count}` : 'nothing'}  items in world ${sim.items.size}`,
      t ? `Target ${blockDef(t.block).name} @ ${t.x} ${t.y} ${t.z}  face ${t.face.x},${t.face.y},${t.face.z}  dist ${f(t.distance, 2)}`
        : 'Target none',
      `Mining ${p.mining.active ? `${f(p.mining.progress * 100, 0)}% (${p.mining.ticks} ticks)` : '-'}  breakDelay ${p.breakDelay}`,
      `Weather ${sim.weather?.raining ? 'rain' : 'clear'} (level ${f(sim.weather?.rainLevel ?? 0, 2)})   mobs ${sim.mobs?.size ?? 0}`,
      `Chunks loaded ${sim.world.chunks.size}  meshed ${r.meshes}  pending ${r.pending}`,
      `Draw calls ${r.calls}  triangles ${r.triangles}`,
    ].join('\n');
  }
}
