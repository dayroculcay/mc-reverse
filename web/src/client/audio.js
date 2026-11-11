// Original synthesized sound effects (Web Audio). No audio files are used:
// every sound is built at play time from filtered noise grains and short
// tones, with per-material settings and random pitch variation.
//
// Sounds come from simulation events (core/ emits them; this module only
// listens), so a remote player's footsteps will work the same way later.
import { blockDef } from '../core/blocks.js';

const MAX_VOICES = 32;
const HEARING_RANGE = 24; // blocks

// Per-material character. freq/q shape a filter over white noise; grains are
// short noise bursts spread over `spread` seconds; tone is an optional pitched
// body (knock, thud, ping).
const MATERIALS = {
  stone: { filter: 'bandpass', freq: 1300, q: 1.1, grains: 2, grainDur: 0.05, spread: 0.03, tone: { type: 'triangle', freq: 110, decay: 0.05, level: 0.35 } },
  grass: { filter: 'highpass', freq: 2200, q: 0.7, grains: 4, grainDur: 0.05, spread: 0.1, level: 0.8 },
  gravel: { filter: 'bandpass', freq: 1700, q: 0.8, grains: 6, grainDur: 0.03, spread: 0.12 },
  sand: { filter: 'lowpass', freq: 1500, q: 0.6, grains: 4, grainDur: 0.07, spread: 0.12, level: 0.8 },
  wood: { filter: 'bandpass', freq: 650, q: 2.2, grains: 1, grainDur: 0.06, spread: 0, tone: { type: 'triangle', freq: 190, decay: 0.08, level: 0.6 } },
  glass: { filter: 'highpass', freq: 3500, q: 0.9, grains: 2, grainDur: 0.04, spread: 0.04, pings: true },
  snow: { filter: 'lowpass', freq: 2400, q: 1.0, grains: 5, grainDur: 0.04, spread: 0.13, level: 0.7 },
};

// How each action scales the material settings.
const ACTIONS = {
  step: { gain: 0.22, dur: 0.7, grains: 0.5, rate: 1.0 },
  hit: { gain: 0.16, dur: 0.5, grains: 0.4, rate: 1.1 },
  place: { gain: 0.45, dur: 1.0, grains: 1.0, rate: 0.85 },
  break: { gain: 0.6, dur: 1.5, grains: 2.5, rate: 0.95 },
  land: { gain: 0.4, dur: 1.3, grains: 1.0, rate: 0.75 },
  jump: { gain: 0.1, dur: 0.5, grains: 0.4, rate: 1.05 },
};

export class SoundEngine {
  constructor() {
    this.ctx = null;
    this.muted = false;
    this.voices = 0;
    try {
      this.muted = localStorage.getItem('voxel-sandbox:muted') === '1';
    } catch { /* storage unavailable: default unmuted */ }
  }

  /** Create/resume the AudioContext. Call from a user gesture (the start click). */
  unlock() {
    if (!this.ctx) {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      this.ctx = new Ctx();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.muted ? 0 : 0.8;
      this.muffle = this.ctx.createBiquadFilter(); // closes when the head is underwater
      this.muffle.type = 'lowpass';
      this.muffle.frequency.value = 20000;
      this.master.connect(this.muffle).connect(this.ctx.destination);
      const len = this.ctx.sampleRate; // 1 s of white noise, reused by every grain
      this.noise = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const data = this.noise.getChannelData(0);
      for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    }
    if (this.ctx.state === 'suspended') this.ctx.resume();
  }

  setMuted(muted) {
    this.muted = muted;
    if (this.master) this.master.gain.setTargetAtTime(muted ? 0 : 0.8, this.ctx.currentTime, 0.02);
    try {
      localStorage.setItem('voxel-sandbox:muted', muted ? '1' : '0');
    } catch { /* ignore */ }
  }

  /** Looping rain hiss (original: filtered noise); muffled under a roof. */
  setRain(level, covered) {
    if (!this.ctx) return;
    if (!this.rainGain) {
      const src = this.ctx.createBufferSource();
      src.buffer = this.noise;
      src.loop = true;
      this.rainFilter = this.ctx.createBiquadFilter();
      this.rainFilter.type = 'lowpass';
      this.rainFilter.frequency.value = 1400;
      this.rainGain = this.ctx.createGain();
      this.rainGain.gain.value = 0;
      src.connect(this.rainFilter).connect(this.rainGain).connect(this.master);
      src.start();
    }
    const t = this.ctx.currentTime;
    this.rainGain.gain.setTargetAtTime(level * (covered ? 0.05 : 0.14), t, 0.3);
    this.rainFilter.frequency.setTargetAtTime(covered ? 420 : 1400, t, 0.3);
  }

  setUnderwater(under) {
    if (!this.ctx || this.underwater === under) return;
    this.underwater = under;
    this.muffle.frequency.setTargetAtTime(under ? 700 : 20000, this.ctx.currentTime, 0.05);
  }

