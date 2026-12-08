/**
 * 抖音竖屏宣传片录制。
 *
 * 前置：`npm run dev -- --port 1421 --strictPort`
 * 用法：
 *   node scripts/capture-promo.mjs town
 *   node scripts/capture-promo.mjs switcher
 *   node scripts/capture-promo.mjs all
 *   node scripts/capture-promo.mjs town --preview   # 额外存抽帧供检查
 *
 * 做法：headless Chrome 打开 docs/promo/frame.html（1080×1920 竖屏画框，
 * 内部 iframe 里跑真实应用），按剧本驱动 iframe 里的 DOM，连续截图后用
 * ffmpeg 同时输出 mp4（抖音可直传）和 gif（预览用）。
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const BASE = process.env.DOCS_BASE_URL ?? 'http://localhost:1421';
const PORT = 9225;
const CHROME =
  process.env.CHROME_PATH ??
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const OUT_DIR = path.resolve('shots/promo');
const PREVIEW = process.argv.includes('--preview');
const FRAME_MS = 62;
const chromeFlags = (profile) => [
  '--headless=new',
  `--remote-debugging-port=${PORT}`,
  `--user-data-dir=${profile}`,
  '--no-first-run',
  '--no-default-browser-check',
  '--hide-scrollbars',
  '--force-device-scale-factor=1',
  '--use-angle=d3d11',
  '--enable-gpu',
  '--disable-features=Translate',
  'about:blank',
];

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor(fn, timeout = 15000, interval = 120) {
  const started = Date.now();
  while (Date.now() - started < timeout) {
    if (await fn()) return true;
    await sleep(interval);
  }
  return false;
}

async function waitForHttp(url, timeout = 15000) {
  return waitFor(async () => {
    try {
      return (await fetch(url)).ok;
    } catch {
      return false;
    }
  }, timeout);
}

function connect(webSocketUrl) {
  const ws = new WebSocket(webSocketUrl);
  let nextId = 0;
  const pending = new Map();
  const ready = new Promise((resolve, reject) => {
    ws.addEventListener('open', () => resolve());
    ws.addEventListener('error', reject);
  });
  ws.addEventListener('message', (event) => {
    const message = JSON.parse(event.data);
    if (!message.id) return;
    const entry = pending.get(message.id);
    if (!entry) return;
    pending.delete(message.id);
    if (message.error) entry.reject(new Error(message.error.message));
    else entry.resolve(message.result);
  });
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = (nextId += 1);
      pending.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params }));
    });
  return { ws, ready, send };
}

/** 剧本共用的操作封装：所有查询都发生在顶部画框文档里。 */
function createDriver(send) {
  const evaluate = async (expression) => {
    const result = await Promise.race([
      send('Runtime.evaluate', {
        expression,
        awaitPromise: true,
        returnByValue: true,
      }),
      new Promise((_, reject) =>
        setTimeout(
          () => reject(new Error(`evaluate 超时：${expression.slice(0, 120)}`)),
          45000,
        ),
      ),
    ]);
    if (result.exceptionDetails) {
      throw new Error(
        result.exceptionDetails.exception?.description ??
          result.exceptionDetails.text ??
          'evaluate failed',
      );
    }
    return result.result?.value;
  };

  const frame = (expr) => evaluate(expr);

  /** 在 iframe 内执行：win 是 'app' | 'overlay' | 'widget'。 */
  const inFrame = (win, body) =>
    evaluate(`(async () => {
      const w = __promo.$(${JSON.stringify(win)}).contentWindow;
      const d = w.document;
      ${body}
    })()`);

  /**
   * 在 iframe 自己的 realm 里执行长脚本。
   * 用 new w.Function 建函数，动态 import 才会相对该 iframe 的文档解析。
   */
  const run = (win, body) =>
    evaluate(`(async () => {
      const w = __promo.$(${JSON.stringify(win)}).contentWindow;
      const fn = new w.Function('return (async () => {' + ${JSON.stringify(
        body,
      )} + '})()');
      return await fn();
    })()`);

  const click = (win, selector) =>
    inFrame(
      win,
      `const el = d.querySelector(${JSON.stringify(selector)});
       if (!el) return false;
       el.click();
       return true;`,
    );

  const text = (win, needle) =>
    inFrame(win, `return d.body.innerText.includes(${JSON.stringify(needle)});`);

  const type = (win, selector, value) =>
    inFrame(
      win,
      `const el = d.querySelector(${JSON.stringify(selector)});
       if (!el) return false;
       el.focus();
       el.value = ${JSON.stringify(value)};
       el.dispatchEvent(new Event('input', { bubbles: true }));
       return true;`,
    );

  /** 逐字输入，镜头里比一次性塞满更真实。 */
  const typeSlow = async (win, selector, value, perChar = 105) => {
    await inFrame(
      win,
      `const el = d.querySelector(${JSON.stringify(selector)});
       if (!el) return false;
       el.focus();
       el.value = '';
       el.dispatchEvent(new Event('input', { bubbles: true }));
       return true;`,
    );
    let typed = '';
    for (const char of value) {
      typed += char;
      await inFrame(
        win,
        `const el = d.querySelector(${JSON.stringify(selector)});
         if (!el) return false;
         el.value = ${JSON.stringify(typed)};
         el.dispatchEvent(new Event('input', { bubbles: true }));
         return true;`,
      );
      await sleep(perChar);
    }
  };

  /** 真实鼠标拖拽：走 CDP Input，页面里的指针事件和拖拽逻辑都会照常触发。 */
  const mouseDrag = async (from, to, { steps = 20, ms = 700 } = {}) => {
    if (!from || !to) return false;
    const x1 = from.x + from.width / 2;
    const y1 = from.y + from.height / 2;
    const x2 = to.x + to.width / 2;
    const y2 = to.y + to.height / 2;
    await send('Input.dispatchMouseEvent', {
      type: 'mousePressed',
      x: x1,
      y: y1,
      button: 'left',
      buttons: 1,
      clickCount: 1,
    });
    for (let index = 1; index <= steps; index += 1) {
      const t = index / steps;
      const ease = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
      await send('Input.dispatchMouseEvent', {
        type: 'mouseMoved',
        x: x1 + (x2 - x1) * ease,
        y: y1 + (y2 - y1) * ease,
        button: 'left',
        buttons: 1,
      });
      await sleep(ms / steps);
    }
    await send('Input.dispatchMouseEvent', {
      type: 'mouseReleased',
      x: x2,
      y: y2,
      button: 'left',
      buttons: 0,
      clickCount: 1,
    });
    return true;
  };

  const wheel = async (point, deltaY, steps = 6) => {
    if (!point) return false;
    const x = point.x + point.width / 2;
    const y = point.y + point.height / 2;
    for (let index = 0; index < steps; index += 1) {
      await send('Input.dispatchMouseEvent', {
        type: 'mouseWheel',
        x,
        y,
        deltaX: 0,
        deltaY,
      });
      await sleep(90);
    }
    return true;
  };

  /** 键盘事件在目标 frame 自己的 realm 里构造，避免跨 realm 派发不成。 */
  const key = (win, keyName, extra = {}) =>
    run(
      win,
      `const opts = Object.assign({
         key: ${JSON.stringify(keyName)},
         code: ${JSON.stringify(keyName)},
         bubbles: true,
         cancelable: true,
       }, ${JSON.stringify(extra)});
       const target = document.body || document.documentElement;
       target.dispatchEvent(new KeyboardEvent('keydown', opts));
       target.dispatchEvent(new KeyboardEvent('keyup', opts));
       return true;`,
    );

  /** 在 iframe 里对某个元素派发按键（表单自带的 @keydown 需要打在元素上）。 */
  const keyOn = (win, selector, keyName, extra = {}) =>
    run(
      win,
      `const el = document.querySelector(${JSON.stringify(selector)});
       if (!el) return false;
       el.focus();
       const opts = Object.assign({
         key: ${JSON.stringify(keyName)},
         code: ${JSON.stringify(keyName)},
         bubbles: true,
         cancelable: true,
       }, ${JSON.stringify(extra)});
       el.dispatchEvent(new KeyboardEvent('keydown', opts));
       return true;`,
    );

  /** 点侧栏跳到另一个功能：假光标移过去 → 按下 → 真跳转。 */
  const tapNav = async (label, { moveMs = 620, settle = 900 } = {}) => {
    const moved = await evaluate(
      `__promo.cursorToNav(${JSON.stringify(label)}, ${moveMs})`,
    );
    if (!moved) return false;
    await sleep(180);
    await evaluate('__promo.cursorClick()');
    await sleep(120);
    await inFrame(
      'app',
      `const link = [...d.querySelectorAll('.nav-item')].find(
         (node) =>
           node.querySelector('.nav-label')?.textContent.trim() === ${JSON.stringify(label)} &&
           node.getBoundingClientRect().width > 0,
       );
       link?.click();
       return Boolean(link);`,
    );
    await sleep(settle);
    return true;
  };

  /** 在 iframe 里找一个文字匹配的按钮并点它（用于「开始专注」这类非导航入口）。 */
  const tapText = async (text, selector = 'button') => {
    const moved = await evaluate(
      `__promo.cursorToText(${JSON.stringify(text)}, ${JSON.stringify(selector)}, 520)`,
    );
    if (!moved) return false;
    await sleep(200);
    await evaluate('__promo.cursorClick()');
    await sleep(120);
    await inFrame(
      'app',
      `const target = [...d.querySelectorAll(${JSON.stringify(selector)})].find(
         (node) => node.textContent.replace(/\\s+/g, '') === ${JSON.stringify(text)},
       );
       target?.click();
       return Boolean(target);`,
    );
    await sleep(500);
    return true;
  };

  return {
    send,
    evaluate,
    frame,
    inFrame,
    run,
    click,
    text,
    type,
    typeSlow,
    key,
    keyOn,
    mouseDrag,
    wheel,
    tapNav,
    tapText,
    sleep,
  };
}

