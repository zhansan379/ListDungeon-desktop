/**
 * 旁白生成 + 逐句切分。
 *
 * 豆包的生成式语音每次调用韵律都不一样，分六次调就会像六个人，
 * 所以整段旁白只调一次，再用静音间隙把音频切成一句一句。
 *
 * 用法：node scripts/promo-voice.mjs [voice]
 * 产出：
 *   shots/promo/.tts/narration.mp3   整段旁白
 *   shots/promo/.tts/beats.json      每句的文案、时长、切片文件
 *   shots/promo/.tts/beat-xx.mp3     逐句切片
 */
import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';

const OUT = path.resolve('shots/promo');
const TTS = path.join(OUT, '.tts');
const KEY_FILE = path.join(process.env.USERPROFILE ?? '', '.listdungeon-doubao-key');
const KEY = (() => {
  if (process.env.DOUBAO_TTS_API_KEY) return process.env.DOUBAO_TTS_API_KEY.trim();
  try {
    return readFileSync(KEY_FILE, 'utf8').trim();
  } catch {
    return '';
  }
})();
const VOICE = process.argv[2] ?? process.env.DOUBAO_TTS_VOICE ?? 'zh_male_qingshuangnanda_uranus_bigtts';

/** 文案即字幕：每句都会原样显示在画面下方。 */
export const SCRIPT = [
  { module: 'quest', id: 'q1', text: '我做了一个把待办当冒险的软件' },
  { module: 'quest', id: 'q2', text: '列表里一条就是一次冒险，做完给经验' },
  { module: 'quest', id: 'q3', text: '换成四象限，按轻重缓急摆' },
  { module: 'quest', id: 'q4', text: '换成日历，看这个月排到哪天' },
  { module: 'focus', id: 'f1', text: '做正事的时候，开一个番茄钟' },
  { module: 'focus', id: 'f2', text: '到点了它不弹窗，也不打断你' },
  { module: 'focus', id: 'f3', text: '安静地翻成心流，多出来的时间单独记' },
  { module: 'deck', id: 'd1', text: '卡组有三种看法' },
  { module: 'deck', id: 'd2', text: '列表是章节和卡片' },
  { module: 'deck', id: 'd3', text: '思维导图把章节连成线' },
  { module: 'deck', id: 'd4', text: '城镇里，每学一章就长出一栋楼' },
  { module: 'review', id: 'r1', text: '复习交给 FSRS' },
  { module: 'review', id: 'r2', text: '揭晓答案，点认识还是模糊' },
  { module: 'review', id: 'r3', text: '下次什么时候再看，它自己算' },
  { module: 'notes', id: 'n1', text: '想随手记的时候有便签' },
  { module: 'notes', id: 'n2', text: '可以拖着走，也能放大缩小' },
  { module: 'notes', id: 'n3', text: '双击就能编辑，写字、插图、画箭头' },
  { module: 'notes', id: 'n4', text: '每一张都记着改到哪天了' },
  { module: 'desktop', id: 'w1', text: '主窗口之外，还有几个小窗' },
  { module: 'desktop', id: 'w2', text: '待办悬浮窗勾任务，专注组件看倒计时' },
  { module: 'desktop', id: 'w3', text: '便签小窗，随手贴一张' },
  { module: 'desktop', id: 'w4', text: '快捷键唤出任务，上下键选，一到九切分类' },
  { module: 'desktop', id: 'w5', text: '回车，番茄钟就开始了' },
  { module: 'desktop', id: 'w6', text: '同一个键区，换到便签' },
  { module: 'growth', id: 'g1', text: '一天结束，成长页会告诉你' },
  { module: 'growth', id: 'g2', text: '哪天断过，哪张卡快忘，几点最专注' },
  { module: 'outro', id: 'o1', text: '感谢观看，代码在 GitHub，搜 ListDungeon' },
];

const run = (cmd, args, opts = {}) =>
  new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'], ...opts });
    let out = '';
    let err = '';
    child.stdout?.on('data', (c) => (out += c));
    child.stderr?.on('data', (c) => (err += c));
    child.on('exit', (code) =>
      code === 0 ? resolve({ out, err }) : reject(new Error(`${cmd} ${code}: ${err.slice(-400)}`)),
    );
  });

const chars = (text) => text.replace(/[，。！？、,.!?\s]/g, '').length;

