import { describe, expect, it } from 'vitest';
import {
  calendarRangeOf,
  calendarSpanOn,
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
    expect(calendarStamp(done, 'completed')).toBe(T0 + DAY);

    // 开始 + 截止同时存在：按区间起点锚定
    expect(calendarStamp({ due_at: T0 + DAY, start_at: T0 }, 'due')).toBe(T0);
    expect(calendarStamp({ due_at: T0 + DAY, start_at: null }, 'due')).toBe(
      T0 + DAY,
    );
    expect(calendarStamp({ due_at: null, start_at: T0 }, 'due')).toBe(T0);
    expect(calendarStamp({ due_at: null, start_at: null }, 'due')).toBe(null);
  });

  it('uses the occurrence start date for repeating tasks', () => {
    const task = {
      repeat_rule: 'weekly',
      start_at: T0,
      due_at: T0 + 30 * DAY,
    };
    // 截止日是整条重复的结束日，不参与落格
    expect(calendarStamp(task, 'due')).toBe(T0);
  });

  it('spans a single task across its start and due days', () => {
    const task = {
      status: 'open',
      repeat_rule: 'none',
      start_at: T0,
      due_at: T0 + 3 * DAY,
    };
    expect(calendarRangeOf(task, TZ)).toEqual({
      start: '2026-11-29',
      end: '2026-12-02',
    });
    expect(calendarSpanOn(task, '2026-11-29', TZ)).toBe('start');
    expect(calendarSpanOn(task, '2026-11-30', TZ)).toBe('middle');
    expect(calendarSpanOn(task, '2026-12-02', TZ)).toBe('end');
    expect(calendarSpanOn(task, '2026-12-03', TZ)).toBe(null);
  });

  it('does not span repeating or same-day tasks', () => {
    expect(
      calendarRangeOf(
        {
          status: 'open',
          repeat_rule: 'weekly',
          start_at: T0,
          due_at: T0 + 3 * DAY,
        },
        TZ,
      ),
    ).toBe(null);
    expect(
      calendarRangeOf(
        {
          status: 'open',
          repeat_rule: 'none',
          start_at: T0,
          due_at: T0,
        },
        TZ,
      ),
    ).toBe(null);
  });

  it('only projects open repeating tasks with a start date', () => {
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

  it('projects daily occurrences after the start day', () => {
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

  it('stops repeating after the due date', () => {
    // 开始 11-29，截止 12-13，每周日重复
    const task = {
      status: 'open',
      repeat_rule: 'weekly',
      start_at: T0,
      due_at: T0 + 14 * DAY,
    };
    expect(occurrenceMatchesCalendarDate(task, '2026-12-06', TZ)).toBe(true);
    // 结束日当天仍算一个期次
    expect(occurrenceMatchesCalendarDate(task, '2026-12-13', TZ)).toBe(true);
    // 超过截止日后不再投影
    expect(occurrenceMatchesCalendarDate(task, '2026-12-20', TZ)).toBe(false);
    expect(occurrenceMatchesCalendarDate(task, '2027-01-03', TZ)).toBe(false);
  });

  it('stops legacy repeats after their due date', () => {
    const task = {
      status: 'open',
      repeat_rule: 'weekly',
      start_at: null,
      due_at: T0,
    };
    // 只有截止日的旧数据：当天就是整条重复的结束日，之后不再投影
    expect(occurrenceMatchesCalendarDate(task, '2026-12-06', TZ)).toBe(false);
    expect(occurrenceMatchesCalendarDate(task, '2026-11-22', TZ)).toBe(false);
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
