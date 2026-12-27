import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { GLASS, lit, solid } from '../core/lit.ts';
import { CAST, type Cast } from '../core/shadows.ts';
import { underAt, underMesh } from '../traffic/carModels.ts';
import { Dashboard } from './dashboard.ts';
import { loadModel } from './model.ts';
import { NameBadge } from './nameBadge.ts';
import type { CarPhysics } from './physics.ts';
import { Ride, type Signals } from './ride.ts';

/** Model middle to centre of mass. */
const OFFSET_Z = -0.13;

export interface Paint {
  name: string;
  main: number;
  second: number;
  metal: number;
  /** Coins; the first six come with the car. */
  price?: number;
}
export const PAINTS: readonly Paint[] = [
  { name: 'Carmine', main: 0x8e0711, second: 0x0b0b0d, metal: 0.45 },
  { name: 'Ocean', main: 0x06336e, second: 0x0b0b0d, metal: 0.55 },
  { name: 'Pearl', main: 0xd9dad6, second: 0x111113, metal: 0.1 },
  { name: 'Graphite', main: 0x23262a, second: 0x0a0a0b, metal: 0.65 },
  { name: 'Amber', main: 0xc25a02, second: 0x0b0b0d, metal: 0.4 },
  { name: 'Forest', main: 0x0b3a24, second: 0x0b0b0d, metal: 0.55 },
  { name: 'Lagoon', main: 0x02665f, second: 0x0b0b0d, metal: 0.5, price: 250 },
  { name: 'Sunflower', main: 0xd19a03, second: 0x0b0b0d, metal: 0.15, price: 300 },
  { name: 'Plum', main: 0x3a0b45, second: 0x0b0b0d, metal: 0.6, price: 400 },
  { name: 'Rose', main: 0xb8486a, second: 0x111113, metal: 0.4, price: 500 },
  { name: 'Ice', main: 0x7fb4cc, second: 0x0b0b0d, metal: 0.7, price: 600 },
  { name: 'Lime', main: 0x6f9e06, second: 0x0b0b0d, metal: 0.25, price: 750 },
  { name: 'Champion', main: 0xa8791c, second: 0x0b0b0d, metal: 0.92, price: 1500 },
];

/** Colours for the rims. The first is how the car comes. */
export interface Rims {
  id: string;
  name: string;
  main: number;
  rough: number;
  metal: number;
  price: number;
}
export const RIMS: readonly Rims[] = [
  { id: 'stock', name: 'Black', main: 0x000000, rough: 0.4, metal: 0, price: 0 },
  { id: 'silver', name: 'Silver', main: 0xb9bdc2, rough: 0.3, metal: 0.85, price: 150 },
  { id: 'white', name: 'White', main: 0xd2d3cf, rough: 0.35, metal: 0, price: 200 },
  { id: 'red', name: 'Red', main: 0x8c0a10, rough: 0.35, metal: 0.2, price: 250 },
  { id: 'bronze', name: 'Bronze', main: 0x6e4524, rough: 0.34, metal: 0.8, price: 350 },
  { id: 'gold', name: 'Gold', main: 0xb98a2c, rough: 0.28, metal: 0.9, price: 500 },
];

/** The sports car: a detailed model with working wheels, suspension, lights and dashboard. */
export class PlayerCar extends Ride {
  private steering: THREE.Object3D | null = null;
  private readonly steeringRest = new THREE.Quaternion();
  private readonly brakeLights: Lamp[] = [];
  private readonly headLights: Lamp[] = [];
  private readonly signals: Lamp[] = [];
  private readonly paints: THREE.ShaderMaterial[][] = [[], []];
  private readonly rims: THREE.ShaderMaterial[] = [];
  private readonly badge: NameBadge;
  readonly dashboard = new Dashboard();

  /** `mirror` is the live picture of the surroundings that paint and glass show. */
  static async load(mirror: { value: THREE.Texture }): Promise<PlayerCar> {
    return new PlayerCar(await loadModel('car.glb'), mirror);
  }

