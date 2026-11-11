// Slash commands and the day/night curve (NOTES.md §4.1).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { flatSim, run } from './helpers.js';
import { parseCoordinate, parseTime } from '../src/core/commands.js';
import { skyLightFactor, skyColorFactor, DAY_LENGTH } from '../src/core/daytime.js';

const cmd = (sim, line) => sim.runCommand('p1', line);

test('/gamemode switches survival and creative, rejects others', () => {
  const { sim, p } = flatSim();
  assert.deepEqual(cmd(sim, '/gamemode creative'), { ok: true, message: 'Set own game mode to Creative Mode' });
  assert.equal(p.mode, 'creative');
  assert.equal(cmd(sim, 'gamemode survival').ok, true, 'leading slash is optional');
  assert.equal(p.mode, 'survival');
  assert.equal(cmd(sim, '/gamemode spectator').ok, false);
  assert.equal(cmd(sim, '/gamemode banana').ok, false);
  assert.equal(cmd(sim, '/gamemode').ok, false);
  assert.equal(p.mode, 'survival');
});

test('coordinates: ~ is relative, whole x/z numbers are block-centred', () => {
  assert.equal(parseCoordinate('~', 10.3, true), 10.3);
  assert.equal(parseCoordinate('~5', 10, true), 15);
  assert.equal(parseCoordinate('~-2.5', 10, false), 7.5);
  assert.equal(parseCoordinate('7', 0, true), 7.5);
  assert.equal(parseCoordinate('7', 0, false), 7);
  assert.equal(parseCoordinate('7.0', 0, true), 7);
  assert.equal(parseCoordinate('-3', 0, true), -2.5);
  assert.equal(parseCoordinate('abc', 0, true), null);
  assert.equal(parseCoordinate('~x', 0, true), null);
});

test('/tp moves the player, stops motion, and validates input', () => {
  const { sim, p } = flatSim();
  p.vx = 1; p.vy = -2; p.fallDistance = 5;
  assert.equal(cmd(sim, '/tp 10 20 -4').ok, true);
  assert.deepEqual([p.x, p.y, p.z, p.vx, p.vy, p.fallDistance], [10.5, 20, -3.5, 0, 0, 0]);
  assert.equal(cmd(sim, '/tp ~1 ~10 ~').ok, true);
  assert.deepEqual([p.x, p.y, p.z], [11.5, 30, -3.5]);
  assert.equal(cmd(sim, '/tp 1 2').ok, false);
  assert.equal(cmd(sim, '/tp 1 99999 2').ok, false);
  assert.equal(cmd(sim, '/tp nobody').ok, false);
  assert.deepEqual([p.x, p.y, p.z], [11.5, 30, -3.5], 'failed tp does not move');
  run(sim, 'p1', {}, 60);
  assert.equal(p.y, 5, 'falls back to the ground after teleporting up');
});

test('time units and /time set, add, query', () => {
  assert.equal(parseTime('100'), 100);
  assert.equal(parseTime('1d'), 24000);
  assert.equal(parseTime('30s'), 600);
  assert.equal(parseTime('5t'), 5);
  assert.equal(parseTime('-5'), null);
  assert.equal(parseTime('soon'), null);
  const { sim } = flatSim();
  for (const [name, t] of [['day', 1000], ['noon', 6000], ['night', 13000], ['midnight', 18000]]) {
    assert.equal(cmd(sim, `/time set ${name}`).ok, true);
    assert.equal(sim.dayTime, t);
  }
  cmd(sim, '/time set 23000');
  cmd(sim, '/time add 2000');
  assert.equal(cmd(sim, '/time query daytime').message, 'The time is 1000');
  assert.equal(cmd(sim, '/time query day').message, 'The time is 1');
  run(sim, 'p1', {}, 20);
  assert.equal(cmd(sim, '/time query daytime').message, 'The time is 1020', 'time advances 1 per tick');
  assert.equal(cmd(sim, '/time set later').ok, false);
});

