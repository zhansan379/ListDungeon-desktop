/**
 * 生成 README 用的演示 GIF。
 *
 * 前置：先运行 `npm run dev -- --port 1421 --strictPort`。
 * 脚本会启动 headless Chrome，通过 CDP 连续截图，再用 ffmpeg 合成 GIF。
 *
 * 用法：node scripts/capture-gifs.mjs [all|quests|review|widget] [zh|en]
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const BASE = process.env.DOCS_BASE_URL ?? 'http://localhost:1421';
const PORT = 9224;
const CHROME =
  process.env.CHROME_PATH ??
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const ONLY = process.argv[2];
const LOCALE = process.argv[3] === 'en' ? 'en' : 'zh';
const OUT_DIR = path.resolve('docs/screenshots', LOCALE);
const FRAME_MS = 90;
const isZh = LOCALE === 'zh';
const QUICK_TASK = isZh ? '整理本周复盘笔记' : 'Tidy the weekly review notes';
const FREE_FOCUS = isZh ? '自由专注' : 'Free focus';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor(fn, timeout = 10000, interval = 150) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    if (await fn()) return true;
    await sleep(interval);
  }
  return false;
}

async function waitForHttp(url, timeout = 10000) {
  return waitFor(async () => {
    try {
      const response = await fetch(url);
      return response.ok;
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

async function main() {
  await fs.mkdir(OUT_DIR, { recursive: true });
  const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'ld-gif-chrome-'));
  const chrome = spawn(
    CHROME,
    [
      '--headless=new',
      `--remote-debugging-port=${PORT}`,
      `--user-data-dir=${profile}`,
      '--no-first-run',
      '--disable-gpu',
      '--hide-scrollbars',
      '--force-device-scale-factor=1',
      'about:blank',
    ],
    { stdio: 'ignore' },
  );

  let client;
  const workDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ld-gif-frames-'));

  try {
    await waitForHttp(`http://127.0.0.1:${PORT}/json/version`);
    const targets = await (
      await fetch(`http://127.0.0.1:${PORT}/json/list`)
    ).json();
    const page = targets.find((target) => target.type === 'page');
    if (!page) throw new Error('No Chrome page target');

    client = connect(page.webSocketDebuggerUrl);
    await client.ready;
    const { send } = client;

    await send('Page.enable');
    await send('Runtime.enable');

    const evaluate = async (expression) => {
      const result = await send('Runtime.evaluate', {
        expression,
        awaitPromise: true,
        returnByValue: true,
      });
      if (result.exceptionDetails) {
        throw new Error(
          result.exceptionDetails.exception?.description ??
            result.exceptionDetails.text ??
            'evaluate failed',
        );
      }
      return result.result?.value;
    };

    let viewWidth = 1320;
    let viewHeight = 860;
    const viewport = async (width, height) => {
      viewWidth = width;
      viewHeight = height;
      await send('Emulation.setDeviceMetricsOverride', {
        width,
        height,
        deviceScaleFactor: 1,
        mobile: false,
      });
    };

    const navigate = async (url, settle = 1200) => {
      await send('Page.navigate', { url });
      await waitFor(
        async () => (await evaluate('document.readyState')) === 'complete',
      );
      await sleep(settle);
    };

    const waitForText = (text, timeout = 12000) =>
      waitFor(
        async () =>
          (await evaluate(
            `document.body.innerText.includes(${JSON.stringify(text)})`,
          )) === true,
        timeout,
      );

    const prepare = async () => {
      await viewport(1320, 860);
      await navigate(`${BASE}/#/quests`, 600);
      await evaluate(`
        localStorage.setItem('listdungeon.locale', ${JSON.stringify(isZh ? 'zh-CN' : 'en-US')});
        localStorage.setItem('listdungeon.adventureMode', '1');
        localStorage.setItem('listdungeon.quadrantEnabled', '1');
        localStorage.setItem('listdungeon.notesEnabled', '1');
        localStorage.setItem('listdungeon.widgetFocusAutoHide', '0');
        localStorage.setItem('listdungeon.widgetOpacity', '100');
      `);
      await send('Page.reload');
      await waitFor(
        async () => (await evaluate('document.readyState')) === 'complete',
      );
      await waitForText(isZh ? '冒险任务' : 'Turn Chapter 6 of CSAPP', 12000);
      await sleep(900);
    };

    const record = async (name, durationMs, action, scale = 0.6) => {
      const dir = path.join(workDir, name);
      await fs.mkdir(dir, { recursive: true });
      const frames = [];
      let active = true;
      const started = Date.now();

      const loop = (async () => {
        while (active) {
          const result = await send('Page.captureScreenshot', {
            format: 'png',
            fromSurface: true,
            captureBeyondViewport: false,
            clip: {
              x: 0,
              y: 0,
              width: viewWidth,
              height: viewHeight,
              scale,
            },
          });
          frames.push(result.data);
          await sleep(FRAME_MS);
        }
      })();

      try {
        await action();
      } catch (error) {
        console.error(`[record:${name}]`, error);
      }

      const remaining = durationMs - (Date.now() - started);
      if (remaining > 0) await sleep(remaining);
      active = false;
      await loop;

      const fps = Math.max(6, Math.min(15, frames.length / (durationMs / 1000)));
      for (let index = 0; index < frames.length; index += 1) {
        await fs.writeFile(
          path.join(dir, `f${String(index).padStart(4, '0')}.png`),
          Buffer.from(frames[index], 'base64'),
        );
      }

      const out = path.join(OUT_DIR, `${name}.gif`);
      const ffmpeg = spawn(
        'ffmpeg',
        [
          '-y',
          '-loglevel',
          'error',
          '-framerate',
          fps.toFixed(2),
          '-i',
          path.join(dir, 'f%04d.png'),
          '-vf',
          'split[a][b];[a]palettegen=max_colors=192:stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=3:diff_mode=rectangle',
          '-loop',
          '0',
          out,
        ],
        { stdio: 'inherit' },
      );
      await new Promise((resolve, reject) => {
        ffmpeg.on('exit', (code) =>
          code === 0 ? resolve() : reject(new Error(`ffmpeg exited ${code}`)),
        );
      });
      const stat = await fs.stat(out);
      console.log(
        `[gif] ${out} · ${frames.length} frames · ${(stat.size / 1024 / 1024).toFixed(2)} MB`,
      );
      await fs.rm(dir, { recursive: true, force: true });
    };

    const run = (name) => !ONLY || ONLY === 'all' || ONLY === name;

    if (run('quests')) {
      await prepare();
      await viewport(1320, 860);
      await navigate(`${BASE}/#/quests`, 1000);
      await evaluate("document.querySelectorAll('.task-row')[0]?.click()");
      await sleep(500);

      await record('quests', 10000, async () => {
        await sleep(700);

        await evaluate(`(() => {
          const input = document.querySelector('.quick-add-input');
          input.value = ${JSON.stringify(QUICK_TASK)};
          input.dispatchEvent(new Event('input', { bubbles: true }));
          input.focus();
          return true;
        })()`);
        await sleep(700);
        await evaluate(`(() => {
          const input = document.querySelector('.quick-add-input');
          input.dispatchEvent(new KeyboardEvent('keydown', {
            key: 'Enter', code: 'Enter', bubbles: true, cancelable: true,
          }));
          return true;
        })()`);
        await sleep(1500);

        await evaluate("document.querySelector('.task-row .check')?.click()");
        await sleep(2400);

        await evaluate(`(() => {
          const close = [...document.querySelectorAll('button')].find(
            (node) => ['继续', 'Continue'].includes(node.textContent.trim()),
          );
          close?.click();
          return true;
        })()`);
        await sleep(500);

        await evaluate(
          "document.querySelectorAll('.view-seg .segmented-item')[1]?.click()",
        );
        await sleep(2100);

        await evaluate(
          "document.querySelectorAll('.view-seg .segmented-item')[2]?.click()",
        );
        await sleep(2100);

        await evaluate(
          "document.querySelectorAll('.view-seg .segmented-item')[0]?.click()",
        );
        await sleep(1200);
      });
    }

    if (run('review')) {
      await prepare();
      await viewport(1320, 860);
      await navigate(`${BASE}/#/review`, 1400);

      await record('review', 9000, async () => {
        await sleep(900);
        await evaluate("document.querySelector('.reveal-btn')?.click()");
        await sleep(2200);
        await evaluate("document.querySelector('.rate-btn.is-good')?.click()");
        await sleep(1800);
        await evaluate("document.querySelector('.reveal-btn')?.click()");
        await sleep(2200);
        await evaluate("document.querySelector('.rate-btn.is-hard')?.click()");
        await sleep(1600);
      });
    }

    if (run('widget')) {
      await prepare();
      await viewport(360, 560);
      await navigate(`${BASE}/widget.html`, 1600);
      await waitFor(
        async () =>
          (await evaluate(
            "Boolean(document.querySelector('.widget-task'))",
          )) === true,
        12000,
      );
      await evaluate(`
        document.documentElement.style.background =
          'linear-gradient(160deg, #26324a 0%, #171d2b 55%, #0d1119 100%)';
        document.body.style.background = 'transparent';
      `);
      await sleep(600);

      // 浏览器预览里悬浮窗没有主窗口可以转发专注命令，直接写 meta 里的活动会话，
      // 让专注组件的运行 / 暂停状态来自真实的 focusSession 读取逻辑。
      const setFocus = (state) =>
        evaluate(`(async () => {
          const { getDatabase } = await import('/src/platform/db.ts');
          const { writeActiveFocus } = await import('/src/data/services/focusService.ts');
          const { ulid } = await import('/src/domain/ids.ts');
          const db = await getDatabase();
          const now = Date.now();
          const startedAt = now - 63000;
          const snapshot = {
            id: ulid(startedAt),
            phase: 'work',
            taskId: null,
            taskTitle: ${JSON.stringify(FREE_FOCUS)},
            tags: [],
            mode: 'countdown',
            plannedMs: 25 * 60 * 1000,
            startedAt,
            segments: ${state === 'running' ? '[]' : '[{ start: startedAt, end: now }]'},
            segmentStart: ${state === 'running' ? 'now' : 'null'},
            lastSeenAt: now,
            taskSpans: [{ at: startedAt, taskId: null, taskTitle: ${JSON.stringify(FREE_FOCUS)}, tags: [] }],
          };
          await writeActiveFocus(db, snapshot);
          return true;
        })()`);

      await record(
        'widget',
        11000,
        async () => {
          await sleep(800);
          await evaluate(
            "document.querySelector('.widget-task .widget-check')?.click()",
          );
          await sleep(2200);

          await setFocus('running');
          await sleep(1300);
          await evaluate(
            "document.querySelector('.widget-actions .widget-action')?.click()",
          );
          await sleep(2300);

          await setFocus('paused');
          await sleep(1800);

          await setFocus('running');
          await sleep(2000);
        },
        1,
      );
    }
  } finally {
    client?.ws.close();
    chrome.kill();
    await fs.rm(workDir, { recursive: true, force: true }).catch(() => {});
    await fs.rm(profile, { recursive: true, force: true }).catch(() => {});
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
