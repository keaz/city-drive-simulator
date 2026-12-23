import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { FIELD, NOISE, PROBE, shared, SKY } from './light.ts';
import { plain } from './lit.ts';
import { SUN } from './sky.ts';

// Light that reaches streets and walls by way of the sky and other walls. The graphics card works it
// out once, from maps of the city seen from above, in a few thousandths of a second:
//   height   colour and height of what stands where (red is negative where there are shops)
//   lit      the height above which the sun shines there
//   lamp     street lamps on the ground, and tree crowns
//   probes   open sky, and light from walls and streets, at 8 heights over a grid

export interface Lights {
  x: number;
  z: number;
  r: number;
  k: number;
}

/** What the builders of the city note down for the maps. */
export class Plan {
  readonly tops = { pos: [] as number[], col: [] as number[], idx: [] as number[] };
  readonly lamps: Lights[] = [];
  readonly crowns: { x: number; z: number; r: number }[] = [];

  /** An outline (building, pavement, lawn) with its height and the mean colour of its sides. */
  top(points: readonly (readonly [number, number])[], y: number, color: readonly [number, number, number], shops = false): void {
    const { pos, col, idx } = this.tops;
    const base = pos.length / 3;
    for (const [x, z] of points) {
      pos.push(x, y, z);
      col.push(shops ? -color[0] : color[0], color[1], color[2]);
    }
    for (let i = 1; i < points.length - 1; i++) idx.push(base, base + i, base + i + 1);
  }
}

const QUAD = 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';
const flat = { depthTest: false, depthWrite: false } as const;

export class Bake {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly height: THREE.WebGLRenderTarget;
  private readonly lamp: THREE.WebGLRenderTarget;
  private readonly lit: THREE.WebGLRenderTarget[];
  private readonly probes: THREE.WebGLRenderTarget[];
  private readonly quad = new FullScreenQuad();
  private readonly climb: THREE.ShaderMaterial;
  private readonly gather: THREE.ShaderMaterial;

