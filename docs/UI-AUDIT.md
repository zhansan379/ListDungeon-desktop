# UI 规范审计 · 2026-12-02（12-03 更新）

对照 [ibelick/ui-skills](https://github.com/ibelick/ui-skills) 的 `baseline-ui` + `fixing-accessibility`，
按 ListDungeon 的技术栈改写成项目内 skill：`.opencode/skills/baseline-ui/SKILL.md`。

- 截图：`shots/pages/1320-*.png`、`shots/pages/1040-*.png`（6 条路由 × 默认/最小窗口，补丁后重截）
- 对比度对比页：`shots/compare/index.html`（4× 滑块擦除 + 3–5× 局部放大 + 色块/对比度数据）
- 视口：1320×860（tauri 默认）、1040×680（tauri 最小）
- 主题：像素纸卷（默认）；`/settings` 可切晴空，本次未逐页跑第二主题
- 基线：`npm run check` 全绿（core 边界 + typecheck + 218 tests）

## 结论速览

| 页面 | 可访问名称 | 键盘可达 | 焦点/弹窗 | 对比度 | 点击目标 | 动效 | 布局 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 冒险任务 `/quests` | 通过 | 通过 | 通过 | 通过 | 通过 | 通过 | 通过 |
| 技能书 `/skills` | 通过 | 通过 | 通过 | 通过 | 通过 | 通过 | 通过 |
| 闪卡训练 `/review` | 通过 | 通过 | 通过 | 通过 | 通过 | 通过 | 通过 |
| 成长 `/growth` | 通过 | 通过 | 通过 | 通过 | 通过（年历为 10px 数据格） | 通过 | 通过 |
| 设置 `/settings` | 通过 | 通过 | 通过 | 通过 | — | 通过 | 通过 |
| 专注 `/focus` | 通过 | 通过 | 通过 | 通过（实景底需实测） | 通过 | 通过 | 通过 |

其余硬性项：无渐变/紫色渐变/发光依赖；无 `h-screen`；`prefers-reduced-motion` 有全局降级；
无无名按钮；无缺失 `alt` 的图片；6 页标题层级为 H1→H2，唯一例外是 `/focus` 没有标题元素。

## 已修复

| # | 问题 | 证据 | 处理 |
| --- | --- | --- | --- |
| 1 | 弹窗键盘不可用 | `PixelModal` 无 `role`/`Esc`/焦点管理；`ConfirmDialog` 有 `role` 但焦点留在背景 | 新增 `src/composables/useDialogFocus.ts`：打开记来源、焦点入框、Tab 循环、Esc 关闭、关闭归还；`PixelModal`/`ConfirmDialog` 接入，关闭按钮改原生 `button` + `aria-label="关闭"` |
| 2 | 任务行不可键盘激活 | `.task-row` 是 `role="button" tabindex="0"`，无 Enter/Space 处理；勾选框是不可聚焦的 `span` | 勾选框改 `button[role=checkbox]` + `aria-checked`；正文区独立为 `role="button"`，Enter/Space 选中；焦点环画在整张卡片上 |
| 3 | 设置页可点击行不可键盘操作 | `div.setting-row @click` × 3 | 改原生 `button`；四象限行加 `role="switch"` + `aria-checked`；静态行保持 `div` |
| 4 | 子任务勾选不可键盘操作 | `QuestDetail` 的 `span.check @click` | 改 `button[role=checkbox]`，补 `aria-label`；步骤输入补 `aria-label` |
| 5 | 全局只有 PixelButton 有焦点环 | 其余控件依赖浏览器默认 `outline: auto 0.67px`，深绿底上几乎不可见 | `shared.css` 统一 `:focus-visible`：2px `--ld-ink` + 2px offset；`/focus` 实景页改白色 |
| 6 | Space 与按钮原生激活重复触发 | 焦点在评分/暂停按钮上按 Space，会同时触发按钮 click 与页面级快捷键 | 页面级 Space/Enter 快捷键忽略 `button/a/input/select/textarea/contenteditable` 目标 |
| 7 | 进度条动布局属性 | `transition: width`（Review / Focus） | 改 `transform: scaleX()`，布局不重排 |
| 8 | 图标按钮缺名称 | 任务行 `⋯` 只有 `title` | 补 `aria-label="更多操作"`；弹窗关闭按钮同上 |
| 9 | 活跃日历不可键盘操作 | 63 个 `div.cal-cell` 只有 `@click` | 容器 `role="grid"`、周 `role="row"`、格子 `role="gridcell"`，单点 roving tabindex + ↑↓←→ 移动 + Enter/Space 选中；3 个月视图格子 20px，年视图自动切到 10px + 2px 间距以容纳 12 个月 |
| 10 | 学习节奏柱状图不可键盘操作 | 28 个 `div.study-bar-cell` 只有 `@click` | `role="group"` + roving tabindex + ←→/Home/End + Enter/Space；每根柱有 `aria-label` |
| 11 | 点击目标小于 24×24 | `filter-chip`/`tool-btn`/`mini-btn` 17px、`focus-back` 19px、勾选框 20px | 可点击 chip/工具按钮 `min-height: 24px`；勾选框用 `::after` 外扩 2px；分组 `⋯` 24×24 且 `:focus-within` 显示 |
| 12 | 状态变化不播报 | 无 `aria-live`；加载/错误只有视觉文本 | toast 加 `role="status" aria-live="polite"`；5 处错误区 `role="alert"`；5 处加载态 `role="status"` |
| 13 | 对比度系统性不足 | 主按钮 4.05、危险按钮 3.72、次级灰 3.58、闪卡提示 2.00、警告/危险 chip 3.51/3.92 | 压暗令牌一档，复测 6 页 0 处有效失败（见下） |
| 14 | 说明文字过小 | 大量 10px 标签即使到 4.8:1 仍然难读 | `--ld-fs-micro: 10px → 11px`、`--ld-fs-note: 11px → 12px`；1040×680 复检无溢出 |

改动文件：`src/composables/useDialogFocus.ts`（新增）、`PixelModal.vue`、`ConfirmDialog.vue`、
`PixelButton.vue`、`QuestTaskRow.vue`、`QuestDetail.vue`、`SettingsPage.vue`、
`ReviewPage.vue`、`FocusPage.vue`、`SkillPage.vue`、`QuestPage.vue`、`GrowthPage.vue`、
`ActivityCalendar.vue`、`StudyChart.vue`、`LdToast.vue`、`shared.css`、`desktop.css`、`theme.css`。

## 对比度与字号补丁（已应用）

统一按 WCAG AA（正文 4.5:1）测量，问题集中在令牌层，不是某一页：

| 用法 | 补丁前 | 补丁后 | 实测 |
| --- | --- | --- | --- |
| 主按钮 | `#6b7f63` | `#5f7355` | 4.05 → **4.82** |
| 危险按钮 | `#b96a5b` | `#a85a4c` | 3.72 → **4.64** |
| 次级文字 `--ld-muted` | `#8a8175` | `#6e6557` | 3.58 → **5.05** |
| 正文灰 `--ld-text-soft` | `#6f6a60` | `#655f55` | 4.40 → **5.18** |
| 更淡提示 `--ld-faint` | `#b9b0a2` | `#8a8175` | 2.00 → 3.58（仅用于非文本图标；闪卡提示改用 `--ld-muted`） |
| 警告 chip | `#a8703a` | `#8d5a29` | 3.51 → **4.87** |
| 危险 chip | `#a65d4e` | `#964e40` | 3.92 → **4.86** |

```css
--ld-accent: #5f7355;
--ld-accent-dark: #55694c;
--ld-accent-deep: #475a40;
--ld-nav-active-bg: #5f7355;
--ld-danger: #a85a4c;
--ld-danger-strong: #96483c;
--ld-danger-text: #964e40;
--ld-muted: #6e6557;
--ld-text-soft: #655f55;
--ld-faint: #8a8175;
--ld-warn-deep: #8d5a29;
--ld-fs-micro: 11px;
--ld-fs-note: 12px;
```

配套：`ReviewPage .card-hint` 的颜色从 `--ld-faint` 改为 `--ld-muted`；
`PixelModal` 关闭按钮、图表等复用令牌的组件自动跟随。

复测：1320 下逐页扫描文本对比度，6 页 0 处有效失败（唯一噪声是导航项切换过渡期间的颜色采样，
不是稳定状态）；1040×680 下 6 页无横向溢出。

## 仍待处理

- `/focus` 没有标题元素（大标题是 `div`）—— **2026-12-04 已改为 `h1`**。
- `z-index` 未令牌化：`1 / 20 / 60 / 70 / 100 / 200 / 500 / 600`，建议收进 `--ld-z-*`。
- 详情里的标签输入、子任务草稿只有 placeholder —— **2026-12-04 已补 `aria-label` / `:aria-label`**。
- `/focus` 的 `.focus-bg` 用 `scale(1.04)` 溢出 22px，被 `overflow: hidden` 裁掉；不影响操作，
  但构图左右各少 11px，可改 `scale(1.02)`。

## 与 skill 的偏差记录

- 原版要求 `text-balance` / `text-pretty`，本项目**明确禁止**（用户偏好贪心折行），已在 skill 的“项目例外”写明。
- 原版按 Tailwind/React 给规则；这里映射到 `--ld-*` 令牌、原生元素和既有 `Pixel*` 组件。
- 原版“不新增动效”保留；额外加了一条本项目要求：新动效先出截图/GIF 确认。
- 字号：本项目说明文字最小 11px，不再使用 10px。

## 2026-12-04 · Vercel Web Interface Guidelines 复审

新增 `web-interface-guidelines` skill（来源 `vercel-labs/web-interface-guidelines`，MIT），
按它的 MUST / SHOULD 逐页复审，并补齐以下项：

| # | 问题 | 处理 |
| --- | --- | --- |
| 1 | 侧栏导航与技能页头部用 `button` + `router.push` | 侧栏改 `RouterLink`；`PixelButton` 增加 `to`，渲染为 `RouterLink`；保留 `aria-current` |
| 2 | 晴空主题 `--ld-muted` 3.47:1、`--ld-faint` 2.13:1 | `--ld-muted: #5f6390`（5.35:1）、`--ld-faint: #6b6f98`（4.52:1）；纸卷 `--ld-faint` 提到 `#736b5e`（4.63:1） |
| 3 | 搜索/快速添加/悬浮窗输入只有 placeholder | 补 `aria-label`；搜索框改 `type="search"` + `autocomplete="off"` |
| 4 | 页面标题固定为 ListDungeon | 路由 `meta.title` + `afterEach` 写 `document.title` |
| 5 | 弹窗背景可被滚轮带走 | `PixelModal` / 悬浮窗遮罩加 `overflow-y:auto` + `overscroll-behavior:contain` |
| 6 | 悬浮窗弹窗无焦点管理 | `WidgetDialog` 接入 `useDialogFocus`（Esc、Tab 循环、归还焦点） |
| 7 | `prefers-reduced-motion` 只覆盖 3 个选择器 | `shared.css` 加全局 transition/animation 降级，覆盖侧栏、分段底块与悬浮窗 |
| 8 | 任务页页签/视图刷新即丢 | `?tab=` / `?view=` 同步进 URL，路由加 `scrollBehavior` |
| 9 | 单位空格不一致（`3天后` / `3 天后`） | `studyChart.ts` 统一为「数字 + 空格 + 单位」，同步测试 |
| 10 | 图表红绿配色 | 新增 `--ld-chart-1..7`（Okabe-Ito 色盲友好），专注环形图改用 |
| 11 | 输入焦点只靠 1px 边框 + 荧光光晕 | 文本输入/`PixelInput`/`SelectMenu` 补 2px `--ld-ink` 聚焦环；`--ld-focus-halo` 取代 `accent-soft` |
| 12 | 晴空 `accent-soft` 同时当 hover 与选中 | 新增 `--ld-hover`，导航/勾选框/标签页/菜单等 hover 改用；荧光绿只留给选中态 |

保留例外（已写入 skill）：

- 侧栏折叠、分段底块、悬浮窗分类栏仍过渡 `width` / `flex-basis` / `gap` / `padding`（需要真实重排，
  reduced-motion 下为瞬时）。
- 任务/卡片列表不引入虚拟化（拖拽排序需要真实 DOM 测量）。


## 2026-12-05 · 栅格与间距令牌

审计发现的问题不是个别页面，而是缺一套共享栅格：

| # | 问题 | 处理 |
| --- | --- | --- |
| 1 | `theme.css` 有字号阶梯，没有间距令牌；999 条间距声明全是字面量，32 种档位 | 新增 `--ld-space-2…96`（2px 阶梯），54 个文件、671 处换成令牌 |
| 2 | 页头与内容各写一套宽度：`page-header` 通栏贴左，`page-inner` 居中 780/1180/1280 | 新增 `--ld-page-max` + `--ld-page-gutter`；页头用 `padding-inline: max(gutter, (100% - page-max)/2 + gutter)` 自动对齐 |
| 3 | 复习页标题 x=216、内容 x=228（1320 宽下差约 146px） | `ReviewPage` 设 `--ld-page-max: 820px`，stage 走同一公式；两档窗口实测对齐 |
| 4 | 页头有三套实现（标准 / 成长页自绘 / 设置页没有） | 成长页删掉 `.growth-header-inner` 包装，设置页改用 `--ld-page-max: 1180px` |
| 5 | 页头高度 40 / 54.7 / 50.7 三种 | `.page-header-main` 统一 `min-height: 32px`，页头固定 54（窄）/58（宽） |
| 6 | 任务列表内边距 14px，与页头 20/28 错位 | 列表工具栏 / 标签栏 / 滚动区 / 快速添加改用 `--ld-page-gutter` |

守门：`npm run check:spacing` 要求 ≥8px 的 `padding|margin|gap|inset` 使用 `--ld-space-*`
（<8px 的光学补偿除外），已并入 `npm run check`。

验收（1320×860 / 1040×680，`/quests` `/review` `/growth` `/settings`）：

- 1320：页头标题 x=244，内容 x=244；复习页 386/386
- 1040：页头标题 x=216，内容 x=216；复习页 228/228
- 间距声明 881 条全部走令牌；`check` 全绿（286 tests）
