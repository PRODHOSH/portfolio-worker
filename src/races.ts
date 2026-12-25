/**
 * Every race, which way is better, and what a person could possibly score. Times are in milliseconds, distances in
 * tenths of a metre. Keep them in step with src/play/trials.ts of the website.
 */
type Unit = 'time' | 'metres' | 'count';
export type Race = { name: string; world: string; unit: Unit; low: boolean; min: number; max: number };
const time = (world: string, name: string, seconds: number): Race => ({
  name,
  world,
  unit: 'time',
  low: true,
  min: seconds * 1000,
  max: 1_800_000,
});
const most = (unit: Unit, world: string, name: string, max: number): Race => ({ name, world, unit, low: false, min: 0, max });
export const RACES: ReadonlyMap<string, Race> = new Map([
  ['moon', time('The Moon', 'Moon Grand Prix', 48)],
  ['europa', time('Europa', 'Under the ice', 36)],
  ['mars', time('Mars', 'Canyon race', 28)],
  ['titan', time('Titan', 'Methane dash', 33)],
  ['pluto', time('Pluto', 'Snowball football', 12)],
  ['callisto', time('Callisto', 'Lost signals', 20)],
  ['venus', time('Venus', 'Before you melt', 18)],
  ['saturn', time('Saturn', 'Ring run', 24)],
  ['uranus', time('Uranus', 'The sideways race', 20)],
  ['mercury', most('metres', 'Mercury', 'Outrun the sunrise', 80_000)],
  ['ganymede', most('metres', 'Ganymede', 'Long jump', 12_000)],
  ['io', most('metres', 'Io', 'Lava rain', 80_000)],
  ['jupiter', most('count', 'Jupiter', 'Balloon pop', 80)],
  ['neptune', most('count', 'Neptune', 'Diamond rain', 70)],
]);
/** Notes can be left on every world, and in the sea at home. */
export const PLACES: ReadonlySet<string> = new Set(['sea', ...RACES.keys()]);
