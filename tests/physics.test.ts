import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CAR, CarPhysics, type Controls } from '../src/vehicle/physics.ts';

const idle: Controls = { throttle: 0, brake: 0, steer: 0, handbrake: false };
const run = (car: CarPhysics, seconds: number, c: Partial<Controls>, each?: (t: number) => void) => {
  for (let i = 0; i < seconds * 60; i++) {
    car.update(1 / 60, { ...idle, ...c });
    each?.(i / 60);
  }
};

test('full throttle: 0-100 km/h like a fast road car, straight, through the gears', () => {
  const car = new CarPhysics();
  let t100 = 0;
  run(car, 40, { throttle: 1 }, (t) => {
    if (!t100 && car.speed * 3.6 >= 100) t100 = t;
  });
  assert.ok(t100 > 3 && t100 < 6, `0-100 in ${String(t100)} s`);
  const top = car.speed * 3.6;
  assert.ok(top > 230 && top < 340, `top speed ${String(top)}`);
  assert.equal(car.gear, 6);
  assert.ok(Math.abs(car.x) < 0.01);
});

test('braking from 100 km/h stops in 33 to 50 m, then the car stands still', () => {
  const car = new CarPhysics();
  car.vz = 100 / 3.6;
  for (const w of car.wheels) w.spin = car.vz / CAR.radius;
  let stop = 0;
  run(car, 3.6, { brake: 1 }, () => {
    if (!stop && car.forwardSpeed < 0.3) stop = car.z;
  });
  assert.ok(stop > 33 && stop < 50, `stopped in ${String(stop)} m`);
});

test('the brake key reverses once stopped, and the throttle drives on again', () => {
  const car = new CarPhysics();
  run(car, 3, { brake: 1 });
  assert.equal(car.gear, -1);
  assert.ok(car.forwardSpeed < -3);
  run(car, 4, { throttle: 1 });
  assert.ok(car.gear >= 1 && car.forwardSpeed > 3);
});

test('steering left turns left, and a corner at town speed stays under control', () => {
  const car = new CarPhysics();
  run(car, 2.2, { throttle: 0.7 });
  run(car, 1.2, { throttle: 0.2, steer: 1 });
  assert.ok(car.yaw > 0.5, `yaw ${String(car.yaw)}`);
  const slip = Math.abs(Math.atan2(car.vx * Math.cos(car.yaw) - car.vz * Math.sin(car.yaw), car.forwardSpeed));
  assert.ok(slip < 0.2, `slide angle ${String(slip)}`);
});

test('the handbrake breaks the rear loose', () => {
  const grip = new CarPhysics();
  const drift = new CarPhysics();
  for (const c of [grip, drift]) run(c, 3, { throttle: 0.9 });
  run(grip, 0.8, { steer: 1 });
  run(drift, 0.8, { steer: 1, handbrake: true });
  assert.ok(Math.abs(drift.yawRate) > Math.abs(grip.yawRate) * 1.2);
  assert.ok(drift.slide > 0.3);
});

test('at rest with no input the car does not move or shake', () => {
  const car = new CarPhysics();
  run(car, 5, {});
  assert.ok(Math.hypot(car.x, car.z) < 0.01 && Math.abs(car.pitch) < 0.001);
});

test('full lock at any speed never spins the car or gives NaN', () => {
  for (const speed of [5, 15, 30, 50]) {
    const car = new CarPhysics();
    car.vz = speed;
    for (const w of car.wheels) w.spin = speed / CAR.radius;
    run(car, 4, { throttle: 0.5, steer: 1 }, () => {
      const lat = car.vx * Math.cos(car.yaw) - car.vz * Math.sin(car.yaw);
      assert.ok(Number.isFinite(car.x + car.z + car.yaw + car.rpm));
      assert.ok(Math.abs(Math.atan2(lat, Math.max(1, car.forwardSpeed))) < 0.6, `at ${String(speed)} m/s`);
    });
  }
});
