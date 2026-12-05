# 实施记录（2026-12-02）

本文件记录本次 Windows 桌面版落地时，与《ListDungeon-Windows-迁移复用开发文档》的对应关系和偏差，方便下一次会话直接接续。

## 1. 仓库形态

文档推荐 monorepo（`packages/core` + `apps/desktop`），本次采用**单应用 + 目录边界**：

```
src/domain  src/data  src/utils  src/mock   ← 原样平移的 core
src/platform                                ← 桌面平台层
src/stores  src/components  src/pages       ← 重写的 UI 层
```

原因：本仓库只做 Windows 桌面端，暂时没有第二端需要共享包；先保持单一 `tsconfig` 与单次 `vite build`，减少 monorepo 工具链成本。边界由 `npm run check:core` 守住；将来并入 monorepo 时，只需把四个目录整体移到 `packages/core/src`，脚本 glob 改成新路径。

已做的校验：

- `scripts/check-core.mjs`：禁止 core 引用 `@dcloudio/*`、`uni`、`@/platform/*`、`@/stores/*`、`@/components/*`，并扫描非注释行里的 `uni.` / `plus.` 调用。
- core 内唯一与平台相关的 `mock/seed.ts` 已改用 `domain/time` 的 `getDeviceTimeZone()`。
- `utils/confirm.ts`、`utils/display.ts` 属于 UI 辅助，已分别移到 `platform/confirm.ts`、`ui/display.ts`，不污染 core。

## 2. 数据层

`SqlDriver` 契约保持原样：

- `exec` / `all` / `get` / `close` / 可选 `flush`。
- `AppDatabase`、`migrate.ts`、`schema.ts`、命令与查询与 uni-app 端保持同构。
- 预发布阶段不做历史版本迁移：`migrate` 发现 `user_version` 与 `SCHEMA_VERSION` 不一致时，直接丢弃并重建本地库（所有数据都视为测试数据）。
- Rust 侧单连接 `Mutex<HashMap<String, Connection>>`，事务天然连续；没有连接池。
- `PRAGMA journal_mode = WAL` 在 Rust 里用 `query_row` 执行（它会返回一行结果，不能走 `execute`）。
- `db_exec` 对多语句 SQL（`SCHEMA`）走 `execute_batch`；`BEGIN` / `COMMIT` / 单条 DDL 仍走 `prepare + execute`，避免影响事务边界。这个分支是本次实现里最容易被忽略的坑。
- 开发期 mock 使用独立库名 `listdungeon-mock.db`，正式库 `listdungeon.db`，都放在 `app_data_dir`。

## 3. UI 路由

文档建议 8–10 条路由，本次收敛到 6 条：

| 路由 | 说明 |
|---|---|
| `/quests` | 列表 + 详情内联编辑，替代原来的 index/editor/history |
| `/skills` | 二级导航（主导航 + 技能系子菜单）+ 卡片列表（章节折叠 + 列表 / 思维导图切换）+ 详情（可拖宽 / 可关闭），合并 index/catalog/chapters/groups/card-edit；内置题库为独立页 |
| `/skills/builtin` | 全宽内置题库：搜索、分类、章节预览、添加 / 副本 / 更新 |
| `/review` | 全宽复习，合并 review/index 与 review/pick 的选卡弹窗 |
| `/growth` | 两栏成长（窄窗口单栏）：等级、活跃日历、学习节奏与遗忘曲线、专注统计、经验来源 |
| `/settings` | 单栏设置，含导入导出 |
| `/focus` | 专注计时 |

## 4. 桌面交互

