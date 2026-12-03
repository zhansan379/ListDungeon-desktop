import fs from 'node:fs';
import path from 'node:path';

const coreDirs = ['src/domain', 'src/data', 'src/utils', 'src/mock'];
const forbiddenImports = [
  /from\s+['"]@dcloudio\//,
  /from\s+['"]uni['"]/,
  /from\s+['"]@\/platform\//,
  /from\s+['"]@\/stores\//,
  /from\s+['"]@\/components\//,
];
// 只检查真实调用；注释里提到 plus.sqlite / uni.* 是历史说明，不算依赖。
const forbiddenApis = [/\buni\.[A-Za-z_$]/, /\bplus\.[A-Za-z_$]/];

function isCommentLine(line) {
  const trimmed = line.trim();
  return (
    trimmed.startsWith('//') ||
    trimmed.startsWith('*') ||
    trimmed.startsWith('/*') ||
    trimmed.startsWith('<!--')
  );
}

function walk(dir, files = []) {
  if (!fs.existsSync(dir)) return files;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, files);
    else if (/\.(ts|js|vue)$/.test(entry.name)) files.push(full);
  }
  return files;
}

let failed = false;

for (const dir of coreDirs) {
  for (const file of walk(dir)) {
    const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
    lines.forEach((line, index) => {
      for (const pattern of forbiddenImports) {
        if (pattern.test(line)) {
          console.error(`[core] 禁止的平台依赖 ${file}:${index + 1}\n  ${line.trim()}`);
          failed = true;
        }
      }
      if (isCommentLine(line)) return;
      for (const pattern of forbiddenApis) {
        if (pattern.test(line)) {
          console.error(`[core] 禁止的平台 API ${file}:${index + 1}\n  ${line.trim()}`);
          failed = true;
        }
      }
    });
  }
}

if (failed) {
  process.exit(1);
}

console.log('[core] domain / data / utils / mock 保持平台无关 ✓');