/** 把「剧本」拍成 mp4 + gif。准备阶段不进画面，只拍演出阶段。 */
async function record(driver, { name, setup, perform, preview }) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), `ld-promo-${name}-`));
  const frames = [];

  await setup();
  await driver.sleep(250);
  await driver.frame(`__promo.play()`);

  let active = true;
  const started = Date.now();
  const loop = (async () => {
    while (active) {
      const tick = Date.now();
      const result = await driver.send('Page.captureScreenshot', {
        format: 'jpeg',
        quality: 92,
        fromSurface: true,
        captureBeyondViewport: false,
        optimizeForSpeed: true,
      });
      frames.push(result.data);
      if (preview && frames.length % 24 === 0) {
        await fs.mkdir(path.join(OUT_DIR, 'preview'), { recursive: true });
        await fs.writeFile(
          path.join(OUT_DIR, 'preview', `${name}-${frames.length}.jpg`),
          Buffer.from(result.data, 'base64'),
        );
      }
      const wait = FRAME_MS - (Date.now() - tick);
      if (wait > 0) await driver.sleep(wait);
    }
  })();

  try {
    await perform();
  } catch (error) {
    console.error(`[${name}] 剧本出错：`, error);
  }
  active = false;
  await loop;
  const elapsedMs = Date.now() - started;

  // 用真实录制时长算帧率，动作节奏才和现场一致。
  const fps = Math.max(8, Math.min(30, frames.length / (elapsedMs / 1000)));

  for (let index = 0; index < frames.length; index += 1) {
    await fs.writeFile(
      path.join(dir, `f${String(index).padStart(5, '0')}.jpg`),
      Buffer.from(frames[index], 'base64'),
    );
  }

  const mp4 = path.join(OUT_DIR, `${name}.mp4`);
  const gif = path.join(OUT_DIR, `${name}.gif`);
  const tmpMp4 = path.join(dir, 'out.mp4');
  const tmpGif = path.join(dir, 'out.gif');

  const ff = (args) =>
    new Promise((resolve, reject) => {
      const child = spawn('ffmpeg', args, { stdio: 'inherit' });
      child.on('exit', (code) =>
        code === 0 ? resolve() : reject(new Error(`ffmpeg exited ${code}`)),
      );
    });

  await ff([
    '-y',
    '-loglevel',
    'error',
    '-framerate',
    fps.toFixed(2),
    '-i',
    path.join(dir, 'f%05d.jpg'),
    '-vf',
    'fps=24,format=yuv420p',
    '-c:v',
    'libx264',
    '-preset',
    'medium',
    '-crf',
    '20',
    '-movflags',
    '+faststart',
    tmpMp4,
  ]);

  await ff([
    '-y',
    '-loglevel',
    'error',
    '-framerate',
    fps.toFixed(2),
    '-i',
    path.join(dir, 'f%05d.jpg'),
    '-vf',
    'fps=11,scale=660:-1:flags=lanczos,split[a][b];' +
      '[a]palettegen=max_colors=136:stats_mode=diff[p];' +
      '[b][p]paletteuse=dither=bayer:bayer_scale=3:diff_mode=rectangle',
    '-loop',
    '0',
    tmpGif,
  ]);

  /** 目标文件可能正被播放器占用，占用时退到 -new 名字。 */
  const publish = async (from, to) => {
    try {
      await fs.copyFile(from, to);
      return to;
    } catch {
      const fallback = to.replace(/\.(\w+)$/, '-new.$1');
      await fs.copyFile(from, fallback);
      return fallback;
    }
  };

  const outMp4 = await publish(tmpMp4, mp4);
  const outGif = await publish(tmpGif, gif);

  const mp4Size = (await fs.stat(outMp4)).size / 1024 / 1024;
  const gifSize = (await fs.stat(outGif)).size / 1024 / 1024;
  console.log(
    `[promo] ${name} · ${frames.length} 帧 · ${fps.toFixed(1)}fps · ` +
      `${path.basename(outMp4)} ${mp4Size.toFixed(2)}MB · ` +
      `${path.basename(outGif)} ${gifSize.toFixed(2)}MB`,
  );

  await fs.rm(dir, { recursive: true, force: true });
}

