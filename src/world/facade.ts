import * as THREE from 'three';
import { lit } from '../core/lit.ts';
import { GeoBuilder, type P2 } from './geometry.ts';
import type { Photo } from './roads.ts';
import { PHOTOS, type Surfaces } from './surfaces.ts';

// Building walls are plain surfaces; this shader cuts real-looking windows into them: recessed
// frames, sills, panes that mirror the street, blinds, and furnished rooms behind the glass.

/** What a wall is made of. */
export const WALL = { plaster: 0, brick: 1, slabs: 2, panel: 3, render: 4 } as const;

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
  kind: (typeof WALL)[keyof typeof WALL];
  rough: number;
  glass: readonly [number, number, number]; // mirror strength and tint
  /** 0 homes, 1 offices: how rooms look and when their lamps are on. */
  office: number;
}

export class FacadeBuilder {
  readonly geo = new GeoBuilder();

  /** Walls without windows: whatever `draw` adds, with metres as its texture coordinates. */
  blank(kind: FacadeStyle['kind'], wall: FacadeStyle['wall'], seed: number, draw: (g: GeoBuilder) => void): void {
    const g = this.geo;
    const from = g.pos.length / 3;
    draw(g);
    for (let i = from; i < g.pos.length / 3; i++) {
      g.attr('aFace', 2, g.uv[i * 2]!, g.uv[i * 2 + 1]!);
      g.attr('aGrid', 3, 900, 900, seed);
      g.attr('aWin', 4, 0.2, 2000, 0, 0.1);
      g.attr('aGlass', 4, 0.2, 0.2, 0.2, 1);
      g.attr('aWall', 4, ...wall, 0.88 + kind * 10);
    }
  }

  /** Walls round an outline, from `y0` up. Returns their top. */
  walls(points: readonly P2[], y0: number, floors: number, s: FacadeStyle, seed: number, smooth = false): number {
    const top = y0 + floors * s.floor;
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
        g.attr('aFace', 2, u, y - y0);
        g.attr('aGrid', 3, bay, s.floor, seed + i * 0.37);
        g.attr('aWin', 4, Math.min(s.side, bay * 0.45), s.sill, s.head, s.depth);
        g.attr('aGlass', 4, ...s.glass, s.panes + s.office * 10);
        g.attr('aWall', 4, ...s.wall, s.rough + s.kind * 10);
        return k;
      };
      g.quad(put(p, y0, u0, na), put(q, y0, u0 + len, nb), put(q, top, u0 + len, nb), put(p, top, u0, na));
      run += len;
    });
    return top;
  }
}

/** Shader helpers for openings in walls and the rooms behind them, shared with the shop fronts. */
export const OPENINGS = /* glsl */ `
uniform sampler2D uConcrete, uConcreteN, uRooms;
float inBox(float v, float a, float b, float f){ return clamp(min(v - a, b - v) / max(f, 1e-4) + 0.5, 0.0, 1.0); }
float strip(float v, float c, float hw, float f){ return clamp((hw - abs(v - c)) / max(f, 1e-4) + 0.5, 0.0, 1.0) * min(1.0, 2.0 * hw / max(f, 1e-4)); }
// Follows a ray from ro on the glass into a room; gives where it ends.
vec3 roomHit(vec3 ro, vec3 rd, vec3 room){
  rd = vec3(abs(rd.x) < 1e-3 ? 1e-3 : rd.x, abs(rd.y) < 1e-3 ? 1e-3 : rd.y, rd.z);
  vec3 t = (step(0.0, rd) * room - ro) / rd;
  return ro + rd * min(t.x, min(t.y, t.z));
}
// The photo of a room shows its box in perspective from the front. at and size: its place in the sheet, in pixels.
vec3 roomPhoto(vec3 hit, vec3 room, vec2 at, vec2 size, bool turned, float px){
  vec2 q = (hit.xy / room.xy * 2.0 - 1.0) / (1.0 + hit.z / room.z);
  if (turned) q.x = -q.x;
  vec2 uv = (at + (0.5 + vec2(q.x, -q.y) * 0.492) * size) / vec2(3072.0, 1344.0);
  return textureLod(uRooms, uv, clamp(log2(px * size.x / room.x), 0.0, 4.0)).rgb;
}
`;

