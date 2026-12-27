import assert from 'node:assert/strict';
import { Vector3 } from 'three';
import { Traffic } from '../src/traffic/traffic.ts';
import { CarPhysics } from '../src/vehicle/physics.ts';
import { vehicleOf } from '../src/vehicle/vehicles.ts';
import { at, buildPieces, type Piece } from '../src/world/lanes.ts';
import { buildLayout } from '../src/world/layout.ts';
import type { Outer, Strip } from '../src/world/outer.ts';

/** Runs `target` cars for three minutes and checks that they neither overlap nor get stuck. */
export function drive(target: number, atLeast: number): void {
  const layout = buildLayout();
  const traffic = new Traffic(buildPieces(layout), []);
  traffic.target = target;
  const player = new CarPhysics();
  player.reset(layout.xRoads[4]!.pos + 60, layout.zRoads[4]!.pos + 50, 0); // inside a block, out of the way
  const events = { crash: () => assert.fail('no crash expected'), horn: () => undefined };
  let slowest = Infinity;
  traffic.update(1 / 30, 0, player, new Vector3(), events, true);
  for (let i = 1; i <= 180 * 30; i++) {
    traffic.update(1 / 30, i / 30, player, new Vector3(), events);
    if (i % 150 === 0) {
      assert.equal(traffic.overlaps(), 0, `cars overlap after ${String(i / 30)} s`);
      slowest = Math.min(slowest, traffic.meanSpeed);
    }
  }
  assert.ok(traffic.count >= atLeast, `only ${String(traffic.count)} cars`);
  assert.ok(slowest > 2, `traffic slowed to ${slowest.toFixed(1)} m/s`);
}

/** Drives slowly through a district for a minute and a half and checks the traffic around. */
export function visit(outer: Outer, pieces: readonly Piece[], front: Strip['front'] | 'motorway'): void {
  const strip = outer.strips.filter((s) => (front === 'motorway' ? s.road.kind === 'motorway' : s.front === front)).sort((a, b) => b.path.len - a.path.len)[0]!;
  const piece = strip.pieces[0]!;
  const traffic = new Traffic(pieces, []);
  traffic.target = 58;
  const player = new CarPhysics();
  // Beside the street, so that nobody has to wait.
  const q = at(piece, piece.len / 2, piece.road.half + 30);
  player.reset(q.x, q.z, q.yaw, q.y);
  const events = { crash: () => assert.fail('no crash expected'), horn: () => undefined };
  traffic.update(1 / 30, 0, player, new Vector3(), events, true);
  let slowest = Infinity;
  for (let i = 1; i <= 90 * 30; i++) {
    traffic.update(1 / 30, i / 30, player, new Vector3(), events);
    if (i % 150 === 0) {
      assert.equal(traffic.overlaps(), 0, `${front}: cars overlap after ${String(i / 30)} s`);
      slowest = Math.min(slowest, traffic.meanSpeed);
    }
  }
  assert.ok(traffic.count >= 12, `${front}: only ${String(traffic.count)} cars`);
  assert.ok(slowest > 2, `${front}: traffic slowed to ${slowest.toFixed(1)} m/s`);
}

/** Glides down the middle of an avenue at 54 km/h, straight through every red light, and counts the cars it runs into. */
export function glide(siren: boolean): number {
  const layout = buildLayout();
  const pieces = buildPieces(layout);
  const { spec } = vehicleOf('police');
  let hits = 0;
  for (const index of [2, 4, 6]) {
    const way = pieces.filter((p) => p.dir === 0 && p.road.index === index).sort((a, b) => (a.z - b.z) * a.fz);
    const traffic = new Traffic(pieces, []);
    traffic.target = 88;
    const car = new CarPhysics(spec);
    const view = new Vector3(way[0]!.fx, 0, way[0]!.fz);
    const events = { crash: () => void hits++, horn: () => undefined };
    const speed = 15;
    let s = 6;
    let k = 0;
    const put = (): void => {
      const { fx, fz } = way[k]!;
      const q = at(way[k]!, s, 5.05); // on the line between the two lanes
      car.reset(q.x, q.z, Math.atan2(fx, fz));
      [car.vx, car.vz] = [fx * speed, fz * speed];
    };
    put();
    traffic.update(1 / 30, index * 7, car, view, events, true);
    traffic.setSiren(siren);
    for (let i = 1; k < way.length - 1; i++) {
      s += speed / 30;
      const next = Math.hypot(way[k + 1]!.x - way[k]!.x, way[k + 1]!.z - way[k]!.z);
      if (s > next) {
        s -= next;
        k++;
      }
      put();
      traffic.update(1 / 30, index * 7 + i / 30, car, view, events);
    }
  }
  return hits;
}