  /** Listener pose: position and yaw (see core/player.js convention). */
  setListener(x, y, z, yaw) {
    this.lx = x; this.ly = y; this.lz = z; this.lyaw = yaw;
  }

  /** {gain, pan} for a sound at (x, y, z), or null if out of range. */
  spatial(x, y, z) {
    if (this.lx === undefined) return { gain: 1, pan: 0 };
    const dx = x - this.lx, dy = y - this.ly, dz = z - this.lz;
    const dist = Math.hypot(dx, dy, dz);
    if (dist > HEARING_RANGE) return null;
    const rightX = Math.cos(this.lyaw), rightZ = -Math.sin(this.lyaw);
    const pan = dist < 0.5 ? 0 : Math.max(-1, Math.min(1, (dx * rightX + dz * rightZ) / dist)) * 0.8;
    return { gain: 1 / (1 + dist * 0.12) * (1 - dist / HEARING_RANGE), pan };
  }

  play(soundType, action, x, y, z, extraGain = 1) {
    if (!this.ctx || this.muted || !soundType || this.voices >= MAX_VOICES) return;
    const m = MATERIALS[soundType];
    const a = ACTIONS[action];
    const where = this.spatial(x, y, z);
    if (!m || !a || !where) return;

    const ctx = this.ctx;
    const t0 = ctx.currentTime + 0.005;
    const rate = a.rate * (0.9 + Math.random() * 0.2);
    const out = ctx.createGain();
    out.gain.value = a.gain * (m.level ?? 1) * where.gain * extraGain;
    const panner = ctx.createStereoPanner();
    panner.pan.value = where.pan;
    out.connect(panner).connect(this.master);

    let end = t0;
    const grains = Math.max(1, Math.round(m.grains * a.grains));
    for (let i = 0; i < grains; i++) {
      const start = t0 + (grains > 1 ? (i / (grains - 1)) * m.spread * a.dur : 0) + Math.random() * 0.01;
      const dur = m.grainDur * a.dur * (0.7 + Math.random() * 0.6);
      const src = ctx.createBufferSource();
      src.buffer = this.noise;
      src.playbackRate.value = rate;
      const filter = ctx.createBiquadFilter();
      filter.type = m.filter;
      filter.frequency.value = m.freq * rate * (0.85 + Math.random() * 0.3);
      filter.Q.value = m.q;
      const env = ctx.createGain();
      const peak = 0.6 + Math.random() * 0.4;
      env.gain.setValueAtTime(0.0001, start);
      env.gain.exponentialRampToValueAtTime(peak, start + 0.003);
      env.gain.exponentialRampToValueAtTime(0.0001, start + dur);
      src.connect(filter).connect(env).connect(out);
      src.start(start, Math.random() * 0.8, dur + 0.02);
      end = Math.max(end, start + dur);
    }

    if (m.tone) {
      const osc = ctx.createOscillator();
      osc.type = m.tone.type;
      const f = m.tone.freq * rate;
      osc.frequency.setValueAtTime(f * 1.4, t0);
      osc.frequency.exponentialRampToValueAtTime(f, t0 + 0.02);
      const env = ctx.createGain();
      const decay = m.tone.decay * a.dur;
      env.gain.setValueAtTime(0.0001, t0);
      env.gain.exponentialRampToValueAtTime(m.tone.level, t0 + 0.004);
      env.gain.exponentialRampToValueAtTime(0.0001, t0 + decay);
      osc.connect(env).connect(out);
      osc.start(t0);
      osc.stop(t0 + decay + 0.02);
      end = Math.max(end, t0 + decay);
    }

    if (m.pings && (action === 'break' || action === 'place')) {
      // Glass: a few bright, quickly decaying pings.
      const count = action === 'break' ? 4 : 1;
      for (let i = 0; i < count; i++) {
        const start = t0 + i * 0.025 + Math.random() * 0.02;
        const osc = ctx.createOscillator();
        osc.type = 'sine';
        osc.frequency.value = 2400 + Math.random() * 2600;
        const env = ctx.createGain();
        env.gain.setValueAtTime(0.0001, start);
        env.gain.exponentialRampToValueAtTime(0.25, start + 0.002);
        env.gain.exponentialRampToValueAtTime(0.0001, start + 0.12);
        osc.connect(env).connect(out);
        osc.start(start);
        osc.stop(start + 0.14);
        end = Math.max(end, start + 0.12);
      }
    }

    this.voices++;
    setTimeout(() => {
      this.voices--;
      panner.disconnect();
    }, (end - ctx.currentTime + 0.1) * 1000);
  }