/** 城镇：夜里环绕一座城，点开区域看掌握。 */
async function townScenario(driver) {
  const { frame, run, sleep: wait } = driver;

  const sceneLookup = `
    const host = document.querySelector('.town-view');
    const inst = host && host.__vueParentComponent;
    const raw = inst && inst.setupState && inst.setupState.scene;
    const s = raw && raw.value ? raw.value : raw;
    if (!s) return 'no-scene';
  `;

  // 摄像机自己插值，比按键 45° 跳一档更像运镜；不碰 UI，只动 3D。
  const orbit = (radians, ms) =>
    run(
      'app',
      `${sceneLookup}
       const cam = s.camera, ctl = s.controls;
       const center = ctl.target.clone();
       const radius = Math.hypot(cam.position.x - center.x, cam.position.z - center.z);
       const start = Math.atan2(cam.position.x - center.x, cam.position.z - center.z);
       const t0 = performance.now();
       ctl.enabled = false;
       const tick = () => {
         const t = Math.min(1, (performance.now() - t0) / ${ms});
         const e = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
         const a = start + e * ${radians};
         cam.position.x = center.x + Math.sin(a) * radius;
         cam.position.z = center.z + Math.cos(a) * radius;
         cam.lookAt(center);
         ctl.update();
         if (t < 1) requestAnimationFrame(tick);
         else ctl.enabled = true;
       };
       tick();
       return 'orbit';`,
    );

  const dolly = (zoom, ms) =>
    run(
      'app',
      `${sceneLookup}
       const cam = s.camera, ctl = s.controls;
       const from = cam.zoom, to = ${zoom};
       const t0 = performance.now();
       const tick = () => {
         const t = Math.min(1, (performance.now() - t0) / ${ms});
         const e = 1 - Math.pow(1 - t, 3);
         cam.zoom = from + (to - from) * e;
         cam.updateProjectionMatrix();
         ctl.update();
         if (t < 1) requestAnimationFrame(tick);
       };
       tick();
       return 'dolly';`,
    );

  const setup = async () => {
    await frame(
      `__promo.boot({ theme: 'paper', adventure: true, hash: '#/decks' })`,
    );
    await frame(`__promo.waitForText(__promo.appWin(), '卡组', 20000)`);
    await wait(700);
    await frame(`__promo.setScreen('full')`);

    await driver.click('app', '.view-seg .segmented-item:last-child');
    const ok = await waitFor(
      () =>
        driver.inFrame(
          'app',
          `return Boolean(d.querySelector('.town-canvas'));`,
        ),
      20000,
    );
    if (!ok) throw new Error('城镇视图没出来');

    // three.js 资源 + 首批方块上屏
    await wait(3600);

    // 夜里才有路灯和窗户的暖光；拿不到就保持默认时段。
    console.log(
      '[town] 夜间光照：',
      await run(
        'app',
        `${sceneLookup}
         s.setHour(21.4);
         return 'night';`,
      ),
    );

    await frame(
      `__promo.set({
         kicker: '待办即冒险 · 闪卡即技能',
         title: '我把背过的书<br>建成了<em>一座城</em>',
         beat: '每栋楼，是一个章节',
       })`,
    );
    await frame(`__promo.showBrand(true)`);
    await wait(700);
  };

  const perform = async () => {
    await dolly(1.3, 6200);
    await orbit(0.4, 6600);
    await wait(3300);

    await frame(`__promo.set({ beat: '楼越高，这一块掌握得越牢' })`);
    await wait(1300);

    const labels = await driver.inFrame(
      'app',
      `const list = [...d.querySelectorAll('.town-label')];
       if (!list.length) return 0;
       list[1].click();
       return list.length;`,
    );
    console.log('[town] 区域标牌：', labels);
    await wait(700);
    await frame(`__promo.set({ beat: '点开它，就知道学到哪了' })`);
    await wait(2400);

    await driver.key('app', 'Escape');
    await wait(500);
    await frame(`__promo.set({ beat: '灰掉的，是你正在遗忘的部分' })`);
    await wait(1800);
    // 收尾：点侧栏去下一个功能
    await driver.tapNav('冒险任务');
    await wait(900);
  };

  return { setup, perform };
}

