import { cpSync, mkdirSync, rmSync } from 'node:fs';
import { basename } from 'node:path';

const root = new URL('../', import.meta.url);
const stage = new URL('build/appsail/', root);
rmSync(stage, { recursive: true, force: true });
mkdirSync(stage, { recursive: true });

for (const file of ['package.json', 'package-lock.json', 'dist', 'server', 'shared']) {
  cpSync(new URL(file, root), new URL(file, stage), {
    recursive: true,
    filter: source => {
      const name = basename(source);
      if (file === 'server' || file === 'shared') return name === file || (name.endsWith('.js') && !name.endsWith('.test.js'));
      return true;
    },
  });
}
