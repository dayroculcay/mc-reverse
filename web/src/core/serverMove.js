// Host-side handling of a client's movement report (NOTES.md §5).
//
// Like MC (ServerGamePacketListenerImpl.handleMovePlayer), each client runs
// its own player's physics and reports where it ended up every tick. The host
// accepts the report after a few checks, and otherwise snaps the client back
// with a teleport the client must acknowledge.
import { blockBelow, boxIsFree, collideBox, playerAABB, touchingWater, updateWalkAnimation } from './player.js';

export const MOVE_CHECK = Object.freeze({
  tooQuickly: 100, // squared distance beyond the expected movement ("moved too quickly")
  wrongly: 0.0625, // squared horizontal error after a collision-checked move ("moved wrongly")
  maxBatch: 5, // deltaPackets is capped at 5 in MC
});

const finite = (...v) => v.every(Number.isFinite);

/**
 * Apply one movement report to player p.
 * @param msg {tp, x, y, z, yaw, pitch, onGround, sprinting, crouching, flying, horizontalCollision}
 * @returns {{accepted: boolean, reason?: string}}
 */
export function applyClientMove(world, p, msg, events) {
  if (p.dead) return { accepted: false, reason: 'dead' };
  // Ignore stale reports until the client confirms our latest teleport (MC awaitingTeleport).
  if (msg.tp !== p.teleportId) return { accepted: false, reason: 'awaiting teleport' };
  if (!finite(msg.x, msg.y, msg.z, msg.yaw, msg.pitch)) return { accepted: false, reason: 'invalid' };

  p.yaw = msg.yaw;
  p.pitch = Math.max(-Math.PI / 2, Math.min(Math.PI / 2, msg.pitch));

  const dx = msg.x - p.x, dy = msg.y - p.y, dz = msg.z - p.z;
  const moved = dx * dx + dy * dy + dz * dz;
  const expected = p.vx * p.vx + p.vy * p.vy + p.vz * p.vz; // last accepted movement
  if (moved - expected > MOVE_CHECK.tooQuickly) return { accepted: false, reason: 'moved too quickly', snapBack: true };

  // Jump: was on the ground, now isn't, and moved up (MC calls jumpFromGround here).
  if (p.onGround && !msg.onGround && dy > 0) {
    events.push({ type: 'jump', playerId: p.id, block: blockBelow(world, p) });
  }

  // Move our copy of the box with collision and compare with the client's claim.
  const got = collideBox(world, playerAABB(p), dx, dy, dz);
  const ex = msg.x - (p.x + got.x), ez = msg.z - (p.z + got.z);
  // MC zeroes the vertical difference here (its check is always true), so only x/z count.
  const wrong = ex * ex + ez * ez > MOVE_CHECK.wrongly && p.mode !== 'creative';
  const target = playerAABB(p, msg.x, msg.y, msg.z, msg.crouching ? 1.5 : 1.8);
  const wasStuck = !boxIsFree(world, playerAABB(p));
  if (wrong && !wasStuck && !boxIsFree(world, target)) return { accepted: false, reason: 'moved wrongly', snapBack: true };

  // Accept.
  p.prevX = p.x; p.prevY = p.y; p.prevZ = p.z;
  p.vx = dx; p.vy = dy; p.vz = dz;
  p.x = msg.x; p.y = msg.y; p.z = msg.z;
  p.crouching = Boolean(msg.crouching);
  p.sprinting = Boolean(msg.sprinting);
  p.flying = Boolean(msg.flying) && p.mode === 'creative';
  p.horizontalCollision = Boolean(msg.horizontalCollision);
  p.inWater = touchingWater(world, p);
  const wasOnGround = p.onGround;
  p.onGround = Boolean(msg.onGround);

  // Fall distance from the reported movement (MC doCheckFallDamage); moving up resets it.
  if (dy > 0 || p.flying) p.fallDistance = 0;
  else if (!p.inWater) p.fallDistance -= dy;
  if (p.inWater) p.fallDistance = 0;
  if (p.onGround) {
    if (!wasOnGround && p.fallDistance > 0) {
      events.push({ type: 'land', playerId: p.id, fallDistance: p.fallDistance, block: blockBelow(world, p) });
    }
    p.fallDistance = 0;
  }

  // Footsteps for other players to hear (same rule as Entity.move).
  if (p.onGround) {
    p.walkDist += Math.hypot(dx, dz) * 0.6;
    if (p.walkDist > p.nextStep) {
      p.nextStep = Math.floor(p.walkDist) + 1;
      events.push({ type: 'step', playerId: p.id, block: blockBelow(world, p) });
    }
  }
  updateWalkAnimation(p);
  return { accepted: true };
}
