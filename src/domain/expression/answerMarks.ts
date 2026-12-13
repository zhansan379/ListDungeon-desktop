/**
 * 口述回答的表达标记：填充词、犹豫词、笼统词、有力表达。
 *
 * 纯文本扫描，不依赖平台或 UI；长词优先，避免「我觉得」同时命中「觉得」。
 * 中文直接做子串匹配，英文带单词边界，防止 like 命中 likely。
 */

export type AnswerMarkKind = 'filler' | 'hedge' | 'vague' | 'strong';

export interface AnswerSegment {
  text: string;
  kind?: AnswerMarkKind;
  /** 笼统词的替代表达 */
  alternatives?: string[];
}

interface MarkRule {
  word: string;
  kind: AnswerMarkKind;
  alternatives?: string[];
  /** 英文按单词边界匹配，忽略大小写 */
  english?: boolean;
}

const FILLER_WORDS = [
  '嗯',
  '啊',
  '呃',
  '那个',
  '就是',
  '然后',
  '这个',
  '对吧',
  '是吧',
  '你知道',
  '怎么说呢',
  '反正',
  '基本上',
  '总之',
  '所以说',
];

const HEDGE_WORDS = [
  '可能',
  '也许',
  '大概',
  '应该',
  '我觉得',
  '好像',
  '似乎',
  '或许',
  '不一定',
  '差不多',
  '算是',
  '某种程度上',
  '一般来说',
  '感觉',
];

/** 笼统词 → 更精准的替代，和参考词库保持一致。 */
const VAGUE_TO_PRECISE: Record<string, string[]> = {
  开心: ['欣喜', '雀跃', '兴奋', '欣慰', '畅快', '满足'],
  难过: ['心酸', '失落', '委屈', '心疼', '沮丧', '低落'],
  害怕: ['恐惧', '焦虑', '不安', '慌张', '胆怯', '忐忑'],
  生气: ['愤怒', '恼火', '窝火', '气愤', '不满', '暴躁'],
  不舒服: ['压抑', '烦躁', '憋屈', '窒息', '煎熬', '疲惫'],
  很好: ['出色', '精彩', '优秀', '惊艳', '完美', '理想'],
  很多: ['大量', '海量', '充裕', '丰富', '密集', '可观'],
  很快: ['迅速', '飞速', '立刻', '瞬间', '即刻', '火速'],
  很大: ['巨大', '庞大', '显著', '惊人', '可观', '壮观'],
  很小: ['微小', '细微', '轻微', '渺小', '微不足道', '些许'],
  好看: ['精致', '优雅', '绚丽', '惊艳', '别致', '夺目'],
  不好: ['糟糕', '恶劣', '拙劣', '不堪', '惨淡', '低劣'],
  喜欢: ['热爱', '痴迷', '着迷', '钟爱', '倾心', '沉醉'],
  讨厌: ['厌恶', '反感', '排斥', '憎恨', '鄙视', '嫌弃'],
  觉得: ['认为', '判断', '确信', '推断', '意识到', '发现'],
  想想: ['反思', '回顾', '审视', '复盘', '琢磨', '斟酌'],
};

/** 结构清楚、值得保留的说法。 */
const STRONG_WORDS = [
  '首先',
  '其次',
  '最后',
  '因此',
  '总之',
  '例如',
  '比如',
  '换句话说',
  '也就是说',
  '具体来说',
  '关键在于',
  '重点是',
  '本质上',
  '事实上',
  '实际上',
];

