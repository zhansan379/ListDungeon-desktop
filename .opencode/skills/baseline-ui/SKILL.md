---
name: baseline-ui
description: ListDungeon 桌面端的默认 UI 规范与审计清单（Vue 3 + --ld-* 设计令牌，像素纸卷 / 晴空双主题，无 Tailwind）。当需要做界面清理、评审页面是否符合规范、调整间距/层级/排版、新增页面或组件、检查键盘可达性与动效、截图验收时使用。Keywords: UI audit、界面规范、像素风、焦点、对比度、无障碍、动效。
---

# Baseline UI · ListDungeon 版

改编自 [ibelick/ui-skills](https://github.com/ibelick/ui-skills) 的 `baseline-ui` 与 `fixing-accessibility`（MIT）。
原版按 Tailwind + React + Base UI 写；本文件保留其判断标准，替换成本项目的技术栈与美术方向。
**「项目例外」一节的优先级高于原版条款。**

## 适用范围

- 页面：`/quests` `/skills` `/review` `/growth` `/settings` `/focus`
- 窗口：默认 `1320×860`，最小 `1040×680`（见 `src-tauri/tauri.conf.json`）
- 技术栈：Vue 3 `<script setup>`、scoped CSS、`src/styles/theme.css` 的 `--ld-*` 令牌
- 既有组件：`PixelButton` / `PixelModal` / `ConfirmDialog` / `InputDialog` / `NumberDialog` / `LevelUpDialog` / `PixelProgress`
- 禁止改动：`src/domain` `src/data` `src/utils` `src/mock`（`npm run check:core` 守边界）

## 技术栈对应关系

| 原版（Tailwind / React） | 本项目 |
| --- | --- |
| Tailwind 默认值 | 只用 `--ld-*` 令牌；页面里不写字面色值与字号 |
| `motion/react` | CSS `transition` + `--ld-dur-*` / `--ld-ease-*` |
| `tw-animate-css` | 现有像素 keyframes（`ld-mask-in` 等） |
| `cn()` | Vue `:class` 绑定 |
| Base UI / Radix / React Aria | 原生元素 + 既有 `Pixel*` 组件；**不引入第二套组件库** |
| `AlertDialog` | `stores/ui` 的 `confirm()` + `ConfirmDialog` |
| `h-screen` / `h-dvh` | `height: 100%`（WebView 桌面窗口） |

## 组件

- 新交互优先复用既有组件；不要为单个页面另造按钮/弹窗。
- 导航图标统一用 `PixelIcon`（24×24 盒子），不要用 `◆ ▤ ◈ ✦` 这类字号不一致的文本符号当图标。
- 图标有两套：`pixel-icons.css`（羊皮卷）与 `line-icons.css`（晴空）。晴空通过 `.theme-adaptly .pxi-*` 自动覆盖，组件里只写一个 `PixelIcon`，不要另加线稿节点；也不要用 `＋` `✓` `×` `›` `⋯` 等文字符号当图标。
- 交互必须落在原生 `button` / `a` / `input` 上；`div` / `span` 加 `@click` 不合格。
- 图标按钮必须有 `aria-label`；纯装饰图标加 `aria-hidden="true"`。
- 弹窗必须：`role="dialog"` + `aria-modal="true"` + 可读名称 + Esc 关闭 + 焦点进入/循环/归还。
  可直接用 `src/composables/useDialogFocus.ts`（`PixelModal`、`ConfirmDialog` 已接入）。
- 危险操作（删除、覆盖、结束专注）必须走 `ConfirmDialog`，取消按钮默认聚焦。
- 空状态必须给一个明确的下一步动作。

## 交互

- 所有操作都要有键盘等价路径（Tab 可达、Enter/Space 激活）。
- 焦点必须可见：全局 `:focus-visible` 已统一为 2px `--ld-ink` 描边 + 2px offset；深色实景页（`/focus`）改用白色。
- 错误提示放在动作发生的位置；不要只靠 toast 传达关键信息。
- 不阻止 `input` / `textarea` 粘贴。
- 悬停才出现的控件（如任务行 `⋯`）必须有焦点/选中态等价显示。

## 动效

- 只动 `transform` 与 `opacity`；不要动 `width` / `height` / `top` / `left` / `margin` / `padding`。
  进度条用 `transform: scaleX()`（`ReviewPage`、`FocusPage` 已改）。
- 交互反馈不超过 `200ms`；入场用 `ease-out`（项目里用 `--ld-ease-arrive`）。
- 循环动画离屏要暂停；`prefers-reduced-motion` 必须有降级（`shared.css` / `desktop.css` 已全局处理）。
- 不新增自定义缓动曲线，用 `--ld-ease-*`。
- **新增动效（粒子、雾层漂移、流光、闪烁）先出截图/GIF 给用户确认，同意后再接入。**

## 排版

- 字号只用 `--ld-fs-*`；说明文字最小 11px（`--ld-fs-micro`），不再使用 10px。
- 任务卡片标题最多 2 行，超出显示省略号（`.task-title` 已用 `line-clamp`）。
- 数字用 `font-variant-numeric: tabular-nums`。
- 密集列表用 `truncate` / `line-clamp`。
- **禁止 `text-balance` / `text-pretty`**：本项目统一贪心折行，不做事后均衡。
- 不随手改 `letter-spacing`；像素标签/eyebrow 的字距属于设计语言，收在组件或 token 里。

## 布局

- 固定窗口下优先保证 1040×680 不裁切、不横向溢出。
- 间距只用 `--ld-space-*`：≥8px 的 `padding` / `margin` / `gap` / `inset` 一律写令牌，
  `npm run check:spacing` 会拦字面量；1/3/5/7px 属于 2px 描边的光学补偿，可以手写。
- 页面栅格：页面根节点设 `--ld-page-max`（列表/仪表盘 100%、阅读栏 820、设置 1180、成长 1280），
  水平留白用 `--ld-page-gutter`（宽 28 / 窄 20）。`.page-header` 与 `.page-inner` 会自动共用同一条左基准线，
  不要在页面里再写 `max-width` + `margin: 0 auto` 的私有版式。
- 页头内容行高 `--ld-space-32`，切页时标题和按钮保持同一竖直位置。
- 弹层 `z-index` 只取现有层级：`100`（PixelModal）< `200`（页面级浮层）< `500`（ConfirmDialog）< `600`（toast）。
  新层级先加到这套阶梯里，不要写 9999。
- 桌面端无 safe-area 需求；未来上移动端再补。
- 正方形元素用 `size` 语义；本项目 `--ld-radius: 0`，不要随手加圆角。

## 性能

- 不在大面积上做 `blur()` / `backdrop-filter`。
- `will-change` 只在动画进行时挂。
- 派生状态用 `computed`，不要用 `watch` 模拟渲染逻辑。

## 设计

- 不用渐变（纸纹/实景图除外）；不用紫色或多色渐变；不用发光作为主要可操作暗示。
- 阴影沿用像素内阴影语言，不套 Tailwind 阴影刻度。
- 每个视图一个主强调色；四象限红/黄/蓝/绿、状态色属于语义色，不算多强调色。
- 优先使用已有令牌，不新增颜色；新增主题只改 `theme.css`。

## 项目例外（明确允许）

1. **不使用 `text-balance` / `text-pretty`**：用户明确要求贪心折行。
2. 像素直角、2px 深描边、内阴影、纸纹背景是设计身份，不是「旧样式」。
3. eyebrow / 数据标签允许字距与全大写；属于统一组件语言。
4. 页面入场动画（`ld-subpage-in`）和实景背景不属于「装饰性动画」。
5. 「晴空」主题的圆角/阴影由主题令牌覆盖，不按纸卷主题判断。
6. 图表（活跃日历、学习节奏）的逐格点击目前是补充交互，键盘网格方案待补；
   在补齐前不要把它当作主操作路径，也不要把格子改成 `div` 以外的结构。

## 审计流程

```powershell
npm run dev        # http://localhost:1420
# 视口 1320×860 与 1040×680 各截 6 条路由
# 截图存 shots/pages/<width>-<page>.png
```

截图后在页面里跑一次体检查这些项：

```js
// 控制台执行；返回需要人工确认的清单
(() => {
  const vis = (el) => el.getClientRects().length > 0;
  const name = (el) =>
    (el.getAttribute('aria-label') || el.title || el.innerText || el.value || '').trim();
  const controls = [...document.querySelectorAll(
    'button,a[href],input,select,textarea,[role="button"],[tabindex]:not([tabindex="-1"])',
  )].filter(vis);
  return {
    unnamed: controls.filter((el) => !name(el)).map((el) => el.outerHTML.slice(0, 120)),
    clickableDivs: [...document.querySelectorAll('div[onclick],span[onclick],[role="button"]:not(button)')]
      .filter((el) => el.tagName !== 'BUTTON'),
    smallTargets: controls
      .map((el) => ({ el, r: el.getBoundingClientRect() }))
      .filter(({ r }) => r.width < 24 || r.height < 24)
      .map(({ el, r }) => `${el.tagName}.${el.className} ${Math.round(r.width)}×${Math.round(r.height)}`),
    overflowX: document.documentElement.scrollWidth > document.documentElement.clientWidth,
  };
})()
```

对比度按 WCAG AA 判断：正文 4.5:1，大字（≥24px 或 ≥18.66px 粗体）3:1，非文本控件 3:1。

## 提交前

```powershell
npm run check   # core 边界 + typecheck + 218 测试
```

改完 UI 至少重新截「默认窗口 + 最小窗口」两档，并检查键盘 Tab 顺序与焦点环。
