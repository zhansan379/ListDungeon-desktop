import type { CommandContext } from '../commands/common';
import type { RawSql } from '../driver';
import type {
  ActionEventRow,
  CardRow,
  DeckGroupRow,
  DeckRow,
  FocusBreakRow,
  FocusSessionRow,
  MemoryStateRow,
  NoteGroupRow,
  NoteRow,
  OutboxRow,
  ReviewRow,
  TaskCompletionRow,
  TaskRow,
  TaskStepRow,
  TaskTagRow,
} from '../rows';
import type { AppDatabase } from '../sqlite/appDatabase';
import { SCHEMA_VERSION } from '../sqlite/migrate';
import { exportBundle, importBundle, type ExportBundle } from './exportImport';
import {
  assertWebDavConfig,
  buildWebDavFileUrl,
  buildWebDavFolderUrl,
  decodeWebDavPayload,
  encodeWebDavPayload,
  ensureRemoteFolder,
  httpError,
  isOk,
  normalizeWebDavConfig,
  SyncError,
  SYNC_TRAFFIC_META_KEY,
  type WebDavConfig,
  type WebDavRequest,
} from './webdavSync';

/**
 * 增量同步（按设备）：
 *
 * 每个设备只写自己的文件，互不覆盖：
 *   listdungeon-devices.json                 设备登记表（共享，ETag + 重试）
 *   listdungeon-<device>.manifest.json       该设备的快照序号 / 最新变更序号
 *   listdungeon-<device>.snapshot.json       周期性全量快照
 *   listdungeon-<device>.changes-<seq>.json  单次增量（仍复用导出包的格式）
 *
 * 拉取时只读其他设备的 manifest，然后下载 cursor 之后的 changes；
 * 如果 change 已被压缩掉，则改下载该设备的 snapshot。
 * 上传时把 outbox 里的实体/事件打包成一个 change；达到阈值后压缩成 snapshot。
 *
 * 远端仍是 WebDAV，所以 pull 和 push 都发生在同一次「立即同步」里。
 */

const REGISTRY_FILE = 'listdungeon-devices.json';
const REGISTRY_FORMAT = 'listdungeon.registry';
const MANIFEST_FORMAT = 'listdungeon.manifest';
const PEER_STATE_META_KEY = 'sync_peer_state';
const DEFAULT_SNAPSHOT_EVERY = 50;
const DEFAULT_SNAPSHOT_BYTES = 2 * 1024 * 1024;

interface DeviceManifest {
  format: typeof MANIFEST_FORMAT;
  version: 1;
  deviceId: string;
  appVersion?: string;
  snapshotSeq: number;
  latestSeq: number;
  snapshotAt: number | null;
  changesBytes: number;
  updatedAt: number;
}

interface DeviceRegistryEntry {
  appVersion?: string;
  lastSeenAt: number;
}

interface DeviceRegistry {
  format: typeof REGISTRY_FORMAT;
  version: 1;
  devices: Record<string, DeviceRegistryEntry>;
}

interface PeerState {
  appliedSeq: number;
  snapshotSeq: number;
}

type PeerStateMap = Record<string, PeerState>;

export interface IncrementalSyncOptions {
  db: AppDatabase;
  ctx: CommandContext;
  config: Partial<WebDavConfig>;
  request: WebDavRequest;
  /** 测试用：每 N 个 change 压缩一次快照 */
  snapshotEvery?: number;
  /** 测试用：累计 change 字节达到多少后压缩快照 */
  snapshotBytes?: number;
}

export interface IncrementalSyncResult {
  peers: number;
  pulled: boolean;
  pushed: boolean;
  pushedChanges: number;
  appliedChanges: number;
  snapshotUploaded: boolean;
  legacyImported: boolean;
  downloadedBytes: number;
  uploadedBytes: number;
  /** 当前版本无法打包、仍留在 outbox 的条目数 */
  unsupportedRefs: number;
}

function folderBase(config: WebDavConfig): string {
  return buildWebDavFolderUrl(config);
}

function registryUrl(config: WebDavConfig): string {
  return `${folderBase(config)}${REGISTRY_FILE}`;
}