/** 快捷键：Ctrl+Alt+T 弹切换器，回车就开始番茄钟。 */
async function switcherScenario(driver) {
  const { frame, run, sleep: wait } = driver;
  const cap = async (keys, hold = 130) => {
    for (const label of keys) {
      await frame(`__promo.keycap(${JSON.stringify(label)}, true)`);
      await wait(hold);
      await frame(`__promo.keycap(${JSON.stringify(label)}, false)`);
      await wait(70);
    }
  };

  /** 逐字输入，镜头里比一次性塞满更真实。 */
  const setup = async () => {
    await frame(
      `__promo.boot({
         theme: 'paper',
         adventure: true,
         widgetMode: 'focus',
         hash: '#/quests',
       })`,
    );
    await frame(`__promo.waitForText(__promo.appWin(), '冒险任务', 20000)`);
    await wait(900);
    await frame(`__promo.setScreen('full')`);

    // 切换器和悬浮窗都在开拍前预热好，演出时只做显示
    await frame(`__promo.openOverlay('', false)`);
    await frame(
      `(() => {
         const d = __promo.overlayDoc();
         const style = d.createElement('style');
         // 桌面悬浮层本身透明，让后面的应用露出来（录屏合成需要）
         style.textContent = '.switcher-root{background:transparent !important}';
         d.head.append(style);
         return true;
       })()`,
    );
    await wait(1000);

    await frame(`__promo.openWidget()`);
    await waitFor(
      () =>
        driver.inFrame(
          'widget',
          `return !d.body.innerText.includes('正在读取');`,
        ),
      15000,
    );
    await run(
      'widget',
      `const { getDatabase } = await import('/src/platform/db.ts');
       const { writeActiveFocus } = await import('/src/data/services/focusService.ts');
       const { ulid } = await import('/src/domain/ids.ts');
       const db = await getDatabase();
       const now = Date.now();
       const startedAt = now - 3000;
       await writeActiveFocus(db, {
         id: ulid(startedAt),
         phase: 'work',
         taskId: null,
         taskTitle: '每日阅读 20 页',
         tags: [],
         mode: 'countdown',
         plannedMs: 25 * 60 * 1000,
         startedAt,
         segments: [],
         segmentStart: startedAt,
         lastSeenAt: now,
         taskSpans: [
           { at: startedAt, taskId: null, taskTitle: '每日阅读 20 页', tags: [] },
         ],
       });
       return true;`,
    );
    // 悬浮窗自己每秒读一次库，等它切到计时面板
    await waitFor(
      () =>
        driver.inFrame(
          'widget',
          `return d.body.innerText.includes('每日阅读');`,
        ),
      8000,
    );
    await wait(500);
    // 悬浮窗先藏起来，等回车之后再弹出
    await frame(`__promo.showWidget(false)`);

    await frame(
      `__promo.set({
         kicker: '全局快捷键 · 全程不碰鼠标',
         title: '选个任务，<em>回车即开始</em>',
         keys: ['Ctrl', 'Alt', 'T'],
         beat: '一键唤出任务切换器',
       })`,
    );
    await frame(`__promo.showBrand(true)`);
    await wait(600);
  };

  const perform = async () => {
    await wait(700);
    await cap(['Ctrl', 'Alt', 'T'], 150);
    await wait(160);
    await frame(`__promo.openOverlay()`);
    await wait(750);

    // 搜索框自动聚焦，直接打字就筛
    await typeSlow('overlay', '.switcher-search input', '每日阅读', 140);
    await wait(500);
    await frame(`__promo.set({ beat: '打字即筛，回车就开钟' })`);
    await wait(1200);

    await cap(['Enter'], 170);
    await wait(140);
    await frame(`__promo.closeOverlay()`);
    await frame(`__promo.showWidget(true)`);
    await wait(900);
    await frame(
      `__promo.set({
         keys: [],
         beat: '回车，番茄钟已经在计时了',
       })`,
    );
    await wait(2200);

    // 同一个面板，切过去就是便签
    await driver.type('overlay', '.switcher-search input', '');
    await frame(
      `__promo.set({ keys: ['Ctrl', 'Alt', 'N'], beat: '同一个键区，切到便签' })`,
    );
    await wait(500);
    await cap(['Ctrl', 'Alt', 'N'], 140);
    await wait(150);
    await frame(`__promo.openOverlay()`);
    await wait(700);
    await driver.key('overlay', 'Tab', { ctrlKey: true });
    await wait(800);
    const inNotes = await driver.inFrame(
      'overlay',
      `return Boolean(d.querySelector('.switcher-note-item')) ||
        d.body.innerText.includes('便签');`,
    );
    if (!inNotes) {
      // Ctrl+Tab 没生效时退回点标签页，保证画面里能看到便签
      await driver.click('overlay', '.switcher-mode:nth-child(2)');
      await wait(900);
    }
    await frame(
      `__promo.set({ keys: [], beat: '任务和便签，一个面板两副面孔' })`,
    );
    await wait(2400);

    await frame(`__promo.set({ beat: '手不离键盘' })`);
    await wait(1500);
  };

  return { setup, perform };
}

