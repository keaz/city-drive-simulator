import * as THREE from 'three';
import { LIGHT, RAYS, shared } from './light.ts';
import { RAYS as RAY_LAYER } from './layers.ts';

// One small shader for everything that is lit. A material adds its own `surface` code, which may
// change these values before the light is worked out:
//   color, rough, metal, alpha   what the surface is made of
//   f0                           mirror strength, when it does not follow from the above
//   N                            the way it faces, in the world (G is its shape without texture)
//   glow                         light it gives off
//   occ, sunK                    how much light from the sky and from the sun gets to it
//   coat                         clear lacquer, 0 to 1
//   thin                         light that shines through (leaves, cloth)
//   lift                         leaves only: how far towards the sun their own plant throws no shadow on them, m
//   indoors                      1 inside the car, where street lamps hardly reach

export interface Surface {
  key: string;
  uniforms?: Record<string, { value: unknown }>;
  vertexPars?: string;
  /** May move `transformed` and turn `objectNormal`. Runs before they go into the world. */
  vertexMain?: string;
  fragmentPars?: string;
  surface?: string;
  color?: THREE.ColorRepresentation;
  rough?: number;
  metal?: number;
  alpha?: number;
  /** What clear glass and lacquer mirror: rays through the city (needs `withRays`) or the live picture round the car. */
  mirror?: 'city' | 'cube' | 'rays';
  coat?: boolean;
  leaf?: boolean;
  vertexColors?: boolean;
  options?: THREE.ShaderMaterialParameters;
}

const VERTEX = (o: Surface): string => /* glsl */ `
varying vec3 vWPos, vWN, vTint;
uniform float uTime;
${o.vertexPars ?? ''}
void main(){
  vec3 transformed = position, objectNormal = normal;
  vTint = vec3(1.0);
  #ifdef USE_COLOR
    vTint *= color;
  #endif
  #ifdef USE_INSTANCING_COLOR
    vTint *= instanceColor;
  #endif
  mat4 toWorld = modelMatrix;
  #ifdef USE_INSTANCING
    toWorld = modelMatrix * instanceMatrix;
  #endif
  ${o.vertexMain ?? ''}
  vec4 wp = toWorld * vec4(transformed, 1.0);
  vWPos = wp.xyz;
  vWN = mat3(toWorld) * objectNormal;
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;

const START = (o: Surface): string => /* glsl */ `
  vec3 V = normalize(cameraPosition - vWPos), G = normalize(vWN);
  #ifdef DOUBLE_SIDED
    if (!gl_FrontFacing) G = -G;
  #endif
  ${o.leaf ? 'float lift = 0.0;' : o.mirror === 'rays' ? '' : `float sh = dot(G, uSunDir) > 0.0 ? sunAt(vWPos, G) : 0.0; // first, while few other values are in use
  ${o.coat ? 'sh *= smoothstep(0.0, 0.24, dot(G, uSunDir)); // smooth lacquer shows every fault of a shadow that starts where the sun only grazes it' : ''}`}
  vec3 color = uColor * vTint, glow = vec3(0.0);
  vec3 f0 = vec3(-1.0);
  float rough = uMake.x, metal = uMake.y, alpha = uMake.z, occ = 1.0, sunK = 1.0, coat = 0.0, thin = 0.0, indoors = 0.0;
  vec3 N = G;
  { ${o.surface ?? ''} }
  rough = clamp(rough, 0.03, 1.0);
  if (f0.x < 0.0) f0 = mix(vec3(0.04), color, metal);
  float nv = clamp(dot(N, V), 0.03, 1.0), cf = 0.0;
  ${o.coat ? 'vec3 rc = reflect(-V, G); float gv = clamp(dot(G, V), 0.03, 1.0); cf = coat * (0.04 + 0.96 * pow(1.0 - gv, 5.0)); // lacquer lies smooth over whatever is below it' : ''}
