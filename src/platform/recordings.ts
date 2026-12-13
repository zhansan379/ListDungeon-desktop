/**
 * 练习录音：音频 Blob 存 IndexedDB，元数据单独一张表，
 * 列表只读元数据，播放时再按 id 取 Blob，避免一次把所有音频读进内存。
 */
import { invoke } from '@tauri-apps/api/core';
import { isTauriRuntime } from './env';
import { bytesToBase64 } from './wav';

export interface RecordingMeta {
  id: string;
  cardId: string;
  cardFront: string;
  createdAt: number;
  durationMs: number;
  mime: string;
  size: number;
}

export interface SaveRecordingInput {
  cardId: string;
  cardFront: string;
  durationMs: number;
  blob: Blob;
}

const DB_NAME = 'listdungeon-recordings';
const META_STORE = 'meta';
const BLOB_STORE = 'blobs';
const MAX_RECORDINGS = 100;

const listeners = new Set<() => void>();

/** 保存/删除/清空后通知界面刷新，避免录音列表各自轮询。 */
export function onRecordingsChanged(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function notifyChanged(): void {
  for (const listener of listeners) {
    try {
      listener();
    } catch {
      // 单个监听器失败不影响其它列表
    }
  }
}

let dbPromise: Promise<IDBDatabase | null> | null = null;

function openDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  if (!dbPromise) {
    dbPromise = new Promise((resolve) => {
      try {
        const request = indexedDB.open(DB_NAME, 1);
        request.onupgradeneeded = () => {
          const db = request.result;
          if (!db.objectStoreNames.contains(META_STORE)) {
            const store = db.createObjectStore(META_STORE, { keyPath: 'id' });
            store.createIndex('createdAt', 'createdAt');
          }
          if (!db.objectStoreNames.contains(BLOB_STORE)) {
            db.createObjectStore(BLOB_STORE);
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

function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB'));
  });
}

function newId(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export async function saveRecording(input: SaveRecordingInput): Promise<void> {
  const db = await openDb();
  if (!db) return;
  const meta: RecordingMeta = {
    id: newId(),
    cardId: input.cardId,
    cardFront: input.cardFront.trim().slice(0, 160),
    createdAt: Date.now(),
    durationMs: Math.max(0, Math.round(input.durationMs)),
    mime: input.blob.type || 'audio/wav',
    size: input.blob.size,
  };

  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction([META_STORE, BLOB_STORE], 'readwrite');
    tx.objectStore(META_STORE).put(meta);
    tx.objectStore(BLOB_STORE).put(input.blob, meta.id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB'));
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB'));
  });

  await prune(db);
  notifyChanged();
}

async function prune(db: IDBDatabase): Promise<void> {
  const count = await requestResult(
    db.transaction(META_STORE).objectStore(META_STORE).count(),
  );
  if (count <= MAX_RECORDINGS) return;
  let remaining = count - MAX_RECORDINGS;

  await new Promise<void>((resolve) => {
    const tx = db.transaction([META_STORE, BLOB_STORE], 'readwrite');
    const metaStore = tx.objectStore(META_STORE);
    const blobStore = tx.objectStore(BLOB_STORE);
    const cursor = metaStore.index('createdAt').openCursor();
    cursor.onsuccess = () => {
      const current = cursor.result;
      if (!current || remaining <= 0) return;
      const id = (current.value as RecordingMeta).id;
      current.delete();
      blobStore.delete(id);
      remaining -= 1;
      current.continue();
    };
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
    tx.onabort = () => resolve();
  });
}

export async function listRecordings(): Promise<RecordingMeta[]> {
  const db = await openDb();
  if (!db) return [];
  const items = await requestResult(
    db.transaction(META_STORE).objectStore(META_STORE).getAll(),
  );
  return (items as RecordingMeta[]).sort(
    (left, right) => right.createdAt - left.createdAt,
  );
}

export async function getRecordingBlob(id: string): Promise<Blob | null> {
  const db = await openDb();
  if (!db) return null;
  const blob = await requestResult(
    db.transaction(BLOB_STORE).objectStore(BLOB_STORE).get(id),
  );
  return blob instanceof Blob ? blob : null;
}

export async function deleteRecording(id: string): Promise<void> {
  const db = await openDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    const tx = db.transaction([META_STORE, BLOB_STORE], 'readwrite');
    tx.objectStore(META_STORE).delete(id);
    tx.objectStore(BLOB_STORE).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
    tx.onabort = () => resolve();
  });
  notifyChanged();
}

export async function clearRecordings(): Promise<void> {
  const db = await openDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    const tx = db.transaction([META_STORE, BLOB_STORE], 'readwrite');
    tx.objectStore(META_STORE).clear();
    tx.objectStore(BLOB_STORE).clear();
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
    tx.onabort = () => resolve();
  });
  notifyChanged();
}

function exportName(item: RecordingMeta): string {
  const date = new Date(item.createdAt);
  const pad = (value: number) => String(value).padStart(2, '0');
  const stamp = `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(
    date.getDate(),
  )}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
  const front = item.cardFront
    .replace(/[\\/:*?"<>|\s]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 24);
  return `listdungeon-${front || 'recording'}-${stamp}.wav`;
}

/** 导出为 wav：桌面端弹系统保存框，浏览器开发模式直接下载。 */
export async function exportRecording(item: RecordingMeta): Promise<boolean> {
  const blob = await getRecordingBlob(item.id);
  if (!blob) return false;
  const name = exportName(item);

  if (isTauriRuntime()) {
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const saved = await invoke<boolean>('recording_export', {
      fileName: name,
      bytesBase64: bytesToBase64(bytes),
    });
    return saved !== false;
  }

  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = name;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return true;
}
