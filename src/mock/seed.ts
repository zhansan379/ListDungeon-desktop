import type { RawSql } from '@/data/driver';
import type { AppDatabase } from '@/data/sqlite/appDatabase';
import { rebuildDailyStats } from '@/data/services/statsService';
import { serializeTaskTags } from '@/domain/taskMeta';
import {
  DAY_MS,
  getDeviceTimeZone,
  localDate,
  localDateToEpoch,
  shiftLocalDate,
} from '@/domain/time';
import { MOCK_ENABLED, MOCK_SEED_VERSION } from './config';
import { currentLocale } from '@/i18n';

const APP_VERSION = '1.0.0-mock';

type Difficulty = 'easy' | 'normal' | 'hard';
interface Moment {
  date: string;
  ms: number;
}

interface TaskStepSeed {
  title: string;
  done?: boolean;
}

interface TaskSeed {
  id: string;
  title: string;
  note?: string | null;
  difficulty: Difficulty;
  tags?: string[];
  quadrant?: 'q1' | 'q2' | 'q3' | 'q4';
  due?: { offset: number; hour: number; minute?: number } | null;
  remind?: { offset: number; hour: number; minute?: number } | null;
  repeat?: string;
  status?: 'open' | 'done';
  created: { offset: number; hour: number; minute?: number };
  completed?: { offset: number; hour: number; minute?: number; xp: number };
  steps?: TaskStepSeed[];
}

interface NoteGroupSeed {
  id: string;
  name: string;
  sortOrder: number;
}

interface NoteSeed {
  id: string;
  groupId: string | null;
  color: string;
  content: string;
  sortOrder: number;
  created: { offset: number; hour: number; minute?: number };
  updated: { offset: number; hour: number; minute?: number };
}

interface EventSeed {
  eventId: string;
  type: string;
  sourceType: string;
  sourceId: string;
  deckId?: string | null;
  dedupeKey: string;
  xp: number;
  occurredAt: number;
  reversesEventId?: string | null;
  algoVersion?: string | null;
  payload?: unknown;
}

const TASKS_ZH: TaskSeed[] = [
  {
    id: 'mock-task-long',
    title:
      '把《深入理解计算机系统》第三版第六章「存储器层次结构」的读书笔记整理成可复习的闪卡，并补充缓存命中率、局部性原理和写回策略的例题',
    note: '这一章的概念特别多，先别急着做完整套笔记。先把「缓存为什么有效」「局部性如何被利用」「写回和写直达各自的代价」三条主线写清楚，再给每个概念配一张能自测的卡片。例题只做 6.4 节，错题要记录错因，不要只抄答案。',
    difficulty: 'hard',
    tags: ['学习', 'CSAPP', '存储器', '长期项目'],
    quadrant: 'q1',
    due: { offset: 0, hour: 20 },
    remind: { offset: 0, hour: 19 },
    repeat: 'weekly',
    created: { offset: -6, hour: 9 },
    steps: [
      {
        title:
          '拆出第 6 章的关键概念：缓存、局部性、写回 / 写直达、命中率与缺失代价',
        done: true,
      },
      {
        title:
          '为每个概念写 2 张问答卡，题面只写一个可以独立回答的问题，答案补一个例子',
      },
      {
        title:
          '做一遍 6.4 节的练习题，把错题原因写成一句话，而不是只记正确答案',
      },
    ],
  },
  {
    id: 'mock-task-mail',
    title: '给团队写一封关于下周迭代范围的同步邮件',
    note: '重点说明这次砍掉了哪些需求，以及为什么。',
    difficulty: 'normal',
    tags: ['工作'],
    quadrant: 'q2',
    due: { offset: 1, hour: 18 },
    created: { offset: -5, hour: 10 },
  },
  {
    id: 'mock-task-url',
    title:
      'Reply to Sarah about the Q4 roadmap sync — include the revised timeline, the open questions from last Friday, and the link to the shared doc',
    note: 'Reference: https://example.com/workspace/roadmap/q4/very/long/path/that/should/wrap/nicely?utm_source=email&utm_medium=thread&utm_campaign=q4-roadmap-sync-2026',
    difficulty: 'easy',
    tags: ['Work', 'Followup'],
    quadrant: 'q2',
    due: { offset: 2, hour: 12 },
    created: { offset: -4, hour: 11 },
  },
  {
    id: 'mock-task-reading',
    title: '每日阅读 20 页',
    note: '读不完也没关系，先保持每天翻开书。',
    difficulty: 'easy',
    tags: ['阅读'],
    quadrant: 'q2',
    due: { offset: 0, hour: 22 },
    repeat: 'daily',
    created: { offset: -30, hour: 8 },
  },
  {
    id: 'mock-task-design',
    title: '整理设计稿：首页空状态、加载状态、错误状态与长文本溢出',
    note: '把每种状态都截一张图，标出需要开发注意的边界条件。长文本要覆盖中文、英文、URL、emoji 和连续数字。',
    difficulty: 'normal',
    tags: ['设计', '边界'],
    quadrant: 'q2',
    due: { offset: 3, hour: 17 },
    created: { offset: -3, hour: 14 },
    steps: [
      { title: '空状态：没有任务、没有技能系、没有收藏', done: true },
      { title: '加载状态：首屏骨架与按钮忙碌态', done: true },
      { title: '错误状态：数据库打开失败、导入失败、通知权限被拒' },
      { title: '长文本：标题、备注、标签、章节名、卡片题面与答案' },
      {
        title:
          '把以上截图整理进一个文档，并在每条下面写一句「这里最容易坏在哪里」',
      },
    ],
  },
  {
    id: 'mock-task-unbroken',
    title:
      '排查 https://example.com/a/very/long/path/that/keeps/going/and/going/until/it/definitely/wraps?query=abcdefghijklmnopqrstuvwxyz0123456789',
    difficulty: 'normal',
    due: null,
    created: { offset: -2, hour: 15 },
  },
  {
    id: 'mock-task-bills',
    title: '交水电费',
    difficulty: 'easy',
    tags: ['生活'],
    quadrant: 'q3',
    due: { offset: -1, hour: 12 },
    remind: { offset: -1, hour: 9 },
    created: { offset: -8, hour: 9 },
  },
  {
    id: 'mock-task-emoji',
    title:
      '🧪 验证「长文本 + emoji + 数字 1234567890」在卡片里的折行表现，顺便看看标签很多时会不会把标题挤到下一行',
    note: '这段备注故意写得很长很长很长：先是一段中文，然后 mixed English words, then a URL-like token https://example.com/abcdefghijklmnopqrstuvwxyz0123456789, 最后再来一串 emoji 🧪🧱🪄✨。',
    difficulty: 'normal',
    tags: ['测试', 'UI', '长文本', '边界'],
    quadrant: 'q4',
    due: { offset: 4, hour: 16 },
    created: { offset: -1, hour: 16 },
  },
  {
    id: 'mock-task-minimal',
    title: '只写标题，不写备注和标签',
    difficulty: 'easy',
    due: null,
    created: { offset: 0, hour: 8 },
  },
  {
    id: 'mock-task-done-1',
    title: '完成今日最重要的一件事：把季度复盘写成 3 条可执行结论',
    difficulty: 'normal',
    tags: ['复盘'],
    due: { offset: 0, hour: 9 },
    status: 'done',
    created: { offset: -2, hour: 9 },
    completed: { offset: 0, hour: 9, minute: 10, xp: 20 },
    steps: [
      { title: '列出本季度做成的三件事', done: true },
      { title: '给每件事写一个「下次继续 / 下次别做」的判断', done: true },
    ],
  },
  {
    id: 'mock-task-done-2',
    title: '清理收件箱并归档 20 封邮件',
    difficulty: 'easy',
    tags: ['收件箱'],
    due: { offset: 0, hour: 10 },
    status: 'done',
    created: { offset: -1, hour: 8 },
    completed: { offset: 0, hour: 10, minute: 20, xp: 10 },
  },
  {
    id: 'mock-task-done-3',
    title: '写一页产品路线图草稿，标出「必须做 / 可以等 / 先不做」',
    difficulty: 'hard',
    tags: ['产品'],
    due: { offset: 0, hour: 14 },
    status: 'done',
    created: { offset: -1, hour: 9 },
    completed: { offset: 0, hour: 14, minute: 30, xp: 40 },
  },
  {
    id: 'mock-task-done-4',
    title: '整理上周的会议纪要并同步给三位项目成员',
    difficulty: 'normal',
    tags: ['会议'],
    due: { offset: -1, hour: 18 },
    status: 'done',
    created: { offset: -3, hour: 10 },
    completed: { offset: -1, hour: 18, minute: 5, xp: 20 },
    steps: [
      { title: '补全决策记录和待办负责人', done: true },
      { title: '把待办拆成可以独立完成的小项', done: true },
    ],
  },
  {
    id: 'mock-task-done-5',
    title: '每日拉伸 10 分钟',
    difficulty: 'easy',
    tags: ['健康'],
    due: { offset: -1, hour: 21 },
    repeat: 'daily',
    status: 'done',
    created: { offset: -20, hour: 21 },
    completed: { offset: -1, hour: 21, minute: 15, xp: 10 },
  },
  {
    id: 'mock-task-done-6',
    title: '把上周的读书笔记整理成可搜索的摘录',
    difficulty: 'normal',
    tags: ['学习', '长期项目'],
    due: { offset: -8, hour: 21 },
    status: 'done',
    created: { offset: -12, hour: 9 },
    completed: { offset: -8, hour: 21, minute: 40, xp: 20 },
  },
  {
    id: 'mock-task-done-7',
    title: '给旧项目补一份 README：启动方式、目录结构、容易踩的坑',
    difficulty: 'hard',
    tags: ['工作', '文档'],
    due: { offset: -15, hour: 18 },
    status: 'done',
    created: { offset: -20, hour: 10 },
    completed: { offset: -15, hour: 18, minute: 20, xp: 40 },
  },
  {
    id: 'mock-task-done-8',
    title: '换掉用了三年的水杯',
    difficulty: 'easy',
    tags: ['生活'],
    due: null,
    status: 'done',
    created: { offset: -25, hour: 20 },
    completed: { offset: -24, hour: 12, minute: 5, xp: 10 },
  },
  {
    id: 'mock-task-done-9',
    title: '月度复盘：这个月哪三件事值得继续做',
    difficulty: 'normal',
    tags: ['复盘', '生活'],
    due: { offset: -34, hour: 21 },
    status: 'done',
    created: { offset: -36, hour: 9 },
    completed: { offset: -33, hour: 21, minute: 30, xp: 20 },
    steps: [
      { title: '列出这个月完成的三件事', done: true },
      { title: '标出哪一件最值得下个月继续做', done: true },
    ],
  },
  {
    id: 'mock-task-future-1',
    title: '明天早上把周报发给团队',
    difficulty: 'normal',
    tags: ['工作'],
    due: { offset: 1, hour: 9 },
    repeat: 'weekly',
    created: { offset: -2, hour: 9 },
  },
  {
    id: 'mock-task-future-2',
    title: '后天复盘这周的闪卡，挑出仍然模糊的三张',
    difficulty: 'easy',
    tags: ['学习', '复盘'],
    due: { offset: 2, hour: 20 },
    repeat: 'weekly',
    created: { offset: -1, hour: 20 },
  },
];

