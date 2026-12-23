import * as THREE from 'three';
import { lit } from '../core/lit.ts';
import { Rng } from '../core/rng.ts';
import { OPENINGS } from './facade.ts';
import { GeoBuilder, type P2 } from './geometry.ts';
import type { Photo } from './roads.ts';

// The ground floor along the pavements: shops with glass fronts, doors, name boards, awnings and
// hanging signs. All names are made up.

type RGB = readonly [number, number, number];

/** In the order of the pictures in rooms.webp. */
export const KINDS = ['cafe', 'clothes', 'bookshop', 'grocer', 'phones', 'bakery', 'furniture', 'bank'] as const;
const NAMES: readonly (readonly (readonly [string, string])[])[] = [
  [['NORTHFIELD COFFEE', '600 40px "Avenir Next", sans-serif'], ['Blue Door Café', '600 44px "Futura", sans-serif'], ['little cup', '500 50px "Avenir Next", sans-serif'], ['ROAST & CO', '700 42px "Gill Sans", sans-serif']],
  [['studio nine', '400 48px "Helvetica Neue", sans-serif'], ['MARLOWE', '500 44px "Avenir Next", sans-serif'], ['Thread & Tide', 'italic 600 46px "Baskerville", serif'], ['HALDEN', '700 46px "Futura", sans-serif']],
  [['PAGE & SPINE', '700 42px Georgia, serif'], ['Quarto Books', '600 46px "Baskerville", serif'], ['FOX LANE BOOKS', '700 40px "Rockwell", serif'], ['Inkwell', 'italic 600 50px Georgia, serif']],
  [['THE CORNER GROCER', '600 38px "Rockwell", serif'], ['fresh lane', '700 50px "Avenir Next", sans-serif'], ['GREENFOLD MARKET', '700 40px "Gill Sans", sans-serif'], ['Daily Basket', '700 46px "Helvetica Neue", sans-serif']],
  [['VOLT MOBILE', '800 42px "Avenir Next", sans-serif'], ['orbit', '500 52px "Futura", sans-serif'], ['Signal House', '600 44px "Helvetica Neue", sans-serif'], ['PIXEL & PINE', '600 42px "Avenir Next", sans-serif']],
  [['Harbour Bakery', 'italic 600 46px Georgia, serif'], ['CRUMB', '700 48px "Futura", sans-serif'], ['Old Mill Bread', '600 44px "Baskerville", serif'], ['golden crust', '600 48px "Avenir Next", sans-serif']],
  [['OAK & IRON', '700 44px "Copperplate", serif'], ['Nestwell', '500 50px "Avenir Next", sans-serif'], ['FORM STUDIO', '600 42px "Helvetica Neue", sans-serif'], ['Loft & Larder', '600 44px Georgia, serif']],
  [['MERIDIAN BANK', '600 42px "Gill Sans", sans-serif'], ['Northgate Savings', '600 42px "Helvetica Neue", sans-serif'], ['CITY & COUNTY', '700 42px Georgia, serif'], ['Harrow Trust', '600 46px "Baskerville", serif']],
];
const ROWS = 32;

