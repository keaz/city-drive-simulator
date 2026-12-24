// Turns the raw downloads and renders in raw-assets/ into small web files in public/assets/.
// Run once with `pnpm assets`; the raw folder is not needed by the game itself.
// The renders in raw-assets/baked come from tools/blender (see the README).
import { mkdir, readdir, stat } from 'node:fs/promises';
import sharp from 'sharp';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dedup, meshopt, prune, textureCompress, weld } from '@gltf-transform/functions';
import { MeshoptEncoder } from 'meshoptimizer';
import { readHdr } from './hdr.mjs';
import { lamps, vehicle, VEHICLES } from './vehicles.mjs';

const RAW = 'raw-assets';
const OUT = 'public/assets';
const only = new Set(process.argv.slice(2));
const wanted = (name) => only.size === 0 || only.has(name);
await mkdir(`${OUT}/vehicles`, { recursive: true });

/** Ground and walls: one colour picture, and one with the slope (red, green) and roughness (blue). */
async function surface(name, size, crop) {
  const read = (kind) => {
    const p = sharp(`${RAW}/polyhaven/${name}_${kind}.jpg`);
    if (crop) p.extract(crop);
    return p.resize(size[0], size[1], { fit: 'fill' }).removeAlpha();
  };
  const slope = await read('nor').raw().toBuffer();
  const arm = await read('arm').raw().toBuffer();
  for (let i = 0; i < slope.length; i += 3) slope[i + 2] = arm[i + 1];
  await Promise.all([
    read('diff').webp({ quality: 78, smartSubsample: true }).toFile(`${OUT}/${name}_c.webp`),
    sharp(slope, { raw: { width: size[0], height: size[1], channels: 3 } })
      .webp({ quality: 82, smartSubsample: true })
      .toFile(`${OUT}/${name}_n.webp`),
  ]);
}

/**
 * The sky photo has light far brighter than white. A tiny soft copy keeps the brightness; a normal
 * picture keeps how much each point differs from it. The sun is left out: the game draws its own.
 */
async function sky() {
  const { width: W, data } = await readHdr(`${RAW}/polyhaven/sky.hdr`);
  const H = 528; // down to just below the horizon
  const log = new Float32Array(W * H * 3);
  for (let i = 0; i < W * H; i++) {
    let [r, g, b] = [data[i * 3], data[i * 3 + 1], data[i * 3 + 2]];
    // The photo's blue leans to purple; turn blue parts a little towards cyan.
    const blue = Math.min(1, Math.max(0, (b - r) / Math.max(b, 1e-3)) * 1.5);
    r *= 1 - 0.2 * blue;
    g *= 1 + 0.07 * blue;
    const k = Math.min(1, 5.5 / Math.max(r, g, b, 1e-3));
    log.set([r, g, b].map((v) => Math.log2(Math.max(v * k, 0.02))), i * 3);
  }
  const step = 32;
  const [w, h] = [W / step, Math.ceil(H / step)];
  const base = Buffer.alloc(w * h * 3);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      for (let c = 0; c < 3; c++) {
        let [s, n] = [0, 0];
        for (let j = -step; j < 2 * step; j += 2)
          for (let i = -step; i < 2 * step; i += 2) {
            const v = Math.min(H - 1, Math.max(0, y * step + j));
            const u = (x * step + i + W) % W;
            const f = Math.exp(-(((i - step / 2) / step) ** 2 + ((j - step / 2) / step) ** 2) * 2);
            s += log[(v * W + u) * 3 + c] * f;
            n += f;
          }
        base[(y * w + x) * 3 + c] = Math.round(((s / n + 6) / 10) * 255);
      }
  const at = (x, y, c) => base[(Math.min(h - 1, Math.max(0, y)) * w + ((x + w) % w)) * 3 + c];
  const detail = Buffer.alloc(W * H * 3);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const fx = (x + 0.5) / step - 0.5;
      const fy = ((y + 0.5) / H) * h - 0.5;
      const [ix, iy] = [Math.floor(fx), Math.floor(fy)];
      const [tx, ty] = [fx - ix, fy - iy];
      for (let c = 0; c < 3; c++) {
        const a = at(ix, iy, c) * (1 - tx) + at(ix + 1, iy, c) * tx;
        const b = at(ix, iy + 1, c) * (1 - tx) + at(ix + 1, iy + 1, c) * tx;
        const soft = ((a * (1 - ty) + b * ty) / 255) * 10 - 6;
        detail[(y * W + x) * 3 + c] = Math.min(255, Math.max(0, Math.round(((log[(y * W + x) * 3 + c] - soft) / 5 + 0.5) * 255)));
      }
    }
  await sharp(base, { raw: { width: w, height: h, channels: 3 } }).png().toFile(`${OUT}/sky-base.png`);
  await sharp(detail, { raw: { width: W, height: H, channels: 3 } }).webp({ quality: 84, smartSubsample: true }).toFile(`${OUT}/sky.webp`);
}

/** Shops and rooms behind the windows, all in one picture. */
async function rooms() {
  const shops = ['cafe', 'clothes', 'bookshop', 'grocer', 'phones', 'bakery', 'furniture', 'bank'];
  const small = ['office_a', 'office_b', 'office_c', 'office_d', 'home_a', 'home_b', 'home_c', 'home_d'];
  const input = async (n, w, h) => sharp(await sharp(`${RAW}/baked/room_${n}.png`).removeAlpha().toColourspace('srgb').png({ bitdepth: 8 }).toBuffer()).resize(w, h).png().toBuffer();
  const list = [];
  for (const [i, n] of shops.entries()) list.push({ input: await input(n, 768, 480), left: (i % 4) * 768, top: Math.floor(i / 4) * 480 });
  for (const [i, n] of small.entries()) list.push({ input: await input(n, 384, 384), left: i * 384, top: 960 });
  await sharp({ create: { width: 3072, height: 1344, channels: 3, background: '#000' } })
    .composite(list)
    .webp({ quality: 80, smartSubsample: true })
    .toFile(`${OUT}/rooms.webp`);
}

