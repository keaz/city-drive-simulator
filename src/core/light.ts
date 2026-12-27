import * as THREE from 'three';

// The light of the city, shared by every material: sun with soft shadows, sky, light thrown back
// by walls and streets, street lamps and headlights. Where it comes from: shadows.ts, bake.ts, sky.ts.

const picture = (): { value: THREE.Texture | null } => ({ value: null });

export const shared = {
  uTime: { value: 0 },
  uNight: { value: 0 },
  /** How far lamps, signs and shop windows are switched on: 0 on a bright day, 1 at night. */
  uLamps: { value: 0 },
  /** How wet the ground is, and how hard it rains, 0 to 1. */
  uWet: { value: 0 },
  uRain: { value: 0 },
  /** Colour of the haze, its glow towards the sun, and: how thick it is, how bright the camera likes the picture. */
  uAir: { value: new THREE.Vector3() },
  uGlow: { value: new THREE.Vector3() },
  uMood: { value: new THREE.Vector2(1, 0.335) },
  /** 1 when the reflections on wet ground are added to the finished picture (post.ts). */
  uPools: { value: 0 },
  /** Changes with every frame, so the grain of soft shadows averages out. */
  uFrame: { value: 0 },
  /** 1 when several frames are blended, so fine grain is as good as half-transparent. */
  uGrain: { value: 0 },
  /** 1 while the picture for the car's paint is drawn, which needs less care. */
  uPlain: { value: 0 },
  /** Where the player looks from, also while shadows and mirror pictures are drawn. */
  uEye: { value: new THREE.Vector3() },
  /** How much of the sunlight drifting clouds take away where their shadows fall, 0 to 1. */
  uClouds: { value: 0 },
  uSunDir: { value: new THREE.Vector3(0, 1, 0) },
  uSunCol: { value: new THREE.Vector3(1, 1, 1) },
  tSky: picture(),
  /** Mean light of the sky on a surface facing n: [0] + [1] n.x + [2] n.y + [3] n.z. */
  uSkyOn: { value: [0, 1, 2, 3].map(() => new THREE.Vector3()) },
  tSunCmp: picture(),
  tSunZ: picture(),
  uSunM: { value: [0, 1, 2, 3].map(() => new THREE.Matrix4()) },
  uSunSize: { value: new THREE.Vector4(1, 1, 1, 1) },
  /** 1 for all shadow samples or 0 for a few, steps of mirrored rays, one shadow pixel. */
  uSoft: { value: new THREE.Vector3(1, 20, 1 / 2048) },
  /** Across and up in the shadow pictures. */
  uSunX: { value: new THREE.Vector3(1, 0, 0) },
  uSunY: { value: new THREE.Vector3(0, 0, 1) },
  /** Height of the ground, with the roads on it. The maps from above count heights from there. */
  tGround: { value: new THREE.DataTexture(new Uint8Array(4), 1, 1) as THREE.Texture },
  tHeight: picture(),
  tLit: picture(),
  tLamp: picture(),
  /** x0, z0, 1/width, 1/depth of the area the maps from above cover. */
  uMap: { value: new THREE.Vector4(0, 0, 1, 1) },
  tP0: picture(),
  tP1: picture(),
  tP2: picture(),
  uProbeN: { value: 256 },
  uHeadPos: { value: new THREE.Vector3(0, -100, 0) },
  uHeadDir: { value: new THREE.Vector3(0, 0, 1) },
  // Siren lamps: place and strength, the way the first one shines now, and both colours. The second one shines the other way.
  uSiren: { value: new THREE.Vector4() },
  uSirenTurn: { value: new THREE.Vector2(1, 0) },
  uSirenA: { value: new THREE.Color() },
  uSirenB: { value: new THREE.Color() },
};

/** Depth of the shadow pictures, m. */
export const SUN_RANGE = 700;
/** Heights of the light samples over the ground: LOW + STEP * (GROW^level - 1). */
export const PROBE = { low: 0.5, step: 2.2, grow: 1.9, levels: 8 };

