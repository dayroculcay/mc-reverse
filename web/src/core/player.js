// Player state and movement physics (NOTES.md §3).
//
// A player is a plain serialisable object. `stepPlayer` advances it by one
// 20 Hz tick given an input snapshot. It never touches rendering, so a future
// multiplayer host can run it for every connected player.
//
// Orientation convention (matches Three.js camera rotation order 'YXZ'):
//   yaw   (radians) 0 looks toward -Z, positive turns left (toward -X).
//   pitch (radians) 0 is level, positive looks up.
import { PHYS, VOID_Y, SPRINT_WINDOW, FLY_TOGGLE_WINDOW, SWING_DURATION } from './constants.js';
import { blockDef, WATER } from './blocks.js';
import { DEFAULT_HOTBAR } from './items.js';
import { createInventory, HOTBAR_SIZE } from './inventory.js';
import { healthState, FOOD } from './health.js';

const EPS = 1e-7;

/** Input for one tick. Movement axes are -1..1; buttons are booleans. */
export function emptyInput() {
  return {
    forward: 0, // +1 = W, -1 = S
    strafe: 0, // +1 = D, -1 = A
    jump: false,
    sneak: false,
    sprint: false,
    attack: false, // left mouse held
    use: false, // right mouse held
    yaw: 0,
    pitch: 0,
    slot: 0,
  };
}

export function createPlayer(id, { x = 0, y = 64, z = 0, mode = 'survival' } = {}) {
  return {
    id,
    mode, // 'survival' | 'creative' (creative only changes breaking speed)
    x, y, z,
    prevX: x, prevY: y, prevZ: z, // previous tick, for render interpolation
    vx: 0, vy: 0, vz: 0,
    yaw: 0, pitch: 0,
    onGround: false,
    horizontalCollision: false,
    inWater: false,
    eyeInWater: false,
    sprinting: false,
    sprintTriggerTime: 0,
    hadForward: false,
    crouching: false,
    flying: false, // creative flight (double-tap jump)
    jumpTriggerTime: 0,
    hadJump: false,
    jumpDelay: 0,
    fallDistance: 0,
    walkDist: 0,
    prevWalkDist: 0, // previous tick, for view-bobbing interpolation
    // Animation state (read by renderers; MC LivingEntity swing + WalkAnimationState)
    swinging: false,
    swingTime: 0,
    walkAnimPos: 0,
    walkAnimSpeed: 0,
    prevWalkAnimPos: 0,
    prevWalkAnimSpeed: 0,
    nextStep: 1,
    spawn: { x, y, z },
    teleportId: 0, // bumped by host-side teleports; clients echo it back (MC awaitingTeleport)
    color: 0, // palette index for the player model
    name: id,
    gravity: PHYS.gravity, // per-player, like MC's GRAVITY attribute (/gravity)
    inventory: createInventory(DEFAULT_HOTBAR), // 36 slots, 0-8 = hotbar
    cursor: null, // stack held by the mouse in the inventory screen
    slot: 0,
    target: null, // block under the crosshair (set by interaction.js)
    mining: { active: false, x: 0, y: 0, z: 0, progress: 0, ticks: 0 },
    breakDelay: 0,
    useCooldown: 0,
    lastInput: emptyInput(),
    ...healthState(),
  };
}

export const playerHeight = (p) => (p.crouching ? PHYS.crouchHeight : PHYS.height);
export const eyeHeight = (p) => (p.crouching ? PHYS.crouchEyeHeight : PHYS.eyeHeight);

export function playerAABB(p, x = p.x, y = p.y, z = p.z, height = playerHeight(p)) {
  const h = PHYS.width / 2;
  return { minX: x - h, minY: y, minZ: z - h, maxX: x + h, maxY: y + height, maxZ: z + h };
}

/** Unit look vector from yaw/pitch (see convention above). */
export function lookVector(yaw, pitch) {
  const c = Math.cos(pitch);
  return { x: -Math.sin(yaw) * c, y: Math.sin(pitch), z: -Math.cos(yaw) * c };
}

// ---- collision helpers ------------------------------------------------------

function collectBoxes(world, minX, minY, minZ, maxX, maxY, maxZ) {
  const boxes = [];
  for (let x = Math.floor(minX); x <= Math.floor(maxX); x++) {
    for (let y = Math.floor(minY); y <= Math.floor(maxY); y++) {
      for (let z = Math.floor(minZ); z <= Math.floor(maxZ); z++) {
        if (y < 0 || blockDef(world.getBlock(x, y, z)).solid) {
          boxes.push({ minX: x, minY: y, minZ: z, maxX: x + 1, maxY: y + 1, maxZ: z + 1 });
        }
      }
    }
  }
  return boxes;
}