function devicePrefix(config: WebDavConfig, deviceId: string): string {
  return `${folderBase(config)}listdungeon-${encodeURIComponent(deviceId)}`;
}

function manifestUrl(config: WebDavConfig, deviceId: string): string {
  return `${devicePrefix(config, deviceId)}.manifest.json`;
}

function snapshotUrl(config: WebDavConfig, deviceId: string): string {
  return `${devicePrefix(config, deviceId)}.snapshot.json`;
}

function changeUrl(
  config: WebDavConfig,
  deviceId: string,
  seq: number,
): string {
  return `${devicePrefix(config, deviceId)}.changes-${seq}.json`;
}

function textBytes(text: string): number {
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

function emptyDelta(): ExportBundle['data'] {
  return {
    task: [],
    taskCompletion: [],
    taskStep: [],
    taskTag: [],
    deckGroup: [],
    deck: [],
    card: [],
    memoryState: [],
    review: [],
    actionEvent: [],
    focusSession: [],
    focusBreak: [],
    noteGroup: [],
    note: [],
    deletedTaskTag: [],
  };
}

function hasDelta(data: ExportBundle['data']): boolean {
  return Object.values(data).some(
    (value) => Array.isArray(value) && value.length > 0,
  );
}

function toBundle(
  data: ExportBundle['data'],
  ctx: CommandContext,
): ExportBundle {
  return {
    format: 'listdungeon.export',
    schemaVersion: SCHEMA_VERSION,
    exportedAt: ctx.now,
    appVersion: ctx.appVersion,
    deviceId: ctx.deviceId,
    data,
  };
}

type AddRow = <T>(key: string, list: T[], row: T) => void;

interface OutboxRef {
  id: string;
  createdAt: number;
}

function createAddRow(): AddRow {
  const seen = new Set<string>();
  return <T>(key: string, list: T[], row: T): void => {
    if (seen.has(key)) return;
    seen.add(key);
    list.push(row);
  };
}

async function rowById<T>(
  tx: RawSql,
  table: string,
  column: string,
  value: string,
): Promise<T | undefined> {
  return tx.get<T>(`SELECT * FROM ${table} WHERE ${column} = ?`, [value]);
}

type AppendOutcome = 'packed' | 'skipped' | 'unsupported';

async function appendRef(
  tx: RawSql,
  data: ExportBundle['data'],
  kind: string,
  ref: string,
  add: AddRow,
): Promise<AppendOutcome> {
  if (kind === 'tag_delete') {
    const name = ref.trim();
    if (!name) return 'skipped';
    data.deletedTaskTag = data.deletedTaskTag ?? [];
    add(`deletedTag:${name}`, data.deletedTaskTag, name);
    return 'packed';
  }

  if (kind === 'event') {
    const event = await rowById<ActionEventRow>(
      tx,
      'action_event',
      'event_id',
      ref,
    );
    if (!event) return 'skipped';
    add(`event:${event.event_id}`, data.actionEvent, event);
    return 'packed';
  }

  if (ref.startsWith('taskStep:')) {
    const id = ref.slice('taskStep:'.length);
    const row = await rowById<TaskStepRow>(tx, 'task_step', 'id', id);
    if (!row) return 'skipped';
    add(`taskStep:${row.id}`, data.taskStep, row);
    return 'packed';
  }

  if (ref.startsWith('task_tag:')) {
    const name = ref.slice('task_tag:'.length);
    const row = await rowById<TaskTagRow>(tx, 'task_tag', 'name', name);
    if (!row) return 'skipped';
    add(`taskTag:${row.name}`, data.taskTag, row);
    return 'packed';
  }

  if (ref.startsWith('task:')) {
    const id = ref.slice('task:'.length);
    const row = await rowById<TaskRow>(tx, 'task', 'id', id);
    if (!row) return 'skipped';
    add(`task:${row.id}`, data.task, row);
    return 'packed';
  }

  if (ref.startsWith('completion:')) {
    const id = ref.slice('completion:'.length);
    const row = await rowById<TaskCompletionRow>(
      tx,
      'task_completion',
      'id',
      id,
    );
    if (!row) return 'skipped';
    add(`completion:${row.id}`, data.taskCompletion, row);
    return 'packed';
  }

  if (ref.startsWith('review:')) {
    const id = ref.slice('review:'.length);
    const row = await rowById<ReviewRow>(tx, 'review', 'id', id);
    if (!row) return 'skipped';
    add(`review:${row.id}`, data.review, row);
    return 'packed';
  }

  if (ref.startsWith('card:')) {
    const id = ref.slice('card:'.length);
    const card = await rowById<CardRow>(tx, 'card', 'id', id);
    if (!card) return 'skipped';
    add(`card:${card.id}`, data.card, card);
    const state = await rowById<MemoryStateRow>(
      tx,
      'memory_state',
      'card_id',
      id,
    );
    if (state) {
      add(`memoryState:${state.card_id}`, data.memoryState, state);
    }
    return 'packed';
  }

  if (ref.startsWith('deck_group:')) {
    const id = ref.slice('deck_group:'.length);
    const row = await rowById<DeckGroupRow>(tx, 'deck_group', 'id', id);
    if (!row) return 'skipped';
    add(`deckGroup:${row.id}`, data.deckGroup, row);
    return 'packed';
  }

  if (ref.startsWith('deck:')) {
    const id = ref.slice('deck:'.length);
    const row = await rowById<DeckRow>(tx, 'deck', 'id', id);
    if (!row) return 'skipped';
    add(`deck:${row.id}`, data.deck, row);
    return 'packed';
  }

  if (ref.startsWith('focusSession:')) {
    const id = ref.slice('focusSession:'.length);
    const row = await rowById<FocusSessionRow>(tx, 'focus_session', 'id', id);
    if (!row) return 'skipped';
    add(`focusSession:${row.id}`, data.focusSession, row);
    return 'packed';
  }

  if (ref.startsWith('focusBreak:')) {
    const id = ref.slice('focusBreak:'.length);
    const row = await rowById<FocusBreakRow>(tx, 'focus_break', 'id', id);
    if (!row) return 'skipped';
    add(`focusBreak:${row.id}`, data.focusBreak, row);
    return 'packed';
  }

  if (ref.startsWith('noteGroup:')) {
    const id = ref.slice('noteGroup:'.length);
    const row = await rowById<NoteGroupRow>(tx, 'note_group', 'id', id);
    if (!row) return 'skipped';
    data.noteGroup = data.noteGroup ?? [];
    add(`noteGroup:${row.id}`, data.noteGroup, row);
    return 'packed';
  }

  if (ref.startsWith('note:')) {
    const id = ref.slice('note:'.length);
    const row = await rowById<NoteRow>(tx, 'note', 'id', id);
    if (!row) return 'skipped';
    data.note = data.note ?? [];
    add(`note:${row.id}`, data.note, row);
    return 'packed';
  }

  // 未知 ref：保留在 outbox 里，等升级后的版本处理，绝不静默丢弃
  return 'unsupported';
}

interface DeltaBundle {
  data: ExportBundle['data'];
  /** 同步期间可能被本地写入推进；清空时用它判断是否被再次修改 */
  outbox: OutboxRef[];
  /** 本次已正确打包或确认无需上传的条目，推送成功后可以清空 */
  clearable: OutboxRef[];
  /** 当前版本不认识的条目：保留在 outbox，等升级后再发 */
  unsupported: OutboxRef[];
}

async function collectDelta(db: AppDatabase): Promise<DeltaBundle> {
  return db.read(async (tx) => {
    const outbox = await tx.all<OutboxRow>(
      'SELECT * FROM outbox ORDER BY created_at ASC, id ASC',
    );
    const data = emptyDelta();
    const add = createAddRow();
    const clearable: OutboxRef[] = [];
    const unsupported: OutboxRef[] = [];
    for (const item of outbox) {
      const ref: OutboxRef = {
        id: item.id,
        createdAt: Number(item.created_at) || 0,
      };
      const outcome = await appendRef(tx, data, item.kind, item.ref_id, add);
      // 未知 kind 保留，避免旧版本代码把新功能的 outbox 静默清空
      if (outcome === 'unsupported') unsupported.push(ref);
      else clearable.push(ref);
    }
    return {
      data,
      outbox: outbox.map((item) => ({
        id: item.id,
        createdAt: Number(item.created_at) || 0,
      })),
      clearable,
      unsupported,
    };
  });
}

async function readOutboxRefs(db: AppDatabase): Promise<OutboxRef[]> {
  return db.read(async (tx) => {
    const rows = await tx.all<{ id: string; created_at: number }>(
      'SELECT id, created_at FROM outbox',
    );
    return rows.map((row) => ({
      id: row.id,
      createdAt: Number(row.created_at) || 0,
    }));
  });
}

async function clearOutbox(db: AppDatabase, refs: OutboxRef[]): Promise<void> {
  if (refs.length === 0) return;
  await db.write(async (tx) => {
    for (const ref of refs) {
      // 只删除同步期间没有再次改过的行；如果 created_at 变了，留给下一次同步
      await tx.exec('DELETE FROM outbox WHERE id = ? AND created_at = ?', [
        ref.id,
        ref.createdAt,
      ]);
    }
  });
}

/** 记下无法打包的条目，留在队列里等升级后的版本重试。 */
async function markOutboxUnsupported(
  db: AppDatabase,
  refs: OutboxRef[],
): Promise<void> {
  if (refs.length === 0) return;
  await db.write(async (tx) => {
    for (const ref of refs) {
      await tx.exec(
        `UPDATE outbox
            SET attempts = attempts + 1, last_error = ?
          WHERE id = ? AND created_at = ?`,
        ['SYNC_REF_UNSUPPORTED', ref.id, ref.createdAt],
      );
    }
  });
}

async function readPeerStates(db: AppDatabase): Promise<PeerStateMap> {
  return db.read(async (tx) => {
    const row = await tx.get<{ value: string }>(
      'SELECT value FROM meta WHERE key = ?',
      [PEER_STATE_META_KEY],
    );
    if (!row) return {};
    try {
      const parsed = JSON.parse(row.value) as PeerStateMap;
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      return {};
    }
  });
}

async function writePeerStates(
  db: AppDatabase,
  states: PeerStateMap,
): Promise<void> {
  await db.write(async (tx) => {
    await tx.exec(
      `INSERT INTO meta(key, value) VALUES (?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
      [PEER_STATE_META_KEY, JSON.stringify(states)],
    );
  });
}

async function markSyncState(
  db: AppDatabase,
  now: number,
  error: string | null,
  traffic?: { uploadedBytes: number; downloadedBytes: number },
): Promise<void> {
  try {
    await db.write(async (tx) => {
      await tx.exec(
        `UPDATE sync_state SET last_sync_at = ?, last_error = ? WHERE id = 1`,
        [now, error],
      );
      if (traffic) {
        await tx.exec(
          `INSERT INTO meta(key, value) VALUES (?, ?)
           ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
          [SYNC_TRAFFIC_META_KEY, JSON.stringify(traffic)],
        );
      }
    });
  } catch {
    // sync_state 不可用时不影响同步
  }
}

