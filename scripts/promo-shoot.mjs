/**
 * 按句录制：画面字幕 = 旁白原文。
 *
 * 前置：
 *   npm run dev -- --port 1421 --strictPort
 *   node scripts/promo-voice.mjs        # 一次生成整段旁白并切句
 *
 * 用法：
 *   node scripts/promo-shoot.mjs quest|focus|deck|review|notes|desktop|growth|all
 *
 * 每句的时长来自 beats.json，剧本按这个时长把字幕留在画面上，
 * 录完再把该句音频贴到它出现的时刻——所以听得到的就是看到的。
 */
import { spawn } from 'node:child_process';
import { readFileSync, mkdirSync } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const BASE = process.env.DOCS_BASE_URL ?? 'http://localhost:1421';
const PORT = 9227;
const CHROME =
  process.env.CHROME_PATH ?? 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const OUT_DIR = path.resolve('shots/promo');
const TTS_DIR = path.join(OUT_DIR, '.tts');
const FRAME_MS = 62;
const AUDIO_LEAD = 0.06;

const BEATS = JSON.parse(
  readFileSync(path.join(TTS_DIR, 'beats.json'), 'utf8'),
).beats.reduce((map, beat) => {
  map[beat.id] = beat;
  return map;
}, {});

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitFor(fn, timeout = 20000, interval = 120) {
  const started = Date.now();
  while (Date.now() - started < timeout) {
    if (await fn()) return true;
    await sleep(interval);
  }
  return false;
}

async function waitForHttp(url, timeout = 20000) {
  return waitFor(async () => {
    try {
      return (await fetch(url)).ok;
    } catch {
      return false;
    }
  }, timeout);
}

function connect(url) {
  const ws = new WebSocket(url);
  let id = 0;
  const pending = new Map();
  const ready = new Promise((resolve, reject) => {
    ws.addEventListener('open', () => resolve());
    ws.addEventListener('error', reject);
  });
  ws.addEventListener('message', (event) => {
    const message = JSON.parse(event.data);
    const entry = pending.get(message.id);
    if (!entry) return;
    pending.delete(message.id);
    message.error ? entry.reject(new Error(message.error.message)) : entry.resolve(message.result);
  });
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      id += 1;
      pending.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params }));
    });
  return { ws, ready, send };
}

