import { Simulation } from '../src/core/simulation.js';
import { FlatGenerator } from '../src/core/terrain.js';

/** Empty world: no blocks at all. */
export class EmptyGenerator {
  generateChunk() {}
  columnTop() {
    return { y: 0, block: 0 };
  }
}

/** Flat grass world (surface y=4, so players stand at y=5) with one player. */
export function flatSim({ x = 0.5, z = 0.5, mode = 'survival', generator = new FlatGenerator(4) } = {}) {
  const sim = new Simulation({ seed: 1, generator, loadRadius: 2, chunksPerTick: 100 });
  const p = sim.addPlayer('p1', { spawn: { x, y: 5, z }, mode });
  sim.step(); // load the area
  return { sim, p, world: sim.world };
}

/** Run n ticks with the given input. Returns events produced. */
export function run(sim, id, input, n) {
  sim.setInput(id, input);
  const events = [];
  for (let i = 0; i < n; i++) {
    sim.step();
    events.push(...sim.drainEvents());
  }
  return events;
}
