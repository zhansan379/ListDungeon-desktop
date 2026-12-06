/**
 * 生成 README 用的中英文截图。
 *
 * 前置：先运行 `npm run dev -- --port 1421 --strictPort`。
 * 脚本会启动 headless Chrome，通过 CDP 以 1320×860 截图。
 *
 * 用法：node scripts/capture-docs.mjs
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const BASE = process.env.DOCS_BASE_URL ?? 'http://localhost:1421';
const PORT = 9223;
const CHROME =
  process.env.CHROME_PATH ??
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const OUT_DIR = path.resolve('docs/screenshots');
const WIDTH = 1320;
const HEIGHT = 860;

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
  const consoleMessages = [];

  const ready = new Promise((resolve, reject) => {
    ws.addEventListener('open', () => resolve());
    ws.addEventListener('error', reject);
  });

  ws.addEventListener('message', (event) => {
    const message = JSON.parse(event.data);
    if (message.method === 'Runtime.consoleAPICalled') {
      consoleMessages.push(
        message.params.args
          .map((arg) => arg.value ?? arg.description ?? '')
          .join(' '),
      );
      return;
    }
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

  return { ws, ready, send, consoleMessages };
}

async function main() {
  await fs.mkdir(path.join(OUT_DIR, 'zh'), { recursive: true });
  await fs.mkdir(path.join(OUT_DIR, 'en'), { recursive: true });

  const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'ld-docs-chrome-'));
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
    await send('Emulation.setDeviceMetricsOverride', {
      width: WIDTH,
      height: HEIGHT,
      deviceScaleFactor: 1,
      mobile: false,
    });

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

    const navigate = async (url, settle = 1200) => {
      await send('Page.navigate', { url });
      await waitFor(
        async () => (await evaluate('document.readyState')) === 'complete',
      );
      await sleep(settle);
    };

    const screenshot = async (locale, name) => {
      const result = await send('Page.captureScreenshot', {
        format: 'png',
        captureBeyondViewport: false,
        fromSurface: true,
      });
      const file = path.join(OUT_DIR, locale, `${name}.png`);
      await fs.writeFile(file, Buffer.from(result.data, 'base64'));
      console.log(`[shot] ${file}`);
    };

    const clickAriaKey = async (key) =>
      evaluate(`(async () => {
        const { t } = await import('/src/i18n/index.ts');
        const label = t(${JSON.stringify(key)});
        const el = [...document.querySelectorAll('button')].find(
          (node) =>
            node.getAttribute('aria-label') === label || node.title === label,
        );
        if (!el) return false;
        el.click();
        return true;
      })()`);

    const clickSelector = async (selector) =>
      evaluate(`(() => {
        const el = document.querySelector(${JSON.stringify(selector)});
        if (!el) return false;
        el.click();
        return true;
      })()`);

    const scrollToAppearance = async () =>
      evaluate(`(async () => {
        const { t } = await import('/src/i18n/index.ts');
        const label = t('settings.appearance');
        const el = [...document.querySelectorAll('.panel-title')].find(
          (node) => node.textContent.trim() === label,
        );
        if (!el) return false;
        el.scrollIntoView({ block: 'start' });
        return true;
      })()`);

    const setLocale = async (locale, marker) => {
      await navigate(`${BASE}/#/quests`, 800);
      await evaluate(`
        localStorage.setItem('listdungeon.locale', ${JSON.stringify(locale)});
        localStorage.setItem('listdungeon.adventureMode', '1');
        localStorage.setItem('listdungeon.quadrantEnabled', '1');
        localStorage.setItem('listdungeon.notesEnabled', '1');
      `);
      await send('Page.reload');
      await waitFor(
        async () => (await evaluate('document.readyState')) === 'complete',
      );
      await sleep(1800);
      const ready = await waitFor(
        async () =>
          (await evaluate(
            `document.body.innerText.includes(${JSON.stringify(marker)})`,
          )) === true,
        12000,
      );
      if (!ready) {
        const info = await evaluate(
          `({ locale: localStorage.getItem('listdungeon.locale'), text: document.body.innerText.slice(0, 400) })`,
        );
        console.error('[debug]', info);
        console.error('[console]', client.consoleMessages.slice(-12));
        throw new Error(`Mock data did not switch to ${locale}`);
      }
      await sleep(500);
    };

    for (const locale of ['zh', 'en']) {
      const isZh = locale === 'zh';
      await setLocale(
        isZh ? 'zh-CN' : 'en-US',
        isZh ? '把《深入理解计算机系统》' : 'Turn Chapter 6 of CSAPP',
      );

      // 任务列表：选中较简单的一条任务，展示右侧内联详情。
      await navigate(`${BASE}/#/quests`, 1000);
      await evaluate(
        "document.querySelectorAll('.task-row')[1]?.click() ?? false",
      );
      await sleep(500);
      await screenshot(locale, 'quest-home');

      // 任务编辑：点长任务，展示子任务与字段。
      await evaluate(
        "document.querySelectorAll('.task-row')[0]?.click() ?? false",
      );
      await sleep(500);
      await screenshot(locale, 'task-editor');

      // 四象限
      await clickAriaKey('quest.index.boardView');
      await sleep(600);
      await screenshot(locale, 'quadrant');
      await clickAriaKey('quest.index.listView');
      await sleep(300);

      // 日历
      await clickAriaKey('quest.index.calendarView');
      await sleep(700);
      await screenshot(locale, 'calendar');
      await clickAriaKey('quest.index.listView');
      await sleep(300);

      // 技能库：选中 Mock 卡组。
      await navigate(`${BASE}/#/skills`, 1300);
      await clickSelector('.deck-select');
      await sleep(700);
      await screenshot(locale, 'skill-library');

      // 复习：揭晓答案。
      await navigate(`${BASE}/#/review`, 1400);
      await clickSelector('.reveal-btn');
      await sleep(500);
      await screenshot(locale, 'review-answer');

      // 成长
      await navigate(`${BASE}/#/growth`, 1800);
      await screenshot(locale, 'growth');

      // 专注
      await navigate(`${BASE}/#/focus`, 1200);
      await screenshot(locale, 'focus');

      // 便签：分组看板 + 点分组标题进入自由画布。
      await navigate(`${BASE}/#/notes`, 1600);
      await screenshot(locale, 'notes-board');
      await evaluate(
        "document.querySelector('.note-lane-title')?.click() ?? false",
      );
      await sleep(700);
      const canvasReady = await evaluate(
        "Boolean(document.querySelector('.note-free'))",
      );
      if (!canvasReady) {
        await clickAriaKey('note.switchToCanvas');
        await sleep(700);
      }
      await screenshot(locale, 'notes-canvas');

      // 设置：滚到外观，展示主题 / 语言 / 冒险模式。
      await navigate(`${BASE}/#/settings`, 1200);
      await scrollToAppearance();
      await sleep(400);
      await screenshot(locale, 'settings');
    }

    // 结束后恢复默认：中文普通模式，避免影响下次预览。
    await navigate(`${BASE}/#/quests`, 600);
    await evaluate(`
      localStorage.setItem('listdungeon.locale', 'zh-CN');
      localStorage.setItem('listdungeon.adventureMode', '0');
    `);
    await send('Page.reload');
    await sleep(1200);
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