  /** `rect` is x0, z0, width, depth of the city in metres. */
  constructor(renderer: THREE.WebGLRenderer, plan: Plan, rect: readonly [number, number, number, number], grid: number) {
    this.renderer = renderer;
    const S = 1024;
    const [x0, z0, w, d] = rect;
    shared.uMap.value.set(x0, z0, 1 / w, 1 / d);
    shared.uProbeN.value = grid;
    const near = { depthBuffer: false, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter } as const;
    this.height = new THREE.WebGLRenderTarget(S, S, { ...near, type: THREE.HalfFloatType, depthBuffer: true });
    this.lamp = new THREE.WebGLRenderTarget(S * 2, S * 2, { type: THREE.HalfFloatType, depthBuffer: false });
    this.lit = [0, 1].map(() => new THREE.WebGLRenderTarget(S, S, { type: THREE.HalfFloatType, format: THREE.RedFormat, depthBuffer: false }));
    this.probes = [0, 1].map(() => new THREE.WebGLRenderTarget(grid * 4, grid * 2, { count: 3, type: THREE.HalfFloatType, depthBuffer: false }));

    this.climb = plain(
      'bake-lit',
      QUAD,
      /* glsl */ `varying vec2 vUv; uniform sampler2D tFrom; uniform vec2 uGo; uniform float uDrop, uFirst;
      void main(){ vec4 a = textureLod(tFrom, vUv, 0.0), b = textureLod(tFrom, vUv + uGo, 0.0);
        gl_FragColor = vec4(uFirst > 0.5 ? b.a - uDrop : max(a.r, b.r - uDrop), 0.0, 0.0, 1.0); }`,
      { ...flat, uniforms: { tFrom: { value: null }, uGo: { value: new THREE.Vector2() }, uDrop: { value: 0 }, uFirst: { value: 1 } } },
    );
    this.gather = plain(
      'bake-probes',
      'void main(){ gl_Position = vec4(position.xy, 0.0, 1.0); }',
      /* glsl */ `
      layout(location = 0) out vec4 o0; layout(location = 1) out vec4 o1; layout(location = 2) out vec4 o2;
      uniform float uFirst, uNight;
      ${NOISE}${SKY}${FIELD}
      const int RAYS = 72;
      void main(){
        vec2 px = floor(gl_FragCoord.xy), tile = floor(px / uProbeN), u = (px - tile * uProbeN + 0.5) / uProbeN;
        float y = ${PROBE.low.toFixed(2)} + ${PROBE.step.toFixed(2)} * (pow(${PROBE.grow.toFixed(2)}, tile.x + tile.y * 4.0) - 1.0);
        vec3 p = vec3(uMap.x + u.x / uMap.z, y, uMap.y + u.y / uMap.w);
        o0 = o1 = o2 = vec4(0.0);
        // Inside a building there is no light. Pavements and lawns lie a little higher than the road, but are open.
        if (textureLod(tHeight, u, 0.0).a > max(y - 0.3, 1.0)) return;
        vec4 sky = vec4(0.0); vec3 sum = vec3(0.0), from = vec3(0.0); float all = 1e-4;
        for (int i = 0; i < RAYS; i++) {
          float z = 1.0 - (2.0 * float(i) + 1.0) / float(RAYS), s = sqrt(1.0 - z * z), a = float(i) * 2.39996323;
          vec3 d = vec3(s * cos(a), z, s * sin(a)), q = p;
          float t = 0.9, st = 1.4; int what = 0; vec4 h = vec4(0.2, 0.2, 0.2, 0.0);
          for (int k = 0; k < 24; k++) {
            q = p + d * t;
            if (q.y <= 0.0) { what = 2; break; }
            vec2 w = mapUv(q.xz);
            if (q.y > 260.0 || max(abs(w.x - 0.5), abs(w.y - 0.5)) > 0.499) break;
            h = textureLod(tHeight, w, 0.0);
            if (q.y < h.a) { what = 1; break; }
            t += st; st *= 1.17;
          }
          if (what == 0 && d.y > 0.0) { sky += vec4(1.0, d * 3.0); continue; }
          vec3 n = vec3(0.0, 1.0, 0.0), light = vec3(0.0); float crown = 0.0;
          if (what == 1) {
            float side = textureLod(tHeight, mapUv(q.xz - vec2(sign(d.x) * max(st * 0.6, 1.8), 0.0)), 0.0).a;
            n = side < q.y ? vec3(-sign(d.x), 0.0, 0.0) : vec3(0.0, 0.0, -sign(d.z));
            // Lamps behind the windows, and brighter ones in the shops.
            light = vec3(1.0, 0.78, 0.52) * uNight * 0.05;
            if (h.r < 0.0 && q.y < 3.8) light = vec3(1.0, 0.84, 0.62) * mix(0.03, 1.1 * step(0.25, hash21(floor(q.xz / 9.0))), uNight);
          } else {
            q = p + d * (p.y / max(-d.y, 1e-3));
            h = textureLod(tHeight, mapUv(q.xz), 0.0);
            if (h.a > 1.0) h.rgb = vec3(0.16);
            vec4 low = textureLod(tLamp, mapUv(q.xz), 0.0);
            crown = low.a;
            light = abs(h.rgb) * low.rgb * uNight * 1.5;
          }
          vec3 o = q + n * 2.2;
          float open = smoothstep(-1.5, 1.5, o.y - sunHeight(o.xz)) * (1.0 - 0.7 * crown);
          vec3 e = uSunCol * max(dot(n, uSunDir), 0.0) * open / 3.14159265;
          e += uFirst > 0.5 ? skyOn(n) * (what == 2 ? 0.45 : 0.3) : ambientOn(ambientAt(o), n);
          light += abs(h.rgb) * e * (1.0 - 0.35 * crown);
          float l = dot(light, vec3(0.25, 0.6, 0.15));
          sum += light; from += d * l * 3.0; all += l;
        }
        o0 = sky / float(RAYS); o1 = vec4(sum / float(RAYS), 1.0); o2 = vec4(from / all, 1.0);
      }`,
      {
        ...flat,
        glslVersion: THREE.GLSL3,
        uniforms: {
          uFirst: { value: 1 }, tSky: shared.tSky, uSkyOn: shared.uSkyOn, tHeight: shared.tHeight, tLit: shared.tLit, tLamp: shared.tLamp, uMap: shared.uMap,
          tP0: { value: null }, tP1: { value: null }, tP2: { value: null }, uProbeN: shared.uProbeN, uSunDir: shared.uSunDir, uSunCol: shared.uSunCol,
        },
      },
    );
    this.maps(plan);
  }

  get materials(): readonly THREE.Material[] {
    return [this.climb, this.gather];
  }

  private pass(m: THREE.ShaderMaterial, to: THREE.WebGLRenderTarget): void {
    this.quad.material = m;
    this.renderer.setRenderTarget(to);
    this.quad.render(this.renderer);
  }

