import { CHUNK_SIZE, WORLD_HEIGHT } from './constants.js';
import { AIR } from './blocks.js';

/** A 16 x WORLD_HEIGHT x 16 column of block ids. Pure data, no rendering. */
export class Chunk {
  constructor(cx, cz) {
    this.cx = cx;
    this.cz = cz;
    this.blocks = new Uint8Array(CHUNK_SIZE * CHUNK_SIZE * WORLD_HEIGHT);
    this.version = 0; // bumped on every change; renderers can compare against it
  }

  static index(lx, y, lz) {
    return (y * CHUNK_SIZE + lz) * CHUNK_SIZE + lx;
  }

  get(lx, y, lz) {
    if (y < 0 || y >= WORLD_HEIGHT) return AIR;
    return this.blocks[Chunk.index(lx, y, lz)];
  }

  set(lx, y, lz, id) {
    if (y < 0 || y >= WORLD_HEIGHT) return;
    this.blocks[Chunk.index(lx, y, lz)] = id;
    this.version++;
  }
}

export const chunkKey = (cx, cz) => `${cx},${cz}`;
export const toChunkCoord = (v) => Math.floor(v / CHUNK_SIZE);
export const toLocal = (v) => ((v % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
