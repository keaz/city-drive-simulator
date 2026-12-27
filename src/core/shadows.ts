import * as THREE from 'three';
import { shared, SUN_RANGE } from './light.ts';
import { plain } from './lit.ts';

// Sun shadows in four pictures of growing size round the camera, side by side in one texture.
// The two big ones change slowly, so they are drawn less often.

const METRES = [30, 96, 280, 800];
const EVERY = [1, 1, 2, 4];
/** How far the shadow camera stands above the ground it looks at. */
const BACK = SUN_RANGE * 0.57;

/** Across and up in the shadow pictures, and towards the sun. */
const [X, Y, SUN] = [shared.uSunX.value, shared.uSunY.value, shared.uSunDir.value];
const TO_UV = new THREE.Matrix4().set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1);

const VERTEX = (main: string, pars = ''): string => /* glsl */ `
uniform float uTime; ${pars}
void main(){ vec3 transformed = position;
  mat4 toWorld = modelMatrix;
  #ifdef USE_INSTANCING
    toWorld = modelMatrix * instanceMatrix;
  #endif
  ${main}
  gl_Position = projectionMatrix * viewMatrix * toWorld * vec4(transformed, 1.0); }`;

const solid = plain('shadow', VERTEX(''), 'void main(){ gl_FragColor = vec4(gl_FragCoord.z); }', { side: THREE.DoubleSide });

/** Shadow material for something with holes: `cut` must discard them. */
export function shadowMaterial(name: string, uniforms: Record<string, { value: unknown }>, pars: string, vertexPars: string, vertexMain: string, cut: string): THREE.ShaderMaterial {
  return plain(name, VERTEX(vertexMain, vertexPars), `${pars} void main(){ ${cut} gl_FragColor = vec4(gl_FragCoord.z); }`, { side: THREE.DoubleSide, uniforms });
}

/** Layers of the shadow scene: in all four pictures, the two near ones, the middle two, the two far ones. */
export const CAST = { all: 0, near: 1, middle: 2, far: 3 } as const;
/** Put in a mesh's `userData.cast` to throw the shadow of a simpler shape or into fewer pictures. */
export interface Cast {
  shape?: THREE.BufferGeometry;
  layer?: number;
}

interface Caster {
  source: THREE.Mesh;
  copy: THREE.Mesh;
}

export class SunShadows {
  readonly scene = new THREE.Scene();
  readonly cameras = METRES.map((m) => new THREE.OrthographicCamera(-m / 2, m / 2, m / 2, -m / 2, 0, SUN_RANGE));
  target!: THREE.WebGLRenderTarget;
  private readonly casters: Caster[] = [];
  private readonly renderer: THREE.WebGLRenderer;
  /** Height of the ground round the viewer. */
  level = 0;
  private frame = 0;
  private res = 0;

  constructor(renderer: THREE.WebGLRenderer) {
    this.renderer = renderer;
    this.scene.matrixWorldAutoUpdate = false;
    this.cameras.forEach((c, i) => {
      if (i < 2) c.layers.enable(CAST.near);
      if (i === 1 || i === 2) c.layers.enable(CAST.middle);
      if (i > 1) c.layers.enable(CAST.far);
    });
    shared.uSunSize.value.set(...(METRES as [number, number, number, number]));
  }

  /** Call when the sun has moved. */
  aim(): void {
    X.set(0, 1, 0).cross(SUN).normalize();
    Y.copy(SUN).cross(X).normalize();
    const facing = new THREE.Matrix4().makeBasis(X, Y, SUN);
    for (const c of this.cameras) c.quaternion.setFromRotationMatrix(facing);
    this.frame = 0;
  }