test('sky brightness follows the MC day timeline keyframes', () => {
  assert.equal(skyLightFactor(6000), 1);
  assert.equal(skyLightFactor(18000), 0.24);
  assert.ok(Math.abs(skyLightFactor(12205) - 0.62) < 0.01, 'halfway through dusk');
  assert.equal(skyLightFactor(6000 + DAY_LENGTH * 3), 1, 'wraps across days');
  assert.ok(skyLightFactor(0) > 0.24 && skyLightFactor(0) < 1, 'dawn is between night and day');
  assert.equal(skyColorFactor(18000), 0);
  assert.equal(skyColorFactor(1000), 1);
});

test('/gravity changes gravity live; lower gravity jumps higher', () => {
  const { sim, p } = flatSim();
  assert.match(cmd(sim, '/gravity').message, /0\.08/);
  assert.equal(cmd(sim, '/gravity 2').ok, false, 'outside -1..1');
  assert.equal(cmd(sim, '/gravity fast').ok, false);
  assert.equal(cmd(sim, '/gravity 0.02').ok, true);
  assert.equal(p.gravity, 0.02);
  run(sim, 'p1', {}, 3);
  sim.setInput('p1', { jump: true });
  let apex = 0;
  for (let i = 0; i < 80; i++) {
    sim.step();
    sim.setInput('p1', {});
    apex = Math.max(apex, p.y - 5);
  }
  assert.ok(apex > 3, `low-gravity jump reached ${apex.toFixed(2)} blocks (normal: 1.25)`);
  cmd(sim, '/gravity reset');
  assert.equal(p.gravity, 0.08);
  assert.equal(cmd(sim, '/gravity -0.01').ok, true);
  run(sim, 'p1', {}, 40);
  assert.ok(p.y > 5.5, 'negative gravity floats upward');
});

test('unknown and empty commands fail politely', () => {
  const { sim } = flatSim();
  assert.match(cmd(sim, '/fly').message, /Unknown command/);
  assert.equal(cmd(sim, '/').ok, false);
  assert.match(cmd(sim, '/help').message, /\/gamemode/);
});

test('sun, moon and stars follow the MC day timeline', async () => {
  const { sunAngle, sunDirection, starBrightness, moonPhase, skyAngleEase, MOON_PHASES } = await import('../src/core/daytime.js');
  assert.ok(Math.abs(sunAngle(6000)) < 1e-9, 'overhead at noon');
  assert.ok(Math.abs(sunAngle(18000) - Math.PI) < 1e-6, 'opposite (below) at midnight');
  assert.ok(Math.abs(skyAngleEase(0.5) - 0.5) < 1e-6 && skyAngleEase(0) === 0 && Math.abs(skyAngleEase(1) - 1) < 1e-6);
  let prev = -1;
  for (let x = 0; x <= 1; x += 0.01) { const y = skyAngleEase(x); assert.ok(y >= prev - 1e-9, 'monotonic'); prev = y; }
  assert.ok(sunDirection(0).x > 0.5, 'rises in the east (+X) at the start of the day');
  assert.ok(sunDirection(12782).x < -0.99, 'sets in the west');
  // The eased angle lingers near noon, so the sun crosses the horizon at ~12782 (not 12000) and rises at ~23219.
  assert.ok(sunDirection(12700).y > 0 && sunDirection(12900).y < 0, 'sunset between 12700 and 12900');
  assert.ok(sunDirection(23100).y < 0 && sunDirection(23300).y > 0, 'sunrise between 23100 and 23300');
  assert.equal(starBrightness(6000), 0);
  assert.equal(starBrightness(18000), 0.5);
  assert.deepEqual([0, 1, 4, 7, 8].map((d) => MOON_PHASES[moonPhase(d * 24000 + 18000)]),
    ['full moon', 'waning gibbous', 'new moon', 'waxing gibbous', 'full moon']);
});
