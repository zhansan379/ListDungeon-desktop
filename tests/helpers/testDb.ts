import { AppDatabase } from '../../src/data/sqlite/appDatabase';
import {
  createContext,
  type CommandContext,
} from '../../src/data/commands/common';
import { NodeSqlDriver } from './nodeDriver';

export const TZ = 'Asia/Shanghai';
/** 2026-11-29 10:00 Asia/Shanghai */
export const T0 = Date.UTC(2026, 10, 29, 2, 0, 0);

export const MINUTE = 60 * 1000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

export async function openTestDb(deviceId = 'dev-test') {
  const driver = new NodeSqlDriver();
  const db = await AppDatabase.open(driver, {
    deviceId,
    appVersion: 'test-1.0.0',
  });
  return { db, driver };
}

export function ctxAt(
  now: number = T0,
  overrides: Partial<CommandContext> = {},
): CommandContext {
  return createContext({
    deviceId: 'dev-test',
    appVersion: 'test-1.0.0',
    tz: TZ,
    now,
    ...overrides,
  });
}