function boxesAround(world, box, dx, dy, dz) {
  return collectBoxes(
    world,
    Math.min(box.minX, box.minX + dx), Math.min(box.minY, box.minY + dy), Math.min(box.minZ, box.minZ + dz),
    Math.max(box.maxX, box.maxX + dx) - EPS, Math.max(box.maxY, box.maxY + dy) - EPS, Math.max(box.maxZ, box.maxZ + dz) - EPS,
  );
}

const AXES = {
  x: ['minX', 'maxX', 'y', 'z'],
  y: ['minY', 'maxY', 'x', 'z'],
  z: ['minZ', 'maxZ', 'x', 'y'],
};

const overlaps1D = (aMin, aMax, bMin, bMax) => aMax > bMin + EPS && aMin < bMax - EPS;

function overlapsOn(a, b, axis) {
  return axis === 'x'
    ? overlaps1D(a.minX, a.maxX, b.minX, b.maxX)
    : axis === 'y'
      ? overlaps1D(a.minY, a.maxY, b.minY, b.maxY)
      : overlaps1D(a.minZ, a.maxZ, b.minZ, b.maxZ);
}

/** Clip movement `d` along one axis against boxes (MC: Shapes.collide). */
function clipAxis(axis, box, boxes, d) {
  const [lo, hi, o1, o2] = AXES[axis];
  for (const b of boxes) {
    if (!overlapsOn(box, b, o1) || !overlapsOn(box, b, o2)) continue;
    if (d > 0 && b[lo] >= box[hi] - EPS) d = Math.min(d, b[lo] - box[hi]);
    else if (d < 0 && b[hi] <= box[lo] + EPS) d = Math.max(d, b[hi] - box[lo]);
  }
  return d;
}

function shift(box, axis, d) {
  const [lo, hi] = AXES[axis];
  box[lo] += d;
  box[hi] += d;
}

export function boxIsFree(world, box) {
  const boxes = collectBoxes(world, box.minX, box.minY, box.minZ, box.maxX - EPS, box.maxY - EPS, box.maxZ - EPS);
  return boxes.every((b) => !(overlapsOn(box, b, 'x') && overlapsOn(box, b, 'y') && overlapsOn(box, b, 'z')));
}

/** MC Player.canFallAtLeast: nothing solid within `dist` below the shifted box. */
function canFallAtLeast(world, p, dx, dz, dist) {
  const b = playerAABB(p);
  return boxIsFree(world, {
    minX: b.minX + dx, minY: b.minY - dist - 1e-5, minZ: b.minZ + dz,
    maxX: b.maxX + dx, maxY: b.minY, maxZ: b.maxZ + dz,
  });
}

/** MC Player.maybeBackOffFromEdge: crouching never walks off a ledge. */
function backOffFromEdge(world, p, dx, dz) {
  const STEP = 0.05;
  const drop = PHYS.stepHeight;
  if (!p.crouching || !p.onGround || canFallAtLeast(world, p, 0, 0, drop)) return [dx, dz];
  const toward = (v) => (Math.abs(v) < STEP ? 0 : v - Math.sign(v) * STEP);
  while (dx !== 0 && canFallAtLeast(world, p, dx, 0, drop)) dx = toward(dx);
  while (dz !== 0 && canFallAtLeast(world, p, 0, dz, drop)) dz = toward(dz);
  while (dx !== 0 && dz !== 0 && canFallAtLeast(world, p, dx, dz, drop)) {
    dx = toward(dx);
    dz = toward(dz);
  }
  return [dx, dz];
}

/**
 * Move with collision (MC Entity.move / collide). Resolves Y first, then the
 * horizontal axis with the larger movement, then the other one. Step-up is
 * not needed because every block is a full cube taller than STEP_HEIGHT.
 */
/**
 * Resolve a box's movement against solid blocks, one axis at a time: Y first,
 * then the horizontal axis with the larger movement (MC Entity.collide /
 * Direction.axisStepOrder). Returns the movement actually possible.
 */
