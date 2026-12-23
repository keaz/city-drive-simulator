import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { NOISE, shared } from './materials.ts';

// Everything done to the picture after the 3D scene is drawn: soft contact shadows, haze, glow
// round bright things, motion blur and the final film-like colours.

export interface PostOptions {
  samples: number;
  ao: boolean;
  motionBlur: boolean;
}

const VERT = 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';
const DEPTH = /* glsl */ `
uniform sampler2D tDepth; uniform mat4 uInvProj; uniform float uNear, uFar;
float viewZ(vec2 uv){ float d = textureLod(tDepth, uv, 0.0).r; return (uNear * uFar) / ((uFar - uNear) * d - uFar); }
vec3 viewPos(vec2 uv){ float z = viewZ(uv); vec4 p = uInvProj * vec4(uv * 2.0 - 1.0, 0.0, 1.0); return p.xyz / p.z * z; }
`;

export class Post {
  private readonly quad = new FullScreenQuad();
  private scene!: THREE.WebGLRenderTarget;
  private aoA!: THREE.WebGLRenderTarget;
  private aoB!: THREE.WebGLRenderTarget;
  private mips: THREE.WebGLRenderTarget[] = [];
  private readonly ao: THREE.ShaderMaterial;
  private readonly blur: THREE.ShaderMaterial;
  private readonly down: THREE.ShaderMaterial;
  private readonly up: THREE.ShaderMaterial;
  private readonly final: THREE.ShaderMaterial;
  private readonly meter: THREE.ShaderMaterial;
  private eyes: THREE.WebGLRenderTarget[] = [];
  private readonly prevViewProj = new THREE.Matrix4();
  private readonly viewProj = new THREE.Matrix4();
  private readonly renderer: THREE.WebGLRenderer;
  options: PostOptions;
  /** Skip motion blur for one frame after the camera jumps. */
  cut = true;

