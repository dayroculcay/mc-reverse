// Voxel raycast (NOTES.md §2.1). Same idea as BlockGetter.traverseBlocks:
// walk the grid one block at a time, always crossing the nearest boundary
// (Amanatides & Woo DDA). All blocks are full cubes in this demo, so the
// first targetable block visited is the hit.
import { blockDef } from './blocks.js';

/**
 * @returns {{x,y,z, face:{x,y,z}, distance:number, block:number} | null}
 *   face is the outward normal of the face that was entered ({0,0,0} if the
 *   ray started inside the block).
 */
export function raycast(world, ox, oy, oz, dx, dy, dz, maxDist, isTarget = (id) => blockDef(id).targetable) {
  const len = Math.hypot(dx, dy, dz);
  if (len === 0) return null;
  dx /= len; dy /= len; dz /= len;

  let x = Math.floor(ox), y = Math.floor(oy), z = Math.floor(oz);
  const stepX = Math.sign(dx), stepY = Math.sign(dy), stepZ = Math.sign(dz);
  const tDeltaX = stepX ? Math.abs(1 / dx) : Infinity;
  const tDeltaY = stepY ? Math.abs(1 / dy) : Infinity;
  const tDeltaZ = stepZ ? Math.abs(1 / dz) : Infinity;
  const frac = (v, s) => (s > 0 ? Math.floor(v) + 1 - v : v - Math.floor(v));
  let tMaxX = stepX ? frac(ox, stepX) * tDeltaX : Infinity;
  let tMaxY = stepY ? frac(oy, stepY) * tDeltaY : Infinity;
  let tMaxZ = stepZ ? frac(oz, stepZ) * tDeltaZ : Infinity;

  const face = { x: 0, y: 0, z: 0 };
  let t = 0;
  while (t <= maxDist) {
    const id = world.getBlock(x, y, z);
    if (isTarget(id)) return { x, y, z, face: { ...face }, distance: t, block: id };
    face.x = face.y = face.z = 0;
    if (tMaxX < tMaxY && tMaxX < tMaxZ) {
      x += stepX; t = tMaxX; tMaxX += tDeltaX; face.x = -stepX;
    } else if (tMaxY < tMaxZ) {
      y += stepY; t = tMaxY; tMaxY += tDeltaY; face.y = -stepY;
    } else {
      z += stepZ; t = tMaxZ; tMaxZ += tDeltaZ; face.z = -stepZ;
    }
  }
  return null;
}
