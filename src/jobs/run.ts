import { clamp } from '../core/rng.ts';
import { outline, type Shape } from '../world/colliders.ts';
import { BAYS } from '../world/layout.ts';
import type { Job } from './plan.ts';

/** What the rules need to know about the car. */
export interface Body {
  x: number;
  z: number;
  yaw: number;
  speed: number;
  forwardSpeed: number;
  slideAngle: number;
  spec: { shape: Shape };
}
/** Things that happen during a job, for sounds and signs. */
export type Note = 'gate' | 'drop' | 'hurt' | 'chain' | 'lost' | 'end';

export interface Result {
  ok: boolean;
  goals: readonly [boolean, boolean, boolean];
  stars: number;
  /** Seconds, or points for a drift run. */
  value: number;
  /** Share of the full pay. */
  share: number;
  /** One line about how it ended. */
  text: string;
}

/** How much longer the vehicle is than the sports car, at each end, m. */
const longer = (me: Body): number => Math.max(0, me.spec.shape.long - 2.17);
/** The vehicle must stop with its middle this close to the ring. Long ones have more room. */
export const inRing = (me: Body, at: { x: number; z: number }): boolean => Math.hypot(me.x - at.x, me.z - at.z) < 3 + longer(me) * 0.5;
const STILL = 0.8;

/** Points in a slide: angle, speed and time. Each change of side in one chain multiplies them once more. */
export class Slide {
  /** Points of the chain that is going on. They count once it ends well. */
  open = 0;
  chain = 1;
  /** Seconds of sliding in this chain, on this side, and since the last slide. */
  time = 0;
  private held = 0;
  private rest = 0;
  private side = 0;
  /** The side of the last slide that counted. */
  private last = 0;

  /** Returns points that are now safe. */
  step(dt: number, me: Body): number {
    const deg = Math.min(60, Math.abs(me.slideAngle) * 57.3);
    if (deg > 11 && me.speed > 5 && me.forwardSpeed > 0) {
      const side = Math.sign(me.slideAngle);
      if (side !== this.side) this.held = 0;
      const before = this.held;
      this.held += dt;
      this.rest = 0;
      // A short twitch to the other side does not count.
      if (this.time > 0 && before < 0.35 && this.held >= 0.35 && side === -this.last) this.chain = Math.min(5, this.chain + 1);
      if (this.held >= 0.35) this.last = side;
      this.side = side;
      this.time += dt;
      this.open += deg * me.speed * dt * 0.12 * this.chain;
      return 0;
    }
    if (!this.time) return 0;
    this.rest += dt;
    return this.rest > 1.3 ? this.close() : 0;
  }
  close(): number {
    const points = Math.round(this.open);
    this.lose();
    return points;
  }
  lose(): void {
    this.open = this.time = this.held = this.rest = this.side = this.last = 0;
    this.chain = 1;
  }
}

/** 1st, 2nd, 3rd, 4th. */
export const nth = (n: number): string => `${String(n)}${n % 10 === 1 && n !== 11 ? 'st' : n % 10 === 2 && n !== 12 ? 'nd' : n % 10 === 3 && n !== 13 ? 'rd' : 'th'}`;

/** One job while it is running. Knows nothing about pictures or sound. */
export class Run {
  readonly job: Job;
  time = 0;
  /** Next gate or shop. */
  next = 0;
  /** Share of the goods that is still whole. */
  whole = 1;
  touches = 0;
  score = 0;
  readonly slide = new Slide();
  result: Result | null = null;
  /** In a race against others: the player's place now, and how many take part. */
  place: readonly [number, number] | null = null;
  private still = 0;
  private bumped = -9;
  /** Distance to the next gate in the frame before, m. */
  private ahead = -Infinity;

  constructor(job: Job) {
    this.job = job;
  }

  /** Everything that changes, to go back to this moment later. */
  save(): unknown {
    const own = (o: object): Record<string, number> => Object.fromEntries(Object.entries(o).filter(([, v]) => typeof v === 'number')) as Record<string, number>;
    return { run: own(this), slide: own(this.slide) };
  }
  load(from: unknown): void {
    const s = from as { run: object; slide: object };
    Object.assign(this, s.run);
    Object.assign(this.slide, s.slide);
  }

