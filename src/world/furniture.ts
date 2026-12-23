import * as THREE from 'three';
import { enhance, shared } from '../core/materials.ts';
import { Rng } from '../core/rng.ts';
import type { ColliderMap } from './colliders.ts';
import { GeoBuilder } from './geometry.ts';
import { at, buildPieces, signal, type Lamp, type Piece } from './lanes.ts';
import { CORNER, KERB_H, STOP_LINE, type CityLayout } from './layout.ts';
import { scatter, type Placement } from './scatter.ts';
import { buildTrees } from './trees.ts';

export interface ParkedSpot {
  x: number;
  z: number;
  yaw: number;
}

export interface Street {
  group: THREE.Group;
  parking: ParkedSpot[];
  pieces: Piece[];
  /** Changes the lamps of every signal to match the time. */
  updateSignals: (time: number) => void;
}

interface Head {
  i: number;
  j: number;
  dir: number;
}

export function buildStreet(c: CityLayout, colliders: ColliderMap, anisotropy: number): Street {
  const group = new THREE.Group();
  const pieces = buildPieces(c);
  const rng = new Rng(21);
  const lampsTall: Placement[] = [];
  const lampsLow: Placement[] = [];
  const trees: Placement[] = [];
  const bins: Placement[] = [];
  const benches: Placement[] = [];
  const shelters: Placement[] = [];
  const bollards: Placement[] = [];
  const grates: Placement[] = [];
  const poles: Placement[] = [];
  const heads: (Head & Placement)[] = [];
  const parking: ParkedSpot[] = [];
  const lights: { x: number; z: number; r: number; k: number }[] = [];
  const blockAt = (x: number, z: number) => c.blocks.find((b) => x > b.rect.x0 && x < b.rect.x1 && z > b.rect.z0 && z < b.rect.z1);
  const tint = (): THREE.Color => new THREE.Color().setHSL(rng.range(0.2, 0.3), rng.range(0.15, 0.5), rng.range(0.72, 0.95));
  const post = (x: number, z: number, r: number): void => colliders.add({ kind: 'post', x, z, r });

  pieces.forEach((p, n) => {
    const yaw = Math.atan2(p.fx, p.fz); // driving direction
    const h = p.road.half;
    const big = p.road.kind === 'avenue';
    // --- Lamps and trees take turns along the kerb.
    const step = big ? 27 : 31;
    const first = big ? 7 : p.dir < 2 ? 6 : 21;
    for (let s = first; s < p.len - 5; s += step) {
      const q = at(p, s, h + 0.75);
      // The lamp's arm reaches over the road, to the right of the driver.
      (big ? lampsTall : lampsLow).push({ ...q, y: KERB_H, yaw: yaw - Math.PI / 2 });
      post(q.x, q.z, 0.13);
      const under = at(p, s, h - (big ? 1.6 : 1.1));
      lights.push({ ...under, r: big ? 17 : 14, k: big ? 1 : 0.85 });
    }
    const use = blockAt(...(Object.values(at(p, p.len / 2, h + 8)) as [number, number]))?.use;
    const every = use === 'homes' || use === 'park' || big ? 13.5 : 31;
    for (let s = first + (big ? 9 : 10); s < p.len - 8; s += every) {
      if (rng.chance(0.13)) continue;
      const near = (s - first) % step;
      if (near < 3 || near > step - 3) continue;
      const q = at(p, s, h + 1.15);
      trees.push({ ...q, y: KERB_H, yaw: rng.range(0, 6.28), scale: rng.range(0.78, 1.08) * (big ? 1 : 0.85), color: tint() });
      grates.push({ ...q, y: KERB_H + 0.006, yaw });
      post(q.x, q.z, 0.2);
    }
    if (big && p.dir < 2)
      for (let s = 9; s < p.len - 8; s += 11.5) {
        if (rng.chance(0.2)) continue;
        const q = at(p, s, 0);
        trees.push({ ...q, y: KERB_H, yaw: rng.range(0, 6.28), scale: rng.range(0.6, 0.78), color: tint() });
        post(q.x, q.z, 0.17);
      }
    // --- Small things.
    const small = (list: Placement[], s: number, off: number, turn: number, r: number): void => {
      if (s > p.len - 4) return;
      const q = at(p, s, h + off);
      list.push({ ...q, y: KERB_H, yaw: yaw + turn });
      if (r) post(q.x, q.z, r);
    };
    if (rng.chance(0.75)) small(bins, first + 3.2, 0.8, 0, 0.28);
    if (rng.chance(0.55)) small(benches, first + 16.5, 1.2, Math.PI / 2, 0.35);
    if (big && n % 3 === 0) {
      const q = at(p, p.len * 0.5, h + 2.0);
      shelters.push({ ...q, y: KERB_H, yaw: yaw - Math.PI / 2 });
      for (const o of [-1.7, 0, 1.7]) {
        const w = at(p, p.len * 0.5 + o, h + 2.5);
        post(w.x, w.z, 0.3);
      }
    }
    for (let k = 0; k < 4; k++) small(bollards, p.len - 0.8 - k * 1.5, 0.45, 0, 0.09);
    // --- Parked cars in the bays of small streets.
    if (!big)
      for (let k = 0; ; k++) {
        const s = p.len - 9 - 6.2 * k - 3.1;
        if (s < 9 + 3.1) break;
        // Bays are marked from the nearer end, so keep clear of the middle where they meet.
        const fromEnd = p.len - s < s ? p.len - 12.1 - 6.2 * k : s;
        if (Math.abs(fromEnd - p.len / 2) < 4 || rng.chance(0.34)) continue;
        const q = at(p, fromEnd, 4.75 + rng.range(-0.06, 0.08));
        parking.push({ ...q, yaw: yaw + rng.range(-0.015, 0.015) });
      }
    // --- Signals: one by the stop line, one across the junction.
    const a = at(p, p.len - STOP_LINE + 0.3, h + 0.55);
    poles.push({ ...a, y: KERB_H, yaw: yaw + Math.PI });
    heads.push({ ...a, y: KERB_H, yaw: yaw + Math.PI, i: p.to.i, j: p.to.j, dir: p.dir });
    post(a.x, a.z, 0.09);
    const across = (p.dir % 2 === 0 ? c.zRoads[p.to.j]! : c.xRoads[p.to.i]!).half * 2 + CORNER * 2;
    const b = at(p, p.len + across + 1.2, h + 0.55);
    poles.push({ ...b, y: KERB_H, yaw: yaw + Math.PI });
    heads.push({ ...b, y: KERB_H, yaw: yaw + Math.PI, i: p.to.i, j: p.to.j, dir: p.dir });
    post(b.x, b.z, 0.09);
  });

  // --- Parks and squares.
  for (const b of c.blocks) {
    const { x0, x1, z0, z1 } = b.rect;
    if (b.use === 'park') {
      for (let i = 0; i < 74; i++) {
        const x = rng.range(x0 + 9, x1 - 9);
        const z = rng.range(z0 + 9, z1 - 9);
        if (trees.some((t) => Math.hypot(t.x - x, t.z - z) < 5.2)) continue;
        trees.push({ x, z, y: KERB_H, yaw: rng.range(0, 6.28), scale: rng.range(0.95, 1.4), color: tint() });
        post(x, z, 0.26);
      }
    }
    if (b.use === 'plaza') {
      const w = x1 - x0;
      for (let u = 0.12; u < 0.5; u += 0.1)
        for (let v = 0.15; v < 0.9; v += 0.14) {
          const x = x0 + w * u;
          const z = z0 + (z1 - z0) * v;
          trees.push({ x, z, y: KERB_H, yaw: rng.range(0, 6.28), scale: 0.8, color: tint() });
          grates.push({ x, z, y: KERB_H + 0.006, yaw: 0 });
          post(x, z, 0.2);
          if (rng.chance(0.5)) benches.push({ x: x + 2.4, z, y: KERB_H, yaw: 0 });
        }
    }
  }

  group.add(buildTrees(trees, anisotropy));

  // --- Models.
  const metal = enhance(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.45, metalness: 0.6 }), { key: 'street-metal', occlusion: '0.8' });
  const V = (x: number, y: number, z: number): THREE.Vector3 => new THREE.Vector3(x, y, z);
  const lampModel = (height: number, reach: number): { pole: THREE.BufferGeometry; glow: THREE.BufferGeometry } => {
    const g = new GeoBuilder();
    g.color = [0.13, 0.135, 0.145];
    g.tube(0, 0, 0, 0.13, 0.12, 0.9, 12);
    g.tube(0, 0.9, 0, 0.085, 0.055, height - 0.9, 10);
    let last = V(0, height - 0.05, 0);
    for (let i = 1; i <= 6; i++) {
      const k = i / 6;
      const next = V(0, height + 0.42 * Math.sin((k * Math.PI) / 2), reach * k);
      g.bar(last, next, 0.042, 8);
      last = next;
    }
    g.box(0, height + 0.36, reach + 0.3, 0.3, 0.085, 0.85, 0, false);
    const l = new GeoBuilder();
    const y = height + 0.352;
    const z = reach + 0.3;
    l.quad(l.vertex(-0.11, y, z - 0.34, 0, -1, 0), l.vertex(0.11, y, z - 0.34, 0, -1, 0), l.vertex(0.11, y, z + 0.34, 0, -1, 0), l.vertex(-0.11, y, z + 0.34, 0, -1, 0));
    return { pole: g.build(), glow: l.build() };
  };
  const lampGlow = new THREE.ShaderMaterial({
    uniforms: { uNight: shared.uNight },
    vertexShader: 'void main(){ gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0); }',
    fragmentShader: 'uniform float uNight; void main(){ gl_FragColor = vec4(mix(vec3(0.5), vec3(26.0, 19.0, 11.5), uNight), 1.0); }',
    side: THREE.DoubleSide,
  });
  for (const [list, hgt, reach] of [[lampsTall, 9.2, 1.7], [lampsLow, 7, 1.15]] as const) {
    const m = lampModel(hgt, reach);
    group.add(scatter(m.pole, metal, list), scatter(m.glow, lampGlow, list, { cast: false, receive: false }));
  }

  const bin = new GeoBuilder();
  bin.color = [0.09, 0.1, 0.1];
  bin.tube(0, 0, 0, 0.25, 0.27, 0.95, 14);
  bin.color = [0.4, 0.4, 0.4];
  bin.tube(0, 0.95, 0, 0.29, 0.27, 0.06, 14);
  group.add(scatter(bin.build(), metal, bins, { small: true }));

  const bench = new GeoBuilder();
  bench.color = [0.34, 0.2, 0.1];
  for (let i = 0; i < 4; i++) bench.box(0, 0.43, -0.2 + i * 0.13, 1.8, 0.035, 0.1, 0, false);
  for (let i = 0; i < 3; i++) bench.box(0, 0.58 + i * 0.13, 0.29 + i * 0.03, 1.8, 0.1, 0.03, 0, false);
  bench.color = [0.1, 0.1, 0.11];
  for (const x of [-0.75, 0.75]) {
    bench.box(x, 0, 0, 0.05, 0.43, 0.42);
    bench.box(x, 0.43, 0.33, 0.05, 0.48, 0.04);
  }
  const wood = enhance(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7 }), { key: 'wood', surface: 'diffuseColor.rgb *= 0.75 + 0.5 * vnoise(vWPos.xz * vec2(30.0, 30.0));', occlusion: '0.8' });
  group.add(scatter(bench.build(), wood, benches, { small: true }));

  const bollard = new GeoBuilder();
  bollard.color = [0.1, 0.1, 0.11];
  bollard.tube(0, 0, 0, 0.065, 0.06, 0.92, 10);
  bollard.color = [0.8, 0.8, 0.78];
  bollard.tube(0, 0.72, 0, 0.066, 0.066, 0.09, 10, false);
  group.add(scatter(bollard.build(), metal, bollards, { small: true }));

  const grate = new GeoBuilder();
  grate.box(0, 0, 0, 1.3, 0.012, 1.3);
  group.add(
    scatter(grate.build(), enhance(new THREE.MeshStandardMaterial({ roughness: 0.9 }), {
      key: 'grate',
      surface: 'diffuseColor.rgb = mix(vec3(0.07,0.055,0.04), vec3(0.03), step(0.5, fract(vWPos.x * 12.0))) * (0.7 + 0.6 * vnoise(vWPos.xz * 14.0));',
    }), grates, { cast: false, small: true }),
  );

  // Bus shelters: glass walls, thin roof, bench and a lit poster.
  const frame = new GeoBuilder();
  frame.color = [0.12, 0.125, 0.13];
  frame.box(0, 2.45, 0.1, 4.6, 0.12, 1.7, 0, false);
  for (const x of [-2.2, -0.75, 0.75, 2.2]) frame.box(x, 0, -0.62, 0.06, 2.45, 0.06);
  frame.box(0, 0.45, -0.35, 2.6, 0.05, 0.36, 0, false);
  frame.box(2.2, 0.2, 0.05, 0.14, 2.1, 1.25, 0, false);
  const panes = new GeoBuilder();
  panes.box(0, 0.3, -0.62, 4.3, 2.05, 0.015, 0, false);
  const poster = new GeoBuilder();
  for (const s of [-1, 1]) {
    const x = 2.2 + s * 0.075;
    const q = [[-s, 0.3], [s, 0.3], [s, 2.2], [-s, 2.2]].map(([k, y], i) =>
      poster.vertex(x, y!, 0.05 - k! * 0.54, s, 0, 0, i === 1 || i === 2 ? 1 : 0, i > 1 ? 1 : 0),
    );
    poster.quad(q[0]!, q[1]!, q[2]!, q[3]!);
  }
  group.add(scatter(frame.build(), metal, shelters, { small: true }));
  group.add(
    scatter(panes.build(), enhance(new THREE.MeshStandardMaterial({ color: 0x9fb8bd, roughness: 0.04, metalness: 0.2, transparent: true, opacity: 0.22, depthWrite: false }), { key: 'pane' }), shelters, { cast: false, small: true }),
    scatter(poster.build(), enhance(new THREE.MeshStandardMaterial({ roughness: 0.2 }), {
      key: 'poster',
      vertexPars: 'varying vec2 vPos2;',
      vertexMain: 'vPos2 = uv;',
      fragmentPars: 'varying vec2 vPos2;',
      surface: `{ vec2 p = vPos2; float id = hash21(floor(vWPos.xz / 9.0));
        vec3 a = 0.5 + 0.45 * cos(6.28 * (id + vec3(0.0, 0.33, 0.6))), b = 0.5 + 0.45 * cos(6.28 * (id * 3.0 + vec3(0.5, 0.2, 0.0)));
        vec3 c = mix(a, b, smoothstep(0.2, 0.9, p.y + 0.25 * sin(p.x * 3.0 + id * 9.0)));
        c = mix(c, vec3(0.96), smoothstep(0.3, 0.29, length((p - vec2(0.5, 0.58)) * vec2(1.0, 1.7))));
        float t = step(abs(p.y - 0.2), 0.02) * step(abs(p.x - 0.5), 0.34) + step(abs(p.y - 0.13), 0.01) * step(abs(p.x - 0.5), 0.24);
        c = mix(c, vec3(1.0), min(t, 1.0)); c *= c;
        diffuseColor.rgb = c * 0.6; totalEmissiveRadiance += c * mix(0.25, 1.7, uNight); }`,
    }), shelters, { cast: false, small: true }),
  );

  // --- Signals.
  const pole = new GeoBuilder();
  pole.color = [0.1, 0.105, 0.11];
  pole.tube(0, 0, 0, 0.075, 0.065, 3.5, 10);
  pole.color = [0.022, 0.022, 0.024];
  pole.box(0, 2.42, 0.13, 0.46, 1.14, 0.03, 0, false);
  pole.box(0, 2.5, 0.22, 0.3, 0.98, 0.2, 0, false);
  for (let k = 0; k < 3; k++) {
    // Hoods over the lamps.
    const y = 2.66 + k * 0.32;
    pole.box(0, y + 0.115, 0.4, 0.25, 0.014, 0.2, 0, false);
    for (const x of [-0.12, 0.12]) pole.box(x, y - 0.03, 0.39, 0.012, 0.15, 0.16, 0, false);
  }
  group.add(scatter(pole.build(), metal, poles, { small: true }));
  const disc = new THREE.CircleGeometry(0.105, 20);
  const lampMat = new THREE.ShaderMaterial({
    vertexShader: 'varying vec3 vC; varying vec2 vP; void main(){ vC = instanceColor; vP = position.xy; gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0); }',
    fragmentShader: `varying vec3 vC; varying vec2 vP; void main(){ float d = length(vP) / 0.105;
      vec2 g = abs(fract(vP * 62.0) - 0.5); float led = 0.65 + 0.6 * smoothstep(0.4, 0.1, length(g));
      gl_FragColor = vec4(vC * led * (1.15 - 0.4 * d * d), 1.0); }`,
  });
  const lamps = new THREE.InstancedMesh(disc, lampMat, heads.length * 3);
  lamps.frustumCulled = false;
  const m = new THREE.Matrix4();
  heads.forEach((h, n) => {
    const s = Math.sin(h.yaw);
    const k = Math.cos(h.yaw);
    for (let r = 0; r < 3; r++) {
      m.makeRotationY(h.yaw).setPosition(h.x + s * 0.325, h.y + 3.3 - r * 0.32, h.z + k * 0.325);
      lamps.setMatrixAt(n * 3 + r, m);
      lamps.setColorAt(n * 3 + r, OFF[r]!);
    }
  });
  group.add(lamps);
  const shown: (Lamp | '')[] = heads.map(() => '');
  const updateSignals = (time: number): void => {
    let changed = false;
    heads.forEach((h, n) => {
      const now = signal(h.i, h.j, h.dir, time);
      if (now === shown[n]) return;
      shown[n] = now;
      changed = true;
      const on = [now === 'red' || now === 'ready', now === 'amber' || now === 'ready', now === 'green'];
      for (let r = 0; r < 3; r++) lamps.setColorAt(n * 3 + r, (on[r] ? ON : OFF)[r]!);
    });
    if (changed && lamps.instanceColor) lamps.instanceColor.needsUpdate = true;
  };
  updateSignals(0);

  bakeLamps(c, lights);
  group.traverse((o) => {
    o.updateMatrixWorld();
    o.matrixAutoUpdate = false;
  });
  return { group, parking, pieces, updateSignals };
}
const ON = [new THREE.Color(9, 0.35, 0.12), new THREE.Color(9, 3.4, 0.2), new THREE.Color(0.25, 7.5, 2.6)];
const OFF = [new THREE.Color(0.05, 0.008, 0.006), new THREE.Color(0.05, 0.026, 0.006), new THREE.Color(0.006, 0.04, 0.02)];

