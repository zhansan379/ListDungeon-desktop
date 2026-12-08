/**
 * 把七段拼成一条。旁白已经在每段录制时贴好了，这里只做拼接和统一响度。
 *
 * 用法：npm run promo:merge
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';

const OUT_DIR = path.resolve('shots/promo');

const ORDER = [
  'quest',
  'focus',
  'deck',
  'review',
  'notes',
  'desktop',
  'growth',
  'outro',
];

const run = (cmd, args) =>
  new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: 'inherit' });
    child.on('exit', (code) =>
      code === 0 ? resolve() : reject(new Error(`${cmd} exited ${code}`)),
    );
  });

const probe = (file) =>
  new Promise((resolve, reject) => {
    const child = spawn('ffprobe', [
      '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file,
    ]);
    let out = '';
    child.stdout.on('data', (chunk) => (out += chunk));
    child.on('exit', (code) =>
      code === 0 ? resolve(Number(out.trim())) : reject(new Error('ffprobe failed')),
    );
  });

async function main() {
  const files = [];
  for (const name of ORDER) {
    const file = path.join(OUT_DIR, `${name}.mp4`);
    try {
      await fs.access(file);
    } catch {
      console.error(`缺少分镜：${file}\n先跑 npm run promo:shoot`);
      process.exit(1);
    }
    files.push(file);
    console.log(`[merge] ${name.padEnd(8)} ${(await probe(file)).toFixed(1)}s`);
  }

  const inputs = files.flatMap((file) => ['-i', file]);
  const filters = files.map(
    (_, i) =>
      `[${i}:v]format=yuv420p,setsar=1,fps=24,setpts=PTS-STARTPTS[v${i}];` +
      `[${i}:a]aresample=48000,aformat=channel_layouts=mono,asetpts=PTS-STARTPTS[a${i}]`,
  );
  const sequence = files.map((_, i) => `[v${i}][a${i}]`).join('');
  filters.push(
    `${sequence}concat=n=${files.length}:v=1:a=1[vcat][acat];` +
      `[acat]loudnorm=I=-16:TP=-1.5:LRA=11[aout]`,
  );

  const out = path.join(OUT_DIR, 'listdungeon-full.mp4');
  const encode = (target) =>
    run('ffmpeg', [
      '-y', '-v', 'error', ...inputs,
      '-filter_complex', filters.join(';'),
      '-map', '[vcat]', '-map', '[aout]',
      '-c:v', 'libx264', '-preset', 'medium', '-crf', '20', '-pix_fmt', 'yuv420p',
      '-c:a', 'aac', '-b:a', '160k', '-movflags', '+faststart',
      target,
    ]);

  let finalPath = out;
  try {
    await encode(out);
  } catch {
    // 播放器占用时写一个新名字
    finalPath = path.join(OUT_DIR, 'listdungeon-full-v2.mp4');
    await encode(finalPath);
    console.log('[merge] 原文件被占用，写到 listdungeon-full-v2.mp4');
  }

  const total = await probe(finalPath);
  const size = (await fs.stat(finalPath)).size / 1048576;
  console.log(`[merge] listdungeon-full.mp4 · ${total.toFixed(1)}s · ${size.toFixed(2)} MB`);

  const silent = path.join(OUT_DIR, 'listdungeon-full-mute.mp4');
  try {
    await run('ffmpeg', [
      '-y', '-v', 'error', '-i', finalPath, '-an', '-c:v', 'copy',
      '-movflags', '+faststart', silent,
    ]);
    console.log('[merge] listdungeon-full-mute.mp4 · 无旁白版');
  } catch {
    const alt = path.join(OUT_DIR, 'listdungeon-full-mute-alt.mp4');
    await run('ffmpeg', [
      '-y', '-v', 'error', '-i', finalPath, '-an', '-c:v', 'copy',
      '-movflags', '+faststart', alt,
    ]);
    console.log('[merge] listdungeon-full-mute-alt.mp4 · 无旁白版（原文件被占用）');
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