function parseManifest(text: string): DeviceManifest | null {
  try {
    const value = JSON.parse(text) as Partial<DeviceManifest>;
    if (value?.format !== MANIFEST_FORMAT) return null;
    if (typeof value.deviceId !== 'string') return null;
    return {
      format: MANIFEST_FORMAT,
      version: 1,
      deviceId: value.deviceId,
      appVersion:
        typeof value.appVersion === 'string' ? value.appVersion : undefined,
      snapshotSeq: Math.max(0, Number(value.snapshotSeq) || 0),
      latestSeq: Math.max(0, Number(value.latestSeq) || 0),
      snapshotAt:
        typeof value.snapshotAt === 'number' ? value.snapshotAt : null,
      changesBytes: Math.max(0, Number(value.changesBytes) || 0),
      updatedAt: Number(value.updatedAt) || 0,
    };
  } catch {
    return null;
  }
}

function parseRegistry(text: string): DeviceRegistry | null {
  try {
    const value = JSON.parse(text) as Partial<DeviceRegistry>;
    if (value?.format !== REGISTRY_FORMAT) return null;
    if (!value.devices || typeof value.devices !== 'object') return null;
    return {
      format: REGISTRY_FORMAT,
      version: 1,
      devices: value.devices as Record<string, DeviceRegistryEntry>,
    };
  } catch {
    return null;
  }
}