/** Draws the pools of light under the lamps into one map of the whole city. */
function bakeLamps(c: CityLayout, lights: readonly { x: number; z: number; r: number; k: number }[]): void {
  const S = 2048;
  const pad = 40;
  const x0 = c.bounds.x0 - pad;
  const z0 = c.bounds.z0 - pad;
  const w = c.bounds.x1 - c.bounds.x0 + pad * 2;
  const d = c.bounds.z1 - c.bounds.z0 + pad * 2;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = S;
  const g = canvas.getContext('2d')!;
  g.fillStyle = '#000';
  g.fillRect(0, 0, S, S);
  g.globalCompositeOperation = 'lighter';
  for (const l of lights) {
    const px = ((l.x - x0) / w) * S;
    const pz = ((l.z - z0) / d) * S;
    const r = (l.r / w) * S;
    const gr = g.createRadialGradient(px, pz, 0, px, pz, r);
    for (let i = 0; i <= 8; i++) {
      const t = i / 8;
      const f = Math.pow(1 / (1 + 3.2 * t * t), 1.5) * (1 - t * t) * l.k;
      gr.addColorStop(t, `rgb(${String(Math.round(205 * f))},${String(Math.round(152 * f))},${String(Math.round(92 * f))})`);
    }
    g.fillStyle = gr;
    g.fillRect(px - r, pz - r, r * 2, r * 2);
  }
  const t = new THREE.CanvasTexture(canvas);
  t.flipY = false;
  shared.uLampMap.value = t;
  shared.uLampRect.value.set(x0, z0, 1 / w, 1 / d);
}
