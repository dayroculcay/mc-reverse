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

const MODELS = { pig: PigModel, cow: CowModel, sheep: SheepModel, chicken: ChickenModel };

/** Pose any of the models: interpolated position, yaw, leg swing, wing flap. */
function poseModel(model, m, alpha) {
  const y = m.prevY + (m.y - m.prevY) * alpha;
  model.root.position.set(m.prevX + (m.x - m.prevX) * alpha, y, m.prevZ + (m.z - m.prevZ) * alpha);
  model.root.rotation.y = m.yaw;
  const pos = m.prevWalkAnimPos + (m.walkAnimPos - m.prevWalkAnimPos) * alpha;
  const speed = m.prevWalkAnimSpeed + (m.walkAnimSpeed - m.prevWalkAnimSpeed) * alpha;
  const swing = Math.cos(pos * 0.6662) * 1.4 * speed;
  const legs = model.legs;
  if (legs.length === 4) {
    legs[0].rotation.x = swing; legs[3].rotation.x = swing;
    legs[1].rotation.x = -swing; legs[2].rotation.x = -swing;
  } else {
    legs[0].rotation.x = swing; legs[1].rotation.x = -swing;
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
        model = new (MODELS[m.type] ?? PigModel)(this.mats);
        this.models.set(m.id, model);
        this.scene.add(model.root);
      }
      poseModel(model, m, alpha);
    }
  }
}