function createDriver(send) {
  const evaluate = async (expression) => {
    const result = await Promise.race([
      send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }),
      new Promise((_, reject) =>
        setTimeout(() => reject(new Error(`evaluate 超时: ${expression.slice(0, 80)}`)), 60000),
      ),
    ]);
    if (result.exceptionDetails) {
      throw new Error(
        result.exceptionDetails.exception?.description ?? result.exceptionDetails.text ?? 'evaluate failed',
      );
    }
    return result.result?.value;
  };

  const inFrame = (win, body) =>
    evaluate(`(async () => {
      const w = __promo.$(${JSON.stringify(win)}).contentWindow;
      const d = w.document;
      ${body}
    })()`);

  const run = (win, body) =>
    evaluate(`(async () => {
      const w = __promo.$(${JSON.stringify(win)}).contentWindow;
      const fn = new w.Function('return (async () => {' + ${JSON.stringify(body)} + '})()');
      return await fn();
    })()`);

  const click = (win, selector) =>
    inFrame(win, `const el = d.querySelector(${JSON.stringify(selector)});
      if (!el) return false; el.click(); return true;`);

  const typeSlow = async (win, selector, value, perChar = 62) => {
    await inFrame(win, `const el = d.querySelector(${JSON.stringify(selector)});
      if (!el) return false; el.focus(); el.value = '';
      el.dispatchEvent(new Event('input', { bubbles: true })); return true;`);
    let typed = '';
    for (const char of value) {
      typed += char;
      await inFrame(win, `const el = d.querySelector(${JSON.stringify(selector)});
        if (!el) return false; el.value = ${JSON.stringify(typed)};
        el.dispatchEvent(new Event('input', { bubbles: true })); return true;`);
      await sleep(perChar);
    }
  };

  const keyOn = (win, selector, keyName) =>
    run(win, `const el = document.querySelector(${JSON.stringify(selector)});
      if (!el) return false; el.focus();
      el.dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(keyName)}, code: ${JSON.stringify(keyName)}, bubbles: true, cancelable: true }));
      const form = el.closest('form'); if (form) form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      return true;`);

  /** 找按钮：先按文字，再按 aria-label 包含。 */
  const tapText = async (text, selector = 'button', mode = 'text') => {
    const moved = await evaluate(
      `__promo.cursorToText(${JSON.stringify(text)}, ${JSON.stringify(selector)}, 480, ${JSON.stringify(mode)})`,
    ).catch(() => false);
    if (moved) {
      await sleep(160);
      await evaluate('__promo.cursorClick()');
      await sleep(100);
    }
    const clicked = await inFrame(
      win_(),
      `const target = [...d.querySelectorAll(${JSON.stringify(selector)})].find((node) =>
         ${mode === 'aria'
           ? `(node.getAttribute('aria-label') ?? '').includes(${JSON.stringify(text)})`
           : `node.textContent.replace(/\\s+/g, '') === ${JSON.stringify(text)}`});
       target?.click();
       return Boolean(target);`,
    );
    await sleep(420);
    return clicked;
  };
  let currentWin = 'app';
  const win_ = () => currentWin;
  const tapTextIn = (win, ...args) => {
    currentWin = win;
    return tapText(...args);
  };

  const tapNav = async (label, moveMs = 560, settle = 820) => {
    const moved = await evaluate(`__promo.cursorToNav(${JSON.stringify(label)}, ${moveMs})`);
    if (!moved) return false;
    await sleep(160);
    await evaluate('__promo.cursorClick()');
    await sleep(100);
    await inFrame(
      'app',
      `const link = [...d.querySelectorAll('.nav-item')].find((node) =>
         node.querySelector('.nav-label')?.textContent.trim() === ${JSON.stringify(label)} &&
         node.getBoundingClientRect().width > 0);
       link?.click(); return Boolean(link);`,
    );
    await sleep(settle);
    return true;
  };

  const keycap = async (keys, hold = 130) => {
    for (const label of keys) {
      await evaluate(`__promo.keycap(${JSON.stringify(label)}, true)`);
      await sleep(hold);
      await evaluate(`__promo.keycap(${JSON.stringify(label)}, false)`);
      await sleep(60);
    }
  };

  /** 往某个 frame 的 window 上派发按键（切换器监听的是 window）。 */
  const press = (win, keyName, extra = {}) =>
    run(
      win,
      `const opts = Object.assign({
         key: ${JSON.stringify(keyName)},
         code: ${JSON.stringify(keyName)},
         bubbles: true,
         cancelable: true,
       }, ${JSON.stringify(extra)});
       window.dispatchEvent(new KeyboardEvent('keydown', opts));
       return true;`,
    );

  return { send, evaluate, inFrame, run, click, typeSlow, keyOn, tapText, tapTextIn, tapNav, keycap, press, sleep };
}

/* ---------------- 录制 ---------------- */