export const NOISE = /* glsl */ `
float hash21(vec2 p){ vec3 q=fract(vec3(p.xyx)*.1031); q+=dot(q,q.yzx+33.33); return fract((q.x+q.y)*q.z); }
vec3 hash23(vec2 p){ vec3 q=fract(vec3(p.xyx)*vec3(.1031,.1030,.0973)); q+=dot(q,q.yxz+33.33); return fract((q.xxy+q.yzz)*q.zyx); }
float vnoise(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f);
  return mix(mix(hash21(i),hash21(i+vec2(1,0)),f.x),mix(hash21(i+vec2(0,1)),hash21(i+vec2(1,1)),f.x),f.y); }
float fbm(vec2 p){ return vnoise(p)*.5+vnoise(p*2.03+7.1)*.25+vnoise(p*4.1+3.7)*.125+vnoise(p*8.3)*.0625; }
float ign(vec2 p){ return fract(52.9829189*fract(dot(p,vec2(.06711056,.00583715)))); }
`;

/** Sky picture: u runs round the horizon, v from straight down to straight up. */
export const SKY = /* glsl */ `
uniform sampler2D tSky;
vec3 skyAt(vec3 d, float lod){ return textureLod(tSky, vec2(atan(d.z, d.x) * 0.15915494 + 0.5, asin(clamp(d.y, -1.0, 1.0)) * 0.31830989 + 0.5), lod).rgb; }
`;

/** Metres that the ground picture covers, and its pixels across. Its first and last ones lie on the edges. */
export const GROUND = { side: 3000, pixels: 376 } as const;
/** Slopes of the waves on sea and river at a place, `far` metres from the eye. Needs `vnoise`. */
export const WAVES = /* glsl */ `
vec2 waves(vec2 w, float far, float t){
  // Waves of three sizes that run in different directions. Small ones fade out with distance.
  vec2 s = vec2(0.0);
  for (int i = 0; i < 5; i++) {
    float f = float(i), k = 0.09 * pow(2.1, f), a = 1.1 + f * 1.9; vec2 d = vec2(cos(a), sin(a));
    float fade = smoothstep(1.2, 0.3, k * far * 0.0035);
    s += d * cos(dot(w, d) * k + t * sqrt(9.8 * k) + 5.0 * vnoise(w * k * 0.21 + f * 7.0)) * 0.06 * fade;
  }
  return s + (vec2(vnoise(w * 1.7 + t * 0.7), vnoise(w * 1.7 - t * 0.6 + 31.0)) - 0.5) * 0.16 * smoothstep(90.0, 10.0, far);
}`;
/** Maps of the city from above and the light samples between the buildings. All places are given with their height over the ground. */
export const FIELD = /* glsl */ `
uniform sampler2D tGround;
float groundAt(vec2 xz){ return textureLod(tGround, xz * ${((GROUND.pixels - 1) / GROUND.pixels / GROUND.side).toFixed(9)} + 0.5, 0.0).r; }
// The bare land with the beds of river and sea.
float bedAt(vec2 xz){ return textureLod(tGround, xz * ${((GROUND.pixels - 1) / GROUND.pixels / GROUND.side).toFixed(9)} + 0.5, 0.0).g; }
uniform sampler2D tHeight, tLit, tLamp, tP0, tP1, tP2;
uniform vec4 uMap; uniform float uProbeN; uniform vec3 uSunDir, uSunCol, uSkyOn[4];
struct Ambient { vec4 sky; vec3 bounce; vec3 from; };
vec2 mapUv(vec2 xz){ return (xz - uMap.xy) * uMap.zw; }
// The sky picture itself is no use here: straight up, its columns meet and the smallest tilt picks another one.
vec3 skyOn(vec3 n){ return max(uSkyOn[0] + uSkyOn[1] * n.x + uSkyOn[2] * n.y + uSkyOn[3] * n.z, uSkyOn[0] * 0.25); }
Ambient ambientAt(vec3 p){
  vec2 at = mapUv(p.xz), u = clamp(at, 0.5 / uProbeN, 1.0 - 0.5 / uProbeN);
  float l = clamp(log2(max(p.y - ${PROBE.low.toFixed(2)}, 0.0) / ${PROBE.step.toFixed(2)} + 1.0) * ${(1 / Math.log2(PROBE.grow)).toFixed(5)}, 0.0, ${(PROBE.levels - 1.001).toFixed(3)});
  float a = floor(l), f = l - a, b = a + 1.0;
  vec2 ua = (u + vec2(mod(a, 4.0), floor(a * 0.25))) * vec2(0.25, 0.5), ub = (u + vec2(mod(b, 4.0), floor(b * 0.25))) * vec2(0.25, 0.5);
  vec4 s0 = mix(textureLod(tP0, ua, 0.0), textureLod(tP0, ub, 0.0), f);
  vec4 s1 = mix(textureLod(tP1, ua, 0.0), textureLod(tP1, ub, 0.0), f);
  vec4 s2 = mix(textureLod(tP2, ua, 0.0), textureLod(tP2, ub, 0.0), f);
  float w = s1.a + 1e-4;
  // Beyond the maps: open land with nothing near it.
  float out_ = smoothstep(0.46, 0.495, max(abs(at.x - 0.5), abs(at.y - 0.5)));
  vec3 ground = vec3(0.045, 0.05, 0.035) * (uSunCol * max(uSunDir.y, 0.0) / 3.14159265 + skyOn(vec3(0.0, 1.0, 0.0)));
  return Ambient(mix(s0 / w + vec4(1e-5), vec4(0.47, 0.0, 0.7, 0.0), out_), mix(s1.rgb / w, ground, out_), mix(s2.xyz / w, vec3(0.0, -1.5, 0.0), out_));
}
// Light on a surface facing n, per unit of colour.
vec3 ambientOn(Ambient a, vec3 n){
  return skyOn(n) * max(a.sky.x + 0.6667 * dot(a.sky.yzw, n), 0.0)
    + a.bounce * max(1.0 + 0.6667 * dot(a.from, n), 0.05);
}
float sunHeight(vec2 xz){ vec2 u = mapUv(xz); return max(abs(u.x - 0.5), abs(u.y - 0.5)) > 0.498 ? -10.0 : textureLod(tLit, u, 0.0).r; }
`;

