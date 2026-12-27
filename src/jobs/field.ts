import { clamp } from '../core/rng.ts';
import { on } from '../world/lanes.ts';
import type { Guest } from '../traffic/traffic.ts';
import type { Race } from './plan.ts';
import { type Net, spot, type Track } from './route.ts';

// The other racers. Each one follows the line of the course at a speed that fits every corner, moves
// aside to pass, and can be pushed. Knows nothing about pictures or sound.

/** Distance between two samples of the course, m. */
const STEP = 2;
/** What the course allows at most: top speed, m/s; grip in corners and brakes, m/s². */
const TOP = 70;
const GRIP = 9.5;
const BRAKE = 8.5;

/** The vehicle the racers are like: its top speed, m/s, its pull from a standstill, m/s², and how fast it takes corners, 1 = sports car. */
export interface Like {
  top: number;
  pull: number;
  grip: number;
}
const SPORTS: Like = { top: 70, pull: 8.5, grip: 1 };
/** Between two rows of the grid, m. */
const ROW = 7.5;
/** Two cars closer than this, sideways, are behind one another, m. */
const WIDE = 2.15;
const LONG = 4.6;
/** Sideways speed, m/s. */
const SIDE = 2.2;

const NAMES = ['Mira', 'Dev', 'Sana', 'Leo', 'Yuki', 'Omar', 'Nia', 'Tom', 'Asha', 'Rio', 'Lena', 'Kai'];
const MODELS = ['coupe', 'roadster', 'hatchback', 'saloon', 'coupe', 'compact'];
const PAINTS = [0xc8102e, 0x0b5fd0, 0xf2b705, 0x16a34a, 0xf26a1b, 0x7c3aed, 0xe5e7eb, 0x0f172a];

export interface Racer extends Guest {
  name: string;
  /** Metres along the course, speed, and metres to the left of the line: now, wanted, and at home. */
  d: number;
  v: number;
  l: number;
  want: number;
  home: number;
  /** Sideways speed, m/s, and whether it backs up to get round somebody. */
  ls: number;
  back: boolean;
  /** Its speed in corners as a share of what the course allows, its pull from a standstill, m/s², and its top speed, m/s. */
  pace: number;
  pull: number;
  top: number;
  /** Seconds after the start at which it crossed the line. */
  done: number | null;
  accel: number;
  braking: boolean;
  spin: number;
  bend: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  grade: number;
  // Knocked off course by a crash.
  ox: number;
  oz: number;
  oyaw: number;
  pvx: number;
  pvz: number;
  pw: number;
  stunned: number;
}
/** A crash with the player pushes a racer and costs it speed. */
function shove(this: Racer, dx: number, dz: number, vx: number, vz: number, w: number): void {
  this.ox += dx;
  this.oz += dz;
  this.x += dx;
  this.z += dz;
  this.pvx += vx;
  this.pvz += vz;
  this.pw += w;
  if (Math.hypot(vx, vz) > 0.25) {
    this.stunned = Math.max(this.stunned, 0.5 + Math.hypot(vx, vz) * 0.15);
    this.v *= 0.75;
  }
}
/** What the field needs to know about the player's car. */
export interface Me {
  x: number;
  z: number;
  forwardSpeed: number;
}

const wrap = (a: number): number => Math.atan2(Math.sin(a), Math.cos(a));

export class Field {
  readonly racers: Racer[] = [];
  readonly line: Track;
  /** Where the race ends, metres along the line. */
  readonly finish: number;
  /** The player: metres along the line and to its left, and the speed. */
  readonly me = { d: 0, l: 0, v: 0 };
  /** 1 for the leader. */
  place = 1;
  /** Share of the speed the course allows that a good driver of this vehicle holds. For the braking line. */
  readonly guide: number;
  time = 0;
  /** Fastest speed at each sample, with the braking before corners. */
  private readonly cap: Float32Array;
  /** Room to the right and to the left of the line at each sample, m. */
  private readonly lo: Float32Array;
  private readonly hi: Float32Array;

