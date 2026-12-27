// Makes `public/assets/people.glb` and `people-walk.bin` from what `people.py` wrote: each person with one picture
// (body above, head and hair below), a simpler shape for further away, and the bones that move each corner.
//
//   node tools/people.mjs <folder that people.py wrote to>
import { readFile, writeFile } from 'node:fs/promises';
import { Document, NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS, EXTTextureWebP } from '@gltf-transform/extensions';
import { meshopt } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';
import sharp from 'sharp';

const from = process.argv[2];
const TO = 'public/assets';
/** Numbers per corner: place, normal, place in the picture, which picture, four bones and their shares. */
const SIZE = 17;
const { people, bones, rows } = JSON.parse(await readFile(`${from}/people.json`, 'utf8'));
await Promise.all([MeshoptDecoder.ready, MeshoptEncoder.ready, MeshoptSimplifier.ready]);
const doc = new Document();
doc.createExtension(EXTTextureWebP).setRequired(true);
const buffer = doc.createBuffer();
const scene = doc.createScene('people');

/** Corners that are the same are stored once. */
function join(corners) {
  const known = new Map();
  const list = [];
  const index = corners.map((c) => {
    const key = [...c.p.map((v) => Math.round(v * 5000)), ...c.n.map((v) => Math.round(v * 30)), ...c.uv.map((v) => Math.round(v * 4096))].join();
    if (!known.has(key)) known.set(key, list.push(c) - 1);
    return known.get(key);
  });
  return { list, index };
}
function simpler({ list, index }, most, fault, look) {
  const pos = Float32Array.from(list.flatMap((c) => c.p));
  const [few] = MeshoptSimplifier.simplifyWithAttributes(Uint32Array.from(index), pos, 3, Float32Array.from(list.flatMap((c) => [...c.n, ...c.uv])), 5, look, null, most * 3, fault, ['Permissive']);
  return join([...few].map((i) => list[i]));
}
function add(name, { list, index }, material) {
  const data = (type, array, normal = false) => doc.createAccessor().setType(type).setArray(array).setNormalized(normal).setBuffer(buffer);
  const p = doc.createPrimitive().setMaterial(material)
    .setAttribute('POSITION', data('VEC3', Float32Array.from(list.flatMap((c) => c.p))))
    .setAttribute('NORMAL', data('VEC3', Float32Array.from(list.flatMap((c) => c.n))))
    .setAttribute('TEXCOORD_0', data('VEC2', Float32Array.from(list.flatMap((c) => c.uv))))
    .setAttribute('JOINTS_0', data('VEC4', Uint8Array.from(list.flatMap((c) => c.j))))
    .setAttribute('WEIGHTS_0', data('VEC4', Uint8Array.from(list.flatMap((c) => c.w)), true))
    .setIndices(data('SCALAR', Uint16Array.from(index)));
  scene.addChild(doc.createNode(name).setMesh(doc.createMesh(name).addPrimitive(p)));
}
/** Weights as bytes that add up to 255. */
function bytes(w) {
  const b = w.map((v) => Math.round(v * 255));
  b[0] += 255 - b.reduce((x, y) => x + y, 0);
  return b;
}

for (const { name, corners, sheets } of people) {
  const raw = await readFile(`${from}/${name}.bin`);
  const f = new Float32Array(raw.buffer, raw.byteOffset, corners * SIZE);
  const all = Array.from({ length: corners }, (_, i) => {
    const c = [...f.subarray(i * SIZE, (i + 1) * SIZE)];
    const [u, v, sheet] = [Math.min(Math.max(c[6], 0), 1), Math.min(Math.max(c[7], 0), 1), c[8]];
    const uv = sheet === 0 ? [u, (v * 2) / 3] : [(u + sheet - 1) / 2, (2 + v) / 3];
    return { p: c.slice(0, 3), n: c.slice(3, 6), uv, j: c.slice(9, 13), w: bytes(c.slice(13, 17)) };
  });
  const near = simpler(join(all), 5200, 0.004, [0.4, 0.4, 0.4, 0.6, 0.6]);
  const far = simpler(near, 900, 0.06, [0.2, 0.2, 0.2, 0.3, 0.3]);
  const part = (i, size) => sharp(`${from}/${name}-${i}.png`).ensureAlpha().resize(size, size).raw().toBuffer();
  const data = Buffer.alloc(1024 * 1536 * 4, Buffer.from([60, 45, 35, 255]));
  const put = async (i, size, left, top) => {
    const rows_ = await part(i, size);
    for (let y = 0; y < size; y++) rows_.copy(data, ((top + y) * 1024 + left) * 4, y * size * 4, (y + 1) * size * 4);
  };
  await Promise.all(sheets.map((_, i) => (i ? put(i, 512, i * 512 - 512, 1024) : put(0, 1024, 0, 0))));
  const image = await sharp(data, { raw: { width: 1024, height: 1536, channels: 4 } }).webp({ quality: 74, alphaQuality: 60 }).toBuffer();
  const skin = doc.createMaterial(name).setAlphaMode('MASK').setBaseColorTexture(doc.createTexture(name).setImage(image).setMimeType('image/webp'));
  add(name, near, skin);
  add(`${name}-far`, far, skin);
  console.log(name, 'triangles', corners / 3, near.index.length / 3, far.index.length / 3, 'picture', Math.round(image.length / 1024), 'kB');
}
await doc.transform(meshopt({ encoder: MeshoptEncoder, level: 'medium' }));
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder });
await io.write(`${TO}/people.glb`, doc);

// Half floats, four numbers a texel, three texels a bone: one row for each moment of the step, then one for standing.
const steps = await readFile(`${from}/steps.bin`);
const f = new Float32Array(steps.buffer.slice(steps.byteOffset, steps.byteOffset + steps.length));
const half = new Uint16Array(f.length);
const one = new Float32Array(1);
const word = new Uint32Array(one.buffer);
f.forEach((v, i) => {
  one[0] = v;
  const x = word[0];
  const e = ((x >> 23) & 255) - 112;
  half[i] = ((x >> 16) & 0x8000) | (e <= 0 ? 0 : (e << 10) | ((x >> 13) & 1023));
});
await writeFile(`${TO}/people-walk.bin`, Buffer.from(half.buffer));
console.log('walk', half.length === people.length * rows * bones * 12, Math.round(half.byteLength / 1024), 'kB');
