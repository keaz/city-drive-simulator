import { test } from 'node:test';
import { buildPieces } from '../src/world/lanes.ts';
import { buildLayout } from '../src/world/layout.ts';
import { Outer } from '../src/world/outer.ts';
import { visit } from './trafficRun.ts';

const layout = buildLayout();
const outer = new Outer(layout);
const pieces = [...buildPieces(layout), ...outer.pieces];

for (const front of ['houses', 'old', 'hotels', 'yard', 'motorway'] as const)
  test(`traffic keeps moving without crashes: ${front}`, () => {
    visit(outer, pieces, front);
  });