  get left(): number {
    return Math.max(0, this.job.limit - this.time);
  }
  /** Where to go now. */
  get target(): { x: number; z: number } | null {
    const j = this.job;
    if (j.kind === 'delivery') return j.drops[this.next]?.spot ?? null;
    if (j.kind === 'race') return j.gates[this.next] ?? null;
    return j.kind === 'parking' ? j.bay : null;
  }

  step(dt: number, me: Body): Note[] {
    if (this.result) return [];
    const j = this.job;
    const out: Note[] = [];
    this.time += dt;
    if (j.kind === 'delivery') {
      if (this.waits(dt, me, inRing(me, j.drops[this.next]!.spot))) {
        this.next++;
        out.push('drop');
      }
      if (this.next === j.drops.length) return [...out, this.end([true, this.whole >= 0.8, this.left >= j.spare], 'Delivered', 0.4 + 0.6 * this.whole)];
    } else if (j.kind === 'race') {
      const g = j.gates[this.next]!;
      const s = Math.sin(g.yaw);
      const c = Math.cos(g.yaw);
      const along = (me.x - g.x) * s + (me.z - g.z) * c;
      const beside = Math.abs((me.x - g.x) * c - (me.z - g.z) * s);
      const through = this.ahead < 0 && along >= 0 && along < 8 && beside < g.road / 2;
      this.ahead = along;
      if (through) {
        this.next++;
        this.ahead = -Infinity;
        const p = this.place;
        if (this.next === j.gates.length) return ['gate', p ? this.end([true, p[0] <= 3, p[0] === 1], p[0] === 1 ? 'You won' : `${nth(p[0])} of ${String(p[1])}`) : this.end([true, this.time <= j.times[1], this.time <= j.times[2]], 'Finished')];
        out.push('gate');
      }
    } else if (j.kind === 'drift') {
      const { chain } = this.slide;
      this.score += this.slide.step(dt, me);
      if (this.slide.chain > chain) out.push('chain');
    } else if (this.waits(dt, me, inBay(me, j.bay), 1)) return [this.end([true, this.touches === 0, this.time <= j.quick], 'Parked')];

    if (this.left > 0) return out;
    if (j.kind !== 'drift') return [...out, this.end([false, false, false], 'Time is up')];
    this.score += this.slide.close();
    const got = j.scores.map((v) => this.score >= v) as unknown as Result['goals'];
    return [...out, this.end(got, got[0] ? 'Time is up' : 'Not enough points yet')];
  }

  /** The car hit something at this speed, m/s. */
  crash(v: number): Note[] {
    if (this.result || this.time - this.bumped < 0.7) return [];
    this.bumped = this.time;
    this.touches++;
    const j = this.job;
    if (j.kind === 'delivery') {
      this.whole = Math.max(0, this.whole - clamp(0.012 + v * 0.018, 0.02, 0.35) * j.fragile);
      return ['hurt', ...(this.whole <= 0 ? [this.end([false, false, false], 'The goods are broken')] : [])];
    }
    if (j.kind === 'drift' && this.slide.time > 0) {
      this.score += Math.round(this.slide.open / 2);
      this.slide.lose();
      return ['lost'];
    }
    return j.kind === 'parking' ? ['hurt'] : [];
  }

  private waits(dt: number, me: Body, there: boolean, long = 0.5): boolean {
    this.still = there && me.speed < STILL ? this.still + dt : 0;
    if (this.still < long) return false;
    this.still = 0;
    return true;
  }
  private end(goals: Result['goals'], text: string, share = 1): Note {
    const stars = goals.filter(Boolean).length;
    const value = this.job.kind === 'drift' ? this.score : Math.round(this.time * 10) / 10;
    this.result = { ok: goals[0], goals, stars: goals[0] ? stars : 0, value, share, text };
    return 'end';
  }
}

/** All four corners in the bay, a hand's breadth over the line at most (a bit more for vans), and straight. */
export function inBay(me: Body, bay: { x: number; z: number; yaw: number }): boolean {
  if (Math.abs(Math.sin(me.yaw - bay.yaw)) > 0.2) return false;
  const s = Math.sin(bay.yaw);
  const c = Math.cos(bay.yaw);
  const room = BAYS.len / 2 + 0.05 + longer(me) * 0.5;
  return outline(me, me.spec.shape, -0.05).every(([x, z]) => {
    const along = (x - bay.x) * s + (z - bay.z) * c;
    const beside = (x - bay.x) * c - (z - bay.z) * s;
    return Math.abs(along) < room && Math.abs(beside) < BAYS.wide / 2 + 0.3;
  });
}
