// Original boxy animal models (pig, cow, sheep, chicken). The pig: pink body, square head with a darker snout and
// nostrils, floppy ears, short legs and a little curled tail. Legs swing with
// MC's quadruped walk cycle (cos(pos * 0.6662) * 1.4 * speed).
import * as THREE from 'three';

const COLORS = { body: 0xf2a7b4, belly: 0xe4919f, snout: 0xd97a8c, dark: 0x5a2e36, hoof: 0x8a5560 };

function box(w, h, d, color, mats) {
  let m = mats.get(color);
  if (!m) mats.set(color, (m = new THREE.MeshLambertMaterial({ color })));
  return new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m);
}

class PigModel {
  constructor(mats) {
    this.root = new THREE.Group();
    const body = box(0.62, 0.5, 0.92, COLORS.body, mats);
    body.position.y = 0.6;
    const belly = box(0.56, 0.06, 0.8, COLORS.belly, mats);
    belly.position.y = 0.33;
    const head = new THREE.Group();
    head.position.set(0, 0.68, -0.5);
    const skull = box(0.5, 0.46, 0.4, COLORS.body, mats);
    skull.position.z = -0.14;
    const snout = box(0.26, 0.18, 0.08, COLORS.snout, mats);
    snout.position.set(0, -0.06, -0.37);
    const nostrilL = box(0.05, 0.05, 0.02, COLORS.dark, mats);
    nostrilL.position.set(-0.06, -0.06, -0.42);
    const nostrilR = nostrilL.clone();
    nostrilR.position.x = 0.06;
    const eyeL = box(0.06, 0.06, 0.02, COLORS.dark, mats);
    eyeL.position.set(-0.15, 0.08, -0.35);
    const eyeR = eyeL.clone();
    eyeR.position.x = 0.15;
    const earL = box(0.14, 0.04, 0.12, COLORS.belly, mats);
    earL.position.set(-0.2, 0.25, -0.1);
    earL.rotation.z = 0.5;
    const earR = earL.clone();
    earR.position.x = 0.2;
    earR.rotation.z = -0.5;
    head.add(skull, snout, nostrilL, nostrilR, eyeL, eyeR, earL, earR);
    const tail = box(0.06, 0.06, 0.14, COLORS.belly, mats);
    tail.position.set(0, 0.74, 0.5);
    tail.rotation.x = 0.8;
    this.legs = [[-0.19, -0.3], [0.19, -0.3], [-0.19, 0.3], [0.19, 0.3]].map(([x, z]) => {
      const pivot = new THREE.Group();
      pivot.position.set(x, 0.36, z);
      const leg = box(0.17, 0.3, 0.17, COLORS.body, mats);
      leg.position.y = -0.15;
      const hoof = box(0.175, 0.06, 0.175, COLORS.hoof, mats);
      hoof.position.y = -0.33;
      pivot.add(leg, hoof);
      return pivot;
    });
    this.root.add(body, belly, head, tail, ...this.legs);
  }

  update(m, alpha) {
    this.root.position.set(m.prevX + (m.x - m.prevX) * alpha, m.prevY + (m.y - m.prevY) * alpha, m.prevZ + (m.z - m.prevZ) * alpha);
    this.root.rotation.y = m.yaw;
    const pos = m.prevWalkAnimPos + (m.walkAnimPos - m.prevWalkAnimPos) * alpha;
    const speed = m.prevWalkAnimSpeed + (m.walkAnimSpeed - m.prevWalkAnimSpeed) * alpha;
    const swing = Math.cos(pos * 0.6662) * 1.4 * speed;
    this.legs[0].rotation.x = swing;
    this.legs[3].rotation.x = swing;
    this.legs[1].rotation.x = -swing;
    this.legs[2].rotation.x = -swing;
  }
}

/** Shared helper: four leg pivots at the given corners. */
function makeLegs(root, mats, color, hoofColor, corners, legH, legW) {
  return corners.map(([x, z]) => {
    const pivot = new THREE.Group();
    pivot.position.set(x, legH, z);
    const leg = box(legW, legH, legW, color, mats);
    leg.position.y = -legH / 2;
    const hoof = box(legW * 1.03, 0.07, legW * 1.03, hoofColor, mats);
    hoof.position.y = -legH + 0.035;
    pivot.add(leg, hoof);
    root.add(pivot);
    return pivot;
  });
}

