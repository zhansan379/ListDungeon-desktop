import MarkdownIt from 'markdown-it';

export interface ChoiceOption {
  index: number;
  text: string;
  correct: boolean;
  html: string;
}

export interface ParsedFlashcard {
  question: string;
  answer: string;
  choices: ChoiceOption[];
  isChoice: boolean;
  questionHtml: string;
  questionRevealedHtml: string;
  answerHtml: string;
}

type SpecialMode = 'question' | 'answer';

const CLOZE_START = '\uE000';
const CLOZE_END = '\uE001';

const md = new MarkdownIt({
  html: false,
  linkify: true,
  breaks: true,
});

md.renderer.rules.paragraph_open = () =>
  '<p style="margin:0 0 8px;line-height:1.7;">';
md.renderer.rules.paragraph_close = () => '</p>';
md.renderer.rules.strong_open = () => '<strong style="font-weight:700;">';
md.renderer.rules.strong_close = () => '</strong>';
md.renderer.rules.em_open = () => '<em style="font-style:italic;">';
md.renderer.rules.em_close = () => '</em>';
md.renderer.rules.s_open = () => '<s>';
md.renderer.rules.s_close = () => '</s>';
md.renderer.rules.code_inline = (tokens, idx) =>
  `<code style="padding:1px 4px;border-radius:2px;background:rgba(128,128,128,0.16);font-family:monospace;">${escapeHtml(tokens[idx]?.content ?? '')}</code>`;
md.renderer.rules.fence = (tokens, idx) => {
  const token = tokens[idx];
  const info = token?.info.trim().split(/\s+/)[0] ?? '';
  const className = info ? ` class="language-${escapeHtml(info)}"` : '';
  return `<pre style="margin:0 0 8px;padding:8px;overflow:auto;background:rgba(128,128,128,0.12);line-height:1.5;"><code${className} style="font-family:monospace;">${escapeHtml(token?.content ?? '')}</code></pre>`;
};
md.renderer.rules.code_block = (tokens, idx) =>
  `<pre style="margin:0 0 8px;padding:8px;overflow:auto;background:rgba(128,128,128,0.12);line-height:1.5;"><code style="font-family:monospace;">${escapeHtml(tokens[idx]?.content ?? '')}</code></pre>`;
md.renderer.rules.blockquote_open = () =>
  '<blockquote style="margin:8px 0;padding-left:10px;border-left:3px solid rgba(128,128,128,0.35);opacity:0.9;">';
md.renderer.rules.blockquote_close = () => '</blockquote>';
md.renderer.rules.bullet_list_open = () =>
  '<ul style="margin:0 0 8px;padding-left:20px;">';
md.renderer.rules.bullet_list_close = () => '</ul>';
md.renderer.rules.ordered_list_open = () =>
  '<ol style="margin:0 0 8px;padding-left:22px;">';
md.renderer.rules.ordered_list_close = () => '</ol>';
md.renderer.rules.list_item_open = () =>
  '<li style="margin:2px 0;line-height:1.65;">';
md.renderer.rules.list_item_close = () => '</li>';
md.renderer.rules.hr = () =>
  '<hr style="border:none;border-top:1px dashed rgba(128,128,128,0.4);margin:12px 0;" />';
md.renderer.rules.image = (tokens, idx, options, _env, self) => {
  tokens[idx]?.attrSet('style', 'max-width:100%;height:auto;');
  tokens[idx]?.attrSet('loading', 'lazy');
  tokens[idx]?.attrSet('decoding', 'async');
  return self.renderToken(tokens, idx, options);
};
md.renderer.rules.link_open = (tokens, idx, options, _env, self) => {
  tokens[idx]?.attrSet('style', 'color:inherit;text-decoration:underline;');
  tokens[idx]?.attrSet('target', '_blank');
  return self.renderToken(tokens, idx, options);
};

for (const level of [1, 2, 3, 4, 5, 6]) {
  md.renderer.rules[`heading${level}_open`] = () =>
    `<h${level} style="margin:10px 0 6px;line-height:1.35;font-weight:700;">`;
  md.renderer.rules[`heading${level}_close`] = () => `</h${level}>`;
}

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function splitSpecial(
  text: string,
  mode: SpecialMode,
): {
  output: string;
  replacements: string[];
} {
  const replacements: string[] = [];
  let output = text.replace(/==([^=\n]+)==/g, (_match, content: string) => {
    const index = replacements.length;
    replacements.push(
      `<span style="padding:0 2px;background:rgba(128,128,128,0.18);">${escapeHtml(content)}</span>`,
    );
    return `${CLOZE_START}${index}${CLOZE_END}`;
  });

  output = output.replace(/\{\{([^}\n]+)\}\}/g, (_match, content: string) => {
    const index = replacements.length;
    replacements.push(
      mode === 'question'
        ? `<span style="display:inline-block;min-width:48px;border-bottom:2px solid rgba(0,0,0,0.35);color:transparent;">${escapeHtml(content)}</span>`
        : `<span style="padding:0 2px;background:rgba(128,128,128,0.2);font-weight:700;">${escapeHtml(content)}</span>`,
    );
    return `${CLOZE_START}${index}${CLOZE_END}`;
  });

  return { output, replacements };
}

function replaceSpecial(html: string, replacements: string[]): string {
  return html.replace(
    new RegExp(`${CLOZE_START}(\\d+)${CLOZE_END}`, 'g'),
    (_match, index: string) => replacements[Number(index)] ?? '',
  );
}

export function renderMarkdown(text: string, mode: SpecialMode): string {
  if (!text.trim()) return '';
  const { output, replacements } = splitSpecial(text, mode);
  return replaceSpecial(md.render(output), replacements);
}

