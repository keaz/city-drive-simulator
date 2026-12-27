import { Texture } from 'three';
import { Plan } from '../src/core/bake.ts';
import { planFar } from '../src/jobs/far.ts';
import { planJobs, type Job, type Parking } from '../src/jobs/plan.ts';
import { Net, spot, type Spot, type Track, turn } from '../src/jobs/route.ts';
import { Run } from '../src/jobs/run.ts';
import { CarPhysics } from '../src/vehicle/physics.ts';
import { type Vehicle, VEHICLES } from '../src/vehicle/vehicles.ts';
import { buildBuildings } from '../src/world/buildings.ts';
import { boxPoints, ColliderMap, outline, overlap } from '../src/world/colliders.ts';
import { buildStreet, type Street } from '../src/world/furniture.ts';
import { at, type Piece } from '../src/world/lanes.ts';
import { layOut, type Things } from '../src/world/lots.ts';
import { Outer } from '../src/world/outer.ts';
import { buildOutskirts } from '../src/world/outskirts.ts';
import { groundMaterials } from '../src/world/roads.ts';
import { BAYS, buildLayout } from '../src/world/layout.ts';

/** The real city without its pictures: a drawing board that ignores everything. */
const board = new Proxy({} as Record<string | symbol, unknown>, {
  get: (t, k) => (k in t ? t[k] : k === 'measureText' ? () => ({ width: 100 }) : k === 'getImageData' ? (_x: number, _y: number, w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }) : () => ({ addColorStop: () => undefined })),
});
Object.assign(globalThis, { document: { createElement: () => ({ width: 1, height: 1, getContext: () => board }) } });

export async function city(): Promise<{ net: Net; street: Street; colliders: ColliderMap; jobs: Job[]; home: Spot }> {
  const picture = new Texture();
  const photo = { c: picture, n: picture };
  const layout = buildLayout();
  const colliders = new ColliderMap();
  const plan = new Plan();
  const pause = async (): Promise<void> => undefined;
  const { shops } = await buildBuildings(layout, photo, picture, photo, colliders, plan, pause);
  const street = await buildStreet(layout, colliders, plan, photo, shops, pause);
  const net = new Net(street.pieces);
  const first = net.between([0, 0], [0, 1]);
  const home = spot(first, first.len * 0.55);
  return { net, street, colliders, jobs: planJobs(net, shops, street.bays, street.parking, home), home };
}

/** The whole city with everything outside the centre. */
export async function bigCity(): Promise<{ net: Net; outer: Outer; things: Things; colliders: ColliderMap; parking: Street['parking']; old: Job[]; far: Job[]; home: Spot }> {
  const picture = new Texture();
  const photo = { c: picture, n: picture };
  const layout = buildLayout();
  const colliders = new ColliderMap();
  const plan = new Plan();
  const pause = async (): Promise<void> => undefined;
  const outer = new Outer(layout);
  const things = layOut(outer);
  const ground = { land: photo, asphalt: photo, paving: photo, grass: photo, photos: photo };
  const { shops } = await buildBuildings(layout, photo, picture, photo, colliders, plan, pause, outer.open);
  const out = await buildOutskirts(outer, things, groundMaterials(ground), ground, photo, picture, photo, colliders, plan, pause);
  const { pieces, bays, parking } = await buildStreet(layout, colliders, plan, photo, shops, pause, things);
  const inner = new Net(pieces);
  const first = inner.between([0, 0], [0, 1]);
  const home = spot(first, first.len * 0.55);
  const old = planJobs(inner, shops, bays.filter((b) => !b.piece.path), parking, home);
  const net = new Net([...pieces, ...outer.pieces]);
  return { net, outer, things, colliders, parking, old, far: planFar(net, out.shops, things.lots, bays.filter((b) => b.piece.path), parking, old), home };
}

/** A simple driver: follows the line, slows down for corners and stops where the job wants it. Returns the finished run. */
export function drive(net: Net, job: Job, o: { top: number; left: number; right: number; brake: number }, v: Vehicle = VEHICLES[0]!, outer?: Outer, each?: (car: CarPhysics, run: Run) => void): Run {
  const car = new CarPhysics(v.spec);
  if (outer) stand(car, outer);
  car.reset(job.start.x, job.start.z, job.start.yaw, job.start.y);
  const run = new Run(job);
  const legs: { track: Track; corners: { d: number; v: number }[] }[] = [];
  const add = (way: readonly Piece[], from: Spot, to: Spot): void => {
    const track = net.track(way, from, to);
    const corners: { d: number; v: number }[] = [];
    let d = -from.s;
    way.forEach((p, i) => {
      const q = way[i + 1];
      if (!q) return;
      const k = turn(p, q);
      const e = at(p, p.len, 0);
      const end = track.near(e.x, e.z, d, d + p.len + 40).d;
      if (k !== 'ahead') corners.push({ d: end - 1, v: k === 'left' ? o.left : o.right });
      d = end;
    });
    // Bends in the streets themselves: as fast as the corners allow, for their radius.
    const hold = o.left ** 2 / 8;
    if (outer)
      for (let s = 8; s < track.length - 8; s += 5) {
        const [a, b, c] = [track.at(s - 8), track.at(s), track.at(s + 8)];
        const bend = Math.abs(Math.sin(Math.atan2(c.x - b.x, c.z - b.z) - Math.atan2(b.x - a.x, b.z - a.z))) / 8;
        if (bend > 0.004) corners.push({ d: s, v: Math.max(4, Math.sqrt(hold / bend)) });
      }
    legs.push({ track, corners });
  };
  if (job.kind === 'delivery') job.drops.reduce((a, b) => (add(net.way(a, b.spot), a, b.spot), b.spot), job.start);
  else if (job.kind === 'race') add(job.way, job.start, spot(job.way.at(-1)!, job.way.at(-1)!.len));
  let leg = 0;
  let d = 0;
  for (let i = 0; i < 60 * 600 && !run.result; i++) {
    const { track, corners } = legs[leg]!;
    d = track.near(car.x, car.z, d - 4, d + 12).d;
    const aim = track.at(d + 3 + car.speed * 0.42);
    const turnTo = Math.atan2(aim.x - car.x, aim.z - car.z) - car.yaw;
    let want = o.top;
    for (const c of corners) if (c.d > d - 9) want = Math.min(want, Math.sqrt(c.v ** 2 + 2 * o.brake * Math.max(0, c.d - d)));
    if (job.kind === 'delivery') want = Math.min(want, Math.sqrt(2 * 3 * Math.max(0, track.length - d - 0.4)));
    const over = car.speed - want;
    const stop = want < 0.5;
    const steer = Math.max(-1, Math.min(1, Math.sin(turnTo) * 2.6));
    car.update(1 / 60, { throttle: stop ? 0 : Math.max(0, Math.min(1, -over * 0.6)), brake: stop ? 0 : Math.max(0, Math.min(1, over * 0.5)), steer, handbrake: stop });
    each?.(car, run);
    if (run.step(1 / 60, car).includes('drop')) {
      leg++;
      d = 0;
    }
  }
  return run;
}

