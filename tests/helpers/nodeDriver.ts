import type { SqlDriver } from '../../src/data/driver';

type SqliteModule = typeof import('node:sqlite');
const { DatabaseSync } = process.getBuiltinModule(
  'node:sqlite',
) as SqliteModule;
type DatabaseSyncInstance = InstanceType<typeof DatabaseSync>;

type BindValue = null | number | bigint | string | Uint8Array;

function normalize(params: readonly unknown[]): BindValue[] {
  return params.map((param) => {
    if (param === undefined) return null;
    if (typeof param === 'boolean') return param ? 1 : 0;
    return param as BindValue;
  });
}

/** 用 Node 24 内置 node:sqlite 跑与 App 相同的 SQL。 */
export class NodeSqlDriver implements SqlDriver {
  private readonly db: DatabaseSyncInstance;

  constructor(path = ':memory:') {
    this.db = new DatabaseSync(path);
  }

  async exec(sql: string, params: readonly unknown[] = []): Promise<void> {
    if (params.length === 0) {
      this.db.exec(sql);
      return;
    }
    this.db.prepare(sql).run(...normalize(params));
  }

  async all<T>(sql: string, params: readonly unknown[] = []): Promise<T[]> {
    return this.db.prepare(sql).all(...normalize(params)) as T[];
  }

  async get<T>(
    sql: string,
    params: readonly unknown[] = [],
  ): Promise<T | undefined> {
    return this.db.prepare(sql).get(...normalize(params)) as T | undefined;
  }

  async close(): Promise<void> {
    this.db.close();
  }
}
