import { makeCommandContext } from '@/platform/appContext';
import { APP_VERSION } from '@/platform/appContext';
import { getDatabase } from '@/platform/db';
import { getTimeZone } from '@/platform/device';
import { SCHEMA_VERSION } from '@/data/sqlite/migrate';
import type { AppDatabase } from '@/data/sqlite/appDatabase';
import { localDate, localDateToEpoch } from '@/domain/time';
import {
  createTask,
  completeTask,
  deleteTask,
  reorderTasks,
  setTasksQuadrant,
  undoTaskComplete,
  updateTask,
  type TaskStepInput,
} from '@/data/commands/taskCommands';
import {
  attachTaskRelations,
  getTaskDetail,
  listTaskRows,
  type TaskListItem,
} from '@/data/services/taskService';
import {
  createTaskTag,
  deleteTaskTag,
  listTaskTags,
  renameTaskTag,
  setTaskTagColor,
} from '@/data/services/tagService';
import {
  countNotesAndGroups,
  createNote,
  createNoteGroup,
  deleteNote,
  deleteNoteGroup,
  listNoteGroups,
  listNotes,
  renameNoteGroup,
  updateNote,
} from '@/data/services/noteService';
import { getDeckDetail, listDeckSummaries } from '@/data/services/skillService';
import {
  createDeck,
  deleteDeck,
  updateDeck,
} from '@/data/commands/deckCommands';
import {
  createCard,
  deleteCard,
  setCardStudyPool,
  toggleCardFavorite,
  updateCard,
} from '@/data/commands/cardCommands';
import {
  emptyMemoryState,
  loadMemoryStateMap,
} from '@/data/services/cardState';
import { readGrowth } from '@/data/services/growthService';
import type { CardRow } from '@/data/rows';
import { isQuadrant, type Quadrant } from '@/domain/quadrant';
import {
  isTaskTagColor,
  normalizeTaskTags,
  parseTaskTags,
} from '@/domain/taskMeta';
import { parseRepeatSpec } from '@/domain/repeat';
import { isNoteColor, defaultNoteColor } from '@/domain/note';
import { isTaskColor } from '@/domain/taskColor';
import { sanitizeNoteHtml } from '@/utils/noteHtml';
import { messageOf } from '@/utils/error';
import {
  cardRowToDto,
  cardToDto,
  deckStatsFromCards,
  deckSummaryToDto,
  deckToDto,
  noteToDto,
  noteGroupToDto,
  taskToDto,
} from './dto';
import type { TaskDto } from './dto';
import type { AiApiReply, AiApiRequest } from './types';

/**
 * 路由层：所有读写都走界面同一套 data/commands + data/services。
 * 这样经验事件、outbox、重复任务派生等副作用与手动操作完全一致。
 */

class ApiProblem extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

function jsonReply(status: number, payload: unknown): AiApiReply {
  return { status, body: JSON.stringify(payload) };
}

function ok(data: unknown): AiApiReply {
  return jsonReply(200, { ok: true, data });
}