async function record(driver, { name, setup, perform }) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), `shoot-${name}-`));
  await setup();
  await driver.sleep(250);
  await driver.evaluate('__promo.play()');

  const ctx = { clock: 0, audio: [] };
  const say = async (id, action, pad = 0.32) => {
    const beat = BEATS[id];
    if (!beat) throw new Error(`缺少旁白：${id}`);
    const started = Date.now();
    await driver.evaluate(`__promo.set({ beat: ${JSON.stringify(beat.text)} })`);
    ctx.audio.push({ file: beat.file, at: (started - ctx.clock) / 1000 });
    if (action) await action();
    const rest = beat.duration + pad - (Date.now() - started) / 1000;
    if (rest > 0) await driver.sleep(rest * 1000);
  };

  const frames = [];
  let active = true;
  const loop = (async () => {
    while (active) {
      const tick = Date.now();
      const shot = await driver.send('Page.captureScreenshot', {
        format: 'jpeg',
        quality: 92,
        fromSurface: true,
        captureBeyondViewport: false,
        optimizeForSpeed: true,
      });
      frames.push(shot.data);
      const wait = FRAME_MS - (Date.now() - tick);
      if (wait > 0) await driver.sleep(wait);
    }
  })();

  ctx.clock = Date.now();
  const started = Date.now();
  try {
    await perform({ say, driver });
  } catch (error) {
    console.error(`[${name}] 剧本出错：`, error.stack ?? error.message);
  }
  active = false;
  await loop;
  const elapsed = (Date.now() - started) / 1000;
  const fps = Math.max(8, Math.min(26, frames.length / elapsed));

  for (let i = 0; i < frames.length; i += 1) {
    await fs.writeFile(path.join(dir, `f${String(i).padStart(5, '0')}.jpg`), Buffer.from(frames[i], 'base64'));
  }

  const raw = path.join(dir, 'raw.mp4');
  await new Promise((resolve, reject) => {
    const child = spawn(
      'ffmpeg',
      ['-y', '-v', 'error', '-framerate', fps.toFixed(2), '-i', path.join(dir, 'f%05d.jpg'),
        '-vf', 'fps=24,format=yuv420p', '-c:v', 'libx264', '-preset', 'medium', '-crf', '20', raw],
      { stdio: 'inherit' },
    );
    child.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg ${code}`))));
  });

  const audio = ctx.audio
    .map((item) => ({ ...item, at: Math.max(0, item.at - AUDIO_LEAD) }))
    .sort((a, b) => a.at - b.at);
  const out = path.join(OUT_DIR, `${name}.mp4`);
  const videoDuration = await new Promise((resolve) => {
    const child = spawn('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', raw]);
    let text = '';
    child.stdout.on('data', (chunk) => (text += chunk));
    child.on('exit', () => resolve(Number(text.trim()) || elapsed));
  });

  if (audio.length === 0) {
    await fs.copyFile(raw, out);
  } else {
    const inputs = audio.flatMap((item) => ['-i', path.join(OUT_DIR, item.file)]);
    const delays = audio
      .map((item, i) => `[${i + 1}:a]adelay=${Math.round(item.at * 1000)}:all=1[a${i}]`)
      .join(';');
    const mix = `${audio.map((_, i) => `[a${i}]`).join('')}amix=inputs=${audio.length}:normalize=0:dropout_transition=0,apad[aout]`;
    await new Promise((resolve, reject) => {
      const child = spawn(
        'ffmpeg',
        ['-y', '-v', 'error', '-i', raw, ...inputs, '-filter_complex', `${delays};${mix}`,
          '-map', '0:v', '-map', '[aout]', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '160k',
          '-t', videoDuration.toFixed(3), out],
        { stdio: 'inherit' },
      );
      child.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg ${code}`))));
    });
  }

  const stat = await fs.stat(out);
  console.log(
    `[shoot] ${name.padEnd(8)} ${elapsed.toFixed(1)}s · ${audio.length} 句 · ${(stat.size / 1048576).toFixed(2)} MB`,
  );
  await fs.rm(dir, { recursive: true, force: true });
}

/* ---------------- 各段剧本 ---------------- */

const TITLES = {
  quest: ['待办 · 列表 / 四象限 / 日历', '我做了个待办，<br>做完<em>给经验</em>'],
  focus: ['专注 · 番茄钟 / 心流', '番茄钟到点，<br><em>我没打断你</em>'],
  deck: ['卡组 · 列表 / 导图 / 城镇', '我做了一张<br><em>会变形</em>的地图'],
  review: ['闪卡 · FSRS 调度', '什么时候复习，<br><em>我算好了</em>'],
  notes: ['便签 · 画布与编辑', '我把便签，<br>摊成<em>一张桌</em>'],
  desktop: ['桌面窗口 · 全局快捷键', '不打开主窗口，<br><em>也能干活</em>'],
  growth: ['成长 · 活跃 / 曲线 / 专注', '我把每一天，<br><em>都记下来</em>'],
  outro: ['开源 · 本地优先', '@ListDungeon<br><em>GitHub 搜 ListDungeon</em>'],
};

const boot = (driver, hash, extra = {}) =>
  driver.evaluate(
    `__promo.boot(${JSON.stringify({ theme: 'paper', adventure: true, hash, ...extra })})`,
  );

async function prepare(driver, name, hash, extra = {}) {
  await boot(driver, hash, extra);
  await driver.evaluate(`__promo.waitForText(__promo.appWin(), 'ListDungeon', 25000)`);
  await driver.sleep(900);
  await driver.evaluate(`__promo.setScreen('full')`);
  const [kicker, title] = TITLES[name];
  await driver.evaluate(
    `__promo.set({ kicker: ${JSON.stringify(kicker)}, title: ${JSON.stringify(title)} })`,
  );
  await driver.evaluate(`__promo.showBrand(true)`);
  await driver.sleep(300);
}

