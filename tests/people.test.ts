import assert from 'node:assert/strict';
import { test } from 'node:test';
import { People } from '../src/life/people.ts';
import { CarPhysics } from '../src/vehicle/physics.ts';
import { VEHICLES } from '../src/vehicle/vehicles.ts';
import { boxPoints, outline, overlap } from '../src/world/colliders.ts';
import { at, on } from '../src/world/lanes.ts';
import { bigCity } from './cityRun.ts';

const { net, colliders } = await bigCity();
const START = net.pieces.find((p) => !p.path && p.dir === 0)!;
const STILL = { x: 0, z: 1 };

test('people keep to the pavement and off lamps and walls', () => {
  const car = new CarPhysics(VEHICLES[0]!.spec);
  const q = at(START, START.len / 2, 2);
  car.reset(q.x, q.z, q.yaw, q.y);
  const people = new People(net.pieces, colliders);
  people.update(0, car, STILL, true);
  assert.ok(people.count >= 40, `only ${String(people.count)} people`);
  let [seen, inside, road, walls] = [0, 0, 0, 0];
  for (let i = 0; i < 60 * 40; i++) {
    people.update(1 / 60, car, STILL);
    if (i % 30) continue;
    for (const p of people.parties)
      for (const m of p.people) {
        seen++;
        if (Math.hypot(m.ox, m.oz) > 0) continue;
        if (!p.round) {
          const { left } = on(p.piece, m.x, m.z);
          if (left < p.piece.road.half + 0.2) road++;
        }
        if (colliders.solid(m.x, m.z, m.y)) walls++;
        for (const c of colliders.near(m.x, m.z, 0.5)) if (c.kind === 'post' && Math.hypot(c.x - m.x, c.z - m.z) < c.r + 0.1) inside++;
      }
  }
  console.log({ seen, road, walls, inside });
  assert.equal(road, 0);
  assert.ok(walls <= seen * 0.002, `${String(walls)} of ${String(seen)} in walls`);
  assert.ok(inside <= seen * 0.01, `${String(inside)} of ${String(seen)} in posts`);
});

test('the car never touches anybody, even when it races along the pavement', () => {
  for (const [v, speed] of [[VEHICLES[0]!, 30], [VEHICLES.at(-1)!, 14], [VEHICLES[0]!, -7]] as const) {
    const car = new CarPhysics(v.spec);
    const people = new People(net.pieces, colliders);
    let met = 0;
    for (let k = 0; k < 14; k++) {
      const p = net.pieces.filter((x) => !x.path)[k * 5]!;
      for (let s = 0; s < p.len; s += Math.abs(speed) / 60) {
        const q = at(p, s, p.road.half + p.road.walk / 2 + Math.sin(s / 7) * 1.5);
        car.reset(q.x, q.z, q.yaw + (speed < 0 ? Math.PI : 0) + 0.2 * Math.cos(s / 7), q.y);
        car.vx = Math.sin(q.yaw) * Math.abs(speed);
        car.vz = Math.cos(q.yaw) * Math.abs(speed);
        people.update(s ? 1 / 60 : 0, car, STILL, s === 0);
        const me = outline(car, v.spec.shape);
        for (const party of people.parties)
          for (const m of party.people) {
            if (Math.hypot(m.x - car.x, m.z - car.z) < 12) met++;
            assert.equal(overlap(me, boxPoints(m.x, m.z, 0, 0.2, 0.2)), null, 'touched somebody');
          }
      }
    }
    assert.ok(met > 100, 'nobody was near');
  }
});