/** Original cow: brown with cream patches, pale muzzle, short horns. */
class CowModel {
  constructor(mats) {
    this.root = new THREE.Group();
    const body = box(0.7, 0.62, 1.15, 0x7a4a2a, mats);
    body.position.y = 0.95;
    const patchA = box(0.71, 0.3, 0.32, 0xeadcc4, mats);
    patchA.position.set(0, 1.05, 0.2);
    const patchB = box(0.4, 0.2, 0.3, 0xeadcc4, mats);
    patchB.position.set(0.16, 0.75, -0.3);
    const head = new THREE.Group();
    head.position.set(0, 1.1, -0.62);
    const skull = box(0.48, 0.44, 0.38, 0x7a4a2a, mats);
    skull.position.z = -0.14;
    const muzzle = box(0.36, 0.2, 0.1, 0xe8c9b0, mats);
    muzzle.position.set(0, -0.12, -0.36);
    const eyeL = box(0.06, 0.06, 0.02, 0x1e1410, mats);
    eyeL.position.set(-0.14, 0.06, -0.34);
    const eyeR = eyeL.clone(); eyeR.position.x = 0.14;
    const hornL = box(0.07, 0.12, 0.07, 0xf2ecdc, mats);
    hornL.position.set(-0.2, 0.27, -0.1);
    const hornR = hornL.clone(); hornR.position.x = 0.2;
    head.add(skull, muzzle, eyeL, eyeR, hornL, hornR);
    this.root.add(body, patchA, patchB, head);
    this.legs = makeLegs(this.root, mats, 0x7a4a2a, 0x2b1d14, [[-0.22, -0.4], [0.22, -0.4], [-0.22, 0.4], [0.22, 0.4]], 0.64, 0.2);
  }
}

/** Original sheep: fluffy cream wool block, dark face and legs. */
class SheepModel {
  constructor(mats) {
    this.root = new THREE.Group();
    const wool = box(0.78, 0.66, 1.05, 0xf1ead8, mats);
    wool.position.y = 0.88;
    const tuft = box(0.5, 0.12, 0.6, 0xfaf5e8, mats);
    tuft.position.set(0, 1.25, 0.05);
    const head = new THREE.Group();
    head.position.set(0, 1.0, -0.55);
    const face = box(0.36, 0.38, 0.34, 0x3c3530, mats);
    face.position.z = -0.12;
    const cap = box(0.4, 0.14, 0.3, 0xf1ead8, mats);
    cap.position.set(0, 0.2, -0.08);
    const eyeL = box(0.07, 0.05, 0.02, 0xe8e0c8, mats);
    eyeL.position.set(-0.1, 0.03, -0.3);
    const eyeR = eyeL.clone(); eyeR.position.x = 0.1;
    const earL = box(0.14, 0.05, 0.08, 0x3c3530, mats);
    earL.position.set(-0.24, 0.06, -0.06);
    const earR = earL.clone(); earR.position.x = 0.24;
    head.add(face, cap, eyeL, eyeR, earL, earR);
    this.root.add(wool, tuft, head);
    this.legs = makeLegs(this.root, mats, 0x3c3530, 0x1c1814, [[-0.22, -0.32], [0.22, -0.32], [-0.22, 0.32], [0.22, 0.32]], 0.56, 0.16);
  }
}

/** Original chicken: small white body, orange beak and feet, red comb; wings flap while falling. */
class ChickenModel {
  constructor(mats) {
    this.root = new THREE.Group();
    const body = box(0.36, 0.32, 0.46, 0xfbf8f0, mats);
    body.position.y = 0.42;
    const tail = box(0.28, 0.2, 0.1, 0xf0ebe0, mats);
    tail.position.set(0, 0.55, 0.26);
    const head = new THREE.Group();
    head.position.set(0, 0.62, -0.2);
    const skull = box(0.22, 0.26, 0.2, 0xfbf8f0, mats);
    skull.position.y = 0.08;
    const beak = box(0.1, 0.07, 0.1, 0xf2a03a, mats);
    beak.position.set(0, 0.06, -0.14);
    const comb = box(0.05, 0.08, 0.12, 0xd8322e, mats);
    comb.position.set(0, 0.25, -0.02);
    const eyeL = box(0.03, 0.04, 0.02, 0x141414, mats);
    eyeL.position.set(-0.07, 0.12, -0.1);
    const eyeR = eyeL.clone(); eyeR.position.x = 0.07;
    head.add(skull, beak, comb, eyeL, eyeR);
    this.wings = [-1, 1].map((side) => {
      const pivot = new THREE.Group();
      pivot.position.set(side * 0.19, 0.52, 0);
      const wing = box(0.04, 0.22, 0.32, 0xf0ebe0, mats);
      wing.position.y = -0.1;
      pivot.add(wing);
      this.root.add(pivot);
      return pivot;
    });
    this.root.add(body, tail, head);
    this.legs = [-0.08, 0.08].map((x) => {
      const pivot = new THREE.Group();
      pivot.position.set(x, 0.26, 0.02);
      const leg = box(0.04, 0.24, 0.04, 0xf2a03a, mats);
      leg.position.y = -0.12;
      const foot = box(0.1, 0.03, 0.12, 0xf2a03a, mats);
      foot.position.set(0, -0.25, -0.03);
      pivot.add(leg, foot);
      this.root.add(pivot);
      return pivot;
    });
  }
}

