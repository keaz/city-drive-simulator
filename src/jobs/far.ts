import { Rng } from '../core/rng.ts';
import type { Bay, ParkedSpot } from '../world/furniture.ts';
import { at, beyond, on } from '../world/lanes.ts';
import type { Lot, LotKind } from '../world/lots.ts';
import type { ShopKind, ShopSpot } from '../world/shops.ts';
import { delivery, drift, type DriftPlan, type Job, parking, type ParkingPlan, race, type RacePlan, suits, tidy, travel } from './plan.ts';
import { type Net, spot, type Spot } from './route.ts';

// Jobs outside the centre: old town, seaside, harbour, the suburbs and the ring road.

const RACES: readonly RacePlan[] = [
  { level: 2, area: 'Old town', name: 'Old Town Lap', text: 'Round the church, uphill and downhill.', traffic: 0.3, slow: 1.3, course: '130,0 131,-1 135,-1 133,-1 134,-1 130,0 131,-1' },
  { level: 3, area: 'Seaside', name: 'Beach Sprint', text: 'Along the hotels and back by the river.', traffic: 0.4, course: '106,0 127,-1 128,0 129,-1 109,-1 108,0 107,0 106,0 127,-1' },
  { level: 4, area: 'Hill side', name: 'West Hills', text: 'Between the gardens, once round the hill.', traffic: 0.4, slow: 1.1, course: '113,0 117,-1 118,-1 114,0 116,-1 115,-1 113,0 117,-1' },
  { level: 5, area: 'Harbour', name: 'Dock Circuit', text: 'Round the halls and the containers.', traffic: 0.4, course: '137,0 138,-1 139,-1 140,-1 141,-1 137,0 138,-1' },
  { level: 7, area: 'Hill side', name: 'Hill Climb', text: 'Up into the hills and down to the city.', traffic: 0.45, slow: 1.1, course: '114,0 116,-1 119,-1 120,-1 100,0 103,0 115,-1 113,0 114,0 116,-1' },
  { level: 9, area: 'Ring road', name: 'Ring Road', text: 'A whole lap of the motorway, over the sea and the river.', traffic: 0.8, course: '1000,-1 1001,-1 1002,-1 1003,-1 1004,-1 1005,-1 1006,-1 1007,-1 1000,-1 1001,-1' },
  { level: 10, area: 'Every district', name: 'Round the World', text: 'Through every district in one go.', traffic: 0.7, slow: 1.08, course: '126,-1 123,-1 127,-1 128,0 129,-1 109,-1 112,0 137,0 141,-1 136,0 134,-1 133,-1 132,-1 131,-1 130,0 110,0 105,0 117,-1 118,-1 114,0 116,-1 119,-1 120,-1 121,0 122,-1 126,-1 123,-1' },
];
const DRIFTS: readonly DriftPlan[] = [
  { level: 2, area: 'Seaside', name: 'Beach Slides', at: '127,-1 128,0', scores: [700, 2000, 4200] },
  { level: 6, area: 'Harbour', name: 'Container Yard', at: '138,-1 140,-1', scores: [1700, 3800, 6500] },
  { level: 9, area: 'Old town', name: 'Church Corner', at: '132,-1 133,-1', scores: [2200, 4800, 8000] },
];
const PARKINGS: readonly (ParkingPlan & { steep?: boolean })[] = [
  { level: 3, area: 'Old town', name: 'Market Street', free: 2, cars: 1, quick: 30 },
  { level: 5, area: 'Seaside', name: 'Beach Parking', free: 1, cars: 1, quick: 28 },
  { level: 8, area: 'Old town', name: 'Hill Start', free: 1, cars: 2, quick: 30, steep: true },
  { level: 10, area: 'Seaside', name: 'Last Free Bay', free: 1, cars: 2, quick: 22 },
];

/** Where goods come from and go to: a kind of building, or shops of the old town. */
type Place = LotKind | 'shop';
const DELIVERIES: readonly { level: number; area: string; name: string; goods: string; from: Place; shops?: readonly ShopKind[]; to: readonly Place[]; rush: number; fragile?: number }[] = [
  { level: 2, area: 'Harbour', name: 'Fresh Fish', goods: 'fresh fish', from: 'hall', to: ['shop'], rush: 0.1 },
  { level: 3, area: 'Old town', name: 'Clean Sheets', goods: 'clean sheets', from: 'shop', to: ['hotel'], rush: 0.2 },
  { level: 4, area: 'Old town', name: 'Hot Pizza', goods: 'hot pizza', from: 'shop', shops: ['cafe', 'bakery'], to: ['house', 'house'], rush: 0.35 },
  { level: 6, area: 'Harbour', name: 'Garden Lamps', goods: 'garden lamps', from: 'hall', to: ['house', 'house', 'house'], rush: 0.5, fragile: 1.6 },
  { level: 8, area: 'Old town', name: 'Wedding Cake', goods: 'a wedding cake', from: 'shop', shops: ['bakery', 'cafe'], to: ['hotel'], rush: 0.7, fragile: 2.6 },
  { level: 9, area: 'Seaside', name: 'Lost Suitcases', goods: 'lost suitcases', from: 'hotel', to: ['house', 'shop', 'hotel'], rush: 0.85 },
];
const HOTELS = ['Pier Hotel', 'Sea View', 'Grand Beach', 'Hotel Marina', 'The Lighthouse', 'Palm Court', 'Blue Bay', 'Hotel Coral', 'The Anchor', 'Sunrise Hotel'];
const LANES = ['Meadow Lane', 'Orchard Street', 'Maple Road', 'Garden Walk'];

