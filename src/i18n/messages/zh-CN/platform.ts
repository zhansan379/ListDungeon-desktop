const platform = {
  reminderNative: 'App 原生通知（AlarmManager / UNUserNotificationCenter）',
  reminderBrowser: '浏览器通知（需页面保持打开）',
  reminderUnavailable: '原生提醒不可用：当前基座未打包 listdungeon-notify 插件',
  reminderUnsupported: '当前环境不支持本地通知',
  reminderNotBuilt:
    '原生提醒插件没有编进当前基座：请在 HBuilderX 重新「制作自定义调试基座」后再运行',
  reminderTestOk: '本地提醒测试成功',
  reminderCreateFailed:
    '创建提醒失败：确认已允许通知权限，并重新制作包含原生插件的自定义基座',
  reminderNoPermission:
    '提醒已排入系统，但通知权限未开启：请打开通知权限后再试一次',
  reminderExactDelayed:
    '已安排 3 秒后提醒；未开启「闹钟和提醒」权限，到点可能延迟几分钟',
  reminderScheduled: '已安排 3 秒后提醒（可退到后台，3 秒内应收到）',
  reminderMissingPlugin:
    '当前基座没有原生提醒插件，提醒不会触发：请重新制作自定义调试基座',
  reminderBrowserDenied: '浏览器通知权限未开启',
  reminderBrowserScheduled: '已安排 3 秒后提醒（页面需保持打开）',
  backupReadFailed: '文件读取失败',
  backupNoPicker: '无法打开系统文件选择器',
  backupUnsupported: '当前环境不支持选择文件',
  backupPlatformUnsupported: '当前平台暂不支持选择文件，请更新版本后重试',
  backupSaved: '文件已保存到你选择的位置',
  backupBrowserDownload: '浏览器下载',
  backupSaveUnsupported: '当前环境不支持文件保存',
  backupAppPath: 'App 文件：{path}',
  backupSaveFailed: '文件保存失败：{error}',
  dbUnavailable: '当前平台未接入本地数据库，请使用 App 或 H5 运行',
  updateAvailable: '发现新版本',
  updateBody: '当前 v{current}，最新 v{latest}。',
  downloadInstall: '下载并安装',
  backupFilterName: 'ListDungeon 备份',
  backupSavedTo: '已保存到 {path}',
  imageFilterName: '图片',
  audioFilterName: '音频',
  musicTooLarge: '音频文件不能超过 30 MB',
  assetStoreUnavailable: '当前环境无法保存自定义资源',
  confirmKnown: '知道了',
  notificationTestTitle: '提醒测试',
  notificationTestBody: '这是一条测试通知',
  reminderPermissionDenied: '通知权限未开启',
  reminderTestSent: '已发送测试通知',
  reminderTestFailed: '系统通知发送失败',
  reminderBackendRust: 'Rust 后台检查 · 本地窗口隐藏也会通知',
  reminderBackendBrowser: '浏览器通知 · 仅页面打开时生效',
  updateEndpointMissing: '还没有设置更新源',
  updateDesktopOnly: '仅桌面端支持自动更新',
  updateEndpointInvalid: '更新源地址无效',
  updateCheckFailed: '检查更新失败，请确认更新源可访问',
  updateInstallFailed: '安装更新失败，请稍后重试',
  updateEndpointRejected: '更新源必须使用 HTTPS',
  updateFailed: '更新失败',
  sqliteUnavailable:
    'PLUS_SQLITE_UNAVAILABLE: 当前基座未打包 SQLite 模块。请在 manifest 中启用 SQLite，并使用自定义基座或云打包。',
  dbSchemaTooNewTitle: '数据库版本过新',
  dbSchemaTooNewBody:
    '本地数据库由更新版本的 ListDungeon 创建（v{current}，当前程序支持到 v{expected}），已停止打开以免覆盖数据。\n\n请安装最新版本后重试。不要删除 %APPDATA%\\com.listdungeon.desktop 下的文件，也不要回退到旧版本。',
  dbSchemaTooOldTitle: '数据库版本过旧',
  dbSchemaTooOldBody:
    '本地数据库是早期版本格式（v{current}），没有安全的迁移路径，已停止打开。\n\n原始文件仍保留在 %APPDATA%\\com.listdungeon.desktop。请安装支持该版本的 ListDungeon，或在设置 → 数据里导入之前导出的备份。',
  dbBackupFailedTitle: '升级前备份失败',
  dbBackupFailedBody:
    '无法备份本地数据库，已中止升级，数据没有被改动。\n\n{error}\n\n请检查磁盘空间或文件权限后重启应用重试。',
  confirmTitle: '确定',
};

export default platform;
