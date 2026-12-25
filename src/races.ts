/**
 * Every race, which way is better, and what a person could possibly score. Times are in milliseconds, distances in
 * tenths of a metre. Keep the names in step with src/play/trials.ts of the website.
 */
export type Race = { low: boolean; min: number; max: number };
const time = (seconds: number): Race => ({ low: true, min: seconds * 1000, max: 1_800_000 });
const count = (max: number): Race => ({ low: false, min: 0, max });
export const RACES: ReadonlyMap<string, Race> = new Map([
  ['moon', time(48)],
  ['europa', time(36)],
  ['mars', time(28)],
  ['titan', time(33)],
  ['pluto', time(12)],
  ['callisto', time(20)],
  ['venus', time(18)],
  ['saturn', time(24)],
  ['uranus', time(20)],
  ['mercury', count(80_000)],
  ['ganymede', count(12_000)],
  ['io', count(80_000)],
  ['jupiter', count(80)],
  ['neptune', count(70)],
]);
/** Notes can be left on every world, and in the sea at home. */
export const PLACES: ReadonlySet<string> = new Set(['sea', ...RACES.keys()]);