  constructor(renderer: THREE.WebGLRenderer, options: PostOptions) {
    this.renderer = renderer;
    this.options = options;
    const make = (fragmentShader: string, uniforms: Record<string, { value: unknown }>, extra: Partial<THREE.ShaderMaterialParameters> = {}) =>
      new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader, uniforms, depthTest: false, depthWrite: false, toneMapped: false, ...extra });
    const depth = () => ({ tDepth: { value: null }, uInvProj: { value: new THREE.Matrix4() }, uNear: { value: 0.1 }, uFar: { value: 1 } });

    this.ao = make(
      /* glsl */ `varying vec2 vUv; ${DEPTH} uniform vec2 uTexel; uniform float uScale;
      float h(vec2 p){ return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
      void main(){
        vec3 p = viewPos(vUv);
        if (-p.z > 160.0) { gl_FragColor = vec4(1.0, -p.z, 0.0, 1.0); return; }
        vec3 r = viewPos(vUv + vec2(uTexel.x, 0.0)), l = viewPos(vUv - vec2(uTexel.x, 0.0));
        vec3 t = viewPos(vUv + vec2(0.0, uTexel.y)), b = viewPos(vUv - vec2(0.0, uTexel.y));
        vec3 dx = abs(r.z - p.z) < abs(p.z - l.z) ? r - p : p - l;
        vec3 dy = abs(t.z - p.z) < abs(p.z - b.z) ? t - p : p - b;
        vec3 n = normalize(cross(dx, dy));
        float R = clamp(-p.z * 0.09, 0.55, 2.6);
        float px = min(R * uScale / -p.z, 0.22);
        float a0 = h(gl_FragCoord.xy) * 6.2831853, sum = 0.0;
        for (int i = 0; i < 14; i++) {
          float k = (float(i) + 0.5) / 14.0;
          float a = a0 + k * 6.2831853 * 5.0;
          vec2 o = vec2(cos(a), sin(a)) * px * k;
          vec3 q = viewPos(vUv + o * vec2(uTexel.x / uTexel.y, 1.0)) - p;
          float d2 = dot(q, q), nd = dot(q, n) - 0.012 * -p.z * 0.12 - 0.012;
          float f = max(R * R - d2, 0.0) / (R * R);
          sum += f * f * max(nd / (sqrt(d2) + 0.02), 0.0);
        }
        gl_FragColor = vec4(clamp(1.0 - sum * 2.6 / 14.0 * 1.35, 0.0, 1.0), -p.z, 0.0, 1.0);
      }`,
      { ...depth(), uTexel: { value: new THREE.Vector2() }, uScale: { value: 1 } },
    );
    this.blur = make(
      /* glsl */ `varying vec2 vUv; uniform sampler2D tMap; uniform vec2 uStep;
      void main(){ vec2 c = texture2D(tMap, vUv).rg; float s = c.r, w = 1.0;
        for (int i = -3; i <= 3; i++) { if (i == 0) continue;
          vec2 q = texture2D(tMap, vUv + uStep * float(i)).rg;
          float k = exp(-float(i * i) * 0.12) * max(0.0, 1.0 - abs(q.g - c.g) / (0.04 * c.g + 0.06));
          s += q.r * k; w += k; }
        gl_FragColor = vec4(s / w, c.g, 0.0, 1.0); }`,
      { tMap: { value: null }, uStep: { value: new THREE.Vector2() } },
    );
    this.down = make(
      /* glsl */ `varying vec2 vUv; uniform sampler2D tMap; uniform vec2 uTexel; uniform float uFirst;
      vec3 s(vec2 o){ vec3 c = min(texture2D(tMap, vUv + o * uTexel).rgb, vec3(40.0)); return uFirst > 0.5 ? c / (1.0 + max(c.r, max(c.g, c.b))) : c; }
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
      /* glsl */ `varying vec2 vUv; uniform sampler2D tMap; uniform vec2 uTexel;
      vec3 s(float x, float y){ return texture2D(tMap, vUv + vec2(x, y) * uTexel).rgb; }
      void main(){ vec3 c = s(0.,0.)*4. + (s(-1.,0.)+s(1.,0.)+s(0.,-1.)+s(0.,1.))*2. + s(-1.,-1.)+s(1.,-1.)+s(-1.,1.)+s(1.,1.);
        gl_FragColor = vec4(c / 16.0, 1.0); }`,
      { tMap: { value: null }, uTexel: { value: new THREE.Vector2() } },
      { blending: THREE.AdditiveBlending, transparent: true },
    );
    // The camera's exposure: opens up in the shade and closes down in the sun, like an eye.
    this.meter = make(
      /* glsl */ `varying vec2 vUv; uniform sampler2D tMap, tLast; uniform float uRate, uNight;
      void main(){ float s = 0.0, w = 0.0;
        for (int y = 0; y < 8; y++) for (int x = 0; x < 12; x++) {
          vec2 u = (vec2(float(x), float(y)) + 0.5) / vec2(12.0, 8.0);
          float k = (u.y > 0.66 ? 0.25 : 1.0) * (1.0 - 0.6 * abs(u.x - 0.5));
          s += log(max(dot(texture2D(tMap, u).rgb, vec3(0.25, 0.6, 0.15)), 0.004)) * k; w += k; }
        float want = mix(clamp(0.33 / exp(s / w), 0.72, 2.3), clamp(0.16 / exp(s / w), 1.0, 1.7), uNight);
        float last = texture2D(tLast, vec2(0.5)).r;
        gl_FragColor = vec4(last > 0.0 ? mix(last, want, uRate) : want, 0.0, 0.0, 1.0); }`,
      { tMap: { value: null }, tLast: { value: null }, uRate: { value: 1 }, uNight: shared.uNight },
    );
    this.eyes = [0, 1].map(() => new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false }));
    this.final = make(
      /* glsl */ `varying vec2 vUv; ${DEPTH} ${NOISE}
      uniform sampler2D tScene, tAo, tBloom, tEye; uniform vec2 uRes; uniform float uAo, uBlur, uTime, uNight, uExposure, uBloom;
      uniform mat4 uInvView, uPrevViewProj, uCarInv, uCarPrev; uniform vec3 uSun, uCam, uCarHalf;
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
        float z = viewZ(vUv); bool sky = -z > uFar * 0.9;
        vec4 vp = uInvProj * vec4(vUv * 2.0 - 1.0, 0.0, 1.0);
        vec3 v = vp.xyz / vp.z * z;
        vec3 w = (uInvView * vec4(v, 1.0)).xyz;
        vec3 dir = normalize(w - uCam);
        vec3 col;
        if (uBlur > 0.0) {
          vec3 cl = (uCarInv * vec4(w, 1.0)).xyz;
          // The car moves with the camera; the road below it does not.
          vec3 was = all(lessThan(abs(cl), uCarHalf)) && cl.y > 0.06 ? (uCarPrev * vec4(cl, 1.0)).xyz : w;
          vec4 pc = uPrevViewProj * vec4(was, 1.0);
          vec2 vel = (vUv - (pc.xy / pc.w * 0.5 + 0.5)) * uBlur;
          float len = length(vel * uRes);
          vel *= min(1.0, 0.035 * uRes.x / max(len, 1e-3));
          if (pc.w <= 0.0 || len < 1.0) col = texture2D(tScene, vUv).rgb;
          else {
            float j = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5;
            vec3 s = vec3(0.0); float n = 0.0;
            for (int i = 0; i < 9; i++) {
              vec2 u = vUv - vel * ((float(i) + j + 0.5) / 9.0 - 0.5);
              // Things nearer than this point (the car) must not smear over it.
              float zi = viewZ(u); float k = -zi < -z * 0.6 - 0.5 ? 0.02 : 1.0;
              s += min(texture2D(tScene, u).rgb, vec3(30.0)) * k; n += k;
            }
            col = s / n;
          }
        } else col = texture2D(tScene, vUv).rgb;

        if (uAo > 0.0 && !sky) {
          float ao = texture2D(tAo, vUv).r;
          float lum = dot(col, vec3(0.3, 0.6, 0.1));
          col *= mix(1.0, ao, uAo * (1.0 - 0.45 * smoothstep(0.35, 1.6, lum)));
        }

        // Haze: thin in the street, thicker with distance, glowing towards the sun.
        if (!sky) {
          float d = -z / max(dot(dir, (uInvView * vec4(0.0, 0.0, -1.0, 0.0)).xyz), 0.1);
          float hgt = exp(-max(w.y, 0.0) * 0.006);
          float f = 1.0 - exp(-pow(d * 0.00105, 1.2) * hgt);
          float sd = max(dot(dir, uSun), 0.0);
          vec3 day = vec3(0.5, 0.64, 0.83) * 0.95 + vec3(1.0, 0.82, 0.58) * (0.45 * pow(sd, 6.0) + 0.9 * pow(sd, 48.0));
          vec3 night = vec3(0.03, 0.026, 0.028);
          col = mix(col, mix(day, night, uNight), clamp(f, 0.0, 0.92));
        }
        vec3 bloom = texture2D(tBloom, vUv).rgb;
        col = mix(col, bloom, uBloom);
        col *= uExposure * texture2D(tEye, vec2(0.5)).r;

        col = agx(col);
        // Grade: a little more punch and colour than the neutral curve gives.
        float l = dot(col, vec3(0.2126, 0.7152, 0.0722));
        col = mix(vec3(l), col, 1.34);
        col = pow(max((col - 0.035) / 0.965, 0.0), vec3(1.42)) * 1.17;
        col = agxOut(col);
        vec2 q = vUv - 0.5;
        col *= 1.0 - 0.3 * pow(dot(q, q) * 1.7, 1.5);
        col += (hash21(gl_FragCoord.xy + fract(uTime) * 71.0) - 0.5) * 0.016;
        gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
      }`,
      {
        ...depth(),
        tScene: { value: null },
        tAo: { value: null },
        tBloom: { value: null },
        tEye: { value: null },
        uRes: { value: new THREE.Vector2() },
        uAo: { value: 0.9 },
        uBlur: { value: 0.5 },
        uBloom: { value: 0.05 },
        uTime: shared.uTime,
        uNight: shared.uNight,
        uExposure: { value: 1 },
        uInvView: { value: new THREE.Matrix4() },
        uPrevViewProj: { value: this.prevViewProj },
        uCarInv: { value: new THREE.Matrix4() },
        uCarPrev: { value: new THREE.Matrix4() },
        uCarHalf: { value: new THREE.Vector3(1.35, 1.6, 2.6) },
        uSun: { value: new THREE.Vector3(0, 1, 0) },
        uCam: { value: new THREE.Vector3() },
      },
    );
    this.setSize(1, 1);
  }

  setSize(w: number, h: number): void {
    for (const t of [this.scene, this.aoA, this.aoB, ...this.mips]) t?.dispose();
    this.scene?.depthTexture?.dispose();
    const half = { type: THREE.HalfFloatType, depthBuffer: false } as const;
    const depthTexture = new THREE.DepthTexture(w, h, THREE.UnsignedIntType);
    this.scene = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, samples: this.options.samples, depthTexture });
    const hw = Math.max(1, w >> 1);
    const hh = Math.max(1, h >> 1);
    this.aoA = new THREE.WebGLRenderTarget(hw, hh, half);
    this.aoB = new THREE.WebGLRenderTarget(hw, hh, half);
    this.mips = Array.from({ length: 6 }, (_, i) => new THREE.WebGLRenderTarget(Math.max(1, w >> (i + 1)), Math.max(1, h >> (i + 1)), half));
  }

  private pass(m: THREE.ShaderMaterial, target: THREE.WebGLRenderTarget | null): void {
    this.quad.material = m;
    this.renderer.setRenderTarget(target);
    this.quad.render(this.renderer);
  }

  render(
    scene: THREE.Scene,
    camera: THREE.PerspectiveCamera,
    dt: number,
    sun: THREE.Vector3,
    exposure: number,
    car?: { now: THREE.Matrix4; before: THREE.Matrix4 },
  ): void {
    const r = this.renderer;
    r.setRenderTarget(this.scene);
    r.render(scene, camera);
    r.autoClear = false;
    const set = (m: THREE.ShaderMaterial, o: Record<string, unknown>): void => {
      for (const [k, v] of Object.entries(o)) (m.uniforms[k] as { value: unknown }).value = v;
    };
    const { width: w, height: h } = this.scene;
    const lens = { tDepth: this.scene.depthTexture, uInvProj: camera.projectionMatrixInverse, uNear: camera.near, uFar: camera.far };
    if (this.options.ao) {
      set(this.ao, { ...lens, uScale: camera.projectionMatrix.elements[5]! * 0.5 });
      (this.ao.uniforms['uTexel']!.value as THREE.Vector2).set(1 / this.aoA.width, 1 / this.aoA.height);
      this.pass(this.ao, this.aoA);
      const st = this.blur.uniforms['uStep']!.value as THREE.Vector2;
      set(this.blur, { tMap: this.aoA.texture });
      st.set(1 / this.aoA.width, 0);
      this.pass(this.blur, this.aoB);
      set(this.blur, { tMap: this.aoB.texture });
      st.set(0, 1 / this.aoA.height);
      this.pass(this.blur, this.aoA);
    }
    let src: THREE.WebGLRenderTarget = this.scene;
    this.mips.forEach((m, i) => {
      set(this.down, { tMap: src.texture, uFirst: i === 0 ? 1 : 0 });
      (this.down.uniforms['uTexel']!.value as THREE.Vector2).set(1 / src.width, 1 / src.height);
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
      (this.up.uniforms['uTexel']!.value as THREE.Vector2).set(1 / m.width, 1 / m.height);
      this.pass(this.up, this.mips[i - 1]!);
    }
    this.viewProj.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    if (this.cut) this.prevViewProj.copy(this.viewProj);
    // The blur matches a shutter open for a fixed time, so it looks the same at any frame rate.
    const shutter = this.options.motionBlur && !this.cut ? Math.min(1, 0.0075 / Math.max(dt, 0.004)) : 0;
    set(this.final, {
      ...lens,
      tScene: this.scene.texture,
      tAo: this.aoA.texture,
      tBloom: this.mips[0]!.texture,
      tEye: eye.texture,
      uAo: this.options.ao ? 0.95 : 0,
      uBlur: shutter,
      uBloom: 0.022 + 0.028 * shared.uNight.value,
      uExposure: exposure,
      uInvView: camera.matrixWorld,
      uSun: sun,
      uCam: camera.position,
    });
    (this.final.uniforms['uRes']!.value as THREE.Vector2).set(w, h);
    if (car) {
      (this.final.uniforms['uCarInv']!.value as THREE.Matrix4).copy(car.now).invert();
      (this.final.uniforms['uCarPrev']!.value as THREE.Matrix4).copy(this.cut ? car.now : car.before);
    }
    this.pass(this.final, null);
    r.autoClear = true;
    this.prevViewProj.copy(this.viewProj);
    this.cut = false;
  }
}