const scenarios = {
  quest: () => ({
    setup: (driver) => prepare(driver, 'quest', '#/quests', { quadrant: true }),
    perform: async ({ say, driver }) => {
      await say('q1', async () => {
        await driver.sleep(700);
        await driver.typeSlow('app', '.quick-add-input', '把循环神经网络那一章看完', 58);
      });
      await say('q2', async () => {
        await driver.keyOn('app', '.quick-add-input', 'Enter');
        await driver.sleep(600);
        await driver.inFrame(
          'app',
          `const rows = [...d.querySelectorAll('.task-row')];
           const row = rows.find((node) => node.innerText.includes('循环神经网络'));
           (row || rows[0])?.querySelector('.check')?.click(); return true;`,
        );
        await driver.sleep(900);
        await driver.inFrame(
          'app',
          `const button = [...d.querySelectorAll('button')].find((n) => ['继续','Continue'].includes(n.textContent.trim()));
           button?.click(); return true;`,
        );
      });
      await say('q3', async () => {
        await driver.click('app', '.detail-close');
        await driver.sleep(260);
        await driver.click('app', '.view-seg .segmented-item:nth-child(3)');
        await driver.sleep(420);
        await driver.click('app', '.quadrant-cell:nth-child(2) .cell-title-btn');
      });
      await say('q4', async () => {
        await driver.click('app', '.view-seg .segmented-item:nth-child(2)');
      });
      // 桥到专注：回列表 → 点任务 → 开始专注 → 确认
      await driver.tapNav('冒险任务');
      await driver.click('app', '.task-row');
      await driver.sleep(420);
      await driver.tapTextIn('app', '开始专注');
      await driver.sleep(320);
      await driver.tapTextIn('app', '开始专注', '.modal button');
      await driver.sleep(700);
    },
  }),

  focus: () => ({
    setup: async (driver) => {
      await prepare(driver, 'focus', '#/focus');
      await waitFor(
        () => driver.inFrame('app', `return d.body.innerText.includes('开始专注');`),
        25000,
      );
      await driver.inFrame(
        'app',
        `const close = d.querySelector('.modal .close'); close?.click(); return true;`,
      );
      await driver.sleep(400);
    },
    perform: async ({ say, driver }) => {
      // 按 f1 的长度决定还剩几秒，让归零落在 f2 开头
      const remaining = Math.round((BEATS.f1.duration + 0.7) * 1000);
      await driver.run(
        'app',
        `const host = document.querySelector('#app');
         const pinia = host.__vue_app__.config.globalProperties.$pinia;
         const store = pinia._s.get('focus');
         const plannedMs = 25 * 60 * 1000;
         const started = await store.start({ taskId: null, taskTitle: '把这一章看完', tags: [], mode: 'countdown', plannedMs });
         if (!started) return 'start-failed';
         const timer = store.active;
         const now = Date.now();
         const startedAt = now - (plannedMs - ${remaining});
         timer.startedAt = startedAt;
         timer.segmentStart = startedAt;
         timer.segments = [];
         timer.lastSeenAt = now;
         timer.taskSpans = [{ at: startedAt, taskId: null, taskTitle: '把这一章看完', tags: [] }];
         store.syncNow();
         return 'ok';`,
      );
      await driver.sleep(150);
      await say('f1');
      await say('f2');
      await say('f3');
      // 结算
      await driver.inFrame(
        'app',
        `const b = [...d.querySelectorAll('.focus-controls button')].find((n) => n.textContent.trim() === '结束本轮');
         b?.click(); return true;`,
      );
      await driver.sleep(600);
      await driver.inFrame(
        'app',
        `const buttons = [...(d.querySelector('.modal') || d).querySelectorAll('button')];
         buttons[buttons.length - 1]?.click(); return true;`,
      );
      await driver.sleep(1500);
      await driver.tapTextIn('app', '回到冒险任务');
      await driver.sleep(700);
      await driver.tapNav('卡组');
    },
  }),

  deck: () => ({
    setup: async (driver) => {
      await prepare(driver, 'deck', '#/decks');
      // 预热城镇
      await driver.click('app', '.view-seg .segmented-item:nth-child(3)');
      await waitFor(
        () => driver.inFrame('app', `return Boolean(d.querySelector('.town-canvas'));`),
        20000,
      );
      await driver.sleep(3200);
      await driver.run(
        'app',
        `const host = document.querySelector('.town-view');
         const inst = host && host.__vueParentComponent;
         const raw = inst && inst.setupState && inst.setupState.scene;
         const s = raw && raw.value ? raw.value : raw;
         s?.setHour?.(21.4);
         return 'ok';`,
      );
      await driver.click('app', '.view-seg .segmented-item:nth-child(1)');
      await driver.sleep(600);
    },
    perform: async ({ say, driver }) => {
      await say('d1');
      await say('d2', async () => {
        await driver.inFrame(
          'app',
          `const list = d.querySelector('.card-list, .deck-cards, .page-scroll');
           if (list) list.scrollTop = 160; return true;`,
        );
      });
      await say('d3', async () => {
        await driver.click('app', '.view-seg .segmented-item:nth-child(2)');
        await driver.sleep(600);
        await driver.inFrame(
          'app',
          `const tools = [...d.querySelectorAll('.mindmap-tool')];
           tools[0]?.click(); tools[0]?.click(); return true;`,
        );
      });
      await say('d4', async () => {
        await driver.click('app', '.view-seg .segmented-item:nth-child(3)');
        await waitFor(
          () => driver.inFrame('app', `return Boolean(d.querySelector('.town-canvas'));`),
          8000,
        );
        await driver.sleep(900);
        await driver.run(
          'app',
          `const host = document.querySelector('.town-view');
           const inst = host && host.__vueParentComponent;
           const raw = inst && inst.setupState && inst.setupState.scene;
           const s = raw && raw.value ? raw.value : raw;
           if (!s) return 'no-scene';
           try { s.setHour(21.4); } catch { return 'hour-failed'; }
           const cam = s.camera, ctl = s.controls;
           const center = ctl.target.clone();
           const radius = Math.hypot(cam.position.x - center.x, cam.position.z - center.z);
           const start = Math.atan2(cam.position.x - center.x, cam.position.z - center.z);
           const t0 = performance.now();
           ctl.enabled = false;
           const tick = () => {
             const t = Math.min(1, (performance.now() - t0) / 2600);
             const e = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
             const a = start + e * 0.26;
             cam.position.x = center.x + Math.sin(a) * radius;
             cam.position.z = center.z + Math.cos(a) * radius;
             cam.lookAt(center); ctl.update();
             if (t < 1) requestAnimationFrame(tick); else ctl.enabled = true;
           };
           tick();
           return 'orbit';`,
        );
      });
      await driver.tapNav('闪卡训练');
    },
  }),

  review: () => ({
    setup: async (driver) => {
      await prepare(driver, 'review', '#/review');
      await waitFor(
        () => driver.inFrame('app', `return Boolean(d.querySelector('.reveal-btn'));`),
        15000,
      );
    },
    perform: async ({ say, driver }) => {
      await say('r1');
      await say('r2', async () => {
        await driver.click('app', '.reveal-btn');
        await driver.sleep(500);
        await driver.click('app', '.rate-btn.is-hard');
      });
      await say('r3', async () => {
        await driver.click('app', '.reveal-btn');
      });
      await driver.tapNav('便签');
    },
  }),

  notes: () => ({
    setup: async (driver) => {
      await prepare(driver, 'notes', '#/notes', { notes: true });
    },
    perform: async ({ say, driver }) => {
      await say('n1');
      await say('n2', async () => {
        await driver.inFrame('app', `d.querySelector('.note-lane-title')?.click(); return true;`);
        await waitFor(
          () => driver.inFrame('app', `return Boolean(d.querySelector('.note-free-card'));`),
          8000,
        );
        await driver.sleep(260);
        await driver.run(
          'app',
          `const card = document.querySelector('.note-free-card');
           if (!card) return 'no-card';
           const r = card.getBoundingClientRect();
           const x = r.left + r.width / 2, y = r.top + r.height / 2;
           const make = (type, cx, cy) => new PointerEvent(type, {
             clientX: cx, clientY: cy, button: 0, buttons: type === 'pointerup' ? 0 : 1,
             pointerId: 1, isPrimary: true, bubbles: true, cancelable: true });
           card.dispatchEvent(make('pointerdown', x, y));
           let i = 0; const steps = 18, dx = 120, dy = 90;
           const tick = () => {
             i += 1;
             const t = i / steps;
             const e = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
             window.dispatchEvent(make('pointermove', x + dx * e, y + dy * e));
             if (i < steps) requestAnimationFrame(tick);
             else window.dispatchEvent(make('pointerup', x + dx, y + dy));
           };
           requestAnimationFrame(tick);
           return 'drag';`,
        );
      });
      await say('n3', async () => {
        await driver.inFrame(
          'app',
          `const card = d.querySelector('.note-free-card .note-free-body') || d.querySelector('.note-free-card');
           card?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true }));
           return Boolean(card);`,
        );
        const opened = await waitFor(
          () => driver.inFrame('app', `return Boolean(d.querySelector('.note-editor-dialog'));`),
          6000,
        );
        if (opened) {
          await driver.sleep(500);
          const openedDraw = await driver.inFrame(
            'app',
            `const b = [...d.querySelectorAll('.note-editor-dialog button')].find(
               (n) => (n.getAttribute('aria-label') || '') === '画布');
             if (!b) return false;
             b.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
             b.click();
             return true;`,
          );
          console.log('[notes] 画布按钮：', openedDraw);
          await driver.sleep(300);
          // 选中箭头工具再画
          await driver.inFrame(
            'app',
            `const b = [...d.querySelectorAll('.draw-toolbar button')].find(
               (n) => (n.getAttribute('aria-label') || n.title || '').includes('箭头'));
             b?.click();
             return Boolean(b);`,
          );
          await driver.sleep(300);
          await driver.sleep(600);
          await driver.run(
            'app',
            `const canvas = document.querySelector('.draw-canvas');
             if (!canvas) return 'no-canvas';
             // 合成指针没有真实 pointerId，先屏蔽指针捕获，否则会抛错中断
             const noop = () => {};
             const origSet = canvas.setPointerCapture;
             canvas.setPointerCapture = noop;
             canvas.releasePointerCapture = noop;
             canvas.hasPointerCapture = () => false;
             const r = canvas.getBoundingClientRect();
             const sx = r.left + r.width * 0.3, sy = r.top + r.height * 0.62;
             const ex = r.left + r.width * 0.66, ey = r.top + r.height * 0.3;
             const make = (type, cx, cy) => new PointerEvent(type, {
               clientX: cx, clientY: cy, button: 0, buttons: type === 'pointerup' ? 0 : 1,
               pointerId: 1, isPrimary: true, bubbles: true, cancelable: true });
             canvas.dispatchEvent(make('pointerdown', sx, sy));
             let i = 0; const steps = 26;
             const tick = () => {
               i += 1;
               const t = i / steps;
               canvas.dispatchEvent(make('pointermove', sx + (ex - sx) * t, sy + (ey - sy) * t));
               if (i < steps) requestAnimationFrame(tick);
               else {
                 canvas.dispatchEvent(make('pointerup', ex, ey));
                 canvas.setPointerCapture = origSet;
               }
             };
             requestAnimationFrame(tick);
             return 'draw';`,
          );
          await driver.sleep(300);
          await driver.tapTextIn('app', '保存');
          await driver.sleep(400);
        }
      });
      await say('n4', async () => {
        await driver.inFrame(
          'app',
          `const save = [...d.querySelectorAll('.note-editor-dialog button')].find((n) => n.textContent.trim() === '保存');
           save?.click(); return Boolean(save);`,
        );
      });
      await driver.tapNav('冒险任务');
    },
  }),

  desktop: () => ({
    setup: async (driver) => {
      await prepare(driver, 'desktop', '#/quests');
      // 一个一个挂，确保每个小窗读到自己的模式
      await driver.evaluate(`localStorage.setItem('listdungeon.widgetMode', 'tasks'); true;`);
      await driver.evaluate(
        `(() => { const el = __promo.$('widget'); el.src = location.origin + '/widget.html?m=tasks&t=' + Date.now(); return true; })()`,
      );
      await waitFor(
        () => driver.inFrame('widget', `return d.body.innerText.includes('全部');`),
        20000,
      );
      await driver.sleep(700);

      await driver.evaluate(`localStorage.setItem('listdungeon.widgetMode', 'focus'); true;`);
      await driver.evaluate(
        `(() => { const el = __promo.$('widget-focus'); el.src = location.origin + '/widget.html?m=focus&t=' + Date.now(); return true; })()`,
      );
      await waitFor(
        () => driver.inFrame('widget-focus', `return Boolean(d.querySelector('.widget-frame'));`),
        20000,
      );
      await driver.sleep(700);

      // 两个小窗都挂好后，直接调组件自己的 setMode，绕开 localStorage 抢键
      const modeOf = async (win, mode) => {
        const result = await driver.run(
          win,
          `const app = (document.querySelector('#widget') || document.querySelector('#app')).__vue_app__;
           const s = app && app._instance && app._instance.setupState;
           if (!s) return 'no-state';
           if (typeof s.setMode === 'function') s.setMode(${JSON.stringify(mode)});
           else if ('widgetMode' in s) s.widgetMode = ${JSON.stringify(mode)};
           else return 'no-mode';
           return String(s.widgetMode);`,
        );
        console.log(`[desktop] ${win} 模式：`, result);
        return result;
      };
      await modeOf('widget', 'tasks');
      await modeOf('widget-focus', 'focus');
      await driver.sleep(800);
      console.log(
        '[desktop] 待办窗文本：',
        await driver.inFrame('widget', `return d.body.innerText.replace(/\\s+/g, ' ').slice(0, 24);`),
      );

      // 只给专注窗灌会话，待办窗没有会话才不会被顶成专注面板
      await driver.run(
        'widget-focus',
        `const { getDatabase } = await import('/src/platform/db.ts');
         const { writeActiveFocus } = await import('/src/data/services/focusService.ts');
         const { ulid } = await import('/src/domain/ids.ts');
         const db = await getDatabase();
         const now = Date.now();
         const startedAt = now - 96000;
         await writeActiveFocus(db, {
           id: ulid(startedAt), phase: 'work', taskId: null, taskTitle: '把这一章看完',
           tags: [], mode: 'countdown', plannedMs: 25 * 60 * 1000, startedAt,
           segments: [], segmentStart: startedAt, lastSeenAt: now,
           taskSpans: [{ at: startedAt, taskId: null, taskTitle: '把这一章看完', tags: [] }],
         });
         return true;`,
      );
      await waitFor(
        () => driver.inFrame('widget-focus', `return d.body.innerText.includes('把这一章看完');`),
        8000,
      );

      await driver.evaluate(`(() => { const el = __promo.$('note-widget'); if (!el.src) el.src = location.origin + '/note.html'; return true; })()`);
      await waitFor(
        () => driver.inFrame('note-widget', `return Boolean(d.body && d.body.children.length);`),
        20000,
      );
      await driver.sleep(600);

      await driver.evaluate(`__promo.doc(__promo.$('widget')).body.style.background = 'transparent'; true;`);
      await driver.evaluate(`__promo.doc(__promo.$('note-widget')).body.style.background = 'transparent'; true;`);
      await driver.evaluate(`__promo.$('scrim').style.opacity = '1'; true;`);
      await driver.evaluate(`__promo.showWidgets(false)`);
      // 切换器先预热，快捷键那句直接弹出来
      await driver.evaluate(`__promo.openOverlay('', false)`);
      await driver.sleep(300);
    },
    perform: async ({ say, driver }) => {
      await say('w1', async () => {
        await driver.evaluate(`__promo.$('scrim').style.opacity = '1'; true;`);
        await driver.evaluate(`__promo.showWidgets(true)`);
      });
      await say('w2', async () => {
        await driver.inFrame(
          'widget',
          `const check = d.querySelector('.widget-task .widget-check') || d.querySelector('.widget-check');
           check?.click(); return Boolean(check);`,
        );
        await driver.evaluate(`__promo.syncWidgetHeight('widget'); true;`);
      });
      await say('w3', async () => {
        await driver.evaluate(`__promo.doc(__promo.$('note-widget')).body.style.background = 'transparent'; true;`);
        const rect = await driver.evaluate(
          `(() => { const r = __promo.$('note-widget').getBoundingClientRect();
             return { x: r.left, y: r.top, width: r.width, height: r.height }; })()`,
        );
        if (rect) {
          await driver.evaluate(
            `__promo.cursorTo(${(rect.x + rect.width * 0.3).toFixed(1)}, ${(rect.y + rect.height * 0.4).toFixed(1)}, 520)`,
          );
          await driver.sleep(260);
          await driver.evaluate('__promo.cursorClick()');
        }
      });
      await say('w4', async () => {
        // 先收起三个小窗，再按快捷键
        await driver.evaluate(`__promo.showWidgets(false); __promo.$('scrim').style.opacity = '0'; true;`);
        await driver.sleep(320);
        await driver.evaluate(`__promo.set({ keys: ['Ctrl', 'Alt', 'T'] })`);
        await driver.sleep(100);
        await driver.keycap(['Ctrl', 'Alt', 'T'], 130);
        await driver.evaluate(`__promo.openOverlay()`);
        await driver.sleep(420);
        // 上下键选任务
        await driver.press('overlay', 'ArrowDown');
        await driver.sleep(320);
        await driver.press('overlay', 'ArrowDown');
        await driver.sleep(320);
        // 数字键切分类：1 全部 / 2 重要且紧急
        await driver.press('overlay', '2');
        await driver.sleep(520);
        await driver.press('overlay', '1');
      });

      await say('w5', async () => {
        await driver.evaluate(`__promo.set({ keys: ['Enter'] })`);
        await driver.sleep(100);
        await driver.keycap(['Enter'], 120);
        await driver.sleep(260);
        await driver.evaluate(`__promo.closeOverlay()`);
        await driver.sleep(200);
        // 真机里回车会顺手弹出专注组件
        await driver.evaluate(
          `__promo.$('widget-focus').classList.add('is-in'); __promo.syncWidgetHeight('widget-focus'); true;`,
        );
      });

      await say('w6', async () => {
        await driver.evaluate(`__promo.$('widget-focus').classList.remove('is-in'); true;`);
        await driver.evaluate(`__promo.set({ keys: ['Ctrl', 'Alt', 'N'] })`);
        await driver.sleep(100);
        await driver.keycap(['Ctrl', 'Alt', 'N'], 120);
        await driver.evaluate(`__promo.openOverlay()`);
        await driver.sleep(420);
        await driver.inFrame(
          'overlay',
          `const tabs = [...d.querySelectorAll('.switcher-mode')];
           tabs[1]?.click();
           return tabs.length;`,
        );
      });

      await driver.sleep(900);
      await driver.keycap(['Enter'], 120);
      await driver.sleep(320);
      await driver.evaluate(`__promo.closeOverlay()`);
      await driver.sleep(400);
      await driver.evaluate(`__promo.set({ keys: [] })`);
      await driver.evaluate(`__promo.showWidgets(false)`);
      await driver.evaluate(`__promo.$('scrim').style.opacity = '0'; true;`);
      await driver.sleep(320);
      await driver.tapNav('成长');
    },
  }),

  outro: () => ({
    setup: async (driver) => {
      await boot(driver, '#/growth');
      await driver.evaluate(`__promo.waitForText(__promo.appWin(), 'ListDungeon', 25000)`);
      await driver.sleep(600);
      await driver.evaluate(`__promo.setScreen('full')`);
      await driver.evaluate(`__promo.endCard()`);
      const [kicker, title] = TITLES.outro;
      await driver.evaluate(
        `__promo.set({ kicker: ${JSON.stringify(kicker)}, title: ${JSON.stringify(title)} })`,
      );
      await driver.evaluate(`__promo.showBrand(true)`);
      await driver.sleep(400);
    },
    perform: async ({ say, driver }) => {
      await say('o1');
      await driver.sleep(1800);
      await driver.evaluate(`__promo.set({ keys: [] })`);
    },
  }),

  growth: () => ({
    setup: (driver) => prepare(driver, 'growth', '#/growth'),
    perform: async ({ say, driver }) => {
      await say('g1');
      await say('g2', async () => {
        await driver.inFrame(
          'app',
          `const box = [...d.querySelectorAll('.page-scroll, .app-main')].find((n) => n.scrollHeight > n.clientHeight + 40) || d.scrollingElement;
           box.style.scrollBehavior = 'smooth';
           box.scrollTop = box.scrollHeight - box.clientHeight;
           return true;`,
        );
      });
      await driver.sleep(600);
      await driver.inFrame(
        'app',
        `const box = [...d.querySelectorAll('.page-scroll, .app-main')].find((n) => n.scrollHeight > n.clientHeight + 40) || d.scrollingElement;
         box.scrollTop = 0; return true;`,
      );
    },
  }),
};