/** 任务：加一条、完成拿 XP、看四象限、翻日历。 */
async function questScenario(driver) {
  const { frame, sleep: wait } = driver;

  const setup = async () => {
    await frame(
      `__promo.boot({ theme: 'paper', adventure: true, quadrant: true, hash: '#/quests' })`,
    );
    await frame(`__promo.waitForText(__promo.appWin(), '冒险任务', 20000)`);
    await wait(900);
    await frame(`__promo.setScreen('full')`);
    await frame(
      `__promo.set({
         kicker: '待办 · 列表 / 四象限 / 日历',
         title: '我做了个待办，<br>做完<em>给经验</em>',
         beat: '一条待办，就是一次冒险',
       })`,
    );
    await frame(`__promo.showBrand(true)`);
    await wait(500);
  };

  const perform = async () => {
    await wait(600);
    await driver.typeSlow('app', '.quick-add-input', '把循环神经网络那一章看完', 62);
    await wait(500);
    await driver.keyOn('app', '.quick-add-input', 'Enter');
    await wait(1100);
    await frame(`__promo.set({ beat: '回车就进列表，按难度给经验' })`);
    await wait(900);

    // 勾掉刚添加的那条
    const ticked = await driver.inFrame(
      'app',
      `const rows = [...d.querySelectorAll('.task-row')];
       const row = rows.find((node) => node.innerText.includes('循环神经网络'));
       (row || rows[0])?.querySelector('.check')?.click();
       return Boolean(row);`,
    );
    console.log('[quest] 勾选新任务：', ticked);
    await wait(320);
    await frame(`__promo.set({ beat: '完成一条，经验直接进等级条' })`);
    await wait(1200);
    await driver.inFrame(
      'app',
      `const button = [...d.querySelectorAll('button')].find(
         (node) => ['继续', 'Continue'].includes(node.textContent.trim()),
       );
       button?.click();
       return true;`,
    );
    await wait(600);

    // 收起详情，四象限能铺满
    await driver.click('app', '.detail-close');
    await wait(500);
    await driver.click('app', '.view-seg .segmented-item:nth-child(3)');
    await wait(1400);
    await frame(`__promo.set({ beat: '四象限只是整理方式，不参与经验' })`);
    await wait(900);
    await driver.click('app', '.quadrant-cell:nth-child(2) .cell-title-btn');
    await wait(1500);

    // 日历
    await driver.click('app', '.view-seg .segmented-item:nth-child(2)');
    await wait(1500);
    await frame(`__promo.set({ beat: '哪天做完的，日历上都留着' })`);
    await wait(1900);

    // 收尾：回列表 → 点任务 → 开始专注 → 确认开始
    await driver.tapNav('冒险任务');
    await wait(500);
    await driver.click('app', '.task-row');
    await wait(600);
    await driver.tapText('开始专注');
    await wait(600);
    await driver.tapText('开始专注', '.modal button');
    await wait(900);
  };

  return { setup, perform };
}

/** 复习：揭晓、评分、下一张。 */
async function reviewScenario(driver) {
  const { frame, sleep: wait } = driver;

  const setup = async () => {
    await frame(
      `__promo.boot({ theme: 'paper', adventure: true, hash: '#/review' })`,
    );
    await frame(`__promo.waitForText(__promo.appWin(), '闪卡', 20000)`);
    const ready = await waitFor(
      () =>
        driver.inFrame(
          'app',
          `return Boolean(d.querySelector('.reveal-btn'));`,
        ),
      15000,
    );
    if (!ready) throw new Error('复习页没有待复习卡片');
    await wait(700);
    await frame(`__promo.setScreen('full')`);
    await frame(
      `__promo.set({
         kicker: '闪卡 · FSRS 调度',
         title: '什么时候复习，<br><em>我算好了</em>',
         beat: '到期多少，它自己会算',
       })`,
    );
    await frame(`__promo.showBrand(true)`);
    await wait(500);
  };

  const perform = async () => {
    await wait(800);
    await driver.click('app', '.reveal-btn');
    await wait(900);
    await frame(
      `__promo.set({ beat: '想不起来就点「忘记」，间隔会缩到最短' })`,
    );
    await wait(1500);
    await driver.click('app', '.rate-btn.is-hard');
    await wait(1300);

    await driver.click('app', '.reveal-btn');
    await wait(900);
    await frame(
      `__promo.set({ beat: '三个按钮，各给一个下次复习的间隔' })`,
    );
    await wait(1500);
    await driver.click('app', '.rate-btn.is-good');
    await wait(1400);
    await frame(`__promo.set({ beat: '记住的往后退，忘掉的往前排' })`);
    await wait(1400);

    // 收尾：点侧栏去便签
    await driver.tapNav('便签');
    await wait(900);
  };

  return { setup, perform };
}

