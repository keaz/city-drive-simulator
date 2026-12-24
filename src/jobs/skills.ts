import { boxPoints, outline } from '../world/colliders.ts';
import type { P2 } from '../world/geometry.ts';
import { signal, type Piece } from '../world/lanes.ts';
import { STOP_LINE } from '../world/layout.ts';
import { type Body, Slide } from './run.ts';

export interface Other {
  x: number;
  z: number;
  yaw: number;
  v: number;
  spec: { width: number; length: number };
}
export interface Earned {
  coins: number;
  text: string;
}

/** Closest a pass may be from the side and still pay, m, and how much faster or slower the other car must be, m/s. */
const CLOSE = 0.9;
const FAST = 11;
const KM = 1000;

/** Distance from a point to a box. */
function beside(v: P2, o: Other): number {
  const s = Math.sin(o.yaw);
  const c = Math.cos(o.yaw);
  const dx = v[0] - o.x;
  const dz = v[1] - o.z;
  return Math.hypot(Math.max(0, Math.abs(dx * c - dz * s) - o.spec.width / 2), Math.max(0, Math.abs(dx * s + dz * c) - o.spec.length / 2));
}

/** Good driving in free drive pays a few coins: close passes, long slides, and kilometres without a crash. */
export class Skills {
  /** Clean kilometres pay this much more with the present vehicle. */
  clean = 1;
  /** Smallest gap so far to each car that is being passed, or -1 after a crash next to it. */
  private readonly passing = new Map<Other, number>();
  /** Seconds after a crash in which no pass begins. */
  private spoiled = 0;
  private readonly slide = new Slide();
  private chain = 0;
  private calm = 0;
  private from = 0;
  private streak = 0;
  private sliding = 0;
  /** The street whose stop line is next, and whether its signal is red. */
  private street: Piece | null = null;
  private red = false;

  step(dt: number, me: Body & { odometer: number; vx: number; vz: number }, others: Iterable<Other>, street: Piece, time: number, siren = false): Earned[] {
    const out: Earned[] = [];
    this.calm += dt;
    this.spoiled -= dt;
    if (this.calm > 8) this.chain = 0;

    // --- Close passes.
    const { half, long, mid } = me.spec.shape;
    const box = outline(me, me.spec.shape);
    const mine: Other = { x: me.x + Math.sin(me.yaw) * mid, z: me.z + Math.cos(me.yaw) * mid, yaw: me.yaw, v: 0, spec: { width: half * 2, length: long * 2 } };
    for (const o of others) {
      const near = Math.max(Math.abs(o.x - me.x), Math.abs(o.z - me.z)) < long + 6.8;
      const old = this.passing.get(o);
      if (!near) {
        if (old === undefined) continue;
        this.passing.delete(o);
        if (old < 0 || old > CLOSE) continue;
        this.chain = Math.min(4, this.chain + 1);
        this.calm = 0;
        out.push({ coins: 5 * this.chain, text: this.chain > 1 ? `Close pass ×${String(this.chain)}` : 'Close pass' });
        continue;
      }
      if (this.spoiled > 0) {
        this.passing.set(o, -1);
        continue;
      }
      if (Math.hypot(me.vx - Math.sin(o.yaw) * o.v, me.vz - Math.cos(o.yaw) * o.v) < FAST) continue;
      const other = boxPoints(o.x, o.z, o.yaw, o.spec.width / 2, o.spec.length / 2);
      const gap = Math.min(...box.map((v) => beside(v, o)), ...other.map((v) => beside(v, mine)));
      this.passing.set(o, Math.min(old ?? Infinity, gap));
    }

    // --- Long slides.
    this.sliding = Math.max(this.sliding, this.slide.time);
    this.slide.step(dt, me);
    if (this.slide.time === 0) {
      if (this.sliding > 1.5) out.push({ coins: Math.min(20, Math.round(this.sliding * 4)), text: 'Long slide' });
      this.sliding = 0;
    }

    // --- Clean kilometres: no crash and no red light, unless the siren is on.
    if (this.street && this.street !== street && me.speed > 3) {
      const p = this.street;
      const over = (me.x - p.x) * p.fx + (me.z - p.z) * p.fz - (p.len - STOP_LINE);
      if (over > 0 && over < 40 && me.vx * p.fx + me.vz * p.fz > 0 && this.red && !siren) {
        this.from = me.odometer;
        this.streak = 0;
        out.push({ coins: 0, text: 'Red light. The clean kilometre starts again' });
      }
    }
    this.street = street;
    // The lamp that counts is the one shown while the middle of the car goes over the line.
    if ((me.x - street.x) * street.fx + (me.z - street.z) * street.fz < street.len - STOP_LINE) this.red = signal(street.to.i, street.to.j, street.dir, time) === 'red';
    if (me.odometer - this.from >= KM) {
      this.from += KM;
      this.streak++;
      out.push({ coins: Math.round(Math.min(40, 15 + 5 * this.streak) * this.clean), text: 'Clean kilometre' });
    }
    return out;
  }

  /** A crash ends every chain. */
  crash(odometer: number): void {
    this.spoiled = 1.5;
    this.slide.lose();
    this.chain = this.sliding = this.streak = 0;
    this.from = odometer;
  }
  /** Starts afresh, for example after a job. */
  reset(odometer: number): void {
    this.crash(odometer);
    this.passing.clear();
    this.street = null;
  }
}
