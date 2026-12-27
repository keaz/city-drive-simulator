import type { Sound } from '../ui/audio.ts';
import { COLOURS, stars } from '../ui/icons.ts';
import { JobPanel, type Task } from '../ui/jobPanel.ts';
import type { Traffic } from '../traffic/traffic.ts';
import { CarPhysics } from '../vehicle/physics.ts';
import type { Vehicle } from '../vehicle/vehicles.ts';
import { type Done, type Feat, Feats, fitFeat, KINDS, TONES, UNITS } from './feats.ts';
import { Field, type Like } from './field.ts';
import type { Ghost } from './ghost.ts';
import type { Markers, Scene } from './markers.ts';
import { clock, fitJob, type Job, thousands } from './plan.ts';
import type { Progress } from './progress.ts';
import { type Net, spot, type Spot, type Track } from './route.ts';
import { inBay, inRing, type Note, nth, Run } from './run.ts';
import { Skills } from './skills.ts';

/** A dot on the map. `pin` keeps it at the edge when it is too far away. */
export interface Mark {
  x: number;
  z: number;
  colour: string;
  /** All stars are won, or the vehicle is too long: drawn as an empty ring. */
  done: boolean;
  pin: boolean;
}

interface Parts {
  list: readonly Job[];
  feats: readonly Feat[];
  /** Is the braking line wanted? */
  line: () => boolean;
  net: Net;
  progress: Progress;
  markers: Markers;
  ghost: Ghost;
  panel: JobPanel;
  sound: Sound;
  car: CarPhysics;
  traffic: Traffic;
  /** Puts the car in a lane and cuts the picture. */
  place: (s: Spot) => void;
}

/** Seconds the car must stand in a ring before the job starts. */
const WAIT = 0.6;
/** Rings can be seen from this far away, m. */
const SIGHT = 420;

/** Connects the rules of the jobs with the car, the traffic, the sound and the screen. */
export class Jobs {
  /** All jobs, with the times and the pay for the present vehicle. */
  list: readonly Job[];
  readonly net: Net;
  private readonly p: Parts;
  private readonly skills = new Skills();
  private readonly feats: Feats;
  /** When the driver was last told about each feat ahead, and whether the panel shows a zone. */
  private readonly told = new Map<string, number>();
  private zone = false;
  private readonly scene: Scene = { rings: [], gates: [], bay: null, way: null };
  /** The job that runs, or is about to. */
  run: Run | null = null;
  /** The other racers of a race. They roll out after its end. */
  field: Field | null = null;
  /** What the other racers drive: something like the present vehicle. */
  private like: Like | undefined;
  /** The player's place in the frame before. */
  private passed = Infinity;
  /** Seconds until the start. */
  private count = 0;
  private waited = 0;
  /** After a job the car has to leave the rings before the next one can start. */
  private armed = true;
  /** A finished job whose card is still open, and for how long. */
  private over: { job: Job; time: number } | null = null;
  /** A job the player wants to drive to. */
  private goal: Job | null = null;
  private track: Track | null = null;
  private along = 0;
  private astray = 0;
  /** The way on the road is the whole course of the race, from its start. */
  private course = false;
  onTraffic: () => void = () => undefined;

  constructor(parts: Parts) {
    this.p = parts;
    this.list = parts.list;
    this.feats = new Feats(parts.feats);
    this.net = parts.net;
    parts.panel.onAgain = () => this.again();
    parts.panel.onNext = () => this.next();
    parts.progress.onChange = () => this.purse();
    this.purse();
  }
  /** Another vehicle: every job is made to fit it, and the way to the chosen one stays. */
  fit(v: Vehicle): void {
    const { goal } = this;
    this.list = this.p.list.map((j) => fitJob(j, v));
    this.feats.list = this.p.feats.map((f) => fitFeat(f, v));
    this.feats.reset();
    this.goal = this.list.find((j) => j.fits && j.id === goal?.id) ?? null;
    // What the vehicle does at full throttle says how the other racers pull away.
    const probe = new CarPhysics(v.spec);
    for (let i = 0; i < 360; i++) probe.update(1 / 60, { throttle: 1, brake: 0, steer: 0, handbrake: false });
    const top = Math.max(probe.speed * 1.15, (v.top / 3.6) * 0.92);
    this.like = { top, pull: (-top / 6) * Math.log(1 - probe.speed / top), grip: Math.min(1, v.top / 310) ** 0.25 };
    this.skills.clean = v.clean;
    this.skills.fast = Math.min(100, v.top * 0.62) / 3.6;
    this.skills.reset(this.p.car.odometer);
    this.track = null;
    this.waited = 0;
    this.dismiss();
  }
  private purse(): void {
    const { coins, level, stars, missing } = this.p.progress;
    this.p.panel.setPurse(coins, level, stars, missing);
  }

