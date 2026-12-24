import type * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';

const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);

/** Loads a model from `public/assets`. */
export async function loadModel(file: string): Promise<THREE.Group> {
  return (await loader.loadAsync(`${import.meta.env.BASE_URL}assets/${file}`)).scene;
}