  private constructor(model: THREE.Group, mirror: { value: THREE.Texture }) {
    super();
    this.body.add(model);
    model.position.z = OFFSET_Z;
    model.updateMatrixWorld(true);

    const glass = lit({
      key: 'car-glass',
      mirror: 'cube',
      rough: 0.03,
      color: 0x0a0d0e,
      uniforms: { tCube: mirror },
      surface: 'float edge = pow(1.0 - abs(dot(G, V)), 4.0); f0 = vec3(0.055); alpha = 0.38 + 0.5 * edge; color *= alpha;',
      options: GLASS,
    });
    const seen = new Map<string, THREE.ShaderMaterial>();
    const rear: THREE.Mesh[] = [];
    model.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      const old = o.material as THREE.MeshPhysicalMaterial;
      if (/^BodyRearPanels/.test(o.name) && /^Paint 1/.test(old.name)) rear.push(o);
      if (/^Glass/.test(old.name)) {
        o.material = glass;
        o.renderOrder = 5;
        this.skin.push(o);
        return;
      }
      if (/^(Paint|Tire|Rim2)/.test(old.name)) this.skin.push(o);
      // The inside of the car would only repeat the shadow of its body.
      o.castShadow = !/^(Interior|Engine|License|BodyHood(Interior|Under)|Body(Turn|Tail|Head)|BodyWindshield|BodyDoor.(Handle|WindowGasket))|Brake(Pad|Disc)/.test(o.name);
      o.userData['cast'] = { layer: CAST.near } satisfies Cast;
      // The back gets lamps, gaps and grilles that the model does not have.
      const back = /^BodyRearPanelsColor1/.test(o.name) ? 1 : /^BodyPanelsColor2/.test(o.name) ? 2 : 0;
      if (back) o.geometry = placed(o);
      let m = seen.get(old.uuid + String(back));
      if (!m) {
        const paint = /^Paint ([12])/.exec(old.name);
        if (/^License/.test(old.name)) old.map = plate();
        if (/^Dashboard/.test(old.name)) {
          old.emissiveMap = this.dashboard.texture;
          old.emissive.setHex(0xffffff);
          old.emissiveIntensity = 1.6;
        }
        m = carPart(old, mirror, paint ? 1 : 0, /^(Interior|Floormat|Dashboard|Hardware)/.test(old.name) ? 1 : 0, back);
        seen.set(old.uuid + String(back), m);
        if (paint) this.paints[Number(paint[1]) - 1]!.push(m);
        if (old.name === 'Rim1') this.rims.push(m);
        if (back) this.brakeLights.push({ color: new THREE.Color(1, 0.035, 0.02), glow: (m.uniforms['uTail'] as { value: THREE.Vector3 }).value });
        const lamp: Lamp = { color: old.emissive.clone(), glow: (m.uniforms['uGlow'] as { value: THREE.Vector3 }).value };
        if (/^Brakelight/.test(old.name)) this.brakeLights.push(lamp);
        if (/^Headlight/.test(old.name)) this.headLights.push(lamp);
        if (/^Signallight/.test(old.name)) this.signals.push(lamp);
      }
      o.material = m;
    });
    this.body.add(fins());
    const under = underMesh(1);
    under.setMatrixAt(0, underAt(new THREE.Matrix4(), 1.9, 4.3, new THREE.Matrix4()));
    this.root.add(under);

    if (!rear[0]) throw new Error('car model has no rear panel');
    this.badge = new NameBadge(rear[0], new THREE.Vector3(0, 0.7, -2.045), mirror);
    this.body.add(this.badge.mesh);

    for (const name of ['WheelFrontL', 'WheelFrontR', 'WheelRearL', 'WheelRearR']) {
      const node = model.getObjectByName(name);
      if (!node) throw new Error(`car model has no ${name}`);
      const at = node.getWorldPosition(new THREE.Vector3());
      const turned = node.getWorldQuaternion(new THREE.Quaternion());
      // The model is posed with turned wheels; find that angle and take it out.
      const axle = new THREE.Vector3(1, 0, 0).applyQuaternion(turned);
      if (axle.x < 0) axle.negate();
      const back = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.atan2(axle.z, axle.x));
      turned.premultiply(back);
      const { pivot, spin } = this.wheel(at);
      const pad = node.children.find((c) => c.name.endsWith('BrakePad'));
      if (pad) {
        const hold = new THREE.Group();
        hold.quaternion.copy(turned);
        hold.add(pad);
        pivot.add(hold);
      }
      node.position.set(0, 0, 0);
      node.quaternion.copy(turned);
      node.scale.setScalar(1);
      spin.add(node);
    }
    this.steering = model.getObjectByName('InteriorSteeringCylinder') ?? null;
    if (this.steering) this.steeringRest.copy(this.steering.quaternion);
    this.setPaint(PAINTS[0]!);
  }

  setPaint(p: Paint): void {
    this.paints.forEach((list, i) => {
      for (const m of list) {
        (m.uniforms['uColor']!.value as THREE.Color).setHex(i === 0 ? p.main : p.second);
        (m.uniforms['uMake']!.value as THREE.Vector3).set(0.42, i === 0 ? p.metal : 0.3, 1);
      }
    });
    this.badge.setPaint(new THREE.Color(p.main));
  }

  setRims(r: Rims): void {
    for (const m of this.rims) {
      (m.uniforms['uColor']!.value as THREE.Color).setHex(r.main);
      (m.uniforms['uMake']!.value as THREE.Vector3).set(r.rough, r.metal, 1);
    }
  }

  override sync(p: CarPhysics, { night, indicator, time }: Signals): void {
    if (this.steering) {
      // Turns about its own column.
      this.steering.quaternion.copy(this.steeringRest).multiply(turn.setFromAxisAngle(COLUMN, -p.steer * 5.5));
    }
    const braking = p.gear < 0 ? p.throttle < 0.05 && p.brake > 0.05 : p.brake > 0.05;
    shine(this.brakeLights, braking ? 16 : 0.5 + 1.1 * night);
    shine(this.headLights, 2.5 + 14 * night);
    const blink = indicator !== 0 && time % 0.8 < 0.42;
    shine(this.signals, blink ? 12 : 0.02);
    this.pose(p);
  }
}

