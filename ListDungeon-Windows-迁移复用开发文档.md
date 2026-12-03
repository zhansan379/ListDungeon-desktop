# ListDungeon Windows 版 · 迁移与复用开发文档

| 项 | 内容 |
|---|---|
| 文档状态 | 初稿（可执行） |
| 更新日期 | 2026-12-02 |
| 源仓库 | `D:\Project\uniappProject\ListDungeon`（分支 `master`，基线提交 `f8410f4`） |
| 源工程 | `app/`（uni-app Vue3 + TS + Vite + Pinia） |
| 目标目录 | `D:\Project\TauriProject\ListDungeon_windows`（本目录） |
| 目标形态 | Vue 3 + Vite + vue-router + Pinia + Tauri 2 + 原生 SQLite |
| 一句话结论 | **业务层整体平移，平台层重写，UI 层重画**；不追求一套代码跑双端，追求一套**规则**跑双端 |

---

## 0. 一页速览

### 0.1 为什么不继续用 uni-app

- uni-app 没有 Windows 编译目标，官方路径是「H5 宽屏适配 + Electron 套壳」；uni-app x 的桌面支持已被官方标记 `not planned`。
- 桌面要重做布局，`<view>/<text>` 这套标签、`pages.json` 路由、`onShow` 生命周期都会变成负担。
- 纯 Vue 才能用原生 `<input>`、`focus-visible`、无障碍、桌面组件库和自由的路由。
- 代价是**两套 UI**，所以必须先把业务层抽成共享包，否则半年后两端算法会分叉。

### 0.2 复用率（按源码行计）

| 层 | 规模 | 复用方式 | 复用率 |
|---|---|---|---|
| `domain` 领域规则 | 18 文件 / 1518 行 | 原样平移 | 100% |
| `data` 数据与命令 | 26 文件 / 13672 行（含 8414 行题库数据） | 原样平移，仅换驱动实现 | 100% |
| `utils` 工具 | 6 文件 / 394 行 | 除 `navigation.ts` 外原样 | ~90% |
| `stores` 状态 | 12 文件 / 2322 行 | 逻辑保留，`uni.*` 换适配器 | ~85% |
| `components` 组件 | 22 文件 / 4094 行 | 标签+样式改造，约一半可留 | ~40% |
| `styles` 主题 | 3 文件 / 1178 行 | 变量与主题块直搬，布局规则重写 | ~50% |
| `pages` 页面 | 18 文件 / 11161 行 | 全部重画 | ~10% |
| `platform` 平台 | 13 文件 / 1747 行 | 逐项重写 | 0% |

> 关键事实：`src/domain` 与 `src/data` 中**没有任何一处真实的 `uni.*` / `plus.*` 调用**，唯一命中的是 `data/sqlite/appDatabase.ts`、`data/sqlite/migrate.ts` 里的注释。业务层是干净的，这是整个迁移能成立的前提。

### 0.3 四条铁律

1. `packages/core` 内**禁止** import `uni` / `plus` / `@dcloudio/*`，用 ESLint 锁死。
2. 两端各自实现同一个 `SqlDriver` 接口，**不得**修改 `AppDatabase`、迁移脚本、事件溯源逻辑。
3. 页面只做「读 store → 渲染 → 调 command」，所有业务判断留在 core。
4. 桌面端不复刻移动端的滚动叙事（头图视差、吸顶吸附、下拉刷新、Bottom Sheet）。

---

## 1. 现状盘点（源项目实测）

### 1.1 目录规模

| 目录 | 文件数 | 行数 | 说明 |
|---|---:|---:|---|
| `src/pages` | 18 | 11161 | 18 个页面，最大 `quest/editor.vue` 1392 行 |
| `src/components` | 22 | 4094 | 含 `pixel/*` 8 个、`review/ReviewCardStack.vue` 795 行 |
| `src/data` | 26 | 13672 | 其中 `builtinDecksXiaolin.ts` 8414 行是纯题库数据 |
| `src/stores` | 12 | 2322 | Pinia setup store |
| `src/platform` | 13 | 1747 | 数据库/文件/通知/图片/场景/预热 |
| `src/domain` | 18 | 1518 | 纯函数，无 IO |
| `src/composables` | 7 | 1051 | 含 `useDragReorder` 524 行 |
| `src/styles` | 3 | 1178 | `theme.css` 805 / `shared.css` 430 / `pixel-icons.css` 120 |
| `src/utils` | 6 | 394 | |
| `tests` | 41 | — | 35 个测试文件、164 个用例（`vitest`） |

### 1.2 页面清单（18）

