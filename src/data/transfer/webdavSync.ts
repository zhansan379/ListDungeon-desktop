import type { CommandContext } from '../commands/common';
import type { AppDatabase } from '../sqlite/appDatabase';
import {
  exportBundle,
  importBundle,
  parseBundle,
  serializeBundle,
  type ExportBundle,
  type ImportSummary,
} from './exportImport';

/**
 * WebDAV 同步：把「导出包」放进网盘的一个 JSON 文件里。
 *
 * 同步顺序固定为「先拉后推」：
 * 1. 下载远端包，和本地包比对内容哈希；
 * 2. 内容不同就以 merge 模式并入本地（任务/技能 LWW，事件与复习求并集）；
 * 3. 若本地因此产生了远端没有的内容，再把合并结果推回去。
 *
 * 这样重复同步是幂等的：没有本地改动、也没有远端改动时不会上传，
 * 避免每天同步把坚果云的免费上传流量吃光。
 */

export const WEBDAV_SYNC_FORMAT = 'listdungeon.sync';
export const WEBDAV_SYNC_VERSION = 1;
export const WEBDAV_SYNC_FILE = 'listdungeon-sync.json';
export const DEFAULT_WEBDAV_SERVER = 'https://dav.jianguoyun.com/dav';
export const DEFAULT_WEBDAV_FOLDER = 'ListDungeon';

const PBKDF2_ITERATIONS = 210_000;
const BASE64_ALPHABET =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

export interface WebDavConfig {
  /** WebDAV 根地址，例如 https://dav.jianguoyun.com/dav */
  server: string;
  username: string;
  /** 坚果云使用「应用密码」，不是登录密码 */
  password: string;
  /** 网盘里的文件夹，默认 ListDungeon */
  folder: string;
  /** 留空表示不加密；填写后使用 PBKDF2 + AES-GCM 加密远端文件 */
  passphrase: string;
}

export interface WebDavRequestInit {
  method: string;
  url: string;
  headers?: Record<string, string>;
  body?: string;
}

export interface WebDavResponse {
  status: number;
  body: string;
  etag?: string;
}

export type WebDavRequest = (
  init: WebDavRequestInit,
) => Promise<WebDavResponse>;

export type SyncErrorCode =
  | 'SYNC_NOT_CONFIGURED'
  | 'SYNC_SERVER_INVALID'
  | 'SYNC_AUTH_FAILED'
  | 'SYNC_FORBIDDEN'
  | 'SYNC_QUOTA_EXCEEDED'
  | 'SYNC_SERVER_ERROR'
  | 'SYNC_HTTP_ERROR'
  | 'SYNC_FORMAT_INVALID'
  | 'SYNC_VERSION_UNSUPPORTED'
  | 'SYNC_PASSPHRASE_REQUIRED'
  | 'SYNC_DECRYPT_FAILED'
  | 'SYNC_CRYPTO_UNAVAILABLE'
  | 'SYNC_CONFLICT';

export class SyncError extends Error {
  readonly code: SyncErrorCode;
  readonly status?: number;

  constructor(code: SyncErrorCode, message?: string, status?: number) {
    super(message ?? code);
    this.name = 'SyncError';
    this.code = code;
    this.status = status;
  }
}

export interface WebDavSyncResult {
  /** 本次同步前远端是否已有文件 */
  remoteExisted: boolean;
  /** 是否把远端内容并入了本地 */
  pulled: boolean;
  /** 是否把本地内容推到了远端 */
  pushed: boolean;
  imported: ImportSummary | null;
  downloadedBytes: number;
  uploadedBytes: number;
}

export interface WebDavSyncState {
  lastSyncAt: number | null;
  lastError: string | null;
  /** 上一次成功同步的上传/下载字节数，用于设置页显示流量 */
  lastUploadedBytes: number;
  lastDownloadedBytes: number;
}

/** meta 里保存上一次成功同步的流量（按设备保存，不参与同步）。 */
export const SYNC_TRAFFIC_META_KEY = 'sync_last_traffic';