export function collideBox(world, box, dx, dy, dz) {
  box = { ...box };
  const boxes = boxesAround(world, box, dx, dy, dz);
  const order = Math.abs(dx) < Math.abs(dz) ? ['y', 'z', 'x'] : ['y', 'x', 'z'];
  const want = { x: dx, y: dy, z: dz };
  const got = { x: 0, y: 0, z: 0 };
  for (const axis of order) {
    if (want[axis] === 0) continue;
    got[axis] = clipAxis(axis, box, boxes, want[axis]);
    shift(box, axis, got[axis]);
  }
  return got;
}

export function moveWithCollision(world, p, dx, dy, dz, events) {
  if (dy <= 0) [dx, dz] = backOffFromEdge(world, p, dx, dz);
  const got = collideBox(world, playerAABB(p), dx, dy, dz);

  p.x += got.x;
  p.y += got.y;
  p.z += got.z;
  const hitX = Math.abs(got.x - dx) > EPS, hitY = Math.abs(got.y - dy) > EPS, hitZ = Math.abs(got.z - dz) > EPS;
  p.horizontalCollision = hitX || hitZ;
  const wasOnGround = p.onGround;
  p.onGround = hitY && dy < 0;
  if (hitX) p.vx = 0;
  if (hitY) p.vy = 0;
  if (hitZ) p.vz = 0;

  // Fall distance and landing (MC Entity/LivingEntity.checkFallDamage):
  // add this tick's drop first, so the last partial step counts; then re-check
  // water at the new position, so landing in water is always safe even when a
  // fast fall crosses the whole pool in one tick.
  if (got.y < 0 && !p.inWater) p.fallDistance -= got.y;
  if (p.inWater || touchingWater(world, p)) p.fallDistance = 0;
  if (p.onGround) {
    if (!wasOnGround && p.fallDistance > 0) {
      events.push({ type: 'land', playerId: p.id, fallDistance: p.fallDistance, block: blockBelow(world, p) });
    }
    p.fallDistance = 0;
  }

  // Footsteps (MC Entity.move: moveDist += horizontal * 0.6, step at each integer).
  if (p.onGround) {
    p.walkDist += Math.hypot(got.x, got.z) * 0.6;
    if (p.walkDist > p.nextStep) {
      p.nextStep = Math.floor(p.walkDist) + 1;
      events.push({ type: 'step', playerId: p.id, block: blockBelow(world, p) });
    }
  }
}

export function blockBelow(world, p) {
  return world.getBlock(Math.floor(p.x), Math.floor(p.y - 0.5), Math.floor(p.z));
}

export function touchingWater(world, p) {
  const b = playerAABB(p);
  for (let x = Math.floor(b.minX + 0.001); x <= Math.floor(b.maxX - 0.001); x++) {
    for (let y = Math.floor(b.minY + 0.001); y <= Math.floor(b.maxY - 0.001); y++) {
      for (let z = Math.floor(b.minZ + 0.001); z <= Math.floor(b.maxZ - 0.001); z++) {
        if (world.getBlock(x, y, z) === WATER) return true;
      }
    }
  }
  return false;
}

/** Add rotated input acceleration to velocity (MC Entity.moveRelative). */
function moveRelative(p, strafe, forward, accel) {
  const len2 = strafe * strafe + forward * forward;
  if (len2 < 1e-7) return;
  if (len2 > 1) {
    const inv = 1 / Math.sqrt(len2);
    strafe *= inv;
    forward *= inv;
  }
  strafe *= accel;
  forward *= accel;
  const s = Math.sin(p.yaw), c = Math.cos(p.yaw);
  p.vx += strafe * c - forward * s;
  p.vz += -strafe * s - forward * c;
}

// ---- one tick -----------------------------------------------------------------