/** Leaf sheets. Colour is spread under the see-through parts, so leaf edges do not turn dark. */
async function leaves() {
  const load = async (n) => {
    const p = sharp(`${RAW}/baked/leaves_${n}.png`).ensureAlpha().toColourspace('srgb');
    const { data, info } = await p.raw({ depth: 'uchar' }).toBuffer({ resolveWithObject: true });
    return { data, w: info.width, h: info.height };
  };
  const c = await load('color');
  const n = await load('normal');
  const { w, h } = c;
  const spread = (d, rest) => {
    let solid = new Float32Array(w * h * 4);
    for (let i = 0; i < w * h; i++) {
      const a = c.data[i * 4 + 3] / 255;
      const k = a > 0.5 ? 1 : 0;
      for (let q = 0; q < 3; q++) solid[i * 4 + q] = d[i * 4 + q] * k;
      solid[i * 4 + 3] = k;
    }
    const out = Buffer.alloc(w * h * 3);
    const done = new Uint8Array(w * h);
    let [sw, sh, level] = [w, h, solid];
    const take = (scale) => {
      for (let y = 0; y < h; y++)
        for (let x = 0; x < w; x++) {
          const i = y * w + x;
          if (done[i]) continue;
          const j = (Math.min(sh - 1, Math.floor(y / scale)) * sw + Math.min(sw - 1, Math.floor(x / scale))) * 4;
          if (level[j + 3] <= 0) continue;
          for (let q = 0; q < 3; q++) out[i * 3 + q] = Math.round(level[j + q] / level[j + 3]);
          done[i] = 1;
        }
    };
    take(1);
    for (let scale = 2; scale <= 64; scale *= 2) {
      const [nw, nh] = [sw >> 1, sh >> 1];
      const next = new Float32Array(nw * nh * 4);
      for (let y = 0; y < nh; y++)
        for (let x = 0; x < nw; x++)
          for (let q = 0; q < 4; q++)
            next[(y * nw + x) * 4 + q] =
              level[(y * 2 * sw + x * 2) * 4 + q] + level[(y * 2 * sw + x * 2 + 1) * 4 + q] + level[((y * 2 + 1) * sw + x * 2) * 4 + q] + level[((y * 2 + 1) * sw + x * 2 + 1) * 4 + q];
      [sw, sh, level] = [nw, nh, next];
      take(scale);
    }
    for (let i = 0; i < w * h; i++) if (!done[i]) out.set(rest, i * 3);
    return out;
  };
  const colour = spread(c.data, [60, 84, 34]);
  const rgba = Buffer.alloc(w * h * 4);
  for (let i = 0; i < w * h; i++) rgba.set([colour[i * 3], colour[i * 3 + 1], colour[i * 3 + 2], c.data[i * 4 + 3]], i * 4);
  await sharp(rgba, { raw: { width: w, height: h, channels: 4 } }).webp({ quality: 76, alphaQuality: 80, exact: true, smartSubsample: true }).toFile(`${OUT}/leaves_c.webp`);
  await sharp(spread(n.data, [128, 128, 255]), { raw: { width: w, height: h, channels: 3 } }).resize(w / 2, h / 2).webp({ quality: 80, smartSubsample: true }).toFile(`${OUT}/leaves_n.webp`);
}

await MeshoptEncoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder });

async function car() {
  const doc = await io.read(`${RAW}/khronos/CarConcept.glb`);
  await doc.transform(
    dedup(),
    weld(),
    prune({ keepLeaves: true }),
    textureCompress({ encoder: sharp, targetFormat: 'webp', resize: [1024, 1024], quality: 82 }),
    meshopt({ encoder: MeshoptEncoder, level: 'medium' }),
  );
  await io.write(`${OUT}/car.glb`, doc);
}

let vehiclePack;
const pack = () => (vehiclePack ??= io.read(`${RAW}/vehicles/pack.glb`));

const jobs = {
  // Only the part of the asphalt photo without long cracks; the game mirrors it to and fro.
  asphalt: () => surface('asphalt_02', [640, 2048], { left: 348, top: 0, width: 635, height: 2048 }),
  paving: () => surface('concrete_pavement', [1024, 1024]),
  wall: () => surface('precast_concrete_wall', [1024, 1024]),
  grass: () => surface('leafy_grass', [1024, 1024]),
  sky,
  rooms,
  leaves,
  car,
  lamps: async () => lamps({ pack: await pack(), to: `${OUT}/vehicles` }),
  // One job each, so that several can run side by side: `pnpm assets taxi van`.
  ...Object.fromEntries(Object.keys(VEHICLES).map((id) => [id, async () => vehicle({ id, pack: await pack(), io, encoder: MeshoptEncoder, to: `${OUT}/vehicles` })])),
};
await Promise.all(Object.entries(jobs).filter(([n]) => wanted(n)).map(([, run]) => run()));

let sum = 0;
for (const f of await readdir(OUT, { recursive: true })) {
  const { size } = await stat(`${OUT}/${f}`);
  sum += size;
  console.log(f.padEnd(28), (size / 1e6).toFixed(2), 'MB');
}
console.log('together'.padEnd(28), (sum / 1e6).toFixed(2), 'MB');