  constructor(net: Net, job: Race, like: Like = SPORTS, count = 5) {
    this.guide = 0.95 * like.grip;
    const last = job.way.at(-1)!;
    const end = job.gates.at(-1)!;
    this.line = net.track(job.way, job.start, spot(last, Math.min(last.len, on(last, end.x, end.z).s + 90)));
    const { line } = this;
    const total = line.length;
    this.finish = line.near(end.x, end.z, total - 260, total).d;
    const n = Math.ceil(total / STEP) + 1;
    this.cap = new Float32Array(n);
    this.lo = new Float32Array(n);
    this.hi = new Float32Array(n);

    // --- How fast each place can be taken, and how much room there is.
    let piece = 0;
    for (let i = 0; i < n; i++) {
      const d = i * STEP;
      const [a, b, c] = [line.at(Math.max(0, d - 4)), line.at(d), line.at(Math.min(total, d + 4))];
      const turn = d < 4 || d > total - 4 ? 0 : Math.abs(wrap(Math.atan2(c.x - b.x, c.z - b.z) - Math.atan2(b.x - a.x, b.z - a.z))) / 4;
      this.cap[i] = Math.min(TOP, Math.sqrt(GRIP / Math.max(turn, 1e-4)));
      while (piece < job.way.length - 1 && on(job.way[piece]!, b.x, b.z).s > job.way[piece]!.len - 0.5 && on(job.way[piece + 1]!, b.x, b.z).s >= -0.5) piece++;
      const p = job.way[piece]!;
      const q = on(p, b.x, b.z);
      const { lanes, kind } = p.road;
      const most = Math.max(...lanes) + 0.8;
      // A closed street is free on both sides; an avenue has its middle strip, a motorway its other side.
      const least = kind === 'street' || kind === 'road' ? -most : Math.min(...lanes) - 0.8;
      const inside = q.s > 1 && q.s < p.len - 1;
      this.lo[i] = inside ? Math.min(0, least - q.left) : NaN;
      this.hi[i] = inside ? Math.max(0, most - q.left) : NaN;
    }
    // Over a junction: as much room as before and after it, and never more than it takes to go round one car.
    for (let i = 0; i < n; i++) {
      if (!Number.isNaN(this.lo[i]!)) continue;
      let j = i;
      while (j < n && Number.isNaN(this.lo[j]!)) j++;
      const [a, b] = [Math.max(0, i - 1), Math.min(n - 1, j)];
      const lo = Math.max(-WIDE - 0.2, Number.isNaN(this.lo[a]!) ? -0.4 : this.lo[a]!, Number.isNaN(this.lo[b]!) ? -0.4 : this.lo[b]!);
      const hi = Math.min(0.4, Number.isNaN(this.hi[a]!) ? 0.4 : this.hi[a]!, Number.isNaN(this.hi[b]!) ? 0.4 : this.hi[b]!);
      for (let k = i; k < j; k++) [this.lo[k], this.hi[k]] = [lo, hi];
      i = j;
    }
    for (let i = 1; i < n - 1; i++) this.cap[i] = Math.min(this.cap[i]!, this.cap[i + 1]!); // turn in a little early
    for (let i = n - 2; i >= 0; i--) this.cap[i] = Math.min(this.cap[i]!, Math.sqrt(this.cap[i + 1]! ** 2 + 2 * BRAKE * STEP));

    // --- The grid: the fastest in front, the player behind everybody. Later races have better racers.
    const skill = 0.72 + 0.035 * Math.min(8, job.level);
    let seed = 0;
    for (const ch of job.id) seed = (seed * 31 + ch.charCodeAt(0)) >>> 0;
    for (let i = 0; i < count; i++) {
      const d = ROW * (count - i);
      const k = (seed + i * 5) % NAMES.length;
      // Two columns. The place right ahead of the player stays free, so that nobody is rammed at the start.
      const home = clamp((count - i) % 2 ? -2.4 : 0.4, this.room(d)[0], this.room(d)[1]);
      // Each one pulls away like the player's vehicle, a little less the further back it starts.
      const pace = (0.92 - 0.06 * i) * skill * like.grip;
      const pull = like.pull * (1 - 0.05 * i) * (0.8 + 0.025 * Math.min(8, job.level));
      const top = Math.min(TOP, like.top * (1 - 0.02 * i));
      this.racers.push({
        name: NAMES[k]!, model: MODELS[(seed + i) % MODELS.length]!, colour: PAINTS[(seed + i * 3) % PAINTS.length]!,
        d, v: 0, l: home, want: home, home, ls: 0, back: false, pace, pull, top, done: null,
        accel: 0, braking: false, spin: 0, bend: 0, x: 0, y: 0, z: 0, yaw: 0, grade: 0, ox: 0, oz: 0, oyaw: 0, pvx: 0, pvz: 0, pw: 0, stunned: 0, shove,
      });
    }
    for (const r of this.racers) this.pose(r, 0);
    this.place = count + 1;
  }