| # | 路径 | 行数 | 桌面处置 |
|---:|---|---:|---|
| 1 | `pages/quest/index` | 1352 | **重画**：列表 + 详情双栏 |
| 2 | `pages/quest/history` | 675 | 合并进列表筛选（已完成 Tab） |
| 3 | `pages/quest/editor` | 1392 | **重画**：右侧详情表单或模态 |
| 4 | `pages/quest/focus` | 689 | 保留功能，重画为小窗/侧栏计时器 |
| 5 | `pages/skill/index` | 847 | **重画**：牌组树 + 卡片列表 |
| 6 | `pages/skill/study` | 1006 | 复用逻辑，重画为选卡面板 |
| 7 | `pages/skill/editor` | 1030 | 重画 |
| 8 | `pages/skill/preview` | 535 | 合并进卡片详情 |
| 9 | `pages/skill/catalog` | 332 | 重画 |
| 10 | `pages/skill/builtin` | 361 | 重画 |
| 11 | `pages/skill/card-edit` | 675 | 重画（表单字段可留） |
| 12 | `pages/skill/chapters` | 332 | 合并进树形侧栏 |
| 13 | `pages/skill/groups` | 331 | 合并进树形侧栏 |
| 14 | `pages/skill/favorites` | 249 | 合并进筛选 |
| 15 | `pages/growth/index` | 684 | 重画（图表可留） |
| 16 | `pages/profile/index` | 815 | 重画（设置项可留） |
| 17 | `pages/review/index` | 900 | **重画**：键盘 + 鼠标 |
| 18 | `pages/review/pick` | 430 | 合并进选卡面板 |

### 1.3 数据层事实

- `SCHEMA_VERSION = 19`，12 张表：`meta`、`task`、`task_completion`、`deck`、`card`、`memory_state`、`review`、`daily_stat`、`action_event`、`outbox`、`server_change`、`sync_state`。
- 事件溯源 + 物化视图：命令写 `action_event`，同时更新实体表。
- 任务/卡片删除用 tombstone（`deleted_at`），不是物理删除。
- 排序：事件按 `(occurred_at, event_id)`；主键 ULID。
- 调度：MVP 间隔制与 FSRS 两种，`memory_state` 已存 `stability/difficulty/retrievability`。
- 导入导出：`src/data/transfer/exportImport.ts` 暴露 `exportBundle` / `serializeBundle` / `parseBundle` / `importBundle` / `rebuildMemoryStates`。
- 测试可直接用 Node 24 的 `node:sqlite` 跑真实 SQL（`tests/helpers/nodeDriver.ts` 已经是一个完整 `SqlDriver` 实现）。

### 1.4 主题与字体（当前实际状态）

- 两套主题：`paper` = 像素风（默认，`#F5F0E6`），`adaptly` = 现代风（`#F5F8F7`，主色 `#4357F8`）。
- 主题类 `theme-paper` / `theme-adaptly`，存储键 `listdungeon.theme`。
- `--ld-*` 变量共 **156 处声明 / 88 个唯一名**，按前缀分 `fs`（字号）、`cal`（日历）、`nav`（导航）、`accent`（主色）、`danger`（危险态）、`on`（反色文字）、`add`（新建）、`ease`/`dur`（动效）、`bevel`（像素斜面）、`btn`、`stroke`、`warn` 等组。
- 字体：`paper` 用 Fusion Pixel 子集（点阵），`adaptly` 用 Inter + Noto Sans SC；字号只允许 `--ld-fs-*`，由 `scripts/check-font-sizes.mjs` 卡口。
- 动效 token：`--ld-ease-travel / arrive / touch`、`--ld-dur-*`。

### 1.5 移动端耦合点图谱（决定改造范围）

| 耦合点 | 数量 | 桌面影响 |
|---|---:|---|
| `<view>` / `<text>` | 533 / 419 | 需换 `div` / `span` |
| `@click` | 228 | 无需改动（`@tap` 为 0） |
| `<input>` / `<textarea>` / `<image>` | 9 / 2 / 4 | 需手写属性映射 |
| `<scroll-view>` / `<picker>` / `<rich-text>` / `<movable-*>` | 7 / 3 / 5 / 2 | 需手写替换 |
| 不同 `uni.*` API | 约 20 个 | 一个适配模块即可覆盖 |
| `onShow` / `onLoad` / `onHide` / `onUnload` | 18 / 10 / 7 / 1 | 换 Vue 生命周期 |
| `page { }` 选择器 | 23 | 换 `html, body, #app` |
| `env(safe-area-inset-*)` | 21 | 可删或置 0 |
| `position: fixed` | 29 | 桌面可用，但导航/弹层要改成布局内 |
| `100vh` | 6 | 换 `height: 100%` |

---

## 2. 目标架构

### 2.1 三层边界

```
┌──────────────────────────────────────────────┐
│  UI 层（各端独立，重写）                      │
│  apps/mobile: uni-app 页面（现状保留）        │
│  apps/desktop: Vue 页面 + Tauri 壳            │
└───────────────┬──────────────────────────────┘
                │ 只依赖
┌───────────────▼──────────────────────────────┐
│  core 层（共享，纯 TS，零平台 API）           │
│  domain/  data/（commands services rows）     │
│  builtinDecks/  mock/  utils/                 │
└───────────────┬──────────────────────────────┘
                │ 只依赖
┌───────────────▼──────────────────────────────┐
│  platform 层（各端一套，重写）                │
│  SqlDriver / storage / files / notify / image │
└──────────────────────────────────────────────┘
```

依赖方向只能向下。`core` 不知道 SQLite 是 `plus.sqlite`、`sql.js` 还是 `rusqlite`。