/** 专注：倒计时归零直接进心流，不弹窗打断。 */
async function focusScenario(driver) {
  const { frame, run, sleep: wait } = driver;
  const PLANNED = 25 * 60 * 1000;
  const TITLE = '把这一章看完';

  const setup = async () => {
    await frame(
      `__promo.boot({
         theme: 'paper',
         adventure: true,
         hash: '#/focus',
       })`,
    );
    await frame(`__promo.waitForText(__promo.appWin(), '专注', 20000)`);
    const ready = await waitFor(
      () =>
        driver.inFrame(
          'app',
          `return d.body.innerText.includes('开始专注');`,
        ),
      30000,
    );
    console.log('[focus] 页面就绪：', ready);
    await frame(`__promo.setScreen('full')`);
    await wait(300);
    // 空状态会自动弹开始框，先收掉
    await driver.inFrame(
      'app',
      `const close = d.querySelector('.modal .close');
       close?.click();
       return Boolean(close);`,
    );
    await wait(600);

    // 走真实 start()：ticker、持久化、通知都是应用自己的；
    // 再把开始时间拨回 24 分钟前，镜头只拍最后 9 秒到心流。
    const injected = await driver.run(
      'app',
      `const host = document.querySelector('#app');
       const vueApp = host && host.__vue_app__;
       const pinia = vueApp && vueApp.config.globalProperties.$pinia;
       if (!pinia) return 'no-pinia';
       const store = pinia._s.get('focus');
       if (!store) return 'no-store:' + [...pinia._s.keys()].join(',');
       const plannedMs = ${PLANNED};
       const title = ${JSON.stringify(TITLE)};
       const started = await store.start({
         taskId: null,
         taskTitle: title,
         tags: [],
         mode: 'countdown',
         plannedMs,
       });
       if (!started) return 'start-failed';
       const timer = store.active;
       if (!timer) return 'no-timer';
       const now = Date.now();
       const startedAt = now - (plannedMs - 9000);
       timer.startedAt = startedAt;
       timer.segmentStart = startedAt;
       timer.segments = [];
       timer.lastSeenAt = now;
       timer.taskSpans = [{ at: startedAt, taskId: null, taskTitle: title, tags: [] }];
       store.syncNow();
       return 'ok';`,
    );
    console.log('[focus] 注入计时：', injected);
    const running = await waitFor(
      () =>
        driver.inFrame(
          'app',
          `return d.body.innerText.includes('结束本轮');`,
        ),
      8000,
    );
    console.log('[focus] 计时页就绪：', running);
    await wait(200);

    await frame(
      `__promo.set({
         kicker: '专注 · 番茄钟 / 心流',
         title: '番茄钟到点，<br><em>我没打断你</em>',
         beat: '大多数软件会在这里打断你',
       })`,
    );
    await frame(`__promo.showBrand(true)`);
    await wait(300);
  };

  const perform = async () => {
    await wait(1400);
    await frame(`__promo.set({ beat: '它只是安静地翻成「心流」' })`);
    await wait(2400);
    await frame(`__promo.set({ beat: '进度条收起，时钟改成往上走' })`);
    await wait(5200);
    await frame(
      `__promo.set({ beat: '多出来的时间单独记，不算成新一轮' })`,
    );
    await wait(4600);
    await frame(`__promo.set({ beat: '不是逼你停，是陪你多走一会' })`);
    await wait(3000);
    await frame(`__promo.set({ beat: '这一轮结束，再看它记了多少' })`);
    await wait(700);

    await driver.inFrame(
      'app',
      `const button = [...d.querySelectorAll('.focus-controls button')].find(
         (node) => node.textContent.trim() === '结束本轮',
       );
       button?.click();
       return Boolean(button);`,
    );
    await wait(700);
    const confirmHit = await driver.inFrame(
      'app',
      `const scope = d.querySelector('.modal') || d;
       const buttons = [...scope.querySelectorAll('button')];
       const target = buttons[buttons.length - 1];
       if (target) target.click();
       return target ? target.textContent.trim() : 'no-button';`,
    );
    console.log('[focus] 确认结束：', confirmHit);
    await wait(1700);
    await frame(`__promo.set({ keys: [], beat: '25 分钟、心流时长、经验，一笔一笔分开' })`);
    await wait(2400);

    // 收尾：专注页是沉浸模式（侧栏宽度为 0），先回到任务列表，再去卡组
    await driver.tapText('回到冒险任务');
    await wait(800);
    await driver.tapNav('卡组');
    await wait(900);
  };

  return { setup, perform };
}

