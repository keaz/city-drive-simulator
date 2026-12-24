import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fitJob, type Job } from '../src/jobs/plan.ts';
import { type Controls, CarPhysics } from '../src/vehicle/physics.ts';
import { VEHICLES } from '../src/vehicle/vehicles.ts';
import { city, drive, park } from './cityRun.ts';

const { net, street, jobs } = await city();
const others = VEHICLES.slice(1);
const of = (kind: Job['kind']): Job[] => jobs.filter((j) => j.kind === kind);

test('every vehicle pulls away without wheel spin, stops from town speed and then stands still', () => {
  for (const v of others) {
    const car = new CarPhysics(v.spec);
    const run = (seconds: number, c: Partial<Controls>, each?: () => void): void => {
      for (let i = 0; i < seconds * 60; i++) {
        car.update(1 / 60, { throttle: 0, brake: 0, steer: 0, handbrake: false, ...c });
        each?.();
      }
    };
    let slid = 0;
    run(9, { throttle: 1 }, () => (slid = Math.max(slid, car.slide)));
    assert.ok(car.speed > 50 / 3.6, `${v.id} only reached ${(car.speed * 3.6).toFixed(0)} km/h in 9 s`);
    assert.ok(slid < 0.8, `${v.id} spun its wheels`);
    assert.ok(Math.abs(car.x) < 0.5, `${v.id} pulled to one side`);
    const [speed, from] = [car.speed, car.z];
    run(speed / 5 + 1, { brake: car.speed > 1 ? 1 : 0 }, () => (car.speed < 0.3 ? run(0.02, { handbrake: true }) : undefined));
    assert.ok(car.z - from < (speed * speed) / 11 + 4, `${v.id} needed ${(car.z - from).toFixed(0)} m to stop from ${(speed * 3.6).toFixed(0)} km/h`);
    car.reset(0, 0, 0);
    run(5, {});
    assert.ok(Math.hypot(car.x, car.z) < 0.05 && car.speed < 0.02, `${v.id} moves on its own`);
    run(4, { throttle: 1 });
    run(5, { throttle: 0.6, steer: 1 });
    assert.ok(Number.isFinite(car.x) && Math.abs(car.slideAngle) < 0.6, `${v.id} spins at full lock`);
  }
});

test('deliveries and races can be done in time with every vehicle', () => {
  others.forEach((v, i) => {
    const k = Math.sqrt(v.spec.grip / 1.12);
    const pick = (list: Job[]): Job => fitJob(list[i % list.length]!, v);
    const delivery = drive(net, pick(of('delivery')), { top: 13, left: 5.5, right: 7, brake: 3 }, v);
    assert.equal(delivery.result?.ok, true, `${v.id}: ${delivery.job.id} not in time`);
    const race = drive(net, pick(of('race')), { top: 28, left: 7.5 * k, right: 9.5 * k, brake: 5.5 * k * k }, v);
    assert.equal(race.result?.stars, 3, `${v.id}: no gold in ${race.job.id} after ${race.time.toFixed(1)} s`);
  });
});

test('short vehicles can park, long ones get a clear no', () => {
  others.forEach((v, i) => {
    const parking = of('parking');
    const job = fitJob(parking[i % parking.length]!, v);
    assert.equal(job.fits, v.slide !== undefined);
    assert.equal(fitJob(of('drift')[0]!, v).fits, job.fits);
    if (job.fits && job.kind === 'parking') assert.equal(park(job, street.parking, v).result?.ok, true, `${v.id} cannot park in ${job.id}`);
  });
  for (const j of jobs) assert.equal(fitJob(j, VEHICLES[0]!), j, 'nothing changes for the sports car');
});