### 2.2 仓库结构（推荐：monorepo）

```
ListDungeon/                       # 源仓库改造为 workspace
├─ pnpm-workspace.yaml
├─ package.json                    # 只放 workspace 脚本
├─ packages/
│  └─ core/                        # ← 从 app/src 平移
│     ├─ package.json              # name: @listdungeon/core
│     ├─ tsconfig.json
│     └─ src/
│        ├─ domain/
│        ├─ data/
│        ├─ utils/
│        ├─ mock/
│        └─ index.ts               # 显式 barrel，不收 platform
├─ apps/
│  ├─ mobile/                      # 现 app/，改为依赖 @listdungeon/core
│  └─ desktop/                     # 本目录（可先独立开发，后并入）
└─ docs/
```

如果暂时不想动源仓库，用 **方案 B**：本目录直接 `packages/core` 复制一份，配一个 `scripts/sync-core.mjs` + CI 校验两份哈希一致。**能接受，但必须配校验**，否则必然漂移。

> 不建议 git submodule（Windows 上体验差）；git subtree 可作为方案 C。

### 2.3 强制约束（ESLint）

```js
// packages/core/.eslintrc.cjs
module.exports = {
  rules: {
    'no-restricted-imports': ['error', {
      paths: [
        { name: 'vue', message: 'core 不得依赖视图层' },
        { name: 'pinia', message: 'core 不得依赖 pinia' },
      ],
      patterns: [
        { group: ['@dcloudio/*', '*uni*', '*/platform/*'], message: 'core 必须保持平台无关' },
      ],
    }],
    'no-restricted-globals': ['error', 'uni', 'plus', 'wx'],
  },
};
```

再补一条 CI 检查：`grep -rn "uni\.\|plus\." packages/core/src` 必须为空。

---

## 3. 代码复用清单

### 3.1 直接复用（零改动）

| 路径 | 规模 | 说明 |
|---|---|---|
| `src/domain/*` | 18 文件 1518 行 | XP/等级/重复/调度/统计/象限/时间/ULID |
| `src/data/rows.ts`、`sqlite/schema.ts`、`sqlite/migrate.ts`、`sqlite/appDatabase.ts` | 589 行 | 建库、迁移、串行事务门面 |
| `src/data/commands/*` | 8 文件 2250 行 | task/deck/card/review/group/focus |
| `src/data/services/*` | 9 文件 1447 行 | 查询与聚合 |
| `src/data/builtinDecks.ts`、`builtinDecksXiaolin.ts`、`builtinDeckMeta.ts` | — | 23 个内置牌组 / 1657 题 |
| `src/data/transfer/exportImport.ts` | — | 手机 ↔ 桌面迁移的桥梁 |
| `src/mock/*` | — | 开发期种子数据（`import.meta.env.DEV` 控制） |
| `src/utils/{error,cardFormat,cardFilter,flashcardMarkdown,confirm 的纯逻辑部分}` | — | `confirm` 需替换才能用 |
| `tests/**` | 164 用例 | 抽包后原样跑 |

### 3.2 改造后复用

| 路径 | 改什么 |
|---|---|
| `src/stores/*`（12 个） | `uni.getStorageSync/setStorageSync` → `platform/storage`；`uni.showToast` → `useToast`；`tabNav` 的指示器逻辑改为路由高亮；`theme.syncChrome` 删掉 tabBar/状态栏分支 |
| `src/composables/useDragReorder.ts` | 保留 FLIP 与阈值思路，事件层改 pointer；删掉 renderjs 滚动锁与 `#ifdef H5` 分支 |
| `src/composables/cardSwipe.ts` | 阈值按鼠标重调（30–40px），加键盘映射 |
| `src/components/pixel/*`（8 个） | `<view>/<text>` 换 `div/span`，补 `:hover` / `:focus-visible`，其余几乎可原样 |
| `src/components/{QuestTaskRow,TaskSteps,TagFilterBar,XpProgress,LevelUpDialog,LdToast,ActivityCalendar}.vue` | 标签替换 + 尺寸适配，结构保留 |
| `src/components/flash/FlashcardView.vue` | `<rich-text>` → `v-html`，图片路径改 asset 协议 |
| `src/components/flash/ImageViewer.vue` | 手势改滚轮/键盘，结构保留 |
| `src/styles/theme.css` | 变量与 `.theme-*` 块直搬，`uni-page-body` → `#app`，`page {}` → `:root/body` |
| `src/styles/pixel-icons.css` | 直搬 |

### 3.3 必须重写

- 全部 18 个页面的模板与布局样式。
- `components/TabBar.vue`（底栏胶囊 → 左侧栏）。
- `components/QuadrantBoard.vue`（移动端分栏 → 看板四列）与 `QuadrantAssignSheet`（→ 右键/下拉菜单）。
- `components/review/ReviewCardStack.vue` 的手势层（卡片渲染与堆叠可留）。
- `components/pixel/ActionSheet.vue`、`InfoSheet.vue`（底部弹出 → 居中弹窗/右键菜单）。
- `src/platform/*` 全量。
- `pages.json`、`App.vue`、`main.ts`（uni 启动流程 → Vue 启动流程）。
- `styles/shared.css` 中依赖 `uni-*` 的结构性规则。

