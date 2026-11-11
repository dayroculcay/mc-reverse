// Weather cycle and /weather (NOTES.md §4.13).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWeather, tickWeather, rainyLightFactor, RAIN_DELAY, RAIN_DURATION } from '../src/core/weather.js';
import { makeRng } from '../src/core/noise.js';
import { flatSim, run } from './helpers.js';

test('clear spells last 12000-180000 ticks, rain 12000-24000, level ramps 0.01/tick', () => {
  const rng = makeRng(4);
  const w = createWeather(rng);
  const clears = [], rains = [];
  let state = w.raining, len = 0;
  for (let t = 0; t < 3_000_000; t++) {
    tickWeather(w, rng);
    len++;
    if (w.raining !== state) {
      (state ? rains : clears).push(len);
      state = w.raining;
      len = 0;
    }
  }
  assert.ok(rains.length > 5 && clears.length > 5);
  for (const c of clears.slice(1)) assert.ok(c >= RAIN_DELAY[0] && c <= RAIN_DELAY[1] + 1, `clear ${c}`);
  for (const r of rains) assert.ok(r >= RAIN_DURATION[0] && r <= RAIN_DURATION[1] + 1, `rain ${r}`);
  const w2 = createWeather(rng); w2.raining = true; w2.rainTime = 1000;
  for (let i = 0; i < 50; i++) tickWeather(w2, rng);
  assert.ok(Math.abs(w2.rainLevel - 0.5) < 1e-9, 'half-way after 50 ticks');
});

test('/weather rain|clear [duration], and rain dims sky light toward 0.24 by 0.3125', () => {
  const { sim } = flatSim();
  assert.equal(sim.runCommand('p1', '/weather rain 30s').ok, true);
  assert.equal(sim.weather.raining, true);
  assert.equal(sim.weather.rainTime, 600);
  run(sim, 'p1', {}, 100);
  assert.equal(sim.weather.rainLevel, 1);
  assert.equal(sim.runCommand('p1', '/weather clear').ok, true);
  assert.ok(sim.weather.clearTime >= 12000 && sim.weather.clearTime <= 180000);
  assert.equal(sim.runCommand('p1', '/weather snow').ok, false);
  assert.ok(Math.abs(rainyLightFactor(1, 1) - (1 - 0.76 * 0.3125)) < 1e-9);
});
