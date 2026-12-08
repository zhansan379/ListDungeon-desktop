/**
 * 生成抖音竖屏封面：打开 docs/promo/cover.html，截 1080×1920 的图。
 *
 * 前置：npm run dev -- --port 1421 --strictPort
 * 用法：node scripts/promo-cover.mjs
 * 产出：shots/promo/cover.png（1080×1920）、cover-3x4.png（1080×1440）
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const BASE = process.env.DOCS_BASE_URL ?? 'http://localhost:1421';
const PORT = 9229;
const CHROME =
  process.env.CHROME_PATH ?? 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const OUT_DIR = path.resolve('shots/promo');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const waitForHttp = async (url) => {
  for (let i = 0; i < 80; i += 1) {
    try {
      if ((await fetch(url)).ok) return true;
    } catch {
      /* retry */
    }
    await sleep(200);
  }
  return false;
};

const run = (cmd, args) =>
  new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: 'inherit' });
    child.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`${cmd} ${code}`))));
  });

const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'cover-chrome-'));
const chrome = spawn(
  CHROME,
  [
    '--headless=new',
    `--remote-debugging-port=${PORT}`,
    `--user-data-dir=${profile}`,
    '--no-first-run',
    '--hide-scrollbars',
    '--force-device-scale-factor=1',
    'about:blank',
  ],
  { stdio: 'ignore' },
);

try {
  if (!(await waitForHttp(`${BASE}/docs/promo/cover.html`))) {
    console.error('开发服务器没起来：npm run dev -- --port 1421 --strictPort');
    process.exit(1);
  }
  await waitForHttp(`http://127.0.0.1:${PORT}/json/version`);
  const targets = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
  const page = targets.find((t) => t.type === 'page');

  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve) => ws.addEventListener('open', resolve));
  let id = 0;
  const pending = new Map();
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

  await send('Page.enable');
  await send('Emulation.setDeviceMetricsOverride', {
    width: 1080,
    height: 1920,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await send('Page.navigate', { url: `${BASE}/docs/promo/cover.html` });
  await sleep(2200);
  // 等背景图解码完
  await send('Runtime.evaluate', {
    expression: `new Promise((r) => {
      const img = document.querySelector('.art img');
      if (img && img.complete) return r(true);
      img.addEventListener('load', () => r(true), { once: true });
      setTimeout(() => r(false), 4000);
    })`,
    awaitPromise: true,
  });
  await sleep(400);

  const shot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
  await fs.writeFile(path.join(OUT_DIR, 'cover.png'), Buffer.from(shot.data, 'base64'));
  console.log('[cover] shots/promo/cover.png · 1080×1920');
  ws.close();
} finally {
  chrome.kill();
  await fs.rm(profile, { recursive: true, force: true }).catch(() => {});
}

// 抖音主页九宫格用 3:4，居中裁一张
await run('ffmpeg', [
  '-y',
  '-v',
  'error',
  '-i',
  path.join(OUT_DIR, 'cover.png'),
  '-vf',
  'crop=1080:1440:0:240',
  path.join(OUT_DIR, 'cover-3x4.png'),
]);
console.log('[cover] shots/promo/cover-3x4.png · 1080×1440');
