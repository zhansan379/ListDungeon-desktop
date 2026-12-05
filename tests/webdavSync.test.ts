import { describe, expect, it, vi } from 'vitest';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  createCard,
  createDeck,
  recordReview,
} from '../src/data/commands/skillCommands';
import { createTask } from '../src/data/commands/taskCommands';
import { exportBundle } from '../src/data/transfer/exportImport';
import {
  buildWebDavFileUrl,
  decodeWebDavPayload,
  encodeWebDavPayload,
  normalizeWebDavConfig,
  SyncError,
  syncWithWebDav,
  testWebDav,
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

class FakeServer {
  readonly files = new Map<string, string>();
  readonly etags = new Map<string, string>();
  puts = 0;
  private seq = 0;
  private beforePut: (() => Promise<void>) | null = null;

  /** 模拟另一端在本次 PUT 之前写入（用来触发 412 重试）。 */
  onBeforePut(handler: (() => Promise<void>) | null): void {
    this.beforePut = handler;
  }

  request: WebDavRequest = async (
    init: WebDavRequestInit,
  ): Promise<WebDavResponse> => {
    if (init.method === 'MKCOL') return { status: 201, body: '' };

    if (init.method === 'GET') {
      const body = this.files.get(init.url);
      if (body === undefined) return { status: 404, body: '' };
      return { status: 200, body, etag: this.etags.get(init.url) };
    }

    if (init.method === 'PUT') {
      if (this.beforePut) {
        const handler = this.beforePut;
        this.beforePut = null;
        await handler();
      }
      const ifMatch = init.headers?.['If-Match'];
      if (ifMatch && ifMatch !== this.etags.get(init.url)) {
        return { status: 412, body: '' };
      }
      this.files.set(init.url, init.body ?? '');
      this.seq += 1;
      this.etags.set(init.url, `"v${this.seq}"`);
      this.puts += 1;
      return { status: 201, body: '' };
    }

    return { status: 500, body: '' };
  };
}

describe('WebDAV sync', () => {
  it('uploads from one device and pulls into another exactly once', async () => {
    const server = new FakeServer();
    const { db: deviceA } = await openTestDb('dev-a');
    await createTask(deviceA, ctxAt(T0, { deviceId: 'dev-a' }), {
      title: '桌面端任务',
    });

    const first = await syncWithWebDav({
      db: deviceA,
      ctx: ctxAt(T0 + 1_000, { deviceId: 'dev-a' }),
      config: CONFIG,
      request: server.request,
    });
    expect(first).toMatchObject({ remoteExisted: false, pushed: true });
    expect(server.puts).toBe(1);

    const { db: deviceB } = await openTestDb('dev-b');
    const second = await syncWithWebDav({
      db: deviceB,
      ctx: ctxAt(T0 + 2_000, { deviceId: 'dev-b' }),
      config: CONFIG,
      request: server.request,
    });
    expect(second).toMatchObject({
      remoteExisted: true,
      pulled: true,
      pushed: false,
    });

    const tasks = await deviceB.read((tx) =>
      tx.all<{ title: string }>('SELECT title FROM task'),
    );
    expect(tasks.map((task) => task.title)).toEqual(['桌面端任务']);

    // 第二次同步没有新内容，不应该再上传
    const third = await syncWithWebDav({
      db: deviceB,
      ctx: ctxAt(T0 + 3_000, { deviceId: 'dev-b' }),
      config: CONFIG,
      request: server.request,
    });
    expect(third).toMatchObject({ pulled: false, pushed: false });
    expect(server.puts).toBe(1);
  });

  it('merges edits made on both devices', async () => {
    const server = new FakeServer();
    const { db: deviceA } = await openTestDb('dev-a');
    const { db: deviceB } = await openTestDb('dev-b');

    await createTask(deviceA, ctxAt(T0, { deviceId: 'dev-a' }), {
      title: '种子',
    });
    await syncWithWebDav({
      db: deviceA,
      ctx: ctxAt(T0 + 1_000, { deviceId: 'dev-a' }),
      config: CONFIG,
      request: server.request,
    });
    await syncWithWebDav({
      db: deviceB,
      ctx: ctxAt(T0 + 2_000, { deviceId: 'dev-b' }),
      config: CONFIG,
      request: server.request,
    });

    await createTask(deviceA, ctxAt(T0 + 3_000, { deviceId: 'dev-a' }), {
      title: '桌面新增',
    });
    await createTask(deviceB, ctxAt(T0 + 4_000, { deviceId: 'dev-b' }), {
      title: '手机新增',
    });

    await syncWithWebDav({
      db: deviceA,
      ctx: ctxAt(T0 + 5_000, { deviceId: 'dev-a' }),
      config: CONFIG,
      request: server.request,
    });
    await syncWithWebDav({
      db: deviceB,
      ctx: ctxAt(T0 + 6_000, { deviceId: 'dev-b' }),
      config: CONFIG,
      request: server.request,
    });
    await syncWithWebDav({
      db: deviceA,
      ctx: ctxAt(T0 + 7_000, { deviceId: 'dev-a' }),
      config: CONFIG,
      request: server.request,
    });

    for (const db of [deviceA, deviceB]) {
      const titles = await db.read((tx) =>
        tx.all<{ title: string }>('SELECT title FROM task ORDER BY title'),
      );
      expect(titles.map((task) => task.title)).toEqual([
        '手机新增',
        '桌面新增',
        '种子',
      ]);
    }
  });

  it('round-trips reviews and keeps repeated syncs stable', async () => {
    const server = new FakeServer();
    const { db: deviceA } = await openTestDb('dev-a');
    const deck = await createDeck(deviceA, ctxAt(T0, { deviceId: 'dev-a' }), {
      name: '同步牌组',
    });
    const card = await createCard(
      deviceA,
      ctxAt(T0 + 1_000, { deviceId: 'dev-a' }),
      { deckId: deck.id, front: '问题', back: '答案' },
    );
    await recordReview(deviceA, ctxAt(T0 + 2_000, { deviceId: 'dev-a' }), {
      cardId: card.id,
      rating: 'good',
    });

    await syncWithWebDav({
      db: deviceA,
      ctx: ctxAt(T0 + 3_000, { deviceId: 'dev-a' }),
      config: CONFIG,
      request: server.request,
    });

    const { db: deviceB } = await openTestDb('dev-b');
    const pull = await syncWithWebDav({
      db: deviceB,
      ctx: ctxAt(T0 + 4_000, { deviceId: 'dev-b' }),
      config: CONFIG,
      request: server.request,
    });
    expect(pull.pulled).toBe(true);
    expect(pull.pushed).toBe(false);

    const putsAfterPull = server.puts;
    const again = await syncWithWebDav({
      db: deviceB,
      ctx: ctxAt(T0 + 5_000, { deviceId: 'dev-b' }),
      config: CONFIG,
      request: server.request,
    });
    expect(again.pulled).toBe(false);
    expect(again.pushed).toBe(false);
    expect(server.puts).toBe(putsAfterPull);

    const state = await deviceB.read((tx) =>
      tx.get<{ review_count: number }>(
        'SELECT review_count FROM memory_state WHERE card_id = ?',
        [card.id],
      ),
    );
    expect(state?.review_count).toBe(1);
  });

  it('encrypts the remote file and requires the passphrase', async () => {
    const server = new FakeServer();
    const config = { ...CONFIG, passphrase: 'correct horse' };
    const { db: deviceA } = await openTestDb('dev-a');
    await createTask(deviceA, ctxAt(T0, { deviceId: 'dev-a' }), {
      title: '加密任务',
    });
    await syncWithWebDav({
      db: deviceA,
      ctx: ctxAt(T0 + 1_000, { deviceId: 'dev-a' }),
      config,
      request: server.request,
    });

    const remote = server.files.get(buildWebDavFileUrl(config)) ?? '';
    expect(remote).not.toContain('加密任务');
    expect(JSON.parse(remote)).toMatchObject({ encrypted: true });

    const { db: deviceB } = await openTestDb('dev-b');
    await expect(
      syncWithWebDav({
        db: deviceB,
        ctx: ctxAt(T0 + 2_000, { deviceId: 'dev-b' }),
        config: { ...CONFIG, passphrase: '' },
        request: server.request,
      }),
    ).rejects.toMatchObject({ code: 'SYNC_PASSPHRASE_REQUIRED' });

    const wrong = { ...CONFIG, passphrase: 'wrong' };
    await expect(
      syncWithWebDav({
        db: deviceB,
        ctx: ctxAt(T0 + 3_000, { deviceId: 'dev-b' }),
        config: wrong,
        request: server.request,
      }),
    ).rejects.toMatchObject({ code: 'SYNC_DECRYPT_FAILED' });

    const ok = await syncWithWebDav({
      db: deviceB,
      ctx: ctxAt(T0 + 4_000, { deviceId: 'dev-b' }),
      config,
      request: server.request,
    });
    expect(ok.pulled).toBe(true);
  });

  it('re-pulls and retries when the remote file changes during upload', async () => {
    const server = new FakeServer();
    const { db: deviceA } = await openTestDb('dev-a');
    const { db: deviceB } = await openTestDb('dev-b');
    const { db: deviceC } = await openTestDb('dev-c');

    await createTask(deviceA, ctxAt(T0, { deviceId: 'dev-a' }), {
      title: 'A 的任务',
    });
    await syncWithWebDav({
      db: deviceA,
      ctx: ctxAt(T0 + 1_000, { deviceId: 'dev-a' }),
      config: CONFIG,
      request: server.request,
    });
    await syncWithWebDav({
      db: deviceB,
      ctx: ctxAt(T0 + 2_000, { deviceId: 'dev-b' }),
      config: CONFIG,
      request: server.request,
    });

    // B 本地新增，第一次 PUT 之前 C 抢先写入远端，触发 412
    await createTask(deviceB, ctxAt(T0 + 3_000, { deviceId: 'dev-b' }), {
      title: 'B 的任务',
    });
    await createTask(deviceC, ctxAt(T0 + 4_000, { deviceId: 'dev-c' }), {
      title: 'C 的任务',
    });
    await syncWithWebDav({
      db: deviceC,
      ctx: ctxAt(T0 + 5_000, { deviceId: 'dev-c' }),
      config: CONFIG,
      request: server.request,
    });
    const remoteAfterC = server.files.get(buildWebDavFileUrl(CONFIG)) ?? '';

    let raced = false;
    server.onBeforePut(async () => {
      if (raced) return;
      raced = true;
      // 把远端改写成 C 刚写完的版本，ETag 也随之变化
      server.files.set(buildWebDavFileUrl(CONFIG), remoteAfterC);
      server.etags.set(buildWebDavFileUrl(CONFIG), '"raced"');
    });

    const result = await syncWithWebDav({
      db: deviceB,
      ctx: ctxAt(T0 + 6_000, { deviceId: 'dev-b' }),
      config: CONFIG,
      request: server.request,
    });
    expect(raced).toBe(true);
    expect(result.pushed).toBe(true);

    const titles = await deviceB.read((tx) =>
      tx.all<{ title: string }>('SELECT title FROM task ORDER BY title'),
    );
    expect(titles.map((task) => task.title)).toEqual([
      'A 的任务',
      'B 的任务',
      'C 的任务',
    ]);
  });

  it('tests the connection without requiring an existing file', async () => {
    const server = new FakeServer();
    const result = await testWebDav({
      config: CONFIG,
      request: server.request,
    });
    expect(result).toEqual({ folderReady: true, fileExists: false });
  });

  it('syncs without WebCrypto (uni-app App service fallback)', async () => {
    const server = new FakeServer();
    const { db: deviceA } = await openTestDb('dev-a');
    await createTask(deviceA, ctxAt(T0, { deviceId: 'dev-a' }), {
      title: '无 crypto 环境',
    });

    vi.stubGlobal('crypto', undefined);
    try {
      const result = await syncWithWebDav({
        db: deviceA,
        ctx: ctxAt(T0 + 1_000, { deviceId: 'dev-a' }),
        config: CONFIG,
        request: server.request,
      });
      expect(result.pushed).toBe(true);
      const remote = server.files.get(buildWebDavFileUrl(CONFIG)) ?? '';
      expect(remote).toContain('无 crypto 环境');

      await expect(
        encodeWebDavPayload(
          await exportBundle(deviceA, ctxAt(T0 + 2_000)),
          'passphrase',
        ),
      ).rejects.toMatchObject({ code: 'SYNC_CRYPTO_UNAVAILABLE' });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('syncs over real HTTP with ETag protection', async () => {
    const store = new Map<string, string>();
    const etags = new Map<string, string>();
    let seq = 0;

    const server = createServer((req, res) => {
      const path = req.url ?? '/';
      if (req.method === 'MKCOL') {
        res.writeHead(201);
        res.end();
        return;
      }
      if (req.method === 'GET') {
        const body = store.get(path);
        if (body === undefined) {
          res.writeHead(404);
          res.end();
          return;
        }
        res.writeHead(200, {
          ETag: etags.get(path) ?? '',
          'Content-Type': 'application/json',
        });
        res.end(body);
        return;
      }
      if (req.method === 'PUT') {
        let body = '';
        req.on('data', (chunk) => {
          body += String(chunk);
        });
        req.on('end', () => {
          const ifMatch = req.headers['if-match'];
          if (ifMatch && ifMatch !== etags.get(path)) {
            res.writeHead(412);
            res.end();
            return;
          }
          store.set(path, body);
          seq += 1;
          etags.set(path, `"http-${seq}"`);
          res.writeHead(201);
          res.end();
        });
        return;
      }
      res.writeHead(500);
      res.end();
    });

    await new Promise<void>((resolve) =>
      server.listen(0, '127.0.0.1', resolve),
    );
    const { port } = server.address() as AddressInfo;
    const config = {
      ...CONFIG,
      server: `http://127.0.0.1:${port}/dav`,
    };
    const request: WebDavRequest = async (init) => {
      const response = await fetch(init.url, {
        method: init.method,
        headers: init.headers,
        body: init.body,
      });
      return {
        status: response.status,
        body: await response.text(),
        etag: response.headers.get('etag') ?? undefined,
      };
    };

    try {
      const { db: deviceA } = await openTestDb('dev-a');
      await createTask(deviceA, ctxAt(T0, { deviceId: 'dev-a' }), {
        title: '真实 HTTP',
      });
      const push = await syncWithWebDav({
        db: deviceA,
        ctx: ctxAt(T0 + 1_000, { deviceId: 'dev-a' }),
        config,
        request,
      });
      expect(push.pushed).toBe(true);

      const { db: deviceB } = await openTestDb('dev-b');
      const pull = await syncWithWebDav({
        db: deviceB,
        ctx: ctxAt(T0 + 2_000, { deviceId: 'dev-b' }),
        config,
        request,
      });
      expect(pull).toMatchObject({ pulled: true, pushed: false });

      const titles = await deviceB.read((tx) =>
        tx.all<{ title: string }>('SELECT title FROM task'),
      );
      expect(titles.map((task) => task.title)).toEqual(['真实 HTTP']);
    } finally {
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      );
    }
  });

  it('rejects malformed remote payloads', async () => {
    await expect(
      decodeWebDavPayload('{"format":"other"}', ''),
    ).rejects.toBeInstanceOf(SyncError);
    await expect(
      decodeWebDavPayload(
        JSON.stringify({
          format: 'listdungeon.sync',
          version: 1,
          encrypted: false,
        }),
        '',
      ),
    ).rejects.toMatchObject({ code: 'SYNC_FORMAT_INVALID' });
  });

  it('keeps the exported bundle readable and encrypted payload decodable', async () => {
    const { db } = await openTestDb('dev-a');
    await createTask(db, ctxAt(T0, { deviceId: 'dev-a' }), { title: '往返' });
    const bundle = await exportBundle(db, ctxAt(T0 + 1_000));

    const plain = await encodeWebDavPayload(bundle, '');
    const plainBack = await decodeWebDavPayload(plain, '');
    expect(plainBack.data.task).toHaveLength(1);

    const encrypted = await encodeWebDavPayload(bundle, 'passphrase');
    const encryptedBack = await decodeWebDavPayload(encrypted, 'passphrase');
    expect(encryptedBack.data.task).toHaveLength(1);
  });
});
