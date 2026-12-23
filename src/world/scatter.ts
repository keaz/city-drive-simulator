import * as THREE from 'three';

/** Layer for things too small to notice in the car's reflections. */
export const SMALL = 1;

export interface Placement {
  x: number;
  y: number;
  z: number;
  yaw: number;
  scale?: number;
  color?: THREE.Color;
}

/** Copies one model to many places, grouped by area so parts out of view are skipped. */
export function scatter(
  geometry: THREE.BufferGeometry,
  material: THREE.Material,
  places: readonly Placement[],
  options: { cast?: boolean; receive?: boolean; small?: boolean } = {},
): THREE.Group {
  const group = new THREE.Group();
  const cell = options.small ? 420 : 190;
  const cells = new Map<string, Placement[]>();
  for (const p of places) {
    const k = `${String(Math.floor(p.x / cell))},${String(Math.floor(p.z / cell))}`;
    const list = cells.get(k);
    if (list) list.push(p);
    else cells.set(k, [p]);
  }
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  for (const list of cells.values()) {
    const mesh = new THREE.InstancedMesh(geometry, material, list.length);
    list.forEach((p, i) => {
      const s = p.scale ?? 1;
      mesh.setMatrixAt(i, m.compose(new THREE.Vector3(p.x, p.y, p.z), q.setFromAxisAngle(up, p.yaw), new THREE.Vector3(s, s, s)));
      if (p.color) mesh.setColorAt(i, p.color);
    });
    mesh.castShadow = options.cast ?? true;
    mesh.receiveShadow = options.receive ?? true;
    if (options.small) mesh.layers.set(SMALL);
    mesh.computeBoundingSphere();
    group.add(mesh);
  }
  return group;
}
