import { describe, expect, it } from 'vitest';
import {
  calendarStamp,
  isRecurringCalendarTask,
  occurrenceMatchesCalendarDate,
} from '../src/domain/calendarTasks';
import { T0, TZ } from './helpers/testDb';

const DAY = 24 * 60 * 60 * 1000;

describe('calendar date mapping', () => {
  it('uses completion date for done tasks and due ?? start otherwise', () => {
    const done = {
      completed_at: T0 + DAY,
      updated_at: T0,
      due_at: T0 + 5 * DAY,
    };
    expect(calendarStamp(done, 'completed', TZ)).toBe(T0 + DAY);

    expect(calendarStamp({ due_at: T0 + DAY, start_at: T0 }, 'due', TZ)).toBe(
      T0 + DAY,
    );
    expect(calendarStamp({ due_at: null, start_at: T0 }, 'due', TZ)).toBe(T0);
    expect(calendarStamp({ due_at: null, start_at: null }, 'due', TZ)).toBe(
      null,
    );
  });

  it('only projects open repeating tasks with a base date', () => {
    expect(
      isRecurringCalendarTask({
        status: 'open',
        repeat_rule: 'daily',
        start_at: T0,
      }),
    ).toBe(true);
    expect(
      isRecurringCalendarTask({
        status: 'done',
        repeat_rule: 'daily',
        start_at: T0,
      }),
    ).toBe(false);
    expect(
      isRecurringCalendarTask({
        status: 'open',
        repeat_rule: 'none',
        start_at: T0,
      }),
    ).toBe(false);
    expect(
      isRecurringCalendarTask({
        status: 'open',
        repeat_rule: 'custom',
        start_at: T0,
      }),
    ).toBe(false);
    expect(
      isRecurringCalendarTask({ status: 'open', repeat_rule: 'daily' }),
    ).toBe(false);
  });

  it('projects daily occurrences after the base day', () => {
    const task = {
      status: 'open',
      repeat_rule: 'daily',
      start_at: T0,
      due_at: null,
    };
    expect(occurrenceMatchesCalendarDate(task, '2026-11-29', TZ)).toBe(false);
    expect(occurrenceMatchesCalendarDate(task, '2026-11-30', TZ)).toBe(true);
    expect(occurrenceMatchesCalendarDate(task, '2026-10-01', TZ)).toBe(false);
  });

  it('shifts the deadline offset for each occurrence', () => {
    // 开始 11-29，截止 12-01，每周日重复
    const task = {
      status: 'open',
      repeat_rule: 'weekly',
      start_at: T0,
      due_at: T0 + 2 * DAY,
    };
    // 12-06 是下一期开始日（不是截止日），12-08 才是下一期截止日
    expect(occurrenceMatchesCalendarDate(task, '2026-12-06', TZ)).toBe(false);
    expect(occurrenceMatchesCalendarDate(task, '2026-12-08', TZ)).toBe(true);
    expect(occurrenceMatchesCalendarDate(task, '2026-12-01', TZ)).toBe(false);
    expect(occurrenceMatchesCalendarDate(task, '2026-12-15', TZ)).toBe(true);
  });

  it('projects a start-only repeat on its start dates', () => {
    const task = {
      status: 'open',
      repeat_rule: 'weekly',
      start_at: T0,
      due_at: null,
    };
    expect(occurrenceMatchesCalendarDate(task, '2026-12-06', TZ)).toBe(true);
    expect(occurrenceMatchesCalendarDate(task, '2026-12-07', TZ)).toBe(false);
  });
});
