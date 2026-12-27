import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Field } from '../src/jobs/field.ts';
import type { Race } from '../src/jobs/plan.ts';
import { city, drive } from './cityRun.ts';

const { net, jobs } = await city();
const races = jobs.filter((j): j is Race => j.kind === 'race');
const parked = { x: 1e6, z: 1e6, forwardSpeed: 0 };

test('the racers finish in time and in the order of the grid, and never drive into one another', () => {
  for (const j of races) {
    const field = new Field(net, j);
    assert.equal(field.racers.length, 5);
    let close = 0;
    for (let t = 0; t < j.times[0] + 30 && field.racers.some((r) => r.done === null); t += 1 / 60) {
      field.step(1 / 60, parked);
      for (const a of field.racers) for (const b of field.racers) if (a !== b && a.done === null && Math.abs(a.d - b.d) < 4 && Math.abs(a.l - b.l) < 1.7) close++;
    }
    const done = field.racers.map((r) => r.done ?? Infinity);
    assert.deepEqual([...done].sort((a, b) => a - b), done, `${j.id}: ${done.map((d) => d.toFixed(1)).join()}`);
    assert.ok(done[4]! < j.times[0], `${j.id}: the last needs ${done[4]!.toFixed(1)} of ${String(j.times[0])} s`);
    assert.equal(close, 0, `${j.id}: racers in one another`);
  }
});

test('a good driver reaches the first three, a slow one does not win', () => {
  for (const j of races) {
    const place = (o: Parameters<typeof drive>[2]): number => {
      const field = new Field(net, j);
      let last = 6;
      drive(net, j, o, undefined, undefined, (car, run) => {
        field.step(1 / 60, car);
        run.place = [field.place, 6];
        last = field.place;
      });
      return last;
    };
    const good = place({ top: 70, left: 8.5, right: 10, brake: 7 });
    assert.ok(good <= 3, `${j.id}: a good driver is ${String(good)}.`);
    assert.ok(place({ top: 13, left: 5.5, right: 7, brake: 3 }) > 1, `${j.id}: won at 47 km/h`);
  }
});

test('a racer waits behind a car that stands in its way, or goes round it', () => {
  const j = races[0]!;
  const field = new Field(net, j);
  const front = field.racers[0]!;
  // The player's car stands across the line, 60 m ahead of the first racer.
  const from = front.d;
  const at = field.line.at(from + 60);
  for (let t = 0; t < 20; t += 1 / 60) {
    field.step(1 / 60, { x: at.x, z: at.z, forwardSpeed: 0 });
    for (const r of field.racers) assert.ok(Math.hypot(r.x - at.x, r.z - at.z) > 1.9, `${r.name} drives through the player after ${t.toFixed(1)} s`);
  }
  assert.ok(front.d > from + 20, `the first racer is ${(front.d - from).toFixed(0)} m on`);
  // In the middle of the first corner as well: nobody waits there for ever.
  const bend = field.line.at(field.line.bends[0]!.d + 6);
  for (let t = 0; t < 40; t += 1 / 60) field.step(1 / 60, { x: bend.x, z: bend.z, forwardSpeed: 0 });
  assert.ok(field.racers.every((r) => r.d > field.line.bends[0]!.d + 30), field.racers.map((r) => `${r.name} ${(r.d - field.line.bends[0]!.d).toFixed(0)}`).join());
});
