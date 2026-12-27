import * as THREE from 'three';
import { Plan } from '../core/bake.ts';
import { picture } from '../core/pictures.ts';
import { buildBuildings } from './buildings.ts';
import { ColliderMap } from './colliders.ts';
import { buildStreet, type Street } from './furniture.ts';
import { buildMountains } from './far.ts';
import { loadGround } from './ground.ts';
import { Grass } from './grass.ts';
import { buildLayout, type CityLayout } from './layout.ts';
import type { Piece } from './lanes.ts';
import { layOut, type Lot } from './lots.ts';
import { Outer } from './outer.ts';
import { buildOutskirts, groundPicture } from './outskirts.ts';
import { buildRoads, groundMaterials, type Photo } from './roads.ts';
import { shared } from '../core/light.ts';
import type { ShopSpot } from './shops.ts';
import { Props } from './props.ts';
import { loadSurfaces } from './surfaces.ts';

export interface City {
  layout: CityLayout;
  /** Everything outside the centre. */
  outer: Outer;
  group: THREE.Group;
  colliders: ColliderMap;
  beacons: THREE.Vector3[];
  street: Street;
  /** Grass and flowers on the land round the car. */
  grass: Grass;
  /** Fences, signs and bales that break. */
  props: Props;
  /** Every street of the city, those of the centre first. */
  pieces: readonly Piece[];
  shops: readonly ShopSpot[];
  /** Shops outside the centre. */
  farShops: readonly ShopSpot[];
  /** Houses outside the centre. */
  lots: readonly Lot[];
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
  const photos = loadSurfaces(Math.min(8, anisotropy));
  const ground = { land: loadGround(Math.min(4, anisotropy)), asphalt: photo('asphalt_02', THREE.MirroredRepeatWrapping), paving: photo('concrete_pavement'), grass: photo('leafy_grass'), photos };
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
  const mat = groundMaterials(ground);
  await pause();
  const outer = new Outer(layout);
  shared.tGround.value = groundPicture(outer);
  await pause();
  const things = layOut(outer);
  await pause();
  group.add(buildRoads(layout, mat, colliders, plan, outer.open));
  await pause();
  const b = await buildBuildings(layout, wall, rooms, photos, colliders, plan, pause, outer.open);
  group.add(b.group);
  await pause();
  const out = await buildOutskirts(outer, things, mat, ground, wall, rooms, photos, colliders, plan, pause);
  group.add(out.group);
  await pause();
  const street = await buildStreet(layout, colliders, plan, leaves, b.shops, pause, things, out.group);
  group.add(street.group);
  group.traverse((o) => {
    o.updateMatrixWorld();
    o.matrixAutoUpdate = false;
  });
  group.add(buildMountains(ground.land));
  const grass = new Grass(outer, colliders, leaves);
  group.add(grass.group);
  const props = new Props(outer, colliders, things.lots);
  group.add(props.group);
  const pad = 110;
  const { x0, x1, z0, z1 } = layout.bounds;
  return { layout, outer, group, colliders, beacons: [...b.beacons, ...out.beacons], street, grass, props, pieces: [...street.pieces, ...outer.pieces], shops: b.shops, farShops: out.shops, lots: things.lots, plan, area: [x0 - pad, z0 - pad, x1 - x0 + pad * 2, z1 - z0 + pad * 2] };
}
