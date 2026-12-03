const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

function randomUint32(): number {
  const cryptoObj = globalThis.crypto;
  if (cryptoObj && typeof cryptoObj.getRandomValues === 'function') {
    const buffer = new Uint32Array(1);
    cryptoObj.getRandomValues(buffer);
    return buffer[0] ?? Math.floor(Math.random() * 0x100000000);
  }
  return Math.floor(Math.random() * 0x100000000);
}

/**
 * 生成 26 位 ULID：10 位时间 + 16 位随机。
 * 时间戳为毫秒，按字典序大致等于时间序；同毫秒内不保证严格单调。
 */
export function ulid(now: number): string {
  let time = Math.max(0, Math.floor(now));
  const timeChars = new Array<string>(10);
  for (let i = 9; i >= 0; i -= 1) {
    timeChars[i] = ALPHABET[time % 32] as string;
    time = Math.floor(time / 32);
  }

  const randomChars = new Array<string>(16);
  for (let i = 0; i < 16; i += 1) {
    randomChars[i] = ALPHABET[randomUint32() % 32] as string;
  }

  return timeChars.join('') + randomChars.join('');
}

export function isUlid(value: string): boolean {
  return /^[0-9A-HJKMNP-TV-Z]{26}$/.test(value);
}