interface EncryptedEnvelope {
  format?: unknown;
  version?: unknown;
  encrypted?: unknown;
  kdf?: unknown;
  iterations?: unknown;
  salt?: unknown;
  iv?: unknown;
  data?: unknown;
  bundle?: unknown;
}

export function normalizeWebDavConfig(
  input: Partial<WebDavConfig> = {},
): WebDavConfig {
  const server = String(input.server ?? '')
    .trim()
    .replace(/\/+$/, '');
  const folder =
    String(input.folder ?? '')
      .trim()
      .replace(/^\/+|\/+$/g, '') || DEFAULT_WEBDAV_FOLDER;
  return {
    server,
    username: String(input.username ?? '').trim(),
    password: String(input.password ?? ''),
    folder,
    passphrase: String(input.passphrase ?? ''),
  };
}

export function assertWebDavConfig(config: WebDavConfig): void {
  if (!/^https?:\/\//i.test(config.server)) {
    throw new SyncError('SYNC_SERVER_INVALID');
  }
  if (!config.username || !config.password) {
    throw new SyncError('SYNC_NOT_CONFIGURED');
  }
}

function encodeFolderPath(folder: string): string {
  return folder
    .split('/')
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => encodeURIComponent(part))
    .join('/');
}

export function buildWebDavFolderUrl(config: WebDavConfig): string {
  return `${config.server}/${encodeFolderPath(config.folder)}/`;
}

export function buildWebDavFileUrl(config: WebDavConfig): string {
  return `${buildWebDavFolderUrl(config)}${WEBDAV_SYNC_FILE}`;
}

function folderLevels(config: WebDavConfig): string[] {
  const parts = config.folder
    .split('/')
    .map((part) => part.trim())
    .filter(Boolean);
  const levels: string[] = [];
  let current = config.server;
  for (const part of parts) {
    current = `${current}/${encodeURIComponent(part)}`;
    levels.push(`${current}/`);
  }
  return levels;
}

/**
 * uni-app App 端的 JS 引擎不保证有 TextEncoder / TextDecoder / btoa，
 * 在模块顶层 new TextEncoder() 会直接白屏，所以这里全部用纯 JS 实现。
 */
function utf8Encode(text: string): Uint8Array {
  let capacity = 0;
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    if (code < 0x80) capacity += 1;
    else if (code < 0x800) capacity += 2;
    else if (code >= 0xd800 && code <= 0xdbff) {
      capacity += 4;
      index += 1;
    } else capacity += 3;
  }

  const bytes = new Uint8Array(capacity);
  let offset = 0;
  for (let index = 0; index < text.length; index += 1) {
    let code = text.charCodeAt(index);
    if (code >= 0xd800 && code <= 0xdbff && index + 1 < text.length) {
      const next = text.charCodeAt(index + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        code = 0x10000 + ((code - 0xd800) << 10) + (next - 0xdc00);
        index += 1;
      }
    }
    if (code < 0x80) {
      bytes[offset] = code;
      offset += 1;
    } else if (code < 0x800) {
      bytes[offset] = 0xc0 | (code >> 6);
      bytes[offset + 1] = 0x80 | (code & 0x3f);
      offset += 2;
    } else if (code < 0x10000) {
      bytes[offset] = 0xe0 | (code >> 12);
      bytes[offset + 1] = 0x80 | ((code >> 6) & 0x3f);
      bytes[offset + 2] = 0x80 | (code & 0x3f);
      offset += 3;
    } else {
      bytes[offset] = 0xf0 | (code >> 18);
      bytes[offset + 1] = 0x80 | ((code >> 12) & 0x3f);
      bytes[offset + 2] = 0x80 | ((code >> 6) & 0x3f);
      bytes[offset + 3] = 0x80 | (code & 0x3f);
      offset += 4;
    }
  }
  return offset === bytes.length ? bytes : bytes.subarray(0, offset);
}

