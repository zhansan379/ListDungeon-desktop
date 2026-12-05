import { describe, expect, it, afterEach } from 'vitest';
import { setLocale, t } from '../src/i18n';
import zhCN from '../src/i18n/messages/zh-CN';
import enUS from '../src/i18n/messages/en-US';
import { textFor } from '../src/domain/uiText';

function leafKeys(value: unknown, prefix = ''): string[] {
  if (!value || typeof value !== 'object') return [prefix];
  return Object.entries(value as Record<string, unknown>).flatMap(
    ([key, child]) => leafKeys(child, prefix ? `${prefix}.${key}` : key),
  );
}

describe('i18n messages', () => {
  afterEach(() => setLocale('zh-CN'));

  it('keeps zh-CN and en-US keys in sync', () => {
    expect(leafKeys(enUS).sort()).toEqual(leafKeys(zhCN).sort());
  });

  it('has no empty translations', () => {
    for (const dictionary of [zhCN, enUS]) {
      const stack: unknown[] = [dictionary];
      while (stack.length > 0) {
        const current = stack.pop();
        if (typeof current === 'string') {
          expect(current.trim()).not.toBe('');
        } else if (current && typeof current === 'object') {
          stack.push(...Object.values(current));
        }
      }
    }
  });

  it('falls back to Chinese for unknown keys and interpolates params', () => {
    expect(t('common.save')).toBe('保存');
    expect(t('common.daysLater', { count: 3 })).toBe('3 天后');
    expect(t('missing.key')).toBe('missing.key');

    setLocale('en-US');
    expect(t('common.save')).toBe('Save');
    expect(t('common.daysLater', { count: 3 })).toBe('in 3 days');
  });
});

describe('uiText modes', () => {
  it('hides XP in plain mode and shows it in adventure mode', () => {
    expect(textFor('plain', 'zh-CN').xpEnabled).toBe(false);
    expect(textFor('plain', 'en-US').xpEnabled).toBe(false);
    expect(textFor('adventure', 'zh-CN').xpEnabled).toBe(true);
    expect(textFor('adventure', 'en-US').xpEnabled).toBe(true);
  });

  it('uses deck wording in plain mode and skill wording in adventure mode', () => {
    expect(textFor('plain', 'zh-CN').deck).toBe('卡组');
    expect(textFor('adventure', 'zh-CN').deck).toBe('技能系');
    expect(textFor('plain', 'en-US').questsNav).toBe('Tasks');
    expect(textFor('adventure', 'en-US').questsNav).toBe('Quests');
  });
});
