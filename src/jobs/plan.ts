import { Rng } from '../core/rng.ts';
import type { Vehicle } from '../vehicle/vehicles.ts';
import type { Bay, ParkedSpot } from '../world/furniture.ts';
import { at, type Piece } from '../world/lanes.ts';
import { BAYS } from '../world/layout.ts';
import type { ShopKind, ShopSpot } from '../world/shops.ts';
import { type Net, spot, type Spot, turn } from './route.ts';

// The jobs of the city, made from its own shops, parking bays and streets. The city is the same on
// every visit, so the list is too, and results can be saved under the id of a job.

export type JobKind = 'delivery' | 'race' | 'drift' | 'parking';
type Three<T> = readonly [T, T, T];

interface Base {
  id: string;
  /** Results are kept under this: the id, and for all but the sports car the vehicle. */
  key: string;
  /** Can the present vehicle do it? Some are too long to park or drift. */
  fits: boolean;
  name: string;
  /** What to do, in one sentence. */
  text: string;
  /** What each star is given for. */
  goals: Three<string>;
  /** The player needs this level. */
  level: number;
  start: Spot;
  /** Coins for three stars. */
  pay: number;
  /** Seconds until the job is over. */
  limit: number;
  /** Share of the traffic that stays on the streets meanwhile. */
  traffic: number;
  /** The district, for jobs outside the centre. */
  area?: string;
}
export interface Delivery extends Base {
  kind: 'delivery';
  goods: string;
  drops: readonly { spot: Spot; shop: string }[];
  /** How easily the goods break, 1 = normal. */
  fragile: number;
  /** Seconds that must be left for the third star. */
  spare: number;
}
export interface Gate {
  x: number;
  y: number;
  z: number;
  yaw: number;
  grade: number;
  /** Width of the gate, and of the whole road, which counts as well. */
  wide: number;
  road: number;
}
export interface Race extends Base {
  kind: 'race';
  way: readonly Piece[];
  gates: readonly Gate[];
  /** Bronze, silver and gold, s. */
  times: Three<number>;
  /** More than 1 where the streets are narrow or bend a lot. */
  slow?: number;
}
export interface Drift extends Base {
  kind: 'drift';
  scores: Three<number>;
}
export interface Parking extends Base {
  kind: 'parking';
  bay: Bay;
  quick: number;
}
export type Job = Delivery | Race | Drift | Parking;

