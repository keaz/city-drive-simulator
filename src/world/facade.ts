import * as THREE from 'three';
import { enhance } from '../core/materials.ts';
import { GeoBuilder, type P2 } from './geometry.ts';

// Building walls are plain surfaces; this shader cuts real-looking windows into them: recessed
// frames, reflecting panes, blinds, and rooms behind the glass with their own depth and lamps.

export interface FacadeStyle {
  bay: number; // window spacing, m
  floor: number; // storey height, m
  /** Wall left at the side, below and above each window, and how deep the window sits (m). */
  side: number;
  sill: number;
  head: number;
  depth: number;
  panes: number;
  wall: readonly [number, number, number];
  rough: number;
  glass: readonly [number, number, number]; // mirror strength and tint
  /** 0 homes, 1 offices: how rooms look and when their lamps are on. */
  office: number;
}

export class FacadeBuilder {
  readonly geo = new GeoBuilder();

  /** Walls round an outline. Returns the true top (whole storeys above the shops). */
  walls(points: readonly P2[], y0: number, floors: number, s: FacadeStyle, seed: number, shop = 0, smooth = false): number {
    const top = y0 + shop + floors * s.floor;
    const total = points.reduce((l, p, i) => {
      const q = points[(i + 1) % points.length] as P2;
      return l + Math.hypot(q[0] - p[0], q[1] - p[1]);
    }, 0);
    let run = 0;
    points.forEach((p, i) => {
      const n = points.length;
      const q = points[(i + 1) % n] as P2;
      const len = Math.hypot(q[0] - p[0], q[1] - p[1]);
      if (len < 1e-3) return;
      const width = smooth ? total : len;
      const u0 = smooth ? run : 0;
      const bay = width / Math.max(1, Math.round(width / s.bay));
      const normal = (a: P2, b: P2): [number, number] => {
        const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
        return [-(b[1] - a[1]) / l, (b[0] - a[0]) / l];
      };
      const here = normal(p, q);
      const mix = (o: [number, number]): [number, number] => {
        const x = here[0] + o[0];
        const z = here[1] + o[1];
        const l = Math.hypot(x, z) || 1;
        return [x / l, z / l];
      };
      const na = smooth ? mix(normal(points[(i + n - 1) % n] as P2, p)) : here;
      const nb = smooth ? mix(normal(q, points[(i + 2) % n] as P2)) : here;
      const g = this.geo;
      const put = (pt: P2, y: number, u: number, nn: [number, number]): number => {
        const k = g.vertex(pt[0], y, pt[1], nn[0], 0, nn[1], u, y);
        g.attr('aFace', 4, u, y - y0, width, top - y0);
        g.attr('aGrid', 4, bay, s.floor, seed, shop);
        g.attr('aWin', 4, Math.min(s.side, bay * 0.45), s.sill, s.head, s.depth);
        g.attr('aGlass', 4, ...s.glass, s.panes + s.office * 10);
        g.attr('aWall', 4, ...s.wall, s.rough);
        return k;
      };
      g.quad(put(p, y0, u0, na), put(q, y0, u0 + len, nb), put(q, top, u0 + len, nb), put(p, top, u0, na));
      run += len;
    });
    return top;
  }
}

const PARS = /* glsl */ `
varying vec4 vFace; varying vec3 vWN;
flat varying vec4 vGrid; flat varying vec4 vWin; flat varying vec4 vGlass; flat varying vec4 vWall;
uniform sampler2D uConcrete, uConcreteN, uSigns;
float inBox(float v, float a, float b, float f){ return clamp(min(v-a, b-v)/max(f,1e-4)+0.5, 0.0, 1.0); }
`;

