// Makes the cars of the traffic: ten from the pack of passenger cars, and the taxi, van and bus from the vehicles made by
// `vehicles.mjs`. Every car becomes one mesh with one picture, plus one wheel, so that many can be drawn at once.
// Lengths are metres; x is left, y up, z forward; z = 0 lies in the middle of the body. The pack is mirrored: the city
// drives on the left, so the driver sits on the right.
//
//   node tools/traffic.mjs <generic passenger car pack.glb>
import sharp from 'sharp';
import { Document, NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { meshopt } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';
import { above, Rays } from './occlusion.mjs';

const TO = 'public/assets';
/** Name in the game, name in the pack, and how much larger it is made. */
const CARS = [
  ['saloon', 'Sedan', 1.07],
  ['estate', 'Wagon', 1.07],
  ['hatchback', 'Hatchback', 1.05],
  ['compact', 'Compact', 1.1],
  ['coupe', 'Coupe', 1.05],
  ['minivan', 'minivan', 1.02],
  ['suv', 'SUV', 1],
  ['offroad', 'Offroad', 1.02],
  ['pickup', 'Pickup', 0.99],
  ['roadster', 'Sport', 1.08],
];
/** What a corner belongs to. The game reads these numbers in `carModels.ts`. */
const PART = { body: 0, glass: 1, lamp: 2, plate: 3 };
const LAMP = { dead: 0, head: 1, tail: 2, left: 3, right: 4, reverse: 8 };
/** Fields of the lamp picture: colour, then where it starts and ends (u, v). */
const FIELDS = [
  ['head', 0, 0.395, 0, 1], ['red', 0.3, 0.56, 0, 0.215], ['orange', 0.56, 0.775, 0, 0.215], ['white', 0.775, 1, 0, 0.215],
  ['head', 0.395, 0.62, 0.395, 0.85], ['white', 0.62, 1, 0.215, 0.45], ['orange', 0.62, 1, 0.45, 0.65], ['red', 0.62, 1, 0.65, 0.85],
  ['white', 0.395, 0.595, 0.85, 1], ['orange', 0.595, 0.795, 0.85, 1], ['red', 0.795, 1, 0.85, 1],
];

const sub = (a, b) => a.map((v, k) => v - b[k]);
const dot = (a, b) => a.reduce((s, v, k) => s + v * b[k], 0);
const through = (m, [x, y, z], w) => [0, 1, 2].map((k) => m[k] * x + m[4 + k] * y + m[8 + k] * z + m[12 + k] * w);
const unit = (v) => {
  const l = Math.hypot(...v) || 1;
  return v.map((x) => x / l);
};

/** All triangles of a node, in the world: three corners each, with place, normal and place in the picture. */
function triangles(node) {
  const m = node.getWorldMatrix();
  const list = [];
  for (const p of node.getMesh().listPrimitives()) {
    const [pos, nor, uv, col] = ['POSITION', 'NORMAL', 'TEXCOORD_0', 'COLOR_0'].map((s) => p.getAttribute(s));
    const index = p.getIndices();
    const corner = (i) => ({ p: through(m, pos.getElement(i, []), 1), n: unit(through(m, nor.getElement(i, []), 0)), uv: uv?.getElement(i, []) ?? [0, 0], k: col?.getElement(i, []) });
    for (let i = 0; i < index.getCount(); i += 3) list.push([0, 1, 2].map((k) => corner(index.getScalar(i + k))));
  }
  return list;
}
const bounds = (list) => {
  const b = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
  for (const t of list) for (const c of t) for (let k = 0; k < 3; k++) (b[k] = Math.min(b[k], c.p[k])), (b[k + 3] = Math.max(b[k + 3], c.p[k]));
  return b;
};
const middle = (list) => {
  const b = bounds(list);
  return [0, 1, 2].map((k) => (b[k] + b[k + 3]) / 2);
};
const colourAt = (t) => {
  const [u, v] = [0, 1].map((k) => (t[0].uv[k] + t[1].uv[k] + t[2].uv[k]) / 3);
  return FIELDS.findLast(([, u0, u1, v0, v1]) => u >= u0 && u < u1 && v >= v0 && v < v1)?.[0] ?? 'none';
};

/** Reads one car of the pack and stands it at the origin, facing +z. */
function fromPack(pack, name, scale) {
  const nodes = pack.getRoot().listNodes().filter((n) => n.getMesh());
  const of = (role) => nodes.find((n) => n.getName().toLowerCase().startsWith(`${name.toLowerCase()} body_${role}`));
  const [body, glass, lamps] = ['body', 'glass', 'optics'].map(of);
  const [skin, panes, lights] = [body, glass, lamps].map(triangles);
  const c = middle(skin);
  const wheels = nodes
    .filter((n) => /^wheel_.*_whee[lk]_/i.test(n.getName()))
    .map((node) => ({ node, list: triangles(node) }))
    .map((w) => ({ ...w, at: middle(w.list) }))
    .sort((a, b) => Math.hypot(a.at[0] - c[0], a.at[2] - c[2]) - Math.hypot(b.at[0] - c[0], b.at[2] - c[2]))
    .slice(0, 4);
  // The nearest other wheel is on the same axle; the lamps say which end is the front.
  const [w0, ...rest] = wheels;
  const mate = rest.sort((a, b) => Math.hypot(...sub(a.at, w0.at)) - Math.hypot(...sub(b.at, w0.at)))[0];
  const across = unit(sub(mate.at, w0.at).map((v, k) => (k === 1 ? 0 : v)));
  let fwd = [-across[2], 0, across[0]];
  const lean = (kind) => {
    const l = lights.filter((t) => colourAt(t) === kind);
    return l.reduce((s, t) => s + dot(sub(t[0].p, c), fwd), 0) / Math.max(1, l.length);
  };
  if (lean('head') < lean('red')) fwd = fwd.map((v) => -v);
  const left = [fwd[2], 0, -fwd[0]];
  const ground = Math.min(...wheels.map((w) => bounds(w.list)[1]));
  // Mirrored, so the corners go round the other way.
  const turn = (list) => list.map((t) => [0, 2, 1].map((k) => t[k]).map(({ p, n, uv }) => {
    const d = sub(p, c);
    return { p: [-dot(d, left) * scale, (p[1] - ground) * scale, dot(d, fwd) * scale], n: [-dot(n, left), n[1], dot(n, fwd)], uv };
  }));
  const hubs = wheels.map((w) => ({ list: turn(w.list), node: w.node }));
  return { skin: turn(skin), panes: turn(panes), lights: turn(lights), hubs, material: body.getMesh().listPrimitives()[0].getMaterial(), wheel: wheels[0].node.getMesh().listPrimitives()[0].getMaterial() };
}

/** Takes one of the working vehicles as it is. */
async function fromVehicle(io, id) {
  const root = (await io.read(`${TO}/vehicles/${id}.glb`)).getRoot();
  const nodes = root.listNodes();
  const list = (name) => nodes.filter((n) => n.getName() === name && n.getMesh()).flatMap(triangles);
  const hubs = nodes.filter((n) => /^Wheel.*Mesh$/.test(n.getName())).map((n) => ({ list: triangles(n) }));
  const material = nodes.find((n) => n.getName() === 'Body').getMesh().listPrimitives()[0].getMaterial();
  const skin = list('Body');
  const mid = middle(skin)[2];
  const all = { skin, panes: list('Glass'), lights: list('Lamps') };
  for (const l of [...Object.values(all), ...hubs.map((h) => h.list)]) for (const t of l) for (const c of t) c.p[2] -= mid;
  return { ...all, hubs, material, wheel: material, coloured: true };
}

/** The picture of a car's skin. Paint keeps only its shading (red) and where it is (green), so that it can have any colour. */
async function skinPicture(car, name) {
  const size = 512;
  const raw = async (t) => {
    const { data } = await sharp(Buffer.from(t.getImage())).removeAlpha().resize(size, size, { kernel: 'cubic' }).raw().toBuffer({ resolveWithObject: true });
    return data;
  };
  const colour = await raw(car.material.getBaseColorTexture());
  if (car.coloured) return sharp(colour, { raw: { width: size, height: size, channels: 3 } }).webp({ quality: 84 }).toBuffer();
  const make = await raw(car.material.getMetallicRoughnessTexture());
  const linear = (v) => (v / 255) ** 2.2;
  const lum = (i) => 0.3 * linear(colour[i]) + 0.5 * linear(colour[i + 1]) + 0.2 * linear(colour[i + 2]);
  const painted = (i) => make[i + 1] > 12 && make[i + 1] < 42;
  const tones = [];
  for (let i = 0; i < colour.length; i += 3) if (painted(i)) tones.push(lum(i));
  tones.sort((a, b) => a - b);
  const full = tones[Math.floor(tones.length * 0.7)];
  const out = Buffer.alloc(colour.length);
  for (let i = 0; i < colour.length; i += 3) {
    const on = painted(i);
    out[i] = 255 * Math.min(1, Math.sqrt(on ? Math.min(1, lum(i) / full) * 0.9 : lum(i)));
    out[i + 1] = on ? 255 : 0;
    out[i + 2] = Math.max(0, Math.min(255, make[i + 1])); // how rough
  }
  console.log(name, 'painted', (tones.length / size / size).toFixed(2));
  return sharp(out, { raw: { width: size, height: size, channels: 3 } }).webp({ quality: 88, smartSubsample: true }).toBuffer();
}

/** Where a number plate fits: the flattest upright place on the middle line at one end. */
function plate(rays, box, end, low, high) {
  const far = (x, y) => {
    let [a, b] = [0, 1.2];
    const from = [x, y, end > 0 ? box[5] + 0.3 : box[2] - 0.3];
    if (!rays.hit(from, [0, 0, -end])) return null;
    // Halving the length of the ray finds where it ends.
    for (let i = 0; i < 12; i++) {
      const m = (a + b) / 2;
      const o = [x, y, from[2] - end * m];
      if (rays.hit(o, [0, 0, -end])) a = m;
      else b = m;
    }
    return from[2] - end * a;
  };
  let best = null;
  for (let y = low; y <= high; y += 0.02) {
    const z = [-0.24, 0, 0.24].flatMap((x) => [-0.05, 0.05].map((d) => far(x, y + d)));
    if (z.includes(null)) continue;
    const spread = Math.max(...z) - Math.min(...z);
    const out = end > 0 ? Math.max(...z) : Math.min(...z);
    const cost = spread + 0.25 * Math.abs(out - (end > 0 ? box[5] : box[2]));
    if (!best || cost < best.cost) best = { cost, y, z: out + end * 0.008 };
  }
  return best;
}

const pack = process.argv[2];
await Promise.all([MeshoptDecoder.ready, MeshoptEncoder.ready, MeshoptSimplifier.ready]);
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder });
const source = await io.read(pack);
const doc = new Document();
const buffer = doc.createBuffer();
const scene = doc.createScene('traffic');