---

## 4. 数据层迁移（最优先）

### 4.1 目标接口（保持不变）

```ts
// packages/core/src/data/driver.ts（原样）
export interface RawSql {
  exec(sql: string, params?: readonly unknown[]): Promise<void>;
  all<T>(sql: string, params?: readonly unknown[]): Promise<T[]>;
  get<T>(sql: string, params?: readonly unknown[]): Promise<T | undefined>;
}

export interface SqlDriver extends RawSql {
  close(): Promise<void>;
  flush?(): Promise<void>;
}
```

`flush` 在 H5 是「把内存库导出到 localStorage」；桌面原生持久化不需要，实现成 no-op 即可。

### 4.2 事务语义必须一致

`AppDatabase.write` 的写法是：

```ts
await driver.exec('BEGIN IMMEDIATE');
try { const r = await task(driver); await driver.exec('COMMIT'); return r; }
catch (e) { await driver.exec('ROLLBACK'); throw e; }
```

这要求 **`BEGIN` 与 `COMMIT` 落在同一个连接上**。桌面实现两种选择：

| 方案 | 做法 | 注意 |
|---|---|---|
| A. 自写命令（推荐） | Rust 侧 `Mutex<Connection>`，前端 `invoke` 三个命令 | 连接单例，事务天然连续；可控性最好 |
| B. `tauri-plugin-sql` | 配置 `maxConnections: 1` | 默认连接池会导致事务漂移，必须显式限制 |

不要用连接池 + 前端拼 `BEGIN/COMMIT`，这是桌面端最典型的翻车点。

### 4.3 Rust 侧骨架

```rust
// apps/desktop/src-tauri/src/db.rs
use std::sync::Mutex;
use rusqlite::{Connection, types::Value as SqlValue};

pub struct Db(pub Mutex<Connection>);

fn to_values(params: Vec<serde_json::Value>) -> Vec<SqlValue> {
    params.into_iter().map(|v| match v {
        serde_json::Value::Null => SqlValue::Null,
        serde_json::Value::Bool(b) => SqlValue::Integer(if b { 1 } else { 0 }),
        serde_json::Value::Number(n) => n.as_i64()
            .map(SqlValue::Integer)
            .or_else(|| n.as_f64().map(SqlValue::Real))
            .unwrap_or(SqlValue::Null),
        serde_json::Value::String(s) => SqlValue::Text(s),
        _ => SqlValue::Null,
    }).collect()
}

#[tauri::command]
pub fn db_exec(state: tauri::State<Db>, sql: String, params: Vec<serde_json::Value>) -> Result<(), String> {
    let conn = state.0.lock().map_err(|e| e.to_string())?;
    let mut stmt = conn.prepare(&sql).map_err(|e| e.to_string())?;
    stmt.execute(rusqlite::params_from_iter(to_values(params))).map_err(|e| e.to_string())?;
    Ok(())
}
```

`db_all` / `db_get` 用 `query_map` + `serde_json::Map` 返回即可；`db_close` 关闭连接。

初始化顺序（等价于 `AppDatabase.open`）：

```rust
conn.execute_batch("PRAGMA foreign_keys = ON; PRAGMA synchronous = NORMAL;")?;
conn.pragma_update(None, "journal_mode", "WAL")?; // 桌面可以开 WAL，手机端没开
```

> ⚠️ `PRAGMA journal_mode = WAL` **会返回一行结果**。用 `execute` 会报错，必须用 `pragma_update` / `query_row`。这正是源项目在 Android `plus.sqlite` 上踩过的坑（`-1404`），换到 Rust 也会以另一种形式复现。

数据库路径：

```rust
let dir = app.path().app_data_dir()?;        // %APPDATA%\<bundle-id>\
std::fs::create_dir_all(&dir)?;
let conn = Connection::open(dir.join("listdungeon.db"))?;
```

便携版改为 exe 同级 `./data/listdungeon.db`（启动时用环境变量或配置文件切换）。

### 4.4 前端驱动

```ts
// apps/desktop/src/platform/tauriDriver.ts
import { invoke } from '@tauri-apps/api/core';
import type { SqlDriver } from '@listdungeon/core';

export function createTauriDriver(): SqlDriver {
  return {
    exec: (sql, params = []) => invoke('db_exec', { sql, params }),
    all: (sql, params = []) => invoke('db_all', { sql, params }),
    get: (sql, params = []) => invoke('db_get', { sql, params }),
    close: () => invoke('db_close'),
    flush: async () => {},
  };
}
```

`undefined` 参数要在前端统一成 `null`（core 里已有这个约定，照抄 `db-h5.ts` 的 `toSqlValues`）。

### 4.5 契约测试（必做）

`tests/helpers/nodeDriver.ts` 已经是一个可用的 `SqlDriver` 实现。做法：

