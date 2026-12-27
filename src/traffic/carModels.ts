import * as THREE from 'three';
import { lit, OVERLAY, plain, withRays } from '../core/lit.ts';
import { picture } from '../core/pictures.ts';
import { Rng } from '../core/rng.ts';
import { CAST, type Cast } from '../core/shadows.ts';
import { loadModel } from '../vehicle/model.ts';

// Everyday cars for the traffic. Their shapes and pictures come from `traffic.glb`, made by `tools/traffic.mjs`;
// the shader adds paint in any colour, burning lamps, number plates, and the people behind the windows.

export interface ModelSpec {
  /** Name of its parts in `traffic.glb`. */
  name: string;
  length: number;
  width: number;
  height: number;
  wheel: number; // radius
  axleF: number;
  axleR: number;
  /** Half the distance between the wheels on one axle. */
  track: number;
  /** Lower edge of the windows; base of the windscreen and of the rear window; where the front seats stand. */
  cabin: readonly [sill: number, front: number, rear: number, seats: number];
  kind: 0 | 1 | 2; // car, van, bus
  share: number;
  /** Paints to choose from. A model with a single white one keeps the colours of its picture. */
  colors: readonly number[];
}

const PAINTS = [0x8f9296, 0x1b1d20, 0xb9bbb9, 0xcccdca, 0x3a3e44, 0x0d2745, 0x5c0c10, 0x24303a, 0x6d7074, 0x14301f, 0x7c2a10, 0x9aa3a8];
const BRIGHT = [...PAINTS, 0xb01217, 0x1d5fa8, 0xd8a11a];
const OWN = [0xffffff];

/** Sizes as `tools/traffic.mjs` prints them. */
export const MODELS: readonly ModelSpec[] = [
  { name: 'saloon', length: 4.66, width: 1.8, height: 1.44, wheel: 0.326, axleF: 1.42, axleR: -1.39, track: 0.75, cabin: [0.96, 1.08, -1.53, -0.12], kind: 0, share: 2, colors: PAINTS },
  { name: 'estate', length: 4.69, width: 1.81, height: 1.48, wheel: 0.326, axleF: 1.48, axleR: -1.33, track: 0.75, cabin: [0.96, 1.14, -2.21, -0.08], kind: 0, share: 1.4, colors: PAINTS },
  { name: 'hatchback', length: 4.15, width: 1.71, height: 1.42, wheel: 0.315, axleF: 1.28, axleR: -1.24, track: 0.72, cabin: [0.96, 1.15, -1.85, -0.16], kind: 0, share: 2, colors: BRIGHT },
  { name: 'compact', length: 3.58, width: 1.48, height: 1.45, wheel: 0.267, axleF: 1.14, axleR: -1.15, track: 0.64, cabin: [0.92, 1.1, -1.56, -0.12], kind: 0, share: 1.4, colors: BRIGHT },
  { name: 'coupe', length: 4.45, width: 1.75, height: 1.34, wheel: 0.315, axleF: 1.28, axleR: -1.26, track: 0.68, cabin: [0.85, 0.81, -1.73, -0.36], kind: 0, share: 0.7, colors: BRIGHT },
  { name: 'minivan', length: 4.7, width: 1.73, height: 1.8, wheel: 0.324, axleF: 1.53, axleR: -1.37, track: 0.72, cabin: [1.11, 1.57, -2.21, 0.28], kind: 0, share: 1, colors: PAINTS },
  { name: 'suv', length: 4.61, width: 1.78, height: 1.73, wheel: 0.376, axleF: 1.45, axleR: -1.28, track: 0.73, cabin: [1.14, 1.1, -2.22, -0.12], kind: 0, share: 1.8, colors: PAINTS },
  { name: 'offroad', length: 4.02, width: 1.83, height: 1.6, wheel: 0.365, axleF: 1.23, axleR: -1.14, track: 0.73, cabin: [1.12, 0.48, -1.66, -0.5], kind: 0, share: 0.6, colors: [0x14301f, 0x7c2a10, 0x1b1d20, 0x8a7a55, 0xb9bbb9] },
  { name: 'pickup', length: 5.13, width: 1.75, height: 1.68, wheel: 0.372, axleF: 1.7, axleR: -1.46, track: 0.72, cabin: [1.12, 1.35, -0.65, 0.1], kind: 0, share: 0.7, colors: PAINTS },
  { name: 'roadster', length: 4.23, width: 1.84, height: 1.12, wheel: 0.324, axleF: 1.27, axleR: -1.38, track: 0.74, cabin: [0.72, 0.9, -0.43, -0.2], kind: 0, share: 0.25, colors: [0xb01217, 0xd8a11a, 0x1b1d20, 0xcccdca] },
  { name: 'taxi', length: 5.32, width: 1.94, height: 1.57, wheel: 0.358, axleF: 1.59, axleR: -1.31, track: 0.78, cabin: [0.97, 1.15, -1.68, -0.1], kind: 0, share: 1, colors: OWN },
  { name: 'van', length: 5.58, width: 1.96, height: 2.06, wheel: 0.391, axleF: 1.77, axleR: -1.61, track: 0.83, cabin: [1.31, 1.89, 0.5, 0.75], kind: 1, share: 1, colors: OWN },
  { name: 'bus', length: 10.4, width: 2.23, height: 2.63, wheel: 0.454, axleF: 3.2, axleR: -3.12, track: 0.97, cabin: [1.3, 5.01, -5, 4], kind: 2, share: 0.6, colors: OWN },
];

