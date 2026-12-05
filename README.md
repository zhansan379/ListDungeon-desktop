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
| **专注** | **设置** | **任务详情** |
| <img src="docs/screenshots/zh/focus.png" width="420" alt="专注" /> | <img src="docs/screenshots/zh/settings.png" width="420" alt="设置" /> | <img src="docs/screenshots/zh/task-editor.png" width="420" alt="任务详情" /> |

> 截图来自桌面端浏览器预览（1320×860），使用冒险模式与中文 Mock 数据；英文界面见 [English README](README.en.md)。

## 功能

**任务**

一条任务就是一次冒险。支持 10 / 20 / 40 XP 三档难度、开始日期与截止日期分离、提醒、重复规则、子任务、标签与备注。任务行可直接完成、撤销、拖动排序，搜索框右侧可按日期升序 / 降序排列；重复任务以下次开始日为锚点，列表模式下未开始的任务留在「未来」页签，日历模式不再单独分未来。

**四象限**

按艾森豪威尔矩阵把任务分成「重要且紧急 / 重要不紧急 / 不重要但紧急 / 不重要不紧急」。支持拖拽换象限、在象限内直接新建、把未分类任务批量移入；四象限只是整理维度，不参与 XP、统计或复习调度。

**任务日历**

月历按「截止日 ?? 开始日」查看待办，已完成任务按完成日落格；重复任务按期次开始日投影到截止日为止，单次任务跨日时画成一条连续色块。任务色在创建时随机分配，日历里用底色区分（与四象限无关）；重复任务带「重复」标识。支持列表 / 日历 / 四象限三种视图：列表保留「待完成 / 未来 / 已完成」，日历只有「待完成 / 已完成」（待完成合并已开始与未来任务）。点任务条选中该日并在右侧展开详情。

**技能与闪卡**

技能系、分组、章节、收藏夹和学习卡池。技能页是两级导航：技能系树 + 卡片列表 / 思维导图；列表内嵌卡池，可多选卡片或章节、查看复习倒计时饼图、顺选补位或随机加入。内置小林coding 23 个技能系、1657 张卡片，支持按章节添加、副本与内容更新。

**复习**

FSRS-6 调度，保留 MVP 间隔降级。空格揭晓答案，`1 / 2 / 3` 评分，`S` 跳过，`Esc` 返回；可标记熟识、移出学习或挑选新卡。每日新学与复习上限自动计算，到期多时新卡自动让路。

**成长**

任务、复习和专注共用一套经验与等级。成长页展示等级与活跃统计、366 天活跃日历、学习节奏与 7 天预测、个人遗忘曲线、专注统计（今天 / 本周 / 本月 / 自定义）、经验来源和掌握分布。普通模式会隐藏等级与经验，但数据照常记录。

**专注**

25 / 35 / 45 分钟或自定义倒计时，也支持正向计时。超过计划时间进入心流，结束时按实际专注时长折算休息；支持环境音乐、桌面专注组件、休息、再来一轮和完成任务。桌面专注组件可暂停 / 继续 / 换任务，记录按任务分段写入。

**便签**

可选功能，在设置中开启。极简纯文本便签，只保留粗体 / 斜体 / 下划线 / 删除线、图片上传与粘贴、便签配色和分组；按分组整理，最近编辑的在前。除主窗口便签页外，还提供独立桌面便签小窗，专注页顶部可直接「记一笔」，适合在番茄钟中途或结束后记下心得。

**桌面集成**

托盘常驻、关闭到托盘、开机自启、`Ctrl+Alt+L/W/T/P` 全局快捷键、全屏任务切换器、待办悬浮窗、独立桌面便签窗、Rust 后台提醒和 Tauri 自动更新。

**本地优先**

Windows 端使用原生 SQLite（WAL），写入采用事件溯源，删除使用 tombstone，撤销通过补偿事件完成；支持 JSON 备份导出与合并导入，也可以通过 WebDAV（如坚果云）一键同步。开发环境使用独立的 mock 库，不会污染正式数据。

