import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { NOISE, shared, SKY } from './light.ts';

// Everything done to the picture after the 3D scene is drawn: contact shadows, haze, smoothing over
// several frames, glow round bright things, motion blur and the final film-like colours.

export interface PostOptions {
  samples: number;
  ao: boolean;
  motionBlur: boolean;
  /** Blends each picture with the ones before it: fine, calm detail at the cost of a little speed. */
  steady: boolean;
}
export interface Moving {
  now: THREE.Matrix4;
  before: THREE.Matrix4;
}

const VERT = 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';
const DEPTH = /* glsl */ `
uniform sampler2D tDepth; uniform mat4 uInvProj; uniform float uNear, uFar;
float viewZ(vec2 uv){ float d = textureLod(tDepth, uv, 0.0).r; return (uNear * uFar) / ((uFar - uNear) * d - uFar); }
vec3 viewPos(vec2 uv){ float z = viewZ(uv); vec4 p = uInvProj * vec4(uv * 2.0 - 1.0, 0.0, 1.0); return p.xyz / p.z * z; }
`;
/** Where the thing at `uv` was one picture ago. The car moves with the camera; the road below it does not. */
const MOTION = /* glsl */ `
uniform mat4 uInvProj, uInvView, uViewProj, uPrevViewProj, uCarInv, uCarPrev; uniform vec3 uCarHalf;
vec2 motion(vec2 uv, float depth, out float was){
  vec4 p = uInvProj * vec4(uv * 2.0 - 1.0, 0.0, 1.0);
  vec4 w = uInvView * vec4(p.xyz / p.z * -depth, 1.0);
  vec3 c = (uCarInv * w).xyz;
  vec3 then = all(lessThan(abs(c), uCarHalf)) && c.y > 0.06 ? (uCarPrev * vec4(c, 1.0)).xyz : w.xyz;
  vec4 a = uViewProj * w, b = uPrevViewProj * vec4(then, 1.0);
  was = b.w; // how far away it was, below 0 when behind the camera
  return (a.xy / a.w - b.xy / max(b.w, 1e-4)) * 0.5;
}
`;

export class Post {
  private readonly quad = new FullScreenQuad();
  scene!: THREE.WebGLRenderTarget;
  private aoA!: THREE.WebGLRenderTarget;
  private aoB!: THREE.WebGLRenderTarget;
  private whole!: THREE.WebGLRenderTarget;
  private history: THREE.WebGLRenderTarget[] = [];
  private mips: THREE.WebGLRenderTarget[] = [];
  private readonly ao: THREE.ShaderMaterial;
  private readonly blur: THREE.ShaderMaterial;
  private readonly compose: THREE.ShaderMaterial;
  private readonly steady: THREE.ShaderMaterial;
  private readonly down: THREE.ShaderMaterial;
  private readonly up: THREE.ShaderMaterial;
  private readonly final: THREE.ShaderMaterial;
  private readonly meter: THREE.ShaderMaterial;
  private eyes: THREE.WebGLRenderTarget[] = [];
  private readonly prevViewProj = new THREE.Matrix4();
  private readonly viewProj = new THREE.Matrix4();
  private readonly renderer: THREE.WebGLRenderer;
  private frame = 0;
  options: PostOptions;
  /** Skip blur and blending for one frame after the camera jumps. */
  cut = true;
  /** Half the size of the box in which everything moves along with the player's vehicle, m. */
  readonly box = new THREE.Vector3(1.35, 1.6, 2.6);