/** Corners that are the same are stored once. */
function join(corners) {
  const known = new Map();
  const list = [];
  const index = corners.map((c) => {
    const key = [...c.p.map((v) => Math.round(v * 5000)), ...c.n.map((v) => Math.round(v * 60)), ...c.uv.map((v) => Math.round(v * 4096)), ...c.k].join();
    if (!known.has(key)) known.set(key, list.push(c) - 1);
    return known.get(key);
  });
  return { list, index };
}
function add(name, { list, index }, material) {
  const data = (type, array, normal = false) => doc.createAccessor().setType(type).setArray(array).setNormalized(normal).setBuffer(buffer);
  const p = doc.createPrimitive().setMaterial(material)
    .setAttribute('POSITION', data('VEC3', Float32Array.from(list.flatMap((c) => c.p))))
    .setAttribute('NORMAL', data('VEC3', Float32Array.from(list.flatMap((c) => c.n))))
    .setAttribute('TEXCOORD_0', data('VEC2', Float32Array.from(list.flatMap((c) => c.uv))))
    .setAttribute('COLOR_0', data('VEC4', Uint8Array.from(list.flatMap((c) => c.k)), true))
    .setIndices(data('SCALAR', Uint16Array.from(index)));
  scene.addChild(doc.createNode(name).setMesh(doc.createMesh(name).addPrimitive(p)));
}
/** A simpler version of a shape that uses some of the same corners. */
function simpler({ list, index }, most, fault) {
  const pos = Float32Array.from(list.flatMap((c) => c.p));
  const [few] = MeshoptSimplifier.simplifyWithAttributes(Uint32Array.from(index), pos, 3, Float32Array.from(list.flatMap((c) => c.n)), 3, [0.3, 0.3, 0.3], null, most * 3, fault, ['Permissive', 'Prune']);
  return join([...few].map((i) => list[i]));
}

