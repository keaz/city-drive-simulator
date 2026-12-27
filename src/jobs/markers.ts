import * as THREE from 'three';
import { SMALL } from '../core/layers.ts';
import { OVERLAY, plain } from '../core/lit.ts';
import { COLOURS, ICONS } from '../ui/icons.ts';
import { BAYS } from '../world/layout.ts';
import type { Gate, JobKind } from './plan.ts';
import type { Track } from './route.ts';

// Rings, gates, bays and arrows of light in the streets. They all share one shader; `aP` says which
// part a corner belongs to and where on it: [part, across, along].

const KINDS: readonly JobKind[] = ['delivery', 'race', 'drift', 'parking'];
const RINGS = 32;
const ARROWS = 22;
/** Distance between two arrows on the road, m. */
const GAP = 7;
/** A corner is announced from this far away, m. */
const WARN = 130;
/** Pictures on the signs: one for each kind of job, then an arrow to each side. */
const BOARDS = KINDS.length + 2;
const GATE = { half: 3.45, top: 4.5 };
const WHITE = new THREE.Color(1, 1, 1);
const AMBER = new THREE.Color('#ffb21a');
const RED = new THREE.Color('#ff3b2f');
const mixed = new THREE.Color();

class Shape {
  private readonly pos: number[] = [];
  private readonly part: number[] = [];
  private readonly index: number[] = [];

  corner(p: readonly [number, number, number], part: number, u: number, v: number): number {
    this.pos.push(...p);
    this.part.push(part, u, v);
    return this.pos.length / 3 - 1;
  }
  quad(a: number, b: number, c: number, d: number): void {
    this.index.push(a, b, c, a, c, d);
  }
  /** Flat on the road. `u` and `v` run to ±`w` and ±`l`. */
  flat(part: number, x: number, z: number, w: number, l: number): this {
    const y = 0.025;
    const c = (i: number, j: number): number => this.corner([x * i, y, z * j], part, w * i, l * j);
    this.quad(c(-1, -1), c(1, -1), c(1, 1), c(-1, 1));
    return this;
  }
  tube(part: number, from: readonly [number, number, number], to: readonly [number, number, number], r: number, n: number): this {
    const up = Math.abs(to[1] - from[1]) > 0.1;
    const base = this.pos.length / 3;
    for (let i = 0; i <= n; i++) {
      const a = (i / n) * Math.PI * 2;
      const [c, s] = [Math.cos(a) * r, Math.sin(a) * r];
      for (const [k, e] of [from, to].entries()) this.corner(up ? [e[0] + c, e[1], e[2] + s] : [e[0], e[1] + c, e[2] + s], part, i / n, k);
    }
    for (let i = 0; i < n; i++) this.quad(base + i * 2, base + i * 2 + 1, base + i * 2 + 3, base + i * 2 + 2);
    return this;
  }
  sign(): this {
    const c = (i: number, j: number): number => this.corner([i, j, 0], 2, i, j);
    this.quad(c(-1, -1), c(1, -1), c(1, 1), c(-1, 1));
    return this;
  }
  veil(): this {
    const c = (i: number, j: number): number => this.corner([i * GATE.half, 0.05 + j * (GATE.top - 0.05), 0], 4, i, j);
    this.quad(c(-1, 0), c(1, 0), c(1, 1), c(-1, 1));
    return this;
  }
  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('aP', new THREE.Float32BufferAttribute(this.part, 3));
    g.setIndex(this.index);
    return g;
  }
}

/** Copies of one shape, each with its own colour, strength, picture and one free number. */
class Copies {
  readonly mesh: THREE.InstancedMesh;
  private readonly tint: THREE.InstancedBufferAttribute;
  private readonly kind: THREE.InstancedBufferAttribute;
  private readonly at = new THREE.Matrix4();
  private n = 0;

