import * as THREE from 'three';
import { GLASS, lit, OVERLAY } from '../core/lit.ts';
import { CAST, type Cast } from '../core/shadows.ts';
import { underAt, underMesh } from '../traffic/carModels.ts';
import { loadModel } from './model.ts';
import { NameBadge } from './nameBadge.ts';
import type { CarPhysics } from './physics.ts';
import { Ride, type Signals } from './ride.ts';
import type { Vehicle } from './vehicles.ts';

/** What the lamps of a model are for: the numbers `tools/vehicles.mjs` writes into it. */
const LAMP = { head: 1, tail: 2, left: 3, right: 4, flashA: 5, flashB: 6, marker: 7, reverse: 8, sign: 9 } as const;

const dot = (r: number, g: number, b: number): THREE.DataTexture => {
  const t = new THREE.DataTexture(new Uint8Array([r, g, b, 255]), 1, 1);
  t.needsUpdate = true;
  return t;
};
const LEVEL = dot(128, 128, 255);
/** Shiny plastic, in the way the models store it: green rough, blue metal. */
const SMOOTH = dot(255, 26, 0);

type Mirror = { value: THREE.Texture };
type Lamps = { value: number[] };

/** One shader for bodywork, lamps, signs and light bars. The corners say how much light gets there and which lamp they are part of. */
function part(mirror: Mirror, lamps: Lamps, o: { c: THREE.Texture; n?: THREE.Texture | null; r?: THREE.Texture | null; alpha?: number; options?: THREE.ShaderMaterialParameters }): THREE.ShaderMaterial {
  return lit({
    key: 'vehicle',
    mirror: 'cube',
    coat: true,
    alpha: o.alpha ?? 1,
    uniforms: { tCube: mirror, tC: { value: o.c }, tN: { value: o.n ?? LEVEL }, tR: { value: o.r ?? SMOOTH }, uLamps: lamps },
    vertexPars: 'attribute vec4 color, tangent; varying vec2 vAt; varying vec3 vTan, vBit, vLight;',
    vertexMain: /* glsl */ `
      vAt = uv; vLight = color.rgb;
      vec3 n0 = normalize(mat3(toWorld) * objectNormal), t0 = dot(tangent.xyz, tangent.xyz) > 0.01 ? tangent.xyz : vec3(1.0, 0.0, 0.0);
      vTan = normalize(mat3(toWorld) * t0); vBit = cross(n0, vTan) * tangent.w;`,
    fragmentPars: 'varying vec2 vAt; varying vec3 vTan, vBit, vLight; uniform sampler2D tC, tN, tR; uniform float uLamps[10];',
    surface: /* glsl */ `
      vec4 c = texture2D(tC, vAt), mr = texture2D(tR, vAt);
      vec3 n = texture2D(tN, vAt).xyz * 2.0 - 1.0;
      N = normalize(vTan * n.x + vBit * n.y + G * max(n.z, 0.05));
      color *= c.rgb; alpha *= c.a; indoors = vLight.g; metal = mr.b;
      // Smooth parts that are not metal are painted: dull colour below clear lacquer.
      coat = smoothstep(0.5, 0.25, mr.g) * (1.0 - metal);
      rough = mix(max(mr.g, 0.22), 0.5, coat);
      glow = c.rgb * uLamps[int(vLight.b * 15.94 + 0.5)];
      occ = mix(0.25, 1.0, pow(vLight.r, 0.7));
      // Less light finds its way into the cabin and down to the wheels.
      occ *= mix(mix(0.6, 1.0, smoothstep(0.1, 0.7, vWPos.y)), 0.3 + 0.5 * uNight, indoors);
      color *= 1.0 - 0.4 * indoors; sunK = 1.0 - 0.55 * indoors; coat *= 1.0 - indoors;`,
    options: { side: THREE.DoubleSide, ...o.options },
  });
}

/** The picture of all lamps, loaded once with the first vehicle that needs it. */
let lampPicture: Promise<THREE.Texture> | null = null;
const lamps = (): Promise<THREE.Texture> =>
  (lampPicture ??= new THREE.TextureLoader().loadAsync(`${import.meta.env.BASE_URL}assets/vehicles/lamps.webp`).then((t) => {
    t.flipY = false;
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 8;
    return t;
  }));

/** One of the ten working vehicles of the city. */
export class WorkVehicle extends Ride {
  private readonly lamps: Lamps = { value: Array.from({ length: 10 }, () => 0) };

  static async load(v: Vehicle, mirror: Mirror): Promise<WorkVehicle> {
    const [model, picture] = await Promise.all([loadModel(`vehicles/${v.id}.glb`), lamps()]);
    return new WorkVehicle(v, model, picture, mirror);
  }

