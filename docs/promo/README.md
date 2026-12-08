# 宣传片录制

抖音竖屏（1080×1920）宣传片段，画框在 `frame.html`，剧本在 `scripts/capture-promo.mjs`。

```bash
# 1. 起开发服务器（浏览器 mock 数据库）
npm run dev -- --port 1421 --strictPort

# 2. 录制（同时输出 mp4 + gif 到 shots/promo/）
npm run promo           # 全部七段
npm run promo:focus     # 也可以单独录某一段

# 想抽查中间帧
npm run promo:quest -- --preview
```

依赖：Chrome（`CHROME_PATH` 可覆盖）、ffmpeg。录制走 headless Chrome + CDP 连拍，
mp4 用 H.264（抖音可直传），gif 是 660 宽的低码率预览。

## 结构

- `frame.html`：竖屏画框。顶部标题、中间应用 iframe（1320×860 缩放）、下方键帽/字幕。
  `window.__promo` 暴露 boot / set / keycap / openOverlay 等接口给录制脚本。
  配色默认米纸（`frame-paper`），另有两套：`?frame=pine`（深松绿）、`?frame=ink`（墨蓝），
  运行时也能 `__promo.setFrame('pine')` 切换。
- `capture-promo.mjs`：每个剧本分 `setup`（准备，不录）和 `perform`（演出，录制）。
  镜头运动直接改 three.js 相机，字幕与键帽是画框里的 DOM，都不改动产品代码。

## 已实现的段子

| 命令 | 内容 |
| --- | --- |
| `promo:town` | 城镇：夜间环绕、点区域看掌握、遗忘楼 |
| `promo:switcher` | 全局快捷键：Ctrl+Alt+T 开番茄钟、Ctrl+Alt+N 便签 |
| `promo:quest` | 任务：快速添加、完成拿 XP、四象限、日历 |
| `promo:review` | 复习：揭晓、评分、下一张的间隔 |
| `promo:focus` | 专注：倒计时归零直接进心流，结束时分开记 |
| `promo:notes` | 便签：自由画布拖动、滚轮缩放 |
| `promo:growth` | 成长：活跃日历、学习节奏、遗忘曲线、专注分布 |

## 合成一条长片

```bash
node scripts/promo-voice.mjs     # 1. 一次生成整段旁白，按静音切成 24 句
npm run promo:shoot              # 2. 逐段录制（字幕=旁白原文，每句音频贴回原位）
npm run promo:merge              # 3. 拼接 + 统一响度
```

输出 `shots/promo/listdungeon-full.mp4`（带旁白）和 `listdungeon-full-mute.mp4`。

配音走豆包语音（火山引擎 `seed-audio-1.0`）。**整段只调一次**：这个模型每次调用的
韵律都不一样，分次调会像好几个人，所以先整段合成、再用 `silencedetect` 找静音间隙
按字数比例切句。key 放 `~/.listdungeon-doubao-key` 或 `DOUBAO_TTS_API_KEY`。

段与段之间靠每段结尾的真实点击衔接：光标移到侧栏对应功能点一下，应用真的跳过去。

## 新增一段

在 `SCENARIOS` 里加 `{ build: xxxScenario }`，剧本返回 `{ setup, perform }`。
`perform` 里用 `driver.sleep` 控制节奏，用 `frame('__promo.set({...})')` 换字幕。