**双语与主题**

简体中文 / English 即时切换，不改变任务与卡片内容；提供「像素纸卷 / 现代晴空」两套主题，以及「普通 / 冒险」两套文案。默认普通模式 + 跟随系统语言；冒险模式恢复冒险任务、技能系、闪卡、心流等说法，并显示经验与等级。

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
```

`npm run check` 会依次执行 core 边界、字体令牌、Prettier、`vue-tsc`、ESLint 和全部测试。

## 数据位置

| 环境 | 路径 |
| --- | --- |
| 正式 | `%APPDATA%\com.listdungeon.desktop\listdungeon.db` |
| 开发 | `%APPDATA%\com.listdungeon.desktop\listdungeon-mock.db` |

不要直接拷贝 `.db` 文件；跨设备请使用设置 → 数据 → 导出 / 导入。

### 云同步（WebDAV）

设置 → 数据 → 云同步 可以填 WebDAV 地址（坚果云默认 `https://dav.jianguoyun.com/dav`）、账号与应用密码，点「立即同步」即可把两台设备的数据合并。

- 远端布局：`listdungeon-devices.json` 设备登记表 + 每台设备一个 `listdungeon-<设备 id>.manifest.json` / `.snapshot.json` / `.changes-<序号>.json`
- 增量：只上传 outbox 里尚未同步的改动；每 50 条变更或 2 MB 压缩一次快照，其它设备只拉 cursor 之后的 change
- 兼容：首次同步会先导入旧版的 `ListDungeon/listdungeon-sync.json`
- 加密：填写加密口令后，远端文件使用 PBKDF2 + AES-GCM 加密；口令不落盘
- 范围：任务、技能、复习、专注记录；主题、悬浮窗等界面设置仍按设备保存
- 合并规则：实体按 `updated_at + updated_by` 取新，复习与事件求并集，重复同步不会重复发经验

## 技术栈

| 层 | 实现 |
| --- | --- |
| 界面 | Vue 3 + Vite + vue-router + Pinia |
| 桌面壳 | Tauri 2 |
| 数据库 | 原生 SQLite（Rust `rusqlite`，按窗口分连接 + WAL） |
| 图表 | ECharts 6（思维导图）+ 自绘 SVG / Canvas 图表 |
| 浏览器预览 | sql.js + IndexedDB |
| 文案 | `src/i18n`（中 / 英）+ `domain/uiText`（普通 / 冒险） |

## 目录

```text
src/
├─ domain/      # 纯函数：XP、等级、重复、调度、统计、时间、ULID
├─ data/        # schema / 迁移 / 命令 / 查询 / 导入导出 / 内置题库
├─ i18n/        # 中英文案、语言切换、普通 / 冒险模式
├─ platform/    # 平台适配：SQLite / 存储 / 文件 / 通知 / 图片
├─ stores/      # Pinia：quest / skill / review / focus / growth / settings
├─ components/  # 像素控件、页面组件
├─ pages/       # quests / skills / review / growth / settings / focus
├─ widget/      # 桌面待办悬浮窗
├─ switcher/    # 全屏任务切换器
├─ mock/        # 开发期中英文种子数据
├─ styles/      # 主题变量、共享样式、桌面壳层
├─ ui/          # 显示格式化与选择器选项
└─ utils/       # 卡片格式化、Markdown、筛选、错误信息
src-tauri/      # Rust：SQLite 命令、托盘、快捷键、提醒、更新
docs/           # 截图、实施记录与 UI 审计
scripts/        # 构建、检查与文档截图脚本
tests/          # 领域与数据层测试（Node 24 node:sqlite）
```

## 文档

- [文档索引](docs/README.md)
- [实施记录](docs/IMPLEMENTATION.md)
- [UI 审计](docs/UI-AUDIT.md)
- [迁移复用开发文档](ListDungeon-Windows-迁移复用开发文档.md)
- [界面截图](docs/screenshots/)

## License

[MIT](LICENSE)
