# ListDungeon · Windows 桌面版

待办即冒险任务，闪卡即技能树。这是 `ListDungeon` 的 Windows 桌面实现：**业务层整体平移，平台层重写，界面按桌面习惯重画**。手机端项目保持不动，两边共享同一套领域规则与数据命令。

## 技术栈

| 层 | 实现 |
|---|---|
| 界面 | Vue 3 + Vite + vue-router + Pinia |
| 桌面壳 | Tauri 2 |
| 数据库 | 原生 SQLite（Rust `rusqlite`，单连接 + Mutex） |
| 图表 | ECharts 6（技能书思维导图，按需注册 Tree / Canvas / Tooltip） |
| 浏览器预览 | sql.js + IndexedDB（仅开发验收） |

## 目录结构

```
src/
├─ domain/      # 纯函数：XP、等级、重复、调度、统计、时间、ULID（原样平移）
├─ data/        # schema / 迁移 / 命令 / 查询 / 导入导出 / 内置题库（原样平移）
├─ utils/       # 卡片格式化、Markdown、筛选、错误信息
├─ mock/        # 开发期种子数据（import.meta.env.DEV 控制）
├─ platform/    # 平台适配：SQLite / 存储 / 文件 / 通知 / 图片
├─ stores/      # Pinia：quest / skill / review / focus / growth / settings ...
├─ components/  # 像素控件与桌面组件
├─ pages/       # 6 个桌面页面
└─ styles/      # 主题变量、共享样式、桌面壳层
src-tauri/      # Rust：SQLite 命令、文件命令、窗口/通知插件
tests/          # 202 个领域与数据层用例（Node 24 node:sqlite 真实 SQL）
```

### 三条边界

1. `src/domain`、`src/data`、`src/utils`、`src/mock` 不依赖任何平台 API；`npm run check:core` 会扫描拦截。
2. 平台差异只在 `src/platform/*`：桌面用 Tauri 驱动，浏览器预览用 sql.js 驱动，两者实现同一个 `SqlDriver`。
3. 页面只做「读 store → 渲染 → 调 command」，业务判断留在 core。

## 环境要求

- Node.js **24+**（测试用内置 `node:sqlite`）
- Rust stable（**x86_64-pc-windows-msvc**）
- Visual Studio Build Tools，勾选「使用 C++ 的桌面开发」
- WebView2（Windows 11 自带；Windows 10 由安装包 bootstrapper 补装）

> Tauri 官方在 Windows 只支持 MSVC 工具链。仅安装 Rust 而没有 C++ Build Tools 时，`node:sqlite` 相关前端测试仍可跑，但 `tauri dev/build` 会链接失败。
>
> 仓库内的 `.cargo/config.toml` 默认把 crates.io 指向 rsproxy 稀疏索引，适合国内网络；不需要时删除该文件即可恢复官方源。

## 开发命令

```bash
npm install

# 纯浏览器预览（sql.js + IndexedDB，适合调 UI）
npm run dev

# Tauri 原生窗口（真实 SQLite）
npm run tauri:dev

# 质量门禁
npm run check:core     # 平台无关扫描
npm run typecheck      # vue-tsc
npm run lint           # ESLint（含 Vue 规则）
npm run format:check   # Prettier 格式检查
npm test               # 212 用例

# 代码风格
npm run format         # Prettier 写入

# 打包（自动使用 src-tauri/.keys/listdungeon.key 签名更新产物）
npm run tauri:build    # NSIS .exe + MSI，产物在 src-tauri/target/release/bundle
```

> `npm run check` 会依次跑 `check:core`、`typecheck`、`lint` 和全部测试。

## 数据位置

| 环境 | 路径 |
|---|---|
| 正式 | `%APPDATA%\com.listdungeon.desktop\listdungeon.db` |
| 开发 | `%APPDATA%\com.listdungeon.desktop\listdungeon-mock.db` |

开发期使用独立 mock 库，不会污染正式数据。关闭 mock：把 `src/mock/config.ts` 的 `MOCK_ENABLED` 置为 `false`，或删除 `src/mock` 与 `src/platform/db.ts` 中的引用。

数据库启用 `journal_mode = WAL`。Rust 侧用 `query_row` 执行这条 PRAGMA：它会返回一行结果，走 `execute` 会报错。

