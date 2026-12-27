import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Feats, fitFeat, planFeats } from '../src/jobs/feats.ts';
import type { Parking, Race } from '../src/jobs/plan.ts';
import { spot, turn } from '../src/jobs/route.ts';
import { CarPhysics } from '../src/vehicle/physics.ts';
import { VEHICLES } from '../src/vehicle/vehicles.ts';
import { boxPoints, meets, overlap, overlapPost } from '../src/world/colliders.ts';
import { at } from '../src/world/lanes.ts';
import { layOut } from '../src/world/lots.ts';
import { layProps } from '../src/world/props.ts';
import { bigCity, drive, park } from './cityRun.ts';

const { net, outer, colliders, parking, old, far, home } = await bigCity();
const streets = outer.pieces.filter((p) => p.path);

test('every street can be reached, and leads back to the start', () => {
  for (const p of net.pieces) {
    const way = net.way(home, { ...home, piece: p, s: 0 });
    assert.equal(way[0], home.piece, `no way to the street from ${String(p.from.i)} to ${String(p.to.i)}`);
    const back = net.way({ ...home, piece: p, s: 1 }, { ...home, s: 0 });
    assert.equal(back[0], p, `no way back from the street from ${String(p.from.i)} to ${String(p.to.i)}`);
  }
});

test('wheels stand on every lane, no street is too steep and no wall stands on one', () => {
  for (const p of streets)
    for (let s = 1; s < p.len; s += 3)
      for (const left of p.road.lanes) {
        const q = at(p, s, left);
        const where = `street from ${String(p.from.i)} to ${String(p.to.i)} at ${s.toFixed(0)} m`;
        const f = outer.footing(q.x, q.z, q.y + 0.5);
        assert.ok(f.road && Math.abs(f.base - q.y) < 0.15 && f.kerb < 0.03, `${where}: height ${f.base.toFixed(2)} and kerb ${f.kerb.toFixed(2)}, not ${q.y.toFixed(2)}`);
        assert.ok(Math.abs(q.grade) < 0.13, `${where}: climbs ${(q.grade * 100).toFixed(1)}%`);
        const me = boxPoints(q.x, q.z, q.yaw, 0.95, 0.5);
        for (const c of colliders.near(q.x, q.z, 2)) assert.ok(!meets(c, q.y) || !(c.kind === 'poly' ? overlap(me, c.points) : overlapPost(me, c.x, c.z, c.r)), `${where}: something solid at ${q.x.toFixed(0)}, ${q.z.toFixed(0)}`);
      }
});

test('the land stays below the streets', () => {
  for (const { path, road } of outer.strips)
    for (let d = 0; d < path.len; d += 3.1) {
      const q = path.at(d);
      for (const k of [-1, -0.4, 0.3, 0.9]) {
        const w = k * (road.half + road.walk);
        const [x, z] = [q.x + q.fz * w, q.z - q.fx * w];
        if (!outer.inCentre(x, z)) assert.ok(outer.ground(x, z) < q.y - 0.1, `land comes through at ${x.toFixed(0)}, ${z.toFixed(0)}`);
      }
    }
});

test('every district has jobs, and the ones of the centre stay as they were', () => {
  assert.equal(old.length, 26);
  assert.equal(far.length, 20);
  assert.equal(new Set([...old, ...far].map((j) => j.id)).size, 46);
  for (const j of far) {
    const me = boxPoints(j.start.x, j.start.z, j.start.yaw, 1.05, 2.17);
    for (const c of colliders.near(j.start.x, j.start.z, 4)) assert.ok(!meets(c, j.start.y) || !(c.kind === 'poly' ? overlap(me, c.points) : overlapPost(me, c.x, c.z, c.r)), `${j.id} starts in a wall`);
    for (const p of parking) assert.equal(overlap(me, boxPoints(p.x, p.z, p.yaw, 0.92, 2.3)), null, `${j.id} starts in a parked car`);
    for (const o of [...old, ...far]) if (o !== j) assert.ok(Math.hypot(o.start.x - j.start.x, o.start.z - j.start.z) > 30, `${j.id} is next to ${o.id}`);
  }
});

for (const j of far.filter((k) => k.kind === 'delivery'))
  test(`a careful driver finishes ${j.name} in time`, () => {
    const run = drive(net, j, { top: 13, left: 5.5, right: 7, brake: 3 }, undefined, outer);
    assert.equal(run.result?.stars, 3, `${run.result?.text ?? 'never arrived'} after ${run.time.toFixed(0)} of ${String(j.limit)} s`);
  });

