import {
  appendFileSync,
  existsSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from 'node:fs';
import { join, resolve } from 'node:path';

// 由 CI（tag push）或本地发版调用：读取 NSIS 产物和 .sig，生成 updater 用的 latest.json。
// 文件名必须与 GitHub Release 上的资产一致，app 端会把 signature 交给 minisign 校验。

const config = JSON.parse(readFileSync('src-tauri/tauri.conf.json', 'utf8'));
const version = config.version;
const tag = process.env.GITHUB_REF_NAME ?? `v${version}`;
if (tag !== `v${version}`) {
  console.error(
    `[latest] tag ${tag} 与 tauri.conf.json 的版本 ${version} 不一致，请先同步版本号`,
  );
  process.exit(1);
}

const bundleDir = resolve(
  process.env.TAURI_BUNDLE_DIR ?? 'src-tauri/target/release/bundle/nsis',
);
if (!existsSync(bundleDir)) {
  console.error(`[latest] 找不到打包目录：${bundleDir}`);
  process.exit(1);
}

const candidates = readdirSync(bundleDir).filter(
  (name) => name.endsWith('-setup.exe') && !name.endsWith('.exe.sig'),
);
const exeName =
  candidates.find((name) => name.includes(`_${version}_`)) ?? candidates[0];
if (!exeName) {
  console.error(`[latest] ${bundleDir} 下没有 *-setup.exe`);
  process.exit(1);
}

const sigName = `${exeName}.sig`;
const sigPath = join(bundleDir, sigName);
if (!existsSync(sigPath)) {
  console.error(`[latest] 缺少签名文件：${sigName}`);
  process.exit(1);
}
const signature = readFileSync(sigPath, 'utf8').trim();
if (!signature) {
  console.error(`[latest] 签名文件为空：${sigName}`);
  process.exit(1);
}

const repository = process.env.GITHUB_REPOSITORY ?? 'zhansan379/ListDungeon-desktop';
const downloadUrl = `https://github.com/${repository}/releases/download/${tag}/${exeName}`;
const notesFile = 'release-notes.md';
const notes =
  process.env.RELEASE_NOTES ??
  (existsSync(notesFile) ? readFileSync(notesFile, 'utf8').trim() : '');

const manifest = {
  version,
  ...(notes ? { notes } : {}),
  pub_date: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'),
  platforms: {
    // Windows NSIS 客户端会先找 windows-x86_64-nsis，找不到再回退到这里。
    'windows-x86_64': {
      signature,
      url: downloadUrl,
    },
  },
};

const outFile = resolve('latest.json');
writeFileSync(outFile, `${JSON.stringify(manifest, null, 2)}\n`);
console.log(`[latest] ${outFile}`);
console.log(`[latest] ${version} -> ${exeName}`);
console.log(`[latest] ${downloadUrl}`);

if (process.env.GITHUB_OUTPUT) {
  appendFileSync(
    process.env.GITHUB_OUTPUT,
    [
      `version=${version}`,
      `exe=${join(bundleDir, exeName)}`,
      `sig=${sigPath}`,
      `manifest=${outFile}`,
      '',
    ].join('\n'),
  );
}