  private pay(list: readonly ({ coins: number; text: string } | null)[]): void {
    const { progress, panel, sound } = this.p;
    for (const e of list) {
      if (!e) continue;
      progress.earn(e.coins);
      panel.tip(e.text, e.coins);
      if (e.coins) sound.play('coin');
    }
  }

  /** The brakes are held until the countdown is over. */
  get held(): boolean {
    return this.count > 0;
  }
  /** The job that "Again" would start. */
  get last(): Job | null {
    return this.run?.job ?? this.over?.job ?? null;
  }
  /** Is the card of a finished job open? */
  get ended(): boolean {
    return !!this.over;
  }
  get wanted(): Job | null {
    return this.goal;
  }

  // --- Start and end.
  private begin(job: Job, place: boolean): void {
    const { car, traffic, panel, ghost } = this.p;
    const counts = job.kind === 'race' || job.kind === 'drift';
    this.over = this.goal = null;
    this.waited = 0;
    this.pay([this.skills.bank()]);
    this.skills.reset(car.odometer);
    this.passed = Infinity;
    this.feats.reset();
    this.zone = false;
    this.run = new Run(job);
    this.track = null;
    car.tune.loose = job.kind === 'drift' ? 1 : 0;
    this.onTraffic();
    if (place || counts) {
      this.p.place(job.start);
      traffic.clearNear(job.start.x, job.start.z, 26);
    }
    if (job.kind === 'parking') traffic.tidy(job.bay.x, job.bay.z, 24);
    if (job.kind === 'race') {
      ghost.begin(job.key, job.start.y);
      traffic.clear();
      this.field = new Field(this.net, job, this.like);
      traffic.invite(this.field.racers);
    }
    panel.close();
    this.count = counts ? 3 : 0;
    if (!counts) this.p.sound.play('go');
  }
  /** Once more from the start, during a job or after it. */
  again(): void {
    if (this.last) this.begin(this.last, true);
  }
  /** Back to free drive. */
  leave(): void {
    this.stop();
    this.dismiss();
  }
  private stop(): void {
    this.run = null;
    this.field = null;
    this.p.traffic.invite([]);
    this.count = 0;
    this.armed = false;
    this.track = null;
    this.p.car.tune.loose = 0;
    this.p.ghost.hide();
    this.p.panel.setCount('');
    this.p.panel.setTask(null);
    this.pay([this.skills.bank()]);
    this.skills.reset(this.p.car.odometer);
    this.onTraffic();
  }
  private dismiss(): void {
    this.over = null;
    this.p.panel.close();
  }
  /** Shows the way to the ring of a job; the same job once more ends it. */
  guide(job: Job | null): void {
    this.goal = job === this.goal ? null : job;
    this.track = null;
  }

  /** The nearest job with stars left to win, new ones first; with a job already chosen, the one after it. */
  private other(): Job | null {
    const { car, progress } = this.p;
    const far = (j: Job): number => Math.hypot(j.start.x - car.x, j.start.z - car.z) + (progress.starsOf(j.id) ? 5000 : 0);
    const open = this.list.filter((j) => j.fits && progress.open(j) && progress.starsOf(j.id) < 3 && j !== this.last).sort((a, b) => far(a) - far(b));
    return open[(this.goal ? open.indexOf(this.goal) + 1 : 0) % open.length] ?? null;
  }
  /** Shows the way to another job. */
  next(): void {
    if (this.run) return;
    const job = this.other();
    this.dismiss();
    if (!job) return;
    if (job !== this.goal) this.guide(job);
    this.p.panel.tip(`To ${job.name}`);
  }

  private finish(run: Run): void {
    const { progress, panel, sound, ghost } = this.p;
    const { job } = run;
    const r = run.result!;
    const { level: before } = progress;
    const first = !progress.best(job.key);
    const reward = progress.finish(job, r);
    if (job.kind === 'race' && reward.record) ghost.keep();
    const { field } = this;
    const order = field && r.ok ? field.order('You') : [];
    this.stop();
    if (field && r.ok) {
      this.field = field;
      this.p.traffic.invite(field.racers);
    }
    this.over = { job, time: 0 };
    panel.end(job, r, { ...reward, record: reward.record && !first }, this.list.filter((j) => j.level > before && j.level <= progress.level).length, !!this.other(), order);
    sound.play(reward.level ? 'level' : r.ok ? 'win' : 'fail');
  }