/** Board, letters and frames, by kind of shop. */
const LOOKS: readonly (readonly { board: RGB; ink: RGB; trim: RGB }[])[] = [
  [{ board: [0.02, 0.05, 0.04], ink: [0.85, 0.78, 0.6], trim: [0.025, 0.06, 0.048] }, { board: [0.03, 0.07, 0.17], ink: [0.9, 0.9, 0.86], trim: [0.03, 0.075, 0.18] }],
  [{ board: [0.02, 0.02, 0.022], ink: [0.9, 0.9, 0.9], trim: [0.03, 0.03, 0.032] }, { board: [0.7, 0.68, 0.63], ink: [0.03, 0.03, 0.03], trim: [0.5, 0.49, 0.46] }],
  [{ board: [0.11, 0.02, 0.02], ink: [0.85, 0.72, 0.45], trim: [0.1, 0.02, 0.02] }, { board: [0.02, 0.045, 0.035], ink: [0.86, 0.8, 0.64], trim: [0.02, 0.05, 0.036] }],
  [{ board: [0.03, 0.13, 0.045], ink: [0.92, 0.92, 0.86], trim: [0.05, 0.055, 0.05] }, { board: [0.62, 0.6, 0.52], ink: [0.04, 0.16, 0.05], trim: [0.07, 0.07, 0.07] }],
  [{ board: [0.02, 0.022, 0.028], ink: [0.5, 0.85, 1.0], trim: [0.12, 0.125, 0.13] }, { board: [0.75, 0.75, 0.75], ink: [0.06, 0.06, 0.07], trim: [0.3, 0.3, 0.31] }],
  [{ board: [0.36, 0.09, 0.02], ink: [0.95, 0.88, 0.7], trim: [0.17, 0.09, 0.045] }, { board: [0.62, 0.5, 0.33], ink: [0.12, 0.05, 0.02], trim: [0.2, 0.12, 0.06] }],
  [{ board: [0.04, 0.045, 0.05], ink: [0.88, 0.85, 0.78], trim: [0.05, 0.055, 0.06] }, { board: [0.09, 0.1, 0.075], ink: [0.9, 0.88, 0.8], trim: [0.085, 0.09, 0.07] }],
  [{ board: [0.02, 0.05, 0.12], ink: [0.92, 0.92, 0.92], trim: [0.09, 0.09, 0.095] }, { board: [0.05, 0.05, 0.055], ink: [0.85, 0.75, 0.5], trim: [0.06, 0.055, 0.05] }],
];
const CLOTH: readonly (readonly [RGB, RGB])[] = [
  [[0.03, 0.09, 0.055], [0.62, 0.6, 0.54]],
  [[0.36, 0.035, 0.03], [0.66, 0.64, 0.58]],
  [[0.03, 0.055, 0.13], [0.64, 0.63, 0.6]],
  [[0.02, 0.02, 0.022], [0.02, 0.02, 0.022]],
  [[0.5, 0.36, 0.16], [0.68, 0.65, 0.58]],
  [[0.6, 0.57, 0.5], [0.6, 0.57, 0.5]],
];

export type ShopKind = (typeof KINDS)[number];
/** A place on the pavement in front of a shop. */
export interface ShopSpot {
  kind: ShopKind;
  /** As written on its sign. */
  name: string;
  x: number;
  z: number;
  /** Out of the shop. */
  nx: number;
  nz: number;
  width: number;
}

export class ShopBuilder {
  readonly front = new GeoBuilder();
  readonly sign = new GeoBuilder();
  readonly cloth = new GeoBuilder();
  readonly spots: ShopSpot[] = [];
  private last = -1;

