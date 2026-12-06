import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { rmSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { AppDatabase } from '../src/data/sqlite/appDatabase';
import { SCHEMA_VERSION } from '../src/data/sqlite/migrate';
import { NodeSqlDriver } from './helpers/nodeDriver';

const TASK_INSERT = `INSERT INTO task (
  id, title, note, difficulty, due_at, status, sort_order,
  created_at, updated_at, updated_by, deleted_at, rev
) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`;

class NoPragmaDriver extends NodeSqlDriver {
  override async exec(
    sql: string,
    params: readonly unknown[] = [],
  ): Promise<void> {
    if (/^\s*PRAGMA/i.test(sql)) throw new Error('PRAGMA_UNSUPPORTED');
    return super.exec(sql, params);
  }

  override async get<T>(
    sql: string,
    params: readonly unknown[] = [],
  ): Promise<T | undefined> {
    if (/^\s*PRAGMA/i.test(sql)) throw new Error('PRAGMA_UNSUPPORTED');
    return super.get<T>(sql, params);
  }
}

describe('AppDatabase', () => {
  it('rolls back the whole write on failure', async () => {
    const driver = new NodeSqlDriver();
    const db = await AppDatabase.open(driver, {
      deviceId: 'dev-test',
      appVersion: 'test',
    });

    await expect(
      db.write(async (tx) => {
        await tx.exec(TASK_INSERT, [
          't1',
          '半途失败',
          null,
          'normal',
          null,
          'open',
          0,
          1,
          1,
          'dev-test',
          null,
          1,
        ]);
        throw new Error('BOOM');
      }),
    ).rejects.toThrow('BOOM');

    const count = await db.read((tx) =>
      tx.get<{ n: number }>('SELECT COUNT(*) AS n FROM task'),
    );
    expect(count?.n).toBe(0);
    await db.close();
  });

  it('migrates once and preserves the device id on reopen', async () => {
    const file = join(
      tmpdir(),
      `listdungeon-${Date.now()}-${Math.random()}.db`,
    );

    const first = new NodeSqlDriver(file);
    const db = await AppDatabase.open(first, {
      deviceId: 'dev-first',
      appVersion: 'test',
    });
    const version = await db.read((tx) =>
      tx.get<{ user_version: number }>('PRAGMA user_version'),
    );
    expect(version?.user_version).toBe(SCHEMA_VERSION);
    await db.close();

    const second = new NodeSqlDriver(file);
    const reopened = await AppDatabase.open(second, {
      deviceId: 'dev-second',
      appVersion: 'test',
    });
    const device = await reopened.read((tx) =>
      tx.get<{ value: string }>(
        `SELECT value FROM meta WHERE key = 'device_id'`,
      ),
    );
    expect(device?.value).toBe('dev-first');

    const schema = await reopened.read((tx) =>
      tx.get<{ user_version: number }>('PRAGMA user_version'),
    );
    expect(schema?.user_version).toBe(SCHEMA_VERSION);

    await reopened.close();
    rmSync(file, { force: true });
    rmSync(`${file}-wal`, { force: true });
    rmSync(`${file}-shm`, { force: true });
  });

  it('deduplicates outbox entries and keeps a single sync cursor row', async () => {
    const driver = new NodeSqlDriver();
    const db = await AppDatabase.open(driver, {
      deviceId: 'dev-test',
      appVersion: 'test',
    });

    await db.write(async (tx) => {
      await tx.exec(
        `INSERT OR IGNORE INTO outbox(id, kind, ref_id, created_at) VALUES (?,?,?,?)`,
        ['event:e1', 'event', 'e1', 1],
      );
      await tx.exec(
        `INSERT OR IGNORE INTO outbox(id, kind, ref_id, created_at) VALUES (?,?,?,?)`,
        ['event:e1', 'event', 'e1', 2],
      );
    });

    const outbox = await db.read((tx) =>
      tx.get<{ n: number }>('SELECT COUNT(*) AS n FROM outbox'),
    );
    expect(outbox?.n).toBe(1);

    const sync = await db.read((tx) =>
      tx.get<{ n: number }>('SELECT COUNT(*) AS n FROM sync_state'),
    );
    expect(sync?.n).toBe(1);
    await db.close();
  });

  it('opens without PRAGMA support and records schema version in meta', async () => {
    const driver = new NoPragmaDriver();
    const db = await AppDatabase.open(driver, {
      deviceId: 'dev-no-pragma',
      appVersion: 'test',
    });

    const version = await db.read((tx) =>
      tx.get<{ value: string }>(
        `SELECT value FROM meta WHERE key = 'schema_version'`,
      ),
    );
    expect(version?.value).toBe(String(SCHEMA_VERSION));

    const table = await db.read((tx) =>
      tx.get<{ name: string }>(
        `SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'action_event'`,
      ),
    );
    expect(table?.name).toBe('action_event');

    await db.close();
  });

  it('adds the note tables to a v23 database without wiping existing data', async () => {
    const file = join(
      tmpdir(),
      `listdungeon-notes-${Date.now()}-${Math.random()}.db`,
    );

    const first = new NodeSqlDriver(file);
    const db = await AppDatabase.open(first, {
      deviceId: 'dev-v23',
      appVersion: 'test',
    });
    await db.write(async (tx) => {
      await tx.exec(TASK_INSERT, [
        'kept-task',
        '别删我',
        null,
        'normal',
        null,
        'open',
        0,
        1,
        1,
        'dev-v23',
        null,
        1,
      ]);
      await tx.exec('DROP TABLE note');
      await tx.exec('DROP TABLE note_group');
      await tx.exec('PRAGMA user_version = 23');
    });
    await db.close();

    const backups: { from: number; to: number }[] = [];
    const reopened = await AppDatabase.open(new NodeSqlDriver(file), {
      deviceId: 'dev-v23',
      appVersion: 'test',
      backup: async (info) => {
        backups.push(info);
        return null;
      },
    });
    expect(backups).toEqual([{ from: 23, to: SCHEMA_VERSION }]);
    const task = await reopened.read((tx) =>
      tx.get<{ title: string }>('SELECT title FROM task WHERE id = ?', [
        'kept-task',
      ]),
    );
    expect(task?.title).toBe('别删我');
    const noteTable = await reopened.read((tx) =>
      tx.get<{ name: string }>(
        `SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'note'`,
      ),
    );
    expect(noteTable?.name).toBe('note');
    const version = await reopened.read((tx) =>
      tx.get<{ user_version: number }>('PRAGMA user_version'),
    );
    expect(version?.user_version).toBe(SCHEMA_VERSION);
    await reopened.close();

    rmSync(file, { force: true });
    rmSync(`${file}-wal`, { force: true });
    rmSync(`${file}-shm`, { force: true });
  });

  it('refuses an unknown older database instead of rebuilding it', async () => {
    const driver = new NodeSqlDriver();
    await driver.exec('CREATE TABLE legacy (id TEXT PRIMARY KEY)');
    await driver.exec(`INSERT INTO legacy(id) VALUES ('old')`);
    await driver.exec('PRAGMA user_version = 1');

    await expect(
      AppDatabase.open(driver, {
        deviceId: 'dev-rebuild',
        appVersion: 'test',
      }),
    ).rejects.toThrow(/DB_SCHEMA_TOO_OLD/);

    const legacy = await driver.get<{ id: string }>('SELECT id FROM legacy');
    expect(legacy?.id).toBe('old');
    const task = await driver.get<{ name: string }>(
      `SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'task'`,
    );
    expect(task).toBeUndefined();
  });

  it('refuses a database created by a newer version and keeps its rows', async () => {
    const file = join(
      tmpdir(),
      `listdungeon-newer-${Date.now()}-${Math.random()}.db`,
    );

    const first = await AppDatabase.open(new NodeSqlDriver(file), {
      deviceId: 'dev-newer',
      appVersion: 'test',
    });
    await first.write(async (tx) => {
      await tx.exec(TASK_INSERT, [
        'kept-task',
        '新版数据',
        null,
        'normal',
        null,
        'open',
        0,
        1,
        1,
        'dev-newer',
        null,
        1,
      ]);
    });
    await first.close();

    const bump = new NodeSqlDriver(file);
    await bump.exec(`PRAGMA user_version = ${SCHEMA_VERSION + 1}`);
    await bump.close();

    const driver = new NodeSqlDriver(file);
    await expect(
      AppDatabase.open(driver, {
        deviceId: 'dev-newer',
        appVersion: 'test',
      }),
    ).rejects.toThrow(/DB_SCHEMA_TOO_NEW/);

    const task = await driver.get<{ title: string }>(
      'SELECT title FROM task WHERE id = ?',
      ['kept-task'],
    );
    expect(task?.title).toBe('新版数据');
    await driver.close();

    rmSync(file, { force: true });
    rmSync(`${file}-wal`, { force: true });
    rmSync(`${file}-shm`, { force: true });
  });

  it('aborts the migration when the pre-migration backup fails', async () => {
    const file = join(
      tmpdir(),
      `listdungeon-backup-${Date.now()}-${Math.random()}.db`,
    );

    const first = await AppDatabase.open(new NodeSqlDriver(file), {
      deviceId: 'dev-backup',
      appVersion: 'test',
    });
    await first.write(async (tx) => {
      await tx.exec(TASK_INSERT, [
        'kept-task',
        '备份失败也要保留',
        null,
        'normal',
        null,
        'open',
        0,
        1,
        1,
        'dev-backup',
        null,
        1,
      ]);
      await tx.exec('DROP TABLE note');
      await tx.exec('DROP TABLE note_group');
      await tx.exec('PRAGMA user_version = 23');
    });
    await first.close();

    const driver = new NodeSqlDriver(file);
    await expect(
      AppDatabase.open(driver, {
        deviceId: 'dev-backup',
        appVersion: 'test',
        backup: async () => {
          throw new Error('DB_BACKUP_FAILED: disk full');
        },
      }),
    ).rejects.toThrow(/DB_BACKUP_FAILED/);

    const version = await driver.get<{ user_version: number }>(
      'PRAGMA user_version',
    );
    expect(version?.user_version).toBe(23);
    const task = await driver.get<{ title: string }>(
      'SELECT title FROM task WHERE id = ?',
      ['kept-task'],
    );
    expect(task?.title).toBe('备份失败也要保留');
    const note = await driver.get<{ name: string }>(
      `SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'note'`,
    );
    expect(note).toBeUndefined();
    await driver.close();

    rmSync(file, { force: true });
    rmSync(`${file}-wal`, { force: true });
    rmSync(`${file}-shm`, { force: true });
  });
});