  private constructor(v: Vehicle, model: THREE.Group, picture: THREE.Texture, mirror: Mirror) {
    super();
    this.body.add(model);
    // The model has its middle between the axles, the physics at the centre of mass.
    const shift = (v.spec.front - v.spec.rear) / 2;
    model.position.z = shift;
    model.updateMatrixWorld(true);

    const mesh = (name: string): THREE.Mesh | null => (model.getObjectByName(name) as THREE.Mesh | undefined) ?? null;
    const body = mesh('Body');
    if (!body) throw new Error(`${v.id} has no body`);
    const old = body.material as THREE.MeshStandardMaterial;
    for (const t of [old.map, old.normalMap, old.roughnessMap]) if (t) t.anisotropy = 8;
    const skin = part(mirror, this.lamps, { c: old.map!, n: old.normalMap, r: old.roughnessMap });
    const dress = (m: THREE.Mesh, material: THREE.Material, casts: boolean): void => {
      m.material = material;
      m.castShadow = casts;
      m.userData['cast'] = { layer: CAST.near } satisfies Cast;
    };
    dress(body, skin, true);
    this.skin.push(body);
    const lampMesh = mesh('Lamps');
    if (lampMesh) dress(lampMesh, part(mirror, this.lamps, { c: picture }), false);
    const signs = mesh('Signs');
    if (signs) {
      const map = (signs.material as THREE.MeshStandardMaterial).map!;
      map.anisotropy = 8;
      dress(signs, part(mirror, this.lamps, { c: map, options: { ...OVERLAY, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 } }), false);
      signs.renderOrder = -1; // straight after the bodywork, before any light in front of it
    }
    const cover = mesh('Cover');
    if (cover) {
      dress(cover, part(mirror, this.lamps, { c: old.map!, alpha: 0.72, options: OVERLAY }), false);
      cover.renderOrder = 5;
    }
    const glass = mesh('Glass');
    if (glass) {
      dress(glass, windows(mirror), false);
      glass.renderOrder = 5;
      this.skin.push(glass);
    }

    for (const name of ['WheelFrontL', 'WheelFrontR', 'WheelRearL', 'WheelRearR', 'WheelLastL', 'WheelLastR']) {
      const hub = model.getObjectByName(name);
      if (!hub) continue;
      const { spin } = this.wheel(hub.getWorldPosition(new THREE.Vector3()));
      hub.position.set(0, 0, 0);
      hub.traverse((o) => {
        if (!(o instanceof THREE.Mesh)) return;
        dress(o, skin, true);
        this.skin.push(o);
      });
      spin.add(hub);
    }

    const under = underMesh(1);
    const { half, long, mid } = v.spec.shape;
    under.setMatrixAt(0, underAt(new THREE.Matrix4().makeTranslation(0, 0, mid), half * 2, long * 2, new THREE.Matrix4()));
    this.root.add(under);
    const badge = new NameBadge(body, new THREE.Vector3(v.badge.x, v.badge.y, -v.badge.z), mirror, v.badge.size);
    badge.setPaint(new THREE.Color(v.badge.dark ? 0x101010 : 0xffffff));
    this.body.add(badge.mesh);
  }

  override sync(p: CarPhysics, s: Signals): void {
    const k = this.lamps.value;
    const braking = p.gear < 0 ? p.throttle < 0.05 && p.brake > 0.05 : p.brake > 0.05;
    const blink = s.time % 0.8 < 0.42 ? 14 : 0.1;
    k[LAMP.head] = 1.2 + 12 * s.night;
    k[LAMP.tail] = braking ? 20 : 0.4 + 2.6 * s.night;
    k[LAMP.left] = s.indicator > 0 ? blink : 0.1;
    k[LAMP.right] = s.indicator < 0 ? blink : 0.1;
    k[LAMP.marker] = 0.2 + 7 * s.night;
    k[LAMP.reverse] = p.gear < 0 ? 9 : 0;
    k[LAMP.sign] = 5;
    [k[LAMP.flashA], k[LAMP.flashB]] = s.flash ? flash(s.time) : [0, 0];
    this.pose(p);
  }
}

/** Turning lamps, one bright while the other one is dark. Slow and soft enough not to hurt anybody's eyes. */
const TURNS = 1.35;
export const beacon = (time: number): number => (time * TURNS * Math.PI * 2) % (Math.PI * 2);
function flash(time: number): [number, number] {
  const c = Math.cos(beacon(time));
  return [0.2 + 34 * Math.max(0, c) ** 4, 0.2 + 34 * Math.max(0, -c) ** 4];
}

function windows(mirror: Mirror): THREE.ShaderMaterial {
  return lit({
    key: 'car-glass',
    mirror: 'cube',
    rough: 0.03,
    color: 0x0a0d0e,
    uniforms: { tCube: mirror },
    surface: 'float edge = pow(1.0 - abs(dot(G, V)), 4.0); f0 = vec3(0.055); alpha = 0.38 + 0.5 * edge; color *= alpha;',
    options: GLASS,
  });
}
