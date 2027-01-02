import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const record = JSON.parse(readFileSync(path.join(root, 'docs/release-gate.json'), 'utf8'));
if (record.approved !== false)
  throw new Error('Release approval must be set by an authorized approver with evidence.');
process.stdout.write(
  'Release remains blocked: upstream usage and scoped-key approval are not recorded.\n',
);