function fail(error: unknown): AiApiReply {
  if (error instanceof ApiProblem) {
    return jsonReply(error.status, {
      ok: false,
      error: { code: error.code, message: error.message },
    });
  }
  const raw = messageOf(error);
  const code = /^([A-Z][A-Z0-9_]+)/.exec(raw)?.[1] ?? 'INTERNAL_ERROR';
  const status = code.endsWith('_NOT_FOUND')
    ? 404
    : code.includes('REQUIRED') || code.endsWith('_INVALID')
      ? 400
      : 400;
  return jsonReply(status, {
    ok: false,
    error: { code, message: raw },
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function parseBody(req: AiApiRequest): Record<string, unknown> {
  if (!req.body.trim()) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(req.body);
  } catch {
    throw new ApiProblem(400, 'JSON_INVALID', '请求体不是合法 JSON');
  }
  if (!isRecord(parsed)) {
    throw new ApiProblem(400, 'JSON_INVALID', '请求体必须是 JSON 对象');
  }
  return parsed;
}

function has(body: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(body, key);
}

function stringField(
  body: Record<string, unknown>,
  key: string,
  options: { required?: boolean; max?: number } = {},
): string | undefined {
  if (!has(body, key) || body[key] === null || body[key] === undefined) {
    if (options.required) {
      throw new ApiProblem(400, 'FIELD_REQUIRED', `${key} 不能为空`);
    }
    return undefined;
  }
  if (typeof body[key] !== 'string') {
    throw new ApiProblem(400, 'FIELD_INVALID', `${key} 必须是字符串`);
  }
  const value = body[key].trim();
  if (options.required && !value) {
    throw new ApiProblem(400, 'FIELD_REQUIRED', `${key} 不能为空`);
  }
  if (options.max && value.length > options.max) {
    throw new ApiProblem(
      400,
      'FIELD_TOO_LONG',
      `${key} 超过 ${options.max} 个字符`,
    );
  }
  return value;
}

function booleanField(
  body: Record<string, unknown>,
  key: string,
): boolean | undefined {
  if (!has(body, key) || body[key] === null || body[key] === undefined) {
    return undefined;
  }
  if (typeof body[key] !== 'boolean') {
    throw new ApiProblem(400, 'FIELD_INVALID', `${key} 必须是布尔值`);
  }
  return body[key] as boolean;
}

/** null=清空，undefined=保持不变；支持 YYYY-MM-DD / ISO / 毫秒时间戳。 */
function dateField(
  body: Record<string, unknown>,
  key: string,
  tz: string,
): number | null | undefined {
  if (!has(body, key)) return undefined;
  const raw = body[key];
  if (raw === null || raw === '') return null;
  if (typeof raw === 'number' && Number.isFinite(raw)) return Math.trunc(raw);
  if (typeof raw === 'string') {
    const text = raw.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(text)) {
      return localDateToEpoch(text, 0, 0);
    }
    const parsed = Date.parse(text);
    if (Number.isFinite(parsed)) return parsed;
  }
  throw new ApiProblem(
    400,
    'DATE_INVALID',
    `${key} 需要 YYYY-MM-DD、ISO 时间或毫秒时间戳`,
  );
}

function tagsField(body: Record<string, unknown>): string[] | undefined {
  if (!has(body, 'tags')) return undefined;
  if (!Array.isArray(body.tags)) {
    throw new ApiProblem(400, 'FIELD_INVALID', 'tags 必须是字符串数组');
  }
  return normalizeTaskTags(body.tags.map((item) => String(item)));
}

function stepsField(
  body: Record<string, unknown>,
): TaskStepInput[] | undefined {
  if (!has(body, 'steps')) return undefined;
  if (!Array.isArray(body.steps)) {
    throw new ApiProblem(400, 'FIELD_INVALID', 'steps 必须是数组');
  }
  return body.steps.map((item) => {
    if (typeof item === 'string') return { title: item };
    if (!isRecord(item)) {
      throw new ApiProblem(400, 'FIELD_INVALID', 'steps 项必须是字符串或对象');
    }
    const title =
      stringField(item, 'title', { required: true, max: 200 }) ?? '';
    const step: TaskStepInput = { title };
    if (typeof item.id === 'string' && item.id) step.id = item.id;
    if (typeof item.done === 'boolean') step.done = item.done;
    return step;
  });
}

function difficultyField(
  body: Record<string, unknown>,
): 'easy' | 'normal' | 'hard' | undefined {
  if (!has(body, 'difficulty') || body.difficulty === null) return undefined;
  const value = String(body.difficulty);
  if (value !== 'easy' && value !== 'normal' && value !== 'hard') {
    throw new ApiProblem(
      400,
      'DIFFICULTY_INVALID',
      'difficulty 只能是 easy/normal/hard',
    );
  }
  return value;
}

function quadrantField(
  body: Record<string, unknown>,
): Quadrant | null | undefined {
  if (!has(body, 'quadrant')) return undefined;
  if (body.quadrant === null) return null;
  const value = String(body.quadrant);
  if (!isQuadrant(value)) {
    throw new ApiProblem(
      400,
      'QUADRANT_INVALID',
      'quadrant 只能是 q1/q2/q3/q4 或 null',
    );
  }
  return value;
}

function repeatField(
  body: Record<string, unknown>,
  anchor: number,
  tz: string,
): string | undefined {
  if (!has(body, 'repeatRule') || body.repeatRule === null) return undefined;
  const value = String(body.repeatRule).trim();
  if (!value) return 'none';
  if (value === 'none' || value === 'custom') return value;
  if (!parseRepeatSpec(value, anchor, tz)) {
    throw new ApiProblem(
      400,
      'REPEAT_RULE_INVALID',
      'repeatRule 不合法，例如 none/daily/weekly:1,3/monthly:15/custom:2:week:1,4',
    );
  }
  return value;
}

function requireTask(task: TaskListItem | null, id: string): TaskListItem {
  if (!task) {
    throw new ApiProblem(404, 'TASK_NOT_FOUND', `任务不存在: ${id}`);
  }
  return task;
}

function parseQuery(req: AiApiRequest): URLSearchParams {
  const url = new URL(req.path, 'http://127.0.0.1');
  return url.searchParams;
}

function routePath(req: AiApiRequest): string {
  const url = new URL(req.path, 'http://127.0.0.1');
  return url.pathname.replace(/\/+$/, '') || '/';
}

function decode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function queryInt(
  query: URLSearchParams,
  key: string,
  fallback: number,
  min: number,
  max: number,
): number {
  const raw = Number(query.get(key));
  if (!Number.isFinite(raw)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(raw)));
}

