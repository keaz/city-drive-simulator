import type { Vehicle } from '../vehicle/vehicles.ts';
import { at, on, type Piece } from '../world/lanes.ts';
import type { Gate } from './plan.ts';
import type { Net } from './route.ts';
import { type Body, Slide } from './run.ts';

// Feats on the open road: drive through at any time, no ring and no stop. A speed trap measures the speed
// at one line, a speed zone the mean speed between two, and a slide zone counts the points of the slides.
// Knows nothing about pictures or sound.

export type FeatKind = 'trap' | 'zone' | 'slide';
type Three = readonly [number, number, number];

export interface Feat {
  id: string;
  kind: FeatKind;
  name: string;
  piece: Piece;
  /** Where it begins and ends, metres along the street. A trap is one line. */
  from: number;
  to: number;
  /** What the stars take: km/h, or points. */
  goals: Three;
  start: Gate;
  end: Gate | null;
  /** False with a vehicle that cannot slide. */
  fits: boolean;
}
export interface Done {
  feat: Feat;
  /** km/h or points; nothing when the car left the road or was too slow. */
  value: number | null;
  stars: number;
}

interface Plan {
  kind: FeatKind;
  name: string;
  /** The street: from one junction to the next. */
  at: string;
  /** Shares of its length. */
  from: number;
  to?: number;
  /** For the sports car. */
  goals: Three;
}
const PLANS: readonly Plan[] = [
  { kind: 'trap', name: 'Avenue Trap', at: '2,5 2,6', from: 0.8, goals: [80, 100, 120] },
  { kind: 'trap', name: 'East Gate Trap', at: '107,0 128,0', from: 0.8, goals: [110, 135, 160] },
  { kind: 'trap', name: 'Motorway Trap East', at: '1002,-1 1003,-1', from: 0.85, goals: [170, 200, 230] },
  { kind: 'trap', name: 'Motorway Trap South', at: '1010,-1 1011,-1', from: 0.85, goals: [170, 200, 230] },
  { kind: 'zone', name: 'Long Bend', at: '1001,-1 1002,-1', from: 0.08, to: 0.92, goals: [110, 130, 150] },
  { kind: 'zone', name: 'North Bend', at: '100,0 103,0', from: 0.08, to: 0.92, goals: [55, 75, 92] },
  { kind: 'zone', name: 'Hill Descent', at: '119,-1 116,-1', from: 0.06, to: 0.94, goals: [50, 62, 72] },
  { kind: 'slide', name: 'Hairpin Slides', at: '115,-1 119,-1', from: 0.06, to: 0.94, goals: [400, 1200, 2600] },
  { kind: 'slide', name: 'East Bend Slides', at: '109,-1 129,-1', from: 0.08, to: 0.92, goals: [250, 800, 1800] },
];

export const TONES: Record<FeatKind, string> = { trap: '#ffd23c', zone: '#ff8a3c', slide: '#ff6fae' };
export const UNITS: Record<FeatKind, string> = { trap: 'km/h', zone: 'km/h', slide: 'points' };
export const KINDS: Record<FeatKind, string> = { trap: 'Speed trap', zone: 'Speed zone', slide: 'Slide zone' };

const junction = (s: string): [number, number] => s.split(',').map(Number) as [number, number];

export function planFeats(net: Net): Feat[] {
  return PLANS.map((p, i) => {
    const [a, b] = p.at.split(' ').map(junction) as [[number, number], [number, number]];
    const piece = net.between(a, b);
    const { kind, half } = piece.road;
    const gate = (s: number): Gate => ({ ...at(piece, s, kind === 'avenue' ? 5.15 : kind === 'motorway' ? -0.75 : 0), wide: 6.9, road: half * 2 + 4 });
    const from = piece.len * p.from;
    const to = p.to ? piece.len * p.to : from;
    return { id: `feat-${String(i + 1)}`, kind: p.kind, name: p.name, piece, from, to, goals: p.goals, start: gate(from), end: p.to ? gate(to) : null, fits: true };
  });
}

/** The same feat for another vehicle: slower ones need less speed, and what cannot slide has no slide zones. */
export function fitFeat(f: Feat, v: Vehicle): Feat {
  if (f.kind === 'slide') return { ...f, fits: !!v.slide, goals: f.goals.map((g) => Math.round((g * (v.slide ?? 1)) / 50) * 50) as unknown as Three };
  // In bends a heavy vehicle loses less than on a straight, and nothing is asked that its top speed does not allow.
  const k = Math.min(1, v.top / 310) ** (f.kind === 'trap' ? 0.6 : 0.35);
  return { ...f, goals: f.goals.map((g, i) => Math.round(Math.min(g * k, v.top * (0.7 + 0.1 * i)) / 5) * 5) as unknown as Three };
}

type Me = Body & { vx: number; vz: number; level?: number };

export class Feats {
  list: readonly Feat[];
  /** The zone the car is in, and what it has got so far. */
  inside: { feat: Feat; time: number; points: number; value: number } | null = null;
  private readonly slide = new Slide();
  /** Metres along the street in the frame before, for every feat that is near. */
  private readonly before = new Map<string, number>();

  constructor(list: readonly Feat[]) {
    this.list = list;
  }

  step(dt: number, me: Me): Done[] {
    const out: Done[] = [];
    for (const f of this.list) {
      const g = f.start;
      if (!f.fits || Math.hypot(g.x - me.x, g.z - me.z) > f.to - f.from + 90) {
        this.before.delete(f.id);
        continue;
      }
      const { s, left } = on(f.piece, me.x, me.z);
      const here = at(f.piece, s, 0);
      const road = Math.abs(left) < f.piece.road.half + 2 && Math.abs((me.level ?? here.y) - here.y) < 3;
      const forward = me.vx * Math.sin(here.yaw) + me.vz * Math.cos(here.yaw) > 1;
      const was = this.before.get(f.id);
      this.before.set(f.id, s);
      const now = this.inside;
      if (now?.feat === f) {
        now.time += dt;
        if (f.kind === 'slide') now.points += this.slide.step(dt, me);
        now.value = f.kind === 'slide' ? now.points + Math.round(this.slide.open) : ((s - f.from) / Math.max(now.time, 0.5)) * 3.6;
        if (s >= f.to) {
          const value = Math.round(f.kind === 'slide' ? now.points + this.slide.close() : ((f.to - f.from) / now.time) * 3.6);
          out.push({ feat: f, value, stars: f.goals.filter((n) => value >= n).length });
        } else if (!road || s < f.from - 6 || now.time > (f.to - f.from) / 4) out.push({ feat: f, value: null, stars: 0 });
        else continue;
        this.inside = null;
        this.slide.lose();
      } else if (!now && was !== undefined && was < f.from && s >= f.from && s < f.from + 15 && road && forward) {
        if (f.kind === 'trap') {
          const value = Math.round(me.speed * 3.6);
          out.push({ feat: f, value, stars: f.goals.filter((n) => value >= n).length });
        } else {
          this.inside = { feat: f, time: 0, points: 0, value: 0 };
          this.slide.lose();
        }
      }
    }
    return out;
  }
  /** Forgets a zone that was begun, for example when a job starts. */
  reset(): void {
    this.inside = null;
    this.before.clear();
    this.slide.lose();
  }
}