  /** One side of a building, from `a` to `b` (outline order), `h` high. Stone parts go into `plain`, metal into `metal`. */
  row(a: P2, b: P2, y: number, h: number, wall: RGB, seed: number, plain: GeoBuilder, metal: GeoBuilder): void {
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const tx = (b[0] - a[0]) / len;
    const tz = (b[1] - a[1]) / len;
    const nx = -tz;
    const nz = tx;
    const rng = new Rng(Math.floor(seed * 7919 + a[0] * 31 + a[1] * 17) >>> 0);
    const count = Math.max(1, Math.round(len / 9.6));
    const U = len / count;
    const at = (u: number, out: number): [number, number] => [a[0] + tx * u + nx * out, a[1] + tz * u + nz * out];
    const along = Math.abs(tx) > 0.5;
    /** Box against the wall: middle, height, size along the wall, and how far it sticks out. */
    const block = (g: GeoBuilder, u: number, y0: number, w: number, high: number, from: number, to: number, bottom = false): void => {
      const [x, z] = at(u, (from + to) / 2);
      g.box(x, y0, z, along ? w : to - from, high, along ? to - from : w, 0, !bottom);
    };
    const stone: RGB = [wall[0] * 0.96, wall[1] * 0.96, wall[2] * 0.96];
    for (let i = 0; i <= count; i++) {
      plain.color = stone;
      const u = Math.min(len - 0.27, Math.max(0.27, i * U));
      block(plain, u, y, 0.52, h - 0.3, 0, 0.13);
      block(plain, u, y, 0.62, 0.34, 0, 0.17);
      block(plain, u, y + h - 0.62, 0.62, 0.3, 0, 0.2, true);
    }
    // A moulding closes the shops off from the storeys above.
    block(plain, len / 2, y + h - 0.32, len + 0.3, 0.16, 0, 0.24, true);
    block(plain, len / 2, y + h - 0.16, len + 0.5, 0.12, 0, 0.36, true);

    for (let i = 0; i < count; i++) {
      let kind = rng.int(0, KINDS.length - 1);
      if (kind === this.last) kind = (kind + rng.int(1, 6)) % KINDS.length;
      this.last = kind;
      const row = kind * 4 + rng.int(0, 3);
      const look = rng.pick(LOOKS[kind]!);
      const u0 = i * U;
      const door = rng.int(0, 2);
      const tone = rng.range(0, 40);
      const f = this.front;
      const put = (u: number, v: number): number => {
        const [x, z] = at(u0 + u, 0);
        const k = f.vertex(x, y + v, z, nx, 0, nz);
        f.attr('aFace', 4, u, v, U, h);
        f.attr('aShop', 4, kind, tone, door, row);
        f.attr('aTrim', 3, ...look.trim);
        f.attr('aWall', 3, ...wall);
        return k;
      };
      f.quad(put(0, 0), put(U, 0), put(U, h), put(0, h));

      // Name board.
      const w = U - 0.66;
      const y0 = y + h - 1.12;
      metal.color = [look.board[0] * 0.8, look.board[1] * 0.8, look.board[2] * 0.8];
      block(metal, u0 + U / 2, y0, w, 0.76, 0, 0.16, true);
      this.board(at(u0 + U / 2, 0.165), [tx, tz], [nx, nz], y0 + 0.38, w, 0.76, 8.6, row, look.board, look.ink);

      const cover = rng.next();
      const awning = kind === 0 || kind === 5 || kind === 3 ? cover < 0.8 : cover < 0.25;
      if (awning) this.awning(at, u0 + 0.36, u0 + U - 0.36, y + h - 1.16, tx, tz, nx, nz, rng);
      else if (cover > 0.62) {
        // Thin metal roof held by two rods.
        metal.color = [0.07, 0.07, 0.075];
        block(metal, u0 + U / 2, y + h - 1.26, w, 0.09, 0.02, 1.15, true);
        for (const k of [0.18, 0.82]) {
          const [x0, z0] = at(u0 + U * k, 0.16);
          const [x1, z1] = at(u0 + U * k, 1.05);
          metal.bar(new THREE.Vector3(x0, y + h - 0.5, z0), new THREE.Vector3(x1, y + h - 1.18, z1), 0.012, 5);
        }
      }
      // A small sign that hangs over the pavement.
      if (rng.chance(0.55)) {
        const u = u0 + (door === 2 ? 0.27 : U - 0.27);
        const s = rng.range(0.62, 0.82);
        const yy = y + h - 1.62;
        metal.color = [0.03, 0.03, 0.032];
        const [bx, bz] = at(u, 0.5 + s / 2);
        const [ex, ez] = at(u, 0.13);
        const [fx, fz] = at(u, 0.62 + s);
        metal.bar(new THREE.Vector3(ex, yy + 0.32, ez), new THREE.Vector3(fx, yy + 0.32, fz), 0.016, 6);
        metal.box(bx, yy - 0.27, bz, along ? 0.05 : s, 0.54, along ? s : 0.05, 0, false);
        for (const k of [-1, 1])
          this.board([bx + tx * 0.027 * k, bz + tz * 0.027 * k], [-nx * k, -nz * k], [tx * k, tz * k], yy, s, 0.54, 3.1, row, look.board, look.ink);
      }
      const [px, pz] = at(u0 + U / 2, 0);
      this.spots.push({ kind: KINDS[kind]!, name: NAMES.flat()[row]![0], x: px, z: pz, nx, nz, width: U });
    }
  }

