import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Delivery, Drift, Job, Parking, Race } from '../src/jobs/plan.ts';
import { LEVELS } from '../src/jobs/progress.ts';
import { type Body, inBay, type Result, Run } from '../src/jobs/run.ts';
import { type Other, Skills } from '../src/jobs/skills.ts';
import { CAR } from '../src/vehicle/physics.ts';
import { boxPoints, overlap, overlapPost } from '../src/world/colliders.ts';
import { city, drive, park } from './cityRun.ts';

const { net, street, colliders, jobs, home } = await city();
const find = <T extends Job>(id: string): T => jobs.find((j) => j.id === id) as T;
const still = (at: { x: number; z: number; yaw: number }): Body => ({ x: at.x, z: at.z, yaw: at.yaw, speed: 0, forwardSpeed: 0, slideAngle: 0, spec: CAR });
const steps = (run: Run, seconds: number, me: Body): void => {
  for (let i = 0; i < seconds * 60; i++) run.step(1 / 60, me);
};

test('the city offers 26 jobs, and every level can be reached with the jobs below it', () => {
  assert.equal(jobs.length, 26);
  assert.equal(new Set(jobs.map((j) => j.id)).size, 26);
  LEVELS.forEach((need, i) => {
    const offered = jobs.filter((j) => j.level <= i).length * 3;
    assert.ok(need <= offered * 0.9, `level ${String(i + 1)} needs ${String(need)} of ${String(offered)} stars`);
  });
  assert.equal(jobs.filter((j) => j.level === 1).length, 5);
});

test('every job starts on a free road, away from the others', () => {
  for (const j of jobs) {
    const me = boxPoints(j.start.x, j.start.z, j.start.yaw, 1.05, 2.17);
    for (const c of colliders.near(j.start.x, j.start.z, 4)) assert.equal(c.kind === 'poly' ? overlap(me, c.points) : overlapPost(me, c.x, c.z, c.r), null, `${j.id} starts in a wall`);
    for (const p of street.parking) assert.equal(overlap(me, boxPoints(p.x, p.z, p.yaw, 0.92, 2.3)), null, `${j.id} starts in a parked car`);
    for (const o of jobs) if (o !== j) assert.ok(Math.hypot(o.start.x - j.start.x, o.start.z - j.start.z) > 40, `${j.id} is next to ${o.id}`);
    assert.ok(net.lead(home, j.start).length < 1700);
  }
});

test('a careful driver delivers everything in time', () => {
  for (const j of jobs.filter((k) => k.kind === 'delivery')) {
    const run = drive(net, j, { top: 13, left: 5.5, right: 7, brake: 3 });
    assert.equal(run.result?.stars, 3, `${j.id}: ${run.result?.text ?? 'never arrived'} after ${run.time.toFixed(0)} s`);
  }
});

test('gold is within reach of a good driver, but not of a slow one', () => {
  for (const j of jobs.filter((k) => k.kind === 'race')) {
    const good = drive(net, j, { top: 28, left: 7.5, right: 9.5, brake: 5.5 });
    assert.equal(good.result?.stars, 3, `${j.id}: ${good.time.toFixed(1)} s for ${j.goals.join()}`);
    const slow = drive(net, j, { top: 13, left: 5.5, right: 7, brake: 3 });
    assert.ok((slow.result?.stars ?? 0) < 3, `${j.id}: gold at 47 km/h`);
  }
});

test('crashes damage the goods, and the pay with them', () => {
  const j = find<Delivery>('delivery-1');
  const run = new Run(j);
  run.step(1 / 60, still(home));
  run.time = 5;
  assert.deepEqual(run.crash(8), ['hurt']);
  assert.deepEqual(run.crash(8), [], 'one crash counts once');
  assert.ok(run.whole > 0.8 && run.whole < 0.9);
  for (const d of j.drops) steps(run, 1, still(d.spot));
  assert.equal(run.result?.stars, 3);
  assert.ok(run.result.share < 0.95);
  const late = new Run(j);
  steps(late, j.limit + 1, still(home));
  assert.equal(late.result?.ok, false);
});

test('gates count only in order and in the right direction', () => {
  const j = find<Race>('race-1');
  const run = new Run(j);
  const cross = (k: number, way: 1 | -1): void => {
    const g = j.gates[k]!;
    for (let d = -6; d <= 6; d += 0.5) run.step(1 / 60, still({ x: g.x + Math.sin(g.yaw) * d * way, z: g.z + Math.cos(g.yaw) * d * way, yaw: g.yaw }));
  };
  cross(1, 1);
  assert.equal(run.next, 0);
  cross(0, -1);
  assert.equal(run.next, 0);
  cross(0, 1);
  assert.equal(run.next, 1);
});