// ---- Hostile mobs: original designs ------------------------------------------
// Each hostile gets its own materials so it can flash red when hurt.

/** Biped helper: body, head and limb pivots (limbs hang from shoulders/hips). */
function biped(mats, c, d) {
  const root = new THREE.Group();
  const legs = [-1, 1].map((s) => {
    const pivot = new THREE.Group();
    pivot.position.set(s * d.hip, d.legH, 0);
    const leg = box(d.legW, d.legH, d.legW, c.legs, mats);
    leg.position.y = -d.legH / 2;
    pivot.add(leg);
    root.add(pivot);
    return pivot;
  });
  const body = box(d.bodyW, d.bodyH, d.bodyD, c.body, mats);
  body.position.y = d.legH + d.bodyH / 2;
  const head = new THREE.Group();
  head.position.y = d.legH + d.bodyH;
  const skull = box(d.head, d.head, d.head, c.head, mats);
  skull.position.y = d.head / 2;
  head.add(skull);
  const arms = [-1, 1].map((s) => {
    const pivot = new THREE.Group();
    pivot.position.set(s * (d.bodyW / 2 + d.armW / 2), d.legH + d.bodyH - 0.05, 0);
    const arm = box(d.armW, d.armH, d.armW, c.arms, mats);
    arm.position.y = -d.armH / 2;
    pivot.add(arm);
    root.add(pivot);
    return pivot;
  });
  root.add(body, head);
  return { root, legs, arms, head, body };
}

/** "Zombie" role: hunched slate-skinned shambler in a ragged cloak, glowing pale eyes. */
class ShamblerModel {
  constructor() {
    const mats = new Map();
    const b = biped(mats, { legs: 0x3b3a44, body: 0x6b4e33, head: 0x6f8a94, arms: 0x6f8a94 },
      { hip: 0.11, legH: 0.8, legW: 0.2, bodyW: 0.5, bodyH: 0.66, bodyD: 0.3, head: 0.46, armW: 0.16, armH: 0.66 });
    Object.assign(this, b, { mats });
    const tatter = box(0.54, 0.16, 0.34, 0x4f3a26, mats);
    tatter.position.set(0, 0.78, 0);
    const eyeL = box(0.08, 0.05, 0.02, 0xf4f0b0, mats);
    eyeL.position.set(-0.11, 0.26, -0.24);
    const eyeR = eyeL.clone(); eyeR.position.x = 0.11;
    this.head.add(eyeL, eyeR);
    this.root.add(tatter);
    this.root.rotation.x = 0;
    this.armsForward = true;
  }
}

/** "Skeleton" role: thin chalk-white archer with violet eye sockets, rib bands and a bow. */
class ArcherModel {
  constructor() {
    const mats = new Map();
    const b = biped(mats, { legs: 0xe6e1d3, body: 0xe6e1d3, head: 0xece8dc, arms: 0xe6e1d3 },
      { hip: 0.1, legH: 0.84, legW: 0.1, bodyW: 0.42, bodyH: 0.66, bodyD: 0.18, head: 0.44, armW: 0.1, armH: 0.66 });
    Object.assign(this, b, { mats });
    for (let i = 0; i < 3; i++) {
      const rib = box(0.44, 0.04, 0.2, 0x8c8577, mats);
      rib.position.set(0, 1.12 + i * 0.13, 0);
      this.root.add(rib);
    }
    const eyeL = box(0.1, 0.08, 0.02, 0x4a2a6a, mats);
    eyeL.position.set(-0.1, 0.24, -0.23);
    const eyeR = eyeL.clone(); eyeR.position.x = 0.1;
    this.head.add(eyeL, eyeR);
    const bow = box(0.04, 0.7, 0.06, 0x7a5432, mats);
    bow.position.set(0, -0.55, -0.08);
    this.arms[0].add(bow);
    this.armsForward = true;
  }
}