  /** A flat board with a name on it; `span` is how wide a full row of letters would be, m. */
  private board(at: readonly [number, number], t: readonly [number, number], n: readonly [number, number], y: number, w: number, h: number, span: number, row: number, board: RGB, ink: RGB): void {
    const g = this.sign;
    g.color = board;
    const put = (u: number, v: number): number => {
      const k = g.vertex(at[0] + t[0] * u, y + v, at[1] + t[1] * u, n[0], 0, n[1], u, v);
      g.attr('aInk', 4, ...ink, row);
      g.attr('aSpan', 1, Math.min(span, w * 1.55));
      return k;
    };
    g.quad(put(-w / 2, -h / 2), put(w / 2, -h / 2), put(w / 2, h / 2), put(-w / 2, h / 2));
  }

  private awning(at: (u: number, out: number) => [number, number], u0: number, u1: number, y: number, tx: number, tz: number, nx: number, nz: number, rng: Rng): void {
    const g = this.cloth;
    const [one, two] = rng.pick(CLOTH);
    const out = rng.range(1.25, 1.6);
    const fall = rng.range(0.55, 0.8);
    const striped = rng.chance(0.6) ? 1 : 0;
    g.color = one;
    const l = Math.hypot(out, fall);
    const up = [(nx * fall) / l, out / l, (nz * fall) / l] as const;
    const put = (u: number, o: number, yy: number, n: readonly [number, number, number]): number => {
      const [x, z] = at(u, o);
      const k = g.vertex(x, yy, z, n[0], n[1], n[2], u, yy);
      g.attr('aTwo', 4, ...two, striped);
      return k;
    };
    // Cloth hangs a little between its ribs.
    const parts = 4;
    const line = (k: number): [number, number] => [0.16 + (out - 0.16) * k, y - fall * k - 0.05 * Math.sin(Math.PI * k)];
    for (let i = 0; i < parts; i++) {
      const [o0, y0] = line(i / parts);
      const [o1, y1] = line((i + 1) / parts);
      g.quad(put(u0, o1, y1, up), put(u1, o1, y1, up), put(u1, o0, y0, up), put(u0, o0, y0, up));
    }
    const front = [nx, 0, nz] as const;
    const e = y - fall;
    g.quad(put(u0, out, e - 0.24, front), put(u1, out, e - 0.24, front), put(u1, out, e, front), put(u0, out, e, front));
    for (const [u, k] of [[u0, -1], [u1, 1]] as const) {
      const side = [tx * k, 0, tz * k] as const;
      g.idx.push(put(u, 0.16, y, side), put(u, out, e, side), put(u, 0.16, e, side));
    }
  }
}

/** All names, white on black, one per row. */
function signTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = ROWS * 64;
  const g = c.getContext('2d')!;
  g.fillStyle = '#000';
  g.fillRect(0, 0, c.width, c.height);
  g.fillStyle = '#fff';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  NAMES.flat().forEach(([text, font], i) => {
    g.font = font;
    g.fillText(text, 512, i * 64 + 33);
  });
  const t = new THREE.CanvasTexture(c);
  t.flipY = false;
  t.anisotropy = 8;
  return t;
}