interface Shapes {
  near: THREE.BufferGeometry;
  far: THREE.BufferGeometry;
}
interface Parts extends Shapes {
  wheel: THREE.BufferGeometry;
  skin: THREE.Texture | null;
  rim: THREE.Texture | null;
}
const loaded = new Map<string, Parts>();
let lampSheet: THREE.Texture | null = null;

/** Fetches the shapes of all cars. Must be done before the traffic is made. */
export async function loadCars(): Promise<void> {
  lampSheet = picture('vehicles/lamps.webp', { colour: true, anisotropy: 4 });
  const model = await loadModel('traffic.glb');
  model.updateMatrixWorld(true);
  const part = (name: string): { shape: THREE.BufferGeometry; map: THREE.Texture | null } => {
    const m = model.getObjectByName(name) as THREE.Mesh | undefined;
    if (!m) throw new Error(`traffic.glb has no ${name}`);
    const map = (m.material as THREE.MeshStandardMaterial).map;
    if (map) {
      map.colorSpace = THREE.NoColorSpace; // the shader reads the numbers as they are
      map.anisotropy = 4;
    }
    return { shape: plainShape(m), map };
  };
  for (const { name } of MODELS) {
    const [near, wheel] = [part(name), part(`${name}-wheel`)];
    loaded.set(name, { near: near.shape, far: part(`${name}-far`).shape, wheel: wheel.shape, skin: near.map, rim: wheel.map });
  }
}
/** The packed numbers of a model as metres. */
function plainShape(m: THREE.Mesh): THREE.BufferGeometry {
  const from = m.geometry as THREE.BufferGeometry;
  const g = new THREE.BufferGeometry();
  for (const [name, size] of [['position', 3], ['normal', 3], ['uv', 2]] as const) {
    const a = from.getAttribute(name);
    const out = new Float32Array(a.count * size);
    for (let i = 0; i < a.count; i++) for (let k = 0; k < size; k++) out[i * size + k] = a.getComponent(i, k);
    g.setAttribute(name, new THREE.BufferAttribute(out, size));
  }
  g.setAttribute('aPart', from.getAttribute('color'));
  g.setIndex(from.getIndex());
  g.applyMatrix4(m.matrixWorld);
  g.computeBoundingSphere();
  return g;
}
/** Stands in for a car where nothing is drawn, as in the tests. */
function box(m: ModelSpec): Parts {
  const near = new THREE.BoxGeometry(m.width, m.height, m.length).translate(0, m.height / 2, 0);
  return { near, far: near.clone(), wheel: new THREE.BoxGeometry(0.6, 1, 1), skin: null, rim: null };
}
const partsOf = (m: ModelSpec): Parts => loaded.get(m.name) ?? box(m);

