import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

/**
 * 城镇用到的模型与光照资产，全部来自 CubeCity（MIT）。
 * 只挑了房子、商店、办公楼和树，避开了它那批几 MB 的工业建筑。
 */
const MODEL_NAMES = [
  'tile-grass',
  'tile-ground',
  'house_level1',
  'house_level2',
  'house_level3',
  'house2_level1',
  'house2_level2',
  'house2_level3',
  'shop_level1',
  'shop_level2',
  'shop_level3',
  'office_level1',
  'office_level2',
  'office_level3',
  'tree_level1',
  'tree_level2',
  'tree_level3',
  'hero_park',
] as const;

export type TownModelName = (typeof MODEL_NAMES)[number];

const BASE = import.meta.env.BASE_URL;

function assetUrl(path: string): string {
  return `${BASE}${path.replace(/^\/+/, '')}`;
}

export interface TownAssets {
  models: Map<TownModelName, THREE.Group>;
  environment: THREE.CubeTexture;
}

function prepare(root: THREE.Group): THREE.Group {
  root.traverse((child) => {
    const mesh = child as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
  });
  return root;
}

/** 预载全部城镇资产；本地文件，几百毫秒内完成。 */
export async function loadTownAssets(): Promise<TownAssets> {
  const loader = new GLTFLoader();
  const [models, environment] = await Promise.all([
    Promise.all(
      MODEL_NAMES.map(async (name) => {
        const gltf = await loader.loadAsync(
          assetUrl(`town/models/${name}.glb`),
        );
        return [name, prepare(gltf.scene)] as const;
      }),
    ),
    new THREE.CubeTextureLoader()
      .setPath(assetUrl('town/env/'))
      .loadAsync(['px.jpg', 'nx.jpg', 'py.jpg', 'ny.jpg', 'pz.jpg', 'nz.jpg']),
  ]);

  environment.colorSpace = THREE.SRGBColorSpace;
  return { models: new Map(models), environment };
}