## 从手机迁移

1. 手机端：设置 → 导出备份 → 得到 `listdungeon-backup-*.json`。
2. 桌面端：设置 → 从文件导入。
3. 导入后逐项核对：任务数、卡片数、总 XP、等级、连续天数、到期日。

不要直接拷贝 `.db` 文件。

## 页面与交互

| 路由 | 形态 |
|---|---|
| `/quests` | 三栏：侧栏 / 任务列表 / 详情（标题、备注、日期、重复均内联编辑） |
| `/skills` | 三栏：技能系树 / 卡片列表（列表 / 思维导图：滚轮与按钮缩放、拖拽平移、章节展开收起；列表内直接管理学习卡池）/ 卡片详情与编辑；分组、技能系、章节、卡片均可拖拽排序；学习卡池集成卡片与章节多选框、状态饼图、已选/未选筛选，顺选按章节顺序补位；内置题库为独立页（分类、预览、副本与更新）；卡片详情与编辑预览默认收起答案 |
| `/skills/favorites` | 全宽收藏夹：跨技能系查看、拖拽排序、取消收藏 |
| `/skills/builtin` | 全宽内置题库：搜索、分类、章节预览、添加 / 副本 / 更新 |
| `/review` | 全宽复习：空格揭晓，`1/2/3` 评分，`S` 跳过，`Esc` 返回 |
| `/growth` | 两栏（窄窗口回退单栏）：等级、活跃日历、学习节奏与遗忘曲线、专注统计、经验来源 |
| `/settings` | 三栏：学习计划、任务、标签、励志语句、系统（自启/快捷键/更新）、外观（主题 / 语言 / 普通·冒险模式）、数据 |
| `/focus` | 沉浸计时：空格暂停/继续，`Esc` 返回上一页（计时继续） |

桌面端默认使用「普通模式 + 跟随系统语言」：中文界面显示任务 / 卡组 / 复习，英文系统显示 Tasks / Decks / Review；可在设置 → 外观里切换简体中文 / English 与冒险模式。冒险模式会恢复「冒险任务 / 技能系 / 闪卡 / 心流」等文案并显示经验与等级，数据始终照常记录。

桌面端明确不复刻移动端的滚动叙事：头图视差、吸顶吸附、下拉刷新、Bottom Sheet、悬浮胶囊 TabBar 都不做。长按菜单改为右键菜单。

## 系统集成

- **托盘常驻**：关闭主窗口只隐藏到托盘，托盘菜单可打开/隐藏/退出；左键单击托盘图标切换主窗口。
- **自定义标题栏**：去掉原生边框，顶部显示应用卷轴图标、窗口拖动区和自定义最小化/最大化/关闭按钮；关闭仍进入托盘。
- **Rust 提醒**：后台线程每 20 秒直接查 SQLite，窗口隐藏或 WebView 降频时仍会发系统通知，并向主窗广播提醒事件。
- **开机自启**：设置 → 系统 → 开机自启，使用 `--hidden` 参数后台启动到托盘。
- **全局快捷键**：`Ctrl+Alt+L` 显示/隐藏主窗口，`Ctrl+Alt+W` 显示/隐藏待办悬浮窗，`Ctrl+Alt+T` 打开/关闭全屏任务切换器，`Ctrl+Alt+P` 暂停/继续专注，`Ctrl+Alt+Shift+P` 结束当前专注；注册失败会在设置里提示。
- **全屏任务切换**：`Ctrl+Alt+T` 在任意应用前弹出全屏切换器；左侧是悬浮窗同款标签分类，支持搜索、`↑/↓` 选择、`←/→` 或 `1–9` 切换分类、`Enter` 切换、`Esc` 关闭。有进行中的专注时直接换任务，没有时按悬浮窗默认时长开始。面板内还支持 `Ctrl+Enter` 完成选中任务（有未勾选子步骤时再按一次确认）、`Ctrl+Shift+Enter` 完成下一个子步骤、`Ctrl+N` 新建任务（自动带当前分类标签）、`Ctrl+Shift+N` 新建子步骤、`F2` 重命名；任务/子步骤编辑都在切换器内联完成。
- **桌面专注组件**：悬浮窗专注页提供暂停/继续、换任务、完成任务、休息、结束本轮按钮；空闲时按默认时长一键开始自由专注。空格暂停、`T` 换任务、`C` 完成任务、`B` 休息、`F` 结束本轮、`Esc` 返回任务列表；任务有未勾选子步骤时先确认，未勾选步骤保持原状。主窗口隐藏时全局快捷键仍然可用。任务列表头部始终保留专注入口（运行中显示强调色与倒计时）；任务右键的「开始专注」会改为切换任务或直接回到专注视图。
- **自动更新**：设置 → 系统 → 更新源填写 HTTPS `latest.json` 地址；启动时自动检查，也可手动检查并下载安装。构建会使用本机 `src-tauri/.keys/listdungeon.key` 签名，私钥不入库，请自行备份。

