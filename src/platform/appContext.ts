import { createContext, type CommandContext } from '@/data/commands/common';
import { ulid } from '@/domain/ids';
import { getDeviceId, getTimeZone } from './device';

export const APP_VERSION = '1.0.5';

export function makeCommandContext(
  now: number = Date.now(),
  overrides: Partial<CommandContext> = {},
): CommandContext {
  return createContext({
    deviceId: getDeviceId(),
    appVersion: APP_VERSION,
    tz: getTimeZone(),
    now,
    newId: (timestamp: number) => ulid(timestamp),
    ...overrides,
  });
}
