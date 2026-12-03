import { describe, expect, it } from 'vitest';
import {
  readSettings,
  writeSettings,
} from '../src/data/services/settingsService';
import { openTestDb } from './helpers/testDb';

describe('settings', () => {
  it('returns defaults for a fresh database', async () => {
    const { db } = await openTestDb();

    expect(await readSettings(db)).toEqual({
      dailyNewLimit: 10,
      reviewDailyLimit: 100,
      reviewLimitAuto: true,
      targetRetention: 0.9,
    });
  });

  it('derives the review limit from new cards until overridden', async () => {
    const { db } = await openTestDb();

    await writeSettings(db, { new_card_daily_limit: 12 });
    expect(await readSettings(db)).toEqual({
      dailyNewLimit: 12,
      reviewDailyLimit: 120,
      reviewLimitAuto: true,
      targetRetention: 0.9,
    });

    await writeSettings(db, {
      review_daily_limit: 150,
      review_limit_auto: false,
    });
    expect(await readSettings(db)).toEqual({
      dailyNewLimit: 12,
      reviewDailyLimit: 150,
      reviewLimitAuto: false,
      targetRetention: 0.9,
    });
  });
});