const ENDPOINTS = [
  { method: 'GET', path: '/api/v1/health', summary: '应用与数据库版本' },
  {
    method: 'GET',
    path: '/api/v1/overview',
    summary: '任务/便签/技能数量概览',
  },
  {
    method: 'GET',
    path: '/api/v1/tasks',
    summary:
      '任务列表（status/scheduled/tag/quadrant/q/dueFrom/dueTo/limit/offset）',
  },
  { method: 'POST', path: '/api/v1/tasks', summary: '新建任务' },
  { method: 'GET', path: '/api/v1/tasks/{id}', summary: '任务详情' },
  {
    method: 'PATCH',
    path: '/api/v1/tasks/{id}',
    summary: '修改任务（字段传 null 清空）',
  },
  {
    method: 'DELETE',
    path: '/api/v1/tasks/{id}',
    summary: '删除任务（软删除）',
  },
  {
    method: 'POST',
    path: '/api/v1/tasks/{id}/complete',
    summary: '完成任务，body.occurrenceDate 指定重复期次',
  },
  {
    method: 'POST',
    path: '/api/v1/tasks/{id}/undo',
    summary: '撤销最近一次完成',
  },
  {
    method: 'PATCH',
    path: '/api/v1/tasks/{id}/steps/{stepId}',
    summary: '改子任务标题/完成态',
  },
  {
    method: 'DELETE',
    path: '/api/v1/tasks/{id}/steps/{stepId}',
    summary: '删除子任务',
  },
  {
    method: 'POST',
    path: '/api/v1/tasks/batch',
    summary: '批量 quadrant/tag/complete/delete/reorder',
  },
  { method: 'GET', path: '/api/v1/tags', summary: '标签列表（含使用次数）' },
  { method: 'POST', path: '/api/v1/tags', summary: '新建标签' },
  {
    method: 'PATCH',
    path: '/api/v1/tags/{name}',
    summary: '标签改名（自动合并）或改色',
  },
  {
    method: 'DELETE',
    path: '/api/v1/tags/{name}',
    summary: '删除标签并从任务移除',
  },
  { method: 'GET', path: '/api/v1/notes', summary: '便签与分组' },
  { method: 'POST', path: '/api/v1/notes', summary: '新建便签' },
  {
    method: 'PATCH',
    path: '/api/v1/notes/{id}',
    summary: '改便签正文/颜色/分组',
  },
  { method: 'DELETE', path: '/api/v1/notes/{id}', summary: '删除便签' },
  { method: 'GET', path: '/api/v1/note-groups', summary: '便签分组列表' },
  { method: 'POST', path: '/api/v1/note-groups', summary: '新建便签分组' },
  { method: 'PATCH', path: '/api/v1/note-groups/{id}', summary: '分组改名' },
  {
    method: 'DELETE',
    path: '/api/v1/note-groups/{id}',
    summary: '删除分组（组内便签回到未分组）',
  },
  {
    method: 'GET',
    path: '/api/v1/decks',
    summary: '技能系列表（含章节与计数）',
  },
  { method: 'POST', path: '/api/v1/decks', summary: '新建技能系或章节' },
  {
    method: 'GET',
    path: '/api/v1/decks/{id}',
    summary: '技能系详情（含卡片）',
  },
  { method: 'PATCH', path: '/api/v1/decks/{id}', summary: '技能系/章节改名' },
  {
    method: 'DELETE',
    path: '/api/v1/decks/{id}',
    summary: '删除技能系（软删除）',
  },
  {
    method: 'GET',
    path: '/api/v1/cards',
    summary: '卡片列表（deckId/q/limit/offset）',
  },
  { method: 'POST', path: '/api/v1/cards', summary: '新建卡片' },
  { method: 'PATCH', path: '/api/v1/cards/{id}', summary: '修改卡片正反面' },
  {
    method: 'DELETE',
    path: '/api/v1/cards/{id}',
    summary: '删除卡片（软删除）',
  },
  { method: 'POST', path: '/api/v1/cards/{id}/favorite', summary: '切换收藏' },
  {
    method: 'POST',
    path: '/api/v1/cards/{id}/study-pool',
    summary: '加入/移出学习卡池',
  },
  {
    method: 'GET',
    path: '/api/v1/stats',
    summary: '成长快照（等级/连续/每日统计）',
  },
];

async function listTaskDtos(
  db: AppDatabase,
  query: URLSearchParams,
  tz: string,
): Promise<unknown> {
  const statusRaw = query.get('status') ?? 'open';
  const status =
    statusRaw === 'done' ? 'done' : statusRaw === 'all' ? 'all' : 'open';
  const all = await listTaskRows(db, 'all');
  const tag = (query.get('tag') ?? '').trim();
  const quadrant = (query.get('quadrant') ?? '').trim();
  const text = (query.get('q') ?? '').trim().toLowerCase();
  const scheduled = (query.get('scheduled') ?? '').trim();
  const dueFrom = query.get('dueFrom');
  const dueTo = query.get('dueTo');
  const limit = queryInt(query, 'limit', 200, 1, 1000);
  const offset = queryInt(query, 'offset', 0, 0, 100000);

  const counts = { open: 0, done: 0, future: 0 };
  const now = Date.now();
  for (const task of all) {
    if (task.status === 'done') counts.done += 1;
    else if (
      task.start_at !== null &&
      localDate(task.start_at, tz) > localDate(now, tz)
    ) {
      counts.future += 1;
    } else {
      counts.open += 1;
    }
  }

  const filtered = all.filter((task) => {
    if (status === 'open' && task.status === 'done') return false;
    if (status === 'done' && task.status !== 'done') return false;
    const future =
      task.start_at !== null &&
      localDate(task.start_at, tz) > localDate(now, tz);
    if (scheduled === 'future' && (!future || task.status === 'done')) {
      return false;
    }
    if (scheduled === 'open' && (future || task.status === 'done')) {
      return false;
    }
    if (tag && !parseTaskTags(task.tags).includes(tag)) return false;
    if (quadrant) {
      const value = isQuadrant(task.quadrant) ? task.quadrant : null;
      if (quadrant === 'unclassified' ? value !== null : value !== quadrant) {
        return false;
      }
    }
    if (text) {
      const haystack =
        `${task.title}\n${task.note ?? ''}\n${task.tags}`.toLowerCase();
      if (!haystack.includes(text)) return false;
    }
    if (dueFrom || dueTo) {
      if (task.due_at === null) return false;
      const due = localDate(task.due_at, tz);
      if (dueFrom && due < dueFrom) return false;
      if (dueTo && due > dueTo) return false;
    }
    return true;
  });

  const pageRows = filtered.slice(offset, offset + limit);
  // 子任务和完成记录只给当页数据补齐，别为整库附加关系。
  const page = await db.read((tx) => attachTaskRelations(tx, pageRows));
  return {
    total: filtered.length,
    returned: page.length,
    offset,
    limit,
    counts,
    tasks: page.map((task) => taskToDto(task, tz, now)),
  };
}