export const clock = (s: number): string => `${String(Math.floor(s / 60))}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
export const thousands = (n: number): string => String(Math.round(n)).replace(/\B(?=(\d{3})+$)/g, ',');
const pay = (level: number, share: number): number => Math.round(((110 + 50 * (level - 1)) * share) / 10) * 10;
export const tidy = (sign: string): string => sign.toLowerCase().replace(/(^|\s)\S/g, (c) => c.toUpperCase());

/** What a shop sends out, and which shops are glad to get it. */
const GOODS: Record<ShopKind, { goods: readonly (readonly [name: string, words: string])[]; to: readonly ShopKind[] }> = {
  bakery: { goods: [['Warm Bread', 'warm bread'], ['Birthday Cake', 'a birthday cake']], to: ['cafe', 'bank', 'bookshop', 'phones'] },
  cafe: { goods: [['Hot Coffee', 'hot coffee'], ['Lunch Boxes', 'lunch boxes']], to: ['bank', 'phones', 'clothes', 'bookshop'] },
  grocer: { goods: [['Fruit Crates', 'fruit crates'], ['Fresh Eggs', 'fresh eggs']], to: ['bakery', 'cafe'] },
  bookshop: { goods: [['Box of Books', 'a box of books'], ['Old Atlas', 'an old atlas']], to: ['cafe', 'bank', 'furniture'] },
  clothes: { goods: [['New Suits', 'new suits'], ['Party Dresses', 'party dresses']], to: ['bank', 'phones', 'clothes'] },
  phones: { goods: [['New Phones', 'new phones'], ['Mended Laptops', 'mended laptops']], to: ['bookshop', 'bank', 'furniture'] },
  furniture: { goods: [['Glass Table', 'a glass table'], ['Tall Mirror', 'a tall mirror']], to: ['clothes', 'cafe', 'bank'] },
  bank: { goods: [['Signed Papers', 'signed papers'], ['Gold Coins', 'gold coins']], to: ['bank', 'furniture', 'clothes'] },
};

/** Distance from the start of the game and length of each leg, m; `rush` is how little time there is. */
const DELIVERIES: readonly { level: number; away: readonly [number, number]; legs: number; leg: readonly [number, number]; rush: number; from?: readonly ShopKind[]; fragile?: number }[] = [
  { level: 1, away: [70, 170], legs: 1, leg: [300, 480], rush: 0 },
  { level: 1, away: [190, 400], legs: 1, leg: [400, 600], rush: 0.1 },
  { level: 2, away: [260, 560], legs: 2, leg: [260, 440], rush: 0.2 },
  { level: 3, away: [320, 700], legs: 2, leg: [340, 540], rush: 0.35 },
  { level: 4, away: [400, 800], legs: 1, leg: [850, 1200], rush: 0.5 },
  { level: 4, away: [400, 900], legs: 1, leg: [450, 700], rush: 0.3, from: ['furniture'], fragile: 2 },
  { level: 5, away: [450, 1000], legs: 3, leg: [260, 440], rush: 0.6 },
  { level: 6, away: [500, 1100], legs: 3, leg: [340, 560], rush: 0.75 },
  { level: 7, away: [500, 1200], legs: 2, leg: [500, 800], rush: 0.7, from: ['furniture'], fragile: 2.4 },
  { level: 8, away: [500, 1300], legs: 3, leg: [500, 800], rush: 1 },
];

/** `skip` leaves out every second gate on straight streets. */
export interface RacePlan {
  level: number;
  name: string;
  text: string;
  traffic: number;
  course: string;
  skip?: boolean;
  slow?: number;
  area?: string;
}
export interface DriftPlan {
  level: number;
  name: string;
  at: string;
  scores: Three<number>;
  area?: string;
}
/** Race courses from junction to junction. */
const RACES: readonly RacePlan[] = [
  { level: 1, name: 'First Lap', text: 'Once round four blocks, every corner to the left.', traffic: 0.4, course: '0,2 0,3 0,4 1,4 2,4 2,3 2,2 1,2 0,2 0,3' },
  { level: 2, name: 'Park Loop', text: 'Round the park, every corner to the right.', traffic: 0.45, course: '4,4 4,5 4,6 3,6 2,6 2,5 2,4 3,4 4,4 4,5' },
  { level: 3, name: 'Avenue Dash', text: 'Straight through the city from one end to the other.', traffic: 0.55, course: '6,0 6,1 6,2 6,3 6,4 6,5 6,6 6,7 6,8' },
  { level: 5, name: 'Back Streets', text: 'Tight corners between parked cars.', traffic: 0.5, course: '1,1 1,2 1,3 2,3 3,3 3,4 3,5 4,5 5,5 5,4 5,3 4,3 3,3' },
  { level: 6, name: 'Tower Run', text: 'Left and right between the tallest towers.', traffic: 0.65, course: '4,1 4,2 4,3 5,3 6,3 6,4 6,5 5,5 4,5 4,4 3,4 2,4 2,3 2,2' },
  { level: 8, name: 'Grand Tour', text: 'The long way round the whole city.', traffic: 0.75, skip: true, course: '2,1 2,2 2,3 2,4 2,5 2,6 3,6 4,6 5,6 6,6 7,6 8,6 8,5 8,4 8,3 8,2 7,2 6,2 5,2 4,2 3,2 2,2 2,3' },
];

/** Drift runs start on wide streets, just before a large junction. */
const DRIFTS: readonly DriftPlan[] = [
  { level: 1, name: 'First Slides', at: '1,2 2,2', scores: [500, 1500, 3500] },
  { level: 3, name: 'Park Corner', at: '4,3 4,4', scores: [1000, 2500, 5000] },
  { level: 5, name: 'Smoke Signals', at: '6,5 6,6', scores: [1500, 3500, 6000] },
  { level: 7, name: 'Tyre Burner', at: '6,1 6,2', scores: [2000, 4500, 7500] },
];

/** `free` is how many empty bays lie next to each other, `cars` how many parked cars stand at their ends. With two free
 *  bays, the further one is marked: it can be reached forwards. */
export interface ParkingPlan {
  level: number;
  name: string;
  free: number;
  cars: number;
  quick: number;
  area?: string;
}
const PARKINGS: readonly (ParkingPlan & { away: readonly [number, number] })[] = [
  { level: 1, name: 'Room to Spare', away: [100, 450], free: 2, cars: 1, quick: 30 },
  { level: 2, name: 'End of the Row', away: [200, 600], free: 1, cars: 1, quick: 30 },
  { level: 4, name: 'Between Two Cars', away: [300, 800], free: 1, cars: 2, quick: 40 },
  { level: 6, name: 'Tight Fit', away: [400, 950], free: 1, cars: 2, quick: 33 },
  { level: 7, name: 'Quick Stop', away: [450, 1100], free: 1, cars: 2, quick: 28 },
  { level: 8, name: 'One Smooth Move', away: [500, 1250], free: 1, cars: 2, quick: 23 },
];

const junction = (s: string): [number, number] => s.split(',').map(Number) as [number, number];
const blocks = (a: Spot, b: Spot): number => Math.abs(a.x - b.x) + Math.abs(a.z - b.z);

export function planJobs(net: Net, shops: readonly ShopSpot[], bays: readonly Bay[], parked: readonly ParkedSpot[], home: Spot): Job[] {
  const out: Job[] = [];
  const free = (q: Spot): boolean => blocks(q, home) > 40 && out.every((j) => Math.hypot(j.start.x - q.x, j.start.z - q.z) > 45);
  const pick = <T,>(list: readonly T[], rng: Rng, what: string): T => {
    if (!list.length) throw new Error(`the city has no place for ${what}`);
    return rng.pick(list);
  };

  // Races and drift runs have fixed places, so they come first.
  RACES.forEach((r, n) => out.push(race(net, r, `race-${String(n + 1)}`)));
  DRIFTS.forEach((d, n) => out.push(drift(net, d, `drift-${String(n + 1)}`)));

  PARKINGS.forEach((k, n) => {
    const rng = new Rng(300 + n);
    const fits = bays.filter((b) => {
      if (b.s < 43) return false; // room for the way there on the same street
      const start = spot(b.piece, b.s - 30);
      const d = blocks(start, home);
      return d > k.away[0] && d < k.away[1] && free(start) && suits(b, bays, parked, k);
    });
    const bay = pick(fits, rng, k.name);
    out.push(parking(k, bay, `parking-${String(n + 1)}`));
  });

  // A shop is reached from the lane next to its pavement.
  const stops: { shop: ShopSpot; stop: Spot }[] = [];
  for (const shop of shops)
    for (const p of net.pieces) {
      if (p.lx * shop.nx + p.lz * shop.nz > -0.9) continue;
      const beside = (shop.x - p.x) * p.lx + (shop.z - p.z) * p.lz - p.road.half - p.road.walk;
      const s = (shop.x - p.x) * p.fx + (shop.z - p.z) * p.fz;
      if (beside > -1.5 && beside < 3 && s > 16 && s < p.len - 18) stops.push({ shop, stop: spot(p, s) });
    }
  const used = new Set<string>();
  DELIVERIES.forEach((d, n) => {
    const rng = new Rng(700 + n);
    const from = pick(
      stops.filter(({ shop, stop }) => {
        const far = blocks(stop, home);
        const ahead = (stop.x - home.x) * home.piece.fx + (stop.z - home.z) * home.piece.fz;
        if (n === 0 && (stop.piece.dir !== home.piece.dir || stop.piece.road !== home.piece.road || ahead < 0)) return false; // seen from where the game starts
        return far > d.away[0] && far < d.away[1] && free(stop) && (d.from ?? [shop.kind]).includes(shop.kind) && GOODS[shop.kind].goods.some(([name]) => !used.has(name));
      }),
      rng,
      `delivery ${String(n + 1)}`,
    );
    const { goods, to } = GOODS[from.shop.kind];
    const [name, words] = goods.find(([g]) => !used.has(g))!;
    used.add(name);
    const drops: { spot: Spot; shop: string }[] = [];
    const seen = new Set([from.shop.name]);
    let here = from.stop;
    let time = 0;
    for (let k = 0; k < d.legs; k++) {
      const next = pick(
        stops.filter(({ shop, stop }) => {
          const far = blocks(stop, here);
          return far > d.leg[0] * 0.85 && far < d.leg[1] * 0.9 && to.includes(shop.kind) && !seen.has(shop.name) && drops.every((q) => blocks(q.spot, stop) > 120);
        }),
        rng,
        `stop ${String(k + 1)} of ${name}`,
      );
      seen.add(next.shop.name);
      time += travel(net, here, next.stop);
      drops.push({ spot: next.stop, shop: tidy(next.shop.name) });
      here = next.stop;
    }
    out.push(delivery(`delivery-${String(n + 1)}`, name, words, d, tidy(from.shop.name), from.stop, drops, time));
  });
  return sorted(out);
}
/** Easy ones first. */
export const sorted = (list: readonly Job[]): Job[] => [...list].sort((a, b) => a.level - b.level || KINDS.indexOf(a.kind) - KINDS.indexOf(b.kind));
const KINDS: readonly JobKind[] = ['delivery', 'race', 'drift', 'parking'];

/** Seconds a careful driver needs from one stop to the next. */
export function travel(net: Net, from: Spot, to: Spot): number {
  const way = net.way(from, to);
  const fast = way.reduce((a, p) => a + (p.road.kind === 'motorway' ? p.len : 0), 0);
  return (net.track(way, from, to).length - fast) / 11.5 + fast / 24 + way.reduce((a, p, i) => a + (way[i + 1] && turn(p, way[i + 1]!) !== 'ahead' ? 2.5 : 0), 0) + 6;
}

/** Between two gates on a long street outside the centre, m. */
const GATES = 270;
export function race(net: Net, r: RacePlan, id: string): Race {
  const nodes = r.course.split(' ').map(junction);
  const way = nodes.slice(1).map((b, i) => net.between(nodes[i]!, b));
  const first = way[0]!;
  const start = spot(first, Math.max(12, first.len * 0.3));
  const last = way.length - 1;
  const gates: Gate[] = [];
  const add = (p: Piece, s: number): void => {
    const { kind, half } = p.road;
    gates.push({ ...at(p, s, kind === 'avenue' ? 5.15 : kind === 'motorway' ? -0.75 : 0), wide: 6.9, road: half * 2 + 4 });
  };
  const long = (p: Piece, from: number, to: number): void => {
    if (!p.path) return;
    const n = Math.round((to - from) / GATES);
    for (let k = 1; k < n; k++) add(p, from + ((to - from) * k) / n);
  };
  long(first, start.s, first.len);
  for (let i = 1; i <= last; i++) {
    const p = way[i]!;
    const straight = turn(way[i - 1]!, p) === 'ahead' && i < last && turn(p, way[i + 1]!) === 'ahead';
    if (r.skip && straight && i % 2 === 0) continue;
    if (i < last) {
      add(p, 10);
      long(p, 10, p.len);
    } else {
      const end = finish(way, start.s);
      long(p, 0, end);
      add(p, end);
    }
  }
  const times = raceTimes(way, start.s, r.level, r.slow);
  return {
    id, key: id, fits: true, kind: 'race', name: r.name, level: r.level, start, way, gates, times,
    text: r.text, goals: medals(times),
    pay: pay(r.level, 1.15), limit: times[0], traffic: r.traffic,
    ...(r.slow && { slow: r.slow }), ...(r.area && { area: r.area }),
  };
}
export function drift(net: Net, d: DriftPlan, id: string): Drift {
  const [a, b] = d.at.split(' ').map(junction) as [[number, number], [number, number]];
  const p = net.between(a, b);
  return {
    id, key: id, fits: true, kind: 'drift', name: d.name, level: d.level, start: spot(p, p.len * 0.35), scores: d.scores,
    text: 'Steer on full throttle to slide. Each change of side multiplies your points.',
    goals: points(d.scores),
    pay: pay(d.level, 1), limit: 60, traffic: 0.3, ...(d.area && { area: d.area }),
  };
}
export function parking(k: ParkingPlan, bay: Bay, id: string): Parking {
  return {
    id, key: id, fits: true, kind: 'parking', name: k.name, level: k.level, start: spot(bay.piece, bay.s - 30), bay, quick: k.quick,
    text: 'Park in the marked bay and stand still.', goals: stopped(k.quick),
    pay: pay(k.level, 0.85), limit: 100, traffic: 0.6, ...(k.area && { area: k.area }),
  };
}
/** Is this the last of a row of free bays that is just right? */
export function suits(b: Bay, bays: readonly Bay[], parked: readonly ParkedSpot[], k: ParkingPlan): boolean {
  const full = (q: Bay, side: number): boolean => {
    const v = at(q.piece, q.s + side * BAYS.len, BAYS.left);
    return parked.some((c) => Math.hypot(c.x - v.x, c.z - v.z) < 1);
  };
  const open = (q: Bay, side: number): Bay | undefined => bays.find((c) => c.piece === q.piece && Math.abs(c.s - q.s - side * BAYS.len) < 0.1);
  if (open(b, 1)) return false;
  let first = b;
  let n = 1;
  for (let q = open(b, -1); q; q = open(q, -1), n++) first = q;
  return n === k.free && Number(full(first, -1)) + Number(full(b, 1)) === k.cars;
}
/** `time` is what a careful driver needs for the whole way. */
export function delivery(id: string, name: string, goods: string, d: { level: number; rush: number; fragile?: number; area?: string }, from: string, start: Spot, drops: Delivery['drops'], time: number): Delivery {
  const limit = Math.ceil((time * (1.75 - 0.5 * d.rush)) / 5) * 5;
  const spare = Math.round(limit / 4);
  const fragile = d.fragile ?? 1;
  const where = drops.length === 1 ? drops[0]!.shop : `${drops.length === 2 ? 'two' : 'three'} ${d.area ? 'places' : 'shops'}`;
  return {
    id, key: id, fits: true, kind: 'delivery', name, goods, level: d.level, start, drops, fragile, spare,
    text: `Bring ${goods} from ${from} to ${where}.${fragile > 1 ? ' Careful, it breaks easily.' : ''}`,
    goals: delivered(spare),
    pay: pay(d.level, 1), limit, traffic: 1, ...(d.area && { area: d.area }),
  };
}

const medals = (t: Three<number>): Three<string> => [`Finish within ${clock(t[0])}`, 'Finish in the first three', 'Win the race'];
const points = (s: Three<number>): Three<string> => [`${thousands(s[0])} points`, `${thousands(s[1])} points`, `${thousands(s[2])} points`];
const stopped = (quick: number): Three<string> => ['Park in the bay', 'Touch nothing', `In ${String(quick)} seconds`];
const delivered = (spare: number): Three<string> => ['Everything there in time', 'Goods at least 80% whole', `At least ${String(spare)} seconds to spare`];

/** Where a race ends on its last street: a lap where it began, any other course near the far end. */
const finish = (way: readonly Piece[], start: number): number => (way.at(-1) === way[0] ? start : way.at(-1)!.len * 0.7);

/** Average speeds of a good driver, m/s. */
const SPEED: Partial<Record<Piece['road']['kind'], number>> = { avenue: 25, motorway: 38, ramp: 26 };

/** Bronze, silver and gold from the length of the course and its corners. Gold gets tighter with the level.
 *  `late` is what a slower vehicle needs on top; pulling away costs it as much as a corner. */
function raceTimes(way: readonly Piece[], start: number, level: number, slow = 1, late: Vehicle['late'] = { corner: 0, km: 0 }): Three<number> {
  let time = 3 + late.corner;
  way.forEach((p, i) => {
    const q = way[i + 1];
    const len = (q ? p.len : finish(way, start)) - (i === 0 ? start : 0) + (q ? 26 : 0);
    const bend = q && turn(p, q) !== 'ahead';
    time += (len * slow) / (SPEED[p.road.kind] ?? 23) + (len / 1000) * late.km + (bend ? 1.6 + late.corner : 0);
  });
  return [Math.round(time * 1.8), Math.round(time * 1.42), Math.round(time * (1.24 - 0.02 * level))];
}

/** A job as it is for one vehicle: enough time for the slower ones, and pay for what each is good at. */
export function fitJob(job: Job, v: Vehicle): Job {
  if (v.id === 'sports') return job;
  const key = `${job.id}@${v.id}`;
  if (job.kind === 'delivery') {
    // A careful driver loses less than a racing one: about 4% for each second that a corner costs in a race.
    const limit = Math.ceil((job.limit * (1 + 0.038 * v.late.corner)) / 5) * 5;
    const spare = Math.round(limit / 4);
    return { ...job, key, limit, spare, goals: delivered(spare), pay: Math.round((job.pay * v.delivery) / 10) * 10 };
  }
  if (job.kind === 'race') {
    const times = raceTimes(job.way, job.start.s, job.level, job.slow, v.late);
    return { ...job, key, times, goals: medals(times), limit: times[0] };
  }
  if (!v.slide) return { ...job, key, fits: false, text: `The ${v.name.toLowerCase()} is too long for this. Choose a smaller vehicle in the garage.` };
  if (job.kind === 'drift') {
    const scores = job.scores.map((n) => Math.round((n * v.slide!) / 100) * 100) as unknown as Three<number>;
    return { ...job, key, scores, goals: points(scores) };
  }
  const quick = Math.round(job.quick * (1 + (v.spec.shape.long - 2.17) * 0.25));
  return { ...job, key, quick, goals: stopped(quick) };
}
