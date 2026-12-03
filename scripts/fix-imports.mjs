import fs from 'node:fs';
import path from 'node:path';

const replacements = [
  [/@\/utils\/confirm/g, '@/platform/confirm'],
  [/@\/utils\/display/g, '@/ui/display'],
];

function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== 'node_modules') walk(full);
      continue;
    }
    if (!/\.(ts|vue)$/.test(entry.name)) continue;
    let text = fs.readFileSync(full, 'utf8');
    const before = text;
    for (const [pattern, replacement] of replacements) {
      text = text.replace(pattern, replacement);
    }
    if (text !== before) {
      fs.writeFileSync(full, text);
      console.log('updated', full);
    }
  }
}

walk('src');

const seedPath = 'src/mock/seed.ts';
let seed = fs.readFileSync(seedPath, 'utf8');
seed = seed.replace("import { getTimeZone } from '@/platform/device';\n", '');
seed = seed.replace('const tz = getTimeZone();', 'const tz = getDeviceTimeZone();');
fs.writeFileSync(seedPath, seed);
console.log('updated', seedPath);
