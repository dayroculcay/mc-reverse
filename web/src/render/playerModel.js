// "Rover": an original blocky explorer character used for third-person view
// and (later) other players. Built from boxes with solid colours so it needs
// no texture art. Animation follows MC's HumanoidModel timing (walk cycle
// constant 0.6662, arm amplitude 1.0 rad, leg 1.4 rad) and the 6-tick swing.
import * as THREE from 'three';

// Total height 1.8 blocks to match the player hitbox (NOTES.md §3.1).
const DIM = {
  legH: 0.72, legW: 0.2, legD: 0.22,
  bodyH: 0.6, bodyW: 0.48, bodyD: 0.28,
  headS: 0.48,
  armH: 0.6, armW: 0.16, armD: 0.18,
};

/** Default colour scheme; pass your own per player for multiplayer. */
export const ROVER_COLORS = Object.freeze({
  suit: 0xd9772b, // orange jumpsuit
  trim: 0x2e3440, // belt, gloves, boots
  helmet: 0xe8ecef,
  visor: 0x1f6f8b,
  pack: 0x6b7a3a, // olive backpack
  light: 0xf6e05e, // antenna tip
  skin: 0xd9a27c, // bare forearm in first person
});

/** A few ready-made schemes for other players. */
export const ROVER_PALETTES = [
  ROVER_COLORS,
  { ...ROVER_COLORS, suit: 0x3f7fd0, pack: 0x8a5a2b, visor: 0x7a2e8b },
  { ...ROVER_COLORS, suit: 0x3fa35b, pack: 0x5b4b8a, visor: 0xb5651d },
  { ...ROVER_COLORS, suit: 0xc0392b, pack: 0x2c6e6e, visor: 0x2b8a3e },
];

function box(w, h, d, color, materials) {
  let m = materials.get(color);
  if (!m) {
    m = new THREE.MeshLambertMaterial({ color });
    materials.set(color, m);
  }
  return new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m);
}

/**
 * Build a pivot (Group at a joint) holding a box that hangs below it, so
 * rotating the pivot swings the limb from the shoulder or hip.
 */
function limb(w, h, d, color, materials, endColor, endLen) {
  const pivot = new THREE.Group();
  const upper = box(w, h - endLen, d, color, materials);
  upper.position.y = -(h - endLen) / 2;
  const end = box(w * 1.06, endLen, d * 1.06, endColor, materials);
  end.position.y = -h + endLen / 2;
  pivot.add(upper, end);
  return pivot;
}

export class PlayerModel {
  constructor(colors = ROVER_COLORS) {
    const c = { ...ROVER_COLORS, ...colors };
    const mats = new Map();
    this.materials = mats;
    this.root = new THREE.Group(); // at the feet, rotated by body yaw
    const D = DIM;

    this.leftLeg = limb(D.legW, D.legH, D.legD, c.suit, mats, c.trim, 0.14);
    this.rightLeg = limb(D.legW, D.legH, D.legD, c.suit, mats, c.trim, 0.14);
    this.leftLeg.position.set(-0.12, D.legH, 0);
    this.rightLeg.position.set(0.12, D.legH, 0);

    this.body = new THREE.Group();
    this.body.position.y = D.legH;
    const torso = box(D.bodyW, D.bodyH, D.bodyD, c.suit, mats);
    torso.position.y = D.bodyH / 2;
    const belt = box(D.bodyW * 1.02, 0.07, D.bodyD * 1.04, c.trim, mats);
    belt.position.y = 0.08;
    const pack = box(D.bodyW * 0.72, D.bodyH * 0.7, 0.14, c.pack, mats);
    pack.position.set(0, D.bodyH * 0.55, D.bodyD / 2 + 0.07); // on the back (+z = behind)
    this.body.add(torso, belt, pack);

    this.leftArm = limb(D.armW, D.armH, D.armD, c.suit, mats, c.trim, 0.12);
    this.rightArm = limb(D.armW, D.armH, D.armD, c.suit, mats, c.trim, 0.12);
    this.leftArm.position.set(-(D.bodyW / 2 + D.armW / 2), D.bodyH - 0.04, 0);
    this.rightArm.position.set(D.bodyW / 2 + D.armW / 2, D.bodyH - 0.04, 0);
    this.body.add(this.leftArm, this.rightArm);

    this.head = new THREE.Group(); // pivots at the neck
    this.head.position.y = D.legH + D.bodyH;
    const S = D.headS;
    const helmet = box(S, S, S, c.helmet, mats);
    helmet.position.y = S / 2;
    const visor = box(S * 0.84, S * 0.3, 0.04, c.visor, mats);
    visor.position.set(0, S * 0.58, -S / 2 - 0.015); // front (-z = facing direction)
    const antenna = box(0.035, 0.18, 0.035, c.trim, mats);
    antenna.position.set(S * 0.3, S + 0.09, S * 0.15);
    const tip = box(0.07, 0.07, 0.07, c.light, mats);
    tip.position.set(S * 0.3, S + 0.2, S * 0.15);
    this.head.add(helmet, visor, antenna, tip);

    this.root.add(this.leftLeg, this.rightLeg, this.body, this.head);
  }

