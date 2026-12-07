import * as THREE from 'three';
import gsap from 'gsap';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import {
  CSS2DObject,
  CSS2DRenderer,
} from 'three/examples/jsm/renderers/CSS2DRenderer.js';
import {
  buildTownRoadBands,
  pickLandmark,
  planTownStatues,
  townTileOffsets,
  type TownLayout,
  type TownRegion,
  type TownStatueName,
} from '@/domain/town';
import { townLightAt, townSunPosition } from '@/domain/townLight';
import {
  loadTownAssets,
  loadTownStatues,
  type TownAssets,
  type TownModelName,
} from './assets';

const FAMILIES = ['house', 'house2', 'shop', 'office'] as const;

const UNLIT_TILE = new THREE.Color(0x9ba29b);
/** 亮草地不再乘贴图，直接给绿色；掌握度越高越鲜。 */
const LIT_LOW = new THREE.Color(0x7fae5a);
const VIVID_TILE = new THREE.Color(0x9ed26f);

const POLAR_ANGLE = THREE.MathUtils.degToRad(54.7356);

/** 雕像夜里补光的暖色，和路灯的灯头一致。 */
const STATUE_WARM = new THREE.Color(0xffc98a);

export interface TownSceneOptions {
  canvas: HTMLCanvasElement;
  labelLayer: HTMLElement;
  container: HTMLElement;
  layout: TownLayout;
  onSelect: (selection: TownSelection | null) => void;
}

export interface TownSelection {
  regionId: string;
  /** null = 整块地；数字 = 某一块内容对应的楼。 */
  blockIndex: number | null;
}

interface PlacedBlock {
  position: THREE.Vector3;
  building: THREE.Group;
}

interface RegionEntry {
  region: TownRegion;
  root: THREE.Group;
  center: THREE.Vector3;
  label: HTMLButtonElement;
  /** 已盖出来的楼：块下标 → 楼与它所在格子。 */
  blocks: Map<number, PlacedBlock>;
}

/**
 * 城镇场景：CubeCity 的正交相机 + 方向光/半球光 + GLB 模型，
 * 去掉它的经济、物理与建造玩法，只保留「一块地 = 一个技能系」的展示。
 */
export class TownScene {
  private readonly canvas: HTMLCanvasElement;
  private readonly container: HTMLElement;
  private readonly layout: TownLayout;
  private readonly regions: TownRegion[];
  private readonly onSelect: (selection: TownSelection | null) => void;

  private renderer!: THREE.WebGLRenderer;
  private labelRenderer!: CSS2DRenderer;
  private scene!: THREE.Scene;
  private camera!: THREE.OrthographicCamera;
  private controls!: OrbitControls;
  private assets!: TownAssets;

  private readonly center = new THREE.Vector3();
  private spanWidth = 8;
  private spanDepth = 8;

  private readonly entries = new Map<string, RegionEntry>();
  private readonly pickRoots: THREE.Object3D[] = [];
  private ring!: THREE.LineSegments;
  private selection: TownSelection | null = null;
  private glowing: THREE.Group | null = null;

  private groundMap: THREE.Texture | null = null;
  private moodTexture: THREE.Texture | null = null;
  private nightFactor = 0;
  private readonly windowMaterials = new Set<THREE.MeshStandardMaterial>();
  private readonly glowingMaterials = new Set<THREE.MeshStandardMaterial>();
  private readonly windowTextures = new Map<string, THREE.Texture>();
  private readonly statues = new Map<string, THREE.Group>();
  private readonly statueMaterials = new Set<THREE.MeshStandardMaterial>();
  private statuePoolMaterial: THREE.MeshBasicMaterial | null = null;

  private raycaster = new THREE.Raycaster();
  private pointer = new THREE.Vector2();
  private pointerDown = { x: 0, y: 0, time: 0 };
  private frame = 0;
  private disposed = false;
  private resizeObserver: ResizeObserver | null = null;
  private readonly onKeyDown = (event: KeyboardEvent) =>
    this.handleKeyDown(event);

  constructor(options: TownSceneOptions) {
    this.canvas = options.canvas;
    this.container = options.container;
    this.layout = options.layout;
    this.regions = options.layout.regions;
    this.onSelect = options.onSelect;
  }

  async mount(): Promise<void> {
    const [assets, statues] = await Promise.all([
      loadTownAssets(),
      loadTownStatues(),
    ]);
    this.assets = assets;
    for (const [name, model] of statues) this.statues.set(name, model);
    if (this.disposed) return;

    this.setupRenderer();
    this.setupScene();
    this.setupCamera();
    this.buildRegions();
    this.setupSelectionRing();
    this.bindEvents();
    this.resize();
    this.updateLighting();
    this.tick();

    if (import.meta.env.DEV) {
      (window as unknown as { __town?: TownScene }).__town = this;
    }
  }

