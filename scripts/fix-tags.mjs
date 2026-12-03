import fs from 'node:fs';
import path from 'node:path';

const roots = process.argv.slice(2);
if (roots.length === 0) roots.push('src/components');

function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walk(p);
      continue;
    }
    if (!entry.name.endsWith('.vue')) continue;
    let s = fs.readFileSync(p, 'utf8');
    const before = s;
    s = s
      .replace(/<view(?=[\s>])/g, '<div')
      .replace(/<\/view\s*>/g, '</div>')
      .replace(/<text(?=[\s>])/g, '<span')
      .replace(/<\/text\s*>/g, '</span>');
    if (s !== before) {
      fs.writeFileSync(p, s);
      console.log('patched', p);
    }
  }
}

for (const root of roots) walk(root);