interface Door {
  place: Place;
  name: string;
  shop?: ShopKind;
  stop: Spot;
}

/** Every door outside the centre that has a lane in front of it. `gap` is the distance to the pavement. */
function doors(net: Net, shops: readonly ShopSpot[], lots: readonly Lot[]): Door[] {
  const out: Door[] = [];
  const add = (d: Omit<Door, 'stop'>, x: number, z: number, gap: number): void => {
    for (const p of net.pieces) {
      if (!p.path || p.road.kind === 'motorway' || p.road.kind === 'ramp' || beyond(p, x, z, 60)) continue;
      const q = on(p, x, z);
      const beside = q.left - p.road.half - p.road.walk - gap;
      if (Math.abs(beside) < 1.6 && q.s > 20 && q.s < p.len - 20) out.push({ ...d, stop: spot(p, q.s) });
    }
  };
  for (const s of shops) add({ place: 'shop', shop: s.kind, name: tidy(s.name) }, s.x, s.z, 0);
  const n = { hotel: 0, hall: 0, house: 0, town: 0 };
  for (const l of lots) {
    const i = n[l.kind]++;
    if (l.kind === 'town') continue;
    const name = l.kind === 'hotel' ? HOTELS[i % HOTELS.length]! : l.kind === 'hall' ? `Harbour Hall ${String(i + 1)}` : `${String(1 + ((i * 7) % 60))} ${LANES[i % LANES.length]!}`;
    add({ place: l.kind, name }, l.x, l.z, l.yard + l.d / 2);
  }
  return out;
}

/** `old`: the jobs of the centre, so that no two begin at the same place. */
export function planFar(net: Net, shops: readonly ShopSpot[], lots: readonly Lot[], bays: readonly Bay[], parked: readonly ParkedSpot[], old: readonly Job[]): Job[] {
  const out: Job[] = [];
  const free = (q: Spot): boolean => [...old, ...out].every((j) => Math.hypot(j.start.x - q.x, j.start.z - q.z) > 45);
  const pick = <T,>(list: readonly T[], rng: Rng, what: string): T => {
    if (!list.length) throw new Error(`no place outside the centre for ${what}`);
    return rng.pick(list);
  };
  RACES.forEach((r, n) => out.push(race(net, r, `race-${String(n + 11)}`)));
  DRIFTS.forEach((d, n) => out.push(drift(net, d, `drift-${String(n + 11)}`)));
  PARKINGS.forEach((k, n) => {
    const fits = bays.filter((b) => {
      if (b.s < 43 || (k.area === 'Seaside') !== b.x > 0) return false;
      if (k.steep && Math.abs(at(b.piece, b.s, 0).grade) < 0.075) return false;
      // On a bend the cars in front and behind stand at an angle, which leaves too little room.
      if (Math.abs(Math.sin(at(b.piece, b.s + 9, 0).yaw - at(b.piece, b.s - 9, 0).yaw)) > 0.06) return false;
      return free(spot(b.piece, b.s - 30)) && suits(b, bays, parked, k);
    });
    out.push(parking(k, pick(fits, new Rng(500 + n), k.name), `parking-${String(n + 11)}`));
  });
  const all = doors(net, shops, lots);
  const far = (a: Spot, b: Spot): number => Math.hypot(a.x - b.x, a.z - b.z);
  DELIVERIES.forEach((d, n) => {
    const rng = new Rng(900 + n);
    const from = pick(all.filter((q) => q.place === d.from && free(q.stop) && (!d.shops || d.shops.includes(q.shop!))), rng, d.name);
    let here = from.stop;
    let time = 0;
    const drops: { spot: Spot; shop: string }[] = [];
    for (const [i, to] of d.to.entries()) {
      // Houses that follow one another are neighbours.
      const near = i > 0 && d.to[i - 1] === to;
      const next = pick(all.filter((q) => q.place === to && q.name !== from.name && far(q.stop, here) > (near ? 150 : 300) && far(q.stop, here) < (near ? 600 : 1900) && drops.every((o) => far(o.spot, q.stop) > 120)), rng, `${d.name}, stop ${String(i + 1)}`);
      time += travel(net, here, next.stop);
      drops.push({ spot: next.stop, shop: next.name });
      here = next.stop;
    }
    out.push(delivery(`delivery-${String(n + 11)}`, d.name, d.goods, d, from.name, from.stop, drops, time));
  });
  return out;
}
