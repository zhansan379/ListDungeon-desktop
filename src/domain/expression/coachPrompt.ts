/**
 * 闪卡复述的 Prompt 与输出契约。
 *
 * 只产出两件事：一句话结论 + 改写示范。
 * 放在 core 层：不依赖 Tauri、网络或界面，便于单测和两端复用。
 */

export type CoachTone = 'good' | 'partial' | 'weak';
export type CoachLanguage = 'zh' | 'en';

export interface CoachVerdict {
  tone: CoachTone;
  /** 一句话结论 */
  line: string;
}

export interface CoachAnalysis {
  verdict: CoachVerdict;
  rewrite: string;
}

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface CoachInput {
  question: string;
  reference: string;
  answer: string;
  /** 跟随界面语言；缺省中文 */
  language?: CoachLanguage;
}

export interface CorrectionInput {
  question: string;
  reference: string;
  transcript: string;
  language?: CoachLanguage;
}

const MAX_REFERENCE_CHARS = 4000;
const MAX_ANSWER_CHARS = 4000;
const MAX_QUESTION_CHARS = 2000;

const SYSTEM_PROMPTS: Record<CoachLanguage, string> = {
  zh: `你是一位闪卡复述教练，帮助学习者把「记住的答案」讲成「说得清楚的答案」。

你会收到：题目、参考答案、学习者的口述转写（可能有语音识别错字、口语重复）。

评估规则：
1. 以参考答案为主要依据，不要用你自己的知识替换它。
2. 先还原学习者的意图，不因口语、错别字、语气词扣分。
3. rewrite 用学习者的第一人称，写一段 80–160 字的示范回答：保留学习者的思路，补上关键缺口，不要照抄参考答案。
4. verdict.line 用一句话说清最值得改的地方或最大的亮点，不超过 40 字。
5. 不做人身评价，不使用「你很差」这类措辞。
6. 所有输出用中文。

只输出一个 JSON 对象，不要代码块，不要额外解释。字段：
{"verdict":{"tone":"good|partial|weak","line":""},"rewrite":""}`,
  en: `You are a flashcard recall coach. Help the learner turn a memorized answer into a clear spoken answer.

You will receive: the question, the reference answer, and the learner's spoken transcript (which may contain speech-recognition typos and spoken repetition).

Rules:
1. Base your judgment mainly on the reference answer. Do not replace it with your own knowledge.
2. Reconstruct the learner's intent first. Do not penalize spoken style, typos, or filler words.
3. rewrite: first person, 60-120 words, keep the learner's reasoning, fill the key gaps, and do not copy the reference answer.
4. verdict.line: one sentence naming the most useful fix or the strongest point, under 25 words.
5. No personal attacks or shaming.
6. Write all output in English.

Output only one JSON object, no code fences, no extra explanation. Fields:
{"verdict":{"tone":"good|partial|weak","line":""},"rewrite":""}`,
};

const LABELS: Record<
  CoachLanguage,
  { question: string; reference: string; answer: string }
> = {
  zh: { question: '题目', reference: '参考答案', answer: '学习者回答' },
  en: {
    question: 'Question',
    reference: 'Reference answer',
    answer: "Learner's answer",
  },
};

const CORRECTION_PROMPTS: Record<CoachLanguage, string> = {
  zh: `你是语音识别校对员。根据题目和参考答案，修正转写中的同音字、错别字、漏字和明显识别错误。

规则：
1. 保留说话人的原意和口语风格，不要改写成参考答案。
2. 不要添加说话人没有表达的新观点。
3. 只修正识别层面的错误；没有问题时原样返回。

只输出一个 JSON 对象，不要代码块，不要额外解释。字段：
{"text":"修正后的完整文本"}`,
  en: `You are a speech-recognition proofreader. Fix homophones, typos, missing words, and obvious recognition errors using the question and reference answer.

Rules:
1. Keep the speaker's intent and spoken style. Do not rewrite it as the reference answer.
2. Do not add points the speaker did not make.
3. Only fix recognition-level errors; return the text unchanged when nothing is wrong.

Output only one JSON object, no code fences, no extra explanation. Fields:
{"text":"the corrected full text"}`,
};

