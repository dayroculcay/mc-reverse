// Original boxy pig model: pink body, square head with a darker snout and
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
        model = new PigModel(this.mats);
        this.models.set(m.id, model);
        this.scene.add(model.root);
      }
      model.update(m, alpha);
    }
  }
}
