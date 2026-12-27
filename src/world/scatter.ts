import * as THREE from 'three';
import { SMALL } from '../core/layers.ts';

export interface Placement {
  x: number;
  y: number;
  z: number;
  yaw: number;
  scale?: number;
  color?: THREE.Color;
}

/**
 * Copies one model to many places, grouped by area so parts out of view are skipped.
 * `small` things cast near shadows only; `reach` is how far away they are still drawn, m.
 */
export function scatter(
  geometry: THREE.BufferGeometry,
  material: THREE.Material,
  places: readonly Placement[],
  options: { cast?: boolean; small?: boolean; cell?: number; reach?: number } = {},
): THREE.Group {
  const group = new THREE.Group();
  const cell = options.cell ?? (options.small ? 110 : 190);
  const reach = options.reach ?? (options.small ? 160 : 0);
  const cells = new Map<string, Placement[]>();
  for (const p of places) {
    const k = `${String(Math.floor(p.x / cell))},${String(Math.floor(p.z / cell))}`;
    const list = cells.get(k);
    if (list) list.push(p);
    else cells.set(k, [p]);
  }
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const at = new THREE.Vector3();
  const size = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  for (const list of cells.values()) {
    const mesh = new THREE.InstancedMesh(geometry, material, list.length);
    list.forEach((p, i) => {
      const s = p.scale ?? 1;
      mesh.setMatrixAt(i, m.compose(at.set(p.x, p.y, p.z), q.setFromAxisAngle(up, p.yaw), size.set(s, s, s)));
      if (p.color) mesh.setColorAt(i, p.color);
    });
    mesh.castShadow = options.cast ?? true;
    if (options.small) mesh.layers.set(SMALL);
    mesh.computeBoundingSphere();
    if (reach) mesh.userData['reach'] = reach;
    group.add(mesh);
  }
  return group;
}

/** Shows only what is within its reach. */
export class Reach {
  private readonly list: { mesh: THREE.Mesh; x: number; z: number; r: number }[] = [];

  constructor(root: THREE.Object3D) {
    this.add(root);
  }
  add(root: THREE.Object3D): void {
    root.traverse((o) => {
      if (!(o instanceof THREE.Mesh) || !o.userData['reach']) return;
      const { center, radius } = (o instanceof THREE.InstancedMesh ? o : (o.geometry as THREE.BufferGeometry)).boundingSphere!;
      this.list.push({ mesh: o, x: center.x, z: center.z, r: radius + (o.userData['reach'] as number) });
    });
  }
  update(x: number, z: number): void {
    for (const m of this.list) m.mesh.visible = (m.x - x) ** 2 + (m.z - z) ** 2 < m.r * m.r;
  }
}
