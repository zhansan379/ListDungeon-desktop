<p align="center">
  <strong>ListDungeon · Windows 桌面版</strong>
</p>

<h3 align="center">待办即冒险任务，闪卡即技能</h3>

<p align="center">
  本地优先的待办与间隔重复桌面应用 · Tauri 2 / Vue 3 / TypeScript
  <br />
  简体中文 · <a href="README.en.md">English</a>
</p>

## 界面

| 冒险任务 | 四象限 | 任务日历 |
| :---: | :---: | :---: |
| <img src="docs/screenshots/zh/quest-home.png" width="420" alt="冒险任务" /> | <img src="docs/screenshots/zh/quadrant.png" width="420" alt="四象限" /> | <img src="docs/screenshots/zh/calendar.png" width="420" alt="任务日历" /> |
| **技能书** | **复习** | **成长** |
| <img src="docs/screenshots/zh/skill-library.png" width="420" alt="技能书" /> | <img src="docs/screenshots/zh/review-answer.png" width="420" alt="复习" /> | <img src="docs/screenshots/zh/growth.png" width="420" alt="成长" /> |
| **专注** | **便签看板** | **便签画布** |
| <img src="docs/screenshots/zh/focus.png" width="420" alt="专注" /> | <img src="docs/screenshots/zh/notes-board.png" width="420" alt="便签看板" /> | <img src="docs/screenshots/zh/notes-canvas.png" width="420" alt="便签画布" /> |

> 截图来自桌面端浏览器预览（1320×860），使用冒险模式与中文 Mock 数据；英文界面见 [English README](README.en.md)。

## 演示

| 任务：添加、完成与视图切换 | 复习：揭晓、评分与下一张 | 桌面组件：待办与专注 |
| :---: | :---: | :---: |
| <img src="docs/screenshots/zh/quests.gif" width="400" alt="任务演示" /> | <img src="docs/screenshots/zh/review.gif" width="400" alt="复习演示" /> | <img src="docs/screenshots/zh/widget.gif" width="250" alt="桌面组件演示" /> |

> GIF 可用 `npm run docs:gifs` 重新生成（先运行 `npm run dev -- --port 1421 --strictPort`）。

## 下载

