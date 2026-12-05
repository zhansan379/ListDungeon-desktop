/**
 * 自定义外观资源：背景图与专注音乐。
 * 文件选中后转成 data URL 存进 IndexedDB，跟应用数据分开，避免撑大 SQLite 备份。
 */
import { t } from '@/i18n';
import { storage } from './storage';

export type CustomAssetKind = 'background' | 'focusWork' | 'focusBreak';

export interface CustomAssetMeta {
  name: string;
  updatedAt: number;
}

export interface CustomAssetData extends CustomAssetMeta {
  dataUrl: string;
}

interface PickedAsset {
  dataUrl: string;
  name: string;
}

const META_PREFIX = 'listdungeon.customAsset.';
const DB_NAME = 'listdungeon-custom-assets';
const STORE_NAME = 'assets';
const MAX_AUDIO_BYTES = 30 * 1024 * 1024;
const BG_MAX_EDGE = 2560;
const BG_MAX_BYTES = 3 * 1024 * 1024;
const BG_SKIP_BYTES = 1.2 * 1024 * 1024;

function metaKey(kind: CustomAssetKind): string {
  return `${META_PREFIX}${kind}`;
}

function readMeta(kind: CustomAssetKind): CustomAssetMeta | null {
  const value = storage.getJson<Partial<CustomAssetMeta> | null>(
    metaKey(kind),
    null,
  );
  if (
    !value ||
    typeof value.name !== 'string' ||
    typeof value.updatedAt !== 'number'
  ) {
    return null;
  }
  return { name: value.name, updatedAt: value.updatedAt };
}

function writeMeta(kind: CustomAssetKind, meta: CustomAssetMeta): void {
  storage.setJson(metaKey(kind), meta);
}

function clearMeta(kind: CustomAssetKind): void {
  storage.remove(metaKey(kind));
}

let dbPromise: Promise<IDBDatabase | null> | null = null;

function openAssetDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  if (!dbPromise) {
    dbPromise = new Promise((resolve) => {
      try {
        const request = indexedDB.open(DB_NAME, 1);
        request.onupgradeneeded = () => {
          const db = request.result;
          if (!db.objectStoreNames.contains(STORE_NAME)) {
            db.createObjectStore(STORE_NAME);
          }
        };
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  }
  return dbPromise;
}

async function idbGet(kind: CustomAssetKind): Promise<string | null> {
  const db = await openAssetDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const request = db
        .transaction(STORE_NAME, 'readonly')
        .objectStore(STORE_NAME)
        .get(kind);
      request.onsuccess = () =>
        resolve(typeof request.result === 'string' ? request.result : null);
      request.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbPut(kind: CustomAssetKind, dataUrl: string): Promise<void> {
  const db = await openAssetDb();
  if (!db) throw new Error(t('platform.assetStoreUnavailable'));
  await new Promise<void>((resolve, reject) => {
    try {
      const request = db
        .transaction(STORE_NAME, 'readwrite')
        .objectStore(STORE_NAME)
        .put(dataUrl, kind);
      request.onsuccess = () => resolve();
      request.onerror = () =>
        reject(new Error(t('platform.assetStoreUnavailable')));
    } catch {
      reject(new Error(t('platform.assetStoreUnavailable')));
    }
  });
}

async function idbDelete(kind: CustomAssetKind): Promise<void> {
  const db = await openAssetDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const request = db
        .transaction(STORE_NAME, 'readwrite')
        .objectStore(STORE_NAME)
        .delete(kind);
      request.onsuccess = () => resolve();
      request.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

function approxBytes(dataUrl: string): number {
  return Math.floor((dataUrl.length * 3) / 4);
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('IMAGE_LOAD_FAILED'));
    image.src = src;
  });
}

/** 背景图压到长边 2560、3 MB 以内，避免 4K 原图长期占着内存。 */
async function compressBackground(dataUrl: string): Promise<string> {
  if (!/^data:image\//i.test(dataUrl)) return dataUrl;
  if (/^data:image\/gif;/i.test(dataUrl)) return dataUrl;
  const bytes = approxBytes(dataUrl);
  if (bytes <= BG_SKIP_BYTES) return dataUrl;

  try {
    const image = await loadImage(dataUrl);
    const longest = Math.max(image.width, image.height);
    const scale = longest > BG_MAX_EDGE ? BG_MAX_EDGE / longest : 1;
    if (scale === 1 && bytes <= BG_MAX_BYTES) return dataUrl;

    const width = Math.max(1, Math.round(image.width * scale));
    const height = Math.max(1, Math.round(image.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    if (!context) return dataUrl;
    context.drawImage(image, 0, 0, width, height);
    const output = canvas.toDataURL('image/jpeg', 0.86);
    return output.length < dataUrl.length ? output : dataUrl;
  } catch {
    return dataUrl;
  }
}

function pickInBrowser(
  accept: string,
  extensions: string[],
): Promise<PickedAsset | null> {
  return new Promise((resolve) => {
    const doc = globalThis.document;
    if (!doc) {
      resolve(null);
      return;
    }
    const input = doc.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.style.display = 'none';
    doc.body.appendChild(input);
    const cleanup = (): void => input.remove();
    input.onchange = (): void => {
      const file = input.files?.[0];
      if (!file) {
        cleanup();
        resolve(null);
        return;
      }
      const extension = file.name.split('.').pop()?.toLowerCase() ?? '';
      if (extensions.length > 0 && !extensions.includes(extension)) {
        cleanup();
        resolve(null);
        return;
      }
      const reader = new FileReader();
      reader.onload = (): void => {
        cleanup();
        resolve({
          dataUrl: String(reader.result ?? ''),
          name: file.name,
        });
      };
      reader.onerror = (): void => {
        cleanup();
        resolve(null);
      };
      reader.readAsDataURL(file);
    };
    input.addEventListener('cancel', () => {
      cleanup();
      resolve(null);
    });
    input.click();
  });
}

function assetFileRules(kind: CustomAssetKind): {
  accept: string;
  extensions: string[];
  filterName: string;
} {
  if (kind === 'background') {
    return {
      accept: 'image/png,image/jpeg,image/webp,image/gif',
      extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif'],
      filterName: t('platform.imageFilterName'),
    };
  }
  return {
    accept: 'audio/mpeg,audio/wav,audio/ogg,audio/mp4,audio/aac,audio/flac',
    extensions: ['mp3', 'wav', 'ogg', 'm4a', 'aac', 'flac'],
    filterName: t('platform.audioFilterName'),
  };
}

async function pickAsset(kind: CustomAssetKind): Promise<PickedAsset | null> {
  const rules = assetFileRules(kind);
  const { isTauriRuntime } = await import('./env');
  if (!isTauriRuntime()) {
    return pickInBrowser(rules.accept, rules.extensions);
  }

  const { open } = await import('@tauri-apps/plugin-dialog');
  const selected = await open({
    multiple: false,
    directory: false,
    filters: [{ name: rules.filterName, extensions: rules.extensions }],
  });
  if (!selected || Array.isArray(selected)) return null;

  const extension = selected.split('.').pop()?.toLowerCase() ?? '';
  if (!rules.extensions.includes(extension)) return null;

  const { invoke } = await import('@tauri-apps/api/core');
  const payload = await invoke<{ base64: string; mime: string }>(
    'file_read_base64',
    { path: selected },
  );
  return {
    dataUrl: `data:${payload.mime};base64,${payload.base64}`,
    name: selected.split(/[\\/]/).pop() ?? 'asset',
  };
}

export function readCustomAssetMeta(
  kind: CustomAssetKind,
): CustomAssetMeta | null {
  return readMeta(kind);
}

export async function readCustomAsset(
  kind: CustomAssetKind,
): Promise<CustomAssetData | null> {
  const meta = readMeta(kind);
  if (!meta) return null;
  const dataUrl = await idbGet(kind);
  if (!dataUrl) {
    clearMeta(kind);
    return null;
  }
  return { ...meta, dataUrl };
}

/** 选择并保存；返回 null 表示用户取消。 */
export async function pickAndStoreAsset(
  kind: CustomAssetKind,
): Promise<CustomAssetData | null> {
  const picked = await pickAsset(kind);
  if (!picked) return null;

  const dataUrl =
    kind === 'background'
      ? await compressBackground(picked.dataUrl)
      : picked.dataUrl;
  if (kind !== 'background' && approxBytes(dataUrl) > MAX_AUDIO_BYTES) {
    throw new Error(t('platform.musicTooLarge'));
  }

  const meta: CustomAssetMeta = { name: picked.name, updatedAt: Date.now() };
  await idbPut(kind, dataUrl);
  writeMeta(kind, meta);
  return { ...meta, dataUrl };
}

export async function clearCustomAsset(kind: CustomAssetKind): Promise<void> {
  clearMeta(kind);
  await idbDelete(kind);
}
