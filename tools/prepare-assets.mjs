// Turns the raw downloads in raw-assets/ into small web files in public/assets/.
// Run once with `pnpm assets`; the raw folder is not needed by the game itself.
import { mkdir, copyFile, stat } from 'node:fs/promises';
import sharp from 'sharp';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dedup, meshopt, prune, textureCompress, weld } from '@gltf-transform/functions';
import { MeshoptEncoder } from 'meshoptimizer';

const RAW = 'raw-assets';
const OUT = 'public/assets';
await mkdir(OUT, { recursive: true });

// ARM = ambient occlusion, roughness, metalness in one picture; low detail is enough for it.
const sizes = { diff: [2048, 82], nor: [2048, 88], arm: [1024, 80] };
const textures = ['asphalt_02', 'concrete_pavement', 'precast_concrete_wall', 'leafy_grass'];
await Promise.all(
  textures.flatMap((name) =>
    Object.entries(sizes).map(([kind, [size, quality]]) =>
      sharp(`${RAW}/polyhaven/${name}_${kind}.jpg`)
        .resize(size, size)
        .webp({ quality, smartSubsample: true })
        .toFile(`${OUT}/${name}_${kind}.webp`),
    ),
  ),
);
await copyFile(`${RAW}/polyhaven/sky.hdr`, `${OUT}/sky.hdr`);

await MeshoptEncoder.ready;
const io = new NodeIO()
  .registerExtensions(ALL_EXTENSIONS)
  .registerDependencies({ 'meshopt.encoder': MeshoptEncoder });
const car = await io.read(`${RAW}/khronos/CarConcept.glb`);
await car.transform(
  dedup(),
  weld(),
  prune({ keepLeaves: true }),
  textureCompress({ encoder: sharp, targetFormat: 'webp', resize: [1024, 1024] }),
  meshopt({ encoder: MeshoptEncoder, level: 'medium' }),
);
await io.write(`${OUT}/car.glb`, car);
for (const f of ['car.glb', 'sky.hdr']) console.log(f, ((await stat(`${OUT}/${f}`)).size / 1e6).toFixed(1), 'MB');
