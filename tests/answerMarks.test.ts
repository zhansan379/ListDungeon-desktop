import { describe, expect, it } from 'vitest';
import {
  countAnswerMarks,
  markAnswer,
  type AnswerSegment,
} from '../src/domain/expression/answerMarks';

function kinds(segments: AnswerSegment[]): string[] {
  return segments
    .filter((segment) => segment.kind)
    .map((segment) => segment.kind!);
}

function texts(segments: AnswerSegment[]): string[] {
  return segments
    .filter((segment) => segment.kind)
    .map((segment) => segment.text);
}

describe('markAnswer', () => {
  it('marks fillers, hedges and vague words without overlap', () => {
    const text = '嗯，我觉得这个方法可能有效，然后很多细节可以看';
    const segments = markAnswer(text);
    expect(segments.map((segment) => segment.text).join('')).toBe(text);
    expect(texts(segments)).toEqual(['嗯', '我觉得', '可能', '然后', '很多']);
    expect(kinds(segments)).toEqual([
      'filler',
      'hedge',
      'hedge',
      'filler',
      'vague',
    ]);
    const vague = segments.find((segment) => segment.text === '很多');
    expect(vague?.alternatives).toContain('大量');
    // 「我觉得」整体按犹豫词处理，不再单独标「觉得」
    expect(texts(segments)).not.toContain('觉得');
  });

  it('marks strong structure phrases', () => {
    const text = '首先看背景，换句话说，关键在于长期记忆，因此要分散复习';
    const segments = markAnswer(text);
    expect(texts(segments)).toEqual(['首先', '换句话说', '关键在于', '因此']);
    expect(new Set(kinds(segments))).toEqual(new Set(['strong']));
  });

  it('supports English with word boundaries', () => {
    const text =
      'I think this is basically lots of stuff, for example likely details';
    const segments = markAnswer(text);
    expect(texts(segments)).toEqual([
      'I think',
      'basically',
      'lots of',
      'stuff',
      'for example',
    ]);
    // likely 里的 like 不能被当成填充词
    expect(texts(segments)).not.toContain('like');
  });

  it('returns plain text untouched and counts marks', () => {
    expect(markAnswer('')).toEqual([]);
    expect(markAnswer('这是一段没有标记的普通回答。')).toEqual([
      { text: '这是一段没有标记的普通回答。' },
    ]);

    const segments = markAnswer('嗯，可能吧，然后很多细节。');
    expect(countAnswerMarks(segments)).toEqual({
      filler: 2,
      hedge: 1,
      vague: 1,
      strong: 0,
    });
  });
});
