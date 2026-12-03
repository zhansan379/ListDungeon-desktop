import fs from 'node:fs';
import path from 'node:path';

// 字号必须走 --ld-fs-* 令牌，见 src/styles/theme.css 的字号阶梯。
// 这里只放行 var(--ld-fs-*)、CSS 关键字和 0，其余字面量一律报错。
const SRC_DIR = 'src';
const TOKEN_FILE = path.join(SRC_DIR, 'styles', 'theme.css');
const CHECKED_EXT = /\.(vue|css|ts|js|html)$/;
const FONT_DECL = /font-size\s*:\s*([^;'"}\n]+)/g;
const TOKEN_REF = /var\((--ld-fs-[A-Za-z0-9-]+)/g;
const TOKEN_DEF = /(--ld-fs-[A-Za-z0-9-]+)\s*:/g;
const ALLOWED_KEYWORDS = new Set([
  'inherit',
  'initial',
  'unset',
  'revert',
  'revert-layer',
]);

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
    else if (CHECKED_EXT.test(entry.name)) files.push(full);
  }
  return files;
}

const files = walk(SRC_DIR);

const defined = new Set();
if (fs.existsSync(TOKEN_FILE)) {
  const source = fs.readFileSync(TOKEN_FILE, 'utf8');
  for (const match of source.matchAll(TOKEN_DEF)) defined.add(match[1]);
}

let failed = false;

for (const file of files) {
  const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
  lines.forEach((line, index) => {
    if (isCommentLine(line)) return;

    for (const match of line.matchAll(FONT_DECL)) {
      const value = match[1].trim();
      const ok =
        value.startsWith('var(--ld-fs-') ||
        value === '0' ||
        ALLOWED_KEYWORDS.has(value);
      if (!ok) {
        console.error(
          `[fonts] 字号必须使用 --ld-fs-* 令牌 ${file}:${index + 1}\n  ${line.trim()}`,
        );
        failed = true;
      }
    }

    for (const match of line.matchAll(TOKEN_REF)) {
      if (!defined.has(match[1])) {
        console.error(
          `[fonts] 未定义的令牌 ${match[1]} ${file}:${index + 1}\n  ${line.trim()}`,
        );
        failed = true;
      }
    }
  });
}

if (failed) {
  process.exit(1);
}

console.log(`[fonts] ${files.length} 个文件字号均走 --ld-fs-* 令牌 ✓`);
