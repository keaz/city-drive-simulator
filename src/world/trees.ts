import * as THREE from 'three';
import { enhance } from '../core/materials.ts';
import { Rng } from '../core/rng.ts';
import { GeoBuilder } from './geometry.ts';
import { scatter, type Placement } from './scatter.ts';

/** A small branch full of leaves, painted once and used on every leaf card. */
function leafTexture(anisotropy: number): THREE.CanvasTexture {
  const S = 512;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d')!;
  const rng = new Rng(5);
  g.fillStyle = 'rgba(62,88,30,0)';
  g.fillRect(0, 0, S, S);
  const leaf = (x: number, y: number, a: number, l: number): void => {
    g.save();
    g.translate(x, y);
    g.rotate(a);
    const h = rng.range(74, 98);
    const li = rng.range(23, 40);
    const gr = g.createLinearGradient(0, -l * 0.3, 0, l * 0.3);
    gr.addColorStop(0, `hsl(${String(h)} 46% ${String(li + 6)}%)`);
    gr.addColorStop(1, `hsl(${String(h)} 50% ${String(li - 5)}%)`);
    g.fillStyle = gr;
    g.beginPath();
    g.moveTo(0, 0);
    g.bezierCurveTo(l * 0.25, -l * 0.42, l * 0.75, -l * 0.3, l, 0);
    g.bezierCurveTo(l * 0.75, l * 0.3, l * 0.25, l * 0.42, 0, 0);
    g.fill();
    g.strokeStyle = `hsl(${String(h)} 40% ${String(li + 14)}% / .6)`;
    g.lineWidth = 1.4;
    g.beginPath();
    g.moveTo(0, 0);
    g.lineTo(l * 0.92, 0);
    g.stroke();
    g.restore();
  };
  for (let t = 0; t < 9; t++) {
    const a = (t / 9) * Math.PI * 2 + rng.range(-0.3, 0.3);
    const R = rng.range(150, 215);
    g.strokeStyle = '#4a3b26';
    g.lineWidth = 4;
    g.beginPath();
    g.moveTo(S / 2, S / 2);
    g.lineTo(S / 2 + Math.cos(a) * R, S / 2 + Math.sin(a) * R);
    g.stroke();
    for (let k = 0; k < 15; k++) {
      const d = (0.15 + 0.85 * (k / 14)) * R;
      const side = k % 2 ? 1 : -1;
      leaf(S / 2 + Math.cos(a) * d, S / 2 + Math.sin(a) * d, a + side * rng.range(0.35, 1.25), rng.range(34, 54));
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = anisotropy;
  return t;
}

interface Shape {
  height: number;
  crown: readonly [number, number, number]; // half sizes
  cards: number;
  size: number;
}
const SHAPES: readonly Shape[] = [
  { height: 8.2, crown: [2.6, 2.7, 2.6], cards: 210, size: 1.55 },
  { height: 9.8, crown: [3.3, 3.2, 3.3], cards: 260, size: 1.7 },
  { height: 7.0, crown: [1.9, 2.5, 1.9], cards: 160, size: 1.35 },
];

export function buildTrees(places: readonly Placement[], anisotropy: number): THREE.Group {
  const group = new THREE.Group();
  const leaves = enhance(
    new THREE.MeshStandardMaterial({ map: leafTexture(anisotropy), alphaTest: 0.42, side: THREE.DoubleSide, roughness: 0.62, vertexColors: true, alphaToCoverage: true }),
    {
      key: 'leaves',
      surface: `normal = normalize(vNormal);
        roughnessFactor = 0.85;
        diffuseColor.rgb *= vec3(0.5, 0.57, 0.36);
        totalEmissiveRadiance += diffuseColor.rgb * vec3(0.72, 0.84, 0.18) * 0.42 * (1.0 - uNight);`,
      occlusion: 'vColor.r',
      // Leaves against the sun stay green: little mirror light, and no burning out to white.
      finish: 'outgoingLight -= 0.88 * totalSpecular; outgoingLight /= 1.0 + 3.2 * max(max(outgoingLight.r, outgoingLight.g) - 0.1, 0.0);',
    },
  );
  const bark = enhance(new THREE.MeshStandardMaterial({ color: 0x5b4c3c, roughness: 0.95 }), {
    key: 'bark',
    surface: 'diffuseColor.rgb *= 0.55 + 0.7 * fbm(vec2(vWPos.x * 9.0 + vWPos.z * 9.0, vWPos.y * 2.2));',
    occlusion: '0.7',
  });
  SHAPES.forEach((s, k) => {
    const rng = new Rng(k * 17 + 3);
    const mine = places.filter((_, i) => i % SHAPES.length === k);
    if (mine.length === 0) return;
    const trunk = new GeoBuilder();
    const cy = s.height - s.crown[1];
    const fork = new THREE.Vector3(rng.range(-0.15, 0.15), cy - s.crown[1] * 0.55, rng.range(-0.15, 0.15));
    trunk.tube(0, 0, 0, 0.21, 0.16, 0.4, 9, false);
    trunk.bar(new THREE.Vector3(0, 0.3, 0), fork, 0.15, 9);
    const clumps: THREE.Vector3[] = [];
    for (let i = 0; i < 13; i++) {
      const y = 1 - (i / 12) * 1.75;
      const r = Math.sqrt(Math.max(0, 1 - y * y));
      const a = i * 2.4;
      const p = new THREE.Vector3(Math.cos(a) * r * s.crown[0] * 0.72, cy + y * s.crown[1] * 0.72, Math.sin(a) * r * s.crown[2] * 0.72);
      clumps.push(p);
      if (i % 2 === 0) trunk.bar(fork, p, 0.055, 5);
    }
    const g = new GeoBuilder();
    const c = new THREE.Vector3(0, cy, 0);
    const q = new THREE.Quaternion();
    for (let i = 0; i < s.cards; i++) {
      const cl = clumps[i % clumps.length]!;
      const o = new THREE.Vector3(rng.range(-1, 1), rng.range(-1, 1), rng.range(-1, 1)).multiplyScalar(s.crown[0] * 0.42);
      const p = cl.clone().add(o);
      const d = p.clone().sub(c).divide(new THREE.Vector3(...s.crown));
      const n = p.clone().sub(c).normalize().multiplyScalar(0.8).add(new THREE.Vector3(0, 0.45, 0)).normalize();
      q.setFromEuler(new THREE.Euler(rng.range(-1.1, 1.1), rng.range(0, 6.28), rng.range(0, 6.28)));
      const u = new THREE.Vector3(1, 0, 0).applyQuaternion(q).multiplyScalar(s.size * rng.range(0.4, 0.62));
      const v = new THREE.Vector3(0, 1, 0).applyQuaternion(q).multiplyScalar(s.size * rng.range(0.4, 0.62));
      const depth = THREE.MathUtils.clamp(d.length(), 0, 1);
      const l = 0.32 + 0.5 * depth * depth + 0.22 * THREE.MathUtils.clamp(d.y * 0.5 + 0.5, 0, 1);
      g.color = [l, l, l];
      const put = (a: number, b: number, tu: number, tv: number): number =>
        g.vertex(p.x + u.x * a + v.x * b, p.y + u.y * a + v.y * b, p.z + u.z * a + v.z * b, n.x, n.y, n.z, tu, tv);
      g.quad(put(-1, -1, 0, 0), put(1, -1, 1, 0), put(1, 1, 1, 1), put(-1, 1, 0, 1));
    }
    group.add(scatter(g.build(), leaves, mine));
    group.add(scatter(trunk.build(), bark, mine));
  });
  return group;
}