async function createTaskFromBody(
  db: AppDatabase,
  body: Record<string, unknown>,
  tz: string,
): Promise<TaskDto> {
  const ctx = makeCommandContext();
  const title = stringField(body, 'title', { required: true, max: 200 }) ?? '';
  const startAt = dateField(body, 'startAt', tz);
  const dueAt = dateField(body, 'dueAt', tz);
  const remindAt = dateField(body, 'remindAt', tz);
  const repeatRule = repeatField(body, startAt ?? dueAt ?? Date.now(), tz);
  const quadrant = quadrantField(body);
  const colorRaw = stringField(body, 'color');
  const color = colorRaw && isTaskColor(colorRaw) ? colorRaw : undefined;

  const row = await createTask(db, ctx, {
    title,
    note: stringField(body, 'note') ?? null,
    difficulty: difficultyField(body),
    tags: tagsField(body) ?? [],
    quadrant: quadrant ?? null,
    color,
    startAt: startAt ?? null,
    dueAt: dueAt ?? null,
    remindAt: remindAt ?? null,
    repeatRule: repeatRule ?? 'none',
    steps: stepsField(body) ?? [],
  });
  const detail = await getTaskDetail(db, row.id);
  return taskToDto(requireTask(detail, row.id), tz);
}

async function updateTaskFromBody(
  db: AppDatabase,
  taskId: string,
  body: Record<string, unknown>,
  tz: string,
): Promise<TaskDto> {
  const existing = requireTask(await getTaskDetail(db, taskId), taskId);
  const ctx = makeCommandContext();
  const startAt = dateField(body, 'startAt', tz);
  const dueAt = dateField(body, 'dueAt', tz);
  const anchor =
    startAt ?? existing.start_at ?? dueAt ?? existing.due_at ?? Date.now();

  const updated = await updateTask(db, ctx, {
    taskId,
    title: stringField(body, 'title', { max: 200 }) ?? existing.title,
    note: has(body, 'note') ? (stringField(body, 'note') ?? null) : undefined,
    difficulty: difficultyField(body),
    tags: tagsField(body),
    quadrant: quadrantField(body),
    startAt: startAt === undefined ? undefined : startAt,
    dueAt: dueAt === undefined ? undefined : dueAt,
    remindAt: has(body, 'remindAt')
      ? (dateField(body, 'remindAt', tz) ?? null)
      : undefined,
    repeatRule: repeatField(body, anchor, tz),
    steps: stepsField(body),
  });
  const detail = await getTaskDetail(db, updated.id);
  return taskToDto(requireTask(detail, taskId), tz);
}

async function taskDetailDto(
  db: AppDatabase,
  taskId: string,
  tz: string,
): Promise<TaskDto> {
  return taskToDto(requireTask(await getTaskDetail(db, taskId), taskId), tz);
}

