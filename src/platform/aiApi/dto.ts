import type { CardWithState, DeckSummary } from '@/data/services/skillService';
import type { TaskListItem } from '@/data/services/taskService';
import type { LevelInfo } from '@/domain/types';
import type {
  CardRow,
  DeckRow,
  MemoryStateRow,
  NoteGroupRow,
  NoteRow,
} from '@/data/rows';
import { parseQuadrant } from '@/domain/quadrant';
import { isTaskFuture, isTaskStarted } from '@/domain/taskSchedule';
import { parseTaskTags } from '@/domain/taskMeta';
import { localDate } from '@/domain/time';

export interface TaskStepDto {
  id: string;
  title: string;
  done: boolean;
  sortOrder: number;
}

export interface TaskDto {
  id: string;
  title: string;
  note: string | null;
  difficulty: string;
  status: 'open' | 'done';
  /** ms 时间戳；日期型字段同时给出本地日期，方便直接阅读和写回 */
  startAt: number | null;
  dueAt: number | null;
  remindAt: number | null;
  startDate: string | null;
  dueDate: string | null;
  remindDate: string | null;
  repeatRule: string;
  tags: string[];
  quadrant: string | null;
  color: string;
  sortOrder: number;
  createdAt: number;
  updatedAt: number;
  completedAt: number | null;
  /** 到开始日之前为 future，已完成的任务为 done */
  scheduled: 'open' | 'future' | 'done';
  steps: TaskStepDto[];
}

export interface NoteDto {
  id: string;
  groupId: string | null;
  content: string;
  color: string;
  sortOrder: number;
  createdAt: number;
  updatedAt: number;
}

export interface ChapterDto {
  id: string;
  name: string;
  parentId: string | null;
  groupId: string | null;
  sortOrder: number;
  createdAt: number;
  updatedAt: number;
}

export interface DeckDto {
  id: string;
  name: string;
  parentId: string | null;
  groupId: string | null;
  builtinId: string | null;
  sortOrder: number;
  createdAt: number;
  updatedAt: number;
  cardCount: number;
  dueCount: number;
  newCount: number;
  masteredCount: number;
  deckXP: number;
  level: LevelInfo;
  chapters: ChapterDto[];
}

export interface MemoryDto {
  dueAt: number | null;
  dueDate: string | null;
  reviewCount: number;
  lastIntervalDays: number;
  lastRating: string | null;
  stability: number | null;
  difficulty: number | null;
  retrievability: number | null;
  inStudyPool: boolean;
  fsrsState: number | null;
  fsrsLapses: number | null;
}

export interface CardDto {
  id: string;
  deckId: string;
  chapterId: string | null;
  front: string;
  back: string;
  source: string | null;
  sortOrder: number;
  isFavorite: boolean;
  createdAt: number;
  updatedAt: number;
  memory: MemoryDto;
}

function dateOf(value: number | null, tz: string): string | null {
  return value === null ? null : localDate(value, tz);
}

export function taskToDto(
  task: TaskListItem,
  tz: string,
  now = Date.now(),
): TaskDto {
  return {
    id: task.id,
    title: task.title,
    note: task.note,
    difficulty: task.difficulty,
    status: task.status === 'done' ? 'done' : 'open',
    startAt: task.start_at,
    dueAt: task.due_at,
    remindAt: task.remind_at,
    startDate: dateOf(task.start_at, tz),
    dueDate: dateOf(task.due_at, tz),
    remindDate: dateOf(task.remind_at, tz),
    repeatRule: task.repeat_rule,
    tags: parseTaskTags(task.tags),
    quadrant: parseQuadrant(task.quadrant),
    color: task.color,
    sortOrder: task.sort_order,
    createdAt: task.created_at,
    updatedAt: task.updated_at,
    completedAt: task.completed_at,
    scheduled:
      task.status === 'done'
        ? 'done'
        : isTaskFuture(task.start_at, now, tz)
          ? 'future'
          : 'open',
    steps: task.steps.map((step) => ({
      id: step.id,
      title: step.title,
      done: step.done === 1,
      sortOrder: step.sort_order,
    })),
  };
}

