/** 独立的标签定义：任务只存标签名，标签可以没有任务。 */
export interface TaskTagRow {
  name: string;
  /** 空字符串表示自动配色 */
  color: string;
  created_at: number;
  updated_at: number;
}

export interface TaskRow {
  id: string;
  title: string;
  note: string | null;
  difficulty: string;
  tags: string;
  /** 四象限：q1-q4；NULL = 未分类 */
  quadrant: string | null;
  /** 任务色：创建时随机分配，日历里用于区分任务 */
  color: string;
  /** 开始日期：到这天任务才进入待完成；NULL = 立即待办 */
  start_at: number | null;
  due_at: number | null;
  remind_at: number | null;
  repeat_rule: string;
  status: string;
  sort_order: number;
  created_at: number;
  updated_at: number;
  updated_by: string;
  deleted_at: number | null;
  rev: number;
}

export interface TaskCompletionRow {
  id: string;
  task_id: string;
  occurrence_id: string;
  completed_at: number;
  reversed_at: number | null;
  reward_event_id: string | null;
  reverse_event_id: string | null;
  spawned_task_id: string | null;
}

export interface TaskStepRow {
  id: string;
  task_id: string;
  title: string;
  done: number;
  sort_order: number;
  created_at: number;
  updated_at: number;
  updated_by: string;
  deleted_at: number | null;
  rev: number;
}

export interface NoteGroupRow {
  id: string;
  name: string;
  sort_order: number;
  created_at: number;
  updated_at: number;
  /** 软删除墓碑：同步到其它设备后不会让已删分组复活 */
  deleted_at: number | null;
}

export interface NoteRow {
  id: string;
  /** 分组 id；NULL = 未分组 */
  group_id: string | null;
  /** 便签正文：仅允许粗体/斜体/下划线/删除线/换行/图片的 HTML */
  content: string;
  color: string;
  /** 同组内的手动排序，越小越靠前 */
  sort_order: number;
  /** 自由画布坐标；NULL = 尚未在画布上排过位置 */
  pos_x: number | null;
  pos_y: number | null;
  /** 自由画布的遮挡层级，越大越靠上 */
  z_index: number;
  /** 自由画布上手动拖出的宽度；null = 按内容自动撑开 */
  width: number | null;
  created_at: number;
  updated_at: number;
  deleted_at: number | null;
  /** 同步比较用时间戳：排序/画布位置等不改 updated_at 的写入也会推进它 */
  sync_at: number;
}

/** 一次口述作答 + AI 点评；本机练习历史，不进同步。 */
export interface AnswerAttemptRow {
  id: string;
  card_id: string;
  question: string;
  answer: string;
  verdict_tone: string;
  verdict_line: string;
  rewrite: string;
  answer_chars: number;
  /** 这次文本的来源：manual / cloud / local / local-stream */
  asr_source: string;
  created_at: number;
  local_date: string;
  tz: string;
}

export interface DeckGroupRow {
  id: string;
  name: string;
  sort_order: number;
  created_at: number;
  updated_at: number;
  updated_by: string;
  deleted_at: number | null;
  rev: number;
}

export interface DeckRow {
  id: string;
  name: string;
  parent_id: string | null;
  /** 分组 id；NULL = 未分组 */
  group_id: string | null;
  /** 内置卡组来源 ID；用户自建为 null */
  builtin_id: string | null;
  /** 导入时的内置内容版本 */
  builtin_version: number;
  sort_order: number;
  created_at: number;
  updated_at: number;
  updated_by: string;
  deleted_at: number | null;
  rev: number;
}

export interface CardRow {
  id: string;
  deck_id: string;
  chapter_id: string | null;
  front: string;
  back: string;
  source: string | null;
  sort_order: number;
  created_at: number;
  updated_at: number;
  updated_by: string;
  deleted_at: number | null;
  rev: number;
  is_favorite: number;
  favorite_order: number;
}

export interface MemoryStateRow {
  card_id: string;
  last_interval_days: number;
  due_at: number | null;
  schedule_id: string | null;
  last_rating: string | null;
  review_count: number;
  stability: number | null;
  difficulty: number | null;
  retrievability: number | null;
  updated_at: number;
  first_reviewed_at: number | null;
  first_review_local_date: string | null;
  /** 1 = 在学习卡池；0 = 已移出学习，但仍在原卡组 */
  in_study_pool: number;
  /** 最近一次加入学习卡池的本地日期（YYYY-MM-DD），用于每日新卡 */
  study_added_local_date: string | null;
  /** FSRS 状态：0 New / 1 Learning / 2 Review / 3 Relearning */
  fsrs_state: number | null;
  /** FSRS 累计遗忘次数 */
  fsrs_lapses: number | null;
  /** FSRS 最近一次复习时间 */
  fsrs_last_review: number | null;
}

export interface ReviewRow {
  id: string;
  card_id: string;
  schedule_id: string;
  next_schedule_id: string;
  rating: string;
  reviewed_at: number;
  local_date: string;
  elapsed_days: number | null;
  scheduled_interval_days: number | null;
  review_duration_ms: number | null;
  stability_before: number | null;
  stability_after: number | null;
  difficulty_before: number | null;
  difficulty_after: number | null;
  next_due_at: number | null;
  is_reward_eligible: number;
  algo_version: string;
  device_id: string;
}

export interface ActionEventRow {
  event_id: string;
  type: string;
  source_type: string;
  source_id: string;
  /** 复习事件归属的卡组，用于按卡组累计 XP */
  deck_id: string | null;
  dedupe_key: string;
  xp: number;
  occurred_at: number;
  local_date: string;
  tz: string;
  reverses_event_id: string | null;
  algo_version: string | null;
  app_version: string;
  device_id: string;
  seq: number;
  payload: string | null;
  synced_at: number | null;
}

export interface FocusSessionRow {
  id: string;
  task_id: string | null;
  task_title: string;
  tags: string;
  mode: string;
  planned_ms: number;
  started_at: number;
  ended_at: number;
  duration_ms: number;
  segments: string;
  local_date: string;
  tz: string;
  completed: number;
  /** 计划时间之外继续工作的部分 */
  overtime_ms: number;
  /** 结束时会话给出的休息建议 */
  suggested_break_ms: number;
  created_at: number;
  updated_at: number;
  updated_by: string;
  deleted_at: number | null;
  rev: number;
}

export interface FocusBreakRow {
  id: string;
  task_id: string | null;
  task_title: string;
  suggested_ms: number;
  planned_ms: number;
  actual_ms: number;
  started_at: number;
  ended_at: number;
  local_date: string;
  tz: string;
  completed: number;
  created_at: number;
  updated_at: number;
  updated_by: string;
  deleted_at: number | null;
  rev: number;
}

export interface DailyStatRow {
  local_date: string;
  task_count: number;
  review_count: number;
  focus_count: number;
  xp_gained: number;
  level_up_count: number;
  active_flag: number;
}

export interface OutboxRow {
  id: string;
  kind: string;
  ref_id: string;
  created_at: number;
  attempts: number;
  last_error: string | null;
}

export interface ServerChangeRow {
  seq: number;
  kind: string;
  payload: string;
  applied_at: number;
}
