import { test } from 'node:test';
import { drive } from './trafficRun.ts';

test('heavy traffic keeps moving for three minutes without cars running into each other', () => {
  drive(88, 80);
});