  /** Draws the city from above, then finds out how high the shadow of every place reaches. */
  private maps(plan: Plan): void {
    const r = this.renderer;
    const camera = new THREE.Camera();
    const draw = (g: THREE.BufferGeometry, m: THREE.Material, to: THREE.WebGLRenderTarget): void => {
      const scene = new THREE.Scene();
      const mesh = g instanceof THREE.InstancedBufferGeometry ? new THREE.Mesh(g, m) : new THREE.Mesh(g, m);
      mesh.frustumCulled = false;
      scene.add(mesh);
      r.setRenderTarget(to);
      r.render(scene, camera);
      g.dispose();
      m.dispose();
    };
    r.setClearColor(0x000000, 0);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(plan.tops.pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(plan.tops.col, 3));
    g.setIndex(plan.tops.idx);
    // Asphalt where nothing else is.
    r.setClearColor(new THREE.Color(0.085, 0.085, 0.09), 0);
    draw(
      g,
      plain(
        'map-height',
        'attribute vec3 color; varying vec4 vC; uniform vec4 uMap; void main(){ vC = vec4(color, position.y); vec2 u = (position.xz - uMap.xy) * uMap.zw; gl_Position = vec4(u * 2.0 - 1.0, -position.y / 500.0, 1.0); }',
        'varying vec4 vC; void main(){ gl_FragColor = vC; }',
        { side: THREE.DoubleSide, uniforms: { uMap: shared.uMap } },
      ),
      this.height,
    );
    r.setClearColor(0x000000, 0);
    shared.tHeight.value = this.height.texture;

    const spots = (list: readonly number[][], name: string, fragment: string, extra: THREE.ShaderMaterialParameters): void => {
      const q = new THREE.InstancedBufferGeometry();
      q.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
      q.setIndex([0, 1, 2, 0, 2, 3]);
      q.setAttribute('aSpot', new THREE.InstancedBufferAttribute(new Float32Array(list.flat()), 4));
      q.instanceCount = list.length;
      draw(
        q,
        plain(
          name,
          'attribute vec4 aSpot; varying vec2 vP; varying float vK; uniform vec4 uMap; void main(){ vP = position.xy; vK = aSpot.w; vec2 u = (aSpot.xy + position.xy * aSpot.z - uMap.xy) * uMap.zw; gl_Position = vec4(u * 2.0 - 1.0, 0.0, 1.0); }',
          `varying vec2 vP; varying float vK; void main(){ float t = length(vP); if (t > 1.0) discard; ${fragment} }`,
          { ...flat, side: THREE.DoubleSide, transparent: true, blending: THREE.CustomBlending, uniforms: { uMap: shared.uMap }, ...extra },
        ),
        this.lamp,
      );
    };
    spots(plan.lamps.map((l) => [l.x, l.z, l.r, l.k]), 'map-lamps', 'gl_FragColor = vec4(vec3(0.804, 0.596, 0.361) * 1.15 * pow(1.0 / (1.0 + 3.2 * t * t), 2.1) * (1.0 - t * t) * vK, 0.0);', {
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneFactor,
    });
    r.autoClear = false;
    spots(plan.crowns.map((c) => [c.x, c.z, c.r, 0.85]), 'map-crowns', 'gl_FragColor = vec4(0.0, 0.0, 0.0, vK * smoothstep(1.0, 0.5, t));', {
      blendSrc: THREE.ZeroFactor,
      blendDst: THREE.OneFactor,
      blendSrcAlpha: THREE.OneFactor,
      blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
    });
    r.autoClear = true;
    shared.tLamp.value = this.lamp.texture;

    // Doubling steps towards the sun: after 9 of them every shadow of the city has been found.
    const flatLen = Math.hypot(SUN.x, SUN.z);
    const u = this.climb.uniforms as Record<'tFrom' | 'uGo' | 'uDrop' | 'uFirst', { value: unknown }>;
    const map = shared.uMap.value;
    const texel = 1 / map.z / this.height.width;
    let from: THREE.Texture = this.height.texture;
    for (let i = 0; i < 9; i++) {
      const metres = texel * (i === 0 ? 1 : 2 ** (i - 1));
      (u.uGo.value as THREE.Vector2).set((SUN.x / flatLen) * metres * map.z, (SUN.z / flatLen) * metres * map.w);
      u.uDrop.value = (metres * SUN.y) / flatLen;
      u.uFirst.value = i === 0 ? 1 : 0;
      u.tFrom.value = from;
      const to = this.lit[i % 2]!;
      this.pass(this.climb, to);
      from = to.texture;
    }
    shared.tLit.value = from;
    r.setRenderTarget(null);
  }

  /** Works out the light between the buildings for the sky and lamps as they are now. */
  light(bounces = 2): void {
    const u = this.gather.uniforms;
    let from = this.probes[1]!;
    for (let i = 0; i < bounces; i++) {
      const to = this.probes[i % 2]!;
      u['uFirst']!.value = i === 0 ? 1 : 0;
      u['tP0']!.value = i === 0 ? null : from.textures[0];
      u['tP1']!.value = i === 0 ? null : from.textures[1];
      u['tP2']!.value = i === 0 ? null : from.textures[2];
      this.pass(this.gather, to);
      from = to;
    }
    shared.tP0.value = from.textures[0]!;
    shared.tP1.value = from.textures[1]!;
    shared.tP2.value = from.textures[2]!;
    this.renderer.setRenderTarget(null);
  }
}