export function noteGroupToDto(group: NoteGroupRow): {
  id: string;
  name: string;
  sortOrder: number;
  createdAt: number;
  updatedAt: number;
} {
  return {
    id: group.id,
    name: group.name,
    sortOrder: group.sort_order,
    createdAt: group.created_at,
    updatedAt: group.updated_at,
  };
}

export function noteToDto(note: NoteRow): NoteDto {
  return {
    id: note.id,
    groupId: note.group_id,
    content: note.content,
    color: note.color,
    sortOrder: note.sort_order,
    createdAt: note.created_at,
    updatedAt: note.updated_at,
  };
}

function deckBase(
  deck: DeckRow,
): Omit<
  DeckDto,
  'cardCount' | 'dueCount' | 'newCount' | 'masteredCount' | 'deckXP' | 'level'
> {
  return {
    id: deck.id,
    name: deck.name,
    parentId: deck.parent_id,
    groupId: deck.group_id,
    builtinId: deck.builtin_id,
    sortOrder: deck.sort_order,
    createdAt: deck.created_at,
    updatedAt: deck.updated_at,
    chapters: [],
  };
}

export function chapterToDto(deck: DeckRow): ChapterDto {
  return {
    id: deck.id,
    name: deck.name,
    parentId: deck.parent_id,
    groupId: deck.group_id,
    sortOrder: deck.sort_order,
    createdAt: deck.created_at,
    updatedAt: deck.updated_at,
  };
}

export interface DeckStats {
  cardCount: number;
  dueCount: number;
  newCount: number;
  masteredCount: number;
  deckXP: number;
  level: LevelInfo;
}

/** 从技能系详情里的卡片状态实时统计，避免章节只有 0 这种误导值。 */
export function deckStatsFromCards(
  cards: readonly CardWithState[],
  deckXP: number,
  level: LevelInfo,
  now = Date.now(),
): DeckStats {
  const stats: DeckStats = {
    cardCount: cards.length,
    dueCount: 0,
    newCount: 0,
    masteredCount: 0,
    deckXP,
    level,
  };
  for (const { state } of cards) {
    if (state.in_study_pool !== 1) continue;
    if (state.due_at !== null && state.due_at <= now) stats.dueCount += 1;
    if (state.review_count === 0 && state.due_at === null) stats.newCount += 1;
    if (state.last_interval_days >= 30) stats.masteredCount += 1;
  }
  return stats;
}

export function deckSummaryToDto(summary: DeckSummary): DeckDto {
  return {
    ...deckBase(summary.deck),
    cardCount: summary.cardCount,
    dueCount: summary.dueCount,
    newCount: summary.newCount,
    masteredCount: summary.masteredCount,
    deckXP: summary.deckXP,
    level: summary.deckLevel,
    chapters: summary.chapters.map(chapterToDto),
  };
}

export function deckToDto(
  deck: DeckRow,
  chapters: readonly DeckRow[],
  stats: DeckStats,
): DeckDto {
  return {
    ...deckBase(deck),
    ...stats,
    chapters: chapters.map(chapterToDto),
  };
}

export function memoryToDto(state: MemoryStateRow, tz: string): MemoryDto {
  return {
    dueAt: state.due_at,
    dueDate: dateOf(state.due_at, tz),
    reviewCount: state.review_count,
    lastIntervalDays: state.last_interval_days,
    lastRating: state.last_rating,
    stability: state.stability,
    difficulty: state.difficulty,
    retrievability: state.retrievability,
    inStudyPool: state.in_study_pool === 1,
    fsrsState: state.fsrs_state,
    fsrsLapses: state.fsrs_lapses,
  };
}

export function cardToDto(item: CardWithState, tz: string): CardDto {
  return {
    ...cardRowToDto(item.card),
    memory: memoryToDto(item.state, tz),
  };
}

export function cardRowToDto(card: CardRow): Omit<CardDto, 'memory'> {
  return {
    id: card.id,
    deckId: card.deck_id,
    chapterId: card.chapter_id,
    front: card.front,
    back: card.back,
    source: card.source,
    sortOrder: card.sort_order,
    isFavorite: card.is_favorite === 1,
    createdAt: card.created_at,
    updatedAt: card.updated_at,
  };
}

export function isStarted(
  startAt: number | null,
  now: number,
  tz: string,
): boolean {
  return isTaskStarted(startAt, now, tz);
}
