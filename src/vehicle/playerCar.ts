import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { enhance } from '../core/materials.ts';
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
}
export const PAINTS: readonly Paint[] = [
  { name: 'Carmine', main: 0x8e0711, second: 0x0b0b0d, metal: 0.45 },
  { name: 'Ocean', main: 0x06336e, second: 0x0b0b0d, metal: 0.55 },
  { name: 'Pearl', main: 0xd9dad6, second: 0x111113, metal: 0.1 },
  { name: 'Graphite', main: 0x23262a, second: 0x0a0a0b, metal: 0.65 },
  { name: 'Amber', main: 0xc25a02, second: 0x0b0b0d, metal: 0.4 },
  { name: 'Forest', main: 0x0b3a24, second: 0x0b0b0d, metal: 0.55 },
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
  private readonly brakeLights: THREE.MeshStandardMaterial[] = [];
  private readonly headLights: THREE.MeshStandardMaterial[] = [];
  private readonly signals: THREE.MeshStandardMaterial[] = [];
  private readonly paints: THREE.MeshPhysicalMaterial[][] = [[], []];
  private readonly materials = new Set<THREE.MeshStandardMaterial>();
  private readonly badge: NameBadge;
  readonly dashboard = new Dashboard();
  readonly now = new THREE.Matrix4();
  readonly before = new THREE.Matrix4();

  static async load(manager: THREE.LoadingManager): Promise<PlayerCar> {
    const loader = new GLTFLoader(manager);
    loader.setMeshoptDecoder(MeshoptDecoder);
    const gltf = await loader.loadAsync(`${import.meta.env.BASE_URL}assets/car.glb`);
    return new PlayerCar(gltf.scene);
  }

  private constructor(model: THREE.Group) {
    this.root.add(this.body);
    this.body.add(model);
    model.position.z = OFFSET_Z;
    model.updateMatrixWorld(true);

    const glass = enhance(
      new THREE.MeshPhysicalMaterial({
        color: 0x0a0d0e,
        roughness: 0.02,
        metalness: 0,
        transparent: true,
        opacity: 0.42,
        depthWrite: false,
        specularIntensity: 1,
        ior: 1.6,
      }),
      { key: 'car-glass' },
    );
    this.materials.add(glass);
    const seen = new Map<THREE.Material, THREE.Material>();
    const rear: THREE.Mesh[] = [];
    model.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      o.castShadow = true;
      o.receiveShadow = true;
      const old = o.material as THREE.MeshStandardMaterial;
      if (/^BodyRearPanels/.test(o.name) && /^Paint 1/.test(old.name)) rear.push(o);
      if (/^Glass/.test(old.name)) {
        o.material = glass;
        o.castShadow = false;
        o.renderOrder = 5;
        return;
      }
      let m = seen.get(old) as THREE.MeshStandardMaterial | undefined;
      if (!m) {
        m = old;
        seen.set(old, m);
        if (m instanceof THREE.MeshPhysicalMaterial) {
          m.transmission = 0;
          m.thickness = 0;
        }
        const paint = /^Paint ([12])/.exec(m.name);
        if (paint && m instanceof THREE.MeshPhysicalMaterial) {
          m.clearcoat = 1;
          m.clearcoatRoughness = 0.025;
          m.roughness = 0.42;
          this.paints[Number(paint[1]) - 1]!.push(m);
        }
        if (/^Brakelight/.test(m.name)) this.brakeLights.push(m);
        if (/^Headlight/.test(m.name)) this.headLights.push(m);
        if (/^Signallight/.test(m.name)) this.signals.push(m);
        if (/^Dashboard/.test(m.name)) {
          m.emissiveMap = this.dashboard.texture;
          m.emissive.setHex(0xffffff);
          m.emissiveIntensity = 1.6;
        }
        if (/^License/.test(m.name)) {
          m.map = plate();
          m.metalness = 0;
        }
        const indoors = /^(Interior|Floormat|Dashboard|Hardware)/.test(m.name);
        enhance(m, { key: indoors ? 'car-inside' : 'car', indoors });
        this.materials.add(m);
      }
    });

    if (!rear[0]) throw new Error('car model has no rear panel');
    this.badge = new NameBadge(rear[0], new THREE.Vector3(0, 0.7, -2.045));
    this.materials.add(this.badge.material);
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
        m.color.setHex(i === 0 ? p.main : p.second);
        m.map = null;
        m.metalness = i === 0 ? p.metal : 0.3;
        m.iridescence = 0;
        m.needsUpdate = true;
      }
    });
    this.badge.setPaint(new THREE.Color(p.main));
  }

  /** Light that the car mirrors: the city as seen from where it is. */
  setReflection(t: THREE.Texture | null): void {
    for (const m of this.materials) {
      if (m.envMap === t) continue;
      const fresh = (m.envMap === null) !== (t === null);
      m.envMap = t;
      if (fresh) m.needsUpdate = true;
    }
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
    for (const m of this.brakeLights) m.emissiveIntensity = braking ? 16 : 0.5 + 1.1 * night;
    for (const m of this.headLights) m.emissiveIntensity = 2.5 + 14 * night;
    const blink = indicator !== 0 && time % 0.8 < 0.42;
    for (const m of this.signals) m.emissiveIntensity = blink ? 12 : 0.02;
    this.root.updateMatrixWorld();
    this.now.copy(this.root.matrixWorld);
  }
}
/** Plain number plate. */
function plate(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 300;
  const g = c.getContext('2d')!;
  g.fillStyle = '#e9e9e4';
  g.fillRect(0, 0, 512, 300);
  g.fillStyle = '#15171a';
  g.font = '700 150px "DIN Alternate", "Helvetica Neue", sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText('CD 2407', 256, 158, 440);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.flipY = false;
  return t;
}
const turn = new THREE.Quaternion();
const COLUMN = new THREE.Vector3(0, 1, 0);