const ENGLISH_RULES: MarkRule[] = [
  { word: 'you know', kind: 'filler', english: true },
  { word: 'i mean', kind: 'filler', english: true },
  { word: 'kind of', kind: 'filler', english: true },
  { word: 'sort of', kind: 'filler', english: true },
  { word: 'basically', kind: 'filler', english: true },
  { word: 'actually', kind: 'filler', english: true },
  { word: 'um', kind: 'filler', english: true },
  { word: 'uh', kind: 'filler', english: true },
  { word: 'er', kind: 'filler', english: true },
  { word: 'like', kind: 'filler', english: true },
  { word: 'maybe', kind: 'hedge', english: true },
  { word: 'perhaps', kind: 'hedge', english: true },
  { word: 'probably', kind: 'hedge', english: true },
  { word: 'possibly', kind: 'hedge', english: true },
  { word: 'i think', kind: 'hedge', english: true },
  { word: 'i guess', kind: 'hedge', english: true },
  { word: 'i feel', kind: 'hedge', english: true },
  { word: 'seems', kind: 'hedge', english: true },
  { word: 'might', kind: 'hedge', english: true },
  { word: 'more or less', kind: 'hedge', english: true },
  {
    word: 'stuff',
    kind: 'vague',
    english: true,
    alternatives: ['details', 'specifics', 'elements'],
  },
  {
    word: 'things',
    kind: 'vague',
    english: true,
    alternatives: ['details', 'specifics', 'factors'],
  },
  {
    word: 'something',
    kind: 'vague',
    english: true,
    alternatives: ['a specific item', 'a particular case'],
  },
  {
    word: 'some',
    kind: 'vague',
    english: true,
    alternatives: ['a few', 'several', 'a handful of'],
  },
  {
    word: 'a lot of',
    kind: 'vague',
    english: true,
    alternatives: ['substantial', 'numerous', 'abundant'],
  },
  {
    word: 'lots of',
    kind: 'vague',
    english: true,
    alternatives: ['substantial', 'numerous', 'abundant'],
  },
  {
    word: 'many',
    kind: 'vague',
    english: true,
    alternatives: ['numerous', 'a large number of'],
  },
  {
    word: 'various',
    kind: 'vague',
    english: true,
    alternatives: ['diverse', 'assorted', 'a range of'],
  },
  { word: 'in other words', kind: 'strong', english: true },
  { word: 'for example', kind: 'strong', english: true },
  { word: 'for instance', kind: 'strong', english: true },
  { word: 'specifically', kind: 'strong', english: true },
  { word: 'the key is', kind: 'strong', english: true },
  { word: 'essentially', kind: 'strong', english: true },
  { word: 'in fact', kind: 'strong', english: true },
  { word: 'as a result', kind: 'strong', english: true },
  { word: 'therefore', kind: 'strong', english: true },
  { word: 'because', kind: 'strong', english: true },
  { word: 'first', kind: 'strong', english: true },
  { word: 'second', kind: 'strong', english: true },
  { word: 'finally', kind: 'strong', english: true },
  { word: 'in short', kind: 'strong', english: true },
];

function buildRules(): MarkRule[] {
  const rules: MarkRule[] = [];
  for (const word of FILLER_WORDS) rules.push({ word, kind: 'filler' });
  for (const word of HEDGE_WORDS) rules.push({ word, kind: 'hedge' });
  for (const [word, alternatives] of Object.entries(VAGUE_TO_PRECISE)) {
    rules.push({ word, kind: 'vague', alternatives });
  }
  for (const word of STRONG_WORDS) rules.push({ word, kind: 'strong' });
  rules.push(...ENGLISH_RULES);
  // 长词优先：先匹配「我觉得」，再考虑「觉得」。
  return rules.sort((left, right) => right.word.length - left.word.length);
}

const RULES = buildRules();

function isAsciiLetter(char: string | undefined): boolean {
  return char !== undefined && /[a-z0-9]/i.test(char);
}

function matchesAt(
  text: string,
  lower: string,
  index: number,
  rule: MarkRule,
): boolean {
  if (rule.english) {
    if (!lower.startsWith(rule.word, index)) return false;
    const before = index > 0 ? lower[index - 1] : '';
    const after = lower[index + rule.word.length];
    return !isAsciiLetter(before) && !isAsciiLetter(after);
  }

  if (!text.startsWith(rule.word, index)) return false;

  // 「这个/那个」后面直接跟名词时多是指示代词（这个方案），不按口头禅标；
  // 后面是标点/空白，或出现叠词（这个这个）时才认为是填充词。
  if (rule.word === '这个' || rule.word === '那个') {
    const after = text[index + rule.word.length];
    const repeated = text.slice(Math.max(0, index - 2), index) === rule.word;
    if (
      !repeated &&
      after !== undefined &&
      !/[，。！？、,.!?；;：:\s]/.test(after)
    ) {
      return false;
    }
  }

  return true;
}

/** 把回答切成普通片段和带类别的片段，顺序与原文一致。 */
export function markAnswer(text: string): AnswerSegment[] {
  if (text === '') return [];
  const lower = text.toLowerCase();
  const segments: AnswerSegment[] = [];
  let buffer = '';
  let index = 0;

  while (index < text.length) {
    let matched: MarkRule | null = null;
    for (const rule of RULES) {
      if (matchesAt(text, lower, index, rule)) {
        matched = rule;
        break;
      }
    }

    if (!matched) {
      buffer += text[index];
      index += 1;
      continue;
    }

    if (buffer !== '') {
      segments.push({ text: buffer });
      buffer = '';
    }
    segments.push({
      text: text.slice(index, index + matched.word.length),
      kind: matched.kind,
      alternatives: matched.alternatives,
    });
    index += matched.word.length;
  }

  if (buffer !== '') segments.push({ text: buffer });
  return segments;
}

/** 统计各类标记出现次数，用于面板顶部的小图例。 */
export function countAnswerMarks(
  segments: readonly AnswerSegment[],
): Record<AnswerMarkKind, number> {
  const counts: Record<AnswerMarkKind, number> = {
    filler: 0,
    hedge: 0,
    vague: 0,
    strong: 0,
  };
  for (const segment of segments) {
    if (segment.kind) counts[segment.kind] += 1;
  }
  return counts;
}
