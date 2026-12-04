import { describe, expect, it } from 'vitest';
import {
  choiceKind,
  parseFlashcard,
  plainFlashcardText,
  renderMarkdown,
  shuffleChoices,
  splitMarkdownImages,
} from '../src/utils/flashcardMarkdown';

describe('flashcard markdown', () => {
  it('splits single-line and multi-line answer lines', () => {
    const inline = parseFlashcard('Question::Answer', '');
    expect(inline.question).toBe('Question');
    expect(inline.answer).toBe('Answer');

    const multiline = parseFlashcard('Question\n?\nAnswer', '');
    expect(multiline.question).toBe('Question');
    expect(multiline.answer).toBe('Answer');

    const appended = parseFlashcard('Question::Answer', 'More');
    expect(appended.answer).toBe('Answer\n\nMore');
  });

  it('renders cloze as blank before reveal and text after reveal', () => {
    const parsed = parseFlashcard('什么是 {{测试效应}}？', '');
    expect(parsed.questionHtml).toContain('color:transparent');
    expect(parsed.questionRevealedHtml).toContain('测试效应');
    expect(parsed.questionRevealedHtml).not.toContain('color:transparent');
  });

  it('renders highlight syntax', () => {
    const html = renderMarkdown('这是 ==重点== 内容', 'question');
    expect(html).toContain('background:rgba(128,128,128,0.18)');
    expect(html).toContain('重点');
  });

  it('extracts choice options and the correct answer', () => {
    const parsed = parseFlashcard(
      '下面哪个是正确答案？\n- [ ] 错误选项\n- [x] 正确选项\n- [ ] 另一个错误',
      '',
    );
    expect(parsed.isChoice).toBe(true);
    expect(parsed.question).toBe('下面哪个是正确答案？');
    expect(parsed.choices).toHaveLength(3);
    expect(parsed.choices[1]?.correct).toBe(true);
    expect(parsed.choices[0]?.correct).toBe(false);
  });

  it('classifies single, multiple and judge choices', () => {
    const single = parseFlashcard('题\n- [ ] A\n- [x] B', '');
    expect(choiceKind(single.choices)).toBe('single');

    const multiple = parseFlashcard('题\n- [x] A\n- [x] B\n- [ ] C', '');
    expect(choiceKind(multiple.choices)).toBe('multiple');

    const judge = parseFlashcard('地球是圆的\n- [x] 正确\n- [ ] 错误', '');
    expect(choiceKind(judge.choices)).toBe('judge');

    const judgeEn = parseFlashcard(
      'The earth is round\n- [x] True\n- [ ] False',
      '',
    );
    expect(choiceKind(judgeEn.choices)).toBe('judge');
  });

  it('shuffles choices without dropping or duplicating options', () => {
    const parsed = parseFlashcard('题\n- [ ] A\n- [x] B\n- [ ] C', '');
    const shuffled = shuffleChoices(parsed.choices, () => 0);
    expect(shuffled).not.toBe(parsed.choices);
    expect(shuffled.map((option) => option.text).sort()).toEqual([
      'A',
      'B',
      'C',
    ]);
    expect(shuffled.map((option) => option.correct).sort()).toEqual([
      false,
      false,
      true,
    ]);
  });

  it('strips special syntax for list previews', () => {
    expect(plainFlashcardText('==重点== 和 {{填空}}\n- [x] 选项')).toBe(
      '重点 和 填空 选项',
    );
  });

  it('splits markdown images out of the text', () => {
    const segments = splitMarkdownImages(
      '开头\n\n![示意图](https://cdn.example.com/a.png)\n\n中间\n\n![第二张](https://cdn.example.com/b.png)\n结尾',
    );
    expect(segments.map((segment) => segment.type)).toEqual([
      'text',
      'image',
      'text',
      'image',
      'text',
    ]);
    expect(segments[1]).toEqual({
      type: 'image',
      src: 'https://cdn.example.com/a.png',
      alt: '示意图',
    });
    expect(segments[2]).toMatchObject({ type: 'text', text: '中间' });
  });

  it('keeps text-only cards unchanged', () => {
    const segments = splitMarkdownImages('只有文字，没有图片。');
    expect(segments).toEqual([{ type: 'text', text: '只有文字，没有图片。' }]);
  });
});
