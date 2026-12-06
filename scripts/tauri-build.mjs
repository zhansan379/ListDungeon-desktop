import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

const env = { ...process.env };
if (!env.TAURI_SIGNING_PRIVATE_KEY) {
  const keyPath = resolve('src-tauri/.keys/listdungeon.key');
  if (!existsSync(keyPath)) {
    console.error(
      '[build] 缺少更新签名私钥：src-tauri/.keys/listdungeon.key\n' +
        '请先生成并妥善备份：npx tauri signer generate -w src-tauri/.keys/listdungeon.key --ci\n' +
        'CI 里改为设置 TAURI_SIGNING_PRIVATE_KEY（私钥内容或路径）。',
    );
    process.exit(1);
  }
  env.TAURI_SIGNING_PRIVATE_KEY = keyPath;
}

const cli = resolve('node_modules/@tauri-apps/cli/tauri.js');
if (!existsSync(cli)) {
  console.error('[build] 找不到 @tauri-apps/cli，请先运行 npm install');
  process.exit(1);
}

const result = spawnSync(
  process.execPath,
  [cli, 'build', ...process.argv.slice(2)],
  {
    stdio: 'inherit',
    env,
  },
);

if (result.error) {
  console.error(result.error);
  process.exit(1);
}
process.exit(result.status ?? 1);