1. 把「同一组 SQL + 期望结果」抽成 fixture：`packages/core/tests/fixtures/driver-contract.json`。
2. 在 core 侧用 `NodeSqlDriver` 跑一遍，产出快照。
3. 在 `src-tauri/tests/contract.rs` 用 rusqlite 跑同一份 fixture，断言结果一致。
4. 桌面端再加一个隐藏的「自检」入口，用真实驱动跑 fixture 并输出哈希，方便现场排查。

这层测试比任何 UI 测试都值钱：它能保证桌面端不会把账算错。

### 4.6 从手机迁移数据

不要直拷 `.db`（App 私有目录拿不到，且 schema/时区细节易踩坑）。走现成通道：

1. 手机：设置 → 导出备份 → 得到 `listdungeon-backup-*.json`。
2. 桌面：设置 → 导入 → `parseBundle` → `importBundle`。
3. 桌面可再导出，手机反向导入验证。

导入必须覆盖到的检查项：任务数、卡片数、`totalXP`、等级、连续天数、`daily_stat` 明细、`memory_state` 到期日。

### 4.7 迁移期注意

- `migrate.ts` 用 `PRAGMA user_version` 和 `meta.schema_version` 双轨，桌面首次建库会从 0 走到 19，保持原逻辑。
- `maybeSeedMockData` 仅在 `import.meta.env.DEV` 生效；桌面开发期可以用，打包前确认关闭。
- `getDeviceId()` 用 ULID 存 storage，桌面沿用；它参与 `updated_by`，不要每次启动重新生成。
- 时间层 `domain/time.ts` 已有「无 Intl 时固定偏移回退」，WebView2 有 Intl，但别删回退分支。

---

## 5. 平台适配层

### 5.1 能力映射

| 能力 | 源实现 | 桌面实现 | 备注 |
|---|---|---|---|
| SQLite | `plus.sqlite` / `sql.js` | Rust `rusqlite` + 自定义命令 | 单连接 + Mutex |
| KV 存储 | `uni.setStorageSync` | `localStorage` 封装 | WebView2 数据目录持久化 |
| 文件选择 | Android Intent / `<input type=file>` | `@tauri-apps/plugin-dialog` | 只走文件，不用剪贴板 |
| 文件保存 | SAF / 浏览器下载 | `plugin-dialog` + `plugin-fs` | 返回可读路径 |
| 通知 | UTS 插件 + AlarmManager | `plugin-notification` + 托盘轮询 | 见 5.4 |
| 图片预览 | `uni.previewImage` | 自研 ImageViewer + `convertFileSrc` | 多图/缩放 |
| 图片资源 | `_doc/` 路径 | `app_data_dir` + asset 协议 | 统一路径转换函数 |
| 振动 | `uni.vibrateShort` | 空实现 | |
| 状态栏/安全区 | `env(safe-area-inset-*)` | 删除 / 置 0 | |
| 原生 TabBar | `uni.hideTabBar` 等 | 不存在，用侧栏 | |
| 页面预热 | `uni.preloadPage` | 路由预取或删除 | |
| 字体 | 本地 ttf | 同左 + Windows DPI 检查 | 见 6.5 |

### 5.2 storage 适配（一次写完，全项目替换）

```ts
// apps/desktop/src/platform/storage.ts
export const storage = {
  get<T>(key: string, fallback: T): T {
    try { const raw = localStorage.getItem(key); return raw ? JSON.parse(raw) as T : fallback; }
    catch { return fallback; }
  },
  set(key: string, value: unknown): void {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* ignore */ }
  },
  remove(key: string): void { try { localStorage.removeItem(key); } catch { /* ignore */ } },
};
```

现有键名保持兼容：`listdungeon.theme`、`listdungeon.device_id`、`listdungeon.reviewMode`、`listdungeon.quadrantEnabled`、`listdungeon.scenery`、`listdungeon.focusStudyPlan`、`listdungeon.lastBackupAt`、`listdungeon.export`。

> 注意：源项目 `uni.getStorageSync` 存的是**原始值**（字符串），`localStorage` 直接存字符串即可，不要无脑 `JSON.parse`。上面示例是 JSON 封装，落地时要么统一迁移一次，要么保持字符串语义。

### 5.3 文件与路径

- 数据目录：`%APPDATA%\<bundle-id>\`（Tauri `app_data_dir`）。
- 附件/图片：`<app_data_dir>/media/`，文件名用 ULID，避免中文与空格。
- 对外展示路径时用 `convertFileSrc(path)` 生成 `asset://` URL。
- 导入导出：默认目录「文档」，允许用户改。

### 5.4 提醒策略（分两步，别一步到位）

| 阶段 | 做法 | 代价 |
|---|---|---|
| MVP | 托盘常驻 + 前端 30s 轮询到期任务 + 即时通知 | 关窗即不提醒（可配置成「关闭=最小化到托盘」） |
| 完整 | Rust 侧定时器 / Windows 计划任务 / Toast 计划通知 | 需要处理休眠唤醒、时区、重复排程 |

注意：窗口最小化到托盘后，WebView 的 `setInterval` 会被降频甚至暂停，**不能把提醒可靠性押在前端定时器上**。MVP 阶段至少要在恢复窗口时补发一次。

