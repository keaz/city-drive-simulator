import * as THREE from 'three';
import { DecalGeometry } from 'three/addons/geometries/DecalGeometry.js';
import { lit } from '../core/lit.ts';

/** Shown on the back of the car. */
const NAME = 'Thejan';

/** Area the letters are drawn in, in metres on the sports car and in pixels. */
const WIDTH = 1.04;
const HEIGHT = 0.325;
const W = 1024;
const H = 320;
/** The letters are this many thin copies, one just above the other, which gives them thickness. */
const LAYERS = 6;
const LAYER = 0.0014;

/** The name in raised metal letters that follow the curve of the bodywork. */
export class NameBadge {
  readonly mesh: THREE.Mesh;
  private readonly material: THREE.ShaderMaterial;

  /** `at` is the middle of the name, on or near the surface of `panel`, which faces backwards. `size` 1 is as on the sports car. */
  constructor(panel: THREE.Mesh, at: THREE.Vector3, mirror: { value: THREE.Texture }, size = 1) {
    const { cover, slope } = drawLetters(NAME);
    this.material = lit({
      key: 'badge',
      mirror: 'cube',
      rough: 0.26,
      uniforms: { tCube: mirror, tMask: { value: cover }, tSlope: { value: slope } },
      vertexPars: 'varying vec2 vAt;',
      vertexMain: 'vAt = uv;',
      fragmentPars: 'varying vec2 vAt; uniform sampler2D tMask, tSlope;',
      surface: /* glsl */ `
        if (texture2D(tMask, vAt).r < 0.5) discard;
        vec3 n = texture2D(tSlope, vAt).xyz * 2.0 - 1.0, T = normalize(cross(vec3(0.0, 1.0, 0.0), G));
        N = normalize(T * n.x + cross(G, T) * n.y + G * n.z);`,
    });
    this.mesh = new THREE.Mesh(fit(panel, at, size), this.material);
  }

  /** Bright metal on dark paint, dark metal on light paint. */
  setPaint(paint: THREE.Color): void {
    const light = 0.21 * paint.r + 0.72 * paint.g + 0.07 * paint.b > 0.4;
    (this.material.uniforms['uColor']!.value as THREE.Color).setHex(light ? 0x1b1d20 : 0xf3f4f5);
    (this.material.uniforms['uMake']!.value as THREE.Vector3).y = light ? 0.5 : 0.7;
  }
}

/** Cuts the outside of the panel to the size of the name and stacks copies of it. */
function fit(panel: THREE.Mesh, at: THREE.Vector3, size: number): THREE.BufferGeometry {
  const skin = new DecalGeometry(panel, at, new THREE.Euler(0, Math.PI, 0), new THREE.Vector3(WIDTH * size, HEIGHT * size, 0.24));
  const from = { p: skin.getAttribute('position'), n: skin.getAttribute('normal'), uv: skin.getAttribute('uv') };
  const pos: number[] = [];
  const nor: number[] = [];
  const uv: number[] = [];
  for (let layer = 0; layer < LAYERS; layer++) {
    const lift = 0.001 + layer * LAYER;
    for (let i = 0; i < from.p.count; i += 3) {
      if (from.n.getZ(i) + from.n.getZ(i + 1) + from.n.getZ(i + 2) > -1) continue; // inner side of the panel
      for (let k = i; k < i + 3; k++) {
        const n = [from.n.getX(k), from.n.getY(k), from.n.getZ(k)] as const;
        pos.push(from.p.getX(k) + n[0] * lift, from.p.getY(k) + n[1] * lift, from.p.getZ(k) + n[2] * lift);
        nor.push(...n);
        uv.push(from.uv.getX(k), from.uv.getY(k));
      }
    }
  }
  skin.dispose();
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  return g;
}

/** Two pictures of the name: where the letters are, and how their rounded edges slope. */
function drawLetters(text: string): { cover: THREE.Texture; slope: THREE.Texture } {
  const sheet = (): [HTMLCanvasElement, CanvasRenderingContext2D] => {
    const c = document.createElement('canvas');
    c.width = W;
    c.height = H;
    return [c, c.getContext('2d', { willReadFrequently: true })!];
  };
  const [cover, g] = sheet();
  const em = 214;
  const gap = em * 0.09;
  g.fillStyle = '#000';
  g.fillRect(0, 0, W, H);
  g.fillStyle = '#fff';
  g.font = `700 ${String(em)}px "Avenir Next", "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif`;
  g.textBaseline = 'alphabetic';
  const widths = [...text].map((ch) => g.measureText(ch).width);
  const total = widths.reduce((a, b) => a + b, 0) + gap * (text.length - 1);
  const wide = Math.min(1.14, (W * 0.95) / total); // slightly wide letters; a long name is squeezed to fit
  g.translate((W - total * wide) / 2, H / 2 + em * 0.33);
  g.scale(wide, 1);
  let x = 0;
  [...text].forEach((ch, i) => {
    g.fillText(ch, x, 0);
    x += widths[i]! + gap;
  });

  const shape = g.getImageData(0, 0, W, H).data;
  let height = Float32Array.from({ length: W * H }, (_, i) => shape[i * 4]! / 255);
  for (let i = 0; i < 3; i++) height = soften(height, 3);
  const [slope, s] = sheet();
  const out = s.createImageData(W, H);
  const n = new THREE.Vector3();
  for (let y = 1; y < H - 1; y++)
    for (let c = 1; c < W - 1; c++) {
      const i = y * W + c;
      n.set((height[i - 1]! - height[i + 1]!) * 4, (height[i + W]! - height[i - W]!) * 4, 1).normalize();
      out.data.set([n.x * 127 + 128, n.y * 127 + 128, n.z * 127 + 128, 255], i * 4);
    }
  s.putImageData(out, 0, 0);
  const texture = (c: HTMLCanvasElement): THREE.Texture => {
    const t = new THREE.CanvasTexture(c);
    t.anisotropy = 8;
    return t;
  };
  return { cover: texture(cover), slope: texture(slope) };
}

/** Averages every pixel with its neighbours up to `r` away. */
function soften(from: Float32Array, r: number): Float32Array<ArrayBuffer> {
  const pass = (src: Float32Array, step: number): Float32Array<ArrayBuffer> => {
    const to = new Float32Array(src.length);
    for (let i = r * step; i < src.length - r * step; i++) {
      let sum = 0;
      for (let k = -r; k <= r; k++) sum += src[i + k * step]!;
      to[i] = sum / (2 * r + 1);
    }
    return to;
  };
  return pass(pass(from, 1), W);
}
