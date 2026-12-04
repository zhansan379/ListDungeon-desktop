---
name: web-interface-guidelines
description: Vercel Web Interface Guidelines（MIT）的项目内版本，用于审查 ListDungeon 桌面端界面的可访问性、键盘/焦点、表单、动效、排版、布局、性能与主题细节。当需要按行业通用规范做 UI 审计、评审新页面/组件、检查焦点与键盘路径、核对对比度与动效降级、或输出 file:line 审查报告时使用。Keywords: UI audit、web interface guidelines、可访问性、aria、焦点、键盘、表单、动效、对比度、性能。
---

# Web Interface Guidelines · ListDungeon 版

来源：[vercel-labs/web-interface-guidelines](https://github.com/vercel-labs/web-interface-guidelines)（MIT）。
原版面向 Web / React；本文件保留其 MUST / SHOULD / NEVER 判断标准，并标注桌面 WebView2（Vue 3 + Tauri）下的适用性。**「本项目例外」优先级高于原版条款。**

## 适用范围

- 页面：`/quests` `/skills` `/skills/favorites` `/skills/builtin` `/review` `/growth` `/settings` `/focus`
- 窗口：桌面主窗 + `quest-widget` 桌面悬浮窗
- 技术栈：Vue 3 `<script setup>`、scoped CSS、`src/styles/theme.css` 的 `--ld-*` 令牌
- 不变量：`src/domain` `src/data` `src/utils` `src/mock` 不得依赖平台/UI（`npm run check:core`）

## 不适用条款（桌面 WebView2）

| 原版条款 | 本项目处理 |
| --- | --- |
| 移动端 `<input>` ≥16px 防 iOS 缩放 | 不适用；不要为它放大桌面字号 |
| `maximum-scale=1` / 禁止缩放 | 不要加；保持默认 viewport |
| `touch-action: manipulation`、44px 移动端目标 | 桌面以 24×24 为下限即可 |
| hydration / `defaultValue` / `suppressHydrationWarning` | 无 SSR，不适用 |
| 原生 `<select>` 的 Windows 深浅色修复 | 本项目统一自绘 `SelectMenu`，不新增原生 select |
| `<meta name="theme-color">` | WebView 窗口无浏览器地址栏，低优先级 |
| `overscroll-behavior: none` 抑制橡皮筋 | 桌面 WebView2 无回弹；保留 `contain` 用于弹窗即可 |
| 虚拟化 >50 项 | 桌面数据量有限，优先 `content-visibility: auto`，不强制引入虚拟列表库 |

## 审查流程

1. 读页面与相关组件，不要只看样式表。
2. 逐条对照下面的规则；需要时用 grep 找反模式（`transition: all`、`outline: none`、`<div @click>`、无 `aria-label` 的图标按钮）。
3. 每个问题给出 `file:line`、问题、修法；没有问题的文件写 `✓ pass`。
4. 区分「真违规」与「项目有意例外」，不要把例外当 bug。
5. 需要视觉判断时，先看 `shots/pages/1320-*.png` / `1040-*.png`，再决定是否重截。

## 规则

### 可访问性与键盘

- MUST：完整键盘路径，遵循 [WAI-ARIA APG](https://www.w3.org/WAI/ARIA/apg/patterns/)
- MUST：焦点可见且不被遮挡；用 `:focus-visible`，组合控件用 `:focus-within`
- MUST：弹窗做焦点陷阱、移入与归还；本项目用 `src/composables/useDialogFocus.ts`
- NEVER：`outline: none` 后没有等价焦点样式；若把焦点环画在父级（如任务卡），要能说清替代方案
- MUST：点击目标 ≥24×24；视觉目标更小就用 `::after` 扩热区
- MUST：可点击的 `div` / `span` 不合格；用 `button` / `a`，或补 `role` + `tabindex` + Enter/Space
- MUST：导航用 `<a>` / `<RouterLink>`，不要用 `<button @click="router.push">` 代替
- MUST：图标按钮有 `aria-label`；装饰图标 `aria-hidden="true"`
- MUST：状态不只靠颜色；图表/日历要给文字或 `aria-label`
- MUST：异步反馈用 `aria-live="polite"`；错误用 `role="alert"`
- SHOULD：层级标题 `h1`–`h6`；每页至少一个 `h1`
- SHOULD：提供「跳到主内容」链接（桌面端可低优先级，但长导航页建议补）

### 表单

- MUST：每个控件都有可访问名称（`<label>` 或 `aria-label`），placeholder 不算
- MUST：`type` / `inputmode` / `autocomplete` 正确；搜索框用 `type="search"`，非认证字段 `autocomplete="off"`
- MUST：错误就近字段显示；提交时聚焦第一个错误
- MUST：提交按钮在请求开始前保持可用；请求中禁用并保留原文案 + 加载指示
- MUST：允许粘贴；不拦截输入；只接受数字的字段也先接受再校验
- MUST：有未保存改动时离开要提醒
- SHOULD：`spellcheck="false"` 用于邮箱/代码/用户名
- SHOULD：placeholder 以 `…` 结尾并给示例格式

### 状态、导航与反馈

- MUST：筛选、页签、分页、展开面板等状态进 URL，刷新/前进后退可恢复
- MUST：Back/Forward 恢复滚动位置（`scrollBehavior`）
- MUST：破坏性操作确认或提供 Undo 窗口
- SHOULD：乐观更新；失败回滚或给 Undo
- SHOULD：加载态用省略号字符 `…`（`加载中…` 而不是 `加载中...`）
- MUST：长内容可截断（`truncate` / `line-clamp` / `break-words`），flex 子项加 `min-width: 0`
- MUST：空/稀疏/密集/错误四种状态都要设计

### 动效

- MUST：尊重 `prefers-reduced-motion`，并覆盖全局 transition，而不只是页面入场
- SHOULD：CSS > Web Animations API > JS 库
- MUST：只动 `transform` / `opacity`；不要动 `width` / `height` / `top` / `left` / `flex-basis` / `gap` / `padding`
- NEVER：`transition: all`；逐条列出属性
- MUST：动效可被输入打断；自动播放 >5s 的动效提供暂停/停止
- MUST：`transform-origin` 符合物理起点
- MUST：SVG 变换放在 `<g>` 上并 `transform-box: fill-box; transform-origin: center`
- SHOULD：只为止因效果或明确愉悦感加动效

### 排版与内容

- MUST：UI 文案用 `…`、中文引号 “ ”；`Loading…` / `Saving…`
- MUST：数字比较列用 `font-variant-numeric: tabular-nums`
- MUST：日期/时间/数字用 `Intl.*`，不要手写格式
- SHOULD：品牌名、代码 token 加 `translate="no"`
- SHOULD：避免孤行寡行（**本项目例外：默认贪心折行，不用 `text-wrap: balance`**）
- MUST：用户内容（短/中/超长/空）都不能撑破布局

### 布局

- MUST：移动/笔记本/超宽都验；桌面重点验 1320 与 1040
- SHOULD：光学对齐；必要时 ±1px
- MUST：每个元素都对齐到网格/基线/边缘，不能意外摆放
- MUST：避免不必要滚动条；修 overflow
- SHOULD：用 flex/grid 做布局，不用 JS 量尺寸
- MUST：全出血布局考虑 `env(safe-area-inset-*)`（桌面低优先级）

### 性能

- MUST：批量读写 DOM，避免 layout thrash
- SHOULD：大列表用 `content-visibility: auto`；>50 项再考虑虚拟化
- MUST：图片有明确尺寸，防 CLS；首屏预加载，其余 `loading="lazy"`
- SHOULD：关键字体 preload + `font-display: swap`；字体按 unicode-range 子集化
- SHOULD：循环动画优先 `<video autoplay muted loop playsinline>` 而不是 GIF，并提供静帧/降级

### 主题与设计

- MUST：深色主题在 `<html>` 设 `color-scheme: dark`（本项目两套主题均为浅色，保持 light）
- SHOULD：阴影至少两层（环境 + 直射）
- SHOULD：边框 + 阴影配合，半透明边框更清晰
- SHOULD：嵌套圆角：子 ≤ 父且同心
- SHOULD：非中性底上的边框/阴影/文字向同色相偏
- MUST：图表用色盲友好色板；红绿不要只靠颜色区分
- MUST：满足对比度（优先 APCA；本项目按 WCAG AA 4.5:1 实测）
- MUST：hover / active / focus 的对比度高于静息态
- SHOULD：避免深色渐变 banding

### 反模式清单（看到就报）

- `user-scalable=no` / `maximum-scale=1` 禁止缩放
- `onPaste` + `preventDefault`
- `transition: all`
- `outline: none` 且无 `:focus-visible` 替代
- 用 `<a>` 之外的元素做导航（`<div @click>`、`<button @click="router.push">`）
- 无尺寸的 `<img>`
- 大数组 `.map()` 不虚拟化/不加 `content-visibility`
- 表单控件没有 label / `aria-label`
- 图标按钮没有 `aria-label`
- 手写日期/数字格式（不用 `Intl.*`）
- 无理由的 `autoFocus`
- 手势动作没有点击与键盘替代

## 本项目例外

- **折行**：用户偏好贪心折行（有位置就继续放），**禁止** `text-wrap: balance` / `text-pretty` / 短尾行回溯。
- **动效接入**：新增粒子、雾层漂移、流光、闪烁等动态效果，先出预览截图/GIF 给用户确认，同意后再写进代码。
- **布局属性过渡**：侧栏折叠（`width` / `flex-basis` / `gap` / `padding`）、分段底块（`width`）、悬浮窗分类栏（`width`）需要真实重排，保留布局过渡；`prefers-reduced-motion` 下已改为瞬时。除这三处外仍按「只动 transform/opacity」执行。
- **长列表**：任务/卡片列表允许拖拽排序，虚拟列表会破坏测量与落点，暂不引入；超过 100 项再单独评估 `content-visibility`。
- **图标**：两套图标（`pixel-icons.css` / `line-icons.css`），组件只写一个 `PixelIcon`；不用 `＋ ✓ × › ⋯` 等文字符号当图标。
- **字号**：只用 `--ld-fs-*` 令牌；`check:fonts` 会拦截字面量 px。
- **主题**：像素纸卷 / 晴空两套都要检查；对比度不能只测默认主题。
- **不引入第二套组件库**；优先复用 `Pixel*`、`SelectMenu`、`ConfirmDialog`。
- **右键菜单**：鼠标移出菜单区域自动关闭（项目约定）。

## 输出格式

按文件分组，`file:line` 可点击；只写问题 + 位置，修法不显而易见的才补一句。无问题写 `✓ pass`。

```text
## src/pages/QuestPage.vue

src/pages/QuestPage.vue:477 - 搜索框只有 placeholder，没有可访问名称
src/pages/QuestPage.vue:609 - 快速添加输入框缺 aria-label

## src/components/AppSidebar.vue

src/components/AppSidebar.vue:78 - 导航用 button+router.push，改 RouterLink

## src/components/QuestTaskRow.vue

✓ pass
```
