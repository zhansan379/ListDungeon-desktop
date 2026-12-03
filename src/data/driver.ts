export interface RawSql {
  exec(sql: string, params?: readonly unknown[]): Promise<void>;
  all<T>(sql: string, params?: readonly unknown[]): Promise<T[]>;
  get<T>(sql: string, params?: readonly unknown[]): Promise<T | undefined>;
}

export interface SqlDriver extends RawSql {
  close(): Promise<void>;
  /** 将当前数据库刷入持久层；不支持时省略。 */
  flush?(): Promise<void>;
}
