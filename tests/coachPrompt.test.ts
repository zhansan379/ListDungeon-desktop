import { describe, expect, it } from 'vitest';
import {
  buildCoachMessages,
  buildCorrectionMessages,
  coachCacheKey,
  parseCoachAnalysis,
  parseCorrection,
} from '../src/domain/expression/coachPrompt';

describe('coach prompt', () => {
  it('builds system and user messages', () => {
    const messages = buildCoachMessages({
      question: '什么是 JMM？',
      reference: 'Java 内存模型。',
      answer: '就是线程怎么共享变量。',
    });
    expect(messages).toHaveLength(2);
    expect(messages[0].role).toBe('system');
    expect(messages[1].content).toContain('【参考答案】');
    expect(messages[1].content).toContain('就是线程怎么共享变量。');
  });

  it('builds an English prompt when the UI is English', () => {
    const messages = buildCoachMessages({
      question: 'What is JMM?',
      reference: 'Java Memory Model.',
      answer: 'It is about shared variables.',
      language: 'en',
    });
    expect(messages[0].content).toContain('flashcard recall coach');
    expect(messages[1].content).toContain('Reference answer');
  });

  it('truncates an oversized reference', () => {
    const messages = buildCoachMessages({
      question: '题目',
      reference: 'x'.repeat(5000),
      answer: '回答',
    });
    expect(messages[1].content).toContain('已截断');
  });

  it('parses a fenced JSON reply with surrounding text', () => {
    const raw = `好的，结果如下：
\`\`\`json
{"verdict":{"tone":"good","line":"主干完整"},"rewrite":"我的回答"}
\`\`\``;
    const analysis = parseCoachAnalysis(raw);
    expect(analysis).not.toBeNull();
    expect(analysis?.verdict.tone).toBe('good');
    expect(analysis?.verdict.line).toBe('主干完整');
    expect(analysis?.rewrite).toBe('我的回答');
  });

  it('falls back to partial for an unknown tone', () => {
    const analysis = parseCoachAnalysis(
      JSON.stringify({
        verdict: { tone: 'excellent', line: '不错' },
        rewrite: '示范',
      }),
    );
    expect(analysis?.verdict.tone).toBe('partial');
  });

  it('returns null for invalid or empty replies', () => {
    expect(parseCoachAnalysis('不是 JSON')).toBeNull();
    expect(parseCoachAnalysis('{}')).toBeNull();
    expect(parseCoachAnalysis('{"verdict":{"line":""}}')).toBeNull();
  });

  it('caps long fields instead of rejecting them', () => {
    const analysis = parseCoachAnalysis(
      JSON.stringify({
        verdict: { tone: 'weak', line: 'x'.repeat(200) },
        rewrite: 'y'.repeat(2000),
      }),
    );
    expect(analysis?.verdict.line).toHaveLength(160);
    expect(analysis?.rewrite).toHaveLength(1200);
  });

  it('keeps cache keys stable per card, answer and model', () => {
    const first = coachCacheKey('card-1', '我的回答', 'deepseek-flash');
    expect(coachCacheKey('card-1', '我的回答', 'deepseek-flash')).toBe(first);
    expect(coachCacheKey('card-1', '另一个回答', 'deepseek-flash')).not.toBe(
      first,
    );
    expect(coachCacheKey('card-2', '我的回答', 'deepseek-flash')).not.toBe(
      first,
    );
  });
});

describe('correction prompt', () => {
  it('builds a language-matched correction prompt', () => {
    const messages = buildCorrectionMessages({
      question: 'What is JMM?',
      reference: 'Java Memory Model.',
      transcript: 'It is about shared variable.',
      language: 'en',
    });
    expect(messages[0].content).toContain('proofreader');
    expect(messages[1].content).toContain('Transcript');
    expect(messages[1].content).toContain('shared variable');
  });

  it('parses the corrected text from a fenced reply', () => {
    const text = parseCorrection(
      '```json\n{"text":"It is about shared variables."}\n```',
    );
    expect(text).toBe('It is about shared variables.');
  });

  it('returns null for invalid correction replies', () => {
    expect(parseCorrection('not json')).toBeNull();
    expect(parseCorrection('{}')).toBeNull();
  });
});