async function handleTasks(
  db: AppDatabase,
  req: AiApiRequest,
  path: string,
  tz: string,
): Promise<AiApiReply> {
  const method = req.method;
  const query = parseQuery(req);

  if (path === '/api/v1/tasks' && method === 'GET') {
    return ok(await listTaskDtos(db, query, tz));
  }
  if (path === '/api/v1/tasks' && method === 'POST') {
    return ok(await createTaskFromBody(db, parseBody(req), tz));
  }

  if (path === '/api/v1/tasks/batch' && method === 'POST') {
    const body = parseBody(req);
    const op = String(body.op ?? '');
    const ids = Array.isArray(body.ids)
      ? body.ids.map((item) => String(item)).filter(Boolean)
      : [];
    if (!ids.length) {
      throw new ApiProblem(400, 'IDS_REQUIRED', 'ids 不能为空');
    }
    const ctx = makeCommandContext();
    if (op === 'quadrant') {
      const quadrant = quadrantField(body);
      if (quadrant === undefined) {
        throw new ApiProblem(400, 'QUADRANT_REQUIRED', '缺少 quadrant');
      }
      const updated = await setTasksQuadrant(db, ctx, ids, quadrant);
      return ok({ updated });
    }
    if (op === 'reorder') {
      await reorderTasks(db, ctx, ids);
      return ok({ updated: ids.length });
    }
    if (op === 'delete') {
      for (const id of ids) await deleteTask(db, ctx, id);
      return ok({ updated: ids.length });
    }
    if (op === 'complete') {
      const results: Array<Record<string, unknown>> = [];
      for (const id of ids) {
        try {
          results.push({
            id,
            ...(await completeTask(db, ctx, { taskId: id })),
          });
        } catch (error) {
          results.push({ id, status: 'error', error: messageOf(error) });
        }
      }
      return ok({
        updated: results.filter((item) => item.status === 'completed').length,
        results,
      });
    }
    if (op === 'tag') {
      const add = Array.isArray(body.addTags)
        ? body.addTags.map((item) => String(item))
        : [];
      const remove = Array.isArray(body.removeTags)
        ? body.removeTags.map((item) => String(item))
        : [];
      if (!add.length && !remove.length) {
        throw new ApiProblem(
          400,
          'TAGS_REQUIRED',
          'addTags / removeTags 至少提供一个',
        );
      }
      let updated = 0;
      const results: Array<Record<string, unknown>> = [];
      for (const id of ids) {
        try {
          const detail = requireTask(await getTaskDetail(db, id), id);
          const next = normalizeTaskTags([
            ...parseTaskTags(detail.tags).filter(
              (tag) => !remove.includes(tag),
            ),
            ...add,
          ]);
          await updateTask(db, ctx, {
            taskId: id,
            title: detail.title,
            tags: next,
          });
          updated += 1;
          results.push({ id, tags: next });
        } catch (error) {
          results.push({ id, error: messageOf(error) });
        }
      }
      return ok({ updated, results });
    }
    throw new ApiProblem(
      400,
      'BATCH_OP_INVALID',
      'op 只能是 quadrant/tag/complete/delete/reorder',
    );
  }

  const taskMatch = /^\/api\/v1\/tasks\/([^/]+)$/.exec(path);
  if (taskMatch) {
    const taskId = decode(taskMatch[1] ?? '');
    if (method === 'GET') return ok(await taskDetailDto(db, taskId, tz));
    if (method === 'PATCH') {
      return ok(await updateTaskFromBody(db, taskId, parseBody(req), tz));
    }
    if (method === 'DELETE') {
      await deleteTask(db, makeCommandContext(), taskId);
      return ok({ deleted: taskId });
    }
  }

  const completeMatch = /^\/api\/v1\/tasks\/([^/]+)\/complete$/.exec(path);
  if (completeMatch && method === 'POST') {
    const taskId = decode(completeMatch[1] ?? '');
    const body = parseBody(req);
    const occurrenceDate =
      typeof body.occurrenceDate === 'string' ? body.occurrenceDate.trim() : '';
    const ctx = makeCommandContext();
    const result = await completeTask(db, ctx, {
      taskId,
      occurrenceId: occurrenceDate ? `${taskId}:${occurrenceDate}` : undefined,
    });

    let spawnedTask: TaskDto | null = null;
    if (result.eventId) {
      const row = await db.read((tx) =>
        tx.get<{ spawned_task_id: string | null }>(
          'SELECT spawned_task_id FROM task_completion WHERE reward_event_id = ?',
          [result.eventId],
        ),
      );
      if (row?.spawned_task_id) {
        spawnedTask = await taskDetailDto(db, row.spawned_task_id, tz);
      }
    }
    return ok({
      ...result,
      task: await taskDetailDto(db, taskId, tz),
      spawnedTask,
    });
  }

  const undoMatch = /^\/api\/v1\/tasks\/([^/]+)\/undo$/.exec(path);
  if (undoMatch && method === 'POST') {
    const taskId = decode(undoMatch[1] ?? '');
    const result = await undoTaskComplete(db, makeCommandContext(), { taskId });
    return ok({ ...result, task: await taskDetailDto(db, taskId, tz) });
  }

  const stepMatch = /^\/api\/v1\/tasks\/([^/]+)\/steps\/([^/]+)$/.exec(path);
  if (stepMatch) {
    const taskId = decode(stepMatch[1] ?? '');
    const stepId = decode(stepMatch[2] ?? '');
    const existing = requireTask(await getTaskDetail(db, taskId), taskId);
    const step = existing.steps.find((item) => item.id === stepId);
    if (!step) {
      throw new ApiProblem(
        404,
        'TASK_STEP_NOT_FOUND',
        `子任务不存在: ${stepId}`,
      );
    }
    if (method === 'PATCH') {
      const body = parseBody(req);
      const title = stringField(body, 'title', { max: 200 }) ?? step.title;
      const done = booleanField(body, 'done') ?? step.done === 1;
      const steps: TaskStepInput[] = existing.steps.map((item) => ({
        id: item.id,
        title: item.id === stepId ? title : item.title,
        done: item.id === stepId ? done : item.done === 1,
      }));
      return ok(await updateTaskFromBody(db, taskId, { steps }, tz));
    }
    if (method === 'DELETE') {
      const steps: TaskStepInput[] = existing.steps
        .filter((item) => item.id !== stepId)
        .map((item) => ({
          id: item.id,
          title: item.title,
          done: item.done === 1,
        }));
      return ok(await updateTaskFromBody(db, taskId, { steps }, tz));
    }
  }

  throw new ApiProblem(404, 'ROUTE_NOT_FOUND', `未知接口: ${method} ${path}`);
}