async function putText(
  url: string,
  body: string,
  request: WebDavRequest,
  etag?: string,
): Promise<{ status: number; etag?: string }> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json; charset=utf-8',
  };
  if (etag) headers['If-Match'] = etag;
  const response = await request({
    method: 'PUT',
    url,
    headers,
    body,
  });
  return { status: response.status, etag: response.etag };
}

async function deleteFile(url: string, request: WebDavRequest): Promise<void> {
  try {
    const response = await request({ method: 'DELETE', url });
    if (response.status === 404 || isOk(response.status)) return;
  } catch {
    // 删除旧 change 失败不影响同步，下次压缩再试
  }
}

async function readManifest(
  config: WebDavConfig,
  deviceId: string,
  request: WebDavRequest,
): Promise<{ manifest: DeviceManifest | null; etag?: string }> {
  const response = await request({
    method: 'GET',
    url: manifestUrl(config, deviceId),
  });
  if (response.status === 404) return { manifest: null };
  if (!isOk(response.status)) throw httpError(response.status);
  const manifest = parseManifest(response.body);
  if (!manifest) throw new SyncError('SYNC_FORMAT_INVALID');
  return { manifest, etag: response.etag };
}

async function readRegistry(
  config: WebDavConfig,
  request: WebDavRequest,
): Promise<{ registry: DeviceRegistry | null; etag?: string }> {
  const response = await request({
    method: 'GET',
    url: registryUrl(config),
  });
  if (response.status === 404) return { registry: null };
  if (!isOk(response.status)) throw httpError(response.status);
  const registry = parseRegistry(response.body);
  if (!registry) throw new SyncError('SYNC_FORMAT_INVALID');
  return { registry, etag: response.etag };
}

