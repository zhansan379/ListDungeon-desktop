import { describe, expect, it } from 'vitest';
import {
  createCard,
  createDeck,
  recordReview,
} from '../src/data/commands/skillCommands';
import { completeTask, createTask } from '../src/data/commands/taskCommands';
import {
  createTaskTag,
  deleteTaskTag,
  listTaskTags,
} from '../src/data/services/tagService';
import {
  createNote,
  createNoteGroup,
  deleteNoteGroup,
  listNoteGroups,
  listNotes,
  setNotePlacements,
  updateNote,
} from '../src/data/services/noteService';
import { exportBundle } from '../src/data/transfer/exportImport';
import {
  rebuildSnapshot,
  syncIncremental,
  testIncrementalWebDav,
} from '../src/data/transfer/incrementalSync';
import {
  buildWebDavFileUrl,
  encodeWebDavPayload,
  normalizeWebDavConfig,
  readWebDavSyncState,
  type WebDavRequest,
  type WebDavRequestInit,
  type WebDavResponse,
} from '../src/data/transfer/webdavSync';
import { ctxAt, openTestDb, T0 } from './helpers/testDb';

const CONFIG = normalizeWebDavConfig({
  server: 'https://dav.example.com/dav',
  username: 'user@example.com',
  password: 'app-password',
  folder: 'ListDungeon',
});

interface StoredFile {
  body: string;
  etag: string;
}

class FakeWebDav {
  readonly files = new Map<string, StoredFile>();
  readonly requests: Array<{ method: string; url: string }> = [];
  private seq = 0;

  private nextEtag(): string {
    this.seq += 1;
    return `"v${this.seq}"`;
  }

  request: WebDavRequest = async (
    init: WebDavRequestInit,
  ): Promise<WebDavResponse> => {
    this.requests.push({ method: init.method, url: init.url });
    if (init.method === 'MKCOL') return { status: 201, body: '' };

    if (init.method === 'GET') {
      const file = this.files.get(init.url);
      if (!file) return { status: 404, body: '' };
      return { status: 200, body: file.body, etag: file.etag };
    }

    if (init.method === 'PUT') {
      const ifMatch = init.headers?.['If-Match'];
      const current = this.files.get(init.url);
      if (ifMatch && ifMatch !== current?.etag) {
        return { status: 412, body: '' };
      }
      const etag = this.nextEtag();
      this.files.set(init.url, { body: init.body ?? '', etag });
      return { status: 201, body: '', etag };
    }

    if (init.method === 'DELETE') {
      if (!this.files.has(init.url)) return { status: 404, body: '' };
      this.files.delete(init.url);
      return { status: 204, body: '' };
    }

    return { status: 500, body: '' };
  };

  body(url: string): string | undefined {
    return this.files.get(url)?.body;
  }

  manifest(deviceId: string): Record<string, unknown> | null {
    const body = this.body(
      `${CONFIG.server}/${CONFIG.folder}/listdungeon-${deviceId}.manifest.json`,
    );
    return body ? (JSON.parse(body) as Record<string, unknown>) : null;
  }

  snapshotPath(deviceId: string): string {
    return `${CONFIG.server}/${CONFIG.folder}/listdungeon-${deviceId}.snapshot.json`;
  }

  changePath(deviceId: string, seq: number): string {
    return `${CONFIG.server}/${CONFIG.folder}/listdungeon-${deviceId}.changes-${seq}.json`;
  }

  countMethod(method: string): number {
    return this.requests.filter((item) => item.method === method).length;
  }

  countMethodFor(method: string, fragment: string): number {
    return this.requests.filter(
      (item) => item.method === method && item.url.includes(fragment),
    ).length;
  }
}

async function sync(
  db: Awaited<ReturnType<typeof openTestDb>>['db'],
  deviceId: string,
  now: number,
  server: FakeWebDav,
  extra: { snapshotEvery?: number; snapshotBytes?: number } = {},
) {
  return syncIncremental({
    db,
    ctx: ctxAt(now, { deviceId }),
    config: CONFIG,
    request: server.request,
    ...extra,
  });
}

