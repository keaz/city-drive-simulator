import * as THREE from 'three';
import { Plan } from '../core/bake.ts';
import { picture } from '../core/pictures.ts';
import { buildBuildings } from './buildings.ts';
import { ColliderMap } from './colliders.ts';
import { buildStreet, type Street } from './furniture.ts';
import { buildLayout, type CityLayout } from './layout.ts';
import { buildRoads, type Photo } from './roads.ts';
import type { ShopSpot } from './shops.ts';

export interface City {
  layout: CityLayout;
  group: THREE.Group;
  colliders: ColliderMap;
  beacons: THREE.Vector3[];
  street: Street;
  shops: readonly ShopSpot[];
  /** Notes for the light: heights and colours, lamps, tree crowns. */
  plan: Plan;
  /** Area the light is worked out for: x0, z0, width, depth. */
  area: readonly [number, number, number, number];
}

/** `pause` lets the browser draw in between, so the page never freezes. */
export async function buildCity(anisotropy: number, pause: () => Promise<void>): Promise<City> {
  const photo = (name: string, wrap: THREE.Wrapping = THREE.RepeatWrapping): Photo => {
    const c = picture(`${name}_c.webp`, { colour: true, anisotropy, wrap });
    const n = picture(`${name}_n.webp`, { anisotropy, wrap });
    c.wrapT = n.wrapT = THREE.RepeatWrapping;
    return { c, n };
  };
  const ground = { asphalt: photo('asphalt_02', THREE.MirroredRepeatWrapping), paving: photo('concrete_pavement'), grass: photo('leafy_grass') };
  const wall = photo('precast_concrete_wall');
  const rooms = picture('rooms.webp', { colour: true, anisotropy: 1, wrap: THREE.ClampToEdgeWrapping });
  const leaves = {
    c: picture('leaves_c.webp', { colour: true, anisotropy: Math.min(4, anisotropy), wrap: THREE.ClampToEdgeWrapping }),
    n: picture('leaves_n.webp', { wrap: THREE.ClampToEdgeWrapping }),
  };
  const layout = buildLayout();
  const colliders = new ColliderMap();
  const plan = new Plan();
  const group = new THREE.Group();
  group.add(buildRoads(layout, ground, colliders, plan));
  await pause();
  const b = await buildBuildings(layout, wall, rooms, colliders, plan, pause);
  group.add(b.group);
  await pause();
  const street = await buildStreet(layout, colliders, plan, leaves, b.shops, pause);
  group.add(street.group);
  group.traverse((o) => {
    o.updateMatrixWorld();
    o.matrixAutoUpdate = false;
  });
  const pad = 110;
  const { x0, x1, z0, z1 } = layout.bounds;
  return { layout, group, colliders, beacons: b.beacons, street, shops: b.shops, plan, area: [x0 - pad, z0 - pad, x1 - x0 + pad * 2, z1 - z0 + pad * 2] };
}