interface Lamp {
  color: THREE.Color;
  glow: THREE.Vector3;
}
function shine(lamps: readonly Lamp[], k: number): void {
  for (const { color, glow } of lamps) glow.set(color.r, color.g, color.b).multiplyScalar(k);
}

const dot = (r: number, g: number, b: number): THREE.DataTexture => {
  const t = new THREE.DataTexture(new Uint8Array([r, g, b, 255]), 1, 1);
  t.needsUpdate = true;
  return t;
};
const WHITE = dot(255, 255, 255);
const LEVEL = dot(128, 128, 255);

/** The same small shader for every solid part of the car, with the maps that come with the model. */
function carPart(old: THREE.MeshPhysicalMaterial, mirror: { value: THREE.Texture }, coat: number, indoors: number, back = 0): THREE.ShaderMaterial {
  const turned = old.normalMap ?? old.map;
  turned?.updateMatrix();
  // The model brings painted-on light for some parts; the real light here does that better.
  const e = old.emissive.clone().multiplyScalar(/^(Dashboard|Signal|Brakelight|Headlight)/.test(old.name) ? old.emissiveIntensity : 0);
  const grain = (turned?.matrix ?? new THREE.Matrix3()).clone();
  if (coat) grain.premultiply(new THREE.Matrix3().makeScale(2.6, 2.6)); // finer metal flakes
  return lit({
    key: back ? `car-back${String(back)}` : 'car',
    mirror: 'cube',
    coat: true,
    color: coat ? 0xffffff : old.color,
    rough: old.roughness,
    metal: old.metalness,
    uniforms: {
      tCube: mirror,
      tC: { value: old.map ?? WHITE },
      tN: { value: old.normalMap ?? LEVEL },
      tR: { value: old.roughnessMap ?? WHITE },
      tO: { value: old.aoMap ?? WHITE },
      tG: { value: old.emissiveMap ?? WHITE },
      uUv: { value: grain },
      uGlow: { value: new THREE.Vector3(e.r, e.g, e.b) },
      uTail: { value: new THREE.Vector3() },
      uPart: { value: new THREE.Vector3(coat, indoors, old.normalScale.x * (coat ? 0.6 : 1)) },
    },
    vertexPars: `${back ? 'attribute vec3 aBody; varying vec3 vBody;' : ''} attribute vec2 uv1; attribute vec4 tangent; uniform mat3 uUv; varying vec2 vAt, vMap, vAo; varying vec4 vTan;`,
    vertexMain: `${back ? 'vBody = aBody;' : ''} vMap = uv; vAt = (uUv * vec3(uv, 1.0)).xy; vAo = uv1; vTan = vec4(mat3(toWorld) * tangent.xyz, tangent.w);`,
    fragmentPars: `varying vec2 vAt, vMap, vAo; varying vec4 vTan; uniform sampler2D tC, tN, tR, tO, tG; uniform vec3 uGlow, uPart; ${back ? BACK : ''}`,
    surface: /* glsl */ `
      color *= texture2D(tC, vAt).rgb;
      vec4 mr = texture2D(tR, vMap); rough *= mr.g; metal *= mr.b;
      vec3 n = texture2D(tN, vAt).xyz * 2.0 - 1.0;
      N = normalize(vTan.xyz * n.x * uPart.z + cross(vWN, vTan.xyz) * vTan.w * n.y * uPart.z + G * max(n.z, 0.05));
      occ = texture2D(tO, vAo).r;
      glow = texture2D(tG, vMap).rgb * uGlow;
      coat = uPart.x; indoors = uPart.y;
      // Less light finds its way into the cabin and down to the sills.
      occ *= mix(mix(0.62, 1.0, smoothstep(0.1, 0.55, LOW.y)), 0.26 + 0.5 * uNight, indoors);
      color *= 1.0 - 0.45 * indoors; sunK = 1.0 - 0.6 * indoors;
      ${back === 1 ? TAIL : back === 2 ? BUMPER : ''}`,
  });
}

