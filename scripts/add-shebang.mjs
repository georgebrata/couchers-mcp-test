import { readFile, writeFile } from 'node:fs/promises';

const path = new URL('../dist/index.js', import.meta.url);
const body = await readFile(path, 'utf8');
if (!body.startsWith('#!')) {
  await writeFile(path, `#!/usr/bin/env node\n${body}`, 'utf8');
}
