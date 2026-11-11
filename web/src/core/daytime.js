// Day/night cycle (NOTES.md §4.1). Values from MC Timelines.OVERWORLD_DAY.
export const DAY_LENGTH = 24000; // ticks per day (setPeriodTicks)

/** Named times accepted by /time set (ClockTimeMarkers). */
export const TIME_MARKERS = Object.freeze({ day: 1000, noon: 6000, night: 13000, midnight: 18000 });

// [tick, value] keyframes, linearly interpolated and wrapping around the day.
const SKY_LIGHT_FACTOR = [[730, 1], [11270, 1], [13140, 0.24], [22860, 0.24]];
const SKY_COLOR = [[133, 1], [11867, 1], [13670, 0], [22330, 0]];

function sampleTrack(keys, time) {
  const t = ((time % DAY_LENGTH) + DAY_LENGTH) % DAY_LENGTH;
  for (let i = 0; i < keys.length; i++) {
    const [t1, v1] = keys[i];
    if (t < t1) {
      const [t0, v0] = i === 0 ? [keys.at(-1)[0] - DAY_LENGTH, keys.at(-1)[1]] : keys[i - 1];
      return v0 + ((v1 - v0) * (t - t0)) / (t1 - t0);
    }
  }
  const [t0, v0] = keys.at(-1);
  const [t1, v1] = [keys[0][0] + DAY_LENGTH, keys[0][1]];
  return v0 + ((v1 - v0) * (t - t0)) / (t1 - t0);
}

/** How bright sky-lit blocks are, 0.24 (night) .. 1 (day). */
export const skyLightFactor = (time) => sampleTrack(SKY_LIGHT_FACTOR, time);

/** How much of the daytime sky colour shows, 0 (night) .. 1 (day). */
export const skyColorFactor = (time) => sampleTrack(SKY_COLOR, time);

export const timeOfDay = (time) => ((time % DAY_LENGTH) + DAY_LENGTH) % DAY_LENGTH;

// ---- Sun, moon and stars (NOTES.md §4.7) -----------------------------------

const NOON = TIME_MARKERS.noon;

/** Cubic Bézier easing through (0,0), (x1,y1), (x2,y2), (1,1); solves x → t by Newton steps. */
function cubicBezier(x1, y1, x2, y2) {
  const coef = (p1, p2) => [3 * p1 - 3 * p2 + 1, -6 * p1 + 3 * p2, 3 * p1]; // a t³ + b t² + c t
  const [ax, bx, cx] = coef(x1, x2);
  const [ay, by, cy] = coef(y1, y2);
  const sample = (a, b, c, t) => ((a * t + b) * t + c) * t;
  const slope = (a, b, c, t) => (3 * a * t + 2 * b) * t + c;
  return (x) => {
    let t = x;
    for (let i = 0; i < 8; i++) {
      const err = sample(ax, bx, cx, t) - x;
      if (Math.abs(err) < 1e-6) break;
      const d = slope(ax, bx, cx, t);
      if (Math.abs(d) < 1e-6) break;
      t = Math.min(1, Math.max(0, t - err / d));
    }
    return sample(ay, by, cy, t);
  };
}

// MC Timelines: EasingType.symmetricCubicBezier(0.362, 0.241) for the sky angle.
const skyAngleEase = cubicBezier(0.362, 0.241, 1 - 0.362, 1 - 0.241);
export { skyAngleEase };

/**
 * Sun angle in radians: 0 overhead at noon, π/2 setting in the west, π at
 * midnight, 3π/2 rising in the east. One eased turn per day, starting at
 * noon (MC SUN_ANGLE keyframes 360 → 0 at tick 6000). The moon is opposite.
 */
export function sunAngle(time) {
  const f = timeOfDay(time - NOON) / DAY_LENGTH;
  return skyAngleEase(f) * Math.PI * 2;
}

/** Unit direction toward the sun; east is +X, so it rises at +X and sets at -X. */
export function sunDirection(time) {
  const a = sunAngle(time);
  return { x: -Math.sin(a), y: Math.cos(a), z: 0 };
}

// MC STAR_BRIGHTNESS keyframes (FloatModifier.MAXIMUM track).
const STAR_BRIGHTNESS = [
  [92, 0.037], [627, 0], [11373, 0], [11732, 0.016], [11959, 0.044], [12399, 0.143],
  [12729, 0.258], [13228, 0.5], [22772, 0.5], [23032, 0.364], [23356, 0.225], [23758, 0.101],
];
export const starBrightness = (time) => sampleTrack(STAR_BRIGHTNESS, time);

/** MC MoonPhase order; each lasts one day (period 8 × 24000). */
export const MOON_PHASES = Object.freeze([
  'full moon', 'waning gibbous', 'third quarter', 'waning crescent',
  'new moon', 'waxing crescent', 'first quarter', 'waxing gibbous',
]);
export const moonPhase = (time) => ((Math.floor(time / DAY_LENGTH) % 8) + 8) % 8;
