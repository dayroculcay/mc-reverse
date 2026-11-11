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