/** 便签：进画布、拖一张、滚轮缩放。 */
async function notesScenario(driver) {
  const { frame, sleep: wait } = driver;

  const setup = async () => {
    await frame(
      `__promo.boot({ theme: 'paper', adventure: true, notes: true, hash: '#/notes' })`,
    );
    await frame(`__promo.waitForText(__promo.appWin(), '便签', 20000)`);
    await wait(900);
    await frame(`__promo.setScreen('full')`);

    // 点分组标题进自由画布
    const entered = await driver.inFrame(
      'app',
      `const title = d.querySelector('.note-lane-title');
       title?.click();
       return Boolean(title);`,
    );
    console.log('[notes] 进入画布：', entered);
    const ready = await waitFor(
      () =>
        driver.inFrame(
          'app',
          `return Boolean(d.querySelector('.note-free-card'));`,
        ),
      8000,
    );
    if (!ready) throw new Error('便签画布没有卡片');
    await wait(900);
    await frame(
      `__promo.set({
         kicker: '便签 · 自由画布',
         title: '我把便签，<br>摊成<em>一张桌</em>',
         beat: '拖到哪、放大到几倍，都是你的空间',
       })`,
    );
    await frame(`__promo.showBrand(true)`);
    await wait(600);
  };

  const perform = async () => {
    // 直接把指针事件派发进 iframe 的 realm：headless 里 CDP 的鼠标事件到不了内层文档
    const dragged = await driver.run(
      'app',
      `const card = document.querySelector('.note-free-card');
       if (!card) return 'no-card';
       const r = card.getBoundingClientRect();
       const x = r.left + r.width / 2;
       const y = r.top + r.height / 2;
       const make = (type, cx, cy) => new PointerEvent(type, {
         clientX: cx, clientY: cy, button: 0,
         buttons: type === 'pointerup' ? 0 : 1,
         pointerId: 1, isPrimary: true, bubbles: true, cancelable: true,
       });
       card.dispatchEvent(make('pointerdown', x, y));
       const dx = 150, dy = 120, steps = 30;
       let i = 0;
       const tick = () => {
         i += 1;
         const t = i / steps;
         const ease = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
         window.dispatchEvent(make('pointermove', x + dx * ease, y + dy * ease));
         if (i < steps) requestAnimationFrame(tick);
         else window.dispatchEvent(make('pointerup', x + dx, y + dy));
       };
       requestAnimationFrame(tick);
       return 'dragging';`,
    );
    console.log('[notes] 拖拽：', dragged);
    await wait(1400);
    await frame(`__promo.set({ beat: '按住就拖，位置会记住' })`);
    await wait(1200);

    // 滚轮缩放（同样在 iframe 里派发）
    await driver.run(
      'app',
      `const view = document.querySelector('.note-free-viewport');
       if (!view) return 'no-view';
       const r = view.getBoundingClientRect();
       const x = r.left + r.width / 2;
       const y = r.top + r.height / 2;
       for (let i = 0; i < 3; i += 1) {
         setTimeout(() => {
           view.dispatchEvent(new WheelEvent('wheel', {
             deltaY: -90, clientX: x, clientY: y, bubbles: true, cancelable: true,
           }));
         }, i * 110);
       }
       return 'zooming';`,
    );
    await wait(900);
    await frame(`__promo.set({ beat: '滚轮放大，字再小也看得清' })`);
    await wait(2200);
    await driver.run(
      'app',
      `const view = document.querySelector('.note-free-viewport');
       if (!view) return 'no-view';
       const r = view.getBoundingClientRect();
       const x = r.left + r.width / 2;
       const y = r.top + r.height / 2;
       for (let i = 0; i < 3; i += 1) {
         setTimeout(() => {
           view.dispatchEvent(new WheelEvent('wheel', {
             deltaY: 90, clientX: x, clientY: y, bubbles: true, cancelable: true,
           }));
         }, i * 110);
       }
       return 'zooming-out';`,
    );
    await wait(900);
    await frame(`__promo.set({ beat: '一张画布，就是一张想法的地图' })`);
    await wait(1200);

    // 收尾：点侧栏去成长
    await driver.tapNav('成长');
    await wait(900);
  };

  return { setup, perform };
}

/** 成长：活跃日历、学习曲线、专注分布一路扫过。 */
async function growthScenario(driver) {
  const { frame, sleep: wait } = driver;

  const scrollTo = (target, ms = 900) =>
    driver.inFrame(
      'app',
      `const box = [...d.querySelectorAll('.page-scroll, .app-main')]
         .find((node) => node.scrollHeight > node.clientHeight + 40) ||
         d.scrollingElement;
       box.style.scrollBehavior = 'smooth';
       const max = box.scrollHeight - box.clientHeight;
       const to = ${JSON.stringify(target)};
       box.scrollTop = Math.max(0, Math.min(max, to === 'end' ? max : Number(to) || 0));
       return { top: box.scrollTop, max };`,
    );

  const setup = async () => {
    await frame(
      `__promo.boot({ theme: 'paper', adventure: true, hash: '#/growth' })`,
    );
    await frame(`__promo.waitForText(__promo.appWin(), '成长', 20000)`);
    await wait(1400);
    await frame(`__promo.setScreen('full')`);
    await frame(
      `__promo.set({
         kicker: '成长 · 活跃 / 曲线 / 专注',
         title: '我把每一天，<br><em>都记下来</em>',
         beat: '任务、复习、专注，共用一套记录',
       })`,
    );
    await frame(`__promo.showBrand(true)`);
    await wait(600);
  };

  const perform = async () => {
    await wait(900);
    await frame(`__promo.set({ beat: '366 天活跃日历，哪天断过一清二楚' })`);
    await wait(1800);

    await scrollTo(760, 1000);
    await wait(1200);
    await frame(`__promo.set({ beat: '学习节奏和遗忘曲线，是同一批数据算的' })`);
    await wait(2000);

    await scrollTo(1500, 900);
    await wait(1400);
    await frame(`__promo.set({ beat: '一天里几点最专注，它也记着' })`);
    await wait(1900);

    // 收尾：点侧栏去便签
    await driver.tapNav('便签');
    await wait(900);
  };

  return { setup, perform };
}

