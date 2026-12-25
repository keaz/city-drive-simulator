import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Job } from '../src/jobs/plan.ts';
import { Progress, type Store, vehicleItem } from '../src/jobs/progress.ts';
import { ALL_UNLOCKED } from '../src/vehicle/vehicles.ts';
import type { Result } from '../src/jobs/run.ts';

const memory = (start?: string): Store & { text: string | null } => ({
  text: start ?? null,
  getItem() {
    return this.text;
  },
  setItem(_key, value) {
    this.text = value;
  },
});
const job = (id: string, kind = 'race'): Job => ({ id, key: id, kind, level: 1, pay: 200 }) as Job;
const won = (stars: number, value: number, share = 1): Result => ({ ok: true, goals: [true, stars > 1, stars > 2], stars, value, share, text: '' });

test('new stars pay in full, repeats a third, and a better time is a record', () => {
  const p = new Progress(memory());
  assert.deepEqual(p.finish(job('a'), won(1, 60)), { coins: 120, stars: 1, record: true, level: null });
  assert.deepEqual(p.finish(job('a'), won(1, 65)), { coins: 40, stars: 0, record: false, level: null });
  assert.deepEqual(p.finish(job('a'), won(3, 50)), { coins: 200, stars: 2, record: true, level: null });
  assert.equal(p.best('a')?.best, 50);
  assert.equal(p.coins, 360);
  assert.equal(p.finish(job('b', 'drift'), won(2, 900)).level, 2);
  assert.equal(p.finish(job('b', 'drift'), won(2, 1200)).record, true);
  assert.equal(p.finish(job('c'), { ...won(0, 9), ok: false }).coins, 0);
  assert.equal(p.best('c'), null);
});

test('coins buy paints and parts, and everything is saved', () => {
  const store = memory();
  const p = new Progress(store);
  p.earn(1000);
  assert.ok(p.buy('paint-6', 300));
  assert.ok(!p.buy('paint-7', 800));
  assert.ok(p.upgrade('engine'));
  assert.ok(!p.upgrade('engine'));
  p.setWheels('gold');
  const again = new Progress(store);
  assert.equal(again.coins, 300);
  assert.ok(again.owns('paint-6') && !again.owns('paint-7'));
  assert.equal(again.wheels, 'gold');
  const tune = { power: 1, grip: 1, brakes: 1, loose: 0 };
  again.tune(tune);
  assert.deepEqual(tune, { power: 1.08, grip: 1, brakes: 1, loose: 0 });
});

test('broken data starts a new game instead of an error', () => {
  for (const text of ['{', 'null', '7', '[]', '{"coins":"many","jobs":{"a":null,"b":{"stars":9,"best":12}},"own":3,"parts":{"engine":-2,"tyres":99}}']) {
    const p = new Progress(memory(text));
    assert.equal(p.coins, 0);
    assert.ok(p.stars <= 3 && p.level === 1);
    assert.ok(p.step('engine') === 0 && p.step('tyres') <= 3);
  }
  const p = new Progress({ getItem: () => assert.fail('no storage'), setItem: () => assert.fail('no storage') });
  p.earn(5);
  assert.equal(p.coins, 5);
});

test('vehicles are bought, chosen and saved, and stars count whichever vehicle won them', () => {
  const store = memory();
  const p = new Progress(store);
  assert.equal(p.vehicle, 'sports');
  p.earn(900);
  assert.ok(!p.buy(vehicleItem('fire'), 2000), 'too expensive');
  assert.ok(p.buy(vehicleItem('taxi'), 500));
  p.setVehicle('taxi');
  assert.equal(p.coins, 400);

  const race = job('race-1');
  p.finish(race, won(3, 41));
  const again = p.finish({ ...race, key: 'race-1@taxi' }, won(2, 60));
  assert.equal(again.stars, 0, 'the same stars are not won twice');
  assert.equal(p.starsOf('race-1'), 3);
  assert.equal(p.best('race-1')?.best, 41);
  assert.equal(p.best('race-1@taxi')?.best, 60, 'every vehicle has its own best time');

  const later = new Progress(memory(store.text!));
  assert.equal(later.vehicle, 'taxi');
  assert.ok(later.owns(vehicleItem('taxi')) && !later.owns(vehicleItem('bus')));
  assert.equal(later.stars, 3);

  // One that was not bought.
  assert.equal(new Progress(memory(JSON.stringify({ vehicle: 'bus' }))).vehicle, ALL_UNLOCKED ? 'bus' : 'sports');
});