const BODY = /* glsl */ `
{
  float part = floor(vPart.r * 5.1 + 0.5), y = vOP.y, on = step(0.5, vLamps.z);
  occ = mix(0.22, 1.0, vPart.g) * mix(0.55, 1.0, smoothstep(0.1, 0.7, y));
  if (part < 0.5) {
    vec3 t = texture2D(tSkin, vAt).rgb;
    if (uAxle.w > 0.5) {
      // Own colours: whatever is not nearly black is painted.
      color = t * t * (0.3 * t + 0.7); float l = dot(color, vec3(0.3, 0.5, 0.2));
      coat = smoothstep(0.012, 0.05, l); rough = mix(0.7, 0.42, coat); metal = 0.0;
    } else {
      float paint = smoothstep(0.3, 0.7, t.g), shade = t.r * t.r;
      color = mix(vec3(shade), vTint * shade * 1.1, paint);
      coat = paint; metal = mix(step(0.22, shade) * step(t.b, 0.5), 0.35, paint); rough = mix(clamp(t.b, 0.3, 0.85), 0.42, paint);
    }
    // Road dirt gathers low down.
    float dirt = smoothstep(0.75, 0.2, y) * smoothstep(0.2, 0.7, fbm(vOP.zy * 3.0 + vId * 5.0));
    color = mix(color, vec3(0.17, 0.15, 0.125), 0.4 * dirt); coat *= 1.0 - 0.7 * dirt;
  } else if (part < 1.5) {
    glow += 0.72 * cabin(vOP, normalize(vOP - vEye), -V, ambientAt(LOW + G * 1.4), on);
    color = vec3(0.004); metal = 0.0; rough = 0.04; f0 = vec3(0.055); occ = 1.0;
  } else if (part < 2.5) {
    vec3 t = texture2D(tLamps, vAt).rgb; float k = floor(vPart.b * 15.94 + 0.5);
    color = t * 0.7; metal = 0.0; coat = 1.0; rough = 0.3; occ = 1.0;
    float blink = k == 3.0 ? step(0.5, vLamps.y) : k == 4.0 ? step(vLamps.y, -0.5) : 0.0;
    glow += t * (k == 1.0 ? on * (0.9 + 15.0 * uLamps) : k == 2.0 ? on * 2.6 * uLamps + 20.0 * vLamps.x : 14.0 * blink);
  } else {
    vec2 row = vec2(mod(vId, 2.0), floor(mod(vId, 16.0) * 0.5));
    color = mix(vec3(0.03), vOP.z > 0.0 ? vec3(0.62) : vec3(0.6, 0.42, 0.05), texture2D(tPlate, (row + vAt) / vec2(2.0, 8.0)).r);
    metal = 0.0; rough = 0.45; occ = 1.0;
  }
}`;