export function renderInlineMarkdown(text: string): string {
  if (!text.trim()) return '';
  const { output, replacements } = splitSpecial(text, 'answer');
  return replaceSpecial(md.renderInline(output), replacements);
}

export function splitAnswerLineText(
  text: string,
): { question: string; answer: string } | null {
  const multi = text.match(/\n\s*\?\s*\n/);
  if (multi && multi.index !== undefined) {
    return {
      question: text.slice(0, multi.index),
      answer: text.slice(multi.index + multi[0].length),
    };
  }

  const inline = text.match(/(^|[^:]):{2}(?!:)/);
  if (inline && inline.index !== undefined) {
    const start = inline.index + (inline[1] ?? '').length;
    return {
      question: text.slice(0, start),
      answer: text.slice(start + 2),
    };
  }

  return null;
}

function extractChoices(question: string): {
  question: string;
  choices: ChoiceOption[];
} {
  const choices: ChoiceOption[] = [];
  const pattern = /^\s*[-*]\s+\[([ xX])\]\s+(.+)$/gm;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(question)) !== null) {
    const text = (match[2] ?? '').trim();
    if (!text) continue;
    choices.push({
      index: choices.length,
      text,
      correct: (match[1] ?? '').toLowerCase() === 'x',
      html: renderInlineMarkdown(text),
    });
  }

  if (choices.length === 0) return { question, choices };
  return {
    question: question.replace(pattern, '').trim(),
    choices,
  };
}

export type ChoiceKind = 'single' | 'multiple' | 'judge';

/**
 * 两个选项且都是判断题用词时按判断题展示，多个正确选项按多选题展示。
 * 同时兼容中文「正确/错误」与英文 True/False 模板。
 */
export function choiceKind(choices: readonly ChoiceOption[]): ChoiceKind {
  const judgeWords = new Set([
    '正确',
    '错误',
    'True',
    'False',
    'true',
    'false',
  ]);
  if (
    choices.length === 2 &&
    choices.every((option) => judgeWords.has(option.text.trim()))
  ) {
    return 'judge';
  }
  return choices.filter((option) => option.correct).length > 1
    ? 'multiple'
    : 'single';
}

/** 每次展示打乱选项顺序；传入 random 便于测试。 */
export function shuffleChoices(
  choices: readonly ChoiceOption[],
  random: () => number = Math.random,
): ChoiceOption[] {
  const list = [...choices];
  for (let index = list.length - 1; index > 0; index -= 1) {
    const j = Math.floor(random() * (index + 1));
    const a = list[index];
    const b = list[j];
    if (a && b) {
      list[index] = b;
      list[j] = a;
    }
  }
  return list;
}

export function parseFlashcard(front: string, back: string): ParsedFlashcard {
  const rawQuestion = front.replace(/\r\n/g, '\n').trim();
  const rawBack = back.replace(/\r\n/g, '\n').trim();
  const split = splitAnswerLineText(rawQuestion);
  const baseQuestion = split ? split.question : rawQuestion;
  const answerParts = [split?.answer ?? '', rawBack].filter(
    (part) => part.trim() !== '',
  );
  const answer = answerParts.join('\n\n');
  const { question, choices } = extractChoices(baseQuestion);

  // 答案往往很长：只有真正展示答案的页面才渲染，避免翻卡时先把整段
  // Markdown 渲染一遍（FlashcardView 自己还会分段渲染）。
  let answerHtmlCache: string | null = null;

  return {
    question,
    answer,
    choices,
    isChoice: choices.length > 0,
    questionHtml: renderMarkdown(question, 'question'),
    questionRevealedHtml: renderMarkdown(question, 'answer'),
    get answerHtml(): string {
      if (answerHtmlCache === null) {
        answerHtmlCache = renderMarkdown(answer, 'answer');
      }
      return answerHtmlCache;
    },
  };
}

export interface FlashcardImageSegment {
  type: 'image';
  src: string;
  alt: string;
}

export interface FlashcardTextSegment {
  type: 'text';
  text: string;
}

export type FlashcardSegment = FlashcardTextSegment | FlashcardImageSegment;

const MARKDOWN_IMAGE_RE = /!\[([^\]]*)\]\(\s*([^)\s]+)(?:\s+"[^"]*")?\s*\)/g;

/**
 * 把 markdown 里的图片拆成独立片段。
 * rich-text 里的图片收不到点击事件，拆出来后用 image 组件渲染，才能点开放大。
 */
export function splitMarkdownImages(text: string): FlashcardSegment[] {
  const segments: FlashcardSegment[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  MARKDOWN_IMAGE_RE.lastIndex = 0;
  while ((match = MARKDOWN_IMAGE_RE.exec(text)) !== null) {
    const before = text
      .slice(lastIndex, match.index)
      .replace(/^\s*\n+|\n+\s*$/g, '');
    if (before.trim()) segments.push({ type: 'text', text: before });
    segments.push({
      type: 'image',
      src: match[2] ?? '',
      alt: match[1] ?? '',
    });
    lastIndex = match.index + match[0].length;
  }

  const rest = text.slice(lastIndex).replace(/^\s*\n+|\n+\s*$/g, '');
  if (rest.trim()) segments.push({ type: 'text', text: rest });

  return segments;
}

export function plainFlashcardText(text: string): string {
  return text
    .replace(/^\s*[-*]\s+\[[ xX]\]\s+/gm, '')
    .replace(/==([^=\n]+)==/g, '$1')
    .replace(/\{\{([^}\n]+)\}\}/g, '$1')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\*\*|__|[*_`~]/g, '')
    .replace(/^\s*#{1,6}\s+/gm, '')
    .replace(/\s+/g, ' ')
    .trim();
}