/** Points spread evenly over a disc, written out as code: a fixed table is much faster than sines in a loop. */
const disc = (n: number): string[] =>
  Array.from({ length: n }, (_, i) => {
    const [t, r] = [i * 2.39996323, Math.sqrt((i + 0.5) / n)];
    return `vec2(${(r * Math.cos(t)).toFixed(4)}, ${(r * Math.sin(t)).toFixed(4)})`;
  });
const LOOKS = 8;
const TAPS = 14;
const FEW = 6;

export const LIGHT = /* glsl */ `
#define PI 3.14159265
#define SUN_RANGE ${SUN_RANGE.toFixed(1)}
uniform float uTime, uNight, uLamps, uWet, uRain, uPools, uFrame, uGrain, uPlain, uClouds;
uniform highp sampler2DShadow tSunCmp; uniform highp sampler2D tSunZ;
uniform mat4 uSunM[4]; uniform vec4 uSunSize; uniform vec3 uSoft, uSunX, uSunY;
uniform vec3 uHeadPos, uHeadDir, uSirenA, uSirenB; uniform vec4 uSiren; uniform vec2 uSirenTurn;
varying float vGround;
// This place, with its height over the ground.
#define LOW (vWPos - vec3(0.0, vGround, 0.0))
${NOISE}
${SKY}
${FIELD}

// How much of the sun reaches p. The shadow's edge is sharp near the thing that casts it and soft further away.
// The samples are written out one by one on purpose: graphics chips run nested loops several times slower.
float sunAt(vec3 p, vec3 n){
  float j = ign(gl_FragCoord.xy + uFrame * 5.588238), away = max(dot(n, uSunDir), 0.18), size = 1.0, tx = 1.0, d;
  int i = -1; vec3 q = vec3(0.0); vec2 o;
  for (int c = uPlain > 0.5 ? 1 : 0; c < 4; c++) {
    size = uSunSize[c]; tx = size * uSoft.z;
    q = (uSunM[c] * vec4(p + n * (0.008 + tx * 0.7), 1.0)).xyz;
    vec2 e = abs(q.xy - 0.5);
    // With a low sun the ground also leaves the picture in depth.
    if (max(e.x, e.y) <= 0.485 - 0.05 * j && q.z > 0.0 && q.z < 0.99) { i = c; break; }
  }
  if (i < 0) return smoothstep(-1.5, 1.5, p.y - vGround - sunHeight(p.xz + n.xz * 1.6));
  vec2 at = (q.xy + vec2(float(i & 1), float(i >> 1))) * 0.5;
  float z = q.z - (0.004 + tx * 0.35) / SUN_RANGE;
  if (uPlain > 0.5) return textureLod(tSunCmp, vec3(at, z), 0.0);
  // The surface itself is a slope in the shadow picture; follow it, or it would shade itself.
  vec2 slope = vec2(dot(n, uSunX), dot(n, uSunY)) * size / (away * SUN_RANGE) * 2.0;
  float most = 0.5 / size * min(0.45, size * 0.012), turn = j * 6.2831853, gap = 0.0, hits = 0.0, s = 0.0;
  mat2 rot = mat2(cos(turn), sin(turn), -sin(turn), cos(turn));
  mat2 wide = rot * most;
  ${disc(LOOKS)
    .map((k) => `o = wide * ${k}; d = z + dot(slope, o) - textureLod(tSunZ, at + o, 0.0).r; if (d > 0.0) { gap += d; hits += 1.0; }`)
    .join('\n  ')}
  if (hits < 0.5) return 1.0;
  if (hits > ${LOOKS - 1}.5) return 0.0;
  float r = min(clamp(gap / hits * SUN_RANGE * 0.0062, tx * 0.8, 0.45) * 0.5 / size, most);
  mat2 edge = rot * (uSoft.x > 0.5 ? r : r * ${Math.sqrt(TAPS / FEW).toFixed(3)});
  ${disc(TAPS)
    .map((k, i) => `${i === FEW ? `if (uSoft.x < 0.5) return s / ${FEW}.0;\n  ` : ''}o = edge * ${k}; s += textureLod(tSunCmp, vec3(at + o, z + dot(slope, o)), 0.0);`)
    .join('\n  ')}
  return s / ${TAPS}.0;
}

vec3 envBrdf(vec3 f0, float rough, float nv){
  vec4 r = rough * vec4(-1.0, -0.0275, -0.572, 0.022) + vec4(1.0, 0.0425, 1.04, -0.04);
  float a = min(r.x * r.x, exp2(-9.28 * nv)) * r.x + r.y;
  vec2 s = vec2(-1.04, 1.04) * a + r.zw;
  return f0 * s.x + s.y;
}
// Mirror image of the sun.
vec3 sunGloss(vec3 f0, float rough, vec3 n, vec3 v, float nl){
  if (nl <= 0.0) return vec3(0.0);
  vec3 h = normalize(v + uSunDir);
  float a = rough * rough + 0.004, a2 = a * a, nh = max(dot(n, h), 0.0), nv = max(dot(n, v), 0.03), q = nh * nh * (a2 - 1.0) + 1.0;
  float vis = 0.5 / (nl * sqrt(nv * nv * (1.0 - a2) + a2) + nv * sqrt(nl * nl * (1.0 - a2) + a2));
  return (f0 + (1.0 - f0) * pow(1.0 - max(dot(v, h), 0.0), 5.0)) * min(a2 / (PI * q * q) * vis, 90.0) * nl;
}
// What a dull mirror shows in direction r: sky where the street is open, walls and ground elsewhere.
vec3 softMirror(vec3 r, float rough, Ambient a){
  float w = 0.22 + 0.4 * rough;
  float open = smoothstep(0.5 - w, 0.5 + w, a.sky.x + dot(a.sky.yzw, r)) * smoothstep(-0.12 - 0.5 * rough, 0.1, r.y);
  vec3 low = a.bounce / max(1.0 - a.sky.x, 0.2) * max(1.0 + 0.6 * dot(a.from, r), 0.25);
  return mix(low, skyAt(normalize(vec3(r.x, max(r.y, 0.03), r.z)), 1.0 + 6.0 * rough), open);
}
// Street lamps, the player's two headlights and the siren lamps, at night.
vec3 lampsOn(vec3 p, vec3 n){
  // An upright face gets the light that falls on the street in front of it.
  vec3 lamp = textureLod(tLamp, mapUv(p.xz + n.xz * 3.5), 0.0).rgb;
  // It comes from above, so shapes turn dark downwards.
  float reach = smoothstep(11.0, 5.0, p.y - vGround) * (0.08 + 0.92 * pow(0.5 + 0.5 * n.y, 2.2));
  vec3 hv = p - uHeadPos; float hd = length(hv); vec3 hn = hv / hd;
  float along = dot(hn, uHeadDir), across = dot(hv, vec3(uHeadDir.z, 0.0, -uHeadDir.x));
  float beam = smoothstep(0.86, 0.985, along) * (exp(-pow((abs(across) - 0.7) / (0.55 + hd * 0.13), 2.0)) + 0.25);
  beam *= smoothstep(0.045, -0.02, hn.y) + 0.05;
  vec3 sum = lamp * reach * 1.5 + vec3(1.0, 0.95, 0.84) * beam * (0.3 + 0.7 * max(dot(n, -hn), 0.0)) * 150.0 / (24.0 + hd * hd * 0.2);
  if (uSiren.w > 0.0) {
    vec3 sv = p - uSiren.xyz; float sd = length(sv), turn = dot(normalize(sv.xz + 1e-4), uSirenTurn);
    sum += (uSirenA * pow(max(turn, 0.0), 6.0) + uSirenB * pow(max(-turn, 0.0), 6.0)) * (0.05 + 0.95 * max(dot(n, -sv / sd), 0.0)) * uSiren.w / (12.0 + sd * sd * 0.16);
  }
  return sum;
}
`;

