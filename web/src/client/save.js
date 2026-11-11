// Keeps a world's edits and the player's position in this browser's
// localStorage, keyed by seed, so builds survive a page reload. This is a
// per-browser convenience only: nothing is sent anywhere, and the page works
// normally if storage is unavailable.
const VERSION = 1;
const key = (seed) => `voxel-sandbox:world:${seed}`;

export function loadSave(seed) {
  try {
    const raw = localStorage.getItem(key(seed));
    if (!raw) return null;
    const data = JSON.parse(raw);
    if (data?.version !== VERSION || !Array.isArray(data.edits)) return null;
    return data;
  } catch {
    return null;
  }
}

export function clearSave(seed) {
  try {
    localStorage.removeItem(key(seed));
  } catch { /* ignore */ }
}

/** Returns true if the save was written. */
export function writeSave(sim, player, view) {
  try {
    const data = {
      version: VERSION,
      savedAt: Date.now(),
      edits: sim.world.exportEdits(),
      dayTime: sim.dayTime,
      player: {
        x: player.x, y: player.y, z: player.z,
        yaw: view.yaw, pitch: view.pitch, slot: player.slot, mode: player.mode, gravity: player.gravity,
        inventory: player.inventory,
        health: player.health, food: player.food, saturation: player.saturation,
      },
    };
    localStorage.setItem(key(sim.world.seed), JSON.stringify(data));
    return true;
  } catch {
    return false; // private mode, quota full, or storage blocked
  }
}
