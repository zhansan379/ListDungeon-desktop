import { beforeEach, describe, expect, it } from 'vitest';
import {
  DEFAULT_UPDATE_ENDPOINT,
  getUpdateEndpoint,
  setUpdateEndpoint,
} from '../src/platform/update';

const store = new Map<string, string>();
const fakeStorage = {
  getItem: (key: string) => store.get(key) ?? null,
  setItem: (key: string, value: string) => {
    store.set(key, value);
  },
  removeItem: (key: string) => {
    store.delete(key);
  },
  clear: () => store.clear(),
  key: () => null,
  length: 0,
} as unknown as Storage;

describe('update endpoint', () => {
  beforeEach(() => {
    store.clear();
    Object.defineProperty(globalThis, 'localStorage', {
      value: fakeStorage,
      configurable: true,
    });
  });

  it('falls back to the built-in default when unset', () => {
    expect(getUpdateEndpoint()).toBe(DEFAULT_UPDATE_ENDPOINT);
  });

  it('repairs the legacy maxlength=80 truncated default URL', () => {
    // v1.0.1 的更新源输入框只允许 80 个字符，正好截掉 "t.json"
    const truncated = DEFAULT_UPDATE_ENDPOINT.slice(0, 80);
    store.set('listdungeon.updateEndpoint', truncated);
    expect(getUpdateEndpoint()).toBe(DEFAULT_UPDATE_ENDPOINT);
    expect(store.has('listdungeon.updateEndpoint')).toBe(false);
  });

  it('keeps a valid custom endpoint', () => {
    setUpdateEndpoint('https://mirror.example.com/latest.json');
    expect(getUpdateEndpoint()).toBe('https://mirror.example.com/latest.json');
  });

  it('clears the override when saving an empty value', () => {
    setUpdateEndpoint('https://mirror.example.com/latest.json');
    setUpdateEndpoint('   ');
    expect(store.has('listdungeon.updateEndpoint')).toBe(false);
    expect(getUpdateEndpoint()).toBe(DEFAULT_UPDATE_ENDPOINT);
  });
});