/* ---------------- 主流程 ---------------- */

async function main() {
  const only = (process.argv[2] ?? 'all').toLowerCase();
  const names = Object.keys(scenarios).filter((n) => only === 'all' || only === n);
  if (!names.length) {
    console.error(`未知段：${only}`);
    process.exit(1);
  }
  if (!(await waitForHttp(BASE))) {
    console.error('开发服务器没起来：npm run dev -- --port 1421 --strictPort');
    process.exit(1);
  }
  mkdirSync(OUT_DIR, { recursive: true });

  const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'shoot-chrome-'));
  const chrome = spawn(
    CHROME,
    ['--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`,
      '--no-first-run', '--no-default-browser-check', '--hide-scrollbars',
      '--force-device-scale-factor=1', '--use-angle=d3d11', '--enable-gpu', 'about:blank'],
    { stdio: 'ignore' },
  );

  let client;
  try {
    await waitForHttp(`http://127.0.0.1:${PORT}/json/version`);
    const targets = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
    const page = targets.find((t) => t.type === 'page');
    client = connect(page.webSocketDebuggerUrl);
    await client.ready;
    await client.send('Page.enable');
    await client.send('Runtime.enable');
    await client.send('Emulation.setDeviceMetricsOverride', {
      width: 1080, height: 1920, deviceScaleFactor: 1, mobile: false,
    });

    const driver = createDriver(client.send);
    for (const name of names) {
      const load = async () => {
        await client.send('Page.navigate', { url: `${BASE}/docs/promo/frame.html` });
        await waitFor(async () => (await driver.evaluate('typeof window.__promo === "object"')) === true);
        await driver.sleep(400);
      };
      await load();
      console.log(`[shoot] 录制 ${name} …`);
      const scenario = scenarios[name]();
      await record(driver, { name, setup: () => scenario.setup(driver), perform: scenario.perform });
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