  /** The vehicle broke a fence, a sign or a bale. */
  smash(): void {
    if (!this.run || this.run.job.kind === 'race') this.skills.add('Smash', 40);
  }
  crash(v: number): void {
    if (!this.run || this.run.job.kind === 'race') {
      if (this.skills.open) this.p.panel.tip('Crash: skill chain lost');
      this.skills.crash(this.p.car.odometer);
    }
    if (this.run && !this.held) this.note(this.run.crash(v));
  }
  private note(notes: readonly Note[]): void {
    const { run, p } = this;
    for (const n of notes) {
      if (n === 'gate' || n === 'drop') p.sound.play(n);
      if (n === 'drop' && !run?.result) p.panel.tip('Delivered');
      if (n === 'chain') p.sound.play('gate');
      if (n === 'lost') p.panel.tip('Crash: half of the slide lost');
      if (n === 'hurt') p.panel.tip(run?.job.kind === 'delivery' ? 'The goods got damaged' : 'You touched something');
      if (n === 'drop' || n === 'gate') this.astray = 0;
      if (n === 'drop') this.track = null;
    }
    if (run?.result) this.finish(run);
  }

  /** One frame of driving. */
  update(dt: number, time: number): void {
    const { car, panel, sound, ghost, traffic } = this.p;
    const { run } = this;
    if (run && this.count > 0) {
      const old = Math.ceil(this.count);
      if (this.count === 3) sound.play('count');
      this.count -= dt;
      const now = Math.ceil(this.count);
      if (this.count <= 0) sound.play('go');
      else if (now < old) sound.play('count');
      panel.setCount(now > 0 ? String(now) : '');
      this.field?.step(dt, car, false);
      panel.setTask(run.job, this.task(run));
    } else if (run) {
      const { field } = this;
      if (field) {
        field.step(dt, car);
        run.place = [field.place, field.racers.length + 1];
        if (field.place < this.passed && this.passed !== Infinity) this.skills.add('Overtake', 150);
        this.passed = field.place;
        this.pay(this.skills.step(dt, car, traffic.positions(), run.job.start.piece, time, false, false));
      }
      this.note(run.step(dt, car));
      if (this.run) {
        if (run.job.kind === 'race') ghost.step(run.time, car);
        panel.setTask(run.job, this.task(run));
      }
    } else this.free(dt, time);
    panel.setChain(!this.run || (this.run.job.kind === 'race' && !this.held) ? this.skills.chain : null);
    this.lead(dt);
    this.show(time);
  }

  private free(dt: number, time: number): void {
    const { car, panel, progress, traffic } = this.p;
    if (this.over && (this.over.time += dt) > 9 && car.speed > 3) this.dismiss();
    // The racers roll out, and leave once nobody looks.
    if (this.field) {
      this.field.step(dt, car);
      if (!this.over && this.field.racers.every((r) => Math.hypot(r.x - car.x, r.z - car.z) > 120 || r.v < 0.1)) {
        this.field = null;
        traffic.invite([]);
      }
    }
    let best = Infinity;
    let near: Job | null = null;
    for (const j of this.list) {
      const d = Math.hypot(j.start.x - car.x, j.start.z - car.z);
      if (d < best && progress.open(j)) [best, near] = [d, j];
    }
    const inside = near !== null && inRing(car, near.start);
    if (!inside) this.armed = true;
    if (near && this.armed && (inside || (!this.over && best < 24 && car.speed < 10))) {
      this.over = null;
      this.waited = inside && near.fits && car.speed < 0.8 ? this.waited + dt : 0;
      panel.offer(near, progress.starsOf(near.id), progress.best(near.key), inside, this.waited / WAIT);
      if (this.waited >= WAIT) {
        this.begin(near, false);
        return;
      }
    } else {
      this.waited = 0;
      if (!this.over) panel.close();
    }
    if (this.goal && inside && near === this.goal) this.goal = null;

    const here = this.net.locate(car.x, car.z, car.yaw, car.level).piece;
    this.pay(this.skills.step(dt, car, traffic.positions(), here, time, traffic.siren));

    // --- Feats on the open road.
    for (const d of this.feats.step(dt, car)) this.feat(d);
    const z = this.feats.inside;
    car.tune.loose = z?.feat.kind === 'slide' ? 1 : 0;
    if (z) {
      const next = z.feat.goals.find((g) => z.value < g);
      panel.setTask({ kind: z.feat.kind === 'slide' ? 'drift' : 'race', name: z.feat.name }, { line: next ? `Next star at ${thousands(next)}` : 'All stars reached', main: thousands(Math.round(z.value)), side: UNITS[z.feat.kind], hot: false });
    } else if (this.zone) panel.setTask(null);
    this.zone = !!z;
    for (const f of this.feats.list) {
      const g = f.start;
      const [dx, dz] = [g.x - car.x, g.z - car.z];
      const d = Math.hypot(dx, dz);
      if (!f.fits || z || d > 190 || d < 60 || car.speed < 5 || time - (this.told.get(f.id) ?? -99) < 25) continue;
      if ((dx * car.vx + dz * car.vz) / (d * car.speed) < 0.9 || Math.sin(g.yaw) * car.vx + Math.cos(g.yaw) * car.vz < 0.7 * car.speed) continue;
      this.told.set(f.id, time);
      const have = progress.starsOf(f.id);
      panel.tip(`${KINDS[f.kind]} ahead${have < 3 ? `: ${thousands(f.goals[have]!)} ${UNITS[f.kind]} for ${have ? 'the next' : 'a'} star` : ''}`);
    }
  }
  private feat(d: Done): void {
    const { progress, panel, sound } = this.p;
    const f = d.feat;
    if (d.value === null) {
      panel.tip(`${f.name}: not finished`);
      return;
    }
    const got = progress.feat(f.id, d.stars, d.value);
    panel.tip(`${f.name}: ${thousands(d.value)} ${UNITS[f.kind]} ${stars(d.stars)}${got.record ? ' <em>New best</em>' : ''}`, got.coins);
    if (got.level) panel.tip(`Level ${String(got.level)}`);
    sound.play(got.level ? 'level' : got.coins ? 'win' : 'gate');
  }

