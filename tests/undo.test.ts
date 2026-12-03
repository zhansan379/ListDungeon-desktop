import { describe, expect, it } from 'vitest';
import { createTask, completeTask } from '../src/data/commands/taskCommands';
import { readTodaySummary } from '../src/data/services/statsService';
import { ctxAt, openTestDb, T0 } from './helpers/testDb';

describe('undo keeps events auditable', () => {
  it('writes a compensation event instead of deleting history', async () => {
    const { db } = await openTestDb();
    const task = await createTask(db, ctxAt(), { title: '晚间跑步' });
    const done = await completeTask(db, ctxAt(T0), { taskId: task.id });

    const eventsBefore = await db.read((tx) =>
      tx.all<{ event_id: string; type: string; xp: number }>(
        'SELECT event_id, type, xp FROM action_event ORDER BY seq ASC',
      ),
    );
    expect(eventsBefore).toHaveLength(1);

    const { undoTaskComplete } =
      await import('../src/data/commands/taskCommands');
    await undoTaskComplete(db, ctxAt(T0 + 1_000), { occurrenceId: task.id });

    const eventsAfter = await db.read((tx) =>
      tx.all<{
        event_id: string;
        type: string;
        xp: number;
        reverses_event_id: string | null;
      }>(
        'SELECT event_id, type, xp, reverses_event_id FROM action_event ORDER BY seq ASC',
      ),
    );

    expect(eventsAfter).toHaveLength(2);
    expect(eventsAfter[1]).toMatchObject({
      type: 'task_reversed',
      xp: -20,
      reverses_event_id: done.eventId,
    });

    const completion = await db.read((tx) =>
      tx.get<{ reversed_at: number | null; reverse_event_id: string | null }>(
        'SELECT reversed_at, reverse_event_id FROM task_completion WHERE reward_event_id = ?',
        [done.eventId],
      ),
    );
    expect(completion?.reversed_at).toBe(T0 + 1_000);
    expect(completion?.reverse_event_id).toBe(eventsAfter[1]?.event_id);

    const today = await readTodaySummary(db, '2026-11-29');
    expect(today.taskCount).toBe(0);
    expect(today.xpGained).toBe(0);
    expect(today.active).toBe(false);
  });

  it('recomputes level down when the only completion is undone', async () => {
    const { db } = await openTestDb();
    const task = await createTask(db, ctxAt(), { title: '整理评审意见' });
    const done = await completeTask(db, ctxAt(T0), { taskId: task.id });
    expect(done.levelAfter.level).toBe(1);

    const { undoTaskComplete } =
      await import('../src/data/commands/taskCommands');
    const undo = await undoTaskComplete(db, ctxAt(T0 + 1_000), {
      occurrenceId: task.id,
    });

    expect(undo.levelBefore.currentLevelXP).toBe(20);
    expect(undo.levelAfter.currentLevelXP).toBe(0);
    expect(undo.levelAfter.totalValidXP).toBe(0);
  });

  it('keeps outbox entries for both the reward and the reversal', async () => {
    const { db } = await openTestDb();
    const task = await createTask(db, ctxAt(), { title: '回复邮件' });
    await completeTask(db, ctxAt(T0), { taskId: task.id });
    const { undoTaskComplete } =
      await import('../src/data/commands/taskCommands');
    await undoTaskComplete(db, ctxAt(T0 + 1_000), { occurrenceId: task.id });

    const events = await db.read((tx) =>
      tx.get<{ n: number }>(
        `SELECT COUNT(*) AS n FROM outbox WHERE kind = 'event'`,
      ),
    );
    expect(events?.n).toBe(2);
  });
});
