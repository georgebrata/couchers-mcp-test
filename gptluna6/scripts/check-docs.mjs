import { readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const required = [
  'README.md',
  'SECURITY.md',
  '.env.example',
  'docs/architecture.md',
  'docs/threat-model.md',
  'docs/client-compatibility.md',
  'docs/release-gate.json',
];
for (const file of required) {
  const target = path.join(root, file);
  if (statSync(target).size === 0) throw new Error(`${file} is empty`);
}
const readme = readFileSync(path.join(root, 'README.md'), 'utf8');
for (const phrase of ['connected AI provider', 'last_active', 'Messages are disabled by default']) {
  if (!readme.includes(phrase))
    throw new Error(`README.md must include the operator notice: ${phrase}`);
}
process.stdout.write('Required operator and security documentation is present.\n');