  private task(run: Run): Task {
    const j = run.job;
    const { car } = this.p;
    const time = run.left < 10 ? run.left.toFixed(1) : clock(Math.ceil(run.left));
    const hot = run.left < 10;
    if (j.kind === 'delivery') {
      const d = j.drops[run.next];
      const left = this.track ? this.track.length - this.along : 0;
      const many = j.drops.length > 1 ? `Stop ${String(run.next + 1)} of ${String(j.drops.length)}: ` : 'To ';
      return { line: d ? `${many}${d.shop}, ${String(Math.max(0, Math.round(left / 10) * 10))} m` : '', main: time, side: `Goods <b>${String(Math.round(run.whole * 100))}%</b>`, hot: hot || run.whole < 0.5 };
    }
    if (j.kind === 'race') {
      const [place, of] = run.place ?? [(this.field?.racers.length ?? 0) + 1, (this.field?.racers.length ?? 0) + 1];
      return { line: `${clock(run.time)}.${String(Math.floor((run.time * 10) % 10))} of ${clock(j.limit)}`, main: `${nth(place)}<small>/${String(of)}</small>`, side: `Gate <b>${String(run.next)}/${String(j.gates.length)}</b>`, hot };
    }
    if (j.kind === 'drift') {
      const next = j.scores.find((v) => run.score < v);
      return { line: next ? `Next star at ${thousands(next)}` : 'All stars reached', main: thousands(run.score + run.slide.open), side: `${run.slide.chain > 1 ? `<b>×${String(run.slide.chain)}</b> ` : ''}${time} s`, hot };
    }
    return { line: inBay(car, j.bay) ? 'Stand still' : 'Into the marked bay', main: time, side: run.touches ? `Touched <b>${String(run.touches)}×</b>` : 'No touch', hot };
  }

  // --- The way.
  private aim(): Spot | null {
    const { run } = this;
    if (!run) return this.goal?.start ?? null;
    const j = run.job;
    if (j.kind === 'delivery') return j.drops[run.next]?.spot ?? null;
    if (j.kind === 'race') {
      const g = j.gates[run.next];
      return g ? this.net.locate(g.x, g.z, g.yaw, g.y) : null;
    }
    return null;
  }
  private lead(dt: number): void {
    const { car } = this.p;
    const to = this.aim();
    if (!to) {
      this.track = null;
      return;
    }
    const j = this.run?.job;
    if (this.track) {
      const { d, off } = this.track.near(car.x, car.z, this.along - 6, this.along + 45);
      if (off < 11) this.along = Math.max(d, this.along - 2);
      this.astray = off > 11 ? this.astray + dt : 0;
      if (this.astray < 0.8) return;
    }
    const from = this.net.locate(car.x, car.z, car.yaw, car.level);
    // A race shows its whole course, unless the car has left it.
    this.course = j?.kind === 'race' && this.astray === 0;
    this.track = this.course && j?.kind === 'race' ? this.net.track(j.way, j.start, spot(j.way.at(-1)!, Math.min(j.way.at(-1)!.len, j.start.s + 8))) : this.net.lead(from, to);
    this.along = this.astray = 0;
  }