/** The shape with the place of every corner on the car, m. */
function placed(o: THREE.Mesh): THREE.BufferGeometry {
  const g = o.geometry as THREE.BufferGeometry;
  const from = g.getAttribute('position');
  const at = new Float32Array(from.count * 3);
  const v = new THREE.Vector3();
  for (let i = 0; i < from.count; i++) v.fromBufferAttribute(from, i).applyMatrix4(o.matrixWorld).toArray(at, i * 3);
  g.setAttribute('aBody', new THREE.BufferAttribute(at, 3));
  return g;
}
const BACK = /* glsl */ `varying vec3 vBody; uniform vec3 uTail;
float plate(vec2 p, vec2 c, vec2 h, float r){ vec2 d = abs(p - c) - h + r; return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0) - r; }`;
/** Lamps on both sides of the name, and the gaps round the boot lid and over the bumper. */
const TAIL = /* glsl */ `
      if (vBody.z < -1.35 && dot(G, V) > 0.0) {
        vec2 p = vec2(abs(vBody.x), vBody.y); float px = max(fwidth(vBody.x), fwidth(vBody.y)) + 1e-5;
        float lid = abs(plate(p, vec2(0.0, 0.76), vec2(0.6, 0.262), 0.07)), seam = p.x > 0.6 ? abs(p.y - 0.545) : 1.0;
        float gap = smoothstep(0.0032 + px, 0.0032 - px * 0.5, min(lid, seam)) * min(1.0, 0.0064 / px);
        color *= 1.0 - 0.93 * gap; coat *= 1.0 - gap; occ *= 1.0 - 0.9 * gap; rough = mix(rough, 0.8, gap);
        // The housing is dark glass, slanted a little, with a ring and thin bars of light inside.
        vec2 q = vec2(p.x, p.y - 0.13 * (p.x - 0.82)); float d = plate(q, vec2(0.815, 0.73), vec2(0.17, 0.058), 0.03);
        float house = smoothstep(px, -px, d);
        if (house > 0.0) {
          float ring = smoothstep(0.0055 + px, 0.0055 - px, abs(d + 0.021)), in_ = smoothstep(-0.031 + px, -0.031 - px, d);
          float bars = in_ * mix(smoothstep(0.32, 0.18, abs(fract((q.x + q.y) / 0.022) - 0.5)), 0.45, smoothstep(0.004, 0.012, px));
          color = mix(color, mix(vec3(0.006, 0.0025, 0.003), vec3(0.16, 0.006, 0.005), max(ring, bars * 0.6)), house);
          metal *= 1.0 - house; coat = mix(coat, 1.0, house); rough = mix(rough, 0.2, house); occ = mix(occ, 1.0, house);
          glow += house * uTail * (ring * 1.5 + bars * 0.3);
        }
      }`;
