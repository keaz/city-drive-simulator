import { boxPoints, outline } from '../world/colliders.ts';
import type { P2 } from '../world/geometry.ts';
import { on, signal, type Piece } from '../world/lanes.ts';
import { STOP_LINE } from '../world/layout.ts';
import { APART } from '../world/colliders.ts';
import { type Body, Slide } from './run.ts';

export interface Other {
  x: number;
  y?: number;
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
/** Seconds without a new skill after which the chain is paid out, most links that count, points for one coin, most coins. */
const CALM = 3;
const LINKS = 5;
const RATE = 20;
const MOST = 150;
/** Seconds at speed for one skill: less than the calm moment, so that the chain holds as long as the speed does. */
const HOLD = 2.5;

/** The chain as the screen shows it: last skill, points so far, what they are multiplied by, and the share of the time left. */
export interface Chain {
  name: string;
  points: number;
  times: number;
  left: number;
}

/** Distance from a point to a box. */
function beside(v: P2, o: Other): number {
  const s = Math.sin(o.yaw);
  const c = Math.cos(o.yaw);
  const dx = v[0] - o.x;
  const dz = v[1] - o.z;
  return Math.hypot(Math.max(0, Math.abs(dx * c - dz * s) - o.spec.width / 2), Math.max(0, Math.abs(dx * s + dz * c) - o.spec.length / 2));
}

/** Good driving pays: near misses, slides and speed add up in one chain that is paid out after a calm moment and lost in a crash. Clean kilometres pay on their own. */
export class Skills {
  /** Clean kilometres pay this much more with the present vehicle. */
  clean = 1;
  /** From this speed on, driving fast is a skill, m/s. */
  fast = 27.8;
  private points = 0;
  private links = 0;
  private name = '';
  private quick = 0;
  /** Smallest gap so far to each car that is being passed, or -1 after a crash next to it. */
  private readonly passing = new Map<Other, number>();
  /** Seconds after a crash in which no pass begins. */
  private spoiled = 0;
  private readonly slide = new Slide();
  private calm = 0;
  private from = 0;
  private streak = 0;
  /** The street whose stop line is next, and whether its signal is red. */
  private street: Piece | null = null;
  private red = false;

  /** One more skill in the chain. */
  add(name: string, points: number): void {
    this.points += points;
    this.links = Math.min(LINKS, this.links + 1);
    this.name = name;
    this.calm = 0;
  }
  get chain(): Chain | null {
    const open = Math.round(this.slide.open);
    if (!this.links && open < 20) return null;
    return { name: open >= 20 ? 'Slide' : this.name, points: Math.round(this.points) + open, times: Math.max(1, this.links), left: 1 - this.calm / CALM };
  }
  /** Pays the chain out. */
  bank(): Earned | null {
    const coins = Math.min(MOST, Math.round((this.points * this.links) / RATE));
    this.points = this.links = this.calm = 0;
    return coins ? { coins, text: 'Skill chain' } : null;
  }

  /** `rules`: red lights and clean kilometres count, as they do outside of races. */
  step(dt: number, me: Body & { level?: number; odometer: number; vx: number; vz: number }, others: Iterable<Other>, street: Piece, time: number, siren = false, rules = true): Earned[] {
    const out: Earned[] = [];
    this.spoiled -= dt;

    // --- Close passes.
    const { half, long, mid } = me.spec.shape;
    const box = outline(me, me.spec.shape);
    const mine: Other = { x: me.x + Math.sin(me.yaw) * mid, z: me.z + Math.cos(me.yaw) * mid, yaw: me.yaw, v: 0, spec: { width: half * 2, length: long * 2 } };
    for (const o of others) {
      const near = Math.abs((o.y ?? 0) - (me.level ?? 0)) < APART && Math.max(Math.abs(o.x - me.x), Math.abs(o.z - me.z)) < long + 6.8;
      const old = this.passing.get(o);
      if (!near) {
        if (old === undefined) continue;
        this.passing.delete(o);
        if (old < 0 || old > CLOSE) continue;
        this.add('Near miss', 100);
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
    const slid = this.slide.step(dt, me);
    if (slid >= 20) this.add('Slide', slid);

    // --- Speed.
    this.quick = me.forwardSpeed > this.fast ? this.quick + dt : 0;
    if (this.quick >= HOLD) {
      this.quick = 0;
      this.add(me.forwardSpeed > this.fast * 1.5 ? 'Great speed' : 'Speed', me.forwardSpeed > this.fast * 1.5 ? 150 : 75);
    }

    // --- A calm moment pays the chain out. It waits while a slide goes on.
    if (this.links && this.slide.open < 20 && (this.calm += dt) >= CALM) out.push(...[this.bank()].filter((e) => e !== null));
    else if (!this.links) this.calm = 0;
    if (!rules) {
      this.street = null;
      this.from = me.odometer;
      return out;
    }

    // --- Clean kilometres: no crash and no red light, unless the siren is on.
    if (this.street && this.street !== street && me.speed > 3) {
      const p = this.street;
      const over = on(p, me.x, me.z).s - (p.len - STOP_LINE);
      if (over > 0 && over < 40 && me.vx * p.ex + me.vz * p.ez > 0 && this.red && !siren) {
        this.from = me.odometer;
        this.streak = 0;
        out.push({ coins: 0, text: 'Red light. The clean kilometre starts again' });
      }
    }
    this.street = street;
    // The lamp that counts is the one shown while the middle of the car goes over the line.
    if (on(street, me.x, me.z).s < street.len - STOP_LINE) this.red = signal(street.to.i, street.to.j, street.dir, time) === 'red';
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
    this.points = this.links = this.calm = this.quick = this.streak = 0;
    this.from = odometer;
  }
  /** Is there a chain that a crash would take? */
  get open(): boolean {
    return this.links > 0;
  }
  /** Starts afresh, for example after a job. */
  reset(odometer: number): void {
    this.crash(odometer);
    this.passing.clear();
    this.street = null;
  }
}
