import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { GLASS, lit } from '../core/lit.ts';
import { CAST, type Cast } from '../core/shadows.ts';
import { underAt, underMesh } from '../traffic/carModels.ts';
import { Dashboard } from './dashboard.ts';
import { NameBadge } from './nameBadge.ts';
import { CAR, type CarPhysics } from './physics.ts';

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

interface Wheel {
  pivot: THREE.Group;
  spin: THREE.Group;
}

/** The car you drive: a detailed model with working wheels, suspension, lights and dashboard. */
export class PlayerCar {
  /** Sits on the ground below the centre of mass. */
  readonly root = new THREE.Group();
  readonly body = new THREE.Group();
  private readonly wheels: Wheel[] = [];
  private steering: THREE.Object3D | null = null;
  private readonly steeringRest = new THREE.Quaternion();
  private readonly brakeLights: Lamp[] = [];
  private readonly headLights: Lamp[] = [];
  private readonly signals: Lamp[] = [];
  private readonly paints: THREE.ShaderMaterial[][] = [[], []];
  private readonly rims: THREE.ShaderMaterial[] = [];
  /** Meshes that make up the outside of the car. */
  private readonly skin: THREE.Mesh[] = [];
  private readonly badge: NameBadge;
  readonly dashboard = new Dashboard();
  readonly now = new THREE.Matrix4();
  readonly before = new THREE.Matrix4();

  /** `mirror` is the live picture of the surroundings that paint and glass show. */
  static async load(mirror: { value: THREE.Texture }): Promise<PlayerCar> {
    const loader = new GLTFLoader();
    loader.setMeshoptDecoder(MeshoptDecoder);
    const gltf = await loader.loadAsync(`${import.meta.env.BASE_URL}assets/car.glb`);
    return new PlayerCar(gltf.scene, mirror);
  }

