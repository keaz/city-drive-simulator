import * as THREE from 'three';
import { lit } from '../core/lit.ts';
import { CAST, type Cast, shadowMaterial } from '../core/shadows.ts';
import { loadModel } from '../vehicle/model.ts';

// How people are drawn. Shapes, pictures and one walking step come from `people.glb` and `people-walk.bin`, made by
// `tools/people.py` and `tools/people.mjs`. The graphics card moves the corners with the bones.

/** `step` is how far one full step (left and right) takes them, m. */
export const FIGURES = [
  { name: 'Female_Adult_01', step: 1.65, child: false },
  { name: 'Male_Adult_01', step: 1.53, child: false },
  { name: 'Business_Female_01', step: 1.65, child: false },
  { name: 'Business_Male_02', step: 1.53, child: false },
  { name: 'Female_Adult_05', step: 1.65, child: false },
  { name: 'Male_Adult_05', step: 1.53, child: false },
  { name: 'Female_Child_01', step: 1.35, child: true },
  { name: 'Male_Child_01', step: 1.21, child: true },
] as const;
const BONES = 22;
/** Moments of the step; the row after them is standing. */
export const MOMENTS = 32;
const ROWS = MOMENTS + 1;

const BEND = /* glsl */ `
attribute vec4 skinIndex, skinWeight; attribute vec2 aStep; uniform highp sampler2D tSteps; uniform float uFirst;
mat4 boneAt(int b, int row){ return transpose(mat4(texelFetch(tSteps, ivec2(b * 3, row), 0), texelFetch(tSteps, ivec2(b * 3 + 1, row), 0), texelFetch(tSteps, ivec2(b * 3 + 2, row), 0), vec4(0.0, 0.0, 0.0, 1.0))); }
mat4 poseAt(int row){ ivec4 b = ivec4(skinIndex + 0.5); mat4 m = boneAt(b.x, row) * skinWeight.x;
  if (skinWeight.y > 0.02) m += boneAt(b.y, row) * skinWeight.y; if (skinWeight.z > 0.02) m += boneAt(b.z, row) * skinWeight.z; if (skinWeight.w > 0.02) m += boneAt(b.w, row) * skinWeight.w;
  return m / m[3][3]; }
mat4 bendAt(){ int first = int(uFirst + 0.5); mat4 m = mat4(0.0);
  if (aStep.y < 0.99) m += poseAt(first + int(aStep.x)) * (1.0 - aStep.y); if (aStep.y > 0.01) m += poseAt(first + ${String(MOMENTS)}) * aStep.y; return m; }`;

function skin(map: THREE.Texture, steps: THREE.Texture, first: number): THREE.ShaderMaterial {
  const uniforms = { tSkin: { value: map }, tSteps: { value: steps }, uFirst: { value: first } };
  const m = lit({
    key: 'person',
    rough: 0.75,
    uniforms,
    vertexPars: `${BEND} varying vec2 vAt;`,
    vertexMain: 'vAt = uv; mat4 bend = bendAt(); transformed = (bend * vec4(position, 1.0)).xyz; objectNormal = mat3(bend) * normal;',
    fragmentPars: 'varying vec2 vAt; uniform sampler2D tSkin;',
    surface: /* glsl */ `
    {
      vec4 t = texture2D(tSkin, vAt);
      if (t.a < 0.4) discard;
      // Clothes come in several colours; faces and hands do not.
      float bare = smoothstep(1.15, 1.45, t.r / max(t.g, 0.004)) * smoothstep(1.0, 1.3, t.g / max(t.b, 0.004)) * smoothstep(0.03, 0.08, t.r), cloth = step(vAt.y, 0.6667) * (1.0 - bare);
      color = mix(t.rgb, mix(vec3(dot(t.rgb, vec3(0.3, 0.5, 0.2))), t.rgb, 0.6) * vTint, cloth);
      rough = mix(0.6, 0.85, cloth); f0 = vec3(0.028);
    }`,
    options: { side: THREE.DoubleSide },
  });
  m.userData['shadow'] = shadowMaterial('person-shadow', uniforms, 'uniform sampler2D tSkin; varying vec2 vAt;', `${BEND} varying vec2 vAt;`, 'vAt = uv; transformed = (bendAt() * vec4(position, 1.0)).xyz;', 'if (texture2D(tSkin, vAt).a < 0.4) discard;');
  return m;
}

const PLAIN = ['position', 'normal', 'uv', 'skinIndex', 'skinWeight'] as const;