  private setupRenderer(): void {
    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: true,
      alpha: true,
    });
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.setClearColor(0x000000, 0);

    this.labelRenderer = new CSS2DRenderer();
    this.labelRenderer.domElement.style.position = 'absolute';
    this.labelRenderer.domElement.style.inset = '0';
    this.labelRenderer.domElement.style.pointerEvents = 'none';
    this.container.appendChild(this.labelRenderer.domElement);
  }

  private sun!: THREE.DirectionalLight;
  private ambient!: THREE.AmbientLight;
  private hemisphere!: THREE.HemisphereLight;
  private lastLightMinute = -1;
  private hourOverride: number | null = null;
  private lampGlassMaterial: THREE.MeshStandardMaterial | null = null;
  private lampPoolMaterial: THREE.MeshBasicMaterial | null = null;

  private setupScene(): void {
    this.scene = new THREE.Scene();
    this.scene.environment = this.assets.environment;
    this.scene.environmentIntensity = 0.3;

    this.ambient = new THREE.AmbientLight(0xffffff, 0.5);
    this.scene.add(this.ambient);

    this.hemisphere = new THREE.HemisphereLight(0xffffff, 0x579749, 0.7);
    this.hemisphere.position.set(0, 20, 0);
    this.scene.add(this.hemisphere);

    const sun = new THREE.DirectionalLight(0xffffff, 0.8);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.normalBias = 0.05;
    sun.shadow.bias = -0.0004;
    sun.position.set(17, 12, 6.5);
    this.scene.add(sun);
    sun.target.position.copy(this.center);
    this.scene.add(sun.target);
    this.sun = sun;
  }

  /** 光照跟着本地时间走：颜色、强度、太阳方位每分钟同步一次。 */
  private updateLighting(): void {
    const now = this.currentDate();
    const minute = now.getHours() * 60 + now.getMinutes();
    if (minute === this.lastLightMinute) return;
    this.lastLightMinute = minute;

    const state = townLightAt(now);
    this.sun.color.set(state.sunColor);
    this.sun.intensity = state.sunIntensity;
    this.hemisphere.color.set(state.hemiSky);
    this.hemisphere.groundColor.set(state.hemiGround);
    this.hemisphere.intensity = state.hemiIntensity;
    this.ambient.color.set(state.ambientColor);
    this.ambient.intensity = state.ambientIntensity;
    this.scene.environmentIntensity = state.environmentIntensity;

    const night = 1 - state.daylight;
    this.nightFactor = night;
    for (const material of this.windowMaterials) {
      if (this.glowingMaterials.has(material)) continue;
      material.emissive.set(0xffffff);
      material.emissiveIntensity = night * 0.75;
    }
    // 雕像的补光跟着天色走：黄昏偏橙、深夜偏暖，白天完全交给阳光。
    const statueGlow = new THREE.Color(state.sunColor).lerp(STATUE_WARM, night);
    for (const material of this.statueMaterials) {
      material.emissive.copy(statueGlow);
      material.emissiveIntensity = night * 0.24;
    }
    if (this.statuePoolMaterial) {
      this.statuePoolMaterial.opacity = night * 0.6;
    }
    if (this.lampGlassMaterial) {
      this.lampGlassMaterial.emissiveIntensity = night * 1.9;
    }
    if (this.lampPoolMaterial) {
      this.lampPoolMaterial.opacity = night * 0.5;
    }

    const { azimuth, elevation } = townSunPosition(now);
    const span = Math.max(this.spanWidth, this.spanDepth);
    const distance = span * 1.6 + 12;
    const az = THREE.MathUtils.degToRad(azimuth);
    const el = THREE.MathUtils.degToRad(elevation);
    this.sun.position.set(
      Math.cos(el) * Math.cos(az) * distance,
      Math.sin(el) * distance,
      Math.cos(el) * Math.sin(az) * distance,
    );
    this.sun.target.position.set(0, 0, 0);
  }

  private currentDate(): Date {
    const now = new Date();
    if (this.hourOverride !== null) {
      const hour = Math.floor(this.hourOverride);
      const minute = Math.round((this.hourOverride - hour) * 60);
      now.setHours(hour, minute, 0, 0);
    }
    return now;
  }

  /** 调试/预览用：传小时数（如 20.5）固定光照，传 null 回到真实时间。 */
  setHour(hour: number | null): void {
    this.hourOverride = hour;
    this.lastLightMinute = -1;
    this.updateLighting();
  }

  /** 光源位置与阴影范围跟着城镇大小走，否则地图一大边缘就没有影子。 */
  private fitSunLight(): void {
    const span = Math.max(this.spanWidth, this.spanDepth);
    const half = span / 2 + 4;
    this.sun.position.set(span, span * 0.7, span * 0.4);
    this.sun.target.position.copy(this.center);
    this.sun.target.updateMatrixWorld();
    const camera = this.sun.shadow.camera;
    camera.left = -half;
    camera.right = half;
    camera.top = half;
    camera.bottom = -half;
    camera.near = 0.1;
    camera.far = span * 4 + 60;
    camera.updateProjectionMatrix();
  }

  private setupCamera(): void {
    this.camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 400);
    this.camera.position
      .copy(this.center)
      .add(new THREE.Vector3(1, 1, 1).normalize().multiplyScalar(28));
    this.camera.lookAt(this.center);

    this.controls = new OrbitControls(this.camera, this.canvas);
    this.controls.target.copy(this.center);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.12;
    this.controls.enablePan = false;
    this.controls.enableZoom = true;
    this.controls.zoomSpeed = 0.8;
    this.controls.minZoom = 0.6;
    this.controls.maxZoom = 2.6;
    this.controls.minPolarAngle = POLAR_ANGLE;
    this.controls.maxPolarAngle = POLAR_ANGLE;
    this.controls.update();
  }

  private plotPosition(region: TownRegion): THREE.Vector3 {
    return new THREE.Vector3(region.centerX, 0, region.centerZ);
  }

  private buildRegions(): void {
    this.spanWidth = this.layout.width;
    this.spanDepth = this.layout.depth;
    this.buildBase();

    const landmarkId = pickLandmark(this.regions);
    const statuePlan = planTownStatues(this.regions);

    for (const region of this.regions) {
      const root = new THREE.Group();
      const center = this.plotPosition(region);
      root.position.copy(center);
      root.userData.regionId = region.id;
      this.scene.add(root);
      this.pickRoots.push(root);

      this.buildPlot(root, region);
      const offsets = townTileOffsets(region.plotWidth, region.plotDepth);
      const used = new Set<number>();
      const blocks = this.buildBuildings(root, region, offsets, used);
      if (region.id === landmarkId) {
        this.buildLandmark(root, region, offsets, used);
      }
      this.buildTrees(root, region, offsets, used);
      this.buildStatues(
        root,
        region,
        offsets,
        used,
        statuePlan.get(region.id) ?? [],
      );

      const label = this.createLabel(region, center);
      this.entries.set(region.id, { region, root, center, label, blocks });
    }

    this.buildLamps();

    this.center.set(0, 0, 0);
    this.controls.target.copy(this.center);
    this.controls.update();
    this.fitSunLight();
  }

  /** 整张地图共用一块地表：草地 + 直接画进去的街道，路面和地面齐平。 */
  private buildBase(): void {
    const width = Math.max(this.layout.width, 8) + 6;
    const depth = Math.max(this.layout.depth, 8) + 6;
    const scale = 28;
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(depth * scale));
    const context = canvas.getContext('2d');
    const px = (x: number): number => (x + width / 2) * scale;
    const py = (z: number): number => (depth / 2 - z) * scale;

    if (context) {
      context.fillStyle = '#6f8f52';
      context.fillRect(0, 0, canvas.width, canvas.height);

      let seed = 11;
      const random = (): number => {
        seed = (seed * 1103515245 + 12345) >>> 0;
        return seed / 0xffffffff;
      };
      for (let index = 0; index < 2600; index += 1) {
        context.fillStyle =
          random() < 0.5
            ? `rgba(0,0,0,${0.02 + random() * 0.04})`
            : `rgba(255,255,255,${0.02 + random() * 0.04})`;
        context.fillRect(
          random() * canvas.width,
          random() * canvas.height,
          2,
          2,
        );
      }

      const bands = buildTownRoadBands(this.layout);

      // 1. 沥青：所有街道带的并集。
      context.fillStyle = '#4a4e58';
      for (const band of bands) {
        const left = Math.min(band.x1, band.x2);
        const right = Math.max(band.x1, band.x2);
        const top = Math.max(band.z1, band.z2);
        const bottom = Math.min(band.z1, band.z2);
        context.fillRect(
          px(left),
          py(top),
          (right - left) * scale,
          (top - bottom) * scale,
        );
      }

      // 2. 虚线：被另一条路压住的那段跳过，路口里不会穿线。
      const cut = (
        from: number,
        to: number,
        blocks: Array<[number, number]>,
      ): Array<[number, number]> => {
        let pieces: Array<[number, number]> = [[from, to]];
        for (const [a, b] of blocks) {
          const next: Array<[number, number]> = [];
          for (const [start, end] of pieces) {
            if (b <= start || a >= end) {
              next.push([start, end]);
              continue;
            }
            if (a > start) next.push([start, a]);
            if (b < end) next.push([b, end]);
          }
          pieces = next;
        }
        return pieces;
      };

      const horizontal = bands.filter((b) => b.orientation === 'horizontal');
      const vertical = bands.filter((b) => b.orientation === 'vertical');
      context.fillStyle = '#d6d9df';
      for (const band of horizontal) {
        const blocks: Array<[number, number]> = vertical
          .filter((v) => Math.min(band.z2, v.z2) > Math.max(band.z1, v.z1))
          .map((v) => [Math.min(v.x1, v.x2), Math.max(v.x1, v.x2)]);
        const zc = py((band.z1 + band.z2) / 2);
        for (const [from, to] of cut(
          Math.min(band.x1, band.x2),
          Math.max(band.x1, band.x2),
          blocks,
        )) {
          for (let x = px(from) + 6; x < px(to) - 6; x += 0.7 * scale) {
            context.fillRect(x, zc - 1, 0.35 * scale, 2);
          }
        }
      }
      for (const band of vertical) {
        const blocks: Array<[number, number]> = horizontal
          .filter((h) => Math.min(band.z2, h.z2) > Math.max(band.z1, h.z1))
          .map((h) => [Math.min(h.z1, h.z2), Math.max(h.z1, h.z2)]);
        const xc = px((band.x1 + band.x2) / 2);
        for (const [from, to] of cut(
          Math.min(band.z1, band.z2),
          Math.max(band.z1, band.z2),
          blocks,
        )) {
          for (let y = py(to) + 6; y < py(from) - 6; y += 0.7 * scale) {
            context.fillRect(xc - 1, y, 2, 0.35 * scale);
          }
        }
      }

      // 3. 路缘：把路网栅格化，只描「路 → 非路」的边界，路口自然不会有线。
      const cell = 0.125;
      const cols = Math.ceil(width / cell);
      const rowsCount = Math.ceil(depth / cell);
      const mask = new Uint8Array(cols * rowsCount);
      const toCellX = (x: number): number => Math.floor((x + width / 2) / cell);
      const toCellZ = (z: number): number => Math.floor((z + depth / 2) / cell);
      for (const band of bands) {
        const cx0 = Math.max(0, toCellX(Math.min(band.x1, band.x2)));
        const cx1 = Math.min(cols - 1, toCellX(Math.max(band.x1, band.x2)) - 1);
        const cz0 = Math.max(0, toCellZ(Math.min(band.z1, band.z2)));
        const cz1 = Math.min(
          rowsCount - 1,
          toCellZ(Math.max(band.z1, band.z2)) - 1,
        );
        for (let cz = cz0; cz <= cz1; cz += 1) {
          for (let cx = cx0; cx <= cx1; cx += 1) {
            mask[cz * cols + cx] = 1;
          }
        }
      }

      const isRoad = (cx: number, cz: number): boolean =>
        cx >= 0 &&
        cz >= 0 &&
        cx < cols &&
        cz < rowsCount &&
        mask[cz * cols + cx] === 1;

      context.strokeStyle = '#c9ccd2';
      context.lineWidth = 2;
      context.beginPath();
      for (let cz = 0; cz < rowsCount; cz += 1) {
        for (let cx = 0; cx < cols; cx += 1) {
          if (mask[cz * cols + cx] !== 1) continue;
          const x0 = px(-width / 2 + cx * cell);
          const x1 = px(-width / 2 + (cx + 1) * cell);
          const y0 = py(-depth / 2 + (cz + 1) * cell);
          const y1 = py(-depth / 2 + cz * cell);
          if (!isRoad(cx, cz - 1)) {
            context.moveTo(x0, y0);
            context.lineTo(x1, y0);
          }
          if (!isRoad(cx, cz + 1)) {
            context.moveTo(x0, y1);
            context.lineTo(x1, y1);
          }
          if (!isRoad(cx - 1, cz)) {
            context.moveTo(x0, y0);
            context.lineTo(x0, y1);
          }
          if (!isRoad(cx + 1, cz)) {
            context.moveTo(x1, y0);
            context.lineTo(x1, y1);
          }
        }
      }
      context.stroke();
    }

    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = 4;

    // 顶面用显式 UV，保证贴图坐标和世界坐标一一对应。
    const positions = new Float32Array([
      -width / 2,
      0,
      -depth / 2,
      -width / 2,
      0,
      depth / 2,
      width / 2,
      0,
      depth / 2,
      -width / 2,
      0,
      -depth / 2,
      width / 2,
      0,
      depth / 2,
      width / 2,
      0,
      -depth / 2,
    ]);
    const uvs = new Float32Array([0, 0, 0, 1, 1, 1, 0, 0, 1, 1, 1, 0]);
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute(
      'position',
      new THREE.Float32BufferAttribute(positions, 3),
    );
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geometry.computeVertexNormals();

    const top = new THREE.Mesh(
      geometry,
      new THREE.MeshStandardMaterial({
        map: texture,
        roughness: 1,
        metalness: 0,
      }),
    );
    top.position.y = -0.019;
    top.receiveShadow = true;
    this.scene.add(top);

    const body = new THREE.Mesh(
      new THREE.BoxGeometry(width, 0.16, depth),
      new THREE.MeshStandardMaterial({
        color: 0x4f6a3c,
        roughness: 1,
        metalness: 0,
      }),
    );
    body.position.y = -0.1;
    body.receiveShadow = true;
    this.scene.add(body);
  }

  /** 一块地画成一整块草皮：每格的颜色写在顶点色里，贴图保留草纹，格间没有缝。 */
  private buildPlot(root: THREE.Group, region: TownRegion): void {
    const width = region.plotWidth;
    const depth = region.plotDepth;
    const offsets = townTileOffsets(width, depth);
    const litColor = new THREE.Color().lerpColors(
      LIT_LOW,
      VIVID_TILE,
      region.mastery,
    );

    const positions: number[] = [];
    const uvs: number[] = [];
    const colors: number[] = [];
    const push = (x: number, z: number, color: THREE.Color): void => {
      positions.push(x, 0, z);
      uvs.push((x + width / 2) / width, (z + depth / 2) / depth);
      colors.push(color.r, color.g, color.b);
    };

    offsets.forEach((tile, index) => {
      const x0 = tile.x - 0.5;
      const x1 = tile.x + 0.5;
      const z0 = tile.z - 0.5;
      const z1 = tile.z + 0.5;
      const color = index < region.litTiles ? litColor : UNLIT_TILE;
      // 两个三角形，逆时针朝上。
      push(x0, z0, color);
      push(x0, z1, color);
      push(x1, z1, color);
      push(x0, z0, color);
      push(x1, z1, color);
      push(x1, z0, color);
    });

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute(
      'position',
      new THREE.Float32BufferAttribute(positions, 3),
    );
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    geometry.computeVertexNormals();

    const map = this.groundTexture();
    map.repeat.set(width * 2, depth * 2);
    const surface = new THREE.Mesh(
      geometry,
      new THREE.MeshStandardMaterial({
        map,
        vertexColors: true,
        roughness: 0.95,
        metalness: 0,
      }),
    );
    surface.receiveShadow = true;
    root.add(surface);

    const body = new THREE.Mesh(
      new THREE.BoxGeometry(width, 0.18, depth),
      new THREE.MeshStandardMaterial({
        color: 0x5d7248,
        roughness: 1,
        metalness: 0,
      }),
    );
    body.position.y = -0.091;
    body.receiveShadow = true;
    root.add(body);
  }

  /** 程序生成的草纹：灰白噪声，乘上顶点色就是亮草地或灰地块。 */
  private groundTexture(): THREE.Texture {
    if (this.groundMap) return this.groundMap.clone();
    const size = 64;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const context = canvas.getContext('2d');
    if (context) {
      context.fillStyle = '#ffffff';
      context.fillRect(0, 0, size, size);
      let seed = 7;
      const random = (): number => {
        seed = (seed * 1103515245 + 12345) >>> 0;
        return seed / 0xffffffff;
      };
      for (let index = 0; index < 700; index += 1) {
        const dark = random() < 0.55;
        context.fillStyle = dark
          ? `rgba(0,0,0,${0.03 + random() * 0.05})`
          : `rgba(255,255,255,${0.04 + random() * 0.06})`;
        const x = random() * size;
        const y = random() * size;
        context.fillRect(x, y, 1 + random() * 2, 1 + random() * 2);
      }
    }
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.wrapS = THREE.RepeatWrapping;
    texture.wrapT = THREE.RepeatWrapping;
    texture.needsUpdate = true;
    this.groundMap = texture;
    return texture.clone();
  }

  private buildBuildings(
    root: THREE.Group,
    region: TownRegion,
    offsets: ReturnType<typeof townTileOffsets>,
    used: Set<number>,
  ): Map<number, PlacedBlock> {
    // 一块内容一栋楼，没有主楼；楼高只看这一块的掌握分。
    const litSlots = offsets.slice(
      0,
      Math.min(region.litTiles, offsets.length),
    );
    const visible = region.blocks
      .map((block, index) => ({ block, index }))
      .filter((entry) => entry.block.visible);
    const count = Math.min(visible.length, litSlots.length);
    const placed = new Map<number, PlacedBlock>();
    if (count <= 0) return placed;

    const stride = litSlots.length / count;
    for (let index = 0; index < count; index += 1) {
      const slot = litSlots[Math.floor(index * stride)];
      const entry = visible[index];
      if (!slot || !entry) continue;
      used.add(offsets.indexOf(slot));
      const building = this.addBuilding(
        root,
        slot,
        entry.block.level,
        0.62,
        region.variant + index,
      );
      if (!building) continue;
      building.userData.blockIndex = entry.index;
      const position = root.position
        .clone()
        .add(new THREE.Vector3(slot.x, 0, slot.z));
      placed.set(entry.index, { position, building });

      // 学过但掌握分已经掉下去：楼体褪色 + 头顶挂一个灰云脸，表示「这块忘了」。
      if (entry.block.score < 0.2) {
        this.ageBuilding(building);
        building.updateWorldMatrix(true, true);
        const box = new THREE.Box3().setFromObject(building);
        this.addMoodIcon(
          new THREE.Vector3(position.x, box.max.y + 0.3, position.z),
          region.id,
          entry.index,
        );
      }
    }
    return placed;
  }

  private addBuilding(
    root: THREE.Group,
    slot: { x: number; z: number },
    tier: 1 | 2 | 3,
    scale: number,
    seed: number,
  ): THREE.Group | null {
    const family = FAMILIES[seed % FAMILIES.length];
    const model = this.assets.models.get(
      `${family}_level${tier}` as TownModelName,
    );
    if (!model) return null;

    const building = model.clone(true);
    // 材质独立一份，选中发光和窗户亮灯才不会串到同型号的楼上。
    const cloned: THREE.MeshStandardMaterial[] = [];
    building.traverse((child) => {
      const mesh = child as THREE.Mesh;
      if (!mesh.isMesh) return;
      const material = mesh.material as
        THREE.Material | THREE.Material[] | undefined;
      if (!material) return;
      const next = Array.isArray(material)
        ? material.map((item) => item.clone())
        : material.clone();
      mesh.material = next;
      const list = Array.isArray(next) ? next : [next];
      for (const item of list) cloned.push(item as THREE.MeshStandardMaterial);
    });
    for (const material of cloned) this.attachWindowGlow(material);
    building.position.set(slot.x, 0, slot.z);
    building.scale.set(scale, scale, scale);
    building.rotation.y = THREE.MathUtils.degToRad((seed % 4) * 90);
    root.add(building);
    return building;
  }

  /**
   * 从建筑贴图里找偏蓝的玻璃像素生成 emissiveMap，
   * 夜里只让窗户亮，不用给每个模型单独做遮罩。
   */
  private attachWindowGlow(material: THREE.MeshStandardMaterial): void {
    if (!material?.map) return;
    const glow = this.windowGlowTexture(material.map);
    if (!glow) return;
    material.emissiveMap = glow;
    material.emissive.set(0xffffff);
    material.emissiveIntensity = this.nightFactor * 0.75;
    material.needsUpdate = true;
    this.windowMaterials.add(material);
  }

  private windowGlowTexture(source: THREE.Texture): THREE.Texture | null {
    const cached = this.windowTextures.get(source.uuid);
    if (cached) return cached;

    const image = source.image as
      HTMLImageElement | HTMLCanvasElement | ImageBitmap | undefined;
    if (!image || !image.width || !image.height) return null;

    const canvas = document.createElement('canvas');
    canvas.width = image.width;
    canvas.height = image.height;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) return null;
    context.drawImage(image, 0, 0);
    const data = context.getImageData(0, 0, canvas.width, canvas.height);
    const pixels = data.data;
    for (let index = 0; index < pixels.length; index += 4) {
      const r = pixels[index];
      const g = pixels[index + 1];
      const b = pixels[index + 2];
      // 这些模型里窗户是偏蓝的玻璃，按蓝色偏移找玻璃，比按亮度准。
      if (b > r + 12 && b > g + 4) {
        const strength = Math.min(1, 0.35 + (b - r) / 90);
        pixels[index] = Math.round(255 * strength);
        pixels[index + 1] = Math.round(180 * strength);
        pixels[index + 2] = Math.round(95 * strength);
      } else {
        pixels[index] = 0;
        pixels[index + 1] = 0;
        pixels[index + 2] = 0;
      }
    }
    context.putImageData(data, 0, 0);

    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.flipY = source.flipY;
    texture.needsUpdate = true;
    this.windowTextures.set(source.uuid, texture);
    return texture;
  }

  /** 广场地标：掌握最好的技能系占一块外圈空地。 */
  private buildLandmark(
    root: THREE.Group,
    region: TownRegion,
    offsets: ReturnType<typeof townTileOffsets>,
    used: Set<number>,
  ): void {
    const model = this.assets.models.get('hero_park');
    if (!model) return;
    let slot: (typeof offsets)[number] | undefined;
    for (
      let index = Math.min(region.litTiles, offsets.length) - 1;
      index >= 0;
      index -= 1
    ) {
      if (!used.has(index)) {
        slot = offsets[index];
        used.add(index);
        break;
      }
    }
    if (!slot) return;

    const park = model.clone(true);
    park.position.set(slot.x, 0, slot.z);
    park.scale.set(0.8, 0.8, 0.8);
    park.rotation.y = THREE.MathUtils.degToRad((region.variant % 4) * 90);
    root.add(park);
  }

  /** 遗忘的楼：片元着色器做去饱和 + 压暗，让它在静止画面上就和邻居不一样。 */
  private ageBuilding(building: THREE.Group): void {
    building.traverse((child) => {
      const mesh = child as THREE.Mesh;
      if (!mesh.isMesh) return;
      const materials = Array.isArray(mesh.material)
        ? mesh.material
        : [mesh.material];
      for (const material of materials) {
        const standard = material as THREE.MeshStandardMaterial;
        if (!standard || !standard.isMeshStandardMaterial) continue;
        const previous = standard.onBeforeCompile;
        standard.onBeforeCompile = (shader, renderer) => {
          previous?.call(standard, shader, renderer);
          shader.fragmentShader = shader.fragmentShader.replace(
            '#include <color_fragment>',
            `#include <color_fragment>
             float dustGray = dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114));
             diffuseColor.rgb = mix(diffuseColor.rgb, vec3(dustGray) * 0.9, 0.8);`,
          );
        };
        standard.roughness = 1;
        standard.metalness = 0;
        standard.needsUpdate = true;
        // 忘得差不多的楼不再亮窗，和灰云一起表示停摆。
        if (standard.emissiveMap) {
          standard.emissive.set(0x000000);
          standard.emissiveIntensity = 0;
          this.windowMaterials.delete(standard);
        }
      }
    });
  }

  /** 遗忘的楼：头顶挂一个灰云哭脸图标，自带光晕，点击可直接选中这块。 */
  private addMoodIcon(
    position: THREE.Vector3,
    regionId: string,
    blockIndex: number,
  ): void {
    if (!this.moodTexture) this.moodTexture = this.makeMoodTexture();
    const material = new THREE.SpriteMaterial({
      map: this.moodTexture,
      transparent: true,
      depthWrite: false,
      toneMapped: false,
    });
    const sprite = new THREE.Sprite(material);
    sprite.position.copy(position);
    sprite.scale.set(0.62, 0.62, 1);
    sprite.userData.regionId = regionId;
    sprite.userData.blockIndex = blockIndex;
    this.pickRoots.push(sprite);
    this.scene.add(sprite);
  }

  /** 16×16 像素灰云 + 哭脸，外面套一圈柔和光晕，始终是亮的。 */
  private makeMoodTexture(): THREE.Texture {
    const size = 16;
    const icon = document.createElement('canvas');
    icon.width = size;
    icon.height = size;
    const iconContext = icon.getContext('2d');
    if (iconContext) {
      const outline = '#5c635e';
      const cloud = '#b9beb8';
      const blobs: Array<[number, number, number, number]> = [
        [5, 3, 6, 3],
        [2, 6, 12, 4],
        [1, 8, 14, 3],
      ];
      iconContext.fillStyle = outline;
      for (const [x, y, w, h] of blobs) {
        iconContext.fillRect(x - 1, y - 1, w + 2, h + 2);
      }
      iconContext.fillStyle = cloud;
      for (const [x, y, w, h] of blobs) {
        iconContext.fillRect(x, y, w, h);
      }
      iconContext.fillStyle = '#4a4f4b';
      iconContext.fillRect(5, 7, 1, 2);
      iconContext.fillRect(10, 7, 1, 2);
      iconContext.fillRect(6, 11, 1, 1);
      iconContext.fillRect(9, 11, 1, 1);
      iconContext.fillRect(7, 10, 2, 1);
    }

    const canvas = document.createElement('canvas');
    canvas.width = size * 2;
    canvas.height = size * 2;
    const context = canvas.getContext('2d');
    if (context) {
      // 先铺一层径向光晕，让图标在暗场景里始终显得自发光。
      const glow = context.createRadialGradient(
        size,
        size,
        2,
        size,
        size,
        size,
      );
      glow.addColorStop(0, 'rgba(255,255,255,0.55)');
      glow.addColorStop(0.55, 'rgba(255,255,255,0.18)');
      glow.addColorStop(1, 'rgba(255,255,255,0)');
      context.fillStyle = glow;
      context.fillRect(0, 0, size * 2, size * 2);

      context.imageSmoothingEnabled = false;
      context.drawImage(icon, 0, 0, size * 2, size * 2);
    }
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.magFilter = THREE.NearestFilter;
    texture.minFilter = THREE.NearestFilter;
    texture.generateMipmaps = false;
    return texture;
  }

  private buildTrees(
    root: THREE.Group,
    region: TownRegion,
    offsets: ReturnType<typeof townTileOffsets>,
    used: Set<number>,
  ): void {
    const count = region.variant % 3;
    if (count <= 0) return;

    // 只种在内圈：离地块边缘至少一格，树冠不会伸到街上去。
    const maxX = region.plotWidth / 2 - 1;
    const maxZ = region.plotDepth / 2 - 1;
    const candidates = offsets
      .map((tile, index) => ({ tile, index }))
      .filter(
        ({ tile, index }) =>
          index < region.litTiles &&
          Math.abs(tile.x) <= maxX + 0.001 &&
          Math.abs(tile.z) <= maxZ + 0.001,
      )
      .sort((a, b) => b.tile.distance - a.tile.distance);

    let planted = 0;
    for (const { tile, index } of candidates) {
      if (planted >= count) break;
      if (used.has(index)) continue;
      used.add(index);

      const level = 1 + ((region.variant + planted) % 3);
      const tree = this.assets.models.get(
        `tree_level${level}` as TownModelName,
      );
      if (tree) {
        const cloned = tree.clone(true);
        cloned.position.set(tile.x, 0, tile.z);
        cloned.scale.set(0.55, 0.55, 0.55);
        cloned.rotation.y = ((region.variant + planted) % 4) * (Math.PI / 2);
        root.add(cloned);
      }
      planted += 1;
    }
  }

  /**
   * 雕像：掌握越好的技能系，地块上立的雕像越多。
   * 只放在点亮过、且没被楼/树/广场占用的格子上，沿着外圈均匀散开。
   */
  private buildStatues(
    root: THREE.Group,
    region: TownRegion,
    offsets: ReturnType<typeof townTileOffsets>,
    used: Set<number>,
    names: TownStatueName[],
  ): void {
    if (names.length === 0 || this.statues.size === 0) return;

    const maxX = Math.max(0, region.plotWidth / 2 - 0.8);
    const maxZ = Math.max(0, region.plotDepth / 2 - 0.8);
    const candidates = offsets
      .map((tile, index) => ({ tile, index }))
      .filter(
        ({ tile, index }) =>
          index < region.litTiles &&
          !used.has(index) &&
          Math.abs(tile.x) <= maxX + 0.001 &&
          Math.abs(tile.z) <= maxZ + 0.001,
      )
      .sort((a, b) => b.tile.distance - a.tile.distance);

    const placedSpots: Array<{ x: number; z: number }> = [];
    let placed = 0;
    for (const { tile, index } of candidates) {
      if (placed >= names.length) break;
      if (
        placedSpots.some(
          (spot) => (spot.x - tile.x) ** 2 + (spot.z - tile.z) ** 2 < 1.6 ** 2,
        )
      ) {
        continue;
      }

      const model = this.statues.get(names[placed] ?? '');
      if (!model) continue;

      used.add(index);
      placedSpots.push({ x: tile.x, z: tile.z });

      const statue = model.clone(true);
      statue.position.set(tile.x, 0, tile.z);
      statue.userData.statue = names[placed];
      statue.userData.regionId = region.id;
      // 面向地块外侧，像沿街摆的纪念像。
      statue.rotation.y = Math.atan2(tile.x, tile.z);

      // 石座：把模型垫高一点，免得直接插在草里。
      const plinth = new THREE.Mesh(
        new THREE.CylinderGeometry(0.22, 0.28, 0.14, 8),
        new THREE.MeshStandardMaterial({
          color: 0x9d988e,
          roughness: 0.9,
          metalness: 0,
        }),
      );
      plinth.position.y = 0.07;
      plinth.castShadow = true;
      plinth.receiveShadow = true;
      statue.add(plinth);
      const figure = statue.children[0];
      if (figure) figure.position.y += 0.13;

      // 夜里的地面光斑：和路灯同一种贴图，亮度随时间淡入。
      if (!this.statuePoolMaterial) {
        this.statuePoolMaterial = new THREE.MeshBasicMaterial({
          map: this.makePoolTexture(),
          transparent: true,
          opacity: 0,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          toneMapped: false,
        });
      }
      const glowGeometry = new THREE.PlaneGeometry(1.7, 1.7);
      glowGeometry.rotateX(-Math.PI / 2);
      const glow = new THREE.Mesh(glowGeometry, this.statuePoolMaterial);
      glow.position.y = 0.006;
      statue.add(glow);

      statue.traverse((child) => {
        const mesh = child as THREE.Mesh;
        if (!mesh.isMesh) return;
        const materials = Array.isArray(mesh.material)
          ? mesh.material
          : [mesh.material];
        for (const material of materials) {
          const standard = material as THREE.MeshStandardMaterial;
          // 平涂材质（底座、纯色角色）交给环境光，只给有贴图的雕像补一点自发光。
          if (!standard?.isMeshStandardMaterial || !standard.map) continue;
          standard.emissiveMap = standard.map;
          standard.emissive.copy(STATUE_WARM);
          standard.emissiveIntensity = this.nightFactor * 0.24;
          this.statueMaterials.add(standard);
        }
      });

      root.add(statue);
      placed += 1;
    }
  }

  /** 路灯：沿街道每隔四格一盏，夜里靠灯头和地面光斑发亮。 */
  private buildLamps(): void {
    const bands = buildTownRoadBands(this.layout);
    if (bands.length === 0) return;

    const spots: Array<{ x: number; z: number }> = [];
    const seen = new Set<string>();
    const inside = (
      band: (typeof bands)[number],
      x: number,
      z: number,
    ): boolean =>
      x >= Math.min(band.x1, band.x2) &&
      x <= Math.max(band.x1, band.x2) &&
      z >= Math.min(band.z1, band.z2) &&
      z <= Math.max(band.z1, band.z2);
    const add = (
      x: number,
      z: number,
      orientation: (typeof bands)[number]['orientation'],
    ): void => {
      // 路口中间不立灯，避开两个方向的路面重叠处。
      if (
        bands.some(
          (band) => band.orientation !== orientation && inside(band, x, z),
        )
      ) {
        return;
      }
      const key = `${Math.round(x * 10)},${Math.round(z * 10)}`;
      if (seen.has(key) || spots.length >= 80) return;
      seen.add(key);
      spots.push({ x, z });
    };

    for (let index = 0; index < bands.length; index += 1) {
      const band = bands[index];
      const side = index % 2 === 0 ? 0.32 : -0.32;
      if (band.orientation === 'horizontal') {
        const z = (band.z1 + band.z2) / 2 + side;
        const from = Math.min(band.x1, band.x2) + 1.2;
        const to = Math.max(band.x1, band.x2) - 1.2;
        for (let x = from; x <= to; x += 4) add(x, z, 'horizontal');
      } else {
        const x = (band.x1 + band.x2) / 2 + side;
        const from = Math.min(band.z1, band.z2) + 1.2;
        const to = Math.max(band.z1, band.z2) - 1.2;
        for (let z = from; z <= to; z += 4) add(x, z, 'vertical');
      }
    }
    if (spots.length === 0) return;

    const metal = new THREE.MeshStandardMaterial({
      color: 0x2b2f33,
      roughness: 0.5,
      metalness: 0.35,
    });
    this.lampGlassMaterial = new THREE.MeshStandardMaterial({
      color: 0x2a2114,
      emissive: 0xffb35c,
      emissiveIntensity: 0,
      roughness: 0.35,
      metalness: 0,
    });

    // 灯座 / 灯杆 / 灯颈 / 灯罩底座 / 灯玻璃 / 灯帽，各用一个 InstancedMesh。
    const parts: Array<{
      geometry: THREE.BufferGeometry;
      material: THREE.Material;
      cast?: boolean;
    }> = [
      {
        geometry: new THREE.CylinderGeometry(0.13, 0.16, 0.07, 10),
        material: metal,
      },
      {
        geometry: new THREE.CylinderGeometry(0.026, 0.05, 1, 8),
        material: metal,
        cast: true,
      },
      {
        geometry: new THREE.CylinderGeometry(0.055, 0.055, 0.05, 8),
        material: metal,
      },
      {
        geometry: new THREE.CylinderGeometry(0.085, 0.07, 0.04, 6),
        material: metal,
      },
      {
        geometry: new THREE.CylinderGeometry(0.075, 0.06, 0.17, 6),
        material: this.lampGlassMaterial,
      },
      {
        geometry: new THREE.ConeGeometry(0.115, 0.09, 6),
        material: metal,
        cast: true,
      },
    ];
    const heights = [0.035, 0.55, 1.075, 1.12, 1.225, 1.355];

    const matrix = new THREE.Matrix4();
    const meshes = parts.map((part, partIndex) => {
      const mesh = new THREE.InstancedMesh(
        part.geometry.translate(0, heights[partIndex], 0),
        part.material,
        spots.length,
      );
      mesh.castShadow = part.cast ?? false;
      mesh.receiveShadow = false;
      spots.forEach((spot, index) => {
        matrix.makeTranslation(spot.x, 0, spot.z);
        mesh.setMatrixAt(index, matrix);
      });
      mesh.instanceMatrix.needsUpdate = true;
      return mesh;
    });

    const poolGeometry = new THREE.PlaneGeometry(2.6, 2.6);
    poolGeometry.rotateX(-Math.PI / 2);
    this.lampPoolMaterial = new THREE.MeshBasicMaterial({
      map: this.makePoolTexture(),
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const pool = new THREE.InstancedMesh(
      poolGeometry,
      this.lampPoolMaterial,
      spots.length,
    );
    spots.forEach((spot, index) => {
      matrix.makeTranslation(spot.x, 0.004, spot.z);
      pool.setMatrixAt(index, matrix);
    });
    pool.instanceMatrix.needsUpdate = true;

    this.scene.add(...meshes, pool);
  }

  private makePoolTexture(): THREE.Texture {
    const size = 64;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const context = canvas.getContext('2d');
    if (context) {
      const gradient = context.createRadialGradient(
        size / 2,
        size / 2,
        0,
        size / 2,
        size / 2,
        size / 2,
      );
      gradient.addColorStop(0, 'rgba(255,196,120,0.55)');
      gradient.addColorStop(0.6, 'rgba(255,180,90,0.18)');
      gradient.addColorStop(1, 'rgba(255,170,80,0)');
      context.fillStyle = gradient;
      context.fillRect(0, 0, size, size);
    }
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    return texture;
  }

  private createLabel(
    region: TownRegion,
    center: THREE.Vector3,
  ): HTMLButtonElement {
    const label = document.createElement('button');
    label.type = 'button';
    label.className = 'town-label';
    label.dataset.regionId = region.id;
    // 技能系多的时候只留名字：楼高本身已经说明等级，标签再挤就糊成一团。
    const dense = this.regions.length > 9;
    if (dense) label.classList.add('is-dense');

    const name = document.createElement('span');
    name.className = 'town-label-name';
    name.textContent = region.name;

    label.append(name);
    label.addEventListener('click', (event) => {
      event.stopPropagation();
      this.select({ regionId: region.id, blockIndex: null });
    });

    const object = new CSS2DObject(label);
    object.position.set(center.x, 2.9, center.z);
    this.scene.add(object);
    return label;
  }

  private setupSelectionRing(): void {
    const geometry = new THREE.EdgesGeometry(new THREE.PlaneGeometry(1, 1));
    const material = new THREE.LineBasicMaterial({
      color: 0xffd36e,
      transparent: true,
      opacity: 0.95,
    });
    this.ring = new THREE.LineSegments(geometry, material);
    this.ring.rotation.x = -Math.PI / 2;
    this.ring.position.y = 0.24;
    this.ring.visible = false;
    this.ring.renderOrder = 2;
    this.scene.add(this.ring);
  }

  private bindEvents(): void {
    this.canvas.addEventListener('pointerdown', this.handlePointerDown);
    this.canvas.addEventListener('pointerup', this.handlePointerUp);
    window.addEventListener('keydown', this.onKeyDown);

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(this.container);
  }

  private handlePointerDown = (event: PointerEvent): void => {
    this.pointerDown = { x: event.clientX, y: event.clientY, time: Date.now() };
  };

  private handlePointerUp = (event: PointerEvent): void => {
    const moved =
      Math.abs(event.clientX - this.pointerDown.x) +
      Math.abs(event.clientY - this.pointerDown.y);
    if (moved > 6) return;

    const selection = this.pick(event);
    this.select(selection);
  };

  private pick(event: PointerEvent): TownSelection | null {
    const rect = this.canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    this.pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    this.pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const hits = this.raycaster.intersectObjects(this.pickRoots, true);
    for (const hit of hits) {
      let node: THREE.Object3D | null = hit.object;
      let regionId: string | null = null;
      let blockIndex: number | null = null;
      while (node) {
        if (typeof node.userData?.regionId === 'string') {
          regionId = node.userData.regionId;
        }
        if (typeof node.userData?.blockIndex === 'number') {
          blockIndex = node.userData.blockIndex;
        }
        node = node.parent;
      }
      if (regionId) return { regionId, blockIndex };
    }
    return null;
  }

  private handleKeyDown(event: KeyboardEvent): void {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    const target = event.target as HTMLElement | null;
    if (target?.closest('input, textarea, [contenteditable="true"]')) return;
    event.preventDefault();
    this.snapCamera(event.key === 'ArrowLeft' ? -1 : 1);
  }

  /** 围绕地图中心在四个 45° 机位之间切换。 */
  private snapCamera(step: number): void {
    const offset = this.camera.position.clone().sub(this.center);
    const radius = Math.hypot(offset.x, offset.z);
    const current = Math.atan2(offset.x, offset.z);
    // 机位在 45°、135°、225°、315° 四个角上，不是 0/90/180/270。
    const quarter = Math.PI / 4;
    const quadrant = Math.round((current - quarter) / (Math.PI / 2));
    const angle = quarter + (quadrant + step) * (Math.PI / 2);
    const next = new THREE.Vector3(
      this.center.x + Math.sin(angle) * radius,
      this.camera.position.y,
      this.center.z + Math.cos(angle) * radius,
    );

    this.controls.enabled = false;
    gsap.killTweensOf(this.camera.position);

    const apply = (): void => {
      this.controls.target.copy(this.center);
      this.camera.lookAt(this.center);
      this.controls.update();
      this.controls.enabled = true;
    };

    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      this.camera.position.copy(next);
      apply();
      return;
    }

    gsap.to(this.camera.position, {
      x: next.x,
      z: next.z,
      duration: 0.55,
      ease: 'power2.inOut',
      onUpdate: () => this.camera.lookAt(this.center),
      onComplete: apply,
    });
  }

  select(selection: TownSelection | null): void {
    this.selection = selection;
    for (const [id, entry] of this.entries) {
      entry.label.classList.toggle('is-active', id === selection?.regionId);
    }
    const entry = selection ? this.entries.get(selection.regionId) : null;
    if (!entry) {
      this.ring.visible = false;
      this.setGlow(null);
      this.onSelect(null);
      return;
    }

    const placed =
      selection?.blockIndex !== null && selection?.blockIndex !== undefined
        ? entry.blocks.get(selection.blockIndex)
        : undefined;

    if (placed) {
      this.ring.position.set(placed.position.x, 0.24, placed.position.z);
      this.ring.scale.set(1.5, 1.5, 1);
      this.setGlow(placed.building);
    } else {
      this.ring.position.set(entry.center.x, 0.24, entry.center.z);
      this.ring.scale.set(
        entry.region.plotWidth + 0.55,
        entry.region.plotDepth + 0.55,
        1,
      );
      this.setGlow(null);
    }
    this.ring.visible = true;
    this.onSelect(selection);
  }

  /** 选中楼时给它的材质加自发光；取消或换选时复原。 */
  private setGlow(building: THREE.Group | null): void {
    if (this.glowing === building) return;
    if (this.glowing) this.applyGlow(this.glowing, 0);
    this.glowing = building;
    if (building) this.applyGlow(building, 0.6);
  }

  private applyGlow(building: THREE.Group, intensity: number): void {
    building.traverse((child) => {
      const mesh = child as THREE.Mesh;
      if (!mesh.isMesh) return;
      const materials = Array.isArray(mesh.material)
        ? mesh.material
        : [mesh.material];
      for (const material of materials) {
        const standard = material as THREE.MeshStandardMaterial;
        if (!standard.emissive) continue;
        if (intensity > 0) {
          standard.emissive.set(0xffb347);
          standard.emissiveIntensity = intensity;
          this.glowingMaterials.add(standard);
        } else {
          this.glowingMaterials.delete(standard);
          if (standard.emissiveMap) {
            standard.emissive.set(0xffffff);
            standard.emissiveIntensity = this.nightFactor * 0.75;
          } else {
            standard.emissive.set(0x000000);
            standard.emissiveIntensity = 0;
          }
        }
      }
    });
  }

  getSelected(): TownSelection | null {
    return this.selection;
  }

  private resize(): void {
    if (this.disposed) return;
    const width = this.container.clientWidth;
    const height = this.container.clientHeight;
    if (!width || !height) return;

    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(width, height, false);
    this.labelRenderer.setSize(width, height);

    const aspect = width / height;
    // 45° 俯视时，地面方块的纵向投影是 (w+d)/√6，横向是 (w+d)/√2。
    const diagonal = this.spanWidth + this.spanDepth;
    const vertical = diagonal / Math.sqrt(6);
    const horizontal = diagonal / Math.SQRT2;
    const half = Math.max(vertical / 2, horizontal / (2 * aspect)) * 1.06 + 0.6;
    this.camera.left = -half * aspect;
    this.camera.right = half * aspect;
    this.camera.top = half;
    this.camera.bottom = -half;
    this.camera.near = 0.1;
    this.camera.far = Math.max(this.spanWidth, this.spanDepth) * 12;
    this.camera.updateProjectionMatrix();
  }

  private tick = (): void => {
    if (this.disposed) return;
    this.frame = requestAnimationFrame(this.tick);
    this.updateLighting();
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
    this.labelRenderer.render(this.scene, this.camera);
  };

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    cancelAnimationFrame(this.frame);
    gsap.killTweensOf(this.camera.position);

    this.canvas.removeEventListener('pointerdown', this.handlePointerDown);
    this.canvas.removeEventListener('pointerup', this.handlePointerUp);
    window.removeEventListener('keydown', this.onKeyDown);
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;

    for (const entry of this.entries.values()) {
      entry.label.remove();
    }
    this.groundMap?.dispose();
    this.groundMap = null;
    this.moodTexture?.dispose();
    this.moodTexture = null;
    for (const texture of this.windowTextures.values()) texture.dispose();
    this.windowTextures.clear();
    this.windowMaterials.clear();
    this.glowingMaterials.clear();
    this.statueMaterials.clear();
    this.statues.clear();
    this.statuePoolMaterial = null;
    this.labelRenderer?.domElement.remove();

    this.scene?.traverse((object) => {
      const sprite = object as THREE.Sprite;
      if (sprite.isSprite) {
        sprite.material.dispose();
        return;
      }
      const mesh = object as THREE.Mesh;
      if (!mesh.isMesh) return;
      if ((mesh as THREE.InstancedMesh).isInstancedMesh) {
        (mesh as THREE.InstancedMesh).dispose();
      }
      mesh.geometry?.dispose();
      const material = mesh.material as
        THREE.Material | THREE.Material[] | undefined;
      const disposeMaterial = (item: THREE.Material): void => {
        const standard = item as THREE.MeshStandardMaterial;
        standard.map?.dispose();
        item.dispose();
      };
      if (Array.isArray(material)) material.forEach(disposeMaterial);
      else if (material) disposeMaterial(material);
    });
    this.renderer?.dispose();
    this.assets?.environment.dispose();

    if (import.meta.env.DEV) {
      delete (window as unknown as { __town?: TownScene }).__town;
    }
  }
}
