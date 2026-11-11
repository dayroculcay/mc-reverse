// Slash commands (NOTES.md §4.1). They run inside the simulation, so in
// multiplayer the host executes them for whichever player typed them.
//
// Syntax follows MC's commands where the demo has the feature:
//   /gamemode <survival|creative>          GameModeCommand, GameType names
//   /tp <x> <y> <z> | /tp <player>          TeleportCommand, WorldCoordinate (~ relative)
//   /time set <day|noon|night|midnight|N>   TimeCommand, ClockTimeMarkers
//   /time add <N> | /time query <daytime|gametime>
//     N accepts the TimeArgument units d (24000), s (20) and t (1)
//   /gravity [value|reset]                  the GRAVITY attribute (default 0.08, range -1..1)
//   /attribute <target> minecraft:gravity get [scale] | base get [scale] | base set <v> | base reset
//                                           AttributeCommand; out-of-range values are clamped
//                                           like RangedAttribute.sanitizeValue (/gravity rejects them)
import { PHYS } from './constants.js';
import { DAY_LENGTH, TIME_MARKERS, timeOfDay } from './daytime.js';
import { createMob, ANIMALS, HOSTILES } from './mobs.js';
import { setWeather } from './weather.js';

const MOB_TYPES = [...Object.keys(ANIMALS), ...Object.keys(HOSTILES)];

const GAME_MODES = { survival: 'Survival Mode', creative: 'Creative Mode' };
const UNSUPPORTED_MODES = ['adventure', 'spectator'];
const TIME_UNITS = { d: 24000, s: 20, t: 1, '': 1 };
const GRAVITY_RANGE = [-1, 1];
const TP_Y_RANGE = [-64, 512];

const ok = (message) => ({ ok: true, message });
const fail = (message) => ({ ok: false, message });

/** Parse one coordinate. `~` is relative; whole numbers on x/z are block-centred. */
export function parseCoordinate(token, current, center) {
  if (token === undefined) return null;
  const relative = token.startsWith('~');
  const num = relative ? token.slice(1) : token;
  if (relative && num === '') return current;
  if (!/^[-+]?(\d+\.?\d*|\.\d+)$/.test(num)) return null;
  let value = Number(num);
  if (relative) return current + value;
  if (center && !num.includes('.')) value += 0.5;
  return value;
}

/** Parse a time like "100", "2d", "30s", "5t". Returns ticks or null. */
export function parseTime(token) {
  const m = /^(\d+(?:\.\d+)?)([dst]?)$/.exec(token ?? '');
  if (!m) return null;
  return Math.round(Number(m[1]) * TIME_UNITS[m[2]]);
}