const FRONT = /* glsl */ `
{
  vec3 T = normalize(cross(vec3(0.0, 1.0, 0.0), G)), D = -V;
  vec3 r = vec3(dot(D, T), D.y, max(-dot(D, G), 0.02)), s = vec3(dot(uSunDir, T), uSunDir.y, dot(uSunDir, G));
  float fu = fwidth(vFace.x), fv = fwidth(vFace.y), U = vFace.z, H = vFace.w, kind = vShop.x, seed = vShop.y;
  vec2 p = vFace.xy, a0 = vec2(0.3, 0.5), a1 = vec2(U - 0.3, H - 1.14);
  float leaf = 0.95, dx = vShop.z < 0.5 ? a0.x + leaf + 0.12 : vShop.z < 1.5 ? U * 0.5 : a1.x - leaf - 0.12;
  float dep = 0.42 * smoothstep(0.4, 0.1, fu);
  vec2 go = r.xy / r.z * dep, q = p + go;
  // The door reaches down to the step, the windows stop above a low wall.
  float low = abs(p.x - dx) < leaf ? 0.03 : a0.y, lowq = abs(q.x - dx) < leaf ? 0.03 : a0.y;
  float hole = inBox(p.x, a0.x, a1.x, fu) * inBox(p.y, low, a1.y, fv);
  float pane = hole * inBox(q.x, a0.x, a1.x, fu) * inBox(q.y, lowq, a1.y, fv), reveal = hole - pane;
  bool door = abs(q.x - dx) < leaf && q.y < 2.5;

  float bar = max(1.0 - inBox(q.x, a0.x + 0.06, a1.x - 0.06, fu), 1.0 - inBox(q.y, lowq + (door ? 0.02 : 0.06), a1.y - 0.06, fv));
  bar = max(bar, strip(q.y, 2.54, 0.04, fv)); bar = max(bar, strip(abs(q.x - dx), leaf, 0.045, fu) * step(q.y, 2.54));
  float steel = 0.0;
  if (door) {
    float lx = abs(abs(q.x - dx) - leaf * 0.5);
    bar = max(bar, max(1.0 - inBox(lx, -1.0, leaf * 0.5 - 0.075, fu), 1.0 - inBox(q.y, 0.27, 2.4, fv)));
    steel = strip(abs(q.x - dx), 0.12, 0.014, fu) * inBox(q.y, 0.85, 1.55, fv);
  } else {
    float n_ = 1.9, mx = mod(abs(q.x - dx) - leaf, n_);
    bar = max(bar, strip(min(mx, n_ - mx), 0.0, 0.028, fu) * step(0.9, abs(q.x - dx) - leaf));
  }
  float glass = pane * (1.0 - bar) * (1.0 - steel), frame = pane - glass;

  // --- the shop
  vec3 room = vec3(U, 3.9, 7.0), ro = vec3(clamp(q.x, 0.02, U - 0.02), clamp(q.y, 0.02, 3.88), 0.0), hit = roomHit(ro, r * vec3(0.5, 1.0, 1.0), room);
  vec3 pic = roomPhoto(hit, room, vec2(mod(kind, 4.0) * 768.0, floor(kind * 0.25) * 480.0), vec2(768.0, 480.0), fract(seed * 3.7) > 0.5, fu);
  float shut = step(0.93, fract(seed * 5.3));
  vec3 inside = pic * (mix(0.2, 0.85, uNight) * (1.0 - 0.85 * shut * uNight) * vec3(1.0, 0.95, 0.88) + (1.0 - uNight) * 0.13 * exp(-hit.z * 0.4));
  if (s.z > 0.06 && uNight < 0.5) {
    vec2 o = hit.xy + s.xy / s.z * hit.z;
    inside += pic * uSunCol * 0.17 * inBox(o.x, a0.x, a1.x, 0.05) * inBox(o.y, a0.y, a1.y, 0.05) * smoothstep(-1.5, 1.5, vWPos.y - sunHeight(vWPos.xz + G.xz * 1.6));
  }
  // The name again in small white letters on the glass, and a sticker with the opening hours.
  float side = vShop.z < 1.5 ? 1.0 : -1.0;
  vec2 vt = vec2((q.x - (dx + side * 2.35)) / 3.4 + 0.5, (1.62 - q.y) / 0.2125);
  float vinyl = 0.0;
  if (vt.x > 0.0 && vt.x < 1.0 && vt.y > 0.0 && vt.y < 1.0 && kind != 7.0) vinyl = smoothstep(0.35, 0.65, texture2D(uSigns, vec2(vt.x, (vShop.w + 0.03 + vt.y * 0.94) / 32.0)).r) * 0.9;
  vec2 st = vec2(q.x - dx - 0.42, q.y - 1.62);
  float card = inBox(st.x, -0.1, 0.1, fu) * inBox(st.y, -0.14, 0.14, fv) * (door ? 1.0 : 0.0);
  card *= 1.0 - 0.8 * step(0.45, fract(st.y / 0.04)) * step(abs(st.x), 0.075) * smoothstep(0.02, 0.006, fv);

  // --- low wall and everything round the opening
  vec3 tex = texture2D(uConcrete, p / 3.4 + seed).rgb;
  float inTrim = inBox(p.x, a0.x - 0.02, a1.x + 0.02, fu) * step(p.y, a0.y + 0.02);
  vec3 body = mix(vWall * mix(0.7, 1.15, tex.r), vTrim * (0.85 + 0.3 * tex.r), inTrim);
  body *= 1.0 - 0.45 * inTrim * strip(abs(fract((p.x - a0.x) / 1.2) - 0.5) * 1.2, 0.5, 0.012, fu);
  body *= 1.0 - 0.4 * exp(-p.y * 5.0);

  vec3 mirror = vec3(0.09, 0.1, 0.1);
  color = mix(mix(body, vTrim, frame), vec3(0.7) * max(vinyl, card), glass);
  color = mix(color, vec3(0.62), steel * pane);
  metal = steel * pane;
  if (metal < 0.01) f0 = mix(vec3(0.04), mirror, glass);
  rough = mix(mix(0.75, 0.3, max(frame, inTrim * 0.8)), 0.04, glass);
  glow = glass * (1.0 - mirror) * inside * (1.0 - max(vinyl, card)) * vec3(0.95, 1.0, 0.98);
  if (hole > 0.0) {
    float k = 0.0;
    if (s.z > 0.02) { vec2 o = q + s.xy / s.z * dep; k = inBox(o.x, a0.x, a1.x, fu + 0.02) * inBox(o.y, 0.0, a1.y, fv + 0.02); }
    sunK *= mix(1.0, k, hole); occ *= 1.0 - 0.38 * hole;
  }
  vec3 rn = q.x < a0.x ? T : q.x > a1.x ? -T : q.y > a1.y ? vec3(0.0, -1.0, 0.0) : vec3(0.0, 1.0, 0.0);
  vec2 tilt = 0.005 * vec2(sin(p.y * 2.1 + seed), sin(floor((q.x - dx) / 1.9) * 5.0 + seed));
  N = normalize(mix(mix(G, rn, reveal), G + T * tilt.x + vec3(0.0, 1.0, 0.0) * tilt.y, pane));
}
`;