async function handleTags(
  db: AppDatabase,
  req: AiApiRequest,
  path: string,
): Promise<AiApiReply> {
  if (path === '/api/v1/tags' && req.method === 'GET') {
    return ok({ tags: await listTaskTags(db) });
  }
  if (path === '/api/v1/tags' && req.method === 'POST') {
    const body = parseBody(req);
    const name = stringField(body, 'name', { required: true, max: 8 }) ?? '';
    const colorRaw = stringField(body, 'color');
    if (colorRaw && !isTaskTagColor(colorRaw)) {
      throw new ApiProblem(
        400,
        'TAG_COLOR_INVALID',
        'color 只能是 red/orange/yellow/green/blue/purple',
      );
    }
    await createTaskTag(
      db,
      name,
      isTaskTagColor(colorRaw) ? colorRaw : undefined,
    );
    return ok({ tags: await listTaskTags(db) });
  }

  const match = /^\/api\/v1\/tags\/([^/]+)$/.exec(path);
  if (match) {
    const name = decode(match[1] ?? '');
    if (req.method === 'PATCH') {
      const body = parseBody(req);
      const nextName = stringField(body, 'name', { max: 8 });
      const colorRaw = stringField(body, 'color');
      if (nextName && nextName !== name)
        await renameTaskTag(db, name, nextName);
      if (colorRaw) {
        if (!isTaskTagColor(colorRaw)) {
          throw new ApiProblem(400, 'TAG_COLOR_INVALID', 'color 不合法');
        }
        await setTaskTagColor(db, nextName ?? name, colorRaw);
      }
      return ok({ tags: await listTaskTags(db) });
    }
    if (req.method === 'DELETE') {
      const affected = await deleteTaskTag(db, name);
      return ok({ deleted: name, affectedTasks: affected });
    }
  }

  throw new ApiProblem(
    404,
    'ROUTE_NOT_FOUND',
    `未知接口: ${req.method} ${path}`,
  );
}

async function handleNotes(
  db: AppDatabase,
  req: AiApiRequest,
  path: string,
): Promise<AiApiReply> {
  if (path === '/api/v1/notes' && req.method === 'GET') {
    return ok({
      notes: (await listNotes(db)).map(noteToDto),
      groups: (await listNoteGroups(db)).map(noteGroupToDto),
    });
  }
  if (path === '/api/v1/notes' && req.method === 'POST') {
    const body = parseBody(req);
    const colorRaw = stringField(body, 'color');
    const color = isNoteColor(colorRaw) ? colorRaw : defaultNoteColor();
    const groupId =
      typeof body.groupId === 'string' && body.groupId ? body.groupId : null;
    const row = await createNote(db, groupId, color);
    if (has(body, 'content')) {
      const content = sanitizeNoteHtml(String(body.content ?? ''));
      await updateNote(db, row.id, { content });
    }
    const latest = (await listNotes(db)).find((note) => note.id === row.id);
    return ok(latest ? noteToDto(latest) : noteToDto(row));
  }

  const match = /^\/api\/v1\/notes\/([^/]+)$/.exec(path);
  if (match) {
    const id = decode(match[1] ?? '');
    if (req.method === 'PATCH') {
      const body = parseBody(req);
      const patch: {
        content?: string;
        color?: string;
        group_id?: string | null;
      } = {};
      if (has(body, 'content'))
        patch.content = sanitizeNoteHtml(String(body.content ?? ''));
      if (has(body, 'color')) {
        const colorRaw = stringField(body, 'color');
        if (!isNoteColor(colorRaw)) {
          throw new ApiProblem(400, 'NOTE_COLOR_INVALID', 'color 不合法');
        }
        patch.color = colorRaw;
      }
      if (has(body, 'groupId')) {
        patch.group_id =
          typeof body.groupId === 'string' && body.groupId
            ? body.groupId
            : null;
      }
      await updateNote(db, id, patch);
      const latest = (await listNotes(db)).find((note) => note.id === id);
      if (!latest)
        throw new ApiProblem(404, 'NOTE_NOT_FOUND', `便签不存在: ${id}`);
      return ok(noteToDto(latest));
    }
    if (req.method === 'DELETE') {
      await deleteNote(db, id);
      return ok({ deleted: id });
    }
  }

  if (path === '/api/v1/note-groups' && req.method === 'GET') {
    return ok({ groups: (await listNoteGroups(db)).map(noteGroupToDto) });
  }
  if (path === '/api/v1/note-groups' && req.method === 'POST') {
    const name =
      stringField(parseBody(req), 'name', { required: true, max: 40 }) ?? '';
    return ok(noteGroupToDto(await createNoteGroup(db, name)));
  }
  const groupMatch = /^\/api\/v1\/note-groups\/([^/]+)$/.exec(path);
  if (groupMatch) {
    const id = decode(groupMatch[1] ?? '');
    if (req.method === 'PATCH') {
      const name =
        stringField(parseBody(req), 'name', { required: true, max: 40 }) ?? '';
      await renameNoteGroup(db, id, name);
      return ok({ id, name });
    }
    if (req.method === 'DELETE') {
      await deleteNoteGroup(db, id);
      return ok({ deleted: id });
    }
  }

  throw new ApiProblem(
    404,
    'ROUTE_NOT_FOUND',
    `未知接口: ${req.method} ${path}`,
  );
}