- 任务：单击选中、点击左侧圆圈完成/撤销、右键菜单、鼠标拖拽排序（待完成列表，筛选后可拖；`composables/useDragReorder` 用 Pointer Events 实现，拖动中实时换位、邻行 FLIP、边缘自动滚动，不依赖 HTML5 `draggable`）。
- 复习：空格揭晓，`1/2/3` 评分，`S` 跳过，`Esc` 返回。
- 技能书：左侧技能系子菜单独立成列（顶部对齐窗口），技能系本身是折叠面板，标题即技能系名，展开后列出章节，点击章节会跳到中间对应的章节面板；不再显示卡片数 / 等级小字。中间列表可在「列表 / 思维导图」间切换，学习卡池直接整合进列表：卡片行为「多选框 → 饼图 → 题面」，收藏星标紧跟题面；已加入且当前不可选的卡片由饼图占位，不产生额外缩进。章节头也有多选框（支持半选），工具栏提供已选/未选/全部筛选、今日额度、顺选/随机/全选与批量加入/移出；顺选严格按章节顺序从前往后补位，当前章不够再进入下一章。不再单独占用页面或右侧详情栏，也不再显示新卡/未学习标签。思维导图用 ECharts 从左到右树展示技能系 → 章节 → 卡片题面，点击卡片节点打开右侧详情，搜索会收缩到匹配节点；导图支持滚轮与按钮缩放、拖拽平移，章节节点或工具栏按钮可展开/收起章节。卡片按章节折叠分组，标题即章节名，可展开/收起、重命名/删除，无章节时平铺，搜索/筛选时自动展开有结果的章节。未选卡片时右侧显示引导空态。详情栏默认收起，点卡片 / 新建 / 编辑时展开，可拖动左侧分界线调宽（双击复位、方向键步进），右上角关闭按钮可再次收起、让列表铺满。
- 专注：空格暂停/继续，`Esc` 或「返回」回到上一页且计时继续；主窗口未聚焦/隐藏时可用全局 `Ctrl+Alt+P` 暂停或继续、`Ctrl+Alt+Shift+P` 结束；倒计时到点进入心流；工作中可「完成任务」（勾完任务、按实际用时结算本轮；有未勾选子步骤时先确认，未勾选步骤保持原状）或「换任务」（只改任务归属，计时与计划时长不重置，结束时按任务分段入库）；结束页可从今日待办里选下一个任务再来一轮；当前任务在悬浮窗被勾完成时页面提示结束本轮；支持声音开关、自定义时长与休息倒计时。桌面专注组件提供暂停/继续、休息、结束本轮按钮与空格 / `B` / `F` 快捷键，命令由主窗口 focus store 执行后广播回悬浮窗；专注页默认只显示任务名与倒计时，顶部按钮和底部操作在鼠标移入或键盘聚焦时才出现，设置里的「专注页自动隐藏按钮」可改为常显；专注页窗口高度随内容收缩（紧凑约 230px，悬停展开约 420px），任务列表仍为 360×560，窗口不可手动缩放。
- 长按菜单全部改为右键；下拉刷新、滚动头图、Bottom Sheet、悬浮 TabBar 未实现。

## 5. 尚未完成

1. Rust 层已通过 `cargo check`、release 编译与 `tauri dev` 启动验证；schema v20、16 张表、mock 种子数据均已直接读库确认。NSIS 安装包已产出。MSI 因 WiX 工具链下载未完成，暂只提供 NSIS。
2. 托盘常驻、Rust 定时提醒、开机自启、自动更新、全局快捷键未接入。
3. 复习手势拖拽未实现（桌面端只保留键盘/按钮评分）。
4. 文档 4.5 的「driver contract fixture + Rust 契约测试」尚未落地；建议下一步用 `tests/helpers/nodeDriver.ts` 导出一份 SQL fixture，再在 `src-tauri` 里跑同一份 fixture。
5. 卡片编辑已支持改章节（`moveCardToChapter`），新建卡片时也可直接指定章节。

## 6. 2026-12-03 补齐

- 数据层同步到手机端 schema v20：`focus_session.overtime_ms` / `suggested_break_ms`、`focus_break` 表、休息命令与导入导出。手机端当前导出的 v20 备份可直接导入桌面端。
- 四象限补全：待完成页「四象限看板」、2×2 看板内拖拽换象限、批量移入未分类任务、详情面板象限选择器、任务行象限色条、右键「移出四象限」。象限标题只保留彩色名称（灰色动作提示已去掉），点击标题展开单象限整页面板（复用任务行，再次点击收起），与移动端一致。
- 已完成档案补全：已完成 Tab 支持列表/日历切换；日历按月翻页并按完成日查看任务；列表按完成日期分组，最近 7 天默认展开；标签计数改为只统计已完成任务。
- 专注页补全：倒计时到点后进入心流（overtime），结束页给出休息建议并可开始休息；新增休息倒计时/结束页、声音开关与本地背景音、自定义时长、再来一轮、直接从结束页完成任务。通知拆成「可以休息了」与「休息结束」，侧栏专注胶囊在心流时显示 overtime 与「心流」标签。
- 任务行补全：显示截止日期、备注预览、前 3 个子任务并可直接勾选，右侧显示难度 XP。
- 新建任务入口：页头「新建任务」按钮与宽版 `TaskCreateDialog` 已移除，创建任务统一走列表顶部的行内快速添加（标题 + 回车/添加按钮）。

## 7. 2026-12-04 补齐