### 5.5 提醒点击跳转

对应 Android 的 `taskId` 深链：Tauri 通知 payload 带 `taskId`，点击后 `emit` 到前端，路由到任务详情。注册自定义协议 `listdungeon://task/<id>` 可选。

---

## 6. UI 迁移手册

### 6.1 标签映射

| uni-app | 桌面 | 注意 |
|---|---|---|
| `<view>` | `<div>` | 默认 `display:block`，基本等价 |
| `<text>` | `<span>` | uni 的 `text` 是 inline 且只能嵌文本；样式里若有 `display:block` 需显式补 |
| `<image mode="aspectFill">` | `<img>` + `object-fit: cover` | `widthFix` → `height:auto` |
| `<scroll-view scroll-y>` | `<div style="overflow-y:auto">` | `scroll-top` → `el.scrollTo()`；`scroll-into-view` → `scrollIntoView()` |
| `<picker mode="date">` | `<input type="date">` | 桌面 WebView2 支持原生日期选择 |
| `<picker mode="selector">` | `<select>` 或自研下拉 | |
| `<input>` / `<textarea>` | 原生同名标签 | `:value`→`v-model`；`@input` 事件参数不同（uni 是对象） |
| `<rich-text :nodes>` | `v-html` | 沿用 `markdown-it` 配置，确认 `html:false`；图片路径要转换 |
| `<movable-area>/<movable-view>` | pointer 事件自研 | 只有拖拽排序用到 |
| `<navigator>` | `router-link` | 项目里基本未用 |
| `<switch>` | `<button role="switch">` | |
| `<checkbox>` | `<input type="checkbox">` | |
| `<slot>` / `v-if` / `v-for` | 不变 | |

### 6.2 事件与生命周期

| uni | 桌面 |
|---|---|
| `onLoad(query)` | `onMounted` + `useRoute().query` |
| `onShow` | `onActivated`（keep-alive）+ `visibilitychange` |
| `onHide` | `document.visibilitychange`（hidden） |
| `onUnload` | `onUnmounted` |
| `onPageScroll` | `window.addEventListener('scroll', fn, { passive: true })` |
| `onLaunch` | `main.ts` 里的 bootstrap |
| `uni.navigateTo` | `router.push` |
| `uni.switchTab` | `router.replace` 到 tab 路由 |
| `uni.navigateBack` | `router.back` |
| `uni.reLaunch` | `router.replace('/')` |
| `uni.showToast` | `useToast()`（`LdToast.vue` 已有） |
| `uni.showModal` | 自研 `PixelModal` 或 `confirm()` |
| `uni.showActionSheet` | 右键菜单 / `ActionSheet` 改造版 |
| `uni.createSelectorQuery` | `ref.getBoundingClientRect()` |
| `uni.pageScrollTo` | `window.scrollTo({ top, behavior: 'smooth' })` |
| `uni.setKeepScreenOn` | 删除 |
| `uni.vibrateShort` | 空函数 |

### 6.3 CSS 迁移规则

| 规则 | 处理 |
|---|---|
| `page { ... }`（23 处） | 改为 `html, body, #app { ... }` |
| `uni-page-body` | 改 `#app` |
| `.theme-paper.ld-page .x` | **原样保留**，这是正确的复合选择器写法，桌面同样生效 |
| `env(safe-area-inset-*)`（21 处） | 删除或置 0 |
| `--window-bottom`（3 处） | 置 0 |
| `position: fixed`（29 处） | 导航/弹层改为布局内元素；只有遮罩层保留 fixed |
| `100vh`（6 处） | 改 `height: 100%`（窗口内 vh 正常，但嵌套容器会溢出） |
| `body.theme-*` | 不采用；主题类挂 `#app` 或 `body` 均可，保持一处 |
| 1px 描边 | 保留 1px，不要用 transform 缩放整个界面 |
| 字体字号 | 只允许 `--ld-fs-*`，`scripts/check-font-sizes.mjs` 的 glob 需指向新目录 |

### 6.4 像素组件复用方式

`components/pixel/*` 是这套 UI 最值钱的资产：8 个组件、几乎零 `uni.*` 依赖、完全靠 `--ld-*` 变量驱动。

迁移顺序：
1. 整体拷到 `apps/desktop/src/components/pixel/`。
2. 写一个 codemod 把 `<view>`→`<div>`、`<text>`→`<span>`（只处理这 8 个文件，人工过一遍）。
3. 补 `:hover`、`:focus-visible`、`cursor: pointer`。
4. 去掉移动端内边距（`padding: 24px` → 12–16px）、放大点击热区到 28–32px。
5. 保留 `prefers-reduced-motion` 分支。

### 6.5 高 DPI 下的像素字体

- Windows 常见 125% / 150% 缩放。像素字体在这些比例下会插值，边缘发虚。
- 措施：默认 100%；启动时检测 `window.devicePixelRatio`，非整数时提示「建议 100% 或 200% 缩放以获得最佳点阵效果」，或该主题下改用 `adaptly` 的矢量字体。
- 不要用 `image-rendering: pixelated` 处理文字（无效）。

