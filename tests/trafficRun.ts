import assert from 'node:assert/strict';
import { Vector3 } from 'three';
import { Traffic } from '../src/traffic/traffic.ts';
import { CarPhysics } from '../src/vehicle/physics.ts';
import { buildPieces } from '../src/world/lanes.ts';
import { buildLayout } from '../src/world/layout.ts';

/** Runs `target` cars for three minutes and checks that they neither overlap nor get stuck. */
export function drive(target: number, atLeast: number): void {
  const layout = buildLayout();
  const traffic = new Traffic(buildPieces(layout), layout, []);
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
