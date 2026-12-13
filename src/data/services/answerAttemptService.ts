import { localDate } from '../../domain/time';
import { ulid } from '../../domain/ids';
import type { AnswerAttemptRow } from '../rows';
import type { AppDatabase } from '../sqlite/appDatabase';
import type { CoachAnalysis } from '../../domain/expression/coachPrompt';

export interface AnswerAttemptInput {
  cardId: string;
  question: string;
  answer: string;
  analysis: CoachAnalysis;
  /** 这次文本的来源：manual / cloud / local / local-stream */
  asrSource: string;
  /** 设备时区，用于和成长页的本地日期对齐 */
  tz: string;
  now: number;
}

const MAX_ATTEMPTS = 2000;

/** 只保留最近的一段练习历史，避免长期使用后无限增长。 */
async function prune(db: AppDatabase): Promise<void> {
  await db.write(async (tx) => {
    const row = await tx.get<{ n: number }>(
      'SELECT COUNT(*) AS n FROM answer_attempt',
    );
    const total = Number(row?.n ?? 0);
    const overflow = total - MAX_ATTEMPTS;
    if (overflow <= 0) return;
    await tx.exec(
      `DELETE FROM answer_attempt WHERE id IN (
         SELECT id FROM answer_attempt
         ORDER BY created_at ASC, id ASC
         LIMIT ?
       )`,
      [overflow],
    );
  });
}

export async function recordAnswerAttempt(
  db: AppDatabase,
  input: AnswerAttemptInput,
): Promise<void> {
  const answer = input.answer.trim();
  if (answer === '') return;
  const row: AnswerAttemptRow = {
    id: ulid(input.now),
    card_id: input.cardId,
    question: input.question.trim().slice(0, 2000),
    answer: answer.slice(0, 4000),
    verdict_tone: input.analysis.verdict.tone,
    verdict_line: input.analysis.verdict.line.slice(0, 200),
    rewrite: input.analysis.rewrite.slice(0, 2000),
    answer_chars: answer.length,
    asr_source: input.asrSource,
    created_at: input.now,
    local_date: localDate(input.now, input.tz),
    tz: input.tz,
  };

  await db.write((tx) =>
    tx.exec(
      `INSERT INTO answer_attempt(
         id, card_id, question, answer, verdict_tone, verdict_line,
         rewrite, answer_chars, asr_source, created_at, local_date, tz
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        row.id,
        row.card_id,
        row.question,
        row.answer,
        row.verdict_tone,
        row.verdict_line,
        row.rewrite,
        row.answer_chars,
        row.asr_source,
        row.created_at,
        row.local_date,
        row.tz,
      ],
    ),
  );

  await prune(db);
}

export async function clearAnswerAttempts(db: AppDatabase): Promise<void> {
  await db.write((tx) => tx.exec('DELETE FROM answer_attempt'));
}

export async function listAnswerAttempts(
  db: AppDatabase,
  options: { limit?: number } = {},
): Promise<AnswerAttemptRow[]> {
  const limit = Math.max(1, Math.min(200, options.limit ?? 50));
  return db.read((tx) =>
    tx.all<AnswerAttemptRow>(
      `SELECT * FROM answer_attempt ORDER BY created_at DESC LIMIT ?`,
      [limit],
    ),
  );
}