/** Gives a car the ground of the big city. */
export function stand(car: CarPhysics, outer: Outer): void {
  car.road = (x, z, y) => outer.footing(x, z, y);
  car.ground = (x, z, y) => {
    const f = outer.footing(x, z, y);
    return f.base + f.kerb;
  };
}

/** Parks like a driving teacher: past the bay and then backwards along an S, or forwards when the bay before it is free. */
export function park(j: Parking, others: readonly { x: number; z: number; yaw: number }[], vehicle: Vehicle = VEHICLES[0]!, outer?: Outer): Run {
  const car = new CarPhysics(vehicle.spec);
  if (outer) stand(car, outer);
  car.reset(j.start.x, j.start.z, j.start.yaw, j.start.y);
  const run = new Run(j);
  const s = Math.sin(j.bay.yaw);
  const c = Math.cos(j.bay.yaw);
  const local = (x: number, z: number): [number, number] => [(x - j.bay.x) * s + (z - j.bay.z) * c, (x - j.bay.x) * c - (z - j.bay.z) * s];
  const near = others.map((o) => ({ at: local(o.x, o.z), box: boxPoints(o.x, o.z, o.yaw, 0.92, 2.3) })).filter(({ at: [u, v] }) => Math.abs(u) < 40 && Math.abs(v) < 9);
  const back = near.some(({ at: [u, v] }) => Math.abs(Math.abs(u) - BAYS.len) < 1 && Math.abs(v) < 1);
  const lane = local(j.start.x, j.start.z)[1];
  const { front, rear, lock, shape } = vehicle.spec;
  // The S is as short as the steering allows.
  const long = back ? Math.PI * Math.sqrt((Math.abs(lane) / 2 / Math.tan(lock)) * (front + rear) * 0.9) : 11;
  // Where the centre of mass has to be, so that the middle of the vehicle is in the middle of the bay, or a little behind it.
  const end = shape.mid + (back ? 0.4 + (shape.long - 2.17) * 0.15 : -0.1);
  /** Sideways place of the rear axle on the S, by how far it is from its end. */
  const line = (u: number): number => (lane * (1 - Math.cos(Math.PI * Math.min(1, Math.max(0, u / long))))) / 2;
  let reverse = false;
  for (let i = 0; i < 60 * 100 && !run.result; i++) {
    const [u, v] = local(car.x - Math.sin(car.yaw) * rear, car.z - Math.cos(car.yaw) * rear);
    if (back && !reverse && u > long - rear - 0.1 && car.speed < 0.3) reverse = true;
    // Aim at a point of the S a little further on and steer along the circle through it.
    const way = reverse ? -1 : 1;
    const from = back ? u + rear + end : -(u + rear + end);
    const ahead = 1 + car.speed * 0.2;
    const goal = back && !reverse ? lane : line(from - ahead);
    const to = [way * ahead, goal - v];
    const turn = car.yaw - j.bay.yaw;
    const side = to[1]! * Math.cos(turn) - to[0]! * Math.sin(turn);
    const steer = Math.max(-1, Math.min(1, Math.atan((2 * side * (front + rear)) / (ahead * ahead + side * side)) / lock));
    const left = back && !reverse ? long - rear - u : from;
    const want = Math.min(back && !reverse ? 9 : 2.2, Math.sqrt(4 * Math.max(0, left)));
    const over = Math.abs(car.forwardSpeed) - want;
    const go = Math.max(0, Math.min(0.6, -over * 0.5));
    const slow = Math.max(0, Math.min(1, over * 0.6));
    const stop = left < 0.05;
    car.update(1 / 60, { throttle: stop ? 0 : reverse ? slow : go, brake: stop ? 0 : reverse ? Math.max(go, 0.11) : slow, steer, handbrake: stop });
    if (near.some(({ box }) => overlap(outline(car, vehicle.spec.shape), box))) run.crash(1);
    run.step(1 / 60, car);
  }
  return run;
}
