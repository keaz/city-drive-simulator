import assert from 'node:assert/strict';
import { test } from 'node:test';
import { signal } from '../src/world/lanes.ts';
import { drive, glide } from './trafficRun.ts';

test('crossing roads never have green together', () => {
  for (let t = 0; t < 80; t += 0.1) {
    const open = (d: number): boolean => ['green', 'amber'].includes(signal(3, 5, d, t));
    assert.ok(!(open(0) && open(1)), `both open at ${String(t)}`);
    assert.equal(signal(3, 5, 0, t), signal(3, 5, 2, t));
  }
});

test('traffic keeps moving for three minutes without cars running into each other', () => {
  drive(58, 51);
});

test('cars make room for a siren in the middle of the road and wait at the junctions', () => {
  const [without, by] = [glide(false), glide(true)];
  assert.ok(without > 15, `only ${String(without)} cars in the way without a siren`);
  assert.ok(by <= 1, `ran into ${String(by)} cars with the siren on`);
});