Windows 10 / 11 x64：[下载最新安装包](https://github.com/zhansan379/ListDungeon-desktop/releases/latest)（`ListDungeon_<版本>_x64-setup.exe`）。安装后可在「设置 → 系统 → 软件更新」里检查更新，默认使用 GitHub Release 的更新源。

## 功能

**任务**

一条任务就是一次冒险。支持 10 / 20 / 40 XP 三档难度、开始日期与截止日期分离、提醒、重复规则、子任务、备注和带颜色的标签。任务行可直接完成、撤销、拖动排序，右键打开快捷菜单；搜索框右侧可按日期升序 / 降序排列。底部快速添加、详情面板内联编辑标题 / 备注 / 难度 / 标签 / 子任务，详情栏宽度可拖动调整。重复任务以下次开始日为锚点，未开始的任务留在「未来」页签。

**四象限**

按艾森豪威尔矩阵把任务分成「重要且紧急 / 重要不紧急 / 不重要但紧急 / 不重要不紧急」。支持拖拽换象限、在象限内直接新建、右键移动、把未分类任务批量移入；任务行用对应象限的浅色底显示归属。四象限只是整理维度，不参与 XP、统计或复习调度，也可在待办悬浮窗和任务切换器里作为筛选条件。

**任务日历与已完成档案**

月历按截止日查看待办（没有截止日时回落到开始日），已完成任务按完成日落格；重复任务按期次开始日投影到截止日为止，单次任务跨日时画成一条连续色块。任务色在创建时随机分配，日历里用底色区分（与四象限无关）；重复任务带「重复」标识。支持列表 / 日历 / 四象限三种视图，点任务条选中该日并在右侧展开详情。已完成档案同样提供列表与日历，按月回看完成记录。

**标签**

标签是独立定义（名称 + 颜色），不只是任务上的字符串。设置页的「标签」面板可以新建空标签、改名（改成已有标签会自动合并）、修改颜色、删除（同时从所有任务上移除）；任务行、详情、筛选栏、待办悬浮窗和任务切换器都会显示对应色点。首次读取旧数据时会自动补登记历史标签。

**技能与闪卡**

技能系、分组、章节、收藏夹和学习卡池。技能页是两级导航：技能系折叠面板 + 卡片列表 / 思维导图；列表内嵌卡池，可多选卡片或章节、查看复习倒计时饼图、顺选补位或随机加入、批量移入移出。内置小林coding 23 个技能系、1657 张卡片，支持按章节添加、副本与内容更新。收藏与内置题库保留独立入口。

**复习**

FSRS-6 调度，保留 MVP 间隔降级；可在设置里切换「按钮评分 / 手势滑卡」。空格或 Enter 揭晓答案，`1 / 2 / 3` 评分，`S` 跳过，`Esc` 返回；可标记熟识、移出学习或挑选新卡。每日新学与复习上限自动计算，到期多时新卡自动让路。

**专注**

25 / 35 / 45 分钟或自定义倒计时，也支持正向计时。超过计划时间进入心流，结束时按实际专注时长折算休息；支持环境音乐、桌面专注组件、休息、再来一轮和完成任务。换任务时按任务分段写入记录，中途暂停不会丢失时长。

**便签**

可选功能，在设置中开启。分组看板之外，点分组标题可进入自由画布：便签保持原尺寸、可拖动摆放、右键置顶 / 置底、双击编辑，支持滚轮 / 按钮缩放；正文支持粗体 / 斜体 / 下划线 / 删除线、三档字号、插入时间、图片上传与粘贴、画布绘图（画笔、直线、矩形、椭圆、箭头、文字、圈选、橡皮）。也可切回横排车道整理分组。除主窗口便签页外，还提供独立桌面便签小窗，专注页顶部可直接「记一笔」。

**成长**

任务、复习和专注共用一套经验与等级。成长页展示等级与活跃统计、366 天活跃日历、学习节奏与 7 天预测、个人遗忘曲线、专注统计（今天 / 本周 / 本月 / 自定义、总专注 / 延长 / 休息、任务环形图、24 小时峰值）、经验来源和掌握分布。普通模式会隐藏等级与经验，但数据照常记录。

## 桌面组件

主窗口之外有四个随取随用的桌面窗口，它们和主窗口共用同一份 SQLite 数据；主窗口改动后会通过广播事件即时同步到悬浮窗与切换器。

### 待办悬浮窗 · `Ctrl+Alt+W`

- 360×560 的透明无边框置顶小窗，位置记忆在本地。
- 左侧标签栏就是筛选：任务会出现在每个匹配的标签下，「全部」去重显示，没有标签的任务单列在「无标签」。
- 开启四象限筛选后，分类栏会额外出现 Q1–Q4 与「未分类」；在某个分类下新建任务会自动归入该分类。
- 行内回车添加待办、点击圆圈完成；右键可完成、打开页面、删除或修改背景色（颜色按任务保存在本机）。
- 齿轮设置：背景透明度、分类栏自动隐藏、显示子任务、四象限筛选、环形倒计时、专注页自动隐藏按钮、默认专注时长。
- 图钉切换置顶；顶部闹钟按钮切到专注组件；完成 / 新建会同步回主窗口。

### 专注组件

- 从待办悬浮窗顶部闹钟进入，或在专注页点「桌面组件」。
- 默认只保留任务名和倒计时，鼠标悬停才显示按钮；可在悬浮窗设置里改为常显。
- 空格暂停 / 继续，`T` 换任务，`C` 完成任务，`B` 开始 / 结束休息，`F` 结束本轮，`Esc` 回到待办列表。
- 全局 `Ctrl+Alt+P` 暂停 / 继续，`Ctrl+Alt+Shift+P` 结束当前专注。
- 高度随内容自适应（约 230 / 420），环形倒计时可关；休息结束后会提示回到专注。

### 任务切换器 · `Ctrl+Alt+T`

全屏搜索 + 分类栏 + 子步骤，像系统切换器一样用键盘完成任务切换。

- `↑` / `↓` 选择任务，`←` / `→` 或 `1–9` 切换分类，`Enter` 切换到这个任务。
- 开启四象限后，`Alt+1–4` 跳到对应象限，`Alt+5` 未分类，`Alt+0` 全部。
- `F2` 重命名，`Ctrl+Enter` 完成任务，`Ctrl+Shift+Enter` 完成下一个子步骤，`Ctrl+N` 新建任务，`Ctrl+Shift+N` 新建子步骤。
- `Ctrl+Tab` 在任务 / 便签之间切换；便签模式下 `Ctrl+N` 新建便签，`Enter` 打开桌面便签，`Shift+Enter` 回主窗口编辑。
- `Esc` 关闭切换器。选中任务后按 Enter 开始专注，会自动弹出桌面专注组件。

### 桌面便签

从便签切换器打开的独立小窗，可置顶；专注页的「记一笔」也会直接写入便签。便签和分组与主窗口共用同一份数据。

## 快捷键

### 全局

| 快捷键 | 作用 |
| --- | --- |
| `Ctrl+Alt+L` | 显示 / 隐藏主窗口 |
| `Ctrl+Alt+W` | 显示 / 隐藏待办悬浮窗 |
| `Ctrl+Alt+T` | 打开全屏任务切换器 |
| `Ctrl+Alt+N` | 打开全屏便签切换器 |
| `Ctrl+Alt+P` | 暂停 / 继续当前专注 |
| `Ctrl+Alt+Shift+P` | 结束当前专注 |

> 可在设置 → 系统里查看注册状态；注册失败的行会标红，点一下那行的组合键就能改绑到别的按键，或点「恢复默认」。

### 应用内

| 场景 | 快捷键 | 作用 |
| --- | --- | --- |
| 复习 | `Space` / `Enter` | 揭晓答案 |
| 复习 | `1` / `2` / `3` | 忘记 / 模糊 / 认识 |
| 复习 | `S` | 跳过当前卡 |
| 复习 | `Esc` | 返回任务页 |
| 专注页 | `Space` | 暂停 / 继续 |
| 专注页 | `Esc` | 返回上一页（计时继续） |
| 专注组件 | `Space` | 暂停 / 继续 |
| 专注组件 | `T` / `C` | 换任务 / 完成任务 |
| 专注组件 | `B` / `F` | 开始或结束休息 / 结束本轮 |
| 专注组件 | `Esc` | 回到待办列表 |
| 便签编辑 | `Ctrl+B` / `Ctrl+I` / `Ctrl+U` | 粗体 / 斜体 / 下划线 |
| 便签编辑 | `Ctrl+Shift+X` | 删除线 |
| 便签编辑 | `Ctrl+Shift+1` / `2` / `3` | 小号 / 中号 / 大号字 |
| 便签编辑 | `Ctrl+Alt+D` | 插入当前时间 |
| 切换器 | `↑` / `↓` | 选择任务或便签 |
| 切换器 | `←` / `→` 或 `1–9` | 切换分类 |
| 切换器 | `Alt+1–4` / `Alt+5` / `Alt+0` | 象限 / 未分类 / 全部 |
| 切换器 | `Enter` / `F2` | 切换任务 / 重命名 |
| 切换器 | `Ctrl+Enter` / `Ctrl+Shift+Enter` | 完成 / 完成下一子步骤 |
| 切换器 | `Ctrl+N` / `Ctrl+Shift+N` | 新建任务 / 新建子步骤 |
| 切换器 | `Ctrl+Tab` | 任务 ↔ 便签 |
| 切换器 | `Esc` | 关闭 |

## 外观与个性化

简体中文 / English 即时切换，不改变任务与卡片内容；提供「像素纸卷 / 现代晴空」两套主题，以及「普通 / 冒险」两套文案。默认普通模式 + 跟随系统语言；冒险模式恢复冒险任务、技能系、闪卡、心流等说法，并显示经验与等级。

设置 → 外观可以换背景图片、调背景透明度，并分别设置工作音乐和休息音乐（试听、恢复默认）。侧边栏可收缩为图标栏，任务页与技能页的详情栏可以拖动分隔线调整宽度，偏好按设备保存在本地。

## 本地优先与数据

Windows 端使用原生 SQLite（WAL），写入采用事件溯源，删除使用 tombstone，撤销通过补偿事件完成；支持 JSON 备份导出与合并导入，也可以通过 WebDAV（如坚果云）一键同步。开发环境使用独立的 mock 库，不会污染正式数据。

### 云同步（WebDAV）

设置 → 数据 → 云同步 可以填 WebDAV 地址（坚果云默认 `https://dav.jianguoyun.com/dav`）、账号与应用密码，点「立即同步」即可把两台设备的数据合并。

- 远端布局：`listdungeon-devices.json` 设备登记表 + 每台设备一个 `listdungeon-<设备 id>.manifest.json` / `.snapshot.json` / `.changes-<序号>.json`
- 增量：只上传 outbox 里尚未同步的改动；每 50 条变更或 2 MB 压缩一次快照，其它设备只拉 cursor 之后的 change
- 兼容：首次同步会先导入旧版的 `ListDungeon/listdungeon-sync.json`
- 加密：填写加密口令后，远端文件使用 PBKDF2 + AES-GCM 加密；口令不落盘
- 范围：任务、标签、技能、复习、便签、专注记录；主题、悬浮窗等界面设置仍按设备保存
- 合并规则：实体按 `updated_at + updated_by` 取新，复习与事件求并集，重复同步不会重复发经验

详见 [云同步说明](docs/SYNC.md)。

## AI 数据接口

默认关闭。开启后，Rust 侧用 `tiny_http` 在 `127.0.0.1` 上提供只对本机开放的 HTTP 接口，请求经事件转发到主窗口，复用界面同一套数据命令，因此完成任务会正常发经验、派生重复任务，写后立即刷新界面与悬浮窗。

- 设置 → AI 接口：开关、端口（默认 `46321`）、Token 重置 / 复制、一键复制自包含提示词。
- 认证：每个请求都要带 `Authorization: Bearer <Token>`；Token 存在本地 `meta` 表，不参与导出和云同步。
- 范围：任务、标签、便签、技能卡、成长统计；`GET /api/v1/openapi` 返回完整端点清单。
- 适合能在本机执行命令的 AI 助手；纯网页聊天窗口无法访问 `127.0.0.1`。
- 配套 skill：`.opencode/skills/listdungeon-data-api`，命令行脚本 `scripts/ld-api.mjs`。

详见 [本地 AI 数据接口](docs/AI-API.md)。

## 快速开始

需要 Node.js 24+、Rust stable（`x86_64-pc-windows-msvc`）和 Visual Studio Build Tools 的「使用 C++ 的桌面开发」工作负载。

```bash
npm install

# 浏览器预览（sql.js + IndexedDB）
npm run dev

# Tauri 原生窗口（真实 SQLite）
npm run tauri:dev

# 质量门禁
npm run check

# 打包 NSIS 安装包
npm run tauri:build -- --bundles nsis

# 重新生成 README 截图 / GIF（先启动 1421 端口预览）
npm run docs:shots
npm run docs:gifs
```

`npm run check` 会依次执行 core 边界、字体令牌、间距令牌、Prettier、`vue-tsc`、ESLint 和全部测试。

## 数据位置

| 环境 | 路径 |
| --- | --- |
| 正式 | `%APPDATA%\com.listdungeon.desktop\listdungeon.db` |
| 开发 | `%APPDATA%\com.listdungeon.desktop\listdungeon-mock.db` |

不要直接拷贝 `.db` 文件；跨设备请使用设置 → 数据 → 导出 / 导入。

## 技术栈

| 层 | 实现 |
| --- | --- |
| 界面 | Vue 3 + Vite + vue-router + Pinia |
| 桌面壳 | Tauri 2 |
| 数据库 | 原生 SQLite（Rust `rusqlite`，按窗口分连接 + WAL） |
| 图表 | ECharts 6（思维导图）+ 自绘 SVG / Canvas 图表 |
| 浏览器预览 | sql.js + IndexedDB |
| 本地接口 | Rust `tiny_http`（仅 127.0.0.1 + Bearer Token） |
| 文案 | `src/i18n`（中 / 英）+ `domain/uiText`（普通 / 冒险） |

## 目录

```text
src/
├─ domain/      # 纯函数：XP、等级、重复、调度、统计、时间、ULID
├─ data/        # schema / 迁移 / 命令 / 查询 / 导入导出 / 内置题库
├─ i18n/        # 中英文案、语言切换、普通 / 冒险模式
├─ platform/    # 平台适配：SQLite / 存储 / 文件 / 通知 / 图片 / 悬浮窗同步
├─ stores/      # Pinia：quest / skill / review / focus / growth / settings
├─ components/  # 像素控件、页面组件、便签画布、任务与技能子组件
├─ pages/       # quests / skills / review / growth / settings / focus / notes
├─ widget/      # 桌面待办悬浮窗 + 专注组件
├─ note-widget/ # 独立桌面便签窗
├─ switcher/    # 全屏任务 / 便签切换器
├─ mock/        # 开发期中英文种子数据
├─ styles/      # 主题变量、共享样式、桌面壳层
├─ ui/          # 显示格式化与选择器选项
└─ utils/       # 卡片格式化、Markdown、筛选、错误信息
src-tauri/      # Rust：SQLite 命令、托盘、快捷键、提醒、AI 接口、更新
docs/           # 截图 / GIF、实施记录与 UI 审计
scripts/        # 构建、检查、截图与 GIF 生成脚本
tests/          # 领域与数据层测试（Node 24 node:sqlite）
```

## 文档

- [文档索引](docs/README.md)
- [实施记录](docs/IMPLEMENTATION.md)
- [UI 审计](docs/UI-AUDIT.md)
- [本地 AI 数据接口](docs/AI-API.md)
- [增量云同步](docs/SYNC.md)
- [发版与在线更新](docs/RELEASE.md)
- [界面截图](docs/screenshots/)

## License

[MIT](LICENSE)