async function handleSkills(
  db: AppDatabase,
  req: AiApiRequest,
  path: string,
  tz: string,
): Promise<AiApiReply> {
  if (path === '/api/v1/decks' && req.method === 'GET') {
    const summaries = await listDeckSummaries(db, Date.now());
    const text = (parseQuery(req).get('q') ?? '').trim().toLowerCase();
    const filtered = text
      ? summaries.filter((item) => item.deck.name.toLowerCase().includes(text))
      : summaries;
    return ok({ decks: filtered.map(deckSummaryToDto) });
  }
  if (path === '/api/v1/decks' && req.method === 'POST') {
    const body = parseBody(req);
    const name = stringField(body, 'name', { required: true, max: 80 }) ?? '';
    const parentId = typeof body.parentId === 'string' ? body.parentId : null;
    const groupId = typeof body.groupId === 'string' ? body.groupId : null;
    const row = await createDeck(db, makeCommandContext(), {
      name,
      parentId,
      groupId,
    });
    const detail = await getDeckDetail(db, row.id);
    if (!detail) {
      throw new ApiProblem(404, 'DECK_NOT_FOUND', `技能系不存在: ${row.id}`);
    }
    return ok({
      deck: deckToDto(
        detail.deck,
        detail.chapters,
        deckStatsFromCards(detail.cards, detail.deckXP, detail.deckLevel),
      ),
    });
  }

  const deckMatch = /^\/api\/v1\/decks\/([^/]+)$/.exec(path);
  if (deckMatch) {
    const deckId = decode(deckMatch[1] ?? '');
    if (req.method === 'GET') {
      const detail = await getDeckDetail(db, deckId);
      if (!detail) {
        throw new ApiProblem(404, 'DECK_NOT_FOUND', `技能系不存在: ${deckId}`);
      }
      const withCards = parseQuery(req).get('cards') !== '0';
      return ok({
        deck: deckToDto(
          detail.deck,
          detail.chapters,
          deckStatsFromCards(detail.cards, detail.deckXP, detail.deckLevel),
        ),
        cards: withCards
          ? detail.cards.map((item) => cardToDto(item, tz))
          : undefined,
      });
    }
    if (req.method === 'PATCH') {
      const body = parseBody(req);
      const name = stringField(body, 'name', { required: true, max: 80 }) ?? '';
      await updateDeck(db, makeCommandContext(), { deckId, name });
      const detail = await getDeckDetail(db, deckId);
      if (!detail) {
        throw new ApiProblem(404, 'DECK_NOT_FOUND', `技能系不存在: ${deckId}`);
      }
      return ok({
        deck: deckToDto(
          detail.deck,
          detail.chapters,
          deckStatsFromCards(detail.cards, detail.deckXP, detail.deckLevel),
        ),
      });
    }
    if (req.method === 'DELETE') {
      const removed = await deleteDeck(db, makeCommandContext(), deckId);
      return ok({ deleted: deckId, cards: removed });
    }
  }

  if (path === '/api/v1/cards' && req.method === 'GET') {
    const query = parseQuery(req);
    const deckId = query.get('deckId');
    const text = (query.get('q') ?? '').trim();
    const limit = queryInt(query, 'limit', 100, 1, 500);
    const offset = queryInt(query, 'offset', 0, 0, 100000);
    const result = await db.read(async (tx) => {
      const where: string[] = ['c.deleted_at IS NULL'];
      const params: unknown[] = [];
      if (deckId) {
        where.push('c.deck_id = ?');
        params.push(deckId);
      }
      if (text) {
        where.push('(c.front LIKE ? OR c.back LIKE ?)');
        params.push(`%${text}%`, `%${text}%`);
      }
      const totalRow = await tx.get<{ n: number }>(
        `SELECT COUNT(*) AS n FROM card c WHERE ${where.join(' AND ')}`,
        params,
      );
      const cards = await tx.all<CardRow>(
        `SELECT c.* FROM card c
         WHERE ${where.join(' AND ')}
         ORDER BY c.updated_at DESC
         LIMIT ? OFFSET ?`,
        [...params, limit, offset],
      );
      const states = await loadMemoryStateMap(
        tx,
        cards.map((card) => card.id),
      );
      return {
        total: Number(totalRow?.n ?? 0),
        cards: cards.map((card) =>
          cardToDto(
            {
              card,
              state: states.get(card.id) ?? emptyMemoryState(card),
            },
            tz,
          ),
        ),
      };
    });
    return ok({ ...result, offset, limit });
  }
  if (path === '/api/v1/cards' && req.method === 'POST') {
    const body = parseBody(req);
    const deckId = stringField(body, 'deckId', { required: true }) ?? '';
    const front = stringField(body, 'front', { required: true }) ?? '';
    const back = stringField(body, 'back', { required: true }) ?? '';
    const row = await createCard(db, makeCommandContext(), {
      deckId,
      chapterId: typeof body.chapterId === 'string' ? body.chapterId : null,
      front,
      back,
      source: typeof body.source === 'string' ? body.source : null,
    });
    return ok({ card: cardRowToDto(row) });
  }

  const cardMatch = /^\/api\/v1\/cards\/([^/]+)$/.exec(path);
  if (cardMatch) {
    const cardId = decode(cardMatch[1] ?? '');
    if (req.method === 'PATCH') {
      const body = parseBody(req);
      const row = await updateCard(db, makeCommandContext(), {
        cardId,
        front: stringField(body, 'front', { required: true }) ?? '',
        back: stringField(body, 'back', { required: true }) ?? '',
      });
      return ok({ card: cardRowToDto(row) });
    }
    if (req.method === 'DELETE') {
      await deleteCard(db, makeCommandContext(), cardId);
      return ok({ deleted: cardId });
    }
  }

  const favoriteMatch = /^\/api\/v1\/cards\/([^/]+)\/favorite$/.exec(path);
  if (favoriteMatch && req.method === 'POST') {
    const cardId = decode(favoriteMatch[1] ?? '');
    const favorite = await toggleCardFavorite(db, makeCommandContext(), cardId);
    return ok({ id: cardId, isFavorite: favorite === 1 });
  }

  const poolMatch = /^\/api\/v1\/cards\/([^/]+)\/study-pool$/.exec(path);
  if (poolMatch && req.method === 'POST') {
    const cardId = decode(poolMatch[1] ?? '');
    const inPool = booleanField(parseBody(req), 'inPool');
    if (inPool === undefined) {
      throw new ApiProblem(400, 'FIELD_REQUIRED', 'inPool 不能为空');
    }
    await setCardStudyPool(db, makeCommandContext(), cardId, inPool);
    return ok({ id: cardId, inStudyPool: inPool });
  }

  throw new ApiProblem(
    404,
    'ROUTE_NOT_FOUND',
    `未知接口: ${req.method} ${path}`,
  );
}

