import assert from 'node:assert/strict';
import { test } from 'node:test';
import { signal } from '../src/world/lanes.ts';
import { drive } from './trafficRun.ts';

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