function utf8Decode(bytes: Uint8Array): string {
  let result = '';
  let index = 0;
  while (index < bytes.length) {
    const first = bytes[index] ?? 0;
    let code: number;
    let length: number;
    if (first < 0x80) {
      code = first;
      length = 1;
    } else if (first < 0xe0) {
      code = first & 0x1f;
      length = 2;
    } else if (first < 0xf0) {
      code = first & 0x0f;
      length = 3;
    } else {
      code = first & 0x07;
      length = 4;
    }
    if (index + length > bytes.length) break;
    for (let offset = 1; offset < length; offset += 1) {
      code = (code << 6) | ((bytes[index + offset] ?? 0) & 0x3f);
    }
    index += length;
    if (code > 0xffff) {
      const value = code - 0x10000;
      result += String.fromCharCode(
        0xd800 + (value >> 10),
        0xdc00 + (value & 0x3ff),
      );
    } else {
      result += String.fromCharCode(code);
    }
  }
  return result;
}

function byteLength(text: string): number {
  let length = 0;
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    if (code < 0x80) length += 1;
    else if (code < 0x800) length += 2;
    else if (code >= 0xd800 && code <= 0xdbff) {
      length += 4;
      index += 1;
    } else length += 3;
  }
  return length;
}

function bytesToBase64(bytes: Uint8Array): string {
  let result = '';
  for (let index = 0; index < bytes.length; index += 3) {
    const first = bytes[index] ?? 0;
    const second = index + 1 < bytes.length ? (bytes[index + 1] ?? 0) : 0;
    const third = index + 2 < bytes.length ? (bytes[index + 2] ?? 0) : 0;
    result += BASE64_ALPHABET[first >> 2] ?? '';
    result += BASE64_ALPHABET[((first & 3) << 4) | (second >> 4)] ?? '';
    result +=
      index + 1 < bytes.length
        ? (BASE64_ALPHABET[((second & 15) << 2) | (third >> 6)] ?? '')
        : '=';
    result +=
      index + 2 < bytes.length ? (BASE64_ALPHABET[third & 63] ?? '') : '=';
  }
  return result;
}

function base64ToBytes(text: string): Uint8Array {
  const clean = text.replace(/[^A-Za-z0-9+/=]/g, '');
  const padding = clean.endsWith('==') ? 2 : clean.endsWith('=') ? 1 : 0;
  const bytes = new Uint8Array(
    Math.max(0, Math.floor(clean.length / 4) * 3 - padding),
  );
  let offset = 0;
  for (let index = 0; index < clean.length; index += 4) {
    const first = BASE64_ALPHABET.indexOf(clean[index] ?? '');
    const second = BASE64_ALPHABET.indexOf(clean[index + 1] ?? '');
    const third = BASE64_ALPHABET.indexOf(clean[index + 2] ?? '');
    const fourth = BASE64_ALPHABET.indexOf(clean[index + 3] ?? '');
    if (first < 0 || second < 0) break;
    bytes[offset] = ((first << 2) | (second >> 4)) & 0xff;
    offset += 1;
    if (third >= 0) {
      bytes[offset] = (((second & 15) << 4) | (third >> 2)) & 0xff;
      offset += 1;
    }
    if (fourth >= 0) {
      bytes[offset] = (((third & 3) << 6) | fourth) & 0xff;
      offset += 1;
    }
  }
  return offset === bytes.length ? bytes : bytes.subarray(0, offset);
}

function requireSubtle(): SubtleCrypto {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) throw new SyncError('SYNC_CRYPTO_UNAVAILABLE');
  return subtle;
}

function randomBytes(length: number): Uint8Array {
  const crypto = globalThis.crypto;
  if (!crypto?.getRandomValues) throw new SyncError('SYNC_CRYPTO_UNAVAILABLE');
  return crypto.getRandomValues(new Uint8Array(length));
}

