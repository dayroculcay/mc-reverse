// World state: loaded chunks plus a log of player edits.
//
// Edits are stored separately from chunk data so they survive a chunk being
// unloaded and regenerated, and so a future multiplayer host can send a new
// client "seed + edits" instead of whole chunks.
import { CHUNK_SIZE, WORLD_HEIGHT } from './constants.js';
import { AIR, BLOCKS } from './blocks.js';
import { Chunk, chunkKey, toChunkCoord, toLocal } from './chunk.js';
import { TerrainGenerator } from './terrain.js';
import { makeRng, deriveSeed } from './noise.js';

const blockExists = (id) => Number.isInteger(id) && id >= 0 && id < BLOCKS.length;

export class World {
  constructor({ seed = 1, generator } = {}) {
    this.seed = seed >>> 0;
    this.generator = generator ?? new TerrainGenerator(this.seed);
    this.chunks = new Map();
    this.edits = new Map(); // chunkKey -> Map(blockIndex -> id)
    this.listeners = new Set();
    this.rng = makeRng(deriveSeed(this.seed, 'gameplay')); // loot rolls, drop scatter
  }

  /** Subscribe to world events. Returns an unsubscribe function. */
  on(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  emit(event) {
    for (const fn of this.listeners) fn(event);
  }

  getChunk(cx, cz) {
    return this.chunks.get(chunkKey(cx, cz));
  }

  isChunkLoaded(cx, cz) {
    return this.chunks.has(chunkKey(cx, cz));
  }

  loadChunk(cx, cz) {
    const key = chunkKey(cx, cz);
    let chunk = this.chunks.get(key);
    if (chunk) return chunk;
    chunk = new Chunk(cx, cz);
    this.generator.generateChunk(chunk);
    const edits = this.edits.get(key);
    if (edits) for (const [i, id] of edits) chunk.blocks[i] = id;
    this.chunks.set(key, chunk);
    this.emit({ type: 'chunkLoaded', cx, cz });
    return chunk;
  }

  unloadChunk(cx, cz) {
    if (this.chunks.delete(chunkKey(cx, cz))) this.emit({ type: 'chunkUnloaded', cx, cz });
  }

  /** Block id at world coordinates. Unloaded chunks read as air. */
  getBlock(x, y, z) {
    if (y < 0 || y >= WORLD_HEIGHT) return AIR;
    const chunk = this.chunks.get(chunkKey(toChunkCoord(x), toChunkCoord(z)));
    return chunk ? chunk.blocks[Chunk.index(toLocal(x), y, toLocal(z))] : AIR;
  }

  isLoadedAt(x, z) {
    return this.chunks.has(chunkKey(toChunkCoord(x), toChunkCoord(z)));
  }

  /**
   * Change a block. Returns false if out of bounds or the chunk is not loaded.
   * `cause` is passed through on the event (e.g. {playerId, action}).
   */
  setBlock(x, y, z, id, cause = {}) {
    if (y < 0 || y >= WORLD_HEIGHT) return false;
    const cx = toChunkCoord(x), cz = toChunkCoord(z);
    const key = chunkKey(cx, cz);
    const chunk = this.chunks.get(key);
    if (!chunk) return false;
    const lx = toLocal(x), lz = toLocal(z);
    const old = chunk.get(lx, y, lz);
    if (old === id) return true;
    chunk.set(lx, y, lz, id);
    let edits = this.edits.get(key);
    if (!edits) this.edits.set(key, (edits = new Map()));
    edits.set(Chunk.index(lx, y, lz), id);
    this.emit({ type: 'blockChanged', x, y, z, old, id, cx, cz, lx, lz, ...cause });
    return true;
  }

  /**
   * Apply edits from exportEdits() (a save file or another player's world).
   * Loaded chunks are updated in place and announce each change; unloaded
   * chunks pick the edits up when they are generated.
   */
  importEdits(list, cause = { action: 'import' }) {
    for (const [x, y, z, id] of list) {
      if (y < 0 || y >= WORLD_HEIGHT || !blockExists(id)) continue;
      const cx = toChunkCoord(x), cz = toChunkCoord(z);
      if (this.isChunkLoaded(cx, cz)) {
        this.setBlock(x, y, z, id, cause);
      } else {
        const key = chunkKey(cx, cz);
        let edits = this.edits.get(key);
        if (!edits) this.edits.set(key, (edits = new Map()));
        edits.set(Chunk.index(toLocal(x), y, toLocal(z)), id);
      }
    }
  }

  /** All edits as plain [x, y, z, id] tuples (for saving or syncing). */
  exportEdits() {
    const out = [];
    for (const [key, edits] of this.edits) {
      const [cx, cz] = key.split(',').map(Number);
      for (const [i, id] of edits) {
        const lx = i % CHUNK_SIZE;
        const lz = Math.floor(i / CHUNK_SIZE) % CHUNK_SIZE;
        const y = Math.floor(i / (CHUNK_SIZE * CHUNK_SIZE));
        out.push([cx * CHUNK_SIZE + lx, y, cz * CHUNK_SIZE + lz, id]);
      }
    }
    return out;
  }
}
