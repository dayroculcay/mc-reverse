// First-person hand: the Rover sleeve and glove when the slot is empty,
// otherwise the held item. Drawn in its own scene and camera after the world
// (with a cleared depth buffer) so it never clips into blocks, like MC's
// ItemInHandRenderer. Swing timing comes from the player's 6-tick swing.
import * as THREE from 'three';
import { itemDef } from '../core/items.js';
import { blockDef } from '../core/blocks.js';
import { swingProgress } from '../core/player.js';
import { BLOCK_FACES } from './textures.js';
import { ROVER_COLORS } from './playerModel.js';

const HAND_FOV = 70; // the hand does not widen with sprint/fly FOV (MC renders it with a fixed FOV)

export class HandRenderer {
  constructor(atlas, atlasTexture, icons, colors = ROVER_COLORS) {
    this.atlas = atlas;
    this.atlasTexture = atlasTexture;
    this.icons = icons;
    this.colors = colors;
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(HAND_FOV, 1, 0.01, 10);
    this.ambient = new THREE.AmbientLight(0xffffff, 0.9);
    this.sun = new THREE.DirectionalLight(0xffffff, 1.2);
    this.sun.position.set(0.3, 1, 0.5);
    this.scene.add(this.ambient, this.sun);
    this.pivot = new THREE.Group(); // animated
    this.scene.add(this.pivot);
    this.heldKey = null;
    this.equip = 1; // 0 = lowered, 1 = raised (MC mainHandHeight)
    this.lastSlot = -1;
  }

  setAspect(aspect) {
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
  }

  build(itemName) {
    this.pivot.clear();
    const def = itemDef(itemName);
    let mesh;
    if (!def) {
      // Empty slot: Rover's bare forearm and hand reaching in from the lower
      // right (placement as in MC FirstPersonHandsAndItemsRenderer.renderPlayerArm).
      const arm = new THREE.Group();
      const skin = new THREE.MeshLambertMaterial({ color: this.colors.skin ?? 0xd9a27c });
      const forearm = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.2, 0.72), skin);
      forearm.position.z = 0.06;
      const hand = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.2, 0.2), skin);
      hand.position.set(0, 0.01, -0.36);
      const cuff = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.24, 0.16), new THREE.MeshLambertMaterial({ color: this.colors.suit }));
      cuff.position.z = 0.42; // the end of the suit sleeve, near the bottom of the screen
      arm.add(forearm, hand, cuff);
      arm.rotation.set(0.18, 0.42, 0.12); // points in toward the centre of the screen
      arm.position.set(0.5, -0.42, -0.55);
      mesh = arm;
    } else if (def.kind === 'block' && blockDef(def.block).shape !== 'cross') {
      const g = new THREE.BoxGeometry(0.32, 0.32, 0.32);
      const [top, side, bottom] = BLOCK_FACES[blockDef(def.block).name].map((t) => this.atlas.uv(t));
      const uv = g.attributes.uv;
      const faces = [side, side, top, bottom, side, side];
      for (let f = 0; f < 6; f++) {
        for (let v = 0; v < 4; v++) {
          const i = f * 4 + v, r = faces[f];
          uv.setXY(i, r.u0 + uv.getX(i) * (r.u1 - r.u0), r.v0 + uv.getY(i) * (r.v1 - r.v0));
        }
      }
      mesh = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ map: this.atlasTexture, alphaTest: 0.5 }));
      mesh.position.set(0.42, -0.36, -0.7);
      mesh.rotation.set(0.15, 0.75, 0);
    } else {
      // Tools and materials: the icon as a thin plate held diagonally.
      const tex = new THREE.CanvasTexture(this.icons.get(itemName));
      tex.magFilter = tex.minFilter = THREE.NearestFilter;
      tex.generateMipmaps = false;
      tex.colorSpace = THREE.SRGBColorSpace;
      mesh = new THREE.Mesh(new THREE.PlaneGeometry(0.5, 0.5), new THREE.MeshLambertMaterial({ map: tex, alphaTest: 0.5, side: THREE.DoubleSide }));
      mesh.position.set(0.4, -0.3, -0.62);
      mesh.rotation.set(0, -0.5, 0.15);
    }
    this.pivot.add(mesh);
  }

  /**
   * @param p      local player
   * @param alpha  tick interpolation
   * @param bob    {x, y} view-bob offset in camera space (from the world renderer)
   * @param light  sky light factor 0.24..1
   */
  update(p, alpha, dt, bob, light) {
    const held = p.inventory[p.slot]?.item ?? null;
    if (held !== this.heldKey) {
      this.build(held);
      this.heldKey = held;
    }
    if (p.slot !== this.lastSlot) {
      if (this.lastSlot !== -1) this.equip = 0; // dip and come back up on switching
      this.lastSlot = p.slot;
    }
    this.equip = Math.min(1, this.equip + dt * 6);

    const swing = swingProgress(p, alpha);
    const s = Math.sin(swing * Math.PI);
    const sq = Math.sin(Math.sqrt(swing) * Math.PI);
    if (this.heldKey === null) {
      // Bare-arm swing: MC renderPlayerArm offsets -0.3·sin(√a·π), 0.4·sin(√a·2π),
      // -0.4·sin(a·π), turning sin(√a·π)·70° and tilting sin(a²·π)·-20°.
      const deg = Math.PI / 180;
      this.pivot.position.set(-0.3 * sq * 0.6 + bob.x * 0.6, 0.4 * Math.sin(Math.sqrt(swing) * Math.PI * 2) * 0.35 - (1 - this.equip) * 0.6 + bob.y * 0.6, -0.4 * s * 0.6);
      this.pivot.rotation.set(0, sq * 70 * deg * 0.5, Math.sin(swing * swing * Math.PI) * -20 * deg);
    } else {
      this.pivot.position.set(-sq * 0.25 + bob.x * 0.6, Math.sin(Math.sqrt(swing) * Math.PI * 2) * 0.12 - (1 - this.equip) * 0.6 + bob.y * 0.6, -s * 0.2);
      this.pivot.rotation.set(-sq * 0.9, s * 0.35, -s * 0.25);
    }

    this.ambient.intensity = 0.9 * light;
    this.sun.intensity = 1.2 * light;
  }
}