function clip(value: string, limit: number, language: CoachLanguage): string {
  const trimmed = value.trim();
  if (trimmed.length <= limit) return trimmed;
  const note = language === 'en' ? '(truncated)' : '（内容过长，已截断）';
  return `${trimmed.slice(0, limit)}\n${note}`;
}

export function buildCoachMessages(input: CoachInput): ChatMessage[] {
  const language = input.language === 'en' ? 'en' : 'zh';
  const labels = LABELS[language];
  const question = clip(input.question, MAX_QUESTION_CHARS, language);
  const reference = clip(input.reference, MAX_REFERENCE_CHARS, language);
  const answer = clip(input.answer, MAX_ANSWER_CHARS, language);
  const user = [
    `【${labels.question}】`,
    question,
    '',
    `【${labels.reference}】`,
    reference,
    '',
    `【${labels.answer}】`,
    answer,
  ].join('\n');
  return [
    { role: 'system', content: SYSTEM_PROMPTS[language] },
    { role: 'user', content: user },
  ];
}

export function buildCorrectionMessages(input: CorrectionInput): ChatMessage[] {
  const language = input.language === 'en' ? 'en' : 'zh';
  const labels = LABELS[language];
  const transcriptLabel = language === 'en' ? 'Transcript' : '语音转写';
  const question = clip(input.question, MAX_QUESTION_CHARS, language);
  const reference = clip(input.reference, MAX_REFERENCE_CHARS, language);
  const transcript = clip(input.transcript, MAX_ANSWER_CHARS, language);
  const user = [
    `【${labels.question}】`,
    question,
    '',
    `【${labels.reference}】`,
    reference,
    '',
    `【${transcriptLabel}】`,
    transcript,
  ].join('\n');
  return [
    { role: 'system', content: CORRECTION_PROMPTS[language] },
    { role: 'user', content: user },
  ];
}

export function parseCorrection(raw: string): string | null {
  const text = stripCodeFence(raw);
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    const data = asRecord(JSON.parse(text.slice(start, end + 1)));
    return asText(data.text, 4000) || null;
  } catch {
    return null;
  }
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function asText(value: unknown, limit = 200): string {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, limit);
}

function toneOf(value: unknown): CoachTone {
  return value === 'good' || value === 'weak' ? value : 'partial';
}

function stripCodeFence(raw: string): string {
  const trimmed = raw.trim();
  const fence = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return fence ? fence[1].trim() : trimmed;
}

/** 解析模型输出；容忍代码块和前后闲聊，失败返回 null 由界面降级展示。 */
export function parseCoachAnalysis(raw: string): CoachAnalysis | null {
  const text = stripCodeFence(raw);
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) return null;

  let data: Record<string, unknown>;
  try {
    data = asRecord(JSON.parse(text.slice(start, end + 1)));
  } catch {
    return null;
  }

  const verdict = asRecord(data.verdict);
  const analysis: CoachAnalysis = {
    verdict: {
      tone: toneOf(verdict.tone),
      line: asText(verdict.line, 160),
    },
    rewrite: asText(data.rewrite, 1200),
  };

  if (analysis.verdict.line === '' && analysis.rewrite === '') return null;
  return analysis;
}

/** 点评缓存键：同一张卡、同一段回答、同一个模型才复用。 */
export function coachCacheKey(
  cardId: string,
  answer: string,
  model: string,
): string {
  let hash = 0x811c9dc5;
  const source = `${answer.trim()}\u0000${model.trim()}`;
  for (let index = 0; index < source.length; index += 1) {
    hash ^= source.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return `${cardId}:${(hash >>> 0).toString(36)}`;
}