const TASKS_EN: TaskSeed[] = [
  {
    id: 'mock-task-long',
    title:
      'Turn Chapter 6 of CSAPP into reviewable flashcards — memory hierarchy, hit rate, locality, write-back vs write-through, plus practice problems',
    note: 'Chapter 6 is concept-heavy, so do not try to write the whole notebook at once. Start with three threads: why caches work, how locality is exploited, and what each write policy costs. Then give every concept one self-test card. Only do the exercises in 6.4, and write down why you got a problem wrong instead of copying the answer.',
    difficulty: 'hard',
    tags: ['Study', 'CSAPP', 'Memory', 'Long-term'],
    quadrant: 'q1',
    due: { offset: 0, hour: 20 },
    remind: { offset: 0, hour: 19 },
    repeat: 'weekly',
    created: { offset: -6, hour: 9 },
    steps: [
      {
        title:
          'Extract the key ideas: cache, locality, write-back / write-through, hit rate and miss penalty',
        done: true,
      },
      {
        title:
          'Write two Q&A cards per concept — one answerable question on the front, one example on the back',
      },
      {
        title:
          'Work through the 6.4 exercises and record the cause of each mistake in one sentence',
      },
    ],
  },
  {
    id: 'mock-task-mail',
    title: "Write a team email about next sprint's scope",
    note: 'Call out what was cut and why.',
    difficulty: 'normal',
    tags: ['Work'],
    quadrant: 'q2',
    due: { offset: 1, hour: 18 },
    created: { offset: -5, hour: 10 },
  },
  {
    id: 'mock-task-url',
    title:
      'Reply to Sarah about the Q4 roadmap sync — include the revised timeline, the open questions from last Friday, and the link to the shared doc',
    note: 'Reference: https://example.com/workspace/roadmap/q4/very/long/path/that/should/wrap/nicely?utm_source=email&utm_medium=thread&utm_campaign=q4-roadmap-sync-2026',
    difficulty: 'easy',
    tags: ['Work', 'Followup'],
    quadrant: 'q2',
    due: { offset: 2, hour: 12 },
    created: { offset: -4, hour: 11 },
  },
  {
    id: 'mock-task-reading',
    title: 'Read 20 pages a day',
    note: 'It is fine not to finish; just keep opening the book every day.',
    difficulty: 'easy',
    tags: ['Reading'],
    quadrant: 'q2',
    due: { offset: 0, hour: 22 },
    repeat: 'daily',
    created: { offset: -30, hour: 8 },
  },
  {
    id: 'mock-task-design',
    title:
      'Review the design spec: home empty, loading, error and long-text overflow states',
    note: 'Screenshot each state and mark the edge cases engineering needs to handle. Long text should cover Chinese, English, URLs, emoji and long digit runs.',
    difficulty: 'normal',
    tags: ['Design', 'Edge cases'],
    quadrant: 'q2',
    due: { offset: 3, hour: 17 },
    created: { offset: -3, hour: 14 },
    steps: [
      { title: 'Empty: no tasks, no decks, no favorites', done: true },
      { title: 'Loading: first-screen skeleton and busy buttons', done: true },
      {
        title:
          'Error: database open, import and notification permission failures',
      },
      {
        title:
          'Long text: titles, notes, tags, chapter names, card fronts and backs',
      },
      {
        title:
          'Collect the screenshots into one doc and add “where is this most likely to break?” under each',
      },
    ],
  },
  {
    id: 'mock-task-unbroken',
    title:
      'Triage https://example.com/a/very/long/path/that/keeps/going/and/going/until/it/definitely/wraps?query=abcdefghijklmnopqrstuvwxyz0123456789',
    difficulty: 'normal',
    due: null,
    created: { offset: -2, hour: 15 },
  },
  {
    id: 'mock-task-bills',
    title: 'Pay the utility bills',
    difficulty: 'easy',
    tags: ['Life'],
    quadrant: 'q3',
    due: { offset: -1, hour: 12 },
    remind: { offset: -1, hour: 9 },
    created: { offset: -8, hour: 9 },
  },
  {
    id: 'mock-task-emoji',
    title:
      '🧪 Check how “long text + emoji + digits 1234567890” wraps in a card, and whether many tags push the title down',
    note: 'This note is deliberately long: first some English, then 一段中文, then a URL-like token https://example.com/abcdefghijklmnopqrstuvwxyz0123456789, and finally a run of emoji 🧪🧱🪄✨.',
    difficulty: 'normal',
    tags: ['Testing', 'UI', 'Long text', 'Edge cases'],
    quadrant: 'q4',
    due: { offset: 4, hour: 16 },
    created: { offset: -1, hour: 16 },
  },
  {
    id: 'mock-task-minimal',
    title: 'Title only, no note and no tags',
    difficulty: 'easy',
    due: null,
    created: { offset: 0, hour: 8 },
  },
  {
    id: 'mock-task-done-1',
    title:
      "Finish today's most important thing: write the quarterly review as 3 actionable conclusions",
    difficulty: 'normal',
    tags: ['Review'],
    due: { offset: 0, hour: 9 },
    status: 'done',
    created: { offset: -2, hour: 9 },
    completed: { offset: 0, hour: 9, minute: 10, xp: 20 },
    steps: [
      { title: 'List three things this quarter went well', done: true },
      {
        title: 'Write a “continue / stop” call for each of them',
        done: true,
      },
    ],
  },
  {
    id: 'mock-task-done-2',
    title: 'Clear the inbox and archive 20 emails',
    difficulty: 'easy',
    tags: ['Inbox'],
    due: { offset: 0, hour: 10 },
    status: 'done',
    created: { offset: -1, hour: 8 },
    completed: { offset: 0, hour: 10, minute: 20, xp: 10 },
  },
  {
    id: 'mock-task-done-3',
    title: 'Draft a one-page product roadmap: must do / can wait / not now',
    difficulty: 'hard',
    tags: ['Product'],
    due: { offset: 0, hour: 14 },
    status: 'done',
    created: { offset: -1, hour: 9 },
    completed: { offset: 0, hour: 14, minute: 30, xp: 40 },
  },
  {
    id: 'mock-task-done-4',
    title: "Tidy last week's meeting notes and share with three teammates",
    difficulty: 'normal',
    tags: ['Meeting'],
    due: { offset: -1, hour: 18 },
    status: 'done',
    created: { offset: -3, hour: 10 },
    completed: { offset: -1, hour: 18, minute: 5, xp: 20 },
    steps: [
      { title: 'Fill in decisions and action owners', done: true },
      {
        title: 'Split actions into independently completable items',
        done: true,
      },
    ],
  },
  {
    id: 'mock-task-done-5',
    title: 'Stretch for 10 minutes every day',
    difficulty: 'easy',
    tags: ['Health'],
    due: { offset: -1, hour: 21 },
    repeat: 'daily',
    status: 'done',
    created: { offset: -20, hour: 21 },
    completed: { offset: -1, hour: 21, minute: 15, xp: 10 },
  },
  {
    id: 'mock-task-done-6',
    title: "Turn last week's reading notes into searchable excerpts",
    difficulty: 'normal',
    tags: ['Study', 'Long-term'],
    due: { offset: -8, hour: 21 },
    status: 'done',
    created: { offset: -12, hour: 9 },
    completed: { offset: -8, hour: 21, minute: 40, xp: 20 },
  },
  {
    id: 'mock-task-done-7',
    title: 'Write a README for the old project: setup, structure, gotchas',
    difficulty: 'hard',
    tags: ['Work', 'Docs'],
    due: { offset: -15, hour: 18 },
    status: 'done',
    created: { offset: -20, hour: 10 },
    completed: { offset: -15, hour: 18, minute: 20, xp: 40 },
  },
  {
    id: 'mock-task-done-8',
    title: 'Replace the water bottle I have used for three years',
    difficulty: 'easy',
    tags: ['Life'],
    due: null,
    status: 'done',
    created: { offset: -25, hour: 20 },
    completed: { offset: -24, hour: 12, minute: 5, xp: 10 },
  },
  {
    id: 'mock-task-done-9',
    title: 'Monthly review: which three things are worth continuing',
    difficulty: 'normal',
    tags: ['Review', 'Life'],
    due: { offset: -34, hour: 21 },
    status: 'done',
    created: { offset: -36, hour: 9 },
    completed: { offset: -33, hour: 21, minute: 30, xp: 20 },
    steps: [
      { title: 'List three things finished this month', done: true },
      { title: 'Mark the one most worth continuing next month', done: true },
    ],
  },
  {
    id: 'mock-task-future-1',
    title: 'Send the weekly report to the team tomorrow morning',
    difficulty: 'normal',
    tags: ['Work'],
    due: { offset: 1, hour: 9 },
    repeat: 'weekly',
    created: { offset: -2, hour: 9 },
  },
  {
    id: 'mock-task-future-2',
    title:
      "Review this week's flashcards the day after tomorrow and pick the three still fuzzy",
    difficulty: 'easy',
    tags: ['Study', 'Review'],
    due: { offset: 2, hour: 20 },
    repeat: 'weekly',
    created: { offset: -1, hour: 20 },
  },
];