const COMMANDS = {
  help: {
    usage: '/help',
    run: () => ok(Object.values(COMMANDS).map((c) => c.usage).join('\n')),
  },

  gamemode: {
    usage: '/gamemode <survival|creative>',
    run(sim, p, [mode]) {
      if (!mode) return fail('Usage: /gamemode <survival|creative>');
      mode = mode.toLowerCase();
      if (UNSUPPORTED_MODES.includes(mode)) return fail(`${mode} mode isn't part of this demo`);
      if (!GAME_MODES[mode]) return fail(`Unknown game mode: ${mode}`);
      if (p.mode === mode) return ok(`Already in ${GAME_MODES[mode]}`);
      sim.setMode(p.id, mode);
      return ok(`Set own game mode to ${GAME_MODES[mode]}`);
    },
  },

  tp: {
    usage: '/tp <x> <y> <z>  |  /tp <player>',
    run(sim, p, args) {
      if (args.length === 1) {
        const other = sim.players.get(args[0]);
        if (!other) return fail(`No player named ${args[0]}`);
        sim.teleportPlayer(p, other.x, other.y, other.z);
        return ok(`Teleported ${p.id} to ${other.id}`);
      }
      if (args.length !== 3) return fail('Usage: /tp <x> <y> <z>  (use ~ for relative, e.g. ~ ~10 ~)');
      const x = parseCoordinate(args[0], p.x, true);
      const y = parseCoordinate(args[1], p.y, false);
      const z = parseCoordinate(args[2], p.z, true);
      if ([x, y, z].some((v) => v === null || !Number.isFinite(v))) return fail('Invalid coordinates');
      if (y < TP_Y_RANGE[0] || y > TP_Y_RANGE[1]) return fail(`y must be between ${TP_Y_RANGE[0]} and ${TP_Y_RANGE[1]}`);
      sim.teleportPlayer(p, x, y, z);
      return ok(`Teleported ${p.id} to ${x.toFixed(2)}, ${y.toFixed(2)}, ${z.toFixed(2)}`);
    },
  },

  time: {
    usage: '/time <set|add|query> ...',
    run(sim, p, [sub, value]) {
      if (sub === 'set') {
        const ticks = value in TIME_MARKERS ? TIME_MARKERS[value] : parseTime(value);
        if (ticks === null) return fail('Usage: /time set <day|noon|night|midnight|ticks>');
        sim.dayTime = ticks;
        return ok(`Set the time to ${ticks}`);
      }
      if (sub === 'add') {
        const ticks = parseTime(value);
        if (ticks === null) return fail('Usage: /time add <ticks>  (units: d, s, t)');
        sim.dayTime += ticks;
        return ok(`Set the time to ${timeOfDay(sim.dayTime)}`);
      }
      if (sub === 'query') {
        if (value === 'daytime') return ok(`The time is ${timeOfDay(sim.dayTime)}`);
        if (value === 'gametime') return ok(`The time is ${sim.tick}`);
        if (value === 'day') return ok(`The time is ${Math.floor(sim.dayTime / DAY_LENGTH)}`);
        return fail('Usage: /time query <daytime|gametime|day>');
      }
      return fail('Usage: /time <set|add|query> ...');
    },
  },

  gravity: {
    usage: '/gravity [value|reset]',
    run(sim, p, [value]) {
      if (value === undefined) return ok(`Gravity is ${p.gravity} (default ${PHYS.gravity})`);
      if (value === 'reset') {
        p.gravity = PHYS.gravity;
        return ok(`Gravity reset to ${PHYS.gravity}`);
      }
      const g = Number(value);
      if (!Number.isFinite(g) || value.trim() === '') return fail(`Not a number: ${value}`);
      if (g < GRAVITY_RANGE[0] || g > GRAVITY_RANGE[1]) {
        return fail(`Gravity must be between ${GRAVITY_RANGE[0]} and ${GRAVITY_RANGE[1]} (default ${PHYS.gravity})`);
      }
      p.gravity = g;
      return ok(`Gravity set to ${g}`);
    },
  },
};

// Attributes the demo models. Only gravity so far (feature list in NOTES.md §4).
const ATTRIBUTES = {
  'minecraft:gravity': {
    get: (p) => p.gravity,
    set: (p, v) => { p.gravity = v; },
    defaultValue: PHYS.gravity,
    range: GRAVITY_RANGE,
  },
};

/** Resolve @s / @p / a player name to a single player. */
function resolveTarget(sim, self, token) {
  if (token === '@s' || token === '@p') return self;
  if (token?.startsWith('@')) return null;
  return sim.players.get(token) ?? null;
}

const ATTRIBUTE_USAGE = '/attribute <target> minecraft:gravity <get [scale] | base get [scale] | base set <value> | base reset>';

