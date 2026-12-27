// What the light is like at each time of day and in each weather.

export type Time = 'day' | 'evening' | 'night';
export type Weather = 'dry' | 'wet' | 'rain';
type Three = readonly [number, number, number];

export interface Mood {
  /** Name of the sky photo in `public/assets`. */
  photo: string;
  /** Towards the sun or moon. */
  sun: Three;
  /** Where the sun stands in the photo: round the horizon (0 to 1) and over it (radians). Unset where it cannot be seen. */
  inPhoto?: readonly [number, number] | undefined;
  light: Three;
  /** How much of the night sky is mixed in, and how far lamps and windows are switched on. */
  night: number;
  lamps: number;
  /** Tint of the photo; colour and share of the haze along the horizon. */
  tint: Three;
  fog: readonly [number, number, number, number];
  /** Haze in the street, its glow towards the sun, how thick it is, and how bright the camera likes the picture. */
  air: Three;
  glow: Three;
  thick: number;
  key: number;
  /** Light of the whole sky by the way a surface faces, fitted to the finished sky picture (see uSkyOn). */
  sky: readonly number[];
}

const HIGH: Three = [-0.4334, 0.742, -0.5116];
/** Low over the end of the first avenue, a little to its right. */
const LOW: Three = [Math.cos(0.2) * -Math.sin(0.09), Math.sin(0.2), Math.cos(0.2) * Math.cos(0.09)];

const day: Mood = {
  photo: 'sky', sun: HIGH, light: [9.2, 8.326, 7.13], night: 0, lamps: 0,
  tint: [1, 1, 1], fog: [0.56, 0.68, 0.82, 0.55],
  air: [0.46, 0.62, 0.84], glow: [1, 0.82, 0.58], thick: 1, key: 0.335,
  sky: [0.3336, 0.4595, 0.6452, -0.0959, -0.1455, -0.2047, 0.0189, 0.0168, 0.0248, -0.1094, -0.1581, -0.2161],
};
const evening: Mood = {
  photo: 'sky-evening', sun: LOW, inPhoto: [0.6047, 0.0361], light: [8.6, 4.7, 2.1], night: 0, lamps: 0.5,
  tint: [0.42, 0.46, 0.58], fog: [0.5, 0.33, 0.27, 0.35],
  air: [0.5, 0.42, 0.42], glow: [0.8, 0.4, 0.17], thick: 0.7, key: 0.23,
  sky: [0.4886, 0.3692, 0.4019, -0.2771, -0.193, -0.1678, -0.1777, -0.0821, 0.0267, 0.4231, 0.2707, 0.1822],
};
const night: Mood = {
  photo: 'sky', sun: HIGH, light: [0.036, 0.052, 0.08], night: 1, lamps: 1,
  tint: [1, 1, 1], fog: [0.56, 0.68, 0.82, 0.55],
  air: [0.024, 0.028, 0.042], glow: [0, 0, 0], thick: 1, key: 0.085,
  sky: [0.0278, 0.0335, 0.0617, -0.0016, -0.0014, -0.0015, -0.0098, -0.0082, -0.0082, -0.0017, -0.0015, -0.0016],
};
/** Under rain clouds the sun is only a guess. */
const DULL = { photo: 'sky-rain', glow: [0, 0, 0] as Three, thick: 2.1 };
const rain: Readonly<Record<Time, Mood>> = {
  day: { ...day, ...DULL, light: [0.5, 0.52, 0.55], lamps: 0.3, fog: [0.5, 0.55, 0.6, 0.6], air: [0.5, 0.55, 0.61], key: 0.25, sky: [0.5777, 0.6171, 0.7002, -0.0505, -0.0375, -0.0192, 0.012, 0.0252, 0.0548, -0.1972, -0.1883, -0.1757] },
  evening: { ...evening, ...DULL, inPhoto: undefined, sun: HIGH, light: [0.16, 0.13, 0.13], lamps: 0.8, tint: [0.3, 0.29, 0.36], fog: [0.17, 0.15, 0.19, 0.6], air: [0.16, 0.145, 0.18], key: 0.16, sky: [0.1751, 0.1781, 0.2498, -0.0152, -0.0109, -0.0069, 0.0022, 0.0079, 0.0215, -0.0592, -0.0546, -0.0633] },
  night: { ...night, ...DULL, sky: [0.0302, 0.0356, 0.0639, -0.0004, -0.0003, -0.0003, -0.0096, -0.008, -0.0079, -0.0023, -0.002, -0.0021] },
};

export const moodOf = (time: Time, weather: Weather): Mood => (weather === 'rain' ? rain : { day, evening, night })[time];