for (const j of far.filter((k) => k.kind === 'race'))
  test(`gold in ${j.name} is within reach of a good driver, but not of a slow one`, () => {
    const good = drive(net, j, { top: j.name === 'Ring Road' ? 44 : 28, left: 7.5, right: 9.5, brake: 5.5 }, undefined, outer);
    assert.equal(good.result?.stars, 3, `${good.time.toFixed(1)} s for ${j.goals.join()}, gate ${String(good.next)}`);
    const slow = drive(net, j, { top: 13, left: 5.5, right: 7, brake: 3 }, undefined, outer);
    assert.ok((slow.result?.stars ?? 0) < 3, 'gold at 47 km/h');
  });

test('every bay outside the centre can be reached in time without touching a car', () => {
  for (const j of far.filter((k): k is Parking => k.kind === 'parking')) {
    const run = park(j, parking, undefined, outer);
    assert.equal(run.result?.stars, 3, `${j.id}: ${run.result?.text ?? 'never parked'} after ${run.time.toFixed(1)} of ${String(j.quick)} s, ${String(run.touches)} touches`);
  }
});

test('speed traps and speed zones give a good driver three stars, a slow one fewer, and fit every vehicle', () => {
  const feats = planFeats(net);
  assert.equal(new Set(feats.map((f) => f.piece)).size, feats.length);
  const sports = VEHICLES[0]!;
  for (const f of feats) {
    for (const v of VEHICLES) {
      const fit = fitFeat(f, v);
      assert.equal(fit.fits, f.kind !== 'slide' || !!v.slide);
      if (f.kind !== 'slide') assert.ok(fit.goals[2] <= v.top * 0.9 + 2.5 && fit.goals[0] >= 30, `${f.name} with the ${v.name}: ${fit.goals.join()}`);
    }
    if (f.kind === 'slide') continue;
    const before = net.pieces.filter((p) => p.to.i === f.piece.from.i && p.to.j === f.piece.from.j && p !== f.piece.twin);
    const prev = before.find((p) => turn(p, f.piece) === 'ahead') ?? before[0]!;
    const job = { id: 'x', key: 'x', fits: true, kind: 'race', name: '', level: 1, start: spot(prev, Math.max(5, prev.len - 300)), way: [prev, f.piece], gates: [{ ...at(f.piece, f.piece.len - 2, 0), wide: 6.9, road: 40 }], times: [999, 999, 999], text: '', goals: ['', '', ''], pay: 0, limit: 999, traffic: 0 } as unknown as Race;
    const stars = (top: number): string => {
      const all = new Feats([fitFeat(f, sports)]);
      let got = 'nothing';
      drive(net, job, { top, left: 7.5, right: 9.5, brake: 5.5 }, sports, outer, (car) => {
        for (const d of all.step(1 / 60, car)) got = `${String(d.stars)} stars for ${String(d.value)}`;
      });
      return got;
    };
    // The long bend of the motorway is too tight for full speed.
    assert.match(stars(f.name === 'Long Bend' ? 43 : 90), /^3 stars/, f.name);
    assert.match(stars(16), /^[012] stars/, f.name);
  }
});

test('fences, signs and bales stand beside the streets, and a car feels the soft ground there', () => {
  const places = layProps(outer, colliders, layOut(outer).lots);
  for (const sort of [0, 1, 2, 3]) assert.ok(places.filter((p) => p.sort === sort).length > 100, `too few things of sort ${String(sort)}`);
  for (const p of places) {
    const f = outer.footing(p.x, p.z, p.y + 0.5);
    assert.ok(!f.road && Math.abs(f.base - p.y) < 0.2 && !colliders.solid(p.x, p.z, p.y + 0.4), `sort ${String(p.sort)} at ${p.x.toFixed(0)}, ${p.z.toFixed(0)} stands on a street or in a wall`);
  }
  const car = new CarPhysics(VEHICLES[0]!.spec);
  car.road = (x, z, y) => outer.footing(x, z, y);
  const still = { throttle: 0, brake: 1, steer: 0, handbrake: true };
  const bale = places.find((p) => p.sort === 3)!;
  car.reset(bale.x, bale.z, 0, bale.y);
  for (let i = 0; i < 60; i++) car.update(1 / 60, still);
  assert.ok(car.soft > 0.95, `soft is ${car.soft.toFixed(2)} in a meadow`);
  const q = at(home.piece, home.s, home.piece.road.lanes[0]!);
  car.reset(q.x, q.z, q.yaw, q.y);
  for (let i = 0; i < 60; i++) car.update(1 / 60, still);
  assert.ok(car.soft < 0.05, `soft is ${car.soft.toFixed(2)} on a street`);
});