const SURFACE = /* glsl */ `
{
  vec3 wn = normalize(vWN);
  vec3 T = normalize(cross(vec3(0.0,1.0,0.0), wn));
  vec3 V = normalize(vWPos - cameraPosition);
  vec3 r = vec3(dot(V,T), V.y, max(-dot(V,wn), 0.02));
  float fu = fwidth(vFace.x), fv = fwidth(vFace.y);
  float seed = vGrid.z;
  bool shop = vFace.y < vGrid.w;
  bool office = vGlass.w >= 10.0;
  float panes = office ? vGlass.w - 10.0 : vGlass.w;
  float bay = shop ? vFace.z / max(1.0, floor(vFace.z / 5.5 + 0.5)) : vGrid.x;
  float fl = shop ? vGrid.w : vGrid.y;
  vec4 win = shop ? vec4(0.28, 0.35, 1.15, 0.4) : vWin;
  if (shop) panes = 3.0;
  vec2 c = vec2(vFace.x / bay, (vFace.y - (shop ? 0.0 : vGrid.w)) / fl);
  vec2 id = floor(c) + vec2(0.0, shop ? 0.0 : 1.0);
  vec2 p = fract(c) * vec2(bay, fl);
  // A shop is one room behind two windows; everything else has a room per window.
  float second = shop ? mod(id.x, 2.0) : 0.0;
  vec2 rid = id - vec2(second, 0.0) + seed * vec2(17.0, 31.0);
  float h = hash21(rid), h2 = hash21(rid + 41.3), h3 = hash21(rid + 87.7);

  // --- wall
  vec2 tuv = vec2(vFace.x, vFace.y) / 3.4 + seed;
  vec3 tex = texture2D(uConcrete, tuv).rgb;
  float lum = dot(tex, vec3(0.333)) / 0.42;
  float grime = fbm(vec2(vFace.x * 0.55 + seed * 9.0, vFace.y * 0.045)) + 0.35 * exp(-vFace.y * 0.35);
  vec3 wall = vWall.rgb * mix(1.0, lum, 0.55) * (1.08 - 0.42 * grime);
  float joint = max(inBox(p.y, -0.012, 0.012, fv), inBox(min(p.x, bay - p.x), -1.0, 0.009, fu));
  wall *= 1.0 - 0.45 * joint * step(0.2, vWall.a);
  vec3 wallN = texture2D(uConcreteN, tuv).xyz * 2.0 - 1.0;
  float near = smoothstep(0.03, 0.006, fu);
  vec3 nrm = normalize(wn + (T * wallN.x + vec3(0.0,1.0,0.0) * wallN.y) * 0.5 * near * step(0.35, vWall.a));

  // --- window opening, seen in depth
  float hole = inBox(p.x, win.x, bay - win.x, fu) * inBox(p.y, win.y, fl - win.z, fv);
  if (win.x < 0.001) hole = inBox(p.y, win.y, fl - win.z, fv);
  vec2 q = p + r.xy / r.z * win.w * smoothstep(0.35, 0.1, fu);
  float ex = win.x < 0.001 ? 1.0 : inBox(q.x, win.x, bay - win.x, fu);
  float pane = hole * ex * inBox(q.y, win.y, fl - win.z, fv);
  float reveal = hole - pane;
  bool under = q.y > fl - win.z;

  // --- frame and glazing bars
  vec2 g0 = vec2(win.x, win.y), g1 = vec2(bay - win.x, fl - win.z);
  float pw = (g1.x - g0.x) / max(panes, 1.0);
  float px = mod(q.x - g0.x, pw);
  float bar = 1.0 - inBox(px, 0.028, pw - 0.028, fu);
  bar = max(bar, 1.0 - inBox(q.y, g0.y + 0.045, g1.y - 0.045, fv));
  if (shop) bar = max(bar, inBox(q.y, fl - win.z - 0.75, fl - win.z - 0.69, fv));
  float glass = pane * (1.0 - bar);
  float frame = pane - glass;

  // --- the room behind
  vec3 room = vec3(shop ? 2.0 * bay : bay, fl - 0.35, shop ? 7.0 : (office ? 6.5 : 4.2) + 2.0 * h2);
  vec3 ro = vec3(clamp(q.x + second * bay, 0.01, room.x - 0.01), clamp(q.y, 0.01, room.y - 0.01), 0.0);
  vec3 rd = vec3(abs(r.x) < 1e-3 ? 1e-3 : r.x, abs(r.y) < 1e-3 ? 1e-3 : r.y, r.z);
  vec3 tt = (step(0.0, rd) * room - ro) / rd;
  float tm = min(tt.x, min(tt.y, tt.z));
  vec3 hp = ro + rd * tm;
  vec3 paint = office ? mix(vec3(0.62,0.63,0.63), vec3(0.5,0.45,0.38), step(0.75, h)) :
    mix(vec3(0.68,0.62,0.52), hash23(rid) * 0.5 + 0.25, step(0.6, h) * 0.5);
  vec3 inside; float lampSpot = 0.0;
  bool back = tt.z <= min(tt.x, tt.y);
  if (back || tt.x < tt.y) {
    inside = paint * (back ? 0.85 : 0.7);
    float along = back ? hp.x : hp.z + 3.7 + 9.0 * step(0.0, rd.x);
    if (shop) {
      // Lined with shelves, panels or a painted wall, different in every shop.
      vec3 base = mix(vec3(0.52, 0.45, 0.37), hash23(vec2(floor(id.x / 2.0), seed)) * 0.6 + 0.12, 0.34);
      vec2 sc2 = vec2(along / 0.3, hp.y / 0.48) / (0.75 + 1.3 * fract(h * 7.0)); vec2 si = floor(sc2), sf = fract(sc2);
      float sh = hash21(si + rid * 2.3);
      vec3 stock = mix(vec3(0.07), mix(vec3(hash21(si + rid * 5.0)), hash23(si + rid * 5.0), 0.45) * 0.5 + 0.08, step(sf.y, 0.3 + 0.55 * sh) * step(abs(sf.x - 0.5), 0.26 + 0.2 * fract(sh * 5.0)));
      stock = mix(vec3(0.16, 0.12, 0.09), stock, step(0.09, sf.y));
      inside = mix(base * (0.75 + 0.25 * step(0.02, abs(fract(along / 0.9) - 0.5))), stock, step(back ? 0.4 : 0.15, h2) * step(hp.y, 2.3));
    }
    // Furniture and pictures along the back wall.
    if (back) {
    vec2 fcell = vec2(hp.x / 0.8, hp.y / 0.55);
    float fh = hash21(floor(fcell) + rid * 3.1);
    float low = step(hp.y, 0.75 + 0.9 * step(0.6, h3));
    if (!shop) inside = mix(inside, hash23(floor(fcell.xx) + rid) * 0.35 + 0.05, low * step(0.35, fh) * 0.85);
    inside = mix(inside, hash23(rid + 5.0) * 0.6, inBox(hp.x, bay*0.3, bay*0.62, 0.01) * inBox(hp.y, 1.35, 2.05, 0.01) * step(0.45, h2));
    }
  } else {
    if (rd.y > 0.0) {
      inside = vec3(0.72);
      vec2 lc = abs(fract(hp.xz / vec2(1.8, 2.4)) - 0.5);
      lampSpot = office || shop ? step(lc.x, 0.1) * step(lc.y, 0.32) : step(length(hp.xz - room.xz * 0.5), 0.22);
    } else inside = mix(vec3(0.24,0.17,0.11), vec3(0.2,0.21,0.23), office ? 1.0 : 0.0) * (0.8 + 0.3 * vnoise(hp.xz * 6.0));
  }
  // Shelves and stands with goods behind shop windows.
  if (shop) {
    float gz = 1.0 + 2.4 * h2;
    vec2 gp = ro.xy + rd.xy * (gz / rd.z);
    vec2 gc = vec2(gp.x / 0.24, gp.y / 0.42); vec2 gi = floor(gc); vec2 gf = fract(gc);
    float gh = hash21(gi + rid * 1.7);
    float unit = step(0.3, hash21(vec2(floor(gp.x / 1.5), rid.x))) * step(gp.y, 0.9 + 0.75 * h3) * step(0.04, abs(fract(gp.x / 1.5) - 0.5));
    float item = step(gf.y, 0.35 + 0.5 * gh) * step(abs(gf.x - 0.5), 0.2 + 0.22 * fract(gh * 7.0));
    vec3 tone = mix(vec3(0.42, 0.36, 0.3), mix(vec3(gh), hash23(gi + rid), 0.4) * 0.5 + 0.06, 0.55);
    vec3 shelf = mix(vec3(0.05), mix(vec3(0.12, 0.1, 0.085), tone, item), step(0.07, gf.y));
    if (tm > gz / rd.z) { inside = mix(inside, shelf, unit); lampSpot *= 1.0 - unit; }
  }
  float daylight = 0.2 * exp(-hp.z * 0.55) + 0.012;
  float group = hash21(vec2(floor(id.x / 6.0), id.y) + seed);
  float onDay = shop ? 1.0 : (office ? step(0.45, group) * step(0.12, h3) : step(0.9, h3));
  float onNight = shop ? step(0.12, h3) : (office ? step(0.58, group) * step(0.25, h3) + step(0.93, h3) : step(0.52, h3));
  vec3 lampCol = shop ? mix(vec3(1.0,0.8,0.56), vec3(1.0,0.93,0.84), h3) : office ? mix(vec3(1.0,0.93,0.82), vec3(0.86,0.94,1.0), step(0.6, hash21(vec2(seed, 3.0)))) : mix(vec3(1.0,0.72,0.42), vec3(1.0,0.88,0.7), h2);
  float lampLit = mix(onDay * (shop ? 0.13 + 0.16 * h : 0.15), min(onNight, 1.0) * (shop ? 0.75 + 0.35 * h : 0.55 + 0.45 * h2), uNight);
  float falloff = (0.45 + 0.55 * hp.y / room.y) * (0.72 + 0.28 * cos((hp.x / 1.8 - floor(hp.x / 1.8) - 0.5) * 6.2831853));
  vec3 roomLight = inside * (daylight * (1.0 - uNight) * vec3(0.92,0.97,1.05) + lampLit * lampCol * falloff) + lampSpot * lampCol * lampLit * 4.0;

  // --- blinds and curtains just behind the glass
  float drop = h2 < 0.42 ? (0.15 + 0.85 * h) : 0.0;
  if (shop) drop = 0.0;
  float yy = (g1.y - q.y) / (g1.y - g0.y);
  float slat = office ? 0.72 + 0.28 * smoothstep(0.2, 0.6, abs(fract(q.y / 0.055) - 0.5) * 2.0) : 0.85;
  float blind = step(yy, drop);
  if (!office && !shop) {
    float side = min(q.x - g0.x, g1.x - q.x) / (g1.x - g0.x);
    blind = step(side, h3 < 0.5 ? 0.1 + 0.4 * h * step(0.6, h2) : 0.0);
    slat = 0.7 + 0.3 * sin(q.x * 38.0);
  }
  vec3 cloth = mix(vec3(0.74,0.72,0.68), vec3(0.42,0.44,0.47), step(0.7, h)) * slat;
  roomLight = mix(roomLight, cloth * (0.16 * (1.0 - uNight) + lampLit * lampCol * 0.5), blind);

  // --- shop signs above the windows
  vec3 signGlow = vec3(0.0); float sign = 0.0;
  if (shop) {
    vec2 sid = vec2(floor(id.x / 2.0), seed);
    vec3 sc = hash23(sid + 11.0);
    float sy = p.y - (fl - 0.98);
    sign = inBox(sy, 0.0, 0.8, fv) * inBox(mod(id.x, 2.0) * bay + p.x, 0.35, 2.0 * bay - 0.35, fu);
    vec3 board = mix(sc * sc * 0.5, vec3(0.03), step(0.45, hash21(sid + 2.0)));
    float sx = mod(id.x, 2.0) * bay + p.x - bay;
    float row = floor(hash21(sid + 6.0) * 16.0);
    vec2 su = vec2(0.5 + sx / 9.6, clamp((sy - 0.1) / 0.6, 0.0, 1.0));
    float glyph = step(abs(su.x - 0.5), 0.499) * texture2D(uSigns, vec2(su.x, (15.0 - row + 0.02 + su.y * 0.96) / 16.0)).r;
    vec3 ink = mix(vec3(0.95), sc * 0.7 + 0.3, 0.35);
    wall = mix(wall, mix(board, ink, glyph), sign);
    nrm = normalize(mix(nrm, wn, sign));
    signGlow = sign * (glyph * ink * (0.35 + 2.4 * uNight) + board * uNight * 0.5);
  }

  // --- far away, windows melt into an even tone instead of flickering
  float far = smoothstep(0.35, 1.0, max(fu / bay, fv / fl) * 1.6);
  float open = clamp((g1.x - g0.x) / bay, 0.0, 1.0) * clamp((g1.y - g0.y) / fl, 0.0, 1.0);
  glass = mix(glass, open * 0.9, far); frame = mix(frame, open * 0.1, far); reveal *= 1.0 - far;

  vec3 frameCol = shop || vWall.r > 0.25 ? vec3(0.045) : vec3(0.09,0.095,0.1);
  vec3 col = wall;
  col = mix(col, vWall.rgb * (under ? 0.38 : 0.62), reveal);
  col = mix(col, frameCol, frame);
  // Panes are never perfectly flat, so each one bends its reflection a little differently.
  vec2 tilt = (vec2(h, h2) - 0.5) * 0.013 + 0.006 * vec2(sin(vFace.y * 1.9 + h * 6.0), sin(vFace.x * 1.6 + h3 * 6.0));
  vec3 gN = normalize(wn + T * tilt.x + vec3(0.0,1.0,0.0) * tilt.y);
  float gk = clamp(glass, 0.0, 1.0);
  nrm = normalize(mix(nrm, gN, clamp(gk + frame, 0.0, 1.0)));
  diffuseColor.rgb = mix(col, vGlass.rgb, gk);
  metalnessFactor = gk;
  roughnessFactor = mix(mix(vWall.a, 0.35, frame), 0.045, gk);
  float through = 1.0 - max(vGlass.r, max(vGlass.g, vGlass.b));
  vec3 avg = vec3(0.09,0.095,0.1) * (1.0 - uNight) + lampCol * lampLit * 0.35;
  totalEmissiveRadiance += gk * through * mix(roomLight, avg, far) * vec3(0.86,0.95,0.92) + signGlow * (1.0 - far);
  normal = normalize((viewMatrix * vec4(nrm, 0.0)).xyz);
}
`;

