const platform = {
  reminderNative:
    'Native app notifications (AlarmManager / UNUserNotificationCenter)',
  reminderBrowser: 'Browser notifications (page must stay open)',
  reminderUnavailable:
    'Native reminders unavailable: this build does not include the listdungeon-notify plugin',
  reminderUnsupported: 'Local notifications are not supported here',
  reminderNotBuilt:
    'The native reminder plugin is not compiled into this build. Rebuild a custom debug base in HBuilderX and run again.',
  reminderTestOk: 'Local reminder test succeeded',
  reminderCreateFailed:
    'Could not create the reminder. Make sure notifications are allowed and rebuild a custom base with the native plugin.',
  reminderNoPermission:
    'The reminder was scheduled, but notification permission is off. Enable it and try again.',
  reminderExactDelayed:
    'Reminder set for 3 seconds from now. Exact alarm permission is off, so it may be delayed by a few minutes.',
  reminderScheduled:
    'Reminder set for 3 seconds from now (works in the background; you should receive it within 3 seconds)',
  reminderMissingPlugin:
    'This build has no native reminder plugin, so reminders will not fire. Rebuild a custom debug base.',
  reminderBrowserDenied: 'Browser notification permission is not enabled',
  reminderBrowserScheduled:
    'Reminder set for 3 seconds from now (the page must stay open)',
  backupReadFailed: 'Could not read the file',
  backupNoPicker: 'Could not open the system file picker',
  backupUnsupported: 'This environment does not support choosing files',
  backupPlatformUnsupported:
    'This platform does not support choosing files yet. Please update the app and try again.',
  backupSaved: 'File saved to the location you chose',
  backupBrowserDownload: 'Browser download',
  backupSaveUnsupported: 'This environment does not support saving files',
  backupAppPath: 'App file: {path}',
  backupSaveFailed: 'Could not save the file: {error}',
  dbUnavailable:
    'This platform has no local database. Run the app on App or H5.',
  updateAvailable: 'Update available',
  updateBody: 'Current v{current}, latest v{latest}.',
  downloadInstall: 'Download and install',
  backupFilterName: 'ListDungeon backup',
  backupSavedTo: 'Saved to {path}',
  imageFilterName: 'Images',
  audioFilterName: 'Audio',
  musicTooLarge: 'Audio files must be under 30 MB',
  assetStoreUnavailable: 'This environment cannot store custom assets',
  confirmKnown: 'Got it',
  notificationTestTitle: 'Reminder test',
  notificationTestBody: 'This is a test notification',
  reminderPermissionDenied: 'Notification permission is not enabled',
  reminderTestSent: 'Test notification sent',
  reminderTestFailed: 'Could not send the system notification',
  reminderBackendRust:
    'Rust background check · works while the window is hidden',
  reminderBackendBrowser: 'Browser notifications · only while the page is open',
  updateEndpointMissing: 'No update source configured',
  updateDesktopOnly: 'Automatic updates are only available on desktop',
  updateEndpointInvalid: 'Invalid update source address',
  updateCheckFailed:
    'Could not check for updates; make sure the source is reachable',
  updateInstallFailed: 'Could not install the update; try again later',
  updateEndpointRejected: 'The update source must use HTTPS',
  updateFailed: 'Update failed',
  sqliteUnavailable:
    'PLUS_SQLITE_UNAVAILABLE: This build does not include the SQLite module. Enable SQLite in manifest and use a custom base or cloud build.',
  dbSchemaTooNewTitle: 'Database is newer than this app',
  dbSchemaTooNewBody:
    'The local database was created by a newer ListDungeon version (v{current}; this app supports up to v{expected}). It was left closed to avoid overwriting your data.\n\nInstall the latest ListDungeon and try again. Do not delete files under %APPDATA%\\com.listdungeon.desktop or downgrade the app.',
  dbSchemaTooOldTitle: 'Database is too old',
  dbSchemaTooOldBody:
    'The local database uses an early format (v{current}) with no safe migration path, so it was left closed.\n\nThe original file is still under %APPDATA%\\com.listdungeon.desktop. Install a ListDungeon version that supports it, or import a backup from Settings → Data.',
  dbBackupFailedTitle: 'Pre-upgrade backup failed',
  dbBackupFailedBody:
    'Could not back up the local database, so the upgrade was aborted and nothing was changed.\n\n{error}\n\nCheck disk space and file permissions, then restart the app.',
  confirmTitle: 'Confirm',
};

export default platform;