async function ensureRegistry(
  config: WebDavConfig,
  ctx: CommandContext,
  request: WebDavRequest,
): Promise<DeviceRegistry> {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const { registry, etag } = await readRegistry(config, request);
    const next: DeviceRegistry = registry ?? {
      format: REGISTRY_FORMAT,
      version: 1,
      devices: {},
    };
    const existing = next.devices[ctx.deviceId];
    if (existing && existing.appVersion === ctx.appVersion) {
      // 登记表只在首次出现或版本变化时写入，避免每次同步都产生一次 PUT
      return next;
    }
    next.devices[ctx.deviceId] = {
      appVersion: ctx.appVersion,
      lastSeenAt: ctx.now,
    };
    const put = await putText(
      registryUrl(config),
      JSON.stringify(next),
      request,
      etag,
    );
    if (isOk(put.status)) return next;
    if (put.status === 412 && attempt < 2) continue;
    throw httpError(put.status);
  }
  throw new SyncError('SYNC_CONFLICT');
}

interface PullOutcome {
  appliedChanges: number;
  pulled: boolean;
  downloadedBytes: number;
}

async function pullPeer(options: {
  db: AppDatabase;
  ctx: CommandContext;
  config: WebDavConfig;
  request: WebDavRequest;
  peerId: string;
  state: PeerState;
}): Promise<{ outcome: PullOutcome; state: PeerState }> {
  const { db, config, request, peerId } = options;
  const { manifest } = await readManifest(config, peerId, request);
  if (!manifest || manifest.latestSeq <= 0) {
    return {
      outcome: { appliedChanges: 0, pulled: false, downloadedBytes: 0 },
      state: options.state,
    };
  }

  let appliedSeq = options.state.appliedSeq;
  let snapshotSeq = options.state.snapshotSeq;
  let appliedChanges = 0;
  let pulled = false;
  let downloadedBytes = 0;

  const applyBundle = async (body: string): Promise<void> => {
    const bundle = await decodeWebDavPayload(body, config.passphrase);
    await importBundle(db, bundle, 'merge');
    appliedChanges += 1;
    pulled = true;
    downloadedBytes += textBytes(body);
  };

  const fetchSnapshot = async (): Promise<boolean> => {
    const response = await request({
      method: 'GET',
      url: snapshotUrl(config, peerId),
    });
    if (response.status === 404) return false;
    if (!isOk(response.status)) throw httpError(response.status);
    await applyBundle(response.body);
    appliedSeq = manifest.snapshotSeq;
    snapshotSeq = manifest.snapshotSeq;
    return true;
  };

  if (manifest.snapshotSeq > 0 && appliedSeq < manifest.snapshotSeq) {
    const ok = await fetchSnapshot();
    if (!ok) {
      return {
        outcome: { appliedChanges, pulled, downloadedBytes },
        state: { appliedSeq, snapshotSeq },
      };
    }
  }

  let guard = 0;
  while (appliedSeq < manifest.latestSeq && guard < 1000) {
    const seq = appliedSeq + 1;
    const response = await request({
      method: 'GET',
      url: changeUrl(config, peerId, seq),
    });
    if (response.status === 404) {
      // 这一条已被对端压缩进 snapshot，直接拉 snapshot 再继续
      if (manifest.snapshotSeq >= seq) {
        const ok = await fetchSnapshot();
        if (ok) continue;
      }
      break;
    }
    if (!isOk(response.status)) throw httpError(response.status);
    await applyBundle(response.body);
    appliedSeq = seq;
    guard += 1;
  }

  return {
    outcome: { appliedChanges, pulled, downloadedBytes },
    state: { appliedSeq, snapshotSeq },
  };
}

