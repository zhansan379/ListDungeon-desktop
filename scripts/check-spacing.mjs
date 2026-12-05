import fs from 'node:fs';
import path from 'node:path';

// 间距必须走 --ld-space-* 令牌，见 src/styles/theme.css 的间距阶梯。
// 1/2/3/5/7px 是 2px 描边的光学补偿，允许直接写字面量；
// 8px 及以上一律用令牌，避免同角色间距各写一套。
const SRC_DIR = 'src';
const TOKEN_FILE = path.join(SRC_DIR, 'styles', 'theme.css');
const CHECKED_EXT = /\.(vue|css)$/;
const SPACING_PROP =
  /(?:^|[;{}\s>])((?:padding|margin|gap|inset)(?:-[a-z]+)?)\s*:\s*([^;{}]+)/g;
const LITERAL_PX = /(-?\d+(?:\.\d+)?)px/g;
const TOKEN_REF = /var\((--ld-space-[A-Za-z0-9-]+)/g;
const TOKEN_DEF = /(--ld-space-[A-Za-z0-9-]+)\s*:/g;
const MIN_TOKEN_PX = 8;

function walk(dir, files = []) {
  if (!fs.existsSync(dir)) return files;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, files);
    else if (CHECKED_EXT.test(entry.name)) files.push(full);
  }
  return files;
}

function stripComments(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
    .replace(/<!--[\s\S]*?-->/g, (m) => m.replace(/[^\n]/g, ' '));
}

function lineOf(source, index) {
  return source.slice(0, index).split('\n').length;
}

const files = walk(SRC_DIR);

const defined = new Set();
if (fs.existsSync(TOKEN_FILE)) {
  const source = fs.readFileSync(TOKEN_FILE, 'utf8');
  for (const match of source.matchAll(TOKEN_DEF)) defined.add(match[1]);
}

let failed = false;
let checked = 0;

for (const file of files) {
  const source = fs.readFileSync(file, 'utf8');
  const clean = stripComments(source);

  for (const match of clean.matchAll(SPACING_PROP)) {
    const value = match[2];
    const valueStart = match.index + match[0].length - value.length;
    checked += 1;

    for (const literal of value.matchAll(LITERAL_PX)) {
      const px = Math.abs(parseFloat(literal[1]));
      if (px < MIN_TOKEN_PX) continue;
      console.error(
        `[spacing] ≥${MIN_TOKEN_PX}px 的间距必须用 --ld-space-* 令牌 ${file}:${lineOf(source, valueStart)}\n  ${match[1]}: ${value.trim()}`,
      );
      failed = true;
    }

    for (const ref of value.matchAll(TOKEN_REF)) {
      if (!defined.has(ref[1])) {
        console.error(
          `[spacing] 未定义的令牌 ${ref[1]} ${file}:${lineOf(source, valueStart)}\n  ${match[1]}: ${value.trim()}`,
        );
        failed = true;
      }
    }
  }
}

if (failed) {
  process.exit(1);
}

console.log(
  `[spacing] ${checked} 条间距声明均走 --ld-space-* 令牌（<${MIN_TOKEN_PX}px 的光学补偿除外）✓`,
);