`;

/** Only what glass and lacquer mirror, added in a second drawing. In one shader with the rest it is several times slower. */
const MIRRORED = (o: Surface): string => /* glsl */ `
varying vec3 vWPos, vWN, vTint;
uniform vec3 uColor; uniform vec3 uMake;
${LIGHT}
${RAYS}
${o.fragmentPars ?? ''}
void main(){
  ${START({ ...o, mirror: 'rays' })}
  bool clear = rough < 0.25;
  gl_FragColor = vec4(0.0);
  if (!clear && cf <= 0.0) return;
  vec3 k = (clear ? envBrdf(f0, rough, nv) * (1.0 - cf) + cf : vec3(cf)) * mix(1.0, occ, 0.6);
  gl_FragColor.rgb = k * cityMirror(vWPos + G * 0.3, ${o.coat ? 'rc' : 'reflect(-V, N)'}, 0.5 + min(rough, 0.25) * 4.0, ign(gl_FragCoord.xy + uFrame * 7.1));
}`;

const FRAGMENT = (o: Surface): string => /* glsl */ `
varying vec3 vWPos, vWN, vTint;
uniform vec3 uColor; uniform vec3 uMake; uniform float uFollow;
${LIGHT}
${o.mirror === 'cube' ? 'uniform samplerCube tCube;' : ''}
${o.fragmentPars ?? ''}
void main(){
  ${START(o)}
  vec3 base = color * (1.0 - metal);
  float nl = max(dot(N, uSunDir), 0.0);
  ${
    o.leaf
      ? `vec3 sun = uSunCol * sunAt(vWPos + uSunDir * lift, uSunDir) * sunK;
  float back = max(-dot(N, uSunDir), 0.0);
  vec3 direct = base / PI * sun * nl + base * vec3(0.95, 1.1, 0.34) * sun * thin * (0.03 + 0.17 * back);`
      : `vec3 sun = uSunCol * (sh * sunK);
  vec3 direct = base / PI * sun * nl;`
  }
  vec3 gloss = sunGloss(f0, rough, N, V, nl) * sun${o.leaf ? ' * 0.3' : ''};
  Ambient am = ambientAt(vWPos + G * 1.4);
  vec4 low = textureLod(tLamp, mapUv(vWPos.xz), 0.0);
  // Tree crowns keep some of the sky off what is below them.
  float shade = occ * (1.0 - 0.5 * low.a * smoothstep(7.0, 2.5, vWPos.y));
  vec3 soft = base * ambientOn(am, N) * shade;
  vec3 r = reflect(-V, N), mirror = envBrdf(f0, rough, nv);
  float hide = mix(1.0, shade, 0.35 + 0.65 * rough);
  ${
    o.coat
      ? `float gl = max(dot(G, uSunDir), 0.0);
  direct *= 1.0 - cf; soft *= 1.0 - cf; mirror *= 1.0 - cf;
  gloss = gloss * (1.0 - cf) + coat * sunGloss(vec3(0.04), 0.06, G, V, gl) * sun;`
      : ''
  }
  if (uNight > 0.01) direct += mix(base, color, 0.25) * lampsOn(vWPos, N) * uNight * (1.0 - 0.95 * indoors);
  ${
    o.mirror === 'cube'
      ? `vec3 shine = textureLod(tCube, r, sqrt(rough) * 6.0).rgb * hide * mirror;
  glow += textureLod(tCube, ${o.coat ? 'rc' : 'r'}, 0.0).rgb * mix(1.0, occ, 0.7) * cf;`
      : o.mirror === 'city'
        ? `bool follow = uFollow > 0.5 && uPlain < 0.5 && uSoft.y > 0.5, clear = rough < 0.25;
  vec3 dull = softMirror(${o.coat ? 'clear ? rc : r' : 'r'}, rough, am) * hide, shine = follow && clear ? vec3(0.0) : dull * mirror;
  if (!follow) glow += dull * cf;`
        : 'vec3 shine = softMirror(r, rough, am) * hide * mirror;'
  }
  vec3 all = direct + gloss + soft + shine + glow;
  // The share of light that small gaps and corners keep out (used by the pass for contact shadows).
  float share = dot(soft + shine * rough, vec3(1.0)) / max(dot(all, vec3(1.0)), 1e-4);
  gl_FragColor = vec4(all, ${o.options?.transparent ? 'alpha' : 'clamp(share, 0.0, 1.0)'});
}`;

/** Kinds of blending. All of them leave the light share stored in the picture's alpha alone. */
const over = { transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor } as const;
export const OVERLAY = { ...over, blendSrc: THREE.SrcAlphaFactor, blendDst: THREE.OneMinusSrcAlphaFactor } as const;
export const GLOW = { ...over, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor } as const;
/** Glass: what it mirrors comes on top of what is behind it. */
export const GLASS = { ...over, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor } as const;

export function lit(o: Surface): THREE.ShaderMaterial {
  const m = new THREE.ShaderMaterial({
    name: o.key,
    vertexShader: VERTEX(o),
    fragmentShader: FRAGMENT(o),
    uniforms: {
      ...shared,
      uColor: { value: new THREE.Color(o.color ?? 0xffffff) },
      uMake: { value: new THREE.Vector3(o.rough ?? 0.8, o.metal ?? 0, o.alpha ?? 1) },
      uFollow: { value: 0 },
      ...o.uniforms,
    },
    vertexColors: o.vertexColors ?? false,
    toneMapped: false,
    ...o.options,
  });
  if (o.mirror === 'city')
    m.userData['rays'] = new THREE.ShaderMaterial({
      name: `${o.key}-rays`,
      vertexShader: m.vertexShader,
      fragmentShader: MIRRORED(o),
      uniforms: m.uniforms,
      vertexColors: m.vertexColors,
      side: m.side,
      toneMapped: false,
      ...GLOW,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
  return m;
}

/** Adds the second drawing for a mesh whose material mirrors the city. */
export function withRays<T extends THREE.Mesh>(mesh: T): T {
  const from = mesh.material as THREE.ShaderMaterial;
  const rays = from.userData['rays'] as THREE.Material;
  from.uniforms['uFollow']!.value = 1;
  let twin: THREE.Mesh;
  if (mesh instanceof THREE.InstancedMesh) {
    const t = new THREE.InstancedMesh(mesh.geometry as THREE.BufferGeometry, rays, 0);
    t.instanceMatrix = mesh.instanceMatrix;
    t.instanceColor = mesh.instanceColor;
    t.boundingSphere = mesh.boundingSphere;
    t.onBeforeRender = () => {
      t.count = mesh.count;
      t.instanceColor = mesh.instanceColor;
    };
    t.count = 1;
    twin = t;
  } else twin = new THREE.Mesh(mesh.geometry as THREE.BufferGeometry, rays);
  twin.frustumCulled = mesh.frustumCulled;
  twin.renderOrder = -1; // before smoke and glass that stand in front of it
  twin.layers.set(RAY_LAYER); // the live mirror picture and low quality do without it
  twin.name = 'rays';
  mesh.add(twin);
  return mesh;
}

/** A material that is not lit: lamps, screens, smoke. */
export function plain(name: string, vertexShader: string, fragmentShader: string, options: THREE.ShaderMaterialParameters = {}): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({ name, vertexShader, fragmentShader, toneMapped: false, ...options, uniforms: { uTime: shared.uTime, uNight: shared.uNight, ...options.uniforms } });
}

/** One plain material for painted, metal and stone things. `grit` is how uneven the tone is. */
export function solid(color: THREE.ColorRepresentation, rough: number, metal = 0, o: { vertexColors?: boolean; grit?: number } = {}): THREE.ShaderMaterial {
  return lit({
    key: 'solid',
    color,
    rough,
    metal,
    vertexColors: o.vertexColors ?? false,
    uniforms: { uGrit: { value: o.grit ?? 0 } },
    fragmentPars: 'uniform float uGrit;',
    surface: 'color *= 1.0 + uGrit * (1.6 * fbm(vWPos.xz * 0.6 + vWPos.y * 0.8) - 0.95);',
  });
}