/** Advance one player by one tick. Appends sound/gameplay events to `events`. */
export function stepPlayer(world, p, input, events = []) {
  p.prevX = p.x;
  p.prevY = p.y;
  p.prevZ = p.z;
  p.prevWalkDist = p.walkDist;
  tickSwing(p);
  p.yaw = input.yaw;
  p.pitch = Math.max(-Math.PI / 2, Math.min(Math.PI / 2, input.pitch));
  if (input.slot >= 0 && input.slot < HOTBAR_SIZE) p.slot = input.slot;

  if (p.jumpDelay > 0) p.jumpDelay--;

  // MC LivingEntity.aiStep: snap tiny velocities to zero.
  if (Math.abs(p.vx) < PHYS.minVelocity) p.vx = 0;
  if (Math.abs(p.vy) < PHYS.minVelocity) p.vy = 0;
  if (Math.abs(p.vz) < PHYS.minVelocity) p.vz = 0;

  // Pose: crouch when asked, or stay crouched if there is no room to stand.
  const standBox = playerAABB(p, p.x, p.y, p.z, PHYS.height);
  // Flying players never crouch: Shift means "descend" (MC Player.getDesiredPose).
  p.crouching = !p.flying && (input.sneak || (p.crouching && !boxIsFree(world, standBox)));

  // Sprinting (MC LocalPlayer.aiStep): hold the sprint key, or double-tap
  // forward. The first forward press opens a SPRINT_WINDOW-tick window; a
  // second press inside it starts sprinting. Crouching or backing up cancels it.
  if (p.sprintTriggerTime > 0) p.sprintTriggerTime--;
  const forwardNow = input.forward > 0;
  if (input.sneak || input.forward < 0) p.sprintTriggerTime = 0;
  if (!p.sprinting && forwardNow && !p.crouching) {
    if (!p.hadForward) {
      if (p.sprintTriggerTime > 0) p.sprinting = true;
      else p.sprintTriggerTime = SPRINT_WINDOW;
    }
    if (input.sprint) p.sprinting = true;
  } else if (p.sprinting && (!forwardNow || p.crouching || (p.horizontalCollision && !p.inWater))) {
    p.sprinting = false;
  }
  p.hadForward = forwardNow;

  // Input vector (LocalPlayer.modifyInput).
  let strafe = input.strafe * PHYS.inputFriction;
  let forward = input.forward * PHYS.inputFriction;
  if (p.useTicks > 0) {
    // Eating slows you down (MC UseEffects.DEFAULT speedMultiplier 0.2).
    strafe *= FOOD.useSlowdown;
    forward *= FOOD.useSlowdown;
  }
  if (p.crouching) {
    strafe *= PHYS.sneakInputScale;
    forward *= PHYS.sneakInputScale;
  }

  p.inWater = touchingWater(world, p);
  const eye = p.y + eyeHeight(p);
  p.eyeInWater = world.getBlock(Math.floor(p.x), Math.floor(eye), Math.floor(p.z)) === WATER;

  // Creative flight toggle (MC LocalPlayer.aiStep): a second jump press
  // within FLY_TOGGLE_WINDOW ticks of the first toggles flying. Taking off
  // from the ground also jumps.
  const jumpPressed = input.jump && !p.hadJump;
  p.hadJump = input.jump;
  let toggledFlight = false;
  if (p.mode !== 'creative') p.flying = false;
  else if (jumpPressed) {
    if (p.jumpTriggerTime === 0) {
      p.jumpTriggerTime = FLY_TOGGLE_WINDOW;
    } else {
      p.flying = !p.flying;
      if (p.flying && p.onGround) jumpFromGround(world, p, events);
      events.push({ type: p.flying ? 'flyStart' : 'flyStop', playerId: p.id });
      toggledFlight = true;
      p.jumpTriggerTime = 0;
    }
  }

  if (p.flying) {
    // Space / Shift move straight up and down (MC: ± flyingSpeed * 3 per tick).
    const ya = (input.jump ? 1 : 0) - (input.sneak ? 1 : 0);
    p.vy += ya * PHYS.flyingSpeed * PHYS.flyVerticalAccel;
    p.fallDistance = 0;
    travelFlying(world, p, strafe, forward, events);
    if (p.onGround) {
      p.flying = false; // touching the ground ends flight
      events.push({ type: 'flyStop', playerId: p.id });
    }
    if (p.jumpTriggerTime > 0) p.jumpTriggerTime--;
    updateWalkAnimation(p);
    if (p.y < VOID_Y) respawn(p);
    return events;
  }

  // Jumping (LivingEntity.aiStep / jumpFromGround).
  if (input.jump && !toggledFlight) {
    if (p.inWater) {
      p.vy += PHYS.waterSwimUp;
    } else if (p.onGround && p.jumpDelay === 0) {
      jumpFromGround(world, p, events);
      p.jumpDelay = PHYS.jumpDelayTicks;
    }
  } else {
    p.jumpDelay = 0;
  }

  if (p.inWater) travelInWater(world, p, strafe, forward, events);
  else travelInAir(world, p, strafe, forward, events);
  if (p.jumpTriggerTime > 0) p.jumpTriggerTime--; // MC Player.aiStep, after the toggle check
  updateWalkAnimation(p);

  if (p.y < VOID_Y) respawn(p);
  return events;
}

/**
 * Start an arm swing (MC LivingEntity.swing): restarts only once the current
 * swing is at least half done, so holding the button keeps a steady rhythm.
 */
