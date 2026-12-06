import { SyncError } from '@/data/transfer/webdavSync';
import { t } from '@/i18n';
import { formatTrafficBytes } from '@/ui/display';
import { messageOf } from '@/utils/error';

/** 同步错误码 → 设置页文案。 */
export function syncErrorCodeText(code: string): string {
  switch (code) {
    case 'SYNC_NOT_CONFIGURED':
      return t('settings.syncErrNotConfigured');
    case 'SYNC_SERVER_INVALID':
      return t('settings.syncErrServer');
    case 'SYNC_AUTH_FAILED':
    case 'SYNC_FORBIDDEN':
      return t('settings.syncErrAuth');
    case 'SYNC_QUOTA_EXCEEDED':
      return t('settings.syncErrQuota');
    case 'SYNC_SERVER_ERROR':
    case 'SYNC_HTTP_ERROR':
      return t('settings.syncErrHttp');
    case 'SYNC_PASSPHRASE_REQUIRED':
      return t('settings.syncErrPassRequired');
    case 'SYNC_DECRYPT_FAILED':
      return t('settings.syncErrDecrypt');
    case 'SYNC_CRYPTO_UNAVAILABLE':
      return t('settings.syncErrCrypto');
    case 'SYNC_CONFLICT':
      return t('settings.syncErrConflict');
    case 'SYNC_FORMAT_INVALID':
    case 'SYNC_VERSION_UNSUPPORTED':
      return t('settings.syncErrData');
    default:
      return code;
  }
}

export function syncErrorText(error: unknown): string {
  if (error instanceof SyncError) {
    if (error.status === 409) return t('settings.syncErrFolderMissing');
    return syncErrorCodeText(error.code);
  }
  const message = messageOf(error);
  if (message.startsWith('IMPORT_')) return t('settings.syncErrData');
  if (message.startsWith('WEBDAV_')) return t('settings.syncErrNetwork');
  return message;
}

export function syncResultText(result: {
  pulled: boolean;
  pushed: boolean;
  uploadedBytes?: number;
  downloadedBytes?: number;
  unsupportedRefs?: number;
}): string {
  let text: string;
  if (result.pushed) {
    text = result.pulled ? t('shell.syncBoth') : t('shell.syncPushed');
  } else if (result.pulled) {
    text = t('shell.syncPulled');
  } else {
    text = t('shell.syncNoop');
  }
  if (result.unsupportedRefs) {
    text += t('settings.syncUnsupported', {
      count: result.unsupportedRefs,
    });
  }
  if (
    result.uploadedBytes === undefined ||
    result.downloadedBytes === undefined
  ) {
    return text;
  }
  return `${text}${t('settings.syncTraffic', {
    up: formatTrafficBytes(result.uploadedBytes),
    down: formatTrafficBytes(result.downloadedBytes),
  })}`;
}
