import initSqlJs from 'sql.js';
import wasmUrl from 'sql.js/dist/sql-wasm.wasm?url';
import type { SqlDriver } from '@/data/driver';

type SqlValue = number | string | Uint8Array | null;

const DB_NAME = 'listdungeon-browser';
const STORE = 'snapshots';

function snapshotKey(name: string): string {
  return name === 'listdungeon'
    ? 'listdungeon.sqlite'
    : `listdungeon.${name}.sqlite`;
}

function toSqlValues(params: readonly unknown[]): SqlValue[] {
  return params.map((param) => {
    if (param === undefined || param === null) return null;
    if (typeof param === 'boolean') return param ? 1 : 0;
    return param as SqlValue;
  });
}

function openIndexedDb(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    if (typeof indexedDB === 'undefined') {
      resolve(null);
      return;
    }
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE)) {
        request.result.createObjectStore(STORE);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => resolve(null);
  });
}

async function loadSnapshot(name: string): Promise<Uint8Array | null> {
  const db = await openIndexedDb();
  if (db) {
    const value = await new Promise<Uint8Array | null>((resolve) => {
      const tx = db.transaction(STORE, 'readonly');
      const request = tx.objectStore(STORE).get(snapshotKey(name));
      request.onsuccess = () => {
        const result = request.result;
        resolve(result instanceof Uint8Array ? result : null);
      };
      request.onerror = () => resolve(null);
    });
    db.close();
    return value;
  }
  return null;
}

async function saveSnapshot(name: string, bytes: Uint8Array): Promise<void> {
  const db = await openIndexedDb();
  if (db) {
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put(bytes, snapshotKey(name));
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
    db.close();
  }
}

/** 浏览器预览用驱动：sql.js 内存库 + IndexedDB 快照，仅用于开发验收。 */
export async function createBrowserDriver(
  name = 'listdungeon',
): Promise<SqlDriver> {
  const SQL = await initSqlJs({ locateFile: () => wasmUrl });
  const stored = await loadSnapshot(name);
  const db = stored ? new SQL.Database(stored) : new SQL.Database();
  db.run('PRAGMA foreign_keys = ON');

  let saving: Promise<void> = Promise.resolve();
  const persist = (): Promise<void> => {
    try {
      const bytes = db.export();
      db.run('PRAGMA foreign_keys = ON');
      saving = saving
        .then(() => saveSnapshot(name, bytes))
        .catch(() => undefined);
      return saving;
    } catch {
      return Promise.resolve();
    }
  };

  const driver: SqlDriver = {
    async exec(sql: string, params: readonly unknown[] = []): Promise<void> {
      if (params.length > 0) db.run(sql, toSqlValues(params));
      else db.run(sql);
      if (/^commit$/i.test(sql.trim())) await persist();
    },

    async all<T>(sql: string, params: readonly unknown[] = []): Promise<T[]> {
      const statement = db.prepare(sql);
      try {
        if (params.length > 0) statement.bind(toSqlValues(params));
        const rows: T[] = [];
        while (statement.step()) rows.push(statement.getAsObject() as T);
        return rows;
      } finally {
        statement.free();
      }
    },

    async get<T>(
      sql: string,
      params: readonly unknown[] = [],
    ): Promise<T | undefined> {
      const rows = await driver.all<T>(sql, params);
      return rows[0];
    },

    async flush(): Promise<void> {
      await persist();
    },

    async close(): Promise<void> {
      await persist();
      db.close();
    },
  };

  return driver;
}

export async function getBrowserDatabaseBytes(
  name = 'listdungeon',
): Promise<number> {
  const bytes = await loadSnapshot(name);
  return bytes?.byteLength ?? 0;
}