  constructor(shape: Shape, material: THREE.Material, most: number, order: number) {
    const g = shape.build();
    this.tint = new THREE.InstancedBufferAttribute(new Float32Array(most * 4), 4).setUsage(THREE.DynamicDrawUsage);
    this.kind = new THREE.InstancedBufferAttribute(new Float32Array(most * 2), 2).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('iTint', this.tint);
    g.setAttribute('iKind', this.kind);
    this.mesh = new THREE.InstancedMesh(g, material, most);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = order;
    this.mesh.layers.set(SMALL); // not in the car's mirror picture
    this.mesh.count = 1; // drawn once behind the menu, too small to see, so nothing has to be prepared later
    this.mesh.setMatrixAt(0, this.at.makeScale(0, 0, 0));
  }
  begin(): void {
    this.n = 0;
  }
  put(q: On, c: THREE.Color, strength: number, kind = 0, extra = 0): void {
    if (strength < 0.01 || this.n >= this.mesh.instanceMatrix.count) return;
    this.mesh.setMatrixAt(this.n, this.at.makeRotationFromEuler(tilt.set(-Math.atan(q.grade ?? 0), q.yaw, 0, 'YXZ')).setPosition(q.x, q.y ?? 0, q.z));
    this.tint.setXYZW(this.n, c.r, c.g, c.b, strength);
    this.kind.setXY(this.n++, kind, extra);
  }
  end(): void {
    this.mesh.count = this.n;
    this.mesh.visible = this.n > 0;
    this.mesh.instanceMatrix.needsUpdate = this.tint.needsUpdate = this.kind.needsUpdate = true;
  }
}

/** A place on the road: with a height and a slope outside the centre. */
interface On {
  x: number;
  y?: number;
  z: number;
  yaw: number;
  grade?: number;
}
const tilt = new THREE.Euler();

