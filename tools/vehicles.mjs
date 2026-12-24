// Cuts the pack of working vehicles into one small file for each, with separate wheels, glass, lamps and signs.
// The city drives on the left, so everything is mirrored: bus doors open to the pavement, and the driver sits on the
// right. Lengths are metres; x is left, y up, z forward; z = 0 lies in the middle between the axles.
import sharp from 'sharp';
import { Document } from '@gltf-transform/core';
import { dedup, meshopt, prune, textureCompress, weld } from '@gltf-transform/functions';
import { above, Rays } from './occlusion.mjs';

/** Name of the file, and of the vehicle in the pack. */
export const VEHICLES = {
  taxi: 'taxi',
  van: 'postvan',
  service: 'rdservtruck',
  police: 'police_sedan',
  tow: 'towtruck',
  ambulance: 'ambulance',
  schoolbus: 'school_bus',
  garbage: 'garbage_truck',
  bus: 'citybus',
  fire: 'fire_truck',
};

/** What a lamp is for. The game reads these numbers in `workVehicle.ts`. */
const KIND = { dead: 0, head: 1, tail: 2, left: 3, right: 4, flashA: 5, flashB: 6, marker: 7, reverse: 8, sign: 9 };

/** The lamps in the picture that all vehicles share: colour, then where it starts and ends (u, v). */
const LAMPS = [
  ['blue', 0, 0.3, 0, 0.185],
  ['red', 0.3, 0.66, 0, 0.185],
  ['blue', 0.66, 1, 0, 0.185],
  ['head', 0, 0.395, 0.185, 0.595],
  ['park', 0, 0.395, 0.595, 0.66],
  ['head', 0, 0.395, 0.66, 1],
  ['red', 0.395, 0.6, 0.185, 0.395],
  ['orange', 0.6, 0.8, 0.185, 0.395],
  ['white', 0.8, 1, 0.185, 0.395],
  ['head', 0.395, 0.65, 0.395, 0.85],
  ['white', 0.7, 1, 0.395, 0.55],
  ['orange', 0.7, 1, 0.55, 0.7],
  ['red', 0.7, 1, 0.7, 0.85],
  ['white', 0.395, 0.6, 0.85, 1],
  ['orange', 0.6, 0.795, 0.85, 1],
  ['red', 0.795, 1, 0.85, 1],
];