async function deriveKey(
  passphrase: string,
  salt: Uint8Array,
  iterations: number,
): Promise<CryptoKey> {
  const subtle = requireSubtle();
  const material = await subtle.importKey(
    'raw',
    utf8Encode(passphrase) as BufferSource,
    'PBKDF2',
    false,
    ['deriveKey'],
  );
  return subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: salt as BufferSource,
      iterations,
      hash: 'SHA-256',
    },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

/** 远端文件编码：加密时包一层，未加密时直接放导出包。 */
export async function encodeWebDavPayload(
  bundle: ExportBundle,
  passphrase: string,
): Promise<string> {
  const secret = passphrase.trim();
  if (!secret) {
    return JSON.stringify({
      format: WEBDAV_SYNC_FORMAT,
      version: WEBDAV_SYNC_VERSION,
      encrypted: false,
      bundle,
    });
  }

  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const key = await deriveKey(secret, salt, PBKDF2_ITERATIONS);
  const cipher = await requireSubtle().encrypt(
    { name: 'AES-GCM', iv: iv as BufferSource },
    key,
    utf8Encode(serializeBundle(bundle)) as BufferSource,
  );

  return JSON.stringify({
    format: WEBDAV_SYNC_FORMAT,
    version: WEBDAV_SYNC_VERSION,
    encrypted: true,
    kdf: 'PBKDF2-SHA256',
    iterations: PBKDF2_ITERATIONS,
    salt: bytesToBase64(salt),
    iv: bytesToBase64(iv),
    data: bytesToBase64(new Uint8Array(cipher)),
  });
}

/** 兼容三种文件：同步包、手动放上来的 listdungeon.export 备份、旧版明文包。 */
export async function decodeWebDavPayload(
  text: string,
  passphrase: string,
): Promise<ExportBundle> {
  const raw = text.trim();
  if (!raw) throw new SyncError('SYNC_FORMAT_INVALID');

  let parsed: EncryptedEnvelope;
  try {
    parsed = JSON.parse(raw) as EncryptedEnvelope;
  } catch {
    throw new SyncError('SYNC_FORMAT_INVALID');
  }

  if (parsed?.format === 'listdungeon.export') {
    return parseBundle(raw);
  }
  if (parsed?.format !== WEBDAV_SYNC_FORMAT) {
    throw new SyncError('SYNC_FORMAT_INVALID');
  }
  if (Number(parsed.version) > WEBDAV_SYNC_VERSION) {
    throw new SyncError('SYNC_VERSION_UNSUPPORTED');
  }

  if (!parsed.encrypted) {
    if (!parsed.bundle || typeof parsed.bundle !== 'object') {
      throw new SyncError('SYNC_FORMAT_INVALID');
    }
    return parseBundle(JSON.stringify(parsed.bundle));
  }

  const secret = passphrase.trim();
  if (!secret) throw new SyncError('SYNC_PASSPHRASE_REQUIRED');

  try {
    const salt = base64ToBytes(String(parsed.salt ?? ''));
    const iv = base64ToBytes(String(parsed.iv ?? ''));
    const data = base64ToBytes(String(parsed.data ?? ''));
    const iterations = Number(parsed.iterations) || PBKDF2_ITERATIONS;
    const key = await deriveKey(secret, salt, iterations);
    const plain = await requireSubtle().decrypt(
      { name: 'AES-GCM', iv: iv as BufferSource },
      key,
      data as BufferSource,
    );
    return parseBundle(utf8Decode(new Uint8Array(plain)));
  } catch (error) {
    if (error instanceof SyncError) throw error;
    throw new SyncError('SYNC_DECRYPT_FAILED');
  }
}

/**
 * 内容哈希只算 data，不算 exportedAt / deviceId / appVersion，
 * 否则每次导出都会“看起来有变化”，导致无意义的上传。
 */
export async function bundleContentHash(bundle: ExportBundle): Promise<string> {
  const content = JSON.stringify(bundle.data ?? {});
  const subtle = globalThis.crypto?.subtle;
  if (subtle) {
    const digest = await subtle.digest(
      'SHA-256',
      utf8Encode(content) as BufferSource,
    );
    return Array.from(new Uint8Array(digest))
      .map((byte) => byte.toString(16).padStart(2, '0'))
      .join('');
  }
  return `fnv1a-${fnv1a(content)}`;
}