  constructor(renderer: THREE.WebGLRenderer, options: PostOptions) {
    this.renderer = renderer;
    this.options = options;
    const make = (name: string, fragmentShader: string, uniforms: Record<string, { value: unknown }>, extra: Partial<THREE.ShaderMaterialParameters> = {}) =>
      new THREE.ShaderMaterial({ name, vertexShader: VERT, fragmentShader, uniforms, depthTest: false, depthWrite: false, toneMapped: false, ...extra });
    const lens = () => ({ uInvProj: { value: new THREE.Matrix4() }, tDepth: { value: null }, uNear: { value: 0.1 }, uFar: { value: 1 } });
    const moving = {
      uInvProj: { value: new THREE.Matrix4() },
      uInvView: { value: new THREE.Matrix4() },
      uViewProj: { value: this.viewProj },
      uPrevViewProj: { value: this.prevViewProj },
      uCarInv: { value: new THREE.Matrix4() },
      uCarPrev: { value: new THREE.Matrix4() },
      uCarHalf: { value: this.box },
    };

    this.ao = make(
      'ao',
      /* glsl */ `varying vec2 vUv; ${DEPTH} uniform vec2 uTexel; uniform float uScale, uFrame;
      float h(vec2 p){ return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
      void main(){
        vec3 p = viewPos(vUv);
        if (-p.z > 220.0) { gl_FragColor = vec4(1.0, -p.z, 0.0, 1.0); return; }
        vec3 r = viewPos(vUv + vec2(uTexel.x, 0.0)), l = viewPos(vUv - vec2(uTexel.x, 0.0));
        vec3 t = viewPos(vUv + vec2(0.0, uTexel.y)), b = viewPos(vUv - vec2(0.0, uTexel.y));
        vec3 dx = abs(r.z - p.z) < abs(p.z - l.z) ? r - p : p - l;
        vec3 dy = abs(t.z - p.z) < abs(p.z - b.z) ? t - p : p - b;
        vec3 n = normalize(cross(dx, dy));
        float R = clamp(-p.z * 0.1, 0.6, 3.2);
        float px = min(R * uScale / -p.z, 0.24);
        float a0 = h(gl_FragCoord.xy + uFrame * 5.588) * 6.2831853, sum = 0.0;
        for (int i = 0; i < 16; i++) {
          float k = (float(i) + 0.5) / 16.0;
          float a = a0 + k * 6.2831853 * 5.0;
          vec2 o = vec2(cos(a), sin(a)) * px * k;
          vec3 q = viewPos(vUv + o * vec2(uTexel.x / uTexel.y, 1.0)) - p;
          float d2 = dot(q, q), nd = dot(q, n) - 0.0015 * -p.z - 0.012;
          float f = max(R * R - d2, 0.0) / (R * R);
          sum += f * f * max(nd / (sqrt(d2) + 0.02), 0.0);
        }
        gl_FragColor = vec4(clamp(1.0 - sum * 3.6 / 16.0, 0.0, 1.0), -p.z, 0.0, 1.0);
      }`,
      { ...lens(), uTexel: { value: new THREE.Vector2() }, uScale: { value: 1 }, uFrame: shared.uFrame },
    );
    this.blur = make(
      'ao-blur',
      /* glsl */ `varying vec2 vUv; uniform sampler2D tMap; uniform vec2 uStep;
      void main(){ vec2 c = texture2D(tMap, vUv).rg; float s = c.r, w = 1.0;
        for (int i = -3; i <= 3; i++) { if (i == 0) continue;
          vec2 q = texture2D(tMap, vUv + uStep * float(i)).rg;
          float k = exp(-float(i * i) * 0.12) * max(0.0, 1.0 - abs(q.g - c.g) / (0.04 * c.g + 0.06));
          s += q.r * k; w += k; }
        gl_FragColor = vec4(s / w, c.g, 0.0, 1.0); }`,
      { tMap: { value: null }, uStep: { value: new THREE.Vector2() } },
    );
    // Contact shadows (only on light from the sky, never on sunlight) and haze. Alpha keeps the distance.
    this.compose = make(
      'compose',
      /* glsl */ `varying vec2 vUv; ${DEPTH} ${SKY}
      uniform sampler2D tScene, tAo; uniform float uAo, uNight; uniform mat4 uInvView; uniform vec3 uSunDir, uCam;
      void main(){
        float z = viewZ(vUv); bool sky = -z > uFar * 0.9;
        vec4 s = textureLod(tScene, vUv, 0.0);
        vec3 col = s.rgb;
        if (!sky) {
          if (uAo > 0.0) { float ao = texture2D(tAo, vUv).r; col *= mix(1.0, ao, uAo * clamp(s.a, 0.0, 1.0)); }
          vec4 vp = uInvProj * vec4(vUv * 2.0 - 1.0, 0.0, 1.0);
          vec3 w = (uInvView * vec4(vp.xyz / vp.z * z, 1.0)).xyz - uCam;
          float d = length(w); vec3 dir = w / d;
          // Thin in the street, thicker with distance, glowing towards the sun.
          float hgt = exp(-max(uCam.y + w.y, 0.0) * 0.006);
          float f = 1.0 - exp(-pow(d * 0.00105, 1.2) * hgt);
          float sd = max(dot(dir, uSunDir), 0.0);
          vec3 air = skyAt(normalize(vec3(dir.x, 0.1, dir.z)), 5.0);
          vec3 day = mix(vec3(0.46, 0.62, 0.84), air, 0.55) * 0.95 + vec3(1.0, 0.82, 0.58) * (0.35 * pow(sd, 6.0) + 0.8 * pow(sd, 48.0));
          col = mix(col, mix(day, vec3(0.03, 0.026, 0.028), uNight), clamp(f, 0.0, 0.92));
        }
        gl_FragColor = vec4(max(col, vec3(0.0)), -z);
      }`,
      { ...lens(), uInvView: moving.uInvView, uInvProj: moving.uInvProj, tScene: { value: null }, tAo: { value: null }, uAo: { value: 1 }, uNight: shared.uNight, uSunDir: shared.uSunDir, uCam: { value: new THREE.Vector3() }, tSky: shared.tSky },
    );
    this.steady = make(
      'steady',
      /* glsl */ `varying vec2 vUv; uniform sampler2D tNow, tOld; uniform vec2 uRes; uniform float uKeep; ${MOTION}
      vec3 squash(vec3 c){ return c / (1.0 + max(c.r, max(c.g, c.b))); }
      vec3 open_(vec3 c){ return c / max(1.0 - max(c.r, max(c.g, c.b)), 0.002); }
      vec3 toY(vec3 c){ return vec3(dot(c, vec3(0.25, 0.5, 0.25)), dot(c, vec3(0.5, 0.0, -0.5)), dot(c, vec3(-0.25, 0.5, -0.25))); }
      vec3 fromY(vec3 c){ return vec3(c.x + c.y - c.z, c.x + c.z, c.x - c.y - c.z); }
      void main(){
        vec2 px = 1.0 / uRes, at = vUv; vec4 c = textureLod(tNow, vUv, 0.0);
        vec3 now = toY(squash(c.rgb)), m = now, m2 = now * now; float near = c.a;
        for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
          if (x == 0 && y == 0) continue;
          vec2 u = vUv + vec2(float(x), float(y)) * px; vec4 s = textureLod(tNow, u, 0.0);
          vec3 q = toY(squash(s.rgb)); m += q; m2 += q * q;
          if (s.a < near) { near = s.a; at = u; }
        }
        m /= 9.0; vec3 dev = sqrt(max(m2 / 9.0 - m * m, 0.0));
        float far; vec2 go = motion(at, near, far), old = vUv - go;
        float k = uKeep;
        if (far <= 0.0 || any(greaterThan(abs(old - 0.5), vec2(0.5)))) k = 0.0;
        // Something nearer stood here before and has moved on.
        if (textureLod(tOld, old, 0.0).a < far * 0.93 - 0.3) k *= 0.55;
        // Sharp reading of the last picture (Catmull-Rom in five looks).
        vec2 sp = old * uRes, t1 = floor(sp - 0.5) + 0.5, f = sp - t1;
        vec2 w0 = f * (-0.5 + f * (1.0 - 0.5 * f)), w1 = 1.0 + f * f * (-2.5 + 1.5 * f), w2 = f * (0.5 + f * (2.0 - 1.5 * f)), w3 = f * f * (-0.5 + 0.5 * f);
        vec2 w12 = w1 + w2, t0 = (t1 - 1.0) * px, t3 = (t1 + 2.0) * px, t12 = (t1 + w2 / w12) * px;
        vec4 h = textureLod(tOld, vec2(t12.x, t0.y), 0.0) * w12.x * w0.y + textureLod(tOld, vec2(t0.x, t12.y), 0.0) * w0.x * w12.y
          + textureLod(tOld, t12, 0.0) * w12.x * w12.y + textureLod(tOld, vec2(t3.x, t12.y), 0.0) * w3.x * w12.y + textureLod(tOld, vec2(t12.x, t3.y), 0.0) * w12.x * w3.y;
        float sum = w12.x * w0.y + w0.x * w12.y + w12.x * w12.y + w3.x * w12.y + w12.x * w3.y;
        vec3 was = toY(squash(max(h.rgb / sum, 0.0)));
        // The old picture may only differ from this one as much as its surroundings do.
        float moving = clamp(length(go * uRes) * 0.12, 0.0, 1.0);
        vec3 e = dev * mix(1.35, 0.9, moving) + 0.0015, d = was - m; vec3 r = abs(d) / e; float over = max(r.x, max(r.y, r.z));
        if (over > 1.0) was = m + d / over;
        gl_FragColor = vec4(open_(clamp(fromY(mix(now, was, k * mix(1.0, 0.93, moving))), 0.0, 0.998)), c.a);
      }`,
      { ...moving, tNow: { value: null }, tOld: { value: null }, uRes: { value: new THREE.Vector2() }, uKeep: { value: 0 } },
    );
    this.down = make(
      'bloom-down',
      /* glsl */ `varying vec2 vUv; uniform sampler2D tMap; uniform vec2 uTexel; uniform float uFirst;
      vec3 s(vec2 o){ vec3 c = min(texture2D(tMap, vUv + o * uTexel).rgb, vec3(60.0)); return uFirst > 0.5 ? c / (1.0 + max(c.r, max(c.g, c.b))) : c; }
      void main(){
        vec3 c = s(vec2(0.0)) * 0.125;
        c += (s(vec2(-1,-1)) + s(vec2(1,-1)) + s(vec2(-1,1)) + s(vec2(1,1))) * 0.125;
        c += (s(vec2(-2,0)) + s(vec2(2,0)) + s(vec2(0,-2)) + s(vec2(0,2))) * 0.0625;
        c += (s(vec2(-2,-2)) + s(vec2(2,-2)) + s(vec2(-2,2)) + s(vec2(2,2))) * 0.03125;
        if (uFirst > 0.5) c = c / max(1.0 - max(c.r, max(c.g, c.b)), 0.02);
        gl_FragColor = vec4(c, 1.0); }`,
      { tMap: { value: null }, uTexel: { value: new THREE.Vector2() }, uFirst: { value: 0 } },
    );
    this.up = make(
      'bloom-up',
      /* glsl */ `varying vec2 vUv; uniform sampler2D tMap; uniform vec2 uTexel;
      vec3 s(float x, float y){ return texture2D(tMap, vUv + vec2(x, y) * uTexel).rgb; }
      void main(){ vec3 c = s(0.,0.)*4. + (s(-1.,0.)+s(1.,0.)+s(0.,-1.)+s(0.,1.))*2. + s(-1.,-1.)+s(1.,-1.)+s(-1.,1.)+s(1.,1.);
        gl_FragColor = vec4(c / 16.0, 1.0); }`,
      { tMap: { value: null }, uTexel: { value: new THREE.Vector2() } },
      { blending: THREE.AdditiveBlending, transparent: true },
    );
    // The camera's exposure: opens up in the shade and closes down in the sun, like an eye.
    this.meter = make(
      'meter',
      /* glsl */ `varying vec2 vUv; uniform sampler2D tMap, tLast; uniform float uRate, uNight;
      void main(){ float s = 0.0, w = 0.0;
        for (int y = 0; y < 8; y++) for (int x = 0; x < 12; x++) {
          vec2 u = (vec2(float(x), float(y)) + 0.5) / vec2(12.0, 8.0);
          float k = (u.y > 0.66 ? 0.25 : 1.0) * (1.0 - 0.6 * abs(u.x - 0.5));
          s += log(max(dot(texture2D(tMap, u).rgb, vec3(0.25, 0.6, 0.15)), 0.004)) * k; w += k; }
        float want = mix(clamp(0.335 / exp(s / w), 0.72, 3.4), clamp(0.085 / exp(s / w), 0.62, 1.15), uNight);
        float last = texture2D(tLast, vec2(0.5)).r;
        gl_FragColor = vec4(last > 0.0 ? mix(last, want, uRate) : want, 0.0, 0.0, 1.0); }`,
      { tMap: { value: null }, tLast: { value: null }, uRate: { value: 1 }, uNight: shared.uNight },
    );
    this.eyes = [0, 1].map(() => new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false }));
    this.final = make(
      'final',
      /* glsl */ `varying vec2 vUv; ${NOISE} ${MOTION}
      uniform sampler2D tPicture, tBloom, tWide, tEye; uniform vec2 uRes; uniform float uBlur, uTime, uBloom, uNight;
      vec3 agx(vec3 c){
        const mat3 a = mat3(0.842479062253094,0.0423282422610123,0.0423756549057051,0.0784335999999992,0.878468636469772,0.0784336,0.0792237451477643,0.0791661274605434,0.879142973793104);
        c = a * c; c = clamp((log2(max(c, 1e-10)) + 12.47393) / (4.026069 + 12.47393), 0.0, 1.0);
        vec3 x2 = c * c, x4 = x2 * x2;
        return 15.5 * x4 * x2 - 40.14 * x4 * c + 31.96 * x4 - 6.868 * x2 * c + 0.4298 * x2 + 0.1191 * c - 0.00232;
      }
      vec3 agxOut(vec3 c){
        const mat3 b = mat3(1.19687900512017,-0.0528968517574562,-0.0529716355144438,-0.0980208811401368,1.15190312990417,-0.0980434501171241,-0.0990297440797205,-0.0989611768448433,1.15107367264116);
        return b * c;
      }
      void main(){
        vec4 c0 = textureLod(tPicture, vUv, 0.0); vec3 col = c0.rgb; float len = 0.0;
        if (uBlur > 0.0) {
          float was; vec2 go = motion(vUv, c0.a, was) * uBlur;
          len = length(go * uRes);
          go *= min(1.0, 0.035 * uRes.x / max(len, 1e-3));
          if (was > 0.0 && len >= 1.0) {
            float j = ign(gl_FragCoord.xy) - 0.5;
            vec3 s = vec3(0.0); float n = 0.0;
            for (int i = 0; i < 9; i++) {
              vec4 q = textureLod(tPicture, vUv - go * ((float(i) + j + 0.5) / 9.0 - 0.5), 0.0);
              // Things nearer than this point (the car) must not smear over it.
              float k = q.a < c0.a * 0.6 - 0.5 ? 0.02 : 1.0;
              s += min(q.rgb, vec3(30.0)) * k; n += k;
            }
            col = s / n;
          }
        }
        // Blending frames softens a little; this brings the edges back.
        vec2 px = 1.0 / uRes;
        vec3 near = (textureLod(tPicture, vUv + vec2(px.x, 0.0), 0.0).rgb + textureLod(tPicture, vUv - vec2(px.x, 0.0), 0.0).rgb + textureLod(tPicture, vUv + vec2(0.0, px.y), 0.0).rgb + textureLod(tPicture, vUv - vec2(0.0, px.y), 0.0).rgb) * 0.25;
        vec3 edge = (c0.rgb - near) / (0.25 + max(c0.rgb, near));
        col *= 1.0 + clamp(edge * 0.42, -0.16, 0.2) * smoothstep(3.0, 0.5, len);

        col = mix(col, texture2D(tBloom, vUv).rgb, uBloom);
        float eye = texture2D(tEye, vec2(0.5)).r;
        col *= eye;
        // Like an eye, see a little more in dark parts of the view and a little less glare in bright ones.
        float around = dot(texture2D(tWide, vUv).rgb, vec3(0.25, 0.6, 0.15)) * 0.5 * eye, own = dot(col, vec3(0.25, 0.6, 0.15));
        col *= pow(clamp(sqrt((around + 0.01) * (own + 0.01)) / 0.36, 0.12, 4.0), mix(-0.24, -0.08, uNight));
        col = agx(col);
        // Grade: a little more punch and colour than the neutral curve gives.
        float l = dot(col, vec3(0.2126, 0.7152, 0.0722));
        col = mix(vec3(l), col, mix(1.2, 1.1, uNight));
        col = pow(max((col - 0.03) / 0.97, 0.0), vec3(1.37)) * 1.15;
        col = agxOut(col);
        vec2 q = vUv - 0.5;
        col *= 1.0 - 0.3 * pow(dot(q, q) * 1.7, 1.5);
        col += (hash21(gl_FragCoord.xy + fract(uTime) * 71.0) - 0.5) * 0.014;
        gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
      }`,
      { ...moving, tPicture: { value: null }, tBloom: { value: null }, tWide: { value: null }, tEye: { value: null }, uRes: { value: new THREE.Vector2() }, uBlur: { value: 0.5 }, uBloom: { value: 0.05 }, uTime: shared.uTime, uNight: shared.uNight },
    );
    this.setSize(1, 1);
  }

  get materials(): readonly THREE.ShaderMaterial[] {
    return [this.ao, this.blur, this.compose, this.steady, this.down, this.up, this.meter];
  }
  get last(): THREE.ShaderMaterial {
    return this.final;
  }

  setSize(w: number, h: number): void {
    for (const t of [this.scene, this.aoA, this.aoB, this.whole, ...this.history, ...this.mips]) t?.dispose();
    this.scene?.depthTexture?.dispose();
    const half = { type: THREE.HalfFloatType, depthBuffer: false } as const;
    const depthTexture = new THREE.DepthTexture(w, h, THREE.UnsignedIntType);
    this.scene = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, samples: this.options.samples, depthTexture });
    const hw = Math.max(1, w >> 1);
    const hh = Math.max(1, h >> 1);
    this.aoA = new THREE.WebGLRenderTarget(hw, hh, half);
    this.aoB = new THREE.WebGLRenderTarget(hw, hh, half);
    this.whole = new THREE.WebGLRenderTarget(w, h, half);
    this.history = [0, 1].map(() => new THREE.WebGLRenderTarget(this.options.steady ? w : 1, this.options.steady ? h : 1, half));
    this.mips = Array.from({ length: 6 }, (_, i) => new THREE.WebGLRenderTarget(Math.max(1, w >> (i + 1)), Math.max(1, h >> (i + 1)), half));
    this.cut = true;
  }

  private pass(m: THREE.ShaderMaterial, target: THREE.WebGLRenderTarget | null): void {
    this.quad.material = m;
    this.renderer.setRenderTarget(target);
    this.quad.render(this.renderer);
  }

  render(scene: THREE.Scene, camera: THREE.PerspectiveCamera, dt: number, car: Moving): void {
    const r = this.renderer;
    const { width: w, height: h } = this.scene;
    this.viewProj.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    if (this.cut) this.prevViewProj.copy(this.viewProj);
    // Each picture is shifted by part of a pixel; blended together they show finer detail.
    this.frame = (this.frame + 1) % 16;
    shared.uFrame.value = this.options.steady ? this.frame : 0;
    shared.uGrain.value = this.options.steady ? 1 : 0;
    if (this.options.steady) {
      const e = camera.projectionMatrix.elements;
      e[8] = e[8]! + ((halton(this.frame + 1, 2) - 0.5) * 2) / w;
      e[9] = e[9]! + ((halton(this.frame + 1, 3) - 0.5) * 2) / h;
      camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
    }
    r.setRenderTarget(this.scene);
    r.render(scene, camera);
    r.autoClear = false;
    const set = (m: THREE.ShaderMaterial, o: Record<string, unknown>): void => {
      for (const [k, v] of Object.entries(o)) (m.uniforms[k] as { value: unknown }).value = v;
    };
    const size = (m: THREE.ShaderMaterial, name: string, x: number, y: number): void => void (m.uniforms[name]!.value as THREE.Vector2).set(x, y);
    const lens = { tDepth: this.scene.depthTexture, uInvProj: camera.projectionMatrixInverse, uNear: camera.near, uFar: camera.far };
    if (this.options.ao) {
      set(this.ao, { ...lens, uScale: camera.projectionMatrix.elements[5]! * 0.5 });
      size(this.ao, 'uTexel', 1 / this.aoA.width, 1 / this.aoA.height);
      this.pass(this.ao, this.aoA);
      set(this.blur, { tMap: this.aoA.texture });
      size(this.blur, 'uStep', 1 / this.aoA.width, 0);
      this.pass(this.blur, this.aoB);
      set(this.blur, { tMap: this.aoB.texture });
      size(this.blur, 'uStep', 0, 1 / this.aoA.height);
      this.pass(this.blur, this.aoA);
    }
    set(this.compose, { ...lens, uInvView: camera.matrixWorld, tScene: this.scene.texture, tAo: this.aoA.texture, uAo: this.options.ao ? 1 : 0, uCam: camera.position });
    this.pass(this.compose, this.whole);

    const inverse = this.steady.uniforms['uCarInv']!.value as THREE.Matrix4;
    inverse.copy(car.now).invert();
    (this.steady.uniforms['uCarPrev']!.value as THREE.Matrix4).copy(this.cut ? car.now : car.before);
    let picture = this.whole;
    if (this.options.steady) {
      const [old, now] = this.history as [THREE.WebGLRenderTarget, THREE.WebGLRenderTarget];
      set(this.steady, { tNow: this.whole.texture, tOld: old.texture, uKeep: this.cut ? 0 : 0.92, uInvProj: camera.projectionMatrixInverse, uInvView: camera.matrixWorld });
      size(this.steady, 'uRes', w, h);
      this.pass(this.steady, now);
      this.history.reverse();
      picture = now;
    }
    let src = picture;
    this.mips.forEach((m, i) => {
      set(this.down, { tMap: src.texture, uFirst: i === 0 ? 1 : 0 });
      size(this.down, 'uTexel', 1 / src.width, 1 / src.height);
      this.pass(this.down, m);
      src = m;
    });
    const [last, eye] = this.eyes as [THREE.WebGLRenderTarget, THREE.WebGLRenderTarget];
    set(this.meter, { tMap: this.mips[5]!.texture, tLast: last.texture, uRate: this.cut ? 1 : 1 - Math.exp(-dt * 1.7) });
    this.pass(this.meter, eye);
    this.eyes.reverse();
    for (let i = this.mips.length - 1; i > 0; i--) {
      const m = this.mips[i]!;
      set(this.up, { tMap: m.texture });
      size(this.up, 'uTexel', 1 / m.width, 1 / m.height);
      this.pass(this.up, this.mips[i - 1]!);
    }
    // The blur matches a shutter open for a fixed time, so it looks the same at any frame rate.
    const shutter = this.options.motionBlur && !this.cut ? Math.min(1, 0.0075 / Math.max(dt, 0.004)) : 0;
    set(this.final, { tPicture: picture.texture, tBloom: this.mips[0]!.texture, tWide: this.mips[4]!.texture, tEye: eye.texture, uBlur: shutter, uBloom: 0.022 + 0.028 * shared.uNight.value, uInvProj: camera.projectionMatrixInverse, uInvView: camera.matrixWorld });
    size(this.final, 'uRes', w, h);
    this.pass(this.final, null);
    r.autoClear = true;
    this.prevViewProj.copy(this.viewProj);
    this.cut = false;
  }
}

function halton(i: number, base: number): number {
  let [f, r] = [1, 0];
  for (let n = i; n > 0; n = Math.floor(n / base)) {
    f /= base;
    r += f * (n % base);
  }
  return r;
}