const middle = (b) => [0, 1, 2].map((k) => (b[k] + b[k + 3]) / 2);
const size = (b) => [0, 1, 2].map((k) => b[k + 3] - b[k]);
const empty = () => [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
const grow = (b, p) => {
  for (let k = 0; k < 3; k++) {
    b[k] = Math.min(b[k], p[k]);
    b[k + 3] = Math.max(b[k + 3], p[k]);
  }
};

/** All triangles below a node of the pack, as { role, material, v: [three corners], piece }. */
function read(node) {
  const list = [];
  let pieces = 0;
  const visit = (n, from) => {
    const t = n === node ? [0, 0, 0] : n.getTranslation();
    const at = from.map((v, k) => v + t[k]);
    for (const p of n.getMesh()?.listPrimitives() ?? []) {
      const material = p.getMaterial();
      const [pos, nor, tan, uv] = ['POSITION', 'NORMAL', 'TANGENT', 'TEXCOORD_0'].map((s) => p.getAttribute(s));
      const corner = (i) => {
        const [a, b, c, d] = [pos, nor, tan, uv].map((x) => x?.getElement(i, []) ?? null);
        return {
          p: [-(a[0] + at[0]) / 1000, (a[2] + at[2]) / 1000, -(a[1] + at[1]) / 1000],
          n: [-b[0], b[2], -b[1]],
          t: c ? [-c[0], c[2], -c[1], -c[3]] : [1, 0, 0, 1],
          uv: d,
        };
      };
      const all = Array.from({ length: pos.getCount() }, (_, i) => corner(i));
      // Corners in the same place belong together, and so does everything they hang on.
      const first = new Map();
      const up = all.map((c, i) => {
        const key = c.p.map((x) => Math.round(x * 10000)).join();
        if (!first.has(key)) first.set(key, i);
        return first.get(key);
      });
      const top = (i) => {
        while (up[i] !== i) i = up[i] = up[up[i]];
        return i;
      };
      const index = p.getIndices();
      for (let i = 0; i < index.getCount(); i += 3) {
        const [a, b, c] = [0, 1, 2].map((k) => top(index.getScalar(i + k)));
        up[b] = a;
        up[top(c)] = a;
      }
      const number = new Map();
      const name = material.getName();
      const role = /optics/i.test(name) ? 'lamps' : /decal/i.test(name) ? 'signs' : /glass/i.test(name) ? 'glass' : 'body';
      for (let i = 0; i < index.getCount(); i += 3) {
        // Mirrored, so the corners go round the other way.
        const v = [0, 2, 1].map((k) => all[index.getScalar(i + k)]).map((c) => ({ ...c, p: [...c.p] }));
        const root = top(index.getScalar(i));
        if (!number.has(root)) number.set(root, pieces++);
        list.push({ role, material, v, piece: number.get(root) });
      }
    }
    n.listChildren().forEach((c) => visit(c, at));
  };
  visit(node, [0, 0, 0]);
  return list;
}

/** Triangles by loose piece, each with its box and the area it takes in the picture. */
function piecesOf(list) {
  const by = new Map();
  for (const t of list) {
    if (!by.has(t.piece)) by.set(t.piece, { list: [], box: empty(), uv: [Infinity, Infinity, -Infinity, -Infinity] });
    const g = by.get(t.piece);
    g.list.push(t);
    for (const c of t.v) {
      grow(g.box, c.p);
      g.uv = [Math.min(g.uv[0], c.uv[0]), Math.min(g.uv[1], c.uv[1]), Math.max(g.uv[2], c.uv[0]), Math.max(g.uv[3], c.uv[1])];
    }
  }
  return [...by.values()];
}

/** Finds the wheels among the loose pieces of the body: round, thin, and standing on the ground. */
function wheelsOf(pieces) {
  const tyres = pieces.filter(({ box, list }) => {
    const [w, h, l] = size(box);
    return list.length > 200 && Math.abs(h - l) < 0.03 * h && h > 0.6 && h < 1.2 && w < h && Math.abs(box[1]) < 0.06;
  });
  const wheels = [];
  for (const t of tyres) {
    const [x, , z] = middle(t.box);
    const same = wheels.find((w) => w.left === x > 0 && Math.abs(w.at[2] - z) < 0.1);
    if (same) {
      same.box = same.box.map((v, k) => (k < 3 ? Math.min : Math.max)(v, t.box[k]));
      same.at[0] = (same.box[0] + same.box[3]) / 2;
    } else wheels.push({ left: x > 0, box: [...t.box], at: middle(t.box), radius: size(t.box)[1] / 2, pieces: [] });
  }
  for (const p of pieces) {
    const w = wheels.find(({ box, at }) => {
      const m = middle(p.box);
      return Math.sign(m[0]) === Math.sign(at[0]) && Math.abs(m[0]) >= 0.3 && [1, 2].every((k) => p.box[k] > box[k] - 0.02 && p.box[k + 3] < box[k + 3] + 0.02) && p.box[0] > box[0] - 0.15 && p.box[3] < box[3] + 0.15;
    });
    if (w) w.pieces.push(p);
  }
  return wheels;
}

/** Letters come out mirrored with the vehicle; this turns them round again, one sign at a time. */
function readable(pieces) {
  const signs = [];
  for (const p of pieces) {
    // A word over two doors is one sign.
    const [x, y, z] = middle(p.box);
    const twin = signs.find((s) => {
      const m = middle(s.box);
      return Math.abs(m[0] + x) < 0.02 && Math.abs(m[1] - y) < 0.01 && Math.abs(m[2] - z) < 0.01 && Math.abs(s.uv[1] - p.uv[1]) < 0.01 && (Math.abs(s.uv[2] - p.uv[0]) < 0.02 || Math.abs(s.uv[0] - p.uv[2]) < 0.02);
    });
    if (twin) {
      twin.list.push(...p.list);
      twin.uv = [Math.min(twin.uv[0], p.uv[0]), twin.uv[1], Math.max(twin.uv[2], p.uv[2]), twin.uv[3]];
    } else signs.push({ list: [...p.list], box: p.box, uv: p.uv });
  }
  for (const s of signs) for (const t of s.list) for (const c of t.v) c.uv = [s.uv[0] + s.uv[2] - c.uv[0], c.uv[1]];
}

/** What a triangle of a lamp is for, from its colour in the picture and its place on the vehicle. */
function purpose(id, t, box, ends) {
  const [u, v] = [0, 1].map((k) => (t.v[0].uv[k] + t.v[1].uv[k] + t.v[2].uv[k]) / 3);
  const colour = LAMPS.find(([, u0, u1, v0, v1]) => u >= u0 && u < u1 && v >= v0 && v < v1)?.[0] ?? 'none';
  const [x, y, z] = middle(box);
  const s = size(box);
  const [left, right] = [x > 0, x <= 0];
  const front = z > ends[1] - 0.8;
  const back = z < ends[0] + 0.4;
  const pair = left ? KIND.flashA : KIND.flashB;
  if (id === 'police' && y > 1.4) return pair;
  if ((id === 'tow' && y > 2.2) || (id === 'service' && y > 1.8)) return pair;
  if (id === 'ambulance' && (y > 2.2 || (front && colour === 'red'))) return y < 2.2 ? pair : colour === 'red' ? KIND.flashA : KIND.flashB;
  if (id === 'fire' && (y > 2.2 || (!back && (colour === 'red' || colour === 'white')))) return y > 2.35 ? pair : colour === 'red' ? KIND.flashA : KIND.flashB;
  if (id === 'schoolbus' && ((y > 2.2 && s[0] > 0.12) || Math.abs(x) > 1.15)) return Math.abs(x) > 1.15 ? (y > 1.35 ? KIND.flashA : KIND.flashB) : left === (colour === 'red') ? KIND.flashA : KIND.flashB;
  if (colour === 'head') return front ? KIND.head : KIND.dead;
  if (colour === 'park') return KIND.marker;
  if (colour === 'orange') return (front || back) && y < 1.6 && s[0] > 0.03 ? (left ? KIND.left : KIND.right) : KIND.marker;
  if (colour === 'red') return !back ? KIND.dead : id === 'fire' && Math.abs(x) > 0.85 ? (right ? KIND.right : KIND.left) : KIND.tail;
  if (colour === 'white') return back ? KIND.reverse : KIND.dead;
  return KIND.dead;
}

/** The picture of lamps that all vehicles share. */
export async function lamps({ pack, to }) {
  const m = pack.getRoot().listMaterials().find((x) => /optics/i.test(x.getName()));
  await sharp(Buffer.from(m.getBaseColorTexture().getImage())).webp({ quality: 80, smartSubsample: true }).toFile(`${to}/lamps.webp`);
}

/** Makes the file of one vehicle. `io` writes models, `encoder` packs them. */
export async function vehicle({ id, pack, io, encoder, to }) {
  const list = read(pack.getRoot().listNodes().find((n) => n.getName() === VEHICLES[id]));
  const of = (role) => list.filter((t) => t.role === role);
  const body = of('body');
  const wheels = wheelsOf(piecesOf(body)).sort((a, b) => b.at[2] - a.at[2]);
  const axles = [...new Set(wheels.map((w) => w.at[2].toFixed(1)))];
  if (wheels.length < 4 || wheels.length !== axles.length * 2) throw new Error(`${id}: ${wheels.length} wheels on ${axles.length} axles`);
  const rear = wheels.slice(2).reduce((s, w) => s + w.at[2], 0) / (wheels.length - 2);
  const shift = (wheels[0].at[2] + rear) / 2;
  for (const t of list) for (const c of t.v) c.p[2] -= shift;
  for (const w of wheels) w.at[2] -= shift;

  readable(piecesOf(of('signs')));
  const turning = new Set(wheels.flatMap((w) => w.pieces.flatMap((p) => p.list)));
  const still = body.filter((t) => !turning.has(t));
  const ends = still.reduce((e, t) => t.v.reduce(([a, b], c) => [Math.min(a, c.p[2]), Math.max(b, c.p[2])], e), [Infinity, -Infinity]);

  // Light bars are the glass on the roof; the rest are windows.
  const glass = piecesOf(of('glass'));
  const covers = glass.filter((g) => g.list.length === 62);
  const windows = glass.filter((g) => !covers.includes(g)).flatMap((g) => g.list);

  // How much light finds its way to each corner, and whether it lies in the cabin.
  const flat = (l) => Float32Array.from(l.flatMap((t) => t.v.flatMap((c) => c.p)));
  const solid = new Rays(flat(body));
  const panes = new Rays(flat(windows));
  const known = new Map();
  const light = (c) => {
    const key = [...c.p.map((v) => Math.round(v * 2000)), ...c.n.map((v) => Math.round(v * 20))].join();
    if (!known.has(key)) {
      const l = Math.hypot(...c.n) || 1;
      const n = c.n.map((v) => v / l);
      const o = c.p.map((v, k) => v + n[k] * 0.012);
      let [open, out] = [0, 0];
      for (const d of above(n)) {
        if (solid.hit(o, d)) continue;
        open++;
        if (!panes.hit(o, d)) out++;
      }
      known.set(key, [open / 64, Math.max(0, 1 - out / 6)]);
    }
    return known.get(key);
  };

  const doc = new Document();
  const buffer = doc.createBuffer();
  const scene = doc.createScene(id);
  const copy = (t) => t && doc.createTexture(t.getName()).setImage(t.getImage()).setMimeType(t.getMimeType());
  const make = (label) => doc.createMaterial(label);
  const old = body[0].material;
  const skin = make('Body')
    .setDoubleSided(old.getDoubleSided())
    .setBaseColorTexture(copy(old.getBaseColorTexture()))
    .setMetallicRoughnessTexture(copy(old.getMetallicRoughnessTexture()))
    .setNormalTexture(copy(old.getNormalTexture()));
  const mesh = (label, triangles, material, colour, parent = scene, at = [0, 0, 0]) => {
    if (triangles.length === 0) return;
    const all = triangles.flatMap((t) => t.v.map((c) => ({ c, k: colour(t, c) })));
    const data = (type, array, normal = false) => doc.createAccessor().setType(type).setArray(array).setNormalized(normal).setBuffer(buffer);
    const p = doc
      .createPrimitive()
      .setMaterial(material)
      .setAttribute('POSITION', data('VEC3', Float32Array.from(all.flatMap(({ c }) => c.p.map((v, k) => v - at[k])))))
      .setAttribute('NORMAL', data('VEC3', Float32Array.from(all.flatMap(({ c }) => c.n))))
      .setAttribute('TEXCOORD_0', data('VEC2', Float32Array.from(all.flatMap(({ c }) => c.uv))))
      .setAttribute('COLOR_0', data('VEC4', Uint8Array.from(all.flatMap(({ k }) => k)), true));
    if (material === skin) p.setAttribute('TANGENT', data('VEC4', Float32Array.from(all.flatMap(({ c }) => c.t))));
    parent.addChild(doc.createNode(label).setMesh(doc.createMesh(label).addPrimitive(p)));
  };

  // Red: open to the sky. Green: inside the cabin. Blue: what kind of lamp.
  const lit = (kind = () => 0) => (t, c) => [...light(c).map((v) => Math.round(v * 255)), kind(t) * 16, 255];
  mesh('Body', still, skin, lit());
  mesh('Glass', windows, make('Glass'), lit());
  const signs = of('signs');
  if (signs.length > 0) {
    const m = make('Signs').setAlphaMode('BLEND').setBaseColorTexture(copy(signs[0].material.getBaseColorTexture()));
    const display = (t) => (id === 'bus' && t.v[0].p[1] > 2.2 ? KIND.sign : 0);
    mesh('Signs', signs, m, lit(display));
  }
  const boxes = new Map(piecesOf(of('lamps')).flatMap((p) => p.list.map((t) => [t, p.box])));
  mesh('Lamps', of('lamps'), make('Lamps'), lit((t) => purpose(id, t, boxes.get(t), ends)));
  const side = (t) => (t.v[0].p[0] > 0 ? KIND.flashA : KIND.flashB);
  mesh('Cover', covers.flatMap((c) => c.list), make('Cover'), (t) => [255, 0, side(t) * 16, 255]);
  wheels.forEach((w, i) => {
    const label = `Wheel${i < 2 ? 'Front' : i < 4 ? 'Rear' : 'Last'}${w.left ? 'L' : 'R'}`;
    const hub = doc.createNode(label).setTranslation(w.at);
    scene.addChild(hub);
    mesh(`${label}Mesh`, w.pieces.flatMap((p) => p.list), skin, () => [255, 0, 0, 255], hub, w.at);
  });

  await doc.transform(
    dedup(),
    weld(),
    prune({ keepLeaves: true, keepAttributes: true }),
    textureCompress({ encoder: sharp, targetFormat: 'webp', slots: /^(baseColor|normal)Texture$/, quality: 84 }),
    textureCompress({ encoder: sharp, targetFormat: 'webp', slots: /^metallicRoughnessTexture$/, resize: [512, 512], lossless: true }),
    meshopt({ encoder, level: 'medium' }),
  );
  await io.write(`${to}/${id}.glb`, doc);

  const box = empty();
  for (const t of still) for (const c of t.v) grow(box, c.p);
  const big = piecesOf(still).sort((a, b) => b.list.length - a.list.length)[0].box;
  console.log(
    id.padEnd(10),
    `${list.length} triangles, length ${(ends[1] - ends[0]).toFixed(2)} (${ends.map((v) => v.toFixed(2)).join(' to ')}), width ${size(big)[0].toFixed(2)}, height ${box[4].toFixed(2)},`,
    `wheelbase ${(wheels[0].at[2] - rear + shift).toFixed(2)}, wheels ${wheels[0].radius.toFixed(3)} at ${Math.abs(wheels[0].at[0]).toFixed(2)} and ${Math.abs(wheels[2].at[0]).toFixed(2)}`,
  );
}