const table = [];
for (const [name, from, scale] of [...CARS, ['taxi'], ['van'], ['bus']]) {
  const car = from ? fromPack(source, from, scale) : await fromVehicle(io, name);
  const box = bounds(car.skin);
  const flat = (l) => Float32Array.from(l.flatMap((t) => t.flatMap((c) => c.p)));
  const rays = new Rays(flat([...car.skin, ...car.panes]));
  const known = new Map();
  const open = ({ p, n }) => {
    const key = [...p.map((v) => Math.round(v * 500)), ...n.map((v) => Math.round(v * 10))].join();
    if (!known.has(key)) known.set(key, above(unit(n)).filter((d) => !rays.hit(p.map((v, k) => v + n[k] * 0.015), d)).length / 64);
    return Math.round(known.get(key) * 255);
  };
  const corners = [];
  for (const t of car.skin) for (const c of t) corners.push({ ...c, k: [PART.body * 50, open(c), 0, 255] });
  for (const t of car.panes) for (const c of t) corners.push({ ...c, k: [PART.glass * 50, 255, 0, 255] });
  for (const t of car.lights) {
    const colour = colourAt(t);
    const [x, , z] = t[0].p;
    const side = x > 0 ? LAMP.left : LAMP.right;
    const kind = z > 0 ? (colour === 'head' ? LAMP.head : colour === 'orange' ? side : LAMP.dead) : colour === 'red' ? LAMP.tail : colour === 'orange' ? side : colour === 'white' ? LAMP.reverse : LAMP.dead;
    for (const c of t) corners.push({ ...c, k: [PART.lamp * 50, 255, kind * 16, 255] });
  }
  if (from)
    for (const [end, low, high] of [[1, 0.3, 0.6], [-1, 0.36, 0.95]]) {
      const at = plate(rays, box, end, low, high);
      if (!at) continue;
      const q = (u, v) => ({ p: [end * (u - 0.5) * 0.52, at.y + (0.5 - v) * 0.112, at.z], n: [0, 0, end], uv: [u, v], k: [PART.plate * 50, 255, 0, 255] });
      const [a, b, c, d] = [q(0, 0), q(1, 0), q(1, 1), q(0, 1)];
      corners.push(a, d, c, a, c, b);
    }
  const near = join(corners);
  const picture = (n, bytes) => doc.createTexture(n).setImage(bytes).setMimeType('image/webp');
  const skin = doc.createMaterial(name).setBaseColorTexture(picture(name, await skinPicture(car, name)));
  add(name, near, skin);
  const far = simpler(near, name === 'bus' ? 1200 : 900, 0.03);
  add(`${name}-far`, far, skin);

  // One wheel on the left with its middle at the origin and radius 1; the axle keeps its length in radii.
  const hubs = car.hubs.map(({ list }) => ({ list, at: middle(list), box: bounds(list) })).sort((a, b) => b.at[2] - a.at[2]);
  const one = hubs.find((h) => h.at[0] > 0);
  const radius = (one.box[4] - one.box[1]) / 2;
  const wheel = join(one.list.flat().map((c) => ({ ...c, p: sub(c.p, one.at).map((v) => v / radius), k: [0, 255, 0, 255] })));
  const rim = from ? doc.createMaterial(`${name}-wheel`).setBaseColorTexture(picture(`${name}-wheel`, await sharp(Buffer.from(car.wheel.getBaseColorTexture().getImage())).removeAlpha().resize(256, 256).webp({ quality: 82 }).toBuffer())) : skin;
  add(`${name}-wheel`, wheel, rim);
  const [front, rear] = [hubs[0].at[2], hubs.at(-1).at[2]];
  // Beside the mirrors, which stick out: how wide the body is at the wheels.
  const wide = 2 * Math.max(...car.skin.flat().filter((c) => c.p[1] < 0.7).map((c) => Math.abs(c.p[0])));
  const glass = bounds(car.panes);
  table.push({ name, length: +(box[5] - box[2]).toFixed(2), width: +wide.toFixed(2), height: +box[4].toFixed(2), wheel: +radius.toFixed(3), axleF: +front.toFixed(2), axleR: +rear.toFixed(2), track: +Math.abs(one.at[0]).toFixed(2), glass: glass.map((v) => +v.toFixed(2)).join(' '), near: near.index.length / 3, far: far.index.length / 3, wheelTriangles: wheel.index.length / 3 });
}
await doc.transform(meshopt({ encoder: MeshoptEncoder, level: 'medium' }));
await io.write(`${TO}/traffic.glb`, doc);
console.table(table);