/** All copies of one person: in detail close by, simpler further away. */
class Copies {
  readonly meshes: THREE.InstancedMesh[] = [];

  constructor(near: THREE.BufferGeometry, far: THREE.BufferGeometry, material: THREE.Material, most: number) {
    for (const [shape, layer] of [[near, CAST.near], [far, CAST.near]] as const) {
      const step = new THREE.InstancedBufferAttribute(new Float32Array(most * 2), 2).setUsage(THREE.DynamicDrawUsage);
      const withStep = (from: THREE.BufferGeometry): THREE.BufferGeometry => {
        const g = new THREE.BufferGeometry();
        for (const n of PLAIN) g.setAttribute(n, from.getAttribute(n));
        g.setAttribute('aStep', step);
        g.setIndex(from.getIndex());
        return g;
      };
      const m = new THREE.InstancedMesh(withStep(shape), material, most);
      m.count = 0;
      m.castShadow = true;
      m.frustumCulled = false;
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(most * 3), 3).setUsage(THREE.DynamicDrawUsage);
      m.userData['cast'] = { shape: withStep(far), layer } satisfies Cast;
      this.meshes.push(m);
    }
  }
}

export class Figures {
  readonly group = new THREE.Group();
  private readonly copies: Copies[];

  private constructor(copies: Copies[]) {
    this.copies = copies;
    for (const c of copies) this.group.add(...c.meshes);
  }

  static async load(most: number): Promise<Figures> {
    const [model, numbers] = await Promise.all([loadModel('people.glb'), fetch(`${import.meta.env.BASE_URL}assets/people-walk.bin`).then((r) => r.arrayBuffer())]);
    model.updateMatrixWorld(true);
    const steps = new THREE.DataTexture(new Uint16Array(numbers), BONES * 3, ROWS * FIGURES.length, THREE.RGBAFormat, THREE.HalfFloatType);
    steps.needsUpdate = true;
    const mesh = (name: string): THREE.Mesh => {
      const m = model.getObjectByName(name) as THREE.Mesh | undefined;
      if (!m) throw new Error(`people.glb has no ${name}`);
      return m;
    };
    return new Figures(
      FIGURES.map(({ name }, i) => {
        const [near, far] = [mesh(name), mesh(`${name}-far`)];
        const map = (near.material as THREE.MeshStandardMaterial).map!;
        map.anisotropy = 4;
        return new Copies(metres(near), metres(far), skin(map, steps, i * ROWS), most);
      }),
    );
  }

  begin(): void {
    for (const c of this.copies) for (const m of c.meshes) m.count = 0;
  }
  /** `phase` from 0 to 1 through the step; `still` from 0 (walks) to 1 (stands). */
  put(who: number, close: boolean, at: THREE.Matrix4, tone: THREE.Color, phase: number, still: number): void {
    const m = this.copies[who]!.meshes[close ? 0 : 1]!;
    const i = m.count;
    if (i >= m.instanceMatrix.count) return;
    m.count++;
    m.setMatrixAt(i, at);
    m.instanceColor!.setXYZ(i, tone.r, tone.g, tone.b);
    (m.geometry.getAttribute('aStep') as THREE.InstancedBufferAttribute).setXY(i, Math.floor((((phase % 1) + 1) % 1) * MOMENTS), still);
  }
  end(): void {
    for (const c of this.copies)
      for (const m of c.meshes) {
        m.visible = m.count > 0;
        if (m.visible) for (const a of [m.instanceMatrix, m.instanceColor!, m.geometry.getAttribute('aStep')]) a.needsUpdate = true;
      }
  }
}

/** The packed places and turns of a shape as metres and plain numbers. */
function metres(m: THREE.Mesh): THREE.BufferGeometry {
  const from = m.geometry as THREE.BufferGeometry;
  const g = new THREE.BufferGeometry();
  for (const n of ['position', 'normal', 'uv'] as const) {
    const a = from.getAttribute(n);
    const size = a.itemSize;
    const out = new Float32Array(a.count * size);
    for (let i = 0; i < a.count; i++) for (let k = 0; k < size; k++) out[i * size + k] = a.getComponent(i, k);
    g.setAttribute(n, new THREE.BufferAttribute(out, size));
  }
  g.applyMatrix4(m.matrixWorld);
  for (const n of ['skinIndex', 'skinWeight']) g.setAttribute(n, from.getAttribute(n));
  g.setIndex(from.getIndex());
  return g;
}