/** What is seen through the windows: seats, people, and the street on the other side. */
const CABIN = /* glsl */ `
varying vec4 vPart; varying vec2 vAt; varying vec3 vOP; flat varying vec3 vLamps, vEye; flat varying float vId;
uniform vec4 uDim, uAxle, uScreen, uPillar, uLampY; uniform sampler2D tPlate, tSkin, tLamps;
float box(vec2 p, vec2 c, vec2 h, float r){ vec2 d = abs(p - c) - h + r; return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0) - r; }
float hitBox(vec3 o, vec3 d, vec3 c, vec3 h){ vec3 m = (c - o) / d, k = abs(h / d), a = m - k, b = m + k; float n = max(max(a.x, a.y), a.z); return n > min(min(b.x, b.y), b.z) || n < 0.0 ? 99.0 : n; }
float hitBall(vec3 o, vec3 d, vec3 c, vec3 r){ vec3 q = (o - c) / r, e = d / r; float a = dot(e, e), b = dot(q, e), s = b * b - a * (dot(q, q) - 1.0); return s < 0.0 ? 99.0 : (-b - sqrt(s)) / a; }
vec3 clothes(vec2 who){ vec3 h = hash23(who); return 0.25 * mix(vec3(dot(h, vec3(0.333))), h, 0.3); }
vec3 cabin(vec3 o, vec3 d, vec3 wd, Ambient a, float busy){
  float H = uPillar.w, F = uDim.w, W = uDim.y; bool bus = uAxle.z > 1.5, van = uAxle.z > 0.5 && !bus;
  float z1 = bus ? uDim.x - 0.1 : uScreen.x - 0.1, z0 = bus ? 0.1 - uDim.x : van ? uPillar.x - 0.25 : uScreen.w + 0.1, sill = bus ? 1.1 : uLampY.z + 0.08;
  vec3 light = ambientOn(a, vec3(0.0, 1.0, 0.0));
  if (bus) light = light * 1.5 + vec3(1.0, 0.93, 0.8) * (0.2 + 1.3 * uLamps) * busy;
  vec3 c = vec3(0.0, (F + H) * 0.5, (z0 + z1) * 0.5), h = vec3(W - 0.1, (H - F) * 0.5 - 0.05, (z1 - z0) * 0.5);
  d = vec3(abs(d.x) < 1e-3 ? 1e-3 : d.x, abs(d.y) < 1e-3 ? 1e-3 : d.y, abs(d.z) < 1e-3 ? 1e-3 : d.z);
  vec3 tt = (c + sign(d) * h - o) / d;
  float t = max(min(tt.x, min(tt.y, tt.z)), 0.0), r1 = hash21(vec2(vId, 1.7)), r2 = hash21(vec2(vId, 8.3)), n;
  vec3 e = o + d * t, col = light * (e.y > H - 0.12 ? 0.05 : 0.02);
  if (e.y > sill && e.y < H - 0.14 && !(van && e.z < z0 + 0.02)) col = softMirror(wd, 0.35, a) * 0.13;
  vec3 seat = mix(vec3(0.03), vec3(0.13, 0.11, 0.09), step(0.75, r1)), tone = vec3(-1.0);
  if (bus) {
    seat = vec3(0.03, 0.07, 0.2);
    for (int s = 0; s < 2; s++) {
      n = ((s == 0 ? 0.7 : -0.7) - o.x) / d.x;
      if (n < 0.0 || n > t) continue;
      vec3 k = o + d * n; float i = floor(k.z / 0.86), f = (fract(k.z / 0.86) - 0.5) * 0.86, r = hash21(vec2(i, vId * 3.0 + float(s)));
      if (abs(k.z) > uDim.x - 1.3) continue;
      bool head = length(vec2(f - 0.17, k.y - 1.5 - 0.08 * r)) < 0.115, body_ = box(vec2(f - 0.14, k.y), vec2(0.0, 1.13), vec2(0.13, 0.27), 0.11) < 0.0;
      if (busy > 0.5 && r > 0.55 && (head || body_)) { t = n; tone = head ? mix(vec3(0.03, 0.02, 0.015), vec3(0.3, 0.17, 0.1), step(0.0, 0.17 + k.y - 1.55 - f)) : clothes(vec2(i, vId)); }
      else if (abs(f + 0.05) < 0.06 && k.y < 1.5) { t = n; tone = seat; }
    }
    n = hitBox(o, d, vec3(0.0, 1.28, z1 - 0.25), vec3(W, 0.12, 0.2)); if (n < t) { t = n; tone = vec3(0.02); }
  } else {
    float zs = van ? uPillar.x + 0.1 : uPillar.x + 0.1, top = H - 0.36;
    for (int s = -1; s < 2; s += 2) {
      float X = float(s) * 0.37;
      n = min(hitBox(o, d, vec3(X, (F + top) * 0.5 - 0.05, zs), vec3(0.2, (top - F) * 0.5 - 0.05, 0.06)), min(hitBall(o, d, vec3(X, top - 0.12, zs), vec3(0.25, 0.17, 0.08)), hitBall(o, d, vec3(X, top + 0.09, zs - 0.03), vec3(0.13, 0.07, 0.05))));
      if (n > 0.0 && n < t) { t = n; tone = seat; }
    }
    if (!van) { n = hitBox(o, d, vec3(0.0, F + 0.4, uScreen.z + 0.02), vec3(W - 0.28, 0.42, 0.08)); if (n < t) { t = n; tone = seat; } }
    n = hitBox(o, d, vec3(0.0, uLampY.z - 0.08, uScreen.x - 0.42), vec3(W - 0.2, 0.09, 0.22)); if (n < t) { t = n; tone = vec3(0.02); }
    if (busy > 0.5) for (int s = 0; s < (r2 > 0.6 ? 2 : 1); s++) {
      // The driver sits on the right, sometimes with somebody next to them.
      float X = s == 0 ? -0.37 : 0.37, q = hash21(vec2(vId, 20.0 + float(s)));
      n = hitBall(o, d, vec3(X, H - 0.58, zs + 0.15), vec3(0.22, 0.24, 0.13)); if (n < t && n > 0.0) { t = n; tone = clothes(vec2(vId, float(s))); }
      n = hitBall(o, d, vec3(X, H - 0.27, zs + 0.17), vec3(0.083, 0.12, 0.1));
      if (n < t && n > 0.0) { t = n; vec3 k = o + d * n; tone = k.z > zs + 0.19 && k.y < H - 0.22 ? mix(vec3(0.42, 0.25, 0.17), vec3(0.12, 0.06, 0.035), q) : mix(vec3(0.02, 0.015, 0.01), vec3(0.16, 0.1, 0.05), step(0.7, q)); }
    }
  }
  return tone.x >= 0.0 ? tone * light * (bus ? 0.5 : 0.45) : col;
}`;