async function handleStats(db: AppDatabase): Promise<AiApiReply> {
  const tz = getTimeZone();
  const today = localDate(Date.now(), tz);
  const snapshot = await readGrowth(db, { today, days: 30, studyDays: 30, tz });
  return ok({
    level: snapshot.level,
    today: snapshot.today,
    streak: snapshot.streak,
    bestStreak: snapshot.bestStreak,
    activeDays: snapshot.activeDays,
    totalTasks: snapshot.totalTasks,
    totalReviews: snapshot.totalReviews,
    source: snapshot.source,
    mastery: snapshot.mastery,
    days: snapshot.days,
    study: snapshot.study,
  });
}

async function handleOverview(db: AppDatabase): Promise<AiApiReply> {
  const tz = getTimeZone();
  const today = localDate(Date.now(), tz);
  const now = Date.now();
  const tasks = await listTaskRows(db, 'all');
  let open = 0;
  let future = 0;
  let done = 0;
  for (const task of tasks) {
    if (task.status === 'done') done += 1;
    else if (
      task.start_at !== null &&
      localDate(task.start_at, tz) > localDate(now, tz)
    ) {
      future += 1;
    } else {
      open += 1;
    }
  }
  const notes = await countNotesAndGroups(db);
  const decks = await listDeckSummaries(db, now);
  const stats = await readGrowth(db, { today, days: 7, tz });
  return ok({
    today,
    tasks: { open, future, done },
    notes: { count: notes.notes, groups: notes.groups },
    skills: {
      decks: decks.length,
      cards: decks.reduce((sum, item) => sum + item.cardCount, 0),
      due: decks.reduce((sum, item) => sum + item.dueCount, 0),
    },
    todayStat: stats.today,
    streak: stats.streak,
    level: stats.level,
  });
}

export async function handleAiApiRequest(
  req: AiApiRequest,
): Promise<AiApiReply> {
  try {
    const db = await getDatabase();
    const tz = getTimeZone();
    const path = routePath(req);

    let reply: AiApiReply;
    if (path === '/api/v1/health') {
      reply = ok({
        appVersion: APP_VERSION,
        schemaVersion: SCHEMA_VERSION,
        timeZone: tz,
        serverTime: Date.now(),
      });
    } else if (path === '/api/v1/overview') {
      reply = await handleOverview(db);
    } else if (path === '/api/v1/openapi') {
      reply = ok({
        version: 1,
        description:
          'ListDungeon 本地数据接口。时间戳统一为毫秒；日期字段同时提供本地日期。',
        endpoints: ENDPOINTS,
      });
    } else if (path === '/api/v1/stats') {
      reply = await handleStats(db);
    } else if (path.startsWith('/api/v1/tasks')) {
      reply = await handleTasks(db, req, path, tz);
    } else if (path.startsWith('/api/v1/tags')) {
      reply = await handleTags(db, req, path);
    } else if (
      path.startsWith('/api/v1/notes') ||
      path.startsWith('/api/v1/note-groups')
    ) {
      reply = await handleNotes(db, req, path);
    } else if (
      path.startsWith('/api/v1/decks') ||
      path.startsWith('/api/v1/cards')
    ) {
      reply = await handleSkills(db, req, path, tz);
    } else {
      throw new ApiProblem(
        404,
        'ROUTE_NOT_FOUND',
        `未知接口: ${req.method} ${path}`,
      );
    }

    if (req.method !== 'GET') {
      notifyDataChanged(scopeOf(path));
    }
    return reply;
  } catch (error) {
    return fail(error);
  }
}

function scopeOf(path: string): 'tasks' | 'tags' | 'notes' | 'skills' {
  if (
    path.startsWith('/api/v1/notes') ||
    path.startsWith('/api/v1/note-groups')
  ) {
    return 'notes';
  }
  if (path.startsWith('/api/v1/tags')) return 'tags';
  if (path.startsWith('/api/v1/decks') || path.startsWith('/api/v1/cards')) {
    return 'skills';
  }
  return 'tasks';
}

/** 通知主界面刷新；App.vue 监听后刷新对应 store，任务变化会再广播给悬浮窗。 */
export function notifyDataChanged(
  scope: 'tasks' | 'tags' | 'notes' | 'skills',
): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(
    new CustomEvent('listdungeon-ai-data-changed', { detail: { scope } }),
  );
}