/** Grilles, reflectors and a rougher lower edge on the dark bumper. */
const BUMPER = /* glsl */ `
      if (vBody.z < -1.75 && dot(G, V) > 0.0) {
        vec2 p = vec2(abs(vBody.x), vBody.y); float px = max(fwidth(vBody.x), fwidth(vBody.y)) + 1e-5;
        float d = plate(vec2(p.x, p.y - 0.06 * (p.x - 0.7)), vec2(0.69, 0.385), vec2(0.2, 0.036), 0.02), hole = smoothstep(px, -px, d);
        vec2 h = vec2(p.x, p.y) / 0.017; h.x += 0.5 * mod(floor(h.y), 2.0); vec2 c = fract(h) - 0.5;
        float net = mix(smoothstep(0.3, 0.42, length(c)), 0.4, smoothstep(0.004, 0.01, px)), rim = smoothstep(0.005 + px, 0.005 - px, abs(d));
        color = mix(color, vec3(0.028) * net, hole); occ *= 1.0 - 0.6 * hole * (1.0 - net); coat *= 1.0 - hole; rough = mix(rough, 0.55, hole);
        color = mix(color, vec3(0.07), rim);
        float r = smoothstep(px, -px, plate(p, vec2(0.62, 0.275), vec2(0.075, 0.012), 0.006));
        vec2 g = fract(p / 0.008) - 0.5;
        color = mix(color, vec3(0.42, 0.012, 0.01) * (0.6 + 0.8 * smoothstep(0.5, 0.1, length(g))), r); glow += r * uTail * 0.05; metal *= 1.0 - r;
      }`;

/** Upright fins under the back that guide the air. */
function fins(): THREE.Mesh {
  const parts = [-0.45, -0.27, -0.09, 0.09, 0.27, 0.45].map((x) => {
    const g = new THREE.BoxGeometry(0.012, 0.09, 0.42);
    const p = g.getAttribute('position');
    // Higher towards the back.
    for (let i = 0; i < p.count; i++) if (p.getZ(i) > 0 && p.getY(i) < 0) p.setY(i, 0.03);
    return g.translate(x, 0.18, -1.86);
  });
  const m = new THREE.Mesh(mergeGeometries(parts), solid(0x0d0e10, 0.45));
  m.castShadow = false;
  return m;
}

/** Plain number plate. */
function plate(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 256;
  const g = c.getContext('2d')!;
  g.fillStyle = '#e9e9e4';
  g.fillRect(0, 0, 1024, 256);
  g.fillStyle = '#15171a';
  g.font = '700 190px "DIN Alternate", "Helvetica Neue", sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText('CD 2407', 512, 136, 900);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.flipY = false;
  return t;
}
const turn = new THREE.Quaternion();
const COLUMN = new THREE.Vector3(0, 1, 0);