/** Names over the shops, all made up. White on black, one per row. */
function signTexture(): THREE.CanvasTexture {
  const names: readonly (readonly [string, string])[] = [
    ['NORTHFIELD COFFEE', '600 40px "Avenir Next", sans-serif'],
    ['Luma Optics', '500 46px "Helvetica Neue", sans-serif'],
    ['Harbour Bakery', 'italic 600 46px Georgia, serif'],
    ['PAGE & SPINE BOOKS', '700 40px Georgia, serif'],
    ['MERIDIAN BANK', '600 40px "Gill Sans", sans-serif'],
    ['fresco', '700 54px "Avenir Next", sans-serif'],
    ['OAK & IRON', '700 44px "Copperplate", serif'],
    ['City Pharmacy', '700 44px "Helvetica Neue", sans-serif'],
    ['VOLT MOBILE', '800 42px "Avenir Next", sans-serif'],
    ['Juniper Flowers', 'italic 500 48px "Baskerville", serif'],
    ['NOODLE HOUSE', '700 42px "Futura", sans-serif'],
    ['Atlas Travel', '600 46px "Gill Sans", sans-serif'],
    ['BLUE DOOR CAFE', '600 40px "Futura", sans-serif'],
    ['Stride', 'italic 800 52px "Avenir Next", sans-serif'],
    ['THE CORNER GROCER', '600 38px "Rockwell", serif'],
    ['studio nine', '400 48px "Helvetica Neue", sans-serif'],
  ];
  const c = document.createElement('canvas');
  c.width = c.height = 1024;
  const g = c.getContext('2d')!;
  g.fillStyle = '#000';
  g.fillRect(0, 0, 1024, 1024);
  g.fillStyle = '#fff';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  names.forEach(([text, font], i) => {
    g.font = font;
    g.fillText(text, 512, i * 64 + 33);
  });
  const t = new THREE.CanvasTexture(c);
  t.anisotropy = 8;
  return t;
}

export function facadeMaterial(concrete: THREE.Texture, concreteN: THREE.Texture): THREE.MeshStandardMaterial {
  return enhance(new THREE.MeshStandardMaterial({ roughness: 0.8, metalness: 0 }), {
    key: 'facade',
    uniforms: { uConcrete: { value: concrete }, uConcreteN: { value: concreteN }, uSigns: { value: signTexture() } },
    vertexPars: /* glsl */ `
      attribute vec4 aFace, aGrid, aWin, aGlass, aWall;
      varying vec4 vFace; varying vec3 vWN;
      flat varying vec4 vGrid; flat varying vec4 vWin; flat varying vec4 vGlass; flat varying vec4 vWall;`,
    vertexMain: /* glsl */ `
      vFace = aFace; vGrid = aGrid; vWin = aWin; vGlass = aGlass; vWall = aWall;
      vWN = normalize(mat3(modelMatrix) * normal);`,
    fragmentPars: PARS,
    surface: SURFACE,
    occlusion: 'mix(0.62, 1.0, smoothstep(0.0, 55.0, vWPos.y))',
  });
}
