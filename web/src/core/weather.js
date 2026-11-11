// Weather (NOTES.md §4.13): the clear/rain cycle from MC ServerLevel and the
// way rain changes the sky (WeatherAttributes.RAIN). The host runs the cycle;
// clients receive rainLevel in each state message.
export const RAIN_DELAY = [12000, 180000]; // ServerLevel.RAIN_DELAY: clear spell, UniformInt
export const RAIN_DURATION = [12000, 24000]; // ServerLevel.RAIN_DURATION
export const RAIN_RAMP = 0.01; // rainLevel moves 0.01 per tick toward 0 or 1

const sample = ([lo, hi], rng) => lo + Math.floor(rng() * (hi - lo + 1));

export function createWeather(rng) {
  return { raining: false, rainLevel: 0, clearTime: sample(RAIN_DELAY, rng), rainTime: 0 };
}

/** One tick of the weather cycle (simplified ServerLevel.advanceWeatherCycle, no thunder). */
export function tickWeather(w, rng) {
  if (w.raining) {
    if (--w.rainTime <= 0) {
      w.raining = false;
      w.clearTime = sample(RAIN_DELAY, rng);
    }
  } else if (--w.clearTime <= 0) {
    w.raining = true;
    w.rainTime = sample(RAIN_DURATION, rng);
  }
  w.rainLevel = Math.max(0, Math.min(1, w.rainLevel + (w.raining ? RAIN_RAMP : -RAIN_RAMP)));
}

/** /weather clear|rain [duration]: no duration means a random one (WeatherCommand DEFAULT_TIME -1). */
export function setWeather(w, kind, duration, rng) {
  if (kind === 'clear') {
    w.raining = false;
    w.clearTime = duration ?? sample(RAIN_DELAY, rng);
  } else {
    w.raining = true;
    w.rainTime = duration ?? sample(RAIN_DURATION, rng);
  }
}

/** Rain's effect on sky-lit block brightness: alpha-blend toward 0.24 by 0.3125 (SKY_LIGHT_FACTOR). */
export const rainyLightFactor = (factor, rainLevel) => factor + (0.24 - factor) * 0.3125 * rainLevel;

/**
 * Rain's effect on a colour {r, g, b} in place:
 *   sky:  BlendToGray(0.6, 0.75) — towards its own luminance × 0.6, by 0.75
 *   fog:  multiply by (0.5, 0.5, 0.6)
 */
export function rainySky(c, rainLevel) {
  const gray = (c.r * 0.3 + c.g * 0.59 + c.b * 0.11) * 0.6;
  const k = 0.75 * rainLevel;
  c.r += (gray - c.r) * k; c.g += (gray - c.g) * k; c.b += (gray - c.b) * k;
  return c;
}
export function rainyFog(c, rainLevel) {
  c.r *= 1 - 0.5 * rainLevel; c.g *= 1 - 0.5 * rainLevel; c.b *= 1 - 0.4 * rainLevel;
  return c;
}