interface PushOutcome {
  pushed: boolean;
  pushedChanges: number;
  snapshotUploaded: boolean;
  uploadedBytes: number;
  /** 当前版本无法打包、仍留在 outbox 的条目数 */
  unsupportedRefs: number;
}

async function pushOwnChanges(options: {
  db: AppDatabase;
  ctx: CommandContext;
  config: WebDavConfig;
  request: WebDavRequest;
  snapshotEvery: number;
  snapshotBytes: number;
}): Promise<PushOutcome> {
  const { db, ctx, config, request } = options;
  const self = ctx.deviceId;
  const { manifest, etag } = await readManifest(config, self, request);
  const firstSync = !manifest || manifest.snapshotSeq <= 0;
  let delta: DeltaBundle;
  if (firstSync) {
    // 首次同步上传全量快照，快照覆盖所有数据，因此可以清空整个 outbox
    const refs = await readOutboxRefs(db);
    delta = {
      data: emptyDelta(),
      outbox: refs,
      clearable: refs,
      unsupported: [],
    };
  } else {
    delta = await collectDelta(db);
  }
  const deltaContent = hasDelta(delta.data);

  if (firstSync || !manifest) {
    const bundle = await exportBundle(db, ctx, {
      includeDeletedTags: true,
    });
    const body = await encodeWebDavPayload(bundle, config.passphrase);
    const put = await putText(snapshotUrl(config, self), body, request);
    if (!isOk(put.status)) throw httpError(put.status);

    const nextManifest: DeviceManifest = {
      format: MANIFEST_FORMAT,
      version: 1,
      deviceId: self,
      appVersion: ctx.appVersion,
      snapshotSeq: 1,
      latestSeq: 1,
      snapshotAt: ctx.now,
      changesBytes: 0,
      updatedAt: ctx.now,
    };
    const manifestPut = await putText(
      manifestUrl(config, self),
      JSON.stringify(nextManifest),
      request,
    );
    if (!isOk(manifestPut.status)) throw httpError(manifestPut.status);

    await clearOutbox(db, delta.outbox);
    return {
      pushed: true,
      pushedChanges: 0,
      snapshotUploaded: true,
      uploadedBytes: textBytes(body),
      unsupportedRefs: 0,
    };
  }

  if (!deltaContent) {
    await clearOutbox(db, delta.clearable);
    await markOutboxUnsupported(db, delta.unsupported);
    return {
      pushed: false,
      pushedChanges: 0,
      snapshotUploaded: false,
      uploadedBytes: 0,
      unsupportedRefs: delta.unsupported.length,
    };
  }

  const seq = manifest.latestSeq + 1;
  const body = await encodeWebDavPayload(
    toBundle(delta.data, ctx),
    config.passphrase,
  );
  const put = await putText(changeUrl(config, self, seq), body, request);
  if (!isOk(put.status)) throw httpError(put.status);

  let nextManifest: DeviceManifest = {
    ...manifest,
    appVersion: ctx.appVersion,
    latestSeq: seq,
    changesBytes: manifest.changesBytes + textBytes(body),
    updatedAt: ctx.now,
  };
  const manifestPut = await putText(
    manifestUrl(config, self),
    JSON.stringify(nextManifest),
    request,
    etag,
  );
  if (!isOk(manifestPut.status)) throw httpError(manifestPut.status);

  await clearOutbox(db, delta.clearable);
  await markOutboxUnsupported(db, delta.unsupported);
  let uploadedBytes = textBytes(body);
  let snapshotUploaded = false;

  if (
    nextManifest.latestSeq - nextManifest.snapshotSeq >=
      options.snapshotEvery ||
    nextManifest.changesBytes >= options.snapshotBytes
  ) {
    const snapshot = await exportBundle(db, ctx, {
      includeDeletedTags: true,
    });
    const snapshotBody = await encodeWebDavPayload(snapshot, config.passphrase);
    const snapshotPut = await putText(
      snapshotUrl(config, self),
      snapshotBody,
      request,
    );
    if (!isOk(snapshotPut.status)) throw httpError(snapshotPut.status);

    nextManifest = {
      ...nextManifest,
      snapshotSeq: nextManifest.latestSeq,
      snapshotAt: ctx.now,
      changesBytes: 0,
    };
    const compactPut = await putText(
      manifestUrl(config, self),
      JSON.stringify(nextManifest),
      request,
    );
    if (!isOk(compactPut.status)) throw httpError(compactPut.status);

    for (let index = 1; index <= nextManifest.snapshotSeq; index += 1) {
      await deleteFile(changeUrl(config, self, index), request);
    }
    snapshotUploaded = true;
    uploadedBytes += textBytes(snapshotBody);
  }

  return {
    pushed: true,
    pushedChanges: 1,
    snapshotUploaded,
    uploadedBytes,
    unsupportedRefs: delta.unsupported.length,
  };
}

