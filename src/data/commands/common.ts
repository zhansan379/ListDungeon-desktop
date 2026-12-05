import { ulid } from '../../domain/ids';
import type { RawSql } from '../driver';
import type { ActionEventRow } from '../rows';

export interface CommandContext {
  deviceId: string;
  appVersion: string;
  tz: string;
  now: number;
  newId: (now: number) => string;
}

export type CommandContextInput = Omit<CommandContext, 'newId'> &
  Partial<Pick<CommandContext, 'newId'>>;

export function createContext(input: CommandContextInput): CommandContext {
  return {
    ...input,
    newId: input.newId ?? ((now: number) => ulid(now)),
  };
}

/**
 * 总经验优先读 daily_stat（最多几百行），避免每次切页都全表扫 action_event。
 * daily_stat 会在每次写事件后重建；只有旧库还没生成统计时回退到事件表。
 */
export async function totalXP(tx: RawSql): Promise<number> {
  const daily = await tx.get<{ total: number | null }>(
    'SELECT SUM(xp_gained) AS total FROM daily_stat',
  );
  if (daily?.total !== null && daily?.total !== undefined) {
    return Number(daily.total);
  }

  const events = await tx.get<{ total: number | null }>(
    'SELECT COALESCE(SUM(xp), 0) AS total FROM action_event',
  );
  return Number(events?.total ?? 0);
}

export async function nextSeq(tx: RawSql, deviceId: string): Promise<number> {
  const row = await tx.get<{ seq: number | null }>(
    'SELECT MAX(seq) AS seq FROM action_event WHERE device_id = ?',
    [deviceId],
  );
  return Number(row?.seq ?? 0) + 1;
}

export async function getMetaNumber(
  tx: RawSql,
  key: string,
  fallback: number,
): Promise<number> {
  const row = await tx.get<{ value: string }>(
    'SELECT value FROM meta WHERE key = ?',
    [key],
  );
  const parsed = Number(row?.value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

export async function insertEvent(
  tx: RawSql,
  event: ActionEventRow,
): Promise<void> {
  await tx.exec(
    `INSERT INTO action_event (
       event_id, type, source_type, source_id, deck_id, dedupe_key, xp,
       occurred_at, local_date, tz, reverses_event_id, algo_version,
       app_version, device_id, seq, payload, synced_at
     ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [
      event.event_id,
      event.type,
      event.source_type,
      event.source_id,
      event.deck_id,
      event.dedupe_key,
      event.xp,
      event.occurred_at,
      event.local_date,
      event.tz,
      event.reverses_event_id,
      event.algo_version,
      event.app_version,
      event.device_id,
      event.seq,
      event.payload,
      event.synced_at,
    ],
  );
}

export async function enqueue(
  tx: RawSql,
  kind: 'event' | 'entity' | 'tag_delete',
  refId: string,
  now: number,
): Promise<void> {
  await tx.exec(
    `INSERT INTO outbox(id, kind, ref_id, created_at) VALUES (?,?,?,?)
     ON CONFLICT(id) DO UPDATE SET
       created_at = excluded.created_at,
       attempts = 0,
       last_error = NULL`,
    [`${kind}:${refId}`, kind, refId, now],
  );
}