let sheet: THREE.CanvasTexture | null = null;
/** Sixteen number plates, dark letters on white. */
function plates(): THREE.Texture | null {
  if (typeof document === 'undefined') return null; // the tests run without a screen
  if (sheet) return sheet;
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 448;
  const g = c.getContext('2d')!;
  g.fillStyle = '#fff';
  g.fillRect(0, 0, c.width, c.height);
  g.fillStyle = '#000';
  g.font = '700 46px "DIN Alternate", "Helvetica Neue", Arial, sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  const rng = new Rng(77);
  const letter = (): string => 'ABCDEFGHJKLMNPRSTUVWXYZ'[rng.int(0, 22)]!;
  for (let i = 0; i < 16; i++) {
    const text = `${letter()}${letter()}${String(rng.int(10, 74))} ${letter()}${letter()}${letter()}`;
    g.fillText(text, 128 + (i % 2) * 256, Math.floor(i / 2) * 56 + 30, 226);
  }
  sheet = new THREE.CanvasTexture(c);
  sheet.flipY = false;
  sheet.anisotropy = 4;
  return sheet;
}

function bodyMaterial(m: ModelSpec, skin: THREE.Texture | null): THREE.ShaderMaterial {
  const four = (a: number, b: number, c: number, d: number): { value: THREE.Vector4 } => ({ value: new THREE.Vector4(a, b, c, d) });
  const [sill, front, rear, seats] = m.cabin;
  return lit({
    key: 'traffic',
    mirror: 'city',
    coat: true,
    uniforms: {
      tPlate: { value: plates() },
      tSkin: { value: skin },
      tLamps: { value: lampSheet },
      uDim: four(m.length / 2, m.width / 2, m.wheel, 0.24),
      uAxle: four(m.axleF, m.axleR, m.kind, m.colors === OWN ? 1 : 0),
      uScreen: four(front, front, rear, rear),
      uPillar: four(seats, 0, 0, m.height),
      uLampY: four(0, 0, sill, sill),
    },
    vertexPars: 'attribute vec4 aPart, aLamps; varying vec4 vPart; varying vec2 vAt; varying vec3 vOP; flat varying vec3 vLamps, vEye; flat varying float vId;',
    vertexMain: `vPart = aPart; vAt = uv; vOP = position; vLamps = aLamps.xyz; vId = aLamps.w;
      vEye = transpose(mat3(toWorld)) * (cameraPosition - toWorld[3].xyz);`,
    fragmentPars: CABIN,
    surface: BODY,
    options: { side: THREE.DoubleSide },
  });
}

