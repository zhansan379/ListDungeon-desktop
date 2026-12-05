import { describe, expect, it } from 'vitest';
import { notePreview, notePreviewInfo } from '../src/utils/noteHtml';

const longImage = `<img src="data:image/png;base64,${'a'.repeat(6000)}">`;
const smallImageSrc = 'data:image/png;base64,aaaa';
const smallImage = `<img src="${smallImageSrc}">`;

describe('note preview', () => {
  it('turns image-only notes into a thumbnail instead of raw markup', () => {
    const info = notePreviewInfo(longImage);
    expect(info.text).toBe('');
    expect(info.images).toBe(1);
    expect(info.thumb?.startsWith('data:image/png;base64,')).toBe(true);
    expect(notePreview(longImage)).toBe('图片');
  });

  it('keeps text preview when the note starts with text', () => {
    const info = notePreviewInfo(`<b>想法</b>${longImage}`);
    expect(info.text).toBe('想法');
    expect(info.images).toBe(0);
    expect(info.thumb).toBeNull();
  });

  it('counts multiple images', () => {
    const info = notePreviewInfo(`${smallImage}${smallImage}`);
    expect(info.images).toBe(2);
    expect(info.thumb).toBe(smallImageSrc);
  });

  it('does not leave a half-truncated tag in the preview', () => {
    const text = notePreview(
      `${'a'.repeat(3900)}<img src="data:image/png;base64,${'b'.repeat(6000)}">`,
    );
    expect(text).not.toContain('<img');
  });
});