更新清单使用 Tauri v2 格式，`platforms` 至少包含 `windows-x86_64`（或 `windows-x86_64-nsis`），每项提供 `url` 与 `signature`。`npm run tauri:build` 会自动把本机私钥交给 Tauri，生成 `.sig` 更新签名。

## 当前验证状态

已完成端到端验证：

- `npm run check` 全绿：平台无关扫描 + 字体令牌 + Prettier + `vue-tsc` + ESLint + **228 个测试**（Node 24 `node:sqlite` 真实 SQL）。
- `vite build` 生产构建通过（题库大文件已拆成按需加载的 chunk）。
- `cargo check` 与 release 编译通过（Rust 1.100.1 / Tauri 2.13 / rusqlite 0.32 bundled SQLite）。
- `npm run tauri:dev` 原生窗口启动成功；`%APPDATA%\com.listdungeon.desktop\listdungeon-mock.db` 自动创建，直接读取确认：
  - `PRAGMA user_version = 19`（2026-12-02 实测；代码已升至 v20，下次启动自动迁移）
  - 15 张表（当时记录；v20 新增 `focus_break`，共 16 张）
  - mock 数据：20 个任务、36 张卡、70 条复习、144 条事件
- 浏览器预览实测走通：新建任务、完成/撤销、拖拽排序、技能系导入、学习卡池、内置题库、卡片编辑与揭晓、卡片复习评分、专注计时、主题切换。
- Tauri 原生集成实测：系统托盘与关闭到托盘、`Ctrl+Alt+L/W` 全局快捷键、Rust 后台提醒写入通知标记、开机自启开关、更新清单解析与版本检查。
- NSIS 安装包已产出：`src-tauri/target/release/bundle/nsis/ListDungeon_0.1.0_x64-setup.exe`（约 6.24 MiB）；debug 包已验证生成更新签名 `.sig`。

安装包使用正式库 `listdungeon.db`，首次启动为空库；`tauri dev` 使用 `listdungeon-mock.db`，两者互不影响。

### 构建产物

| 产物 | 路径 | 大小 |
|---|---|---|
| NSIS 安装包 | `src-tauri/target/release/bundle/nsis/ListDungeon_0.1.0_x64-setup.exe` | 6.24 MiB |
| 独立可执行文件 | `src-tauri/target/release/listdungeon.exe` | 11.95 MiB |

NSIS SHA256：`1A0DBB4DA3BDBC2922E6EFC85946C9E232D709079BC480A3C6CBF984944E96BC`

> 本次只打了 NSIS。MSI 需要额外下载 WiX 工具链，当前网络下没有完成；需要时执行 `npm run tauri:build -- --bundles msi`。

## 已知边界

- **自动更新**：客户端已接入 Tauri updater，但更新源需要自行部署；未配置时设置页只显示「未配置」，不会静默失败。私钥 `src-tauri/.keys/listdungeon.key` 丢失后无法再签发兼容更新。
- **像素字体**：Windows 125% / 150% 缩放下点阵字体可能插值发虚；可在设置里切到「现代晴空」矢量主题。
- **手势滑卡**：桌面以键盘与按钮为主，`reviewPrefs` 仍保留模式开关，拖拽手势为后续增强。

## 迁移文档

详细的分层依据、复用率与踩坑记录见仓库根目录的 `ListDungeon-Windows-迁移复用开发文档.md`；本次落地的实际结构与偏差见 `docs/IMPLEMENTATION.md`。