- 桌面专注组件补常用按钮：没有进行中的专注时按默认时长一键开始自由专注；专注中提供暂停/继续、换任务、完成任务、休息（按已专注时长建议）、结束本轮与确认弹窗、结束休息；空格 / `T` / `C` / `B` / `F` 快捷键，`Esc` 从专注面板返回任务列表。完成任务前会检查子步骤，未勾选时弹确认框，确认后步骤保持原状。
- 全屏任务切换器：`Ctrl+Alt+T` 打开独立的 `task-switcher` 全屏窗口，覆盖整个桌面；分类与桌面悬浮窗共用 `listdungeon.widgetCategory`，支持搜索、`↑/↓` 选择、`←/→` 或 `1–9` 切换分类、`Enter` 切换；有进行中的专注时换任务，没有时按 `listdungeon.widgetFocusMinutes` 直接开始。面板内可完成选中任务（有未勾选子步骤时再按一次确认）、完成下一个子步骤、新建任务（自动带当前分类标签）、新建子步骤和重命名任务，编辑都在浮层内联完成。选中后仍走 `listdungeon-focus-command` 命令通道，由主窗口统一执行。
- 悬浮窗与主窗口新增专注命令通道：`listdungeon-focus-command` 由主窗口 focus store 执行（开始 / 暂停 / 换任务 / 完成任务 / 结束 / 休息），状态落库后广播 `listdungeon-focus-changed`，悬浮窗即时刷新；全局快捷键 `Ctrl+Alt+P` / `Ctrl+Alt+Shift+P` 走同一条命令通道，主窗口隐藏时也能控制计时。

## 8. 2026-12-05 补齐

- 专注运行中返回任务列表不再丢失入口：悬浮窗任务列表头部始终保留专注入口（alarm 图标，运行中为强调色并带倒计时）回到专注视图，任务列表下也会按 5 秒轮询刷新专注状态；此时右键任务的「开始专注」改为「切换到这个任务」（本轮计时不重置），若点的是当前任务或正在休息则直接跳回专注视图。
- 四象限筛选接入悬浮窗和任务切换器：开启四象限后，分类栏在「全部」下方增加四个象限与「未分类」，用彩色圆点和数量显示；切换器可用 `Alt+1–4` 直达象限、`Alt+0` 回到全部，原有 `←/→` 和 `1–9` 也会把象限纳入。在两个窗口的象限分类里新建任务会自动归入该象限，悬浮窗侧栏用量窄的动作短语（立即做 / 计划做 / 快速处理 / 有空再做），完整象限名放在悬停提示里。悬浮窗「显示设置」提供「四象限筛选」开关（`listdungeon.widgetShowQuadrants`），只控制悬浮窗和任务切换器的显示，不影响主窗口的四象限功能。
- 任务切换器键盘导航补滚动：`↑/↓` 选任务、`←/→` / 数字 / `Alt` 快捷键切换分类时，选中的任务行和分类按钮会自动滚进可视区域，窗口较矮或分类较多时不会出现「已经选中但看不见」。

## 9. 下一步建议

1. 先完成 Rust 首次编译与首次建库（v1 → v20），确认 `%APPDATA%\com.listdungeon.desktop\listdungeon-mock.db` 能正常写入。
2. 用手机导出的 JSON 跑一次真实导入，核对任务/卡片/XP/等级/连续天数。
3. 再接托盘、Rust 侧提醒、开机自启与全局快捷键，最后做 NSIS 安装包验收。

## 10. 2026-12-05 WebDAV 云同步

- 新增 `src/data/transfer/webdavSync.ts`（平台无关）：单文件同步、先拉后推、内容哈希比对、PBKDF2 + AES-GCM 可选加密、ETag / `If-Match` 冲突重试、`sync_state` 记录上次同步与错误。
- 新增 `src/platform/webdav.ts`：桌面端通过 Rust `webdav_request` 发请求（WebView 的 fetch 会被 CORS 拦截，且 WebDAV 需要 MKCOL / PROPFIND 这类方法）；Rust 侧复用更新插件已有的 rustls + ring，不引入第二套 TLS 栈。
- 新增 `src/platform/syncClient.ts`：配置读写（`listdungeon.webdav`）与同步入口；设置页「数据」下方新增「云同步」面板，支持测试连接、立即同步、加密口令与上次同步时间。
- 同步范围与导出包一致；`meta` 设置与 localStorage 界面偏好不参与同步。
- 测试：`tests/webdavSync.test.ts` 覆盖首次上传、双向合并、重复同步不上传、加密口令、412 冲突重试、真实 HTTP 与连接测试。

### 10.1 增量同步（按设备）

- 旧版单文件仍保留用于迁移；新布局见 `docs/SYNC.md`：
  `listdungeon-devices.json` + 每设备 `manifest / snapshot / changes-<seq>`。
- 新增 `src/data/transfer/incrementalSync.ts`：outbox 驱动的增量、每设备 cursor、快照压缩、
  设备登记表 ETag 重试、旧文件迁移。
- 写操作补齐 outbox：复习、完成记录、标签创建/改色/改名/删除；标签删除用 `tag_delete` 墓碑。
- `exportImport.ts` 的 `data` 增加可选 `deletedTaskTag`，`importBundle` 负责删除墓碑标签。
- 阈值：每 50 条 change 或 2 MB 压缩一次快照；压缩后删除旧 change，落后设备自动改拉快照。
- 测试：`tests/incrementalSync.test.ts` 覆盖首次快照、增量 change、双向编辑、压缩、旧文件迁移、
  标签删除传播、复习/完成增量、无变化不上传、连接检测。