describe('incremental WebDAV sync', () => {
  it('seeds a snapshot and lets the second device pull it', async () => {
    const server = new FakeWebDav();
    const { db: deviceA } = await openTestDb('dev-a');
    await createTask(deviceA, ctxAt(T0, { deviceId: 'dev-a' }), {
      title: '桌面任务',
    });

    const first = await sync(deviceA, 'dev-a', T0 + 1_000, server);
    expect(first).toMatchObject({
      pushed: true,
      snapshotUploaded: true,
      legacyImported: false,
    });
    expect(first.uploadedBytes).toBeGreaterThan(0);
    const firstState = await readWebDavSyncState(deviceA);
    expect(firstState.lastUploadedBytes).toBe(first.uploadedBytes);
    expect(firstState.lastDownloadedBytes).toBe(first.downloadedBytes);
    expect(server.manifest('dev-a')).toMatchObject({
      snapshotSeq: 1,
      latestSeq: 1,
    });

    const { db: deviceB } = await openTestDb('dev-b');
    const second = await sync(deviceB, 'dev-b', T0 + 2_000, server);
    expect(second.pulled).toBe(true);
    expect(second.downloadedBytes).toBeGreaterThan(0);

    const titles = await deviceB.read((tx) =>
      tx.all<{ title: string }>('SELECT title FROM task'),
    );
    expect(titles.map((task) => task.title)).toEqual(['桌面任务']);
  });

  it('sends only a small change after the snapshot', async () => {
    const server = new FakeWebDav();
    const { db: deviceA } = await openTestDb('dev-a');
    const { db: deviceB } = await openTestDb('dev-b');
    await createTask(deviceA, ctxAt(T0, { deviceId: 'dev-a' }), {
      title: '初始任务',
    });
    await sync(deviceA, 'dev-a', T0 + 1_000, server);
    await sync(deviceB, 'dev-b', T0 + 2_000, server);

    server.requests.length = 0;
    await createTask(deviceA, ctxAt(T0 + 3_000, { deviceId: 'dev-a' }), {
      title: '增量任务',
    });
    const pushed = await sync(deviceA, 'dev-a', T0 + 4_000, server);
    expect(pushed).toMatchObject({ pushed: true, pushedChanges: 1 });
    expect(server.files.has(server.changePath('dev-a', 2))).toBe(true);
    // 没有重新上传快照
    expect(server.countMethodFor('PUT', 'snapshot.json')).toBe(0);

    server.requests.length = 0;
    const pulled = await sync(deviceB, 'dev-b', T0 + 5_000, server);
    expect(pulled).toMatchObject({ pulled: true, appliedChanges: 1 });
    expect(server.countMethodFor('GET', 'snapshot.json')).toBe(0);
    expect(server.countMethodFor('GET', 'changes-2.json')).toBe(1);

    const titles = await deviceB.read((tx) =>
      tx.all<{ title: string }>('SELECT title FROM task ORDER BY title'),
    );
    expect(titles.map((task) => task.title)).toEqual(['初始任务', '增量任务']);
  });

  it('converges when both devices edit while offline', async () => {
    const server = new FakeWebDav();
    const { db: deviceA } = await openTestDb('dev-a');
    const { db: deviceB } = await openTestDb('dev-b');
    await createTask(deviceA, ctxAt(T0, { deviceId: 'dev-a' }), {
      title: '种子',
    });
    await sync(deviceA, 'dev-a', T0 + 1_000, server);
    await sync(deviceB, 'dev-b', T0 + 2_000, server);

    await createTask(deviceA, ctxAt(T0 + 3_000, { deviceId: 'dev-a' }), {
      title: 'A 新增',
    });
    await createTask(deviceB, ctxAt(T0 + 4_000, { deviceId: 'dev-b' }), {
      title: 'B 新增',
    });

    await sync(deviceA, 'dev-a', T0 + 5_000, server);
    await sync(deviceB, 'dev-b', T0 + 6_000, server);
    await sync(deviceA, 'dev-a', T0 + 7_000, server);

    for (const db of [deviceA, deviceB]) {
      const titles = await db.read((tx) =>
        tx.all<{ title: string }>('SELECT title FROM task ORDER BY title'),
      );
      expect(titles.map((task) => task.title)).toEqual([
        'A 新增',
        'B 新增',
        '种子',
      ]);
    }
  });

  it('compacts changes into a snapshot and deletes old change files', async () => {
    const server = new FakeWebDav();
    const { db: deviceA } = await openTestDb('dev-a');
    await createTask(deviceA, ctxAt(T0, { deviceId: 'dev-a' }), {
      title: '零点',
    });
    await sync(deviceA, 'dev-a', T0 + 1_000, server, { snapshotEvery: 2 });

    await createTask(deviceA, ctxAt(T0 + 2_000, { deviceId: 'dev-a' }), {
      title: '变更一',
    });
    await sync(deviceA, 'dev-a', T0 + 3_000, server, { snapshotEvery: 2 });
    await createTask(deviceA, ctxAt(T0 + 4_000, { deviceId: 'dev-a' }), {
      title: '变更二',
    });
    const compacted = await sync(deviceA, 'dev-a', T0 + 5_000, server, {
      snapshotEvery: 2,
    });
    expect(compacted.snapshotUploaded).toBe(true);

    const manifest = server.manifest('dev-a');
    expect(manifest?.snapshotSeq).toBe(manifest?.latestSeq);
    expect(Number(manifest?.snapshotSeq)).toBeGreaterThan(1);
    expect(server.files.has(server.changePath('dev-a', 1))).toBe(false);
    expect(server.files.has(server.changePath('dev-a', 2))).toBe(false);

    const { db: deviceC } = await openTestDb('dev-c');
    const pulled = await sync(deviceC, 'dev-c', T0 + 6_000, server, {
      snapshotEvery: 2,
    });
    expect(pulled.pulled).toBe(true);
    const titles = await deviceC.read((tx) =>
      tx.all<{ title: string }>('SELECT title FROM task ORDER BY title'),
    );
    expect(titles.map((task) => task.title)).toEqual([
      '变更一',
      '变更二',
      '零点',
    ]);
  });

  it('imports the legacy single-file sync before creating a registry', async () => {
    const server = new FakeWebDav();
    const { db: source } = await openTestDb('legacy-source');
    await createTask(source, ctxAt(T0, { deviceId: 'legacy-source' }), {
      title: '旧版数据',
    });
    const legacyBundle = await exportBundle(source, ctxAt(T0 + 1_000));
    server.files.set(buildWebDavFileUrl(CONFIG), {
      body: await encodeWebDavPayload(legacyBundle, ''),
      etag: '"legacy"',
    });

    const { db: deviceA } = await openTestDb('dev-a');
    const result = await sync(deviceA, 'dev-a', T0 + 2_000, server);
    expect(result.legacyImported).toBe(true);
    expect(result.pushed).toBe(true);

    const titles = await deviceA.read((tx) =>
      tx.all<{ title: string }>('SELECT title FROM task'),
    );
    expect(titles.map((task) => task.title)).toEqual(['旧版数据']);
  });

  it('propagates tag deletion through tag_delete tombstones', async () => {
    const server = new FakeWebDav();
    const { db: deviceA } = await openTestDb('dev-a');
    const { db: deviceB } = await openTestDb('dev-b');
    await createTaskTag(deviceA, '临时标签', 'blue');
    await sync(deviceA, 'dev-a', T0 + 1_000, server);
    await sync(deviceB, 'dev-b', T0 + 2_000, server);

    let tags = await listTaskTags(deviceB);
    expect(tags.map((tag) => tag.name)).toEqual(['临时标签']);

    await deleteTaskTag(deviceA, '临时标签');
    await sync(deviceA, 'dev-a', T0 + 3_000, server);
    await sync(deviceB, 'dev-b', T0 + 4_000, server);

    tags = await listTaskTags(deviceB);
    expect(tags.map((tag) => tag.name)).toEqual([]);
  });

  it('keeps tag tombstones inside compacted snapshots', async () => {
    const server = new FakeWebDav();
    const { db: deviceA } = await openTestDb('dev-a');
    const { db: deviceB } = await openTestDb('dev-b');
    await createTaskTag(deviceA, '快照标签', 'green');
    await sync(deviceA, 'dev-a', T0 + 1_000, server);
    await sync(deviceB, 'dev-b', T0 + 2_000, server);

    await deleteTaskTag(deviceA, '快照标签');
    const compacted = await sync(deviceA, 'dev-a', T0 + 3_000, server, {
      snapshotEvery: 1,
    });
    expect(compacted.snapshotUploaded).toBe(true);

    await sync(deviceB, 'dev-b', T0 + 4_000, server);
    const tags = await listTaskTags(deviceB);
    expect(tags.map((tag) => tag.name)).toEqual([]);
  });

  it('propagates reviews and task completions as deltas', async () => {
    const server = new FakeWebDav();
    const { db: deviceA } = await openTestDb('dev-a');
    const { db: deviceB } = await openTestDb('dev-b');

    const task = await createTask(deviceA, ctxAt(T0, { deviceId: 'dev-a' }), {
      title: '完成任务',
    });
    const deck = await createDeck(deviceA, ctxAt(T0, { deviceId: 'dev-a' }), {
      name: '同步牌组',
    });
    const card = await createCard(deviceA, ctxAt(T0, { deviceId: 'dev-a' }), {
      deckId: deck.id,
      front: '问题',
      back: '答案',
    });
    await sync(deviceA, 'dev-a', T0 + 1_000, server);
    await sync(deviceB, 'dev-b', T0 + 2_000, server);

    await completeTask(deviceA, ctxAt(T0 + 3_000, { deviceId: 'dev-a' }), {
      taskId: task.id,
    });
    await recordReview(deviceA, ctxAt(T0 + 4_000, { deviceId: 'dev-a' }), {
      cardId: card.id,
      rating: 'good',
    });
    await sync(deviceA, 'dev-a', T0 + 5_000, server);
    await sync(deviceB, 'dev-b', T0 + 6_000, server);

    const status = await deviceB.read((tx) =>
      tx.get<{ status: string }>('SELECT status FROM task WHERE id = ?', [
        task.id,
      ]),
    );
    expect(status?.status).toBe('done');

    const completion = await deviceB.read((tx) =>
      tx.get<{ n: number }>(
        'SELECT COUNT(*) AS n FROM task_completion WHERE task_id = ?',
        [task.id],
      ),
    );
    expect(completion?.n).toBe(1);

    const state = await deviceB.read((tx) =>
      tx.get<{ review_count: number }>(
        'SELECT review_count FROM memory_state WHERE card_id = ?',
        [card.id],
      ),
    );
    expect(state?.review_count).toBe(1);
  });

  it('does not upload when there is nothing new', async () => {
    const server = new FakeWebDav();
    const { db: deviceA } = await openTestDb('dev-a');
    await createTask(deviceA, ctxAt(T0, { deviceId: 'dev-a' }), {
      title: '只同步一次',
    });
    await sync(deviceA, 'dev-a', T0 + 1_000, server);

    server.requests.length = 0;
    const second = await sync(deviceA, 'dev-a', T0 + 2_000, server);
    expect(second.pushed).toBe(false);
    expect(second.pulled).toBe(false);
    expect(server.countMethod('PUT')).toBe(0);
  });

  it('reports the connection based on the registry', async () => {
    const server = new FakeWebDav();
    const { db: deviceA } = await openTestDb('dev-a');

    const before = await testIncrementalWebDav({
      config: CONFIG,
      request: server.request,
    });
    expect(before).toEqual({ folderReady: true, fileExists: false });

    await createTask(deviceA, ctxAt(T0, { deviceId: 'dev-a' }), {
      title: '连接检测',
    });
    await sync(deviceA, 'dev-a', T0 + 1_000, server);

    const after = await testIncrementalWebDav({
      config: CONFIG,
      request: server.request,
    });
    expect(after).toEqual({ folderReady: true, fileExists: true });
  });

  it('syncs note text and canvas layout through incremental changes', async () => {
    const server = new FakeWebDav();
    const { db: deviceA } = await openTestDb('dev-a');
    const note = await createNote(deviceA, null, 'yellow', T0);

    await sync(deviceA, 'dev-a', T0 + 1_000, server);
    const { db: deviceB } = await openTestDb('dev-b');
    await sync(deviceB, 'dev-b', T0 + 2_000, server);
    expect((await listNotes(deviceB)).map((row) => row.id)).toEqual([note.id]);

    await updateNote(
      deviceA,
      note.id,
      { content: '<b>同步正文</b>' },
      T0 + 3_000,
    );
    await sync(deviceA, 'dev-a', T0 + 4_000, server);
    await sync(deviceB, 'dev-b', T0 + 5_000, server);
    expect((await listNotes(deviceB))[0]?.content).toBe('<b>同步正文</b>');

    // 只拖动画布位置：updated_at 不变，但 sync_at 必须让对端接受这次修改。
    await setNotePlacements(
      deviceA,
      [{ id: note.id, pos_x: 12, pos_y: 34, z_index: 7 }],
      T0 + 6_000,
    );
    await sync(deviceA, 'dev-a', T0 + 7_000, server);
    await sync(deviceB, 'dev-b', T0 + 8_000, server);
    const moved = (await listNotes(deviceB))[0];
    expect(moved?.pos_x).toBe(12);
    expect(moved?.pos_y).toBe(34);
    expect(moved?.z_index).toBe(7);
    expect(moved?.updated_at).toBe(T0 + 3_000);
  });

  it('propagates note group deletion as a tombstone', async () => {
    const server = new FakeWebDav();
    const { db: deviceA } = await openTestDb('dev-a');
    const group = await createNoteGroup(deviceA, '灵感', T0);
    const note = await createNote(deviceA, group.id, 'green', T0 + 1_000);

    await sync(deviceA, 'dev-a', T0 + 2_000, server);
    const { db: deviceB } = await openTestDb('dev-b');
    await sync(deviceB, 'dev-b', T0 + 3_000, server);
    expect((await listNoteGroups(deviceB)).map((row) => row.id)).toEqual([
      group.id,
    ]);

    await deleteNoteGroup(deviceA, group.id, T0 + 4_000);
    await sync(deviceA, 'dev-a', T0 + 5_000, server);
    await sync(deviceB, 'dev-b', T0 + 6_000, server);

    expect(await listNoteGroups(deviceB)).toHaveLength(0);
    expect((await listNotes(deviceB))[0]?.group_id).toBeNull();
    expect((await listNotes(deviceB))[0]?.id).toBe(note.id);
  });

  it('keeps outbox refs this version cannot pack instead of dropping them', async () => {
    const server = new FakeWebDav();
    const { db: deviceA } = await openTestDb('dev-a');
    await sync(deviceA, 'dev-a', T0 + 1_000, server);

    await createTask(deviceA, ctxAt(T0 + 2_000, { deviceId: 'dev-a' }), {
      title: '正常任务',
    });
    // 模拟新版本写入、当前版本还不认识的同步条目
    await deviceA.write((tx) =>
      tx.exec(
        `INSERT INTO outbox (id, kind, ref_id, created_at) VALUES (?,?,?,?)`,
        ['entity:future:thing', 'entity', 'future:thing', T0 + 2_500],
      ),
    );

    const result = await sync(deviceA, 'dev-a', T0 + 3_000, server);
    expect(result.pushed).toBe(true);
    expect(result.unsupportedRefs).toBe(1);

    const rows = await deviceA.read((tx) =>
      tx.all<{ id: string; attempts: number; last_error: string | null }>(
        'SELECT id, attempts, last_error FROM outbox',
      ),
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      id: 'entity:future:thing',
      attempts: 1,
      last_error: 'SYNC_REF_UNSUPPORTED',
    });
  });

  it('rebuilds a forward snapshot so peers re-merge history', async () => {
    const server = new FakeWebDav();
    const { db: deviceA } = await openTestDb('dev-a');
    const { db: deviceB } = await openTestDb('dev-b');
    await createTask(deviceA, ctxAt(T0, { deviceId: 'dev-a' }), {
      title: '已有任务',
    });
    await sync(deviceA, 'dev-a', T0 + 1_000, server);
    await sync(deviceB, 'dev-b', T0 + 2_000, server);

    // 历史数据：直接落库、没有进过 outbox，增量推送永远带不上
    const historical = await createNote(deviceA, null, 'blue', T0 + 3_000);
    await deviceA.write((tx) => tx.exec('DELETE FROM outbox'));

    const rebuilt = await rebuildSnapshot({
      db: deviceA,
      ctx: ctxAt(T0 + 4_000, { deviceId: 'dev-a' }),
      config: CONFIG,
      request: server.request,
    });
    expect(rebuilt.seq).toBe(2);
    expect(rebuilt.clearedOutbox).toBe(0);
    expect(server.manifest('dev-a')).toMatchObject({
      snapshotSeq: 2,
      latestSeq: 2,
    });

    server.requests.length = 0;
    const pulled = await sync(deviceB, 'dev-b', T0 + 5_000, server);
    expect(pulled.pulled).toBe(true);
    expect(server.countMethodFor('GET', 'snapshot.json')).toBe(1);
    expect((await listNotes(deviceB)).map((row) => row.id)).toEqual([
      historical.id,
    ]);

    // 合并完成后不应反复下载同一份快照
    server.requests.length = 0;
    await sync(deviceB, 'dev-b', T0 + 6_000, server);
    expect(server.countMethodFor('GET', 'snapshot.json')).toBe(0);
  });
});