### 6.6 桌面信息架构（建议）

```
┌──────────┬────────────────┬─────────────────────────┐
│ 侧栏 240 │ 列表 380–420   │ 详情 / 编辑              │
│ 等级卡   │ 待完成          │ 标题 / 难度 / 标签        │
│ 冒险任务 │ 未来（折叠）    │ 备注 / 子步骤             │
│ 技能     │ 已完成          │ 完成按钮                 │
│ 成长     │                │                         │
│ 设置     │                │                         │
└──────────┴────────────────┴─────────────────────────┘
```

| 模块 | 桌面形态 |
|---|---|
| 冒险任务 | 三栏：侧栏 / 列表 / 详情（替代 `navigateTo` 编辑页） |
| 技能 | 三栏：牌组树 / 卡片列表 / 卡片预览编辑 |
| 复习 | 全屏专注模式（`Esc` 退出），或右栏内嵌 |
| 成长 | 单栏居中 720px，日历 + 统计 |
| 设置 | 单栏 720px，分组卡片 |
| 四象限 | 看板四列（横向），保留筛选与勾选 |

**明确不做的**：沉浸式头图、头图视差、滚动吸附、底部 Bottom Sheet、悬浮胶囊 TabBar、下拉刷新、长按弹菜单（改右键）。

### 6.7 交互映射

| 移动端 | 桌面端 |
|---|---|
| 刷卡评分（右/左/上/下） | 拖拽（pointer）+ 键盘 `1/2/3` |
| 双击揭晓 | 空格 / 回车 |
| 长按 ⋯ | 右键菜单 / hover 出现 ⋯ |
| 长按拖拽排序 | pointer 拖拽，保留 FLIP 让位 190ms、落位 170ms |
| 上滑/下滑切卡 | `↑` / `↓` 或滚轮 |
| 返回键 | `Esc` / `Alt+←` |
| 底部 Tab | 侧栏点击，指示器可简化 |
| 下拉刷新 | 删除 |
| 软键盘避让 | 删除（整段 `onKeyboardHeightChange` 逻辑） |

---

## 7. 页面迁移优先级

| 优先级 | 页面 | 理由 |
|---|---|---|
| **P0** | `quest/index`、`quest/editor`、`review/index` | 覆盖列表、复杂表单、手势/键盘三类最易翻车的场景 |
| **P0** | `skill/index`、`skill/study`、`profile/index` | 核心闭环 + 导入导出 + 主题切换 |
| **P1** | `skill/editor`、`skill/card-edit`、`growth/index` | 内容生产与激励 |
| **P1** | `quest/history`（合并）、`quest/focus` | 可后置但影响沉浸感 |
| **P2** | `skill/preview`、`catalog`、`builtin`、`chapters`、`groups`、`favorites`、`review/pick` | 能合并就合并，避免 18 个路由对 18 个页面 |

建议最终路由数控制在 **8–10 条**，其余用「侧栏树 / 筛选 / 弹窗」承载。

---

## 8. Windows 集成与打包

| 项 | 插件 / 做法 | MVP 是否必须 |
|---|---|---|
| 单实例 | `tauri-plugin-single-instance` | ✅ |
| 窗口状态记忆 | `tauri-plugin-window-state` | ✅ |
| 托盘 | 内置 `tray` | 建议 |
| 开机自启 | `tauri-plugin-autostart` | 可选 |
| 通知 | `tauri-plugin-notification` | ✅ |
| 文件对话框 | `tauri-plugin-dialog` + `plugin-fs` | ✅ |
| 自动更新 | `tauri-plugin-updater` | 分发后再说 |
| 全局快捷键 | `tauri-plugin-global-shortcut` | 可选 |

打包要点：

- 安装包：NSIS（`.exe`）+ MSI，目标体积 **8–20MB**。
- WebView2：Win11 自带；Win10 用 `webviewInstallMode: downloadBootstrapper`，否则白屏。
- 最低系统：Win10 21H2+。
- 代码签名：无证书会触发 SmartScreen「未知发布者」，内测可接受。
- 便携版：数据放 exe 同级 `data/`，注意不要写入 Program Files（无权限）。

---

## 9. 分阶段计划

| 阶段 | 时长 | 产出 | 验收 |
|---|---|---|---|
| S0 抽包 | 2 天 | `packages/core` 成型，mobile 改引用 | `vitest` 164 用例全绿 |
| S1 桌面骨架 | 2 天 | Vite + router + Pinia + Tauri，侧栏 + 空页面 | `pnpm tauri dev` 可启动 |
| S2 数据库 | 2 天 | Rust 驱动 + 契约测试 + 首次建库到 v19 | 契约测试通过，重启数据仍在 |
| S3 数据迁移 | 1 天 | 导入手机备份 | 任务/卡片/XP/等级/连续天数逐项核对一致 |
| S4 P0 页面 | 5 天 | 讨伐列表 + 详情 + 编辑 + 复习 | 核心闭环可日常使用 |
| S5 其余页面 | 5 天 | 技能 / 成长 / 设置 / 看板 | 8–10 条路由全通 |
| S6 Windows 集成 | 3 天 | 托盘、通知、单实例、文件对话框 | 关窗提醒可用 |
| S7 打包验收 | 2 天 | NSIS 安装包 + 便携版 | Win10/11 各一台机器安装验证 |