/** 按字符比例把「整段语音 interval」分给每句：只在静音处切，不会切在字中间。 */
function align(speech, sentences) {
  const totalChars = sentences.reduce((s, x) => s + chars(x.text), 0);
  const totalSpeech = speech.reduce((s, [a, b]) => s + (b - a), 0);
  const n = sentences.length;
  const packs = [];
  let idx = 0;
  for (let i = 0; i < n; i += 1) {
    const target = (totalSpeech * chars(sentences[i].text)) / totalChars;
    const remaining = n - i;
    const first = idx;
    let acc = 0;
    let taken = 0;
    while (idx < speech.length - (remaining - 1)) {
      const [a, b] = speech[idx];
      const len = b - a;
      // 取到接近目标就停；剩下的保证后面每句至少有一段
      if (taken > 0 && acc + len / 2 > target) break;
      acc += len;
      idx += 1;
      taken += 1;
    }
    if (taken === 0 && idx < speech.length) {
      idx += 1;
      taken = 1;
    }
    const start = speech[first][0];
    const end = speech[idx - 1][1];
    packs.push({ ...sentences[i], start, end });
  }
  return packs;
}

async function main() {
  if (!KEY) {
    console.error('缺少豆包 API Key：放到 ~/.listdungeon-doubao-key 或设 DOUBAO_TTS_API_KEY');
    process.exit(1);
  }
  mkdirSync(TTS, { recursive: true });

  const text = SCRIPT.map((s) => `${s.text}。`).join('\n');
  console.log(`[voice] 一次请求生成 ${SCRIPT.length} 句，共 ${chars(text)} 字`);

  const response = await fetch('https://openspeech.bytedance.com/api/v3/tts/create', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Api-Key': KEY,
      'X-Api-Request-Id': `${Date.now()}-narration`,
    },
    body: JSON.stringify({
      model: 'seed-audio-1.0',
      text_prompt: text,
      speaker: VOICE,
      audio_config: {
        format: 'mp3',
        sample_rate: 44100,
        speech_rate: 6,
        loudness_rate: 0,
      },
    }),
    signal: AbortSignal.timeout(180000),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const payload = await response.json();
  if (!payload.audio) throw new Error(`失败：${payload.message ?? payload.code}`);

  const narration = path.join(TTS, 'narration.mp3');
  writeFileSync(narration, Buffer.from(payload.audio, 'base64'));
  console.log(`[voice] 整段 ${Number(payload.duration).toFixed(1)}s · ${VOICE}`);

  // 找出静音段：说话区间之间的空隙就是候选断句点
  const { err } = await run('ffmpeg', [
    '-hide_banner',
    '-i',
    narration,
    '-af',
    'silencedetect=noise=-35dB:d=0.12',
    '-f',
    'null',
    '-',
  ]);
  const silences = [];
  const startRe = /silence_start: ([\d.]+)/g;
  const endRe = /silence_end: ([\d.]+)/g;
  let mStart;
  while ((mStart = startRe.exec(err))) silences.push([Number(mStart[1]), null]);
  let mEnd;
  let index = 0;
  while ((mEnd = endRe.exec(err))) {
    while (index < silences.length && silences[index][1] !== null) index += 1;
    if (index < silences.length) silences[index][1] = Number(mEnd[1]);
    index += 1;
  }
  const gaps = silences
    .filter(([, b]) => b !== null)
    .filter(([a, b]) => a > 0.2 && b - a > 0.12);

  const speech = [];
  let cursor = 0;
  for (const [a, b] of gaps) {
    if (a > cursor) speech.push([cursor, a]);
    cursor = b;
  }
  speech.push([cursor, Number(payload.duration)]);

  const aligned = align(speech, SCRIPT);
  console.log(
    `[voice] 断句：${aligned.length} 句 · 静音点 ${gaps.length} 个`,
  );

  const beats = [];
  for (const [i, item] of aligned.entries()) {
    const file = path.join(TTS, `beat-${String(i + 1).padStart(2, '0')}.mp3`);
    const start = Math.max(0, item.start - 0.06);
    const duration = item.end - start + 0.12;
    await run('ffmpeg', [
      '-y',
      '-v',
      'error',
      '-ss',
      start.toFixed(3),
      '-t',
      duration.toFixed(3),
      '-i',
      narration,
      '-c:a',
      'libmp3lame',
      '-q:a',
      '2',
      file,
    ]);
    beats.push({
      id: item.id,
      module: item.module,
      text: item.text,
      file: path.relative(OUT, file).replace(/\\/g, '/'),
      duration: Number(duration.toFixed(2)),
      start: Number(item.start.toFixed(2)),
    });
  }

  writeFileSync(
    path.join(TTS, 'beats.json'),
    JSON.stringify({ voice: VOICE, total: payload.duration, beats }, null, 2),
    'utf8',
  );
  console.log('[voice] 写入 shots/promo/.tts/beats.json');
  for (const beat of beats) {
    console.log(`  ${beat.id}  ${String(beat.duration).padStart(5)}s  ${beat.text}`);
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
