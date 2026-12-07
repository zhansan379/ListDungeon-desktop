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

/**
 * 雕像素材：奶蛙家族的第三方模型，只在本地 public/statues 下，
 * 不进仓库也不进安装包。缺文件时返回空 Map，城镇照常显示。
 */
const STATUE_MANIFEST = 'statues/manifest.json';

function prepareStatue(root: THREE.Group): THREE.Group {
  root.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(root);
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());
  // 统一到约一格高，底座落在 y=0，模型之间大小一致。
  const scale = 1.05 / Math.max(size.y, 0.001);

  const wrapper = new THREE.Group();
  root.scale.setScalar(scale);
  root.position.set(-center.x * scale, -box.min.y * scale, -center.z * scale);
  wrapper.add(root);
  wrapper.traverse((child) => {
    const mesh = child as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.castShadow = true;
    mesh.receiveShadow = true;

    const materials = Array.isArray(mesh.material)
      ? mesh.material
      : [mesh.material];
    // 这些素材用了 KHR_materials_unlit，GLTFLoader 给的是 MeshBasicMaterial，
    // 完全不吃场景灯光，夜里也和白天一样亮。换成 Standard 材质才会跟着光变。
    const converted = materials.map((material) => {
      const basic = material as THREE.MeshBasicMaterial;
      if (!basic?.isMeshBasicMaterial) return material;
      return new THREE.MeshStandardMaterial({
        name: basic.name,
        map: basic.map,
        color: basic.color.clone(),
        vertexColors: basic.vertexColors,
        side: basic.side,
        transparent: basic.transparent,
        opacity: basic.opacity,
        alphaTest: basic.alphaTest,
        depthWrite: basic.depthWrite,
        toneMapped: basic.toneMapped,
        roughness: 0.9,
        metalness: 0,
      });
    });
    mesh.material = Array.isArray(mesh.material) ? converted : converted[0]!;

    for (const material of converted) {
      const standard = material as THREE.MeshStandardMaterial;
      if (!standard?.isMeshStandardMaterial) continue;
      // 有的导出没写 metallicFactor，glTF 默认就是 1，模型会发黑。
      // 雕像统一按哑光处理，不用金属反射。
      if (standard.metalness > 0.5) standard.metalness = 0;
      standard.roughness = Math.max(0.8, standard.roughness);

      // 雕像不发光，明暗完全交给场景灯光。
      standard.emissive.set(0x000000);
      standard.emissiveIntensity = 0;

      // 个别模型把贴图烘在 emissiveTexture 里、底色是纯黑（奶蛙就是）。
      // 换回普通颜色贴图，否则白天底座全黑。
      if (!standard.map && standard.emissiveMap) {
        standard.map = standard.emissiveMap;
        standard.map.colorSpace = THREE.SRGBColorSpace;
        standard.emissiveMap = null;
        standard.emissive.set(0x000000);
        standard.color.set(0xffffff);
        standard.needsUpdate = true;
      }
    }
  });
  return wrapper;
}

/** 载入本地雕像包；没有授权素材时静默返回空，不影响城镇。 */
export async function loadTownStatues(): Promise<Map<string, THREE.Group>> {
  try {
    const response = await fetch(assetUrl(STATUE_MANIFEST));
    if (!response.ok) return new Map();
    const data = (await response.json()) as { files?: unknown };
    if (!Array.isArray(data.files)) return new Map();
    const names = data.files
      .filter((file): file is string => typeof file === 'string')
      .map((file) => file.replace(/\.glb$/i, ''));

    const loader = new GLTFLoader();
    const entries = await Promise.all(
      names.map(async (name) => {
        try {
          const gltf = await loader.loadAsync(assetUrl(`statues/${name}.glb`));
          return [name, prepareStatue(gltf.scene)] as const;
        } catch {
          return null;
        }
      }),
    );
    return new Map(
      entries.filter(
        (entry): entry is readonly [string, THREE.Group] => entry !== null,
      ),
    );
  } catch {
    return new Map();
  }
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