**总工期约 4 周（单人）**。S0–S3 是硬门槛，跑不通就不要继续铺页面。

---

## 10. 风险与对策

| 风险 | 影响 | 对策 |
|---|---|---|
| 两端业务逻辑漂移 | 数据对不上 | core 包 + ESLint 禁 import + 双端跑同一套 164 用例 |
| 事务跨 invoke 漂移 | 数据损坏 | 单连接 + Mutex；禁用连接池；契约测试覆盖事务回滚 |
| `PRAGMA journal_mode` 用错 API | 启动报错 | 用 `pragma_update`；不要走 `execute` |
| WebView2 缺失 | 白屏 | bootstrapper + 启动检测提示 |
| 高 DPI 像素字体发虚 | 观感差 | 检测 DPR 提示；或提供矢量主题 |
| 托盘后定时器降频 | 提醒不准 | 提醒逻辑下沉 Rust 或恢复窗口时补发 |
| 中文 IME 候选框遮挡 | 输入体验差 | 避免自绘输入框；用原生 `<input>`/`<textarea>` |
| 文件路径含中文/空格 | 图片加载失败 | 内部一律 ULID 文件名 + 相对路径 |
| 软键盘旧代码残留 | 窗口高度算错 | 删除 `onKeyboardHeightChange` 与内联 `height/min-height` 覆盖 |
| 移动端回归 | 改 core 弄坏 App | core 改动必须先跑绿测试再合入；mobile 只改 import 路径 |

---

## 11. 附录

### A. 关键文件索引

| 源路径 | 作用 | 桌面处置 |
|---|---|---|
| `src/data/driver.ts` | 驱动接口 | 原样 |
| `src/data/sqlite/appDatabase.ts` | 串行事务门面 | 原样 |
| `src/data/sqlite/migrate.ts` | v1→v19 迁移 | 原样 |
| `src/data/sqlite/schema.ts` | 建表 SQL | 原样 |
| `src/data/transfer/exportImport.ts` | 备份格式 | 原样 + 替换文件 IO |
| `src/platform/db.ts` | 驱动选择 | 换 `createTauriDriver` |
| `src/platform/db-h5.ts` | sql.js 驱动 | 可作参数转换参考 |
| `src/platform/backup.ts` | 文件选择/保存 | 重写为 dialog + fs |
| `src/platform/reminder.ts` | 原生提醒 | 重写 |
| `src/platform/image.ts` | 图片预览 | 重写 |
| `src/platform/warmPages.ts` | 启动图/预热 | 删除 |
| `src/stores/theme.ts` | 主题切换 | 删 tabBar/状态栏分支 |
| `src/styles/theme.css` | 156 个主题变量 | 直搬 |
| `src/components/pixel/*` | 像素控件 | 改标签后直搬 |
| `tests/helpers/nodeDriver.ts` | Node SQLite 驱动 | 契约测试参考实现 |

### B. 主题变量分组

`fs` · `cal` · `nav` · `accent` · `danger` · `on` · `add` · `ease` · `bevel` · `btn` · `dur` · `stroke` · `warn`

> 共 156 处声明、88 个唯一变量名；`paper` 与 `adaptly` 各覆盖一遍，所以声明数大于唯一名数。

### C. 数据表（12）

`meta` · `task` · `task_completion` · `deck` · `card` · `memory_state` · `review` · `daily_stat` · `action_event` · `outbox` · `server_change` · `sync_state`

### D. 从源项目继承的坑（别在新栈上重犯）

1. `PRAGMA journal_mode` 返回结果行，走 `execute` 会报错。
2. App 端没有 `requestAnimationFrame`/`Intl`；桌面有，但别删回退分支。
3. 页面根节点 `min-height: 100vh` 会让内联 `height` 失效（编辑页踩过）。
4. 软键盘 `adjustResize` + `:adjust-position="false"` 那套在桌面必须删除。
5. `overflow: hidden` 在 `html/body` 上会毁掉滚动事件（桌面用 `overflow-x: clip`）。
6. PowerShell 直接读写 UTF-8 中文会乱码，改文件用 Node 或编辑器。
7. 主题选择器必须写 `.theme-x.ld-page .child`，不能写 `.theme-x .ld-page .child`。
8. 拖拽时不要给「飞出」的卡片留半透明残影（App 端已修）。

### E. 命令速查

```bash
# 源项目
cd app && npm test && npm run typecheck && npm run build:h5

# 新项目（规划）
pnpm -w test                 # core 164 用例
pnpm --filter desktop dev    # Vite
pnpm --filter desktop tauri dev
pnpm --filter desktop tauri build
cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml
```

---

> 维护约定：本文档随迁移推进更新；每次改动 core 的对外契约（`SqlDriver`、`ExportBundle`、schema 版本）都必须同步到本文第 4 节。