test('slides make points, changes of side multiply them and a crash takes half', () => {
  const j = find<Drift>('drift-1');
  const left: Body = { ...still(j.start), speed: 14, forwardSpeed: 12, slideAngle: -0.55 };
  const right = { ...left, slideAngle: 0.55 };
  const straight = { ...left, slideAngle: 0 };
  const run = new Run(j);
  steps(run, 2, left);
  steps(run, 1.5, straight);
  const short = run.score;
  assert.ok(short > 50);
  for (const way of [left, right, left]) steps(run, 1, way);
  assert.equal(run.slide.chain, 3);
  const open = run.slide.open;
  assert.deepEqual(run.crash(4), ['lost']);
  steps(run, 2, straight);
  assert.equal(run.score, short + Math.round(open / 2));
  for (const way of [left, right, left]) steps(run, 2, way);
  steps(run, 1.5, straight);
  assert.ok(run.score > short * 5, 'changing sides is worth more than one long slide');
  steps(run, 60, still(j.start));
  assert.ok(run.result);
});

test('every bay can be reached in time without touching a car', () => {
  for (const j of jobs.filter((k) => k.kind === 'parking')) {
    const run = park(j, street.parking);
    assert.equal(run.result?.stars, 3, `${j.id}: ${run.result?.text ?? 'never parked'} after ${run.time.toFixed(1)} of ${String(j.quick)} s, ${String(run.touches)} touches`);
  }
});

test('parking needs the whole car in the bay, straight and at a stop', () => {
  const j = find<Parking>('parking-3');
  assert.ok(inBay(still(j.bay), j.bay));
  assert.ok(!inBay(still({ ...j.bay, yaw: j.bay.yaw + 0.3 }), j.bay));
  assert.ok(!inBay(still({ ...j.bay, x: j.bay.x + j.bay.piece.lx * 0.7, z: j.bay.z + j.bay.piece.lz * 0.7 }), j.bay));
  const run = new Run(j);
  run.time = 3;
  run.crash(1);
  steps(run, 0.5, still(j.bay));
  assert.equal(run.result, null);
  steps(run, 0.7, still(j.bay));
  assert.deepEqual((run.result as Result | null)?.goals, [true, false, true]);
});

test('skills add up in a chain that is paid after a calm moment, and a crash takes it', () => {
  const p = net.between([2, 1], [2, 2]);
  const skills = new Skills();
  const fast = { ...still({ x: 0, z: 0, yaw: 0 }), speed: 30, forwardSpeed: 30, vx: 0, vz: 30, odometer: 0 };
  const slow = { ...fast, speed: 10, forwardSpeed: 10, vz: 10 };
  const drive = (seconds: number, me: typeof fast): number => {
    let coins = 0;
    for (let i = 0; i < seconds * 60; i++) for (const e of skills.step(1 / 60, me, [], p, 0, false, false)) coins += e.coins;
    return coins;
  };
  assert.equal(drive(7.6, fast), 0, 'nothing is paid while the chain grows');
  assert.deepEqual({ ...skills.chain, left: 0 }, { name: 'Speed', points: 225, times: 3, left: 0 });
  assert.equal(drive(2.8, slow), 0);
  assert.equal(drive(0.3, slow), 34, '225 points three times, 20 points for a coin');
  assert.equal(skills.chain, null);
  drive(7.6, fast);
  skills.crash(0);
  assert.equal(drive(5, slow), 0);
});

test('a close pass pays once, a crash cancels it', () => {
  const p = net.between([2, 1], [2, 2]);
  const pass = (gap: number, crash: boolean): number => {
    const skills = new Skills();
    const other: Other = { x: 0, z: 0, yaw: 0, v: 8, spec: { width: 1.84, length: 4.7 } };
    let coins = 0;
    for (let i = 0; i < 120; i++) {
      const me = { ...still({ x: 0.92 + 1.04 + gap, z: -20 + i * 0.36, yaw: 0 }), speed: 21.6, forwardSpeed: 21.6, vx: 0, vz: 21.6, odometer: i * 0.36 };
      if (crash && i === 60) skills.crash(me.odometer);
      for (const e of skills.step(1 / 60, me, [other], p, 0)) coins += e.coins;
    }
    return coins + (skills.bank()?.coins ?? 0);
  };
  assert.equal(pass(0.5, false), 5);
  assert.equal(pass(1.4, false), 0);
  assert.equal(pass(0.5, true), 0);
});