const NOTE_GROUPS_ZH: NoteGroupSeed[] = [
  { id: 'mock-note-group-ideas', name: '灵感收集', sortOrder: 0 },
  { id: 'mock-note-group-work', name: '工作记录', sortOrder: 1 },
  { id: 'mock-note-group-reading', name: '读书摘抄', sortOrder: 2 },
];

const NOTE_GROUPS_EN: NoteGroupSeed[] = [
  { id: 'mock-note-group-ideas', name: 'Idea inbox', sortOrder: 0 },
  { id: 'mock-note-group-work', name: 'Work log', sortOrder: 1 },
  { id: 'mock-note-group-reading', name: 'Reading excerpts', sortOrder: 2 },
];

const NOTES_ZH: NoteSeed[] = [
  {
    id: 'mock-note-01',
    groupId: 'mock-note-group-ideas',
    color: 'yellow',
    sortOrder: 0,
    created: { offset: -5, hour: 9 },
    updated: { offset: 0, hour: 10, minute: 20 },
    content:
      '<b>今天先把边界写清楚</b><div>只记录，不管理。灵感来了先放下，之后再整理。</div><div><u>下一步</u>：给每条灵感补一个「可以立刻做的最小动作」。</div>',
  },
  {
    id: 'mock-note-02',
    groupId: 'mock-note-group-ideas',
    color: 'purple',
    sortOrder: 1,
    created: { offset: -8, hour: 20 },
    updated: { offset: -1, hour: 21, minute: 5 },
    content:
      '<div><s>不要等到状态好才开始</s></div><div>先完成，再优化。</div><div>今天试了 25 分钟专注 + 5 分钟休息，效率比硬撑一小时高。</div>',
  },
  {
    id: 'mock-note-03',
    groupId: 'mock-note-group-ideas',
    color: 'green',
    sortOrder: 2,
    created: { offset: -10, hour: 8 },
    updated: { offset: -3, hour: 8, minute: 40 },
    content:
      '<b>读书摘录</b><div>「局部性原理」：程序倾向于重复访问最近用过的数据和附近的地址。</div><div>缓存命中率 = 命中次数 / 总访问次数。</div>',
  },
  {
    id: 'mock-note-04',
    groupId: 'mock-note-group-work',
    color: 'blue',
    sortOrder: 0,
    created: { offset: -7, hour: 16 },
    updated: { offset: -2, hour: 17, minute: 10 },
    content:
      '<div><b>周会要说的三件事</b></div><div>1. 需求范围已经收敛，先做可用版本。</div><div>2. 下周三前给出联调时间。</div><div>3. 风险：旧数据迁移需要单独排期。</div>',
  },
  {
    id: 'mock-note-05',
    groupId: 'mock-note-group-work',
    color: 'orange',
    sortOrder: 1,
    created: { offset: -9, hour: 9 },
    updated: { offset: -4, hour: 9 },
    content:
      '<div>排查记录：悬浮窗高度变化后，透明区域仍会拦截点击。</div><div>原因：窗口 setSize 权限缺失，调用静默失败。</div><div><u>结论</u>：capabilities 里补 allow-set-size。</div>',
  },
  {
    id: 'mock-note-06',
    groupId: 'mock-note-group-reading',
    color: 'gray',
    sortOrder: 0,
    created: { offset: -12, hour: 21 },
    updated: { offset: -5, hour: 22, minute: 15 },
    content:
      '<div><b>《深度工作》</b></div><div>高质量产出 = 时间 × 专注度。</div><div>把注意力当成有限资源，而不是随时可再生的东西。</div>',
  },
  {
    id: 'mock-note-07',
    groupId: 'mock-note-group-reading',
    color: 'pink',
    sortOrder: 1,
    created: { offset: -15, hour: 19 },
    updated: { offset: -7, hour: 19, minute: 30 },
    content:
      '<div>摘抄：</div><div>「你如何度过一天，就如何度过一生。」</div><div>今天先把最重要的一件事做完，再打开消息。</div>',
  },
  {
    id: 'mock-note-08',
    groupId: null,
    color: 'yellow',
    sortOrder: 0,
    created: { offset: -1, hour: 8 },
    updated: { offset: 0, hour: 9, minute: 15 },
    content:
      '<div><b>随手记</b></div><div>牛奶、咖啡豆、洗衣液。</div><div>回来路上顺便取快递。</div>',
  },
  {
    id: 'mock-note-09',
    groupId: null,
    color: 'blue',
    sortOrder: 1,
    created: { offset: -6, hour: 14 },
    updated: { offset: -6, hour: 14 },
    content: '',
  },
];