/** "Spider" role: dark plum crawler with eight jointed legs and yellow eyes. */
class CrawlerModel {
  constructor() {
    const mats = new Map();
    this.mats = mats;
    this.root = new THREE.Group();
    const abdomen = box(0.8, 0.5, 0.85, 0x3a2236, mats);
    abdomen.position.set(0, 0.55, 0.38);
    const thorax = box(0.55, 0.4, 0.45, 0x4a2c45, mats);
    thorax.position.set(0, 0.5, -0.2);
    const head = box(0.42, 0.34, 0.3, 0x4a2c45, mats);
    head.position.set(0, 0.52, -0.55);
    this.root.add(abdomen, thorax, head);
    for (const [x, y] of [[-0.1, 0.6], [0.1, 0.6], [-0.15, 0.5], [0.15, 0.5]]) {
      const eye = box(0.06, 0.06, 0.02, 0xf2d43a, mats);
      eye.position.set(x, y, -0.71);
      this.root.add(eye);
    }
    this.legs = [];
    for (let i = 0; i < 4; i++) {
      for (const s of [-1, 1]) {
        const pivot = new THREE.Group();
        pivot.position.set(s * 0.25, 0.5, -0.32 + i * 0.16);
        pivot.rotation.y = s * (0.5 - i * 0.33);
        const upper = box(0.75, 0.07, 0.07, 0x2c1a29, mats);
        upper.position.set(s * 0.37, 0.12, 0);
        upper.rotation.z = s * 0.45;
        const lower = box(0.07, 0.55, 0.07, 0x2c1a29, mats);
        lower.position.set(s * 0.72, -0.12, 0);
        pivot.add(upper, lower);
        this.root.add(pivot);
        this.legs.push(pivot);
      }
    }
  }
}

/** "Creeper" role: squat rock-shelled beetle with a glowing fuse crack (swells when about to blow). */
class FuseBeetleModel {
  constructor() {
    const mats = new Map();
    this.mats = mats;
    this.root = new THREE.Group();
    this.shell = new THREE.Group();
    this.shell.position.y = 0.75;
    const dome = box(0.62, 0.7, 0.8, 0x5d6b3a, mats);
    const plateA = box(0.66, 0.2, 0.3, 0x6e5a3c, mats);
    plateA.position.set(0, 0.22, -0.18);
    const plateB = box(0.5, 0.18, 0.3, 0x4c5a30, mats);
    plateB.position.set(0, 0.3, 0.22);
    this.fuse = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.05, 0.6), new THREE.MeshBasicMaterial({ color: 0xff8a1e }));
    this.fuse.position.set(0, 0.38, 0.02);
    const face = box(0.4, 0.22, 0.04, 0x2c3220, mats);
    face.position.set(0, -0.12, -0.41);
    const eyeL = box(0.08, 0.06, 0.02, 0xffb347, mats);
    eyeL.position.set(-0.1, -0.08, -0.44);
    const eyeR = eyeL.clone(); eyeR.position.x = 0.1;
    this.shell.add(dome, plateA, plateB, this.fuse, face, eyeL, eyeR);
    this.root.add(this.shell);
    this.legs = [];
    for (let i = 0; i < 3; i++) {
      for (const s of [-1, 1]) {
        const pivot = new THREE.Group();
        pivot.position.set(s * 0.3, 0.42, -0.25 + i * 0.25);
        const leg = box(0.1, 0.42, 0.1, 0x3d4628, mats);
        leg.position.y = -0.21;
        pivot.add(leg);
        this.root.add(pivot);
        this.legs.push(pivot);
      }
    }
  }
}

/** Thin arrow: shaft and a grey head. */
class ArrowModel {
  constructor(mats) {
    this.root = new THREE.Group();
    const shaft = box(0.04, 0.04, 0.55, 0x8a6a44, mats);
    const tip = box(0.07, 0.07, 0.1, 0x9aa0a8, mats);
    tip.position.z = -0.3;
    const fletch = box(0.12, 0.02, 0.12, 0xe8e8e8, mats);
    fletch.position.z = 0.25;
    this.root.add(shaft, tip, fletch);
  }
}

const MODELS = {
  pig: PigModel, cow: CowModel, sheep: SheepModel, chicken: ChickenModel,
  zombie: ShamblerModel, skeleton: ArcherModel, spider: CrawlerModel, creeper: FuseBeetleModel,
};

