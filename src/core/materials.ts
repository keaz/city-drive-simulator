import * as THREE from 'three';

/** Values every material shares: time, how dark it is, and the street lamps' light on the ground. */
export const shared = {
  uTime: { value: 0 },
  uNight: { value: 0 },
  uLampMap: { value: null as THREE.Texture | null },
  uHeadPos: { value: new THREE.Vector3(0, -100, 0) }, // the player's headlights
  uHeadDir: { value: new THREE.Vector3(0, 0, 1) },
  uLampRect: { value: new THREE.Vector4(0, 0, 1, 1) }, // x0, z0, 1/width, 1/depth
};

export const NOISE = /* glsl */ `
float hash11(float p){ p=fract(p*.1031); p*=p+33.33; p*=p+p; return fract(p); }
float hash21(vec2 p){ vec3 q=fract(vec3(p.xyx)*.1031); q+=dot(q,q.yzx+33.33); return fract((q.x+q.y)*q.z); }
vec3 hash23(vec2 p){ vec3 q=fract(vec3(p.xyx)*vec3(.1031,.1030,.0973)); q+=dot(q,q.yxz+33.33); return fract((q.xxy+q.yzz)*q.zyx); }
float vnoise(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f);
  return mix(mix(hash21(i),hash21(i+vec2(1,0)),f.x),mix(hash21(i+vec2(0,1)),hash21(i+vec2(1,1)),f.x),f.y); }
float fbm(vec2 p){ return vnoise(p)*.5+vnoise(p*2.03+7.1)*.25+vnoise(p*4.1+3.7)*.125+vnoise(p*8.3)*.0625; }
`;

export interface Hooks {
  key: string;
  uniforms?: Record<string, { value: unknown }>;
  vertexPars?: string;
  vertexMain?: string;
  fragmentPars?: string;
  /** Runs after textures and normals are read: may change diffuseColor, roughnessFactor, normal... */
  surface?: string;
  /** Multiplies light from the sky: a GLSL float expression. */
  occlusion?: string;
  /** Runs last: may change outgoingLight. */
  finish?: string;
  /** Under a roof: hardly any light from street lamps gets in. */
  indoors?: boolean;
}

/** Adds world position, street-lamp light and optional custom code to a standard material. */
export function enhance<T extends THREE.MeshStandardMaterial>(material: T, hooks: Hooks): T {
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, shared, hooks.uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vWPos;\n${hooks.vertexPars ?? ''}`)
      .replace(
        '#include <project_vertex>',
        `#include <project_vertex>
        { vec4 wp4 = vec4(transformed, 1.0);
          #ifdef USE_INSTANCING
            wp4 = instanceMatrix * wp4;
          #endif
          vWPos = (modelMatrix * wp4).xyz; }
        ${hooks.vertexMain ?? ''}`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vWPos;
        uniform float uTime, uNight;
        uniform sampler2D uLampMap;
        uniform vec4 uLampRect;
        uniform vec3 uHeadPos, uHeadDir;
        ${NOISE}
        ${hooks.fragmentPars ?? ''}`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        ${hooks.surface ?? ''}
        if (uNight > 0.01) {
          vec3 wnL = (vec4(normal, 0.0) * viewMatrix).xyz;
          vec3 lamp = texture2D(uLampMap, (vWPos.xz - uLampRect.xy) * uLampRect.zw).rgb;
          float reach = smoothstep(10.0, 5.0, vWPos.y) * (0.35 + 0.65 * max(wnL.y, 0.0));
          // Two dipped headlights: a bright pool that stops short of eye height.
          vec3 hv = vWPos - uHeadPos; float hd = length(hv); vec3 hn = hv / hd;
          float along = dot(hn, uHeadDir), across = dot(hv, vec3(uHeadDir.z, 0.0, -uHeadDir.x));
          float beam = smoothstep(0.86, 0.985, along) * (exp(-pow((abs(across) - 0.7) / (0.55 + hd * 0.13), 2.0)) + 0.25);
          beam *= smoothstep(0.045, -0.02, hn.y) + 0.05;
          float hit = 0.3 + 0.7 * max(dot(wnL, -hn), 0.0);
          lamp = lamp * reach * 1.5 + vec3(1.0, 0.95, 0.84) * beam * hit * 150.0 / (24.0 + hd * hd * 0.2);
          totalEmissiveRadiance += diffuseColor.rgb * mix(1.0, 0.2, metalnessFactor) * lamp * uNight${hooks.indoors ? ' * 0.05' : ''};
        }`,
      );
    if (hooks.finish)
      shader.fragmentShader = shader.fragmentShader.replace('#include <opaque_fragment>', `${hooks.finish}\n#include <opaque_fragment>`);
    if (hooks.occlusion) {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <aomap_fragment>',
        `#include <aomap_fragment>
        { float skyOcc = ${hooks.occlusion};
          reflectedLight.indirectDiffuse *= skyOcc;
          reflectedLight.indirectSpecular *= mix(1.0, skyOcc, 0.6); }`,
      );
    }
  };
  material.customProgramCacheKey = () => hooks.key;
  return material;
}

export function loadTexture(
  loader: THREE.TextureLoader,
  file: string,
  srgb: boolean,
  anisotropy: number,
): THREE.Texture {
  const t = loader.load(`${import.meta.env.BASE_URL}assets/${file}`);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = anisotropy;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