COMMANDS.attribute = {
  usage: ATTRIBUTE_USAGE,
  run(sim, self, [target, attrName, sub, ...rest]) {
    if (!target || !attrName || !sub) return fail(`Usage: ${ATTRIBUTE_USAGE}`);
    const p = resolveTarget(sim, self, target);
    if (!p) return fail(`${target} isn't a single player here (use @s or a player name)`);
    const id = attrName.includes(':') ? attrName.toLowerCase() : `minecraft:${attrName.toLowerCase()}`;
    const attr = ATTRIBUTES[id];
    if (!attr) return fail(`${id} isn't modelled in this demo (supported: ${Object.keys(ATTRIBUTES).join(', ')})`);
    const scaled = (v, s) => (s === undefined ? v : v * Number(s));
    const badScale = (s) => s !== undefined && !Number.isFinite(Number(s));

    if (sub === 'get') {
      if (badScale(rest[0])) return fail(`Not a number: ${rest[0]}`);
      return ok(`${id} of ${p.id} is ${scaled(attr.get(p), rest[0])}`);
    }
    if (sub === 'modifier') return fail('Attribute modifiers aren\'t part of this demo; use base set');
    if (sub !== 'base') return fail(`Usage: ${ATTRIBUTE_USAGE}`);

    const [op, value] = rest;
    if (op === 'get') {
      if (badScale(value)) return fail(`Not a number: ${value}`);
      return ok(`Base ${id} of ${p.id} is ${scaled(attr.get(p), value)}`);
    }
    if (op === 'reset') {
      attr.set(p, attr.defaultValue);
      return ok(`Base ${id} of ${p.id} reset to default ${attr.defaultValue}`);
    }
    if (op === 'set') {
      const v = Number(value);
      if (value === undefined || value.trim() === '' || !Number.isFinite(v)) return fail(`Not a number: ${value}`);
      const [lo, hi] = attr.range;
      const clamped = Math.min(hi, Math.max(lo, v));
      attr.set(p, clamped);
      const note = clamped !== v ? ` (clamped from ${v} to the allowed range ${lo}..${hi})` : '';
      return ok(`Base ${id} of ${p.id} set to ${clamped}${note}`);
    }
    return fail(`Usage: ${ATTRIBUTE_USAGE}`);
  },
};

// /summon <type> [x y z] (MC SummonCommand): spawn a mob; default 3 blocks in front of you.
COMMANDS.summon = {
  usage: '/summon <pig|cow|sheep|chicken|zombie|skeleton|spider|creeper> [x y z]',
  run(sim, p, [type, ...xyz]) {
    if (!type || !MOB_TYPES.includes(type.replace('minecraft:', ''))) return fail(`Usage: ${COMMANDS.summon.usage}`);
    type = type.replace('minecraft:', '');
    let x = p.x - Math.sin(p.yaw) * 3, y = p.y, z = p.z - Math.cos(p.yaw) * 3;
    if (xyz.length === 3) {
      x = parseCoordinate(xyz[0], p.x, true); y = parseCoordinate(xyz[1], p.y, false); z = parseCoordinate(xyz[2], p.z, true);
      if ([x, y, z].some((v) => v === null || !Number.isFinite(v))) return fail('Invalid coordinates');
    }
    if (sim.networked) return fail('Only the host can summon');
    const m = createMob(type, x, y, z, sim.world.rng);
    sim.mobs.set(m.id, m);
    return ok(`Summoned a new ${type}`);
  },
};

// /weather clear|rain [duration] (MC WeatherCommand; thunder isn't modelled).
COMMANDS.weather = {
  usage: '/weather <clear|rain> [duration, e.g. 600 or 5m... ticks/s/d]',
  run(sim, p, [kind, duration]) {
    if (kind === 'thunder') return fail("Thunder isn't part of this demo; try /weather rain");
    if (kind !== 'clear' && kind !== 'rain') return fail(`Usage: ${COMMANDS.weather.usage}`);
    let ticks;
    if (duration !== undefined) {
      ticks = parseTime(duration);
      if (ticks === null) return fail(`Invalid duration: ${duration}`);
    }
    setWeather(sim.weather, kind, ticks, sim.world.rng);
    return ok(kind === 'clear' ? 'Set the weather to clear' : 'Set the weather to rain');
  },
};

COMMANDS.kill = {
  usage: '/kill',
  run(sim, p) {
    if (p.dead) return fail('Already dead');
    sim.kill(p.id);
    return ok(`Killed ${p.id}`);
  },
};

/** Run a command line typed by player p. Returns {ok, message}. */
export function runCommand(sim, p, line) {
  const text = line.trim().replace(/^\//, '');
  if (!text) return fail('Type a command, e.g. /help');
  const [name, ...args] = text.split(/\s+/);
  const cmd = COMMANDS[name.toLowerCase()];
  if (!cmd) return fail(`Unknown command: /${name}. Try /help`);
  return cmd.run(sim, p, args);
}

export const COMMAND_NAMES = Object.keys(COMMANDS);
