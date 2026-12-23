import * as THREE from 'three';
import { loadTexture } from '../core/materials.ts';
import { buildBuildings } from './buildings.ts';
import { ColliderMap } from './colliders.ts';
import { buildLayout, type CityLayout } from './layout.ts';
import { buildStreet, type Street } from './furniture.ts';
import { buildRoads } from './roads.ts';

export interface City {
  layout: CityLayout;
  group: THREE.Group;
  colliders: ColliderMap;
  beacons: THREE.Vector3[];
  street: Street;
}

export function buildCity(manager: THREE.LoadingManager, anisotropy: number): City {
  const loader = new THREE.TextureLoader(manager);
  const t = (f: string, srgb = false): THREE.Texture => loadTexture(loader, f, srgb, anisotropy);
  const layout = buildLayout();
  const colliders = new ColliderMap();
  const group = new THREE.Group();
  group.add(
    buildRoads(
      layout,
      {
        asphalt: t('asphalt_02_diff.webp', true),
        asphaltN: t('asphalt_02_nor.webp'),
        asphaltR: t('asphalt_02_arm.webp'),
        paving: t('concrete_pavement_diff.webp', true),
        pavingN: t('concrete_pavement_nor.webp'),
        pavingR: t('concrete_pavement_arm.webp'),
        grass: t('leafy_grass_diff.webp', true),
        grassN: t('leafy_grass_nor.webp'),
      },
      colliders,
    ),
  );
  const b = buildBuildings(layout, t('precast_concrete_wall_diff.webp', true), t('precast_concrete_wall_nor.webp'), colliders);
  group.add(b.group);
  const street = buildStreet(layout, colliders, anisotropy);
  group.add(street.group);
  group.traverse((o) => {
    o.updateMatrixWorld();
    o.matrixAutoUpdate = false;
  });
  return { layout, group, colliders, beacons: b.beacons, street };
}
