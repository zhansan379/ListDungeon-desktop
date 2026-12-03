import { ulid } from '@/domain/ids';
import { getDeviceTimeZone } from '@/domain/time';
import { storage } from './storage';

const DEVICE_ID_KEY = 'listdungeon.device_id';

/** 设备 ID 参与事件溯源里的 updated_by，生成一次后必须长期复用。 */
export function getDeviceId(): string {
  let id = storage.get(DEVICE_ID_KEY);
  if (!id) {
    id = ulid(Date.now());
    storage.set(DEVICE_ID_KEY, id);
  }
  return id;
}

export function getTimeZone(): string {
  return getDeviceTimeZone();
}