export function shopMaterials(wall: Photo, rooms: THREE.Texture): { front: THREE.Material; sign: THREE.Material; cloth: THREE.Material } {
  const signs = { value: signTexture() };
  return {
    front: lit({
      key: 'shop',
      mirror: 'city',
      uniforms: { uConcrete: { value: wall.c }, uConcreteN: { value: wall.n }, uRooms: { value: rooms }, uSigns: signs },
      vertexPars: 'attribute vec4 aFace, aShop; attribute vec3 aTrim, aWall; varying vec4 vFace; flat varying vec4 vShop; flat varying vec3 vTrim; flat varying vec3 vWall;',
      vertexMain: 'vFace = aFace; vShop = aShop; vTrim = aTrim; vWall = aWall;',
      fragmentPars: `varying vec4 vFace; flat varying vec4 vShop; flat varying vec3 vTrim; flat varying vec3 vWall; uniform sampler2D uSigns; ${OPENINGS}`,
      surface: FRONT,
    }),
    sign: lit({
      key: 'sign',
      rough: 0.42,
      vertexColors: true,
      uniforms: { uSigns: signs },
      vertexPars: 'attribute vec4 aInk; attribute float aSpan; varying vec2 vAt; flat varying vec4 vInk; flat varying float vSpan;',
      vertexMain: 'vAt = uv; vInk = aInk; vSpan = aSpan;',
      fragmentPars: /* glsl */ `varying vec2 vAt; flat varying vec4 vInk; flat varying float vSpan; uniform sampler2D uSigns;
        float letters(vec2 p){ vec2 u = vec2(p.x / vSpan + 0.5, 0.5 - p.y * 16.0 / vSpan); if (abs(u.x - 0.5) > 0.499 || abs(u.y - 0.5) > 0.47) return 0.0; return texture2D(uSigns, vec2(u.x, (vInk.w + u.y) / 32.0)).r * smoothstep(0.47, 0.41, abs(u.y - 0.5)); }`,
      surface: /* glsl */ `
      {
        // The letters stand 5 cm off the board, so they are looked at in three layers.
        vec3 T = normalize(cross(vec3(0.0, 1.0, 0.0), G)); float w = clamp(fwidth(vAt.x) * 110.0 / vSpan * 8.6, 0.06, 0.5), deep = vSpan * 0.0058;
        vec2 go = vec2(dot(-V, T), -V.y) / max(dot(V, G), 0.15) * deep, sh = vec2(dot(uSunDir, T), uSunDir.y) / max(dot(uSunDir, G), 0.2) * deep;
        float top = smoothstep(0.5 - w, 0.5 + w, letters(vAt - go)), sides = max(letters(vAt - go * 0.66), letters(vAt - go * 0.33)), body_ = smoothstep(0.5 - w, 0.5 + w, max(sides, letters(vAt)));
        float shade_ = smoothstep(0.3, 0.7, letters(vAt + sh)) * (1.0 - body_) * (1.0 - top);
        color = mix(mix(color, vInk.rgb * 0.4, body_), vInk.rgb, top);
        sunK = 1.0 - 0.75 * shade_;
        glow = vInk.rgb * (top * (0.12 + 2.3 * uNight) + (1.0 - top) * (0.02 + 0.28 * uNight) * smoothstep(0.0, 0.5, letters(vAt + vec2(0.0, 0.02))));
        rough = mix(0.45, 0.3, top);
      }`,
    }),
    cloth: lit({
      key: 'cloth',
      rough: 0.95,
      leaf: true,
      vertexColors: true,
      vertexPars: 'attribute vec4 aTwo; varying vec2 vAt; flat varying vec4 vTwo;',
      vertexMain: 'vAt = uv; vTwo = aTwo;',
      fragmentPars: 'varying vec2 vAt; flat varying vec4 vTwo;',
      surface: /* glsl */ `
        float fw = fwidth(vAt.x) / 0.44, line_ = clamp((0.25 - abs(fract(vAt.x / 0.44) - 0.5)) / max(fw, 1e-4) + 0.5, 0.0, 1.0);
        color = mix(color, vTwo.rgb, vTwo.w * mix(line_, 0.5, smoothstep(0.5, 1.5, fw))) * (0.82 + 0.25 * fbm(vAt * vec2(1.3, 4.0)));
        thin = 0.8;
        N = normalize(G + 0.05 * vec3(sin(vAt.x * 7.0), 0.0, sin(vAt.x * 7.0)));`,
      options: { side: THREE.DoubleSide },
    }),
  };
}