export function swingArm(p) {
  if (!p.swinging || p.swingTime >= SWING_DURATION / 2 || p.swingTime < 0) {
    p.swingTime = -1;
    p.swinging = true;
  }
}

function tickSwing(p) {
  if (p.swinging) {
    p.swingTime++;
    if (p.swingTime >= SWING_DURATION) {
      p.swingTime = 0;
      p.swinging = false;
    }
  } else {
    p.swingTime = 0;
  }
}

/** Swing progress 0..1 for rendering (MC getAttackAnim), interpolated by alpha. */
export function swingProgress(p, alpha = 0) {
  if (!p.swinging) return 0;
  return Math.max(0, Math.min(1, (p.swingTime + alpha) / SWING_DURATION));
}

/** MC calculateEntityAnimation + WalkAnimationState.update. */
export function updateWalkAnimation(p) {
  p.prevWalkAnimPos = p.walkAnimPos;
  p.prevWalkAnimSpeed = p.walkAnimSpeed;
  const dist = Math.hypot(p.x - p.prevX, p.z - p.prevZ);
  const target = Math.min(dist * 4, 1);
  p.walkAnimSpeed += (target - p.walkAnimSpeed) * 0.4;
  p.walkAnimPos += p.walkAnimSpeed;
}

/** MC LivingEntity.jumpFromGround. */
function jumpFromGround(world, p, events) {
  p.vy = Math.max(PHYS.jumpVelocity, p.vy);
  if (p.sprinting) {
    p.vx += -Math.sin(p.yaw) * PHYS.sprintJumpBoost;
    p.vz += -Math.cos(p.yaw) * PHYS.sprintJumpBoost;
  }
  events.push({ type: 'jump', playerId: p.id, block: blockBelow(world, p) });
}

/**
 * MC Player.travel while flying: normal air movement with the flying
 * acceleration, then vertical speed is reset to 0.6x its value from before
 * the move, which cancels gravity.
 */
function travelFlying(world, p, strafe, forward, events) {
  const vyBefore = p.vy;
  moveRelative(p, strafe, forward, PHYS.flyingSpeed * (p.sprinting ? 2 : 1));
  moveWithCollision(world, p, p.vx, p.vy, p.vz, events);
  p.vx *= PHYS.horizontalDrag;
  p.vz *= PHYS.horizontalDrag;
  p.vy = vyBefore * PHYS.flyVerticalDrag;
}

/** MC LivingEntity.travelInAir. */
function travelInAir(world, p, strafe, forward, events) {
  const friction = p.onGround ? blockDef(blockBelow(world, p)).friction : 1;
  let accel;
  if (p.onGround) {
    const speed = PHYS.walkSpeed * (p.sprinting ? PHYS.sprintMultiplier : 1);
    // MC getFrictionInfluencedSpeed: slippery blocks give less grip.
    accel = friction > 0.6 ? speed * (0.21600002 / (friction * friction * friction)) : speed;
  } else {
    accel = p.sprinting ? PHYS.airAccelSprint : PHYS.airAccel;
  }
  moveRelative(p, strafe, forward, accel);
  moveWithCollision(world, p, p.vx, p.vy, p.vz, events);

  const h = friction * PHYS.horizontalDrag;
  p.vy = (p.vy - p.gravity) * PHYS.verticalDrag;
  p.vx *= h;
  p.vz *= h;
}

/** Simplified MC LivingEntity.travelInFluid (water only). */
function travelInWater(world, p, strafe, forward, events) {
  moveRelative(p, strafe, forward, PHYS.waterAccel);
  const startY = p.y;
  moveWithCollision(world, p, p.vx, p.vy, p.vz, events);
  p.vx *= PHYS.waterDrag;
  p.vy *= PHYS.waterDrag;
  p.vz *= PHYS.waterDrag;
  p.vy -= p.gravity / 16; // MC getFluidFallingAdjustedMovement
  // Let the player climb out onto a ledge (MC: isFree check, then vy = 0.3).
  if (p.horizontalCollision) {
    const b = playerAABB(p, p.x + p.vx, startY + p.vy + 0.6, p.z + p.vz);
    if (boxIsFree(world, b)) p.vy = PHYS.waterClimbOut;
  }
}

export function respawn(p) {
  p.x = p.prevX = p.spawn.x;
  p.y = p.prevY = p.spawn.y;
  p.z = p.prevZ = p.spawn.z;
  p.vx = p.vy = p.vz = 0;
  p.fallDistance = 0;
}