  private at(list: Float32Array, d: number): number {
    const k = clamp(d / STEP, 0, list.length - 1);
    const i = Math.min(list.length - 2, Math.floor(k));
    return list[i]! + (list[i + 1]! - list[i]!) * (k - i);
  }
  /** Room to the right and to the left of the line, m. */
  private room(d: number, ahead = 0): [number, number] {
    return [Math.max(this.at(this.lo, d), this.at(this.lo, d + ahead)), Math.min(this.at(this.hi, d), this.at(this.hi, d + ahead))];
  }
  /** Fastest speed for the place `d`, m/s. */
  limit(d: number): number {
    return this.at(this.cap, d);
  }
  /** One frame of the race. Before the start (`go` false) everybody waits. */
  step(dt: number, me: Me, go = true): void {
    const { line, racers } = this;
    const near = line.near(me.x, me.z, this.me.d - 10, this.me.d + 70);
    if (near.off < 30) {
      const q = this.spot(near.d);
      Object.assign(this.me, { d: near.d, l: (me.x - q.x) * Math.cos(q.yaw) - (me.z - q.z) * Math.sin(q.yaw), v: me.forwardSpeed });
    }
    if (!go) return;
    this.time += dt;
    const all = [...racers, this.me];
    for (const r of racers) {
      const before = r.v;
      // Whoever is in the way: go round early, wait behind, or back up to get round.
      const look = 6 + r.v * 1.6;
      const [lo, hi] = this.room(r.d, 25);
      const clear = (l: number, but: unknown): boolean => l >= lo && l <= hi && all.every((q) => q === r || q === but || Math.abs(q.d - r.d) > LONG + 2 || Math.abs(q.l - l) > WIDE);
      let hold = Infinity;
      let gap = Infinity;
      let behind = false;
      let waits = false;
      for (const o of all) {
        if (o === r) continue;
        const ahead = o.d - r.d - LONG;
        const beside = Math.abs(o.l - r.l) < WIDE;
        if (ahead < 0 && ahead > -2 * LONG - 1.5 && beside) behind = behind || ahead < -LONG;
        // Side by side and too close: give room.
        if (ahead < 0.5 && ahead > -2 * LONG - 0.5 && beside && Math.abs(r.want - o.l) < WIDE) {
          const to = r.l >= o.l ? o.l + WIDE + 0.15 : o.l - WIDE - 0.15;
          if (to >= lo && to <= hi) r.want = to;
        }
        if (ahead < -LONG * 0.4 || ahead > look || !beside) continue;
        if (Math.abs(r.want - o.l) < WIDE) {
          const sides = r.l >= o.l ? [o.l + WIDE + 0.15, o.l - WIDE - 0.15] : [o.l - WIDE - 0.15, o.l + WIDE + 0.15];
          const to = sides.find((l) => clear(l, o));
          if (to !== undefined) r.want = to;
        }
        if (ahead > 3 + r.v * 0.9) continue;
        hold = Math.min(hold, Math.max(0, o.v + (ahead - 1.5) * 1.2));
        gap = Math.min(gap, ahead);
        waits = waits || Math.abs(r.want - o.l) >= WIDE;
      }
      // Too close behind a car that stands, with a way round it: back up first.
      if (hold < 0.3 && r.v < 0.3 && gap < 2.5 && waits) r.back = true;
      if (gap > 5.5 || behind || r.d < 2) r.back = false;
      // Back to its own line once nobody is on it.
      if (hold === Infinity && r.want !== r.home && all.every((o) => o === r || o.d - r.d > look + LONG || o.d - r.d < -LONG - 3 || Math.abs(o.l - r.home) > WIDE)) r.want = r.home;
      const [least, most0] = this.room(r.d, 6 + r.v * 1.1);
      r.want = clamp(r.want, least, most0);
      const aim = clamp((r.want - r.l) * 2.2, -SIDE, SIDE) * Math.min(1, Math.abs(r.v) / 2.5);
      r.ls += clamp(aim - r.ls, -5 * dt, 5 * dt);
      const side = r.ls * dt;
      r.l += side;

      r.stunned = Math.max(0, r.stunned - dt);
      if (r.back) r.v = Math.max(-1.8, r.v - 3 * dt);
      else if (r.done !== null) {
        // Over the line: roll out and stop before the course ends.
        const left = Math.max(1, line.length - r.d - 3);
        r.v = Math.max(0, r.v - Math.max(4, (r.v * r.v) / (2 * left)) * dt);
      } else {
        const most = Math.min(r.pace * this.limit(r.d), hold);
        const pull = r.stunned > 0 ? 0 : r.pull * (1 - r.v / r.top);
        r.v = r.v > most ? Math.max(most, r.v - BRAKE * 1.3 * dt) : Math.min(most, r.v + pull * dt);
      }
      r.accel = (r.v - before) / dt;
      r.braking = r.accel < -1.2;
      r.d = clamp(r.d + r.v * dt, 0, line.length - 1);
      r.spin += (r.v * dt) / 0.33;
      if (r.done === null && r.d >= this.finish) r.done = this.time;

      if (r.pvx || r.pvz || r.pw) {
        r.ox += r.pvx * dt;
        r.oz += r.pvz * dt;
        r.oyaw += r.pw * dt;
        const v = Math.hypot(r.pvx, r.pvz);
        const f = v > 0 ? Math.max(0, v - 7.5 * dt) / v : 0;
        r.pvx *= f;
        r.pvz *= f;
        r.pw *= Math.exp(-dt * (v < 1 ? 7 : 2.2));
        if (Math.abs(r.pw) < 0.01 && f === 0) r.pw = 0;
      } else if (r.ox || r.oz || r.oyaw) {
        const f = Math.exp(-Math.max(r.v, 2) * dt * 0.22);
        r.ox *= f;
        r.oz *= f;
        r.oyaw = wrap(r.oyaw) * f;
        if (Math.hypot(r.ox, r.oz) < 0.01) r.ox = r.oz = r.oyaw = 0;
      }
      this.pose(r, Math.atan2(r.ls, Math.max(Math.abs(r.v), 2.5)) * (r.v < 0 ? -1 : 1));
    }
    this.place = 1 + racers.filter((r) => r.done !== null || (this.me.d < this.finish && r.d > this.me.d)).length;
  }