  /** A pitch sweep from f0 to f1 Hz (hurt grunt, death, eating gulp). */
  playTone(f0, f1, dur, type, level, x, y, z) {
    if (!this.ctx || this.muted || this.voices >= MAX_VOICES) return;
    const where = this.spatial(x, y, z);
    if (!where) return;
    const ctx = this.ctx, t0 = ctx.currentTime + 0.005;
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(f0, t0);
    osc.frequency.exponentialRampToValueAtTime(f1, t0 + dur);
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 1800;
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, t0);
    env.gain.exponentialRampToValueAtTime(level * where.gain, t0 + 0.01);
    env.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    const pan = ctx.createStereoPanner();
    pan.pan.value = where.pan;
    osc.connect(filter).connect(env).connect(pan).connect(this.master);
    osc.start(t0);
    osc.stop(t0 + dur + 0.02);
    this.voices++;
    setTimeout(() => { this.voices--; pan.disconnect(); }, (dur + 0.1) * 1000);
  }

  /** A short rising "pop" when an item is collected (original sound). */
  playPickup(x, y, z) {
    if (!this.ctx || this.muted || this.voices >= MAX_VOICES) return;
    const where = this.spatial(x, y, z);
    if (!where) return;
    const ctx = this.ctx;
    const t0 = ctx.currentTime + 0.005;
    const pitch = 1 + (Math.random() - Math.random()) * 0.35; // random pitch, like MC's pickup sound
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(520 * pitch, t0);
    osc.frequency.exponentialRampToValueAtTime(1040 * pitch, t0 + 0.06);
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, t0);
    env.gain.exponentialRampToValueAtTime(0.18 * where.gain, t0 + 0.008);
    env.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.11);
    const pan = ctx.createStereoPanner();
    pan.pan.value = where.pan;
    osc.connect(env).connect(pan).connect(this.master);
    osc.start(t0);
    osc.stop(t0 + 0.13);
    this.voices++;
    setTimeout(() => { this.voices--; pan.disconnect(); }, 200);
  }

  /** Play sounds for a batch of simulation events. */
  handleEvents(events, players) {
    for (const e of events) {
      const at = (p) => [p.x, p.y, p.z];
      switch (e.type) {
        case 'step':
        case 'jump': {
          const p = players.get(e.playerId);
          if (!p) break;
          this.play(blockDef(e.block).sound, e.type, ...at(p));
          break;
        }
        case 'land': {
          const p = players.get(e.playerId);
          if (p && e.fallDistance > 1) this.play(blockDef(e.block).sound, 'land', ...at(p), Math.min(2, 0.5 + e.fallDistance * 0.25));
          break;
        }
        case 'blockHit':
          this.play(blockDef(e.block).sound, 'hit', e.x + 0.5, e.y + 0.5, e.z + 0.5);
          break;
        case 'blockBroken':
          this.play(blockDef(e.block).sound, 'break', e.x + 0.5, e.y + 0.5, e.z + 0.5);
          break;
        case 'hurt':
          this.playTone(220, 110, 0.18, 'square', 0.25, e.x, e.y, e.z);
          this.play('gravel', 'land', e.x, e.y, e.z, 0.8);
          break;
        case 'eating':
          this.play('gravel', 'step', e.x, e.y, e.z, 1.2);
          break;
        case 'ate':
          this.playTone(380, 620, 0.12, 'sine', 0.15, e.x, e.y, e.z);
          break;
        case 'death':
          this.playTone(300, 70, 0.6, 'sawtooth', 0.22, e.x, e.y, e.z);
          break;
        case 'hiss': {
          // Rising filtered noise for the fuse beetle.
          for (let i = 0; i < 6; i++) setTimeout(() => this.play('sand', 'step', e.x, e.y, e.z, 1.4 + i * 0.25), i * 120);
          break;
        }
        case 'explosion':
          this.playTone(120, 30, 1.1, 'sawtooth', 0.5, e.x, e.y, e.z);
          for (let i = 0; i < 4; i++) setTimeout(() => this.play('gravel', 'break', e.x, e.y, e.z, 2.2), i * 70);
          break;
        case 'bowShot':
          this.playTone(520, 260, 0.12, 'triangle', 0.18, e.x, e.y, e.z);
          break;
        case 'mobHurt':
          this.playTone(e.mobType === 'chicken' ? 900 : 300, e.mobType === 'chicken' ? 600 : 180, 0.15, 'square', 0.12, e.x, e.y, e.z);
          break;
        case 'mobDeath':
          this.playTone(260, 60, 0.4, 'square', 0.14, e.x, e.y, e.z);
          break;
        case 'itemThrown':
          this.playTone(700, 320, 0.09, 'sine', 0.08, e.x, e.y, e.z);
          break;
        case 'itemPickup':
          this.playPickup(e.x, e.y, e.z);
          break;
        case 'blockPlaced':
          this.play(blockDef(e.block).sound, 'place', e.x + 0.5, e.y + 0.5, e.z + 0.5);
          break;
        default:
      }
    }
  }
}