const NOTES_EN: NoteSeed[] = [
  {
    id: 'mock-note-01',
    groupId: 'mock-note-group-ideas',
    color: 'yellow',
    sortOrder: 0,
    created: { offset: -5, hour: 9 },
    updated: { offset: 0, hour: 10, minute: 20 },
    content:
      '<b>Write the boundary down first</b><div>Capture, do not manage. Park the idea now and sort it later.</div><div><u>Next</u>: turn each idea into one smallest next action.</div>',
  },
  {
    id: 'mock-note-02',
    groupId: 'mock-note-group-ideas',
    color: 'purple',
    sortOrder: 1,
    created: { offset: -8, hour: 20 },
    updated: { offset: -1, hour: 21, minute: 5 },
    content:
      '<div><s>Do not wait to feel ready.</s></div><div>Finish first, then improve.</div><div>25 minutes of focus plus a 5-minute break beat an hour of forcing it today.</div>',
  },
  {
    id: 'mock-note-03',
    groupId: 'mock-note-group-ideas',
    color: 'green',
    sortOrder: 2,
    created: { offset: -10, hour: 8 },
    updated: { offset: -3, hour: 8, minute: 40 },
    content:
      '<b>Reading notes</b><div>Locality: programs tend to reuse recently touched data and nearby addresses.</div><div>Cache hit rate = hits / total accesses.</div>',
  },
  {
    id: 'mock-note-04',
    groupId: 'mock-note-group-work',
    color: 'blue',
    sortOrder: 0,
    created: { offset: -7, hour: 16 },
    updated: { offset: -2, hour: 17, minute: 10 },
    content:
      '<div><b>Three things for the weekly sync</b></div><div>1. Scope is locked; ship the usable version first.</div><div>2. Give an integration date by next Wednesday.</div><div>3. Risk: old-data migration needs its own slot.</div>',
  },
  {
    id: 'mock-note-05',
    groupId: 'mock-note-group-work',
    color: 'orange',
    sortOrder: 1,
    created: { offset: -9, hour: 9 },
    updated: { offset: -4, hour: 9 },
    content:
      '<div>Debug log: after the floating widget changes height, transparent areas still swallow clicks.</div><div>Cause: the setSize permission was missing, so the call failed silently.</div><div><u>Fix</u>: add allow-set-size to capabilities.</div>',
  },
  {
    id: 'mock-note-06',
    groupId: 'mock-note-group-reading',
    color: 'gray',
    sortOrder: 0,
    created: { offset: -12, hour: 21 },
    updated: { offset: -5, hour: 22, minute: 15 },
    content:
      '<div><b>Deep Work</b></div><div>High-quality output = time × focus.</div><div>Treat attention as a finite resource, not something that regenerates on demand.</div>',
  },
  {
    id: 'mock-note-07',
    groupId: 'mock-note-group-reading',
    color: 'pink',
    sortOrder: 1,
    created: { offset: -15, hour: 19 },
    updated: { offset: -7, hour: 19, minute: 30 },
    content:
      '<div>Quote:</div><div>“How you spend your day is how you spend your life.”</div><div>Do the most important thing first, then open messages.</div>',
  },
  {
    id: 'mock-note-08',
    groupId: null,
    color: 'yellow',
    sortOrder: 0,
    created: { offset: -1, hour: 8 },
    updated: { offset: 0, hour: 9, minute: 15 },
    content:
      '<div><b>Quick note</b></div><div>Milk, coffee beans, laundry detergent.</div><div>Pick up the parcel on the way back.</div>',
  },
  {
    id: 'mock-note-09',
    groupId: null,
    color: 'blue',
    sortOrder: 1,
    created: { offset: -6, hour: 14 },
    updated: { offset: -6, hour: 14 },
    content: '',
  },
];

function isRepeating(rule: string | undefined): boolean {
  return Boolean(rule && rule !== 'none' && rule !== 'custom');
}

async function clearMockRows(tx: RawSql): Promise<void> {
  const statements = [
    "DELETE FROM task_step WHERE id LIKE 'mock-%' OR task_id LIKE 'mock-%'",
    "DELETE FROM task_completion WHERE id LIKE 'mock-%' OR task_id LIKE 'mock-%'",
    "DELETE FROM task WHERE id LIKE 'mock-%'",
    'DELETE FROM task_tag',
    "DELETE FROM note WHERE id LIKE 'mock-%'",
    "UPDATE note SET group_id = NULL WHERE group_id LIKE 'mock-note-group-%'",
    "DELETE FROM note_group WHERE id LIKE 'mock-%'",
    "DELETE FROM memory_state WHERE card_id LIKE 'mock-%'",
    "DELETE FROM review WHERE id LIKE 'mock-%'",
    "DELETE FROM card WHERE id LIKE 'mock-%'",
    "DELETE FROM deck WHERE id LIKE 'mock-%'",
    "DELETE FROM action_event WHERE event_id LIKE 'mock-%' OR (source_type = 'task' AND source_id LIKE 'mock-%')",
    "DELETE FROM focus_session WHERE id LIKE 'mock-%'",
    "DELETE FROM focus_break WHERE id LIKE 'mock-%'",
    "DELETE FROM outbox WHERE id LIKE 'mock-%'",
    'DELETE FROM daily_stat',
    "DELETE FROM meta WHERE key = 'mock_seed_version'",
    "DELETE FROM meta WHERE key = 'mock_seed_locale'",
  ];
  for (const statement of statements) {
    await tx.exec(statement);
  }
}