  resize(res: number): void {
    if (res === this.res) return;
    this.res = res;
    this.target?.depthTexture?.dispose();
    this.target?.dispose();
    const depthTexture = new THREE.DepthTexture(res * 2, res * 2, THREE.FloatType);
    depthTexture.compareFunction = THREE.LessEqualCompare;
    depthTexture.minFilter = depthTexture.magFilter = THREE.LinearFilter;
    this.target = new THREE.WebGLRenderTarget(res * 2, res * 2, {
      type: THREE.FloatType,
      format: THREE.RedFormat,
      minFilter: THREE.NearestFilter,
      magFilter: THREE.NearestFilter,
      depthTexture,
    });
    this.target.scissorTest = true;
    shared.tSunCmp.value = depthTexture;
    shared.tSunZ.value = this.target.texture;
    shared.uSoft.value.z = 1 / res;
    this.frame = 0;
  }

  /** Everything in here that is marked `castShadow` throws a shadow. */
  add(root: THREE.Object3D): void {
    root.traverse((o) => {
      if (!(o instanceof THREE.Mesh) || !o.castShadow) return;
      const material = ((o.material as THREE.Material).userData['shadow'] as THREE.Material | undefined) ?? solid;
      const cast = (o.userData['cast'] ?? {}) as Cast;
      const shape = cast.shape ?? (o.geometry as THREE.BufferGeometry);
      let copy: THREE.Mesh;
      if (o instanceof THREE.InstancedMesh) {
        const c = new THREE.InstancedMesh(shape, material, 0);
        c.instanceMatrix = o.instanceMatrix;
        c.boundingSphere = o.boundingSphere;
        copy = c;
      } else copy = new THREE.Mesh(shape, material);
      copy.matrixAutoUpdate = copy.matrixWorldAutoUpdate = false;
      copy.matrixWorld = o.matrixWorld;
      copy.frustumCulled = o.frustumCulled;
      copy.layers.mask = o.layers.mask;
      if (cast.layer !== undefined) copy.layers.set(cast.layer);
      this.scene.add(copy);
      this.casters.push({ source: o, copy });
    });
  }

  /** Copies what is shown now; call before drawing. */
  private sync(): void {
    for (const { source, copy } of this.casters) {
      let shown = true;
      for (let o: THREE.Object3D | null = source; o && shown; o = o.parent) shown = o.visible;
      if (source instanceof THREE.InstancedMesh) {
        (copy as THREE.InstancedMesh).count = source.count;
        shown &&= source.count > 0;
      }
      copy.visible = shown;
    }
  }

  private fit(i: number, eye: THREE.Camera): void {
    const size = METRES[i]!;
    const cam = this.cameras[i]!;
    const e = eye.matrixWorld.elements;
    const flat = Math.hypot(e[8]!, e[10]!) || 1;
    const ahead = size * 0.33;
    mid.set(e[12]! - (e[8]! / flat) * ahead, this.level, e[14]! - (e[10]! / flat) * ahead);
    // Whole steps of one pixel, so edges do not crawl while driving.
    const step = size / this.res;
    const x = Math.round(mid.dot(X) / step) * step;
    const y = Math.round(mid.dot(Y) / step) * step;
    const z = mid.dot(SUN) + BACK;
    cam.position.set(0, 0, 0).addScaledVector(X, x).addScaledVector(Y, y).addScaledVector(SUN, z);
    cam.updateMatrixWorld();
    shared.uSunM.value[i]!.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse).premultiply(TO_UV);
  }

  update(eye: THREE.Camera, all = false): void {
    const r = this.renderer;
    this.sync();
    const auto = r.autoClear;
    r.autoClear = false;
    r.setClearColor(0xffffff, 1);
    for (let i = 0; i < 4; i++) {
      if (!all && this.frame > 4 && this.frame % EVERY[i]! !== (i === 3 ? 1 : 0)) continue;
      this.fit(i, eye);
      const at = [(i % 2) * this.res, Math.floor(i / 2) * this.res] as const;
      this.target.viewport.set(...at, this.res, this.res);
      this.target.scissor.set(...at, this.res, this.res);
      r.setRenderTarget(this.target);
      r.clear(true, true, false);
      r.render(this.scene, this.cameras[i]!);
    }
    this.frame++;
    r.setRenderTarget(null);
    r.setClearColor(0x000000, 0);
    r.autoClear = auto;
  }
}
const mid = new THREE.Vector3();