  /**
   * Pose the model.
   * @param s {x, y, z, yaw, pitch, walkPos, walkSpeed, swing (0..1), crouching, flying}
   */
  update(s) {
    this.root.position.set(s.x, s.y, s.z);
    this.root.rotation.y = s.yaw;
    this.head.rotation.x = s.pitch; // look up/down (head only)

    // Walk cycle (MC HumanoidModel.setupAnim): opposite arm and leg together.
    const phase = s.walkPos * 0.6662;
    const amp = s.flying ? s.walkSpeed * 0.3 : s.walkSpeed;
    this.rightLeg.rotation.x = Math.cos(phase) * 1.4 * amp;
    this.leftLeg.rotation.x = Math.cos(phase + Math.PI) * 1.4 * amp;
    this.rightArm.rotation.x = Math.cos(phase + Math.PI) * 1.0 * amp;
    this.leftArm.rotation.x = Math.cos(phase) * 1.0 * amp;
    this.rightArm.rotation.z = 0;

    // Swing: a quick downward chop of the right arm.
    if (s.swing > 0) {
      const k = Math.sin(Math.sqrt(s.swing) * Math.PI);
      this.rightArm.rotation.x -= k * 1.6;
      this.rightArm.rotation.z = -Math.sin(s.swing * Math.PI) * 0.4;
    }

    // Crouch: lean forward and lower (hitbox is 1.5 tall when crouching).
    const crouch = s.crouching ? 1 : 0;
    this.body.rotation.x = -0.45 * crouch;
    this.body.position.y = DIM.legH - 0.2 * crouch;
    this.body.position.z = -0.12 * crouch;
    this.head.position.y = DIM.legH + DIM.bodyH - 0.3 * crouch;
    this.head.position.z = -0.25 * crouch;
    this.leftLeg.position.z = this.rightLeg.position.z = 0.12 * crouch;
    this.leftLeg.position.y = this.rightLeg.position.y = DIM.legH - 0.06 * crouch;
  }

  /** Floating name tag above the head (other players only). */
  setName(name) {
    if (this.nameTag?.userData.name === name) return;
    if (this.nameTag) {
      this.root.remove(this.nameTag);
      this.nameTag.material.map.dispose();
      this.nameTag.material.dispose();
    }
    const c = document.createElement('canvas');
    const g = c.getContext('2d');
    g.font = 'bold 28px ui-monospace, Menlo, monospace';
    const w = Math.ceil(g.measureText(name).width) + 20;
    c.width = w;
    c.height = 40;
    g.font = 'bold 28px ui-monospace, Menlo, monospace';
    g.fillStyle = 'rgba(0,0,0,0.45)';
    g.fillRect(0, 0, w, 40);
    g.fillStyle = '#fff';
    g.textBaseline = 'middle';
    g.fillText(name, 10, 21);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true }));
    sprite.scale.set((w / 40) * 0.28, 0.28, 1);
    sprite.position.y = 2.2;
    sprite.renderOrder = 10;
    sprite.userData.name = name;
    this.nameTag = sprite;
    this.root.add(sprite);
  }

  dispose() {
    this.root.traverse((o) => o.isMesh && o.geometry.dispose());
    for (const m of this.materials.values()) m.dispose();
  }
}