const buffer = (count: number, size: number): THREE.InstancedBufferAttribute => new THREE.InstancedBufferAttribute(new Float32Array(count * size), size).setUsage(THREE.DynamicDrawUsage) as THREE.InstancedBufferAttribute;

/** Copies of one shape that are placed anew for every picture: in detail near the player, simpler further away. */
export class Herd {
  readonly group = new THREE.Group();
  protected readonly near: THREE.InstancedMesh;
  protected readonly far: THREE.InstancedMesh;
  private readonly used = new Map<THREE.InstancedMesh, number>();

  constructor(shapes: Shapes, near: THREE.Material, far: THREE.Material, count: number) {
    const make = (shape: THREE.BufferGeometry, material: THREE.Material, layer: number): THREE.InstancedMesh => {
      const m = new THREE.InstancedMesh(shape, material, Math.max(1, count));
      m.count = 0;
      m.castShadow = true;
      m.frustumCulled = false;
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      m.userData['cast'] = { shape: shapes.far, layer } satisfies Cast;
      this.group.add(m);
      return m;
    };
    this.near = make(shapes.near, near, CAST.near);
    this.far = make(shapes.far, far, CAST.middle);
  }

  begin(): void {
    this.used.set(this.near, 0).set(this.far, 0);
  }
  /** Adds one more and gives its number. */
  place(at: THREE.Matrix4, close: boolean): number {
    const m = close ? this.near : this.far;
    const i = this.used.get(m)!;
    this.used.set(m, i + 1);
    m.setMatrixAt(i, at);
    return i;
  }
  end(): void {
    for (const [m, n] of this.used) {
      m.count = n;
      m.visible = n > 0;
      if (n > 0) send(m.instanceMatrix, n);
    }
  }
  protected count(m: THREE.InstancedMesh): number {
    return this.used.get(m) ?? 0;
  }
}
/** Marks the first `n` entries as changed. */
function send(a: THREE.InstancedBufferAttribute, n: number): void {
  a.clearUpdateRanges();
  a.addUpdateRange(0, n * a.itemSize);
  a.needsUpdate = true;
}

/** All cars of one kind, with their wheels. */
export class CarFleet extends Herd {
  readonly wheels: Herd;

  constructor(spec: ModelSpec, count: number) {
    const parts = partsOf(spec);
    const skin = bodyMaterial(spec, parts.skin);
    super(parts, skin, skin, count);
    for (const m of [this.near, this.far]) {
      m.geometry.setAttribute('aLamps', buffer(Math.max(1, count), 4));
      m.instanceColor = buffer(Math.max(1, count), 3);
    }
    withRays(this.near);
    const far = new THREE.CylinderGeometry(1, 1, 0.62, 12).rotateZ(Math.PI / 2);
    this.wheels = new Herd({ near: parts.wheel, far }, rimMaterial(parts.rim), farRim, count * 4);
    this.group.add(this.wheels.group);
  }