/** 卡组：同一份卡片的三种看法（列表 / 思维导图 / 城镇）。 */
async function deckScenario(driver) {
  const { frame, run, sleep: wait } = driver;

  const sceneLookup = `
    const host = document.querySelector('.town-view');
    const inst = host && host.__vueParentComponent;
    const raw = inst && inst.setupState && inst.setupState.scene;
    const s = raw && raw.value ? raw.value : raw;
    if (!s) return 'no-scene';
  `;

  const dolly = (zoom, ms) =>
    run(
      'app',
      `${sceneLookup}
       const cam = s.camera, ctl = s.controls;
       const from = cam.zoom, to = ${zoom};
       const t0 = performance.now();
       const tick = () => {
         const t = Math.min(1, (performance.now() - t0) / ${ms});
         const e = 1 - Math.pow(1 - t, 3);
         cam.zoom = from + (to - from) * e;
         cam.updateProjectionMatrix();
         ctl.update();
         if (t < 1) requestAnimationFrame(tick);
       };
       tick();
       return 'dolly';`,
    );

  const orbit = (radians, ms) =>
    run(
      'app',
      `${sceneLookup}
       const cam = s.camera, ctl = s.controls;
       const center = ctl.target.clone();
       const radius = Math.hypot(cam.position.x - center.x, cam.position.z - center.z);
       const start = Math.atan2(cam.position.x - center.x, cam.position.z - center.z);
       const t0 = performance.now();
       ctl.enabled = false;
       const tick = () => {
         const t = Math.min(1, (performance.now() - t0) / ${ms});
         const e = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
         const a = start + e * ${radians};
         cam.position.x = center.x + Math.sin(a) * radius;
         cam.position.z = center.z + Math.cos(a) * radius;
         cam.lookAt(center);
         ctl.update();
         if (t < 1) requestAnimationFrame(tick);
         else ctl.enabled = true;
       };
       tick();
       return 'orbit';`,
    );

  const view = (index) =>
    driver.click('app', `.view-seg .segmented-item:nth-child(${index})`);

  const setup = async () => {
    await frame(
      `__promo.boot({ theme: 'paper', adventure: true, hash: '#/decks' })`,
    );
    await frame(`__promo.waitForText(__promo.appWin(), '卡组', 20000)`);
    await wait(900);
    await frame(`__promo.setScreen('full')`);

    // 先把城镇预热一遍（资源加载慢），再退回列表等开拍
    await view(3);
    await waitFor(
      () =>
        driver.inFrame(
          'app',
          `return Boolean(d.querySelector('.town-canvas'));`,
        ),
      20000,
    );
    await wait(3200);
    await run(
      'app',
      `${sceneLookup}
       s.setHour(21.4);
       return 'night';`,
    );
    await view(1);
    await wait(700);

    await frame(
      `__promo.set({
         kicker: '卡组 · 列表 / 导图 / 城镇',
         title: '我做了一张<br><em>会变形</em>的地图',
         beat: '列表是章节和卡片',
       })`,
    );
    await frame(`__promo.showBrand(true)`);
    await wait(400);
  };

  const perform = async () => {
    await wait(900);
    await frame(`__promo.set({ beat: '列表是章节和卡片' })`);
    await wait(1400);

    await view(2);
    await wait(1400);
    // 导图默认 100%，先缩两格让整张图进画面
    await driver.inFrame(
      'app',
      `const tools = [...d.querySelectorAll('.mindmap-tool')];
       tools[0]?.click();
       tools[0]?.click();
       return tools.length;`,
    );
    await wait(1200);
    await frame(`__promo.set({ beat: '思维导图把章节连成线' })`);
    await wait(1600);

    await view(3);
    await waitFor(
      () =>
        driver.inFrame(
          'app',
          `return Boolean(d.querySelector('.town-canvas'));`,
        ),
      8000,
    );
    await wait(600);
    await run(
      'app',
      `${sceneLookup}
       s.setHour(21.4);
       return 'night';`,
    );
    await frame(`__promo.set({ beat: '城镇里，每学一章就长出一栋楼' })`);
    await dolly(1.25, 4200);
    await orbit(0.3, 4600);
    await wait(4600);
    await frame(`__promo.set({ beat: '灰掉的，是你正在遗忘的部分' })`);
    await wait(1800);

    await driver.tapNav('闪卡训练');
    await wait(900);
  };

  return { setup, perform };
}

const SCENARIOS = {
  town: { build: townScenario },
  deck: { build: deckScenario },
  switcher: { build: switcherScenario },
  quest: { build: questScenario },
  review: { build: reviewScenario },
  focus: { build: focusScenario },
  notes: { build: notesScenario },
  growth: { build: growthScenario },
};

async function main() {
  const only = (process.argv[2] ?? 'all').toLowerCase();
  const names = Object.keys(SCENARIOS).filter(
    (name) => only === 'all' || only === name,
  );
  if (names.length === 0) {
    console.error(`未知剧本：${only}（可选 ${Object.keys(SCENARIOS).join(' / ')} / all）`);
    process.exit(1);
  }

  if (!(await waitForHttp(BASE))) {
    console.error(`开发服务器没起来：${BASE}\n先跑 npm run dev -- --port 1421 --strictPort`);
    process.exit(1);
  }

  await fs.mkdir(OUT_DIR, { recursive: true });
  const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'ld-promo-chrome-'));
  const chrome = spawn(CHROME, chromeFlags(profile), { stdio: 'ignore' });

  let client;
  try {
    await waitForHttp(`http://127.0.0.1:${PORT}/json/version`);
    const targets = await (
      await fetch(`http://127.0.0.1:${PORT}/json/list`)
    ).json();
    const page = targets.find((target) => target.type === 'page');
    if (!page) throw new Error('没有找到 Chrome 页面');

    client = connect(page.webSocketDebuggerUrl);
    await client.ready;
    await client.send('Page.enable');
    await client.send('Runtime.enable');
    await client.send('Emulation.setDeviceMetricsOverride', {
      width: 1080,
      height: 1920,
      deviceScaleFactor: 1,
      mobile: false,
    });

    const driver = createDriver(client.send);

    await client.send('Page.navigate', {
      url: `${BASE}/docs/promo/frame.html`,
    });
    await waitFor(
      async () =>
        (await driver.evaluate('typeof window.__promo === "object"')) === true,
      20000,
    );
    await sleep(400);

    for (const name of names) {
      console.log(`[promo] 录制 ${name} …`);
      const { setup, perform } = await SCENARIOS[name].build(driver);
      await record(driver, { name, setup, perform, preview: PREVIEW });
      // 每个剧本重新载入画框，清掉上一个的 iframe 状态
      await client.send('Page.navigate', {
        url: `${BASE}/docs/promo/frame.html`,
      });
      await waitFor(
        async () =>
          (await driver.evaluate('typeof window.__promo === "object"')) ===
          true,
        20000,
      );
      await sleep(500);
    }
  } finally {
    client?.ws.close();
    chrome.kill();
    await fs.rm(profile, { recursive: true, force: true }).catch(() => {});
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