  // --- What can be seen.
  private show(time: number): void {
    const { car, progress, markers } = this.p;
    const { run, scene } = this;
    scene.rings = [];
    scene.gates = [];
    scene.bay = null;
    if (!run)
      for (const j of this.list) {
        const d = Math.hypot(j.start.x - car.x, j.start.z - car.z);
        if (d > SIGHT || !progress.open(j)) continue;
        const dim = !j.fits || (progress.starsOf(j.id) === 3 && j !== this.goal);
        scene.rings.push({ ...j.start, kind: j.kind, strength: (dim ? 0.45 : 1) * Math.min(1, (SIGHT - d) / 80), fill: inRing(car, j.start) ? this.waited / WAIT : 0 });
      }
    if (!run)
      for (const f of this.feats.list) {
        const inside = this.feats.inside?.feat === f;
        for (const g of inside ? [f.end!] : [f.start]) {
          const d = Math.hypot(g.x - car.x, g.z - car.z);
          if (d < SIGHT) scene.gates.push({ gate: g, strength: (!f.fits || progress.starsOf(f.id) === 3 ? 0.5 : 1) * Math.min(1, (SIGHT - d) / 80), last: inside, tone: TONES[f.kind] });
        }
      }
    else if (run.job.kind === 'delivery') {
      const d = run.job.drops[run.next]?.spot;
      if (d) scene.rings.push({ ...d, kind: 'delivery', strength: 1, fill: 0 });
    } else if (run.job.kind === 'race') {
      const g = run.job.gates;
      for (const i of [run.next, run.next + 1]) if (g[i]) scene.gates.push({ gate: g[i], strength: i === run.next ? 1 : 0.35, last: i === g.length - 1 });
    } else if (run.job.kind === 'parking') scene.bay = { ...run.job.bay, good: inBay(car, run.job.bay) };
    const kind = run?.job.kind ?? this.goal?.kind;
    scene.way = this.track && kind ? { track: this.track, from: this.along, to: this.track.length - 5, kind } : null;
    // The braking line: amber and red where the car is too fast for what comes, measured by the best racer.
    const { field } = this;
    if (scene.way && run && field && this.course && this.p.line()) {
      const v = car.speed;
      scene.way.heat = (d) => (v / (field.guide * field.limit(d)) - 0.96) / 0.16;
    }
    markers.draw(scene, time, car);
  }

  /** What a step back in time must bring back, apart from the vehicle. */
  save(): unknown {
    return { run: this.run, state: this.run?.save(), field: this.field, racers: this.field?.save(), along: this.along };
  }
  /** Can the game go back to this moment? Not into another job, and not out of a finished one. */
  same(from: unknown): boolean {
    return (from as { run: Run | null }).run === this.run && !this.held;
  }
  load(from: unknown): void {
    const s = from as { run: Run | null; state: unknown; field: Field | null; racers: unknown; along: number };
    const { run } = this;
    run?.load(s.state);
    if (this.field && s.field === this.field) this.field.load(s.racers);
    if (run?.job.kind === 'race') this.p.ghost.cut(run.time);
    this.skills.reset(this.p.car.odometer);
    this.feats.reset();
    this.along = s.along;
    this.astray = 0;
    this.passed = Infinity;
  }

  /** For the map. */
  marks(): { marks: Mark[]; way: { points: Track['points']; from: number; colour: string } | null } {
    const { run, track } = this;
    const marks: Mark[] = [];
    if (run) {
      const at = run.target;
      if (at) marks.push({ x: at.x, z: at.z, colour: COLOURS[run.job.kind], done: false, pin: true });
    } else
      for (const j of this.list)
        if (this.p.progress.open(j)) marks.push({ x: j.start.x, z: j.start.z, colour: COLOURS[j.kind], done: !j.fits || this.p.progress.starsOf(j.id) === 3, pin: j === this.goal });
    if (!run) for (const f of this.feats.list) marks.push({ x: f.start.x, z: f.start.z, colour: TONES[f.kind], done: !f.fits || this.p.progress.starsOf(f.id) === 3, pin: false });
    const kind = run?.job.kind ?? this.goal?.kind;
    return { marks, way: track && kind ? { points: track.points, from: this.along, colour: COLOURS[kind] } : null };
  }
}