const SURFACE = /* glsl */ `
{
  vec3 T = abs(G.y) > 0.99 ? vec3(1.0, 0.0, 0.0) : normalize(cross(vec3(0.0, 1.0, 0.0), G)), D = -V;
  // View and sun as seen from the wall: right, up, and into it (view) or out of it (sun).
  vec3 r = vec3(dot(D, T), D.y, max(-dot(D, G), 0.02)), s = vec3(dot(uSunDir, T), uSunDir.y, dot(uSunDir, G));
  float fu = fwidth(vFace.x), fv = fwidth(vFace.y), seed = vGrid.z, bay = vGrid.x, fl = vGrid.y;
  bool office = vGlass.w >= 10.0, ribbon = vWin.x < 0.001;
  float panes = office ? vGlass.w - 10.0 : vGlass.w;
  vec2 f = vFace, c = f / vec2(bay, fl), id = floor(c), p = fract(c) * vec2(bay, fl);
  vec2 a0 = vWin.xy, a1 = vec2(bay - vWin.x, fl - vWin.z);
  // Narrow windows share a room.
  float many = max(1.0, floor(3.7 / bay + 0.5)), part = mod(id.x, many);
  vec2 rid = vec2(floor(id.x / many), id.y) + seed * vec2(17.0, 31.0);
  float h = hash21(rid), h2 = hash21(rid + 41.3), h3 = hash21(rid + 87.7), hw = hash21(id + seed * 7.0);

  // --- wall
  float kind = floor(vWall.a * 0.1), wr = vWall.a - kind * 10.0, px = max(fu, fv), show = smoothstep(0.045, 0.012, px);
  vec3 tex = texture2D(uConcrete, f / 3.4 + seed).rgb;
  vec2 wsl = (texture2D(uConcreteN, f / 3.4 + seed).xy * 2.0 - 1.0) * vec2(1.0, -1.0);
  vec3 wall = vWall.rgb * mix(1.0, dot(tex, vec3(0.333)) / 0.42, kind > 2.5 ? 0.12 : 0.5);
  // How strongly the slopes of the photo show, and its roughness.
  vec3 ps; float relief = kind < 2.5 ? 0.45 : 0.0;
  if (kind > 0.5 && kind < 1.5) {
    vec3 k = photoOf(f + seed * vec2(1.7, 0.0), vWall.r < 0.32 ? 0.0 : 1.0, 0.75, ps);
    wall = vWall.rgb * k * (0.78 + 0.44 * fbm(f * 0.3 + seed)); wsl = ps.xy; relief = 0.9; wr = mix(wr, ps.z, 0.6);
  } else if (kind > 1.5 && kind < 2.5 && wr > 0.82) {
    // Rough blocks of stone.
    vec3 k = photoOf(f + seed * vec2(2.3, 0.0), 2.0, 0.8, ps);
    wall = vWall.rgb * k * (0.8 + 0.4 * fbm(f * 0.25 + seed)); wsl = ps.xy; relief = 1.0;
  } else if (kind > 1.5 && kind < 2.5) {
    vec2 sz = vec2(bay / max(1.0, floor(bay / 0.95 + 0.5)), fl / max(1.0, floor(fl / 0.62 + 0.5))), tc = f / sz;
    vec2 e = (0.5 - abs(fract(tc) - 0.5)) * sz;
    wall *= 0.88 + 0.24 * hash21(floor(tc) + seed);
    wall *= 1.0 - 0.6 * max(strip(e.x, 0.0, 0.005, fu), strip(e.y, 0.0, 0.005, fv));
  } else if (kind > 3.5) {
    // Painted plaster: trowel marks close by, clouds of dirt from further away, and a few cracks.
    vec3 k = photoOf(f + seed * 3.1, 3.0, 0.4, ps), q; k *= mix(vec3(1.0), photoOf(f * 0.23 + seed * 5.3, 4.0, 0.7, q), 0.6);
    wall = vWall.rgb * k * (0.84 + 0.3 * fbm(f * vec2(0.4, 0.6) + seed)); wsl = ps.xy; relief = 0.8;
    float line = abs(vnoise(f * 0.8 + seed * 7.0) + 0.3 * vnoise(f * 4.3) + 0.08 * vnoise(f * 17.0) - 0.68);
    wall *= 1.0 - 0.55 * smoothstep(0.011 + px * 0.5, 0.004, line) * smoothstep(0.5, 0.62, vnoise(f * 0.31 + seed * 11.0)) * show;
  } else {
    float joint = max(strip(p.y, 0.0, 0.012, fv), strip(min(p.x, bay - p.x), 0.0, 0.009, fu));
    wall *= 1.0 - 0.5 * joint * step(0.2, wr);
  }
  // Rain leaves streaks, most of all below the sills.
  float below = p.y < a0.y ? a0.y - p.y : fl - p.y + a0.y;
  float drip = ribbon ? 0.6 : smoothstep(a0.x - 0.12, a0.x + 0.1, p.x) * smoothstep(a1.x + 0.12, a1.x - 0.1, p.x);
  float streak = vnoise(vec2(f.x * 2.3 + seed * 9.0, f.y * 0.12)) * 0.8 + vnoise(vec2(f.x * 7.0, f.y * 0.3 + seed)) * 0.2;
  float stain = kind > 3.5 ? 0.7 : kind > 2.5 ? 0.35 : 1.0;
  wall *= 1.0 - stain * (0.3 * smoothstep(0.35, 0.85, streak) + 0.34 * drip * exp(-below * 1.3) * smoothstep(0.3, 0.75, vnoise(vec2(f.x * 13.0, id.y * 3.0 + seed))));
  wall *= 1.0 - 0.3 * exp(-f.y * 0.5) * step(LOW.y, 6.0);

  // Stone sills and lintels round windows that are cut into the wall.
  float ledge = 0.0;
  if (!ribbon && vWin.x > 0.25 && (kind < 2.5 || kind > 3.5)) {
    float over = strip(p.y, a1.y + 0.11, 0.1, fv) * inBox(p.x, a0.x - 0.12, a1.x + 0.12, fu) * step(0.5, kind) * step(kind, 1.5);
    ledge = strip(p.y, a0.y - 0.05, 0.05, fv) * inBox(p.x, a0.x - 0.07, a1.x + 0.07, fu);
    wall = mix(wall, vec3(0.52, 0.5, 0.45) * (0.75 + 0.5 * tex.r), max(ledge, over * 0.9));
    // The sill sticks out, so it shades the wall just below it.
    float gap = a0.y - 0.1 - p.y;
    if (s.z > 0.0) sunK *= 1.0 - step(0.0, gap) * smoothstep(0.08 * s.y / max(s.z, 0.1) + 0.02, 0.08 * s.y / max(s.z, 0.1) - 0.02, gap) * drip;
  }

  // --- the opening, seen in depth
  float dw = vWin.w * smoothstep(0.5, 0.12, fu);
  float hole = (ribbon ? 1.0 : inBox(p.x, a0.x, a1.x, fu)) * inBox(p.y, a0.y, a1.y, fv);
  vec2 go = r.xy / r.z * dw, q = p + go;
  float pane = hole * (ribbon ? 1.0 : inBox(q.x, a0.x, a1.x, fu)) * inBox(q.y, a0.y, a1.y, fv), reveal = hole - pane;
  float tx = ribbon || abs(go.x) < 1e-4 ? 9.0 : ((go.x > 0.0 ? a1.x : a0.x) - p.x) / go.x;
  float ty = abs(go.y) < 1e-4 ? 9.0 : ((go.y > 0.0 ? a1.y : a0.y) - p.y) / go.y;
  vec3 rn = tx < ty ? -sign(go.x) * T : vec3(0.0, -sign(go.y), 0.0);

  // --- frame and glazing bars
  float pw = (a1.x - a0.x) / max(panes, 1.0), sx = mod(q.x - a0.x, pw);
  float bar = max(1.0 - inBox(sx, 0.03, pw - 0.03, fu), 1.0 - inBox(q.y, a0.y + 0.05, a1.y - 0.05, fv));
  if (!office && panes > 1.5 && vWin.y > 0.4) bar = max(bar, strip(q.y, a1.y - 0.55, 0.022, fv));
  float glass = pane * (1.0 - bar), frame = pane - glass;

  // --- the room behind
  vec3 room = vec3(many * bay, fl - 0.35, office ? 5.2 : 4.6);
  vec3 ro = vec3(clamp(q.x + part * bay, 0.02, room.x - 0.02), clamp(q.y - 0.08, 0.02, room.y - 0.02), 0.0), hit = roomHit(ro, r * vec3(0.6, 1.0, 1.0), room);
  vec3 pic = roomPhoto(hit, room, vec2((office ? 0.0 : 4.0) + min(floor(h * 4.0), 3.0), 0.0) * 384.0 + vec2(0.0, 960.0), vec2(384.0), h2 > 0.5, fu);
  // Seen by the dozen, strong wall colours look like coloured lamps.
  if (office) pic = mix(vec3(dot(pic, vec3(0.3, 0.6, 0.1))), pic, 0.4);
  float group = hash21(vec2(floor(id.x / 6.0), id.y) + seed);
  float onDay = office ? step(0.3, group) * step(0.1, h3) : step(0.8, h3);
  float onNight = office ? min(step(0.52, group) * step(0.2, h3) + step(0.92, h3), 1.0) : step(0.46, h3);
  vec3 lampCol = office ? mix(vec3(1.0, 0.95, 0.86), vec3(0.88, 0.95, 1.0), step(0.6, hash21(vec2(seed, 3.0)))) : mix(vec3(1.0, 0.76, 0.48), vec3(1.0, 0.9, 0.74), h2);
  float lamp = mix(onDay * (office ? 0.11 : 0.05), onNight * (0.6 + 0.4 * h2), uLamps);
  vec3 inside = pic * (lamp * lampCol + (1.0 - uNight) * vec3(0.95, 1.0, 1.1) * 0.1 * exp(-hit.z * 0.45));
  // Sunlight that falls through the window onto floor and furniture.
  if (s.z > 0.06 && uNight < 0.5) {
    vec2 o = hit.xy + vec2(r.x / r.z * 0.4 * hit.z, 0.08) + s.xy / s.z * hit.z, w = vec2(mod(o.x, bay), o.y);
    float in_ = inBox(o.x, 0.0, room.x, 0.05) * (ribbon ? 1.0 : inBox(w.x, a0.x, a1.x, 0.05)) * inBox(w.y, a0.y, a1.y, 0.05);
    inside += pic * uSunCol * 0.17 * in_ * smoothstep(-1.5, 1.5, LOW.y - sunHeight(vWPos.xz + G.xz * 1.6));
  }

  // --- blinds and curtains just behind the glass
  float yy = (a1.y - q.y) / (a1.y - a0.y), xx = min(q.x - a0.x, a1.x - q.x) / (a1.x - a0.x), blind, slat;
  if (office) {
    float drop = h2 < 0.45 ? floor((0.12 + 0.88 * hw) * 5.0) / 5.0 : 0.0;
    blind = step(yy, drop) * 0.94;
    slat = mix(0.86, 0.66 + 0.34 * smoothstep(0.15, 0.6, abs(fract(q.y / 0.05) - 0.5) * 2.0), smoothstep(0.03, 0.01, fv));
  } else {
    float wide = h2 < 0.14 ? 0.5 : (0.07 + 0.2 * hw) * step(0.35, h3);
    blind = max(step(xx, wide), 0.5 * step(0.62, h) * step(yy, 0.99));
    float fold = sin(q.x * 37.0 + 2.6 * sin(q.x * 11.0) + 0.6 * sin(q.y * 1.3)); slat = 0.7 + 0.3 * mix(0.3, fold, smoothstep(0.05, 0.02, fu));
  }
  vec3 cloth = mix(vec3(0.6, 0.58, 0.54), mix(vec3(0.26, 0.28, 0.32), vec3(0.46, 0.38, 0.28), step(0.85, h)), step(0.66, h)) * slat;

  // --- far away, windows melt into an even tone instead of flickering
  float far = smoothstep(0.35, 1.0, max(fu / bay, fv / fl) * 1.6);
  float open = clamp((a1.x - a0.x) / bay, 0.0, 1.0) * clamp((a1.y - a0.y) / fl, 0.0, 1.0);
  glass = mix(glass, open * 0.9, far); frame = mix(frame, open * 0.1, far); reveal *= 1.0 - far;
  inside = mix(inside, vec3(0.03) * (1.0 - uNight) + lampCol * lamp * 0.2, far); blind = mix(blind, 0.3, far);

  vec3 metalCol = office ? (vWall.r > 0.25 ? vec3(0.05) : vec3(0.1, 0.105, 0.11)) : mix(vec3(0.56, 0.55, 0.52), vec3(0.055), step(0.5, hash21(vec2(seed, 8.0))));
  vec3 thru = vec3(1.0) - vGlass.rgb;
  color = mix(mix(wall, metalCol, frame), cloth * blind * 0.62 * thru, glass);
  f0 = mix(vec3(0.04), vGlass.rgb, glass);
  rough = mix(mix(clamp(wr + 0.1 * tex.r, 0.2, 1.0), 0.38, frame), 0.045, glass);
  glow = glass * thru * mix(inside, cloth * lamp * lampCol * 0.45, blind) * vec3(0.9, 0.97, 0.95);

  // Sun and sky reach into the opening only so far.
  if (hole > 0.0 && far < 1.0) {
    float at = clamp(reveal > pane ? min(tx, ty) : 1.0, 0.0, 1.0), k = 0.0;
    if (s.z > 0.02) { vec2 o = p + go * at + s.xy / s.z * dw * at; k = (ribbon ? 1.0 : inBox(o.x, a0.x, a1.x, fu + 0.02)) * inBox(o.y, a0.y, a1.y, fv + 0.02); }
    sunK *= mix(1.0, k, hole * (1.0 - far));
    occ *= 1.0 - hole * (1.0 - far) * (0.12 + 0.34 * at * min(dw * 2.5, 1.0));
  }
  // Panes are never perfectly flat, so each one bends its reflection a little differently.
  vec2 tilt = (vec2(hw, fract(hw * 7.0)) - 0.5) * 0.014 + 0.004 * vec2(sin(f.y * 1.9 + h * 6.0), sin(f.x * 1.6 + h3 * 6.0));
  vec3 wN = normalize(G + (T * wsl.x + vec3(0.0, 1.0, 0.0) * wsl.y) * relief * smoothstep(0.05, 0.01, fu) + vec3(0.0, 0.8, 0.0) * ledge * step(a0.y - 0.02, p.y));
  N = normalize(mix(mix(wN, rn, reveal), G + T * tilt.x + vec3(0.0, 1.0, 0.0) * tilt.y, clamp(glass + frame, 0.0, 1.0)));
}
`;

export function facadeMaterial(wall: Photo, rooms: THREE.Texture, photos: Surfaces): THREE.ShaderMaterial {
  return lit({
    key: 'facade',
    mirror: 'city',
    uniforms: { uConcrete: { value: wall.c }, uConcreteN: { value: wall.n }, uRooms: { value: rooms }, uLayers: { value: photos.c }, uLayersN: { value: photos.n } },
    vertexPars: /* glsl */ `
      attribute vec2 aFace; attribute vec3 aGrid; attribute vec4 aWin, aGlass, aWall;
      varying vec2 vFace; flat varying vec3 vGrid; flat varying vec4 vWin; flat varying vec4 vGlass; flat varying vec4 vWall;`,
    vertexMain: 'vFace = aFace; vGrid = aGrid; vWin = aWin; vGlass = aGlass; vWall = aWall;',
    fragmentPars: `varying vec2 vFace; flat varying vec3 vGrid; flat varying vec4 vWin; flat varying vec4 vGlass; flat varying vec4 vWall; ${OPENINGS} ${PHOTOS}`,
    surface: SURFACE,
  });
}