/** The signs over the rings: a coloured board with the drawing of the job. */
function signs(): THREE.CanvasTexture {
  const S = 192;
  const c = document.createElement('canvas');
  c.width = S * BOARDS;
  c.height = S;
  const g = c.getContext('2d')!;
  KINDS.forEach((k, i) => {
    g.save();
    g.translate(i * S, 0);
    g.fillStyle = '#10151b';
    g.beginPath();
    g.roundRect(6, 6, S - 12, S - 12, 44);
    g.fill();
    g.fillStyle = COLOURS[k];
    g.beginPath();
    g.roundRect(16, 16, S - 32, S - 32, 36);
    g.fill();
    g.translate(S * 0.2, S * 0.2);
    g.scale((S * 0.6) / 24, (S * 0.6) / 24);
    g.strokeStyle = '#10151b';
    g.lineWidth = 2.7;
    g.lineJoin = g.lineCap = 'round';
    g.stroke(new Path2D(ICONS[k]));
    g.restore();
  });
  for (const [i, way] of [-1, 1].entries()) {
    g.save();
    g.translate((KINDS.length + i + 0.5) * S, S / 2);
    // White here; it takes the colour of the job.
    for (const [fill, edge] of [['#10151b', 0], ['#ffffff', 9]] as const) {
      g.fillStyle = fill;
      g.beginPath();
      g.roundRect(-S / 2 + 6 + edge, -S * 0.34 + edge, S - 12 - edge * 2, S * 0.68 - edge * 2, 26 - edge);
      g.fill();
    }
    g.strokeStyle = '#10151b';
    g.lineWidth = 18;
    for (const x of [-46, 0, 46]) {
      g.beginPath();
      g.moveTo(x - 17 * way, -38);
      g.lineTo(x + 17 * way, 0);
      g.lineTo(x - 17 * way, 38);
      g.stroke();
    }
    g.restore();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

const VERTEX = /* glsl */ `
attribute vec3 aP; attribute vec4 iTint; attribute vec2 iKind;
varying vec3 vP; varying vec4 vTint; varying vec2 vKind; varying float vFar, vFace;
void main(){
  vP = aP; vTint = iTint; vKind = iKind;
  vec4 w = instanceMatrix * vec4(position, 1.0);
  if (abs(aP.x - 2.0) < 0.5) {
    // Signs turn to the viewer and stay large enough to read from far away.
    vec3 c = instanceMatrix[3].xyz, to = cameraPosition - c;
    bool corner = iKind.x > 3.5;
    float k = clamp(length(to) * 0.016, 0.34, 2.2) * (corner ? 1.7 : 1.0) * length(instanceMatrix[0].xyz);
    vec3 side = normalize(vec3(to.z, 0.0, -to.x));
    w = vec4(c + side * position.x * k + vec3(0.0, (corner ? 2.6 : 1.75) + k * (1.15 + position.y), 0.0), 1.0);
  }
  vFar = distance(cameraPosition, w.xyz);
  // How much a round wall faces the viewer: its sides fade out.
  vFace = abs(dot(normalize(w.xz - instanceMatrix[3].xz + 1e-4), normalize(cameraPosition.xz - w.xz)));
  gl_Position = projectionMatrix * viewMatrix * w;
}`;

const FRAGMENT = /* glsl */ `
varying vec3 vP; varying vec4 vTint; varying vec2 vKind; varying float vFar, vFace;
uniform sampler2D tSigns; uniform float uTime, uNight;
float line(float d, float w){ float f = fwidth(d); return 1.0 - smoothstep(w - f, w + f, abs(d)); }
void main(){
  vec2 p = vP.yz;
  vec3 c = vTint.rgb * mix(2.6, 1.5, uNight);
  float a = 0.0, extra = vKind.y;
  if (vP.x < 0.5) {
    // Ring on the road. The part that is white grows while the car stands in it.
    float r = length(p), turn = atan(p.x, p.y) / 6.2832 + 0.5;
    a = line(r - 0.9, 0.055) + 0.5 * line(r - 0.74, 0.018) * step(0.45, fract(turn * 12.0 + uTime * 0.12)) + 0.16 * smoothstep(1.0, 0.5, r) * step(r, 0.9);
    c = mix(c, vec3(1.0, 0.97, 0.9) * mix(3.4, 2.4, uNight), step(turn, extra) * step(0.8, r));
  } else if (vP.x < 1.5) {
    // Light that rises from the ring.
    a = 0.42 * pow(1.0 - p.y, 2.2) * smoothstep(0.0, 0.8, vFace) * (0.85 + 0.15 * sin(p.x * 37.7 + uTime * 1.4)) * smoothstep(4.0, 24.0, vFar);
  } else if (vP.x < 2.5) {
    vec4 t = texture2D(tSigns, vec2((vKind.x + p.x * 0.5 + 0.5) / ${BOARDS}.0, p.y * 0.5 + 0.5));
    c = t.rgb * mix(1.5, 0.75, uNight) * (vKind.x > 3.5 ? vTint.rgb : vec3(1.0));
    a = t.a;
  } else if (vP.x < 3.5) {
    a = 0.95;
    c *= 1.3;
  } else if (vP.x < 4.5) {
    // Gate: arrows that rise, or a chequered flag at the finish.
    float edge = smoothstep(1.0, 0.86, abs(p.x));
    float up = fract(p.y * 2.2 + abs(p.x) * 0.9 - uTime * 0.55);
    a = 0.1 + 0.2 * smoothstep(0.55, 0.62, up) * smoothstep(1.0, 0.93, up) + 0.3 * pow(1.0 - p.y, 3.0) + 0.25 * smoothstep(0.8, 1.0, p.y);
    if (extra > 0.5 && p.y > 0.76) {
      vec2 q = floor(vec2(p.x * 9.0, (p.y - 0.76) * 12.5));
      a = 0.9;
      c = vec3(mod(q.x + q.y, 2.0) * mix(1.6, 0.9, uNight) + 0.02);
      edge = 1.0;
    }
    a *= edge * smoothstep(0.5, 5.0, vFar);
  } else if (vP.x < 5.5) {
    // Parking bay, in metres.
    vec2 h = vec2(${(BAYS.wide / 2).toFixed(3)}, ${(BAYS.len / 2).toFixed(3)}), q = h - abs(p);
    float d = min(q.x, q.y), near = max(q.x, q.y);
    a = line(d - 0.1, 0.07) * (0.35 + 0.65 * step(near, 1.5)) + 0.22 + 0.1 * sin(uTime * 3.0);
    a *= step(0.0, d);
  } else {
    // Arrow on the road.
    float d = p.y + abs(p.x) * 0.9;
    a = smoothstep(-0.12, -0.02, d) * smoothstep(0.62, 0.52, d) * step(abs(p.x), 0.98) * extra;
  }
  gl_FragColor = vec4(c, clamp(a, 0.0, 1.0) * vTint.a);
}`;

/** What is shown now. The director fills this in for every frame. */
export interface Scene {
  rings: (On & { kind: JobKind; strength: number; fill: number })[];
  /** `tone`: its own colour, for a gate that belongs to no race. */
  gates: { gate: Gate; strength: number; last: boolean; tone?: string }[];
  bay: (On & { good: boolean }) | null;
  /** The way, how far along it the car is, and whose colour it has. */
  /** `heat`: how much too fast the car is for a place on the way, 0 to 1. */
  way: { track: Track; from: number; to: number; kind: JobKind; heat?: (d: number) => number } | null;
}

/** Draws what belongs to the jobs into the streets. */
export class Markers {
  readonly group = new THREE.Group();
  private readonly colour = new Map(KINDS.map((k) => [k, new THREE.Color(COLOURS[k])]));
  private readonly tones = new Map<string, THREE.Color>();
  private readonly rings: Copies;
  private readonly gates: Copies;
  private readonly bays: Copies;
  private readonly arrows: Copies;
  private readonly turns: Copies;

  constructor() {
    // The marks cover the road and take away the wet road's mirror below them, or the low sun on it would hide them.
    const m = plain('markers', VERTEX, FRAGMENT, { ...OVERLAY, blendDstAlpha: THREE.OneMinusSrcAlphaFactor, side: THREE.DoubleSide, uniforms: { tSigns: { value: signs() } }, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    const R = 2.35;
    const { half, top } = GATE;
    this.rings = new Copies(new Shape().flat(0, R, R, 1, 1).tube(1, [0, 0.02, 0], [0, 2.8, 0], R * 0.9, 36).sign(), m, RINGS, 3);
    this.gates = new Copies(new Shape().veil().tube(3, [-half, 0, 0], [-half, top, 0], 0.06, 8).tube(3, [half, 0, 0], [half, top, 0], 0.06, 8).tube(3, [-half, top, 0], [half, top, 0], 0.06, 8), m, 12, 4);
    this.bays = new Copies(new Shape().flat(5, BAYS.wide / 2, BAYS.len / 2, BAYS.wide / 2, BAYS.len / 2).sign(), m, 1, 3);
    this.arrows = new Copies(new Shape().flat(6, 0.75, 1.5, 1, 1), m, ARROWS, 2);
    this.turns = new Copies(new Shape().sign(), m, 1, 5);
    this.group.add(this.rings.mesh, this.gates.mesh, this.bays.mesh, this.arrows.mesh, this.turns.mesh);
  }

  draw(s: Scene, time: number, eye: { x: number; z: number }): void {
    const all = [this.rings, this.gates, this.bays, this.arrows, this.turns];
    for (const c of all) c.begin();
    // Far ones first, so that near signs cover them.
    const far = (r: { x: number; z: number }): number => (r.x - eye.x) ** 2 + (r.z - eye.z) ** 2;
    s.rings.sort((a, b) => far(b) - far(a));
    s.gates.sort((a, b) => far(b.gate) - far(a.gate));
    for (const r of s.rings) this.rings.put(r, this.colour.get(r.kind)!, r.strength, KINDS.indexOf(r.kind), r.fill);
    for (const g of s.gates) {
      if (g.tone && !this.tones.has(g.tone)) this.tones.set(g.tone, new THREE.Color(g.tone));
      this.gates.put(g.gate, g.tone ? this.tones.get(g.tone)! : this.colour.get('race')!, g.strength, 0, g.last ? 1 : 0);
    }
    if (s.bay) this.bays.put(s.bay, s.bay.good ? WHITE : this.colour.get('parking')!, 1, 3);
    if (s.way) {
      // Arrows keep their place on the road while the car drives over them.
      const { track, from, to, kind, heat } = s.way;
      const bend = track.bends.find((b) => b.d > from);
      if (bend && bend.d < from + WARN) this.turns.put({ ...bend, yaw: 0 }, this.colour.get(kind)!, Math.min(1, (from + WARN - bend.d) / 25), KINDS.length + (bend.left ? 0 : 1));
      const first = Math.ceil((from + 5) / GAP);
      for (let i = 0; i < ARROWS; i++) {
        const d = (first + i) * GAP;
        if (d > to) break;
        const q = track.at(d);
        const ahead = d - from;
        const wave = 0.4 + 0.6 * Math.pow(0.5 + 0.5 * Math.cos(d * 0.11 - time * 5), 3);
        const h = heat?.(d) ?? 0;
        const base = this.colour.get(kind)!;
        this.arrows.put(q, h <= 0 ? base : (h < 0.5 ? mixed.copy(base).lerp(AMBER, h * 2) : mixed.copy(AMBER).lerp(RED, h * 2 - 1)).multiplyScalar(1 + 0.6 * Math.min(1, h)), Math.min(1, (ahead - 4) / 5) * Math.min(1, (ARROWS * GAP - ahead) / 50), 0, h > 0 ? Math.max(wave, 0.65 + 0.35 * Math.min(1, h)) : wave);
      }
    }
    for (const c of all) c.end();
  }
}