  override begin(): void {
    super.begin();
    this.wheels.begin();
  }
  /** `blink` is 1 for left and -1 for right; `on` is 0 for a parked car; `id` picks driver and number plate. */
  put(at: THREE.Matrix4, close: boolean, color: THREE.Color, brake: number, blink: number, on: number, id: number): void {
    const i = this.place(at, close);
    const m = close ? this.near : this.far;
    m.instanceColor!.setXYZ(i, color.r, color.g, color.b);
    (m.geometry.getAttribute('aLamps') as THREE.InstancedBufferAttribute).setXYZW(i, brake, blink, on, id);
  }
  override end(): void {
    super.end();
    this.wheels.end();
    for (const m of [this.near, this.far]) {
      const n = this.count(m);
      if (n === 0) continue;
      send(m.instanceColor!, n);
      send(m.geometry.getAttribute('aLamps') as THREE.InstancedBufferAttribute, n);
    }
  }
}

function rimMaterial(rim: THREE.Texture | null): THREE.ShaderMaterial {
  return lit({
    key: 'wheel',
    uniforms: { tRim: { value: rim } },
    vertexPars: 'varying vec2 vAt; varying float vR;',
    vertexMain: 'vAt = uv; vR = length(position.yz);',
    fragmentPars: 'uniform sampler2D tRim; varying vec2 vAt; varying float vR;',
    // Whatever is bright in the picture is metal; tyres are dull rubber.
    surface: 'vec3 t = texture2D(tRim, vAt).rgb; color = t * t; float mt = smoothstep(0.08, 0.2, color.g) * step(vR, 0.86); metal = mt * 0.9; rough = mix(0.9, 0.32, mt); occ = 0.6;',
    options: { side: THREE.DoubleSide },
  });
}
const farRim = lit({
  key: 'wheel-far',
  vertexPars: 'varying vec3 vOP;',
  vertexMain: 'vOP = position;',
  fragmentPars: 'varying vec3 vOP;',
  surface: 'float mt = step(length(vOP.yz), 0.68) * step(0.2, vOP.x); color = mix(vec3(0.018), vec3(0.17), mt); rough = mix(0.9, 0.4, mt); occ = 0.6;',
});

/** Soft dark patches under cars, where hardly any light from the sky gets to. */
export function underMesh(count: number): THREE.InstancedMesh {
  const m = new THREE.InstancedMesh(
    new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2),
    plain(
      'under',
      `varying vec2 vP; flat varying vec2 vHalf;
      void main(){ vHalf = vec2(length(instanceMatrix[0].xyz), length(instanceMatrix[2].xyz)) * 0.5; vP = position.xz * vHalf * 2.0; gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0); }`,
      `varying vec2 vP; flat varying vec2 vHalf;
      void main(){ vec2 d = abs(vP) - vHalf + ${UNDER.toFixed(2)} + 0.35; float r = length(max(d, 0.0)) + min(max(d.x, d.y), 0.0);
        float a = smoothstep(${UNDER.toFixed(2)} + 0.3, 0.1, r); gl_FragColor = vec4(vec3(0.0), a * a * 0.9); }`,
      { ...OVERLAY, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 },
    ),
    Math.max(1, count),
  );
  m.count = count;
  m.frustumCulled = false;
  m.renderOrder = 3; // also over the light of headlamps from behind
  m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  return m;
}
/** How far the patch reaches out from under the car, m. */
const UNDER = 0.45;
export function underAt(base: THREE.Matrix4, width: number, length: number, to: THREE.Matrix4): THREE.Matrix4 {
  return to.makeScale(width + UNDER * 2, 1, length + UNDER * 2).setPosition(0, 0.02, 0).premultiply(base);
}

/** Wheel positions of a model: left/right, front/back. */
export function wheelSpots(m: ModelSpec): readonly { x: number; z: number; front: boolean }[] {
  const x = m.track;
  return [
    { x, z: m.axleF, front: true },
    { x: -x, z: m.axleF, front: true },
    { x, z: m.axleR, front: false },
    { x: -x, z: m.axleR, front: false },
  ];
}