function fnv1a(text: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

export function isOk(status: number): boolean {
  return status >= 200 && status < 300;
}

export function httpError(status: number): SyncError {
  if (status === 401)
    return new SyncError('SYNC_AUTH_FAILED', undefined, status);
  if (status === 403) return new SyncError('SYNC_FORBIDDEN', undefined, status);
  if (status === 507) {
    return new SyncError('SYNC_QUOTA_EXCEEDED', undefined, status);
  }
  if (status >= 500) {
    return new SyncError('SYNC_SERVER_ERROR', undefined, status);
  }
  return new SyncError('SYNC_HTTP_ERROR', `HTTP ${status}`, status);
}

export async function ensureRemoteFolder(
  config: WebDavConfig,
  request: WebDavRequest,
): Promise<void> {
  for (const url of folderLevels(config)) {
    const response = await request({ method: 'MKCOL', url });
    // 已存在时不同服务端分别返回 405 / 301 / 409（父级已建好）
    if (
      isOk(response.status) ||
      response.status === 301 ||
      response.status === 405 ||
      response.status === 409
    ) {
      continue;
    }
    throw httpError(response.status);
  }
}

async function markSyncState(
  db: AppDatabase,
  now: number,
  error: string | null,
): Promise<void> {
  try {
    await db.write(async (tx) => {
      await tx.exec(
        `UPDATE sync_state SET last_sync_at = ?, last_error = ? WHERE id = 1`,
        [now, error],
      );
    });
  } catch {
    // 旧库没有 sync_state 时忽略，不影响同步本身
  }
}

export async function readWebDavSyncState(
  db: AppDatabase,
): Promise<WebDavSyncState> {
  try {
    return await db.read(async (tx) => {
      const row = await tx.get<{
        last_sync_at: number | null;
        last_error: string | null;
      }>('SELECT last_sync_at, last_error FROM sync_state WHERE id = 1');
      const traffic = await tx.get<{ value: string }>(
        'SELECT value FROM meta WHERE key = ?',
        [SYNC_TRAFFIC_META_KEY],
      );
      let lastUploadedBytes = 0;
      let lastDownloadedBytes = 0;
      if (traffic?.value) {
        try {
          const parsed = JSON.parse(traffic.value) as {
            uploadedBytes?: unknown;
            downloadedBytes?: unknown;
          };
          lastUploadedBytes = Math.max(0, Number(parsed.uploadedBytes) || 0);
          lastDownloadedBytes = Math.max(
            0,
            Number(parsed.downloadedBytes) || 0,
          );
        } catch {
          // 旧数据格式损坏时按 0 处理
        }
      }
      return {
        lastSyncAt: row?.last_sync_at ?? null,
        lastError: row?.last_error ?? null,
        lastUploadedBytes,
        lastDownloadedBytes,
      };
    });
  } catch {
    return {
      lastSyncAt: null,
      lastError: null,
      lastUploadedBytes: 0,
      lastDownloadedBytes: 0,
    };
  }
}

/**
 * 测试连接：创建文件夹并探测同步文件是否存在。
 * 成功返回 folderReady / fileExists，失败抛 SyncError。
 */
export async function testWebDav(options: {
  config: Partial<WebDavConfig>;
  request: WebDavRequest;
}): Promise<{ folderReady: boolean; fileExists: boolean }> {
  const config = normalizeWebDavConfig(options.config);
  assertWebDavConfig(config);
  await ensureRemoteFolder(config, options.request);

  const response = await options.request({
    method: 'GET',
    url: buildWebDavFileUrl(config),
  });
  if (response.status === 404) {
    return { folderReady: true, fileExists: false };
  }
  if (response.status === 200) {
    return { folderReady: true, fileExists: true };
  }
  throw httpError(response.status);
}

interface RemoteSnapshot {
  existed: boolean;
  bundle: ExportBundle | null;
  etag?: string;
  bytes: number;
}

async function readRemote(
  config: WebDavConfig,
  request: WebDavRequest,
): Promise<RemoteSnapshot> {
  const response = await request({
    method: 'GET',
    url: buildWebDavFileUrl(config),
  });
  if (response.status === 404) {
    return { existed: false, bundle: null, bytes: 0 };
  }
  if (!isOk(response.status)) throw httpError(response.status);
  return {
    existed: true,
    bundle: await decodeWebDavPayload(response.body, config.passphrase),
    etag: response.etag,
    bytes: byteLength(response.body),
  };
}

async function uploadBundle(
  config: WebDavConfig,
  request: WebDavRequest,
  bundle: ExportBundle,
  etag?: string,
): Promise<number> {
  const body = await encodeWebDavPayload(bundle, config.passphrase);
  const headers: Record<string, string> = {
    'Content-Type': 'application/json; charset=utf-8',
  };
  if (etag) headers['If-Match'] = etag;
  const response = await request({
    method: 'PUT',
    url: buildWebDavFileUrl(config),
    headers,
    body,
  });
  if (response.status === 412) {
    throw new SyncError('SYNC_CONFLICT', 'remote changed during upload', 412);
  }
  if (!isOk(response.status)) throw httpError(response.status);
  return byteLength(body);
}

export async function syncWithWebDav(options: {
  db: AppDatabase;
  ctx: CommandContext;
  config: Partial<WebDavConfig>;
  request: WebDavRequest;
}): Promise<WebDavSyncResult> {
  const config = normalizeWebDavConfig(options.config);
  assertWebDavConfig(config);
  await ensureRemoteFolder(config, options.request);

  try {
    // 412 说明另一端在下载和上传之间写了文件；重新拉取合并后再试一次。
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const localBefore = await exportBundle(options.db, options.ctx);
      const localHash = await bundleContentHash(localBefore);
      const remote = await readRemote(config, options.request);

      if (!remote.bundle) {
        const uploaded = await uploadBundle(
          config,
          options.request,
          localBefore,
        );
        await markSyncState(options.db, options.ctx.now, null);
        return {
          remoteExisted: false,
          pulled: false,
          pushed: true,
          imported: null,
          downloadedBytes: 0,
          uploadedBytes: uploaded,
        };
      }

      const remoteHash = await bundleContentHash(remote.bundle);
      if (remoteHash === localHash) {
        await markSyncState(options.db, options.ctx.now, null);
        return {
          remoteExisted: true,
          pulled: false,
          pushed: false,
          imported: null,
          downloadedBytes: remote.bytes,
          uploadedBytes: 0,
        };
      }

      const imported = await importBundle(options.db, remote.bundle, 'merge');
      const merged = await exportBundle(options.db, options.ctx);
      const mergedHash = await bundleContentHash(merged);

      if (mergedHash === remoteHash) {
        await markSyncState(options.db, options.ctx.now, null);
        return {
          remoteExisted: true,
          pulled: true,
          pushed: false,
          imported,
          downloadedBytes: remote.bytes,
          uploadedBytes: 0,
        };
      }

      try {
        const uploaded = await uploadBundle(
          config,
          options.request,
          merged,
          remote.etag,
        );
        await markSyncState(options.db, options.ctx.now, null);
        return {
          remoteExisted: true,
          pulled: true,
          pushed: true,
          imported,
          downloadedBytes: remote.bytes,
          uploadedBytes: uploaded,
        };
      } catch (error) {
        if (error instanceof SyncError && error.code === 'SYNC_CONFLICT') {
          continue;
        }
        throw error;
      }
    }

    throw new SyncError('SYNC_CONFLICT');
  } catch (error) {
    const code =
      error instanceof SyncError
        ? error.code
        : error instanceof Error
          ? error.message
          : String(error);
    await markSyncState(options.db, options.ctx.now, code);
    throw error;
  }
}