  /** A place on the line with the direction of the line around it, not of one short piece. */
  private spot(d: number): { x: number; y: number; z: number; yaw: number; grade: number } {
    const [a, b, c] = [this.line.at(Math.max(0, d - 2.5)), this.line.at(d), this.line.at(Math.min(this.line.length, d + 2.5))];
    return { x: b.x, y: b.y, z: b.z, yaw: Math.atan2(c.x - a.x, c.z - a.z), grade: (c.y - a.y) / Math.max(0.1, Math.hypot(c.x - a.x, c.z - a.z)) };
  }
  private pose(r: Racer, drift: number): void {
    const q = this.spot(r.d);
    const turn = wrap(this.spot(r.d + 3).yaw - q.yaw);
    r.bend += (clamp(turn * 2.2, -0.5, 0.5) - r.bend) * 0.2;
    r.x = q.x + Math.cos(q.yaw) * r.l + r.ox;
    r.z = q.z - Math.sin(q.yaw) * r.l + r.oz;
    r.y = q.y;
    r.grade = q.grade;
    r.yaw = q.yaw + drift + r.oyaw;
  }

  /** Names in the order of the race, the player as `you`. */
  order(you: string): string[] {
    const ahead = (r: Racer): number => (r.done !== null ? 1e6 - r.done : r.d);
    const list = [...this.racers].sort((a, b) => ahead(b) - ahead(a)).map((r) => r.name);
    list.splice(this.place - 1, 0, you);
    return list;
  }

  /** Everything that changes, for a step back in time. */
  save(): unknown {
    return { racers: this.racers.map((r) => ({ ...r })), me: { ...this.me }, place: this.place, time: this.time };
  }
  load(from: unknown): void {
    const s = from as { racers: Racer[]; me: Field['me']; place: number; time: number };
    this.racers.forEach((r, i) => Object.assign(r, s.racers[i]));
    for (const r of this.racers) this.pose(r, 0);
    Object.assign(this.me, s.me);
    this.place = s.place;
    this.time = s.time;
  }
}