/** Pose any of the models: interpolated position, yaw, leg swing, wing flap. */
function poseModel(model, m, alpha) {
  const y = m.prevY + (m.y - m.prevY) * alpha;
  model.root.position.set(m.prevX + (m.x - m.prevX) * alpha, y, m.prevZ + (m.z - m.prevZ) * alpha);
  model.root.rotation.y = m.yaw;
  const pos = m.prevWalkAnimPos + (m.walkAnimPos - m.prevWalkAnimPos) * alpha;
  const speed = m.prevWalkAnimSpeed + (m.walkAnimSpeed - m.prevWalkAnimSpeed) * alpha;
  const swing = Math.cos(pos * 0.6662) * 1.4 * speed;
  const legs = model.legs;
  if (legs.length === 8 || legs.length === 6) {
    legs.forEach((leg, i) => { leg.rotation.x = (i % 2 ? swing : -swing) * 0.5; });
  } else if (legs.length === 4) {
    legs[0].rotation.x = swing; legs[3].rotation.x = swing;
    legs[1].rotation.x = -swing; legs[2].rotation.x = -swing;
  } else {
    legs[0].rotation.x = swing; legs[1].rotation.x = -swing;
  }
  if (model.arms) {
    // Biped: arms swing opposite the legs; shamblers and archers hold them out front.
    const out = model.armsForward ? -Math.PI / 2 + 0.15 : 0;
    const chop = m.swingTime < 6 ? Math.sin((m.swingTime / 6) * Math.PI) * 0.6 : 0;
    model.arms[0].rotation.x = out - swing * 0.3 - chop;
    model.arms[1].rotation.x = out + swing * 0.3 - chop;
  }
  if (model.fuse) {
    // Fuse beetle: the crack pulses; while swelling the shell grows and flashes white.
    const t = performance.now() / 1000;
    const swell = Math.min(1, (m.swell ?? 0) / 30);
    model.fuse.material.color.setRGB(1, 0.45 + 0.35 * Math.abs(Math.sin(t * (2 + swell * 14))), 0.12 + swell * 0.6);
    model.shell.scale.setScalar(1 + swell * 0.25 + (swell > 0 ? Math.sin(t * 30) * 0.03 : 0));
  }
  // Red flash after being hurt (all mobs with their own materials).
  if (model.mats instanceof Map && model.mats.size && model.hurtShown !== (m.hurtTime < 10)) {
    model.hurtShown = m.hurtTime < 10;
    for (const mat of model.mats.values()) mat.emissive?.setRGB(model.hurtShown ? 0.6 : 0, 0, 0);
  }
  if (model.fuse && (m.swell ?? 0) > 0 && Math.floor(performance.now() / 120) % 2 === 0) {
    for (const mat of model.mats.values()) mat.emissive?.setRGB(0.7, 0.7, 0.7);
    model.flashOn = true;
  } else if (model.flashOn) {
    for (const mat of model.mats.values()) mat.emissive?.setRGB(0, 0, 0);
    model.flashOn = false;
  }
  if (model.wings) {
    const falling = m.y < m.prevY - 0.01;
    const flap = falling ? Math.abs(Math.sin(performance.now() / 60)) * 1.2 : 0;
    model.wings[0].rotation.z = flap;
    model.wings[1].rotation.z = -flap;
  }
}

export class MobRenderer {
  constructor(scene) {
    this.scene = scene;
    this.mats = new Map();
    this.models = new Map();
    this.arrows = new Map();
  }

  updateArrows(projectiles, alpha) {
    for (const [id, a] of this.arrows) {
      if (!projectiles.has(id)) {
        this.scene.remove(a.root);
        this.arrows.delete(id);
      }
    }
    for (const p of projectiles.values()) {
      let a = this.arrows.get(p.id);
      if (!a) {
        a = new ArrowModel(this.mats);
        this.arrows.set(p.id, a);
        this.scene.add(a.root);
      }
      a.root.position.set(p.prevX + (p.x - p.prevX) * alpha, p.prevY + (p.y - p.prevY) * alpha, p.prevZ + (p.z - p.prevZ) * alpha);
      if (Math.hypot(p.vx, p.vy, p.vz) > 0.01) a.root.lookAt(a.root.position.x - p.vx, a.root.position.y - p.vy, a.root.position.z - p.vz);
    }
  }

  update(mobs, alpha) {
    for (const [id, model] of this.models) {
      if (!mobs.has(id)) {
        this.scene.remove(model.root);
        this.models.delete(id);
      }
    }
    for (const m of mobs.values()) {
      let model = this.models.get(m.id);
      if (!model) {
        const Model = MODELS[m.type] ?? PigModel;
        // Animals share materials; hostiles own theirs (red flash per mob).
        model = new Model(this.mats);
        this.models.set(m.id, model);
        this.scene.add(model.root);
      }
      poseModel(model, m, alpha);
    }
  }
}