export const RAYS = /* glsl */ `
// What a clear mirror shows: the ray is followed over the map of the city to the wall or street it meets.
vec3 cityMirror(vec3 p, vec3 r, float lod, float j){
  float t = 1.0 + 1.8 * j, st = 1.7, last = 0.0; int n = int(uSoft.y); bool hit = false, down = false; vec4 h = vec4(0.0); vec3 q = p;
  for (int i = 0; i < n; i++) {
    q = p + r * t;
    if (q.y < 0.1) { down = true; break; }
    vec2 u = mapUv(q.xz);
    if (q.y > 250.0 || max(abs(u.x - 0.5), abs(u.y - 0.5)) > 0.499) break;
    h = textureLod(tHeight, u, 0.0);
    if (q.y < h.a) { hit = true; break; }
    last = t; t += st; st *= 1.15;
  }
  vec3 sky = skyAt(normalize(vec3(r.x, max(r.y, 0.012), r.z)), lod);
  if (!hit && !down) return sky;
  vec3 m = vec3(0.0, 1.0, 0.0);
  if (hit) {
    float lo = last, hi = t;
    for (int i = 0; i < 4; i++) { float c = 0.5 * (lo + hi); vec3 k = p + r * c; vec4 g = textureLod(tHeight, mapUv(k.xz), 0.0); if (k.y < g.a) { hi = c; h = g; } else lo = c; }
    t = hi; q = p + r * t;
    float side = textureLod(tHeight, mapUv(q.xz - vec2(sign(r.x) * 1.8, 0.0)), 0.0).a;
    m = side < q.y ? vec3(-sign(r.x), 0.0, 0.0) : vec3(0.0, 0.0, -sign(r.z));
  } else { t = (p.y - 0.1) / max(-r.y, 1e-3); q = p + r * t; h = textureLod(tHeight, mapUv(q.xz), 0.0); if (h.a > 1.0) h.rgb = vec3(0.2); }
  Ambient a = ambientAt(q + m * 2.2);
  float lit = smoothstep(-1.5, 1.5, q.y - sunHeight(q.xz + m.xz * 2.2));
  vec3 c = abs(h.rgb), g = vec3(0.0);
  if (hit) {
    // Storeys and windows, melting into one tone far away.
    float u = m.x != 0.0 ? q.z : q.x, sharp = smoothstep(150.0, 40.0, t);
    vec2 w = fract(vec2(u / 2.7, q.y / 3.8)); vec2 id = floor(vec2(u / 2.7, q.y / 3.8));
    float win = mix(0.5, step(0.14, w.x) * step(w.x, 0.86) * step(0.2, w.y) * step(w.y, 0.86), sharp);
    c *= 1.0 - 0.8 * win;
    g = win * (skyAt(normalize(vec3(reflect(r, m).xz, 0.5).xzy), 5.0) * 0.32 + uLamps * vec3(1.0, 0.75, 0.48) * mix(0.16, step(0.62, hash21(id)) * 0.5, sharp));
    if (h.r < 0.0 && q.y < 3.6) g += vec3(1.0, 0.82, 0.6) * (0.12 + uLamps * 0.8);
  } else g = c * textureLod(tLamp, mapUv(q.xz), 0.0).rgb * uLamps * 1.5;
  vec3 col = c * (ambientOn(a, m) + uSunCol * max(dot(m, uSunDir), 0.0) * lit / PI) + g;
  return mix(sky, col, exp(-t * 0.0016));
}
`;