export async function testIncrementalWebDav(options: {
  config: Partial<WebDavConfig>;
  request: WebDavRequest;
}): Promise<{ folderReady: boolean; fileExists: boolean }> {
  const config = normalizeWebDavConfig(options.config);
  assertWebDavConfig(config);
  await ensureRemoteFolder(config, options.request);

  const { registry } = await readRegistry(config, options.request);
  if (registry) return { folderReady: true, fileExists: true };

  const legacy = await options.request({
    method: 'GET',
    url: buildWebDavFileUrl(config),
  });
  if (legacy.status === 200) return { folderReady: true, fileExists: true };
  if (legacy.status !== 404) throw httpError(legacy.status);
  return { folderReady: true, fileExists: false };
}

export async function syncIncremental(
  options: IncrementalSyncOptions,
): Promise<IncrementalSyncResult> {
  const config = normalizeWebDavConfig(options.config);
  assertWebDavConfig(config);
  await ensureRemoteFolder(config, options.request);

  const snapshotEvery = options.snapshotEvery ?? DEFAULT_SNAPSHOT_EVERY;
  const snapshotBytes = options.snapshotBytes ?? DEFAULT_SNAPSHOT_BYTES;

  try {
    let legacyImported = false;
    let downloadedBytes = 0;

    const { registry } = await readRegistry(config, options.request);
    if (!registry) {
      // 从旧版单文件同步升级：先把老的 listdungeon-sync.json 并进来
      const legacy = await options.request({
        method: 'GET',
        url: buildWebDavFileUrl(config),
      });
      if (legacy.status === 200) {
        const bundle = await decodeWebDavPayload(
          legacy.body,
          config.passphrase,
        );
        await importBundle(options.db, bundle, 'merge');
        legacyImported = true;
        downloadedBytes += textBytes(legacy.body);
      } else if (legacy.status !== 404) {
        throw httpError(legacy.status);
      }
    }

    const devices = await ensureRegistry(config, options.ctx, options.request);
    const peerIds = Object.keys(devices.devices).filter(
      (id) => id !== options.ctx.deviceId,
    );

    const peerStates = await readPeerStates(options.db);
    let pulled = legacyImported;
    let appliedChanges = 0;

    for (const peerId of peerIds) {
      const state = peerStates[peerId] ?? { appliedSeq: 0, snapshotSeq: 0 };
      const result = await pullPeer({
        db: options.db,
        ctx: options.ctx,
        config,
        request: options.request,
        peerId,
        state,
      });
      peerStates[peerId] = result.state;
      pulled = pulled || result.outcome.pulled;
      appliedChanges += result.outcome.appliedChanges;
      downloadedBytes += result.outcome.downloadedBytes;
    }

    await writePeerStates(options.db, peerStates);

    const push = await pushOwnChanges({
      db: options.db,
      ctx: options.ctx,
      config,
      request: options.request,
      snapshotEvery,
      snapshotBytes,
    });

    await markSyncState(options.db, options.ctx.now, null, {
      uploadedBytes: push.uploadedBytes,
      downloadedBytes,
    });

    return {
      peers: peerIds.length,
      pulled,
      pushed: push.pushed,
      pushedChanges: push.pushedChanges,
      appliedChanges,
      snapshotUploaded: push.snapshotUploaded,
      legacyImported,
      downloadedBytes,
      uploadedBytes: push.uploadedBytes,
      unsupportedRefs: push.unsupportedRefs,
    };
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

export interface SnapshotRebuildResult {
  uploadedBytes: number;
  seq: number;
  snapshotAt: number;
  clearedOutbox: number;
}

/**
 * 强制上传一份完整快照。
 *
 * 用于补传「历史数据从未进入 outbox」的情况（旧版本写入、批量导入、迁移补数据）。
 * 关键点：manifest 的 snapshotSeq/latestSeq 必须**向前**推进，
 * 如果重写成 1，已经 appliedSeq>=1 的对端会认为快照已读，永远不再下载。
 */
export async function rebuildSnapshot(
  options: IncrementalSyncOptions,
): Promise<SnapshotRebuildResult> {
  const config = normalizeWebDavConfig(options.config);
  assertWebDavConfig(config);
  await ensureRemoteFolder(config, options.request);
  await ensureRegistry(config, options.ctx, options.request);

  const self = options.ctx.deviceId;
  // 先记录 outbox：导出之后才写入的改动会保留下来，下次同步继续上传
  const pending = await readOutboxRefs(options.db);
  const bundle = await exportBundle(options.db, options.ctx, {
    includeDeletedTags: true,
  });
  const body = await encodeWebDavPayload(bundle, config.passphrase);

  const put = await putText(snapshotUrl(config, self), body, options.request);
  if (!isOk(put.status)) throw httpError(put.status);

  for (let attempt = 0; attempt < 3; attempt += 1) {
    const { manifest, etag } = await readManifest(
      config,
      self,
      options.request,
    );
    const base = Math.max(
      Number(manifest?.latestSeq ?? 0),
      Number(manifest?.snapshotSeq ?? 0),
    );
    const seq = base + 1;
    const nextManifest: DeviceManifest = {
      format: MANIFEST_FORMAT,
      version: 1,
      deviceId: self,
      appVersion: options.ctx.appVersion,
      snapshotSeq: seq,
      latestSeq: seq,
      snapshotAt: options.ctx.now,
      changesBytes: 0,
      updatedAt: options.ctx.now,
    };
    const manifestPut = await putText(
      manifestUrl(config, self),
      JSON.stringify(nextManifest),
      options.request,
      etag,
    );
    if (!isOk(manifestPut.status)) {
      if (manifestPut.status === 412 && attempt < 2) continue;
      throw httpError(manifestPut.status);
    }

    for (let index = 1; index < seq; index += 1) {
      await deleteFile(changeUrl(config, self, index), options.request);
    }
    // 快照已包含全部数据，outbox 可以清空
    await clearOutbox(options.db, pending);
    const uploadedBytes = textBytes(body);
    await markSyncState(options.db, options.ctx.now, null, {
      uploadedBytes,
      downloadedBytes: 0,
    });

    return {
      uploadedBytes,
      seq,
      snapshotAt: options.ctx.now,
      clearedOutbox: pending.length,
    };
  }

  throw new SyncError('SYNC_CONFLICT');
}