async function upsertMeta(
  tx: RawSql,
  key: string,
  value: string,
): Promise<void> {
  await tx.exec(
    `INSERT INTO meta(key, value) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    [key, value],
  );
}

export async function maybeSeedMockData(db: AppDatabase): Promise<void> {
  if (!MOCK_ENABLED) return;

  const seeded = await db.read(async (tx) => ({
    version: await tx.get<{ value: string }>(
      "SELECT value FROM meta WHERE key = 'mock_seed_version'",
    ),
    locale: await tx.get<{ value: string }>(
      "SELECT value FROM meta WHERE key = 'mock_seed_locale'",
    ),
  }));
  if (
    Number(seeded.version?.value) === MOCK_SEED_VERSION &&
    seeded.locale?.value === currentLocale()
  ) {
    return;
  }

  try {
    await seedMockData(db);
  } catch (error) {
    console.warn('[ListDungeon] Mock 数据写入失败', error);
  }
}

async function seedMockData(db: AppDatabase): Promise<void> {
  const now = Date.now();
  const tz = getDeviceTimeZone();
  const today = localDate(now, tz);
  const locale = currentLocale();
  const tasks = locale === 'en-US' ? TASKS_EN : TASKS_ZH;

  const at = (offset: number, hour: number, minute = 0): Moment => {
    const date = shiftLocalDate(today, offset);
    return { date, ms: localDateToEpoch(date, hour, minute) };
  };

  await db.write(async (tx) => {
    const deviceRow = await tx.get<{ value: string }>(
      "SELECT value FROM meta WHERE key = 'device_id'",
    );
    const deviceId = deviceRow?.value ?? 'mock-device';

    await clearMockRows(tx);

    // 旧预览库可能残留非 mock 事件，seq 从现有最大值继续，避免唯一索引冲突
    const seqRow = await tx.get<{ seq: number | null }>(
      'SELECT MAX(seq) AS seq FROM action_event',
    );
    let seq = Number(seqRow?.seq ?? 0);

    const addEvent = async (event: EventSeed): Promise<void> => {
      seq += 1;
      await tx.exec(
        `INSERT INTO action_event (
           event_id, type, source_type, source_id, deck_id, dedupe_key, xp,
           occurred_at, local_date, tz, reverses_event_id, algo_version,
           app_version, device_id, seq, payload, synced_at
         ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,NULL)`,
        [
          event.eventId,
          event.type,
          event.sourceType,
          event.sourceId,
          event.deckId ?? null,
          event.dedupeKey,
          event.xp,
          event.occurredAt,
          localDate(event.occurredAt, tz),
          tz,
          event.reversesEventId ?? null,
          event.algoVersion ?? null,
          APP_VERSION,
          deviceId,
          seq,
          event.payload === undefined ? null : JSON.stringify(event.payload),
        ],
      );
    };

    // 任务 -----------------------------------------------------------------
    let openOrder = 0;
    for (const task of tasks) {
      const createdAt = at(
        task.created.offset,
        task.created.hour,
        task.created.minute ?? 0,
      );
      const dueAt = task.due
        ? at(task.due.offset, task.due.hour, task.due.minute ?? 0).ms
        : null;
      const remindAt = task.remind
        ? at(task.remind.offset, task.remind.hour, task.remind.minute ?? 0).ms
        : null;
      const completedAt = task.completed
        ? at(
            task.completed.offset,
            task.completed.hour,
            task.completed.minute ?? 0,
          ).ms
        : null;
      const status = task.status ?? 'open';
      const sortOrder = status === 'open' ? openOrder++ : 0;
      const updatedAt = completedAt ?? createdAt.ms;

      await tx.exec(
        `INSERT INTO task (
           id, title, note, difficulty, tags, quadrant, start_at, due_at,
           remind_at, repeat_rule, status, sort_order, created_at, updated_at,
           updated_by, deleted_at, rev
         ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,NULL,1)`,
        [
          task.id,
          task.title,
          task.note ?? null,
          task.difficulty,
          serializeTaskTags(task.tags ?? []),
          task.quadrant ?? null,
          dueAt,
          dueAt,
          remindAt,
          task.repeat ?? 'none',
          status,
          sortOrder,
          createdAt.ms,
          updatedAt,
          deviceId,
        ],
      );

      const steps = task.steps ?? [];
      for (let index = 0; index < steps.length; index += 1) {
        const step = steps[index];
        if (!step) continue;
        await tx.exec(
          `INSERT INTO task_step (
             id, task_id, title, done, sort_order,
             created_at, updated_at, updated_by, deleted_at, rev
           ) VALUES (?,?,?,?,?,?,?,?,NULL,1)`,
          [
            `${task.id}-step-${index + 1}`,
            task.id,
            step.title,
            step.done ? 1 : 0,
            index,
            createdAt.ms,
            createdAt.ms,
            deviceId,
          ],
        );
      }

      if (task.completed && completedAt !== null) {
        const occurrenceId = isRepeating(task.repeat)
          ? `${task.id}:${localDate(completedAt, tz)}`
          : task.id;
        const eventId = `mock-event-${task.id}`;
        const completionId = `mock-completion-${task.id}`;

        await addEvent({
          eventId,
          type: 'task_completed',
          sourceType: 'task',
          sourceId: task.id,
          dedupeKey: `task:${task.id}:${occurrenceId}`,
          xp: task.completed.xp,
          occurredAt: completedAt,
          payload: {
            completionId,
            difficulty: task.difficulty,
            occurrenceId,
            previousDueAt: dueAt,
            previousRemindAt: remindAt,
            repeatRule: task.repeat ?? 'none',
          },
        });

        await tx.exec(
          `INSERT INTO task_completion (
             id, task_id, occurrence_id, completed_at, reversed_at,
             reward_event_id, reverse_event_id, spawned_task_id
           ) VALUES (?,?,?,?,NULL,?,NULL,NULL)`,
          [completionId, task.id, occurrenceId, completedAt, eventId],
        );
      }
    }

    // 便签 -----------------------------------------------------------------
    const noteGroups = locale === 'en-US' ? NOTE_GROUPS_EN : NOTE_GROUPS_ZH;
    const noteSeeds = locale === 'en-US' ? NOTES_EN : NOTES_ZH;
    const groupCreatedAt = at(-30, 10).ms;
    for (const group of noteGroups) {
      await tx.exec(
        `INSERT INTO note_group (id, name, sort_order, created_at, updated_at)
         VALUES (?,?,?,?,?)`,
        [group.id, group.name, group.sortOrder, groupCreatedAt, groupCreatedAt],
      );
    }
    for (const note of noteSeeds) {
      const createdAt = at(
        note.created.offset,
        note.created.hour,
        note.created.minute ?? 0,
      ).ms;
      const updatedAt = at(
        note.updated.offset,
        note.updated.hour,
        note.updated.minute ?? 0,
      ).ms;
      await tx.exec(
        `INSERT INTO note (
           id, group_id, content, color, sort_order, created_at, updated_at,
           deleted_at
         ) VALUES (?,?,?,?,?,?,?,NULL)`,
        [
          note.id,
          note.groupId,
          note.content,
          note.color,
          note.sortOrder,
          createdAt,
          updatedAt,
        ],
      );
    }

    // 专注记录：让成长页的专注统计与经验来源有内容。
    const focusTask =
      locale === 'en-US' ? 'Read 20 pages a day' : '每日阅读 20 页';
    const focusTag = locale === 'en-US' ? 'Reading' : '阅读';
    const focusSeeds = [
      {
        offset: 0,
        hour: 8,
        minute: 40,
        minutes: 25,
        planned: 25,
        mode: 'countdown',
      },
      {
        offset: -1,
        hour: 9,
        minute: 10,
        minutes: 45,
        planned: 45,
        mode: 'countdown',
      },
      {
        offset: -2,
        hour: 20,
        minute: 0,
        minutes: 52,
        planned: 45,
        mode: 'countdown',
      },
      {
        offset: -4,
        hour: 14,
        minute: 20,
        minutes: 35,
        planned: 0,
        mode: 'stopwatch',
      },
    ];
    for (let index = 0; index < focusSeeds.length; index += 1) {
      const seed = focusSeeds[index];
      if (!seed) continue;
      const startedAt = at(seed.offset, seed.hour, seed.minute).ms;
      const durationMs = seed.minutes * 60_000;
      const endedAt = startedAt + durationMs;
      const overtimeMs =
        seed.mode === 'countdown' && seed.planned > 0
          ? Math.max(0, durationMs - seed.planned * 60_000)
          : 0;
      const sessionId = `mock-focus-${index + 1}`;
      await tx.exec(
        `INSERT INTO focus_session (
           id, task_id, task_title, tags, mode, planned_ms, started_at, ended_at,
           duration_ms, segments, local_date, tz, completed, overtime_ms,
           suggested_break_ms, created_at, updated_at, updated_by, deleted_at, rev
         ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,NULL,1)`,
        [
          sessionId,
          'mock-task-reading',
          focusTask,
          JSON.stringify([focusTag]),
          seed.mode,
          seed.planned * 60_000,
          startedAt,
          endedAt,
          durationMs,
          JSON.stringify([{ start: startedAt, end: endedAt }]),
          localDate(startedAt, tz),
          tz,
          seed.planned > 0 && durationMs >= seed.planned * 60_000 ? 1 : 0,
          overtimeMs,
          Math.round(durationMs / 5),
          endedAt,
          endedAt,
          deviceId,
        ],
      );
      await addEvent({
        eventId: `mock-event-focus-${index + 1}`,
        type: 'focus_completed',
        sourceType: 'focus',
        sourceId: sessionId,
        dedupeKey: `focus:${sessionId}`,
        xp: 5,
        occurredAt: endedAt,
        payload: { mock: true },
      });
    }

    // 闪卡学习：让成长页的「闪卡学习」柱状图有历史、新学习和未来到期预测 --
    const MOCK_DECK_ID = 'mock-deck-flashcards';
    const MOCK_CARD_TOTAL = 36;
    const MOCK_LEARNED_TARGET = 26;
    const MOCK_TOPICS_ZH: Array<[string, string]> = [
      ['什么是间隔效应？', '分散复习比集中复习更容易形成长期记忆。'],
      ['缓存命中率怎么算？', '命中次数除以总访问次数。'],
      ['什么是局部性原理？', '程序倾向于访问刚访问过的数据和附近的地址。'],
      ['写回和写直达的区别？', '写回延迟写主存，写直达每次写都同步主存。'],
      [
        '什么是伪共享？',
        '不同线程修改同一缓存行里的不同变量，导致缓存行来回失效。',
      ],
      [
        '为什么索引能加速查询？',
        '把无序扫描变成按顺序的 B+ 树查找，减少磁盘随机读。',
      ],
      ['什么是回归测试？', '修改代码后重新验证原有功能没有被破坏。'],
      ['TCP 三次握手解决什么问题？', '双方确认收发能力，并同步初始序列号。'],
      ['什么是幂等？', '同一个请求执行多次和执行一次的结果一致。'],
      [
        '如何评估复习效果？',
        '看未来到期时的回忆成功率，而不是只看当次是否答对。',
      ],
    ];

    const MOCK_TOPICS_EN: Array<[string, string]> = [
      [
        'What is the spacing effect?',
        'Spreading reviews over time builds stronger long-term memory than cramming.',
      ],
      [
        'How do you calculate cache hit rate?',
        'Hits divided by total accesses.',
      ],
      [
        'What is the principle of locality?',
        'Programs tend to access recently used data and nearby addresses.',
      ],
      [
        'Write-back vs. write-through?',
        'Write-back delays the main-memory write; write-through writes memory on every store.',
      ],
      [
        'What is false sharing?',
        'Threads modify different variables in the same cache line, so the line keeps invalidating.',
      ],
      [
        'Why do indexes speed up queries?',
        'They replace a full scan with an ordered B+ tree lookup and fewer random disk reads.',
      ],
      [
        'What is regression testing?',
        'Re-running existing checks after a change to confirm nothing broke.',
      ],
      [
        'What does the TCP three-way handshake solve?',
        'Both sides confirm send/receive capability and synchronize initial sequence numbers.',
      ],
      [
        'What is idempotency?',
        'Running the same request once or many times produces the same result.',
      ],
      [
        'How do you evaluate review effectiveness?',
        'Look at recall success when cards come due, not just whether today’s answer was right.',
      ],
    ];

    const topics = locale === 'en-US' ? MOCK_TOPICS_EN : MOCK_TOPICS_ZH;
    const deckName = locale === 'en-US' ? 'Mock flashcards' : 'Mock 闪卡练习';

    const deckCreatedAt = at(-24, 9, 0);
    await tx.exec(
      `INSERT INTO deck (
         id, name, parent_id, group_id, builtin_id, builtin_version,
         sort_order, created_at, updated_at, updated_by, deleted_at, rev
       ) VALUES (?,?,NULL,NULL,NULL,0,0,?,?,?,NULL,1)`,
      [MOCK_DECK_ID, deckName, deckCreatedAt.ms, deckCreatedAt.ms, deviceId],
    );

    interface MockCardState {
      id: string;
      reviewCount: number;
      firstReviewAt: number;
      firstReviewLocalDate: string;
      lastReviewedAt: number;
      lastOffset: number;
      lastIntervalDays: number;
      lastRating: 'good' | 'hard' | 'again';
      stability: number;
      difficulty: number;
      lapses: number;
      lastScheduleId: string | null;
    }

    const mockCards: MockCardState[] = [];
    for (let index = 0; index < MOCK_CARD_TOTAL; index += 1) {
      const topic = topics[index % topics.length] ?? ['', ''];
      const id = `mock-card-${String(index + 1).padStart(2, '0')}`;
      const createdAt = at(-24, 9, index % 60);
      await tx.exec(
        `INSERT INTO card (
           id, deck_id, chapter_id, front, back, source, sort_order,
           created_at, updated_at, updated_by, deleted_at, rev
         ) VALUES (?,?,NULL,?,?,'mock',?,?,?,?,NULL,1)`,
        [
          id,
          MOCK_DECK_ID,
          topic[0],
          topic[1],
          index,
          createdAt.ms,
          createdAt.ms,
          deviceId,
        ],
      );
      mockCards.push({
        id,
        reviewCount: 0,
        firstReviewAt: 0,
        firstReviewLocalDate: '',
        lastReviewedAt: 0,
        lastOffset: -1,
        lastIntervalDays: 0,
        lastRating: 'good',
        stability: 0,
        difficulty: 5,
        lapses: 0,
        lastScheduleId: null,
      });
    }

    // 用固定的「休息日」制造断档，避免每天都是一样高的柱子。
    const studyOffsets: number[] = [];
    for (let offset = -21; offset <= 0; offset += 1) {
      if (offset === -17 || offset === -10 || offset === -3) continue;
      studyOffsets.push(offset);
    }

    let nextCardIndex = 0;
    let reviewSeq = 0;
    for (let dayIndex = 0; dayIndex < studyOffsets.length; dayIndex += 1) {
      const offset = studyOffsets[dayIndex] ?? 0;
      const dayMoment = at(offset, 19, 0);

      const newCount =
        nextCardIndex < MOCK_LEARNED_TARGET
          ? Math.min(MOCK_LEARNED_TARGET - nextCardIndex, 1 + (dayIndex % 3))
          : 0;
      const learnedPool = mockCards.filter(
        (card) => card.reviewCount > 0 && card.lastReviewedAt < dayMoment.ms,
      );
      const reviewWant = Math.min(learnedPool.length, 1 + (dayIndex % 4));
      const reviewCards: MockCardState[] = [];
      const picked = new Set<string>();
      for (
        let attempt = 0;
        attempt < reviewWant * 5 && reviewCards.length < reviewWant;
        attempt += 1
      ) {
        const candidate =
          learnedPool[(dayIndex * 7 + attempt * 5) % learnedPool.length];
        if (!candidate || picked.has(candidate.id)) continue;
        picked.add(candidate.id);
        reviewCards.push(candidate);
      }

      const todayCards: Array<{ card: MockCardState; isNew: boolean }> = [];
      for (let index = 0; index < newCount; index += 1) {
        const card = mockCards[nextCardIndex];
        if (card) todayCards.push({ card, isNew: true });
        nextCardIndex += 1;
      }
      for (const card of reviewCards) {
        todayCards.push({ card, isNew: false });
      }

      for (let index = 0; index < todayCards.length; index += 1) {
        const entry = todayCards[index];
        if (!entry) continue;
        const { card, isNew } = entry;
        const reviewedAt = at(
          offset,
          18 + (index % 4),
          (index * 11 + dayIndex * 7) % 60,
        ).ms;
        const intervalDays = isNew
          ? 2 + (dayIndex % 4)
          : Math.min(30, card.lastIntervalDays + 1);
        const rating: 'good' | 'hard' | 'again' = isNew
          ? 'good'
          : dayIndex % 9 === 0 && index === 0
            ? 'hard'
            : dayIndex % 13 === 0 && index === 1
              ? 'again'
              : 'good';
        const scheduleId = `mock-schedule-${card.id}-${card.reviewCount + 1}`;
        const dueAt = reviewedAt + intervalDays * DAY_MS;
        const elapsedDays = isNew
          ? null
          : Math.max(0, (reviewedAt - card.lastReviewedAt) / DAY_MS);
        const stabilityBefore = isNew ? null : card.stability;
        const stabilityAfter = (stabilityBefore ?? 0) + 1 + (dayIndex % 3);

        reviewSeq += 1;
        await tx.exec(
          `INSERT INTO review (
             id, card_id, schedule_id, next_schedule_id, rating, reviewed_at,
             local_date, elapsed_days, scheduled_interval_days,
             review_duration_ms, stability_before, stability_after,
             difficulty_before, difficulty_after, next_due_at,
             is_reward_eligible, algo_version, device_id
           ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,1,'fsrs-6@0.90',?)`,
          [
            `mock-review-${String(reviewSeq).padStart(3, '0')}`,
            card.id,
            scheduleId,
            scheduleId,
            rating,
            reviewedAt,
            dayMoment.date,
            elapsedDays,
            intervalDays,
            2500 + ((index * 7 + dayIndex * 13) % 5000),
            stabilityBefore,
            stabilityAfter,
            isNew ? null : card.difficulty,
            5,
            dueAt,
            deviceId,
          ],
        );

        card.reviewCount += 1;
        if (isNew) {
          card.firstReviewAt = reviewedAt;
          card.firstReviewLocalDate = dayMoment.date;
        }
        card.lastReviewedAt = reviewedAt;
        card.lastOffset = offset;
        card.lastIntervalDays = intervalDays;
        card.lastRating = rating;
        card.stability = stabilityAfter;
        card.difficulty = 5;
        card.lastScheduleId = scheduleId;
        if (rating === 'again') card.lapses += 1;
      }
    }

    // 26 张已学卡按 10 天一循环铺到未来，给柱状图提供浅灰预测。
    for (let index = 0; index < mockCards.length; index += 1) {
      const card = mockCards[index];
      if (!card) continue;
      if (card.reviewCount === 0) {
        await tx.exec(
          `INSERT INTO memory_state (
             card_id, last_interval_days, due_at, schedule_id, last_rating,
             review_count, stability, difficulty, retrievability, updated_at,
             in_study_pool, first_reviewed_at, first_review_local_date,
             fsrs_state, fsrs_lapses, fsrs_last_review
           ) VALUES (?,0,NULL,NULL,NULL,0,NULL,NULL,NULL,?,1,NULL,NULL,0,0,NULL)`,
          [card.id, deckCreatedAt.ms],
        );
        continue;
      }

      // 让 Mock 数据覆盖不同掌握度：前 9 张记牢、9-17 半熟、18-26 几乎忘光，最后 9 张未学。
      // 城镇页因此能看到高楼、矮楼、积灰的楼，而不是清一色同样高度。
      const masteryInterval =
        index < 9
          ? 45
          : index < 18
            ? 21
            : index < 27
              ? 2
              : card.lastIntervalDays;

      const slot = index % 10;
      const dueOffset =
        card.lastOffset === 0
          ? 1 + (index % 6)
          : slot === 0
            ? 0
            : slot <= 2
              ? 1
              : slot <= 4
                ? 2
                : slot <= 6
                  ? 3
                  : slot === 7
                    ? 4
                    : slot === 8
                      ? 5
                      : 6;
      const dueAt = at(dueOffset, 10, (index * 3) % 60).ms;

      await tx.exec(
        `INSERT INTO memory_state (
           card_id, last_interval_days, due_at, schedule_id, last_rating,
           review_count, stability, difficulty, retrievability, updated_at,
           in_study_pool, first_reviewed_at, first_review_local_date,
           fsrs_state, fsrs_lapses, fsrs_last_review
         ) VALUES (?,?,?,?,?,?,?,?,0.9,?,1,?,?,2,?,?)`,
        [
          card.id,
          masteryInterval,
          dueAt,
          card.lastScheduleId,
          card.lastRating,
          card.reviewCount,
          card.stability,
          card.difficulty,
          card.lastReviewedAt,
          card.firstReviewAt,
          card.firstReviewLocalDate,
          card.lapses,
          card.lastReviewedAt,
        ],
      );
    }

    // 额外技能系：让城镇有多个地块，才能生成街道 -------------------------
    const extraDecks = [
      {
        id: 'mock-deck-java',
        name: locale === 'en-US' ? 'Java collections' : 'Java 集合',
        cards: 24,
        interval: (index: number) => (index < 12 ? 45 : 4),
      },
      {
        id: 'mock-deck-english',
        name: locale === 'en-US' ? 'English writing' : '英语写作',
        cards: 18,
        interval: (index: number) => (index < 10 ? 21 : 2),
      },
      {
        id: 'mock-deck-design',
        name: locale === 'en-US' ? 'Design basics' : '设计基础',
        cards: 12,
        interval: () => 0,
      },
    ];

    let extraCardSeq = 0;
    for (let deckIndex = 0; deckIndex < extraDecks.length; deckIndex += 1) {
      const spec = extraDecks[deckIndex];
      if (!spec) continue;
      const deckCreated = at(-20 + deckIndex * 3, 9, 0);
      await tx.exec(
        `INSERT INTO deck (
           id, name, parent_id, group_id, builtin_id, builtin_version,
           sort_order, created_at, updated_at, updated_by, deleted_at, rev
         ) VALUES (?,?,NULL,NULL,NULL,0,?,?,?,?,NULL,1)`,
        [
          spec.id,
          spec.name,
          deckIndex + 1,
          deckCreated.ms,
          deckCreated.ms,
          deviceId,
        ],
      );

      for (let index = 0; index < spec.cards; index += 1) {
        extraCardSeq += 1;
        const cardId = `mock-card-x${String(extraCardSeq).padStart(3, '0')}`;
        const cardCreated = at(-18 + deckIndex * 3, 10, index % 60);
        await tx.exec(
          `INSERT INTO card (
             id, deck_id, chapter_id, front, back, source, sort_order,
             created_at, updated_at, updated_by, deleted_at, rev
           ) VALUES (?,?,NULL,?,?,'mock',?,?,?,?,NULL,1)`,
          [
            cardId,
            spec.id,
            `${spec.name} · ${index + 1}`,
            locale === 'en-US' ? 'Answer' : '答案',
            index,
            cardCreated.ms,
            cardCreated.ms,
            deviceId,
          ],
        );

        const interval = spec.interval(index);
        if (interval <= 0) {
          await tx.exec(
            `INSERT INTO memory_state (
               card_id, last_interval_days, due_at, schedule_id, last_rating,
               review_count, stability, difficulty, retrievability, updated_at,
               in_study_pool, first_reviewed_at, first_review_local_date,
               fsrs_state, fsrs_lapses, fsrs_last_review
             ) VALUES (?,0,NULL,NULL,NULL,0,NULL,NULL,NULL,?,1,NULL,NULL,0,0,NULL)`,
            [cardId, cardCreated.ms],
          );
          continue;
        }

        const firstReview = at(-12 + (index % 5), 18, 0);
        const due = at(interval, 10, 0);
        await tx.exec(
          `INSERT INTO memory_state (
             card_id, last_interval_days, due_at, schedule_id, last_rating,
             review_count, stability, difficulty, retrievability, updated_at,
             in_study_pool, first_reviewed_at, first_review_local_date,
             fsrs_state, fsrs_lapses, fsrs_last_review
           ) VALUES (?,?,?,?, 'good', 3, ?, 5, 0.9, ?, 1, ?, ?, 2, 0, ?)`,
          [
            cardId,
            interval,
            due.ms,
            `mock-schedule-${cardId}`,
            interval,
            firstReview.ms,
            firstReview.ms,
            firstReview.date,
            firstReview.ms,
          ],
        );
      }
    }

    // 历史事件：让成长页有 30 天的热力图、趋势和连续天数 ----------------
    const REST_DAYS = new Set([-29, -27, -24, -21, -18, -14, -11, -8]);
    const TASK_XP_CYCLE = [20, 40, 10, 20, 20, 40];
    let dayIndex = 0;

    for (let offset = -29; offset <= -1; offset += 1) {
      if (REST_DAYS.has(offset)) continue;

      const taskCount = 3 + (dayIndex % 4);
      for (let index = 0; index < taskCount; index += 1) {
        const moment = at(
          offset,
          8 + ((index * 2) % 10),
          (index * 13 + dayIndex * 7) % 60,
        );
        const xp =
          TASK_XP_CYCLE[(dayIndex + index) % TASK_XP_CYCLE.length] ?? 20;
        await addEvent({
          eventId: `mock-event-history-task-${Math.abs(offset)}-${index}`,
          type: 'task_completed',
          sourceType: 'task',
          sourceId: `mock-history-task-${moment.date}-${index}`,
          dedupeKey: `mock-history:task:${moment.date}:${index}`,
          xp,
          occurredAt: moment.ms,
          payload: { mock: true, kind: 'history-task' },
        });
      }

      const reviewCount = dayIndex % 5;
      for (let index = 0; index < reviewCount; index += 1) {
        const moment = at(offset, 19, (index * 11 + dayIndex * 3) % 60);
        await addEvent({
          eventId: `mock-event-history-review-${Math.abs(offset)}-${index}`,
          type: 'review_recorded',
          sourceType: 'review',
          sourceId: `mock-history-review-${moment.date}-${index}`,
          dedupeKey: `mock-history:review:${moment.date}:${index}`,
          xp: 4,
          occurredAt: moment.ms,
          algoVersion: 'mvp/v1',
          payload: { mock: true, kind: 'history-review' },
        });
      }

      dayIndex += 1;
    }

    // 今天额外的一次复习，让「今日」统计不为空
    const todayReview = at(0, 11, 5);
    await addEvent({
      eventId: 'mock-event-history-review-today',
      type: 'review_recorded',
      sourceType: 'review',
      sourceId: 'mock-history-review-today',
      dedupeKey: `mock-history:review:${todayReview.date}:today`,
      xp: 4,
      occurredAt: todayReview.ms,
      algoVersion: 'mvp/v1',
      payload: { mock: true, kind: 'history-review-today' },
    });

    // 一条跨设备对账调整：成长页会出现「其他调整」
    const reconcile = at(-8, 15, 30);
    await addEvent({
      eventId: 'mock-event-server-reconcile',
      type: 'server_reconcile',
      sourceType: 'server',
      sourceId: 'mock-server-reconcile',
      dedupeKey: 'mock-history:server-reconcile',
      xp: -12,
      occurredAt: reconcile.ms,
      payload: {
        mock: true,
        reason:
          locale === 'en-US'
            ? 'Simulated cross-device reconciliation'
            : '模拟一次跨设备对账调整',
      },
    });

    // 设置、待同步队列 -----------------------------------------------------
    await upsertMeta(tx, 'new_card_daily_limit', '12');
    await upsertMeta(tx, 'review_daily_limit', '100');
    await upsertMeta(tx, 'review_limit_auto', '1');
    await upsertMeta(tx, 'target_retention', '0.9');

    const outboxRows = [
      ['mock-outbox-1', 'event', 'mock-event-done-1'],
      ['mock-outbox-2', 'event', 'mock-event-done-2'],
      ['mock-outbox-3', 'event', 'mock-event-done-3'],
      ['mock-outbox-4', 'entity', 'mock-task-long'],
    ] as const;
    for (const [id, kind, refId] of outboxRows) {
      await tx.exec(
        `INSERT INTO outbox (id, kind, ref_id, created_at, attempts, last_error)
         VALUES (?,?,?,?,0,NULL)`,
        [id, kind, refId, now],
      );
    }

    await rebuildDailyStats(tx);
    await upsertMeta(tx, 'mock_seed_version', String(MOCK_SEED_VERSION));
    await upsertMeta(tx, 'mock_seed_locale', locale);
  });
}