  private constructor(model: THREE.Group, mirror: { value: THREE.Texture }) {
    this.root.add(this.body);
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
    const seen = new Map<THREE.Material, THREE.ShaderMaterial>();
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
      let m = seen.get(old);
      if (!m) {
        const paint = /^Paint ([12])/.exec(old.name);
        if (/^License/.test(old.name)) old.map = plate();
        if (/^Dashboard/.test(old.name)) {
          old.emissiveMap = this.dashboard.texture;
          old.emissive.setHex(0xffffff);
          old.emissiveIntensity = 1.6;
        }
        m = carPart(old, mirror, paint ? 1 : 0, /^(Interior|Floormat|Dashboard|Hardware)/.test(old.name) ? 1 : 0);
        seen.set(old, m);
        if (paint) this.paints[Number(paint[1]) - 1]!.push(m);
        if (old.name === 'Rim1') this.rims.push(m);
        const lamp: Lamp = { color: old.emissive.clone(), glow: (m.uniforms['uGlow'] as { value: THREE.Vector3 }).value };
        if (/^Brakelight/.test(old.name)) this.brakeLights.push(lamp);
        if (/^Headlight/.test(old.name)) this.headLights.push(lamp);
        if (/^Signallight/.test(old.name)) this.signals.push(lamp);
      }
      o.material = m;
    });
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
      const pivot = new THREE.Group();
      const spin = new THREE.Group();
      pivot.position.copy(at);
      pivot.add(spin);
      this.root.add(pivot);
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
      this.wheels.push({ pivot, spin });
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
  /** The outside of the car as one shape, for the ghost in races. */
  shell(): THREE.BufferGeometry {
    this.root.updateMatrixWorld(true);
    const back = this.root.matrixWorld.clone().invert();
    const at = new THREE.Matrix4();
    const turned = new THREE.Matrix3();
    const v = new THREE.Vector3();
    const pos: number[] = [];
    const normal: number[] = [];
    const index: number[] = [];
    for (const m of this.skin) {
      const g = m.geometry as THREE.BufferGeometry;
      const [p, n] = [g.getAttribute('position'), g.getAttribute('normal')];
      const base = pos.length / 3;
      at.multiplyMatrices(back, m.matrixWorld);
      turned.getNormalMatrix(at);
      for (let i = 0; i < p.count; i++) {
        v.fromBufferAttribute(p, i).applyMatrix4(at);
        pos.push(v.x, v.y, v.z);
        v.fromBufferAttribute(n, i).applyMatrix3(turned).normalize();
        normal.push(v.x, v.y, v.z);
      }
      for (let i = 0; i < g.index!.count; i++) index.push(base + g.index!.getX(i));
    }
    const out = new THREE.BufferGeometry();
    out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    out.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
    out.setIndex(index);
    return out;
  }

  sync(p: CarPhysics, night: number, indicator: number, time: number): void {
    this.before.copy(this.now);
    this.root.position.set(p.x, 0, p.z);
    this.root.rotation.y = p.yaw;
    this.body.position.y = p.heave;
    this.body.rotation.set(p.pitch, 0, -p.roll);
    this.wheels.forEach((w, i) => {
      const s = p.wheels[i]!;
      w.pivot.position.y = CAR.radius + s.ground;
      w.pivot.rotation.y = i < 2 ? p.steer : 0;
      w.spin.rotation.x = s.angle % (Math.PI * 2);
    });
    if (this.steering) {
      // Turns about its own column.
      this.steering.quaternion.copy(this.steeringRest).multiply(turn.setFromAxisAngle(COLUMN, -p.steer * 5.5));
    }
    const braking = p.gear < 0 ? p.throttle < 0.05 && p.brake > 0.05 : p.brake > 0.05;
    shine(this.brakeLights, braking ? 16 : 0.5 + 1.1 * night);
    shine(this.headLights, 2.5 + 14 * night);
    const blink = indicator !== 0 && time % 0.8 < 0.42;
    shine(this.signals, blink ? 12 : 0.02);
    this.root.updateMatrixWorld();
    this.now.copy(this.root.matrixWorld);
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
function carPart(old: THREE.MeshPhysicalMaterial, mirror: { value: THREE.Texture }, coat: number, indoors: number): THREE.ShaderMaterial {
  const turned = old.normalMap ?? old.map;
  turned?.updateMatrix();
  // The model brings painted-on light for some parts; the real light here does that better.
  const e = old.emissive.clone().multiplyScalar(/^(Dashboard|Signal|Brakelight|Headlight)/.test(old.name) ? old.emissiveIntensity : 0);
  const grain = (turned?.matrix ?? new THREE.Matrix3()).clone();
  if (coat) grain.premultiply(new THREE.Matrix3().makeScale(2.6, 2.6)); // finer metal flakes
  return lit({
    key: 'car',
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
      uPart: { value: new THREE.Vector3(coat, indoors, old.normalScale.x * (coat ? 0.6 : 1)) },
    },
    vertexPars: 'attribute vec2 uv1; attribute vec4 tangent; uniform mat3 uUv; varying vec2 vAt, vMap, vAo; varying vec4 vTan;',
    vertexMain: 'vMap = uv; vAt = (uUv * vec3(uv, 1.0)).xy; vAo = uv1; vTan = vec4(mat3(toWorld) * tangent.xyz, tangent.w);',
    fragmentPars: 'varying vec2 vAt, vMap, vAo; varying vec4 vTan; uniform sampler2D tC, tN, tR, tO, tG; uniform vec3 uGlow, uPart;',
    surface: /* glsl */ `
      color *= texture2D(tC, vAt).rgb;
      vec4 mr = texture2D(tR, vMap); rough *= mr.g; metal *= mr.b;
      vec3 n = texture2D(tN, vAt).xyz * 2.0 - 1.0;
      N = normalize(vTan.xyz * n.x * uPart.z + cross(vWN, vTan.xyz) * vTan.w * n.y * uPart.z + G * max(n.z, 0.05));
      occ = texture2D(tO, vAo).r;
      glow = texture2D(tG, vMap).rgb * uGlow;
      coat = uPart.x; indoors = uPart.y;
      // Less light finds its way into the cabin and down to the sills.
      occ *= mix(mix(0.62, 1.0, smoothstep(0.1, 0.55, vWPos.y)), 0.26 + 0.5 * uNight, indoors);
      color *= 1.0 - 0.45 * indoors; sunK = 1.0 - 0.6 * indoors;`,
  });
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
