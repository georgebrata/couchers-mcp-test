#!/usr/bin/env node
/**
 * Deterministically vendor the Couchers API proto subset required by couchers-mcp.
 * Fetches only from the commit pinned in proto/UPSTREAM_PIN.json.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PIN_PATH = path.join(ROOT, 'proto', 'UPSTREAM_PIN.json');
const OUT_DIR = path.join(ROOT, 'proto', 'api');

const FILES = [
  'annotations.proto',
  'api.proto',
  'account.proto',
  'auth.proto',
  'blocking.proto',
  'requests.proto',
  'conversations.proto',
  'messages.proto',
  'search.proto',
  'events.proto',
  'references.proto',
  'notifications.proto',
  'communities.proto',
  'public_trips.proto',
  'threads.proto',
  'discussions.proto',
  'groups.proto',
  'pages.proto',
  'google/api/annotations.proto',
  'google/api/http.proto',
  'google/api/httpbody.proto',
];

const pin = JSON.parse(await readFile(PIN_PATH, 'utf8'));
const commit = pin.commit;
if (typeof commit !== 'string' || !/^[0-9a-f]{40}$/.test(commit)) {
  throw new Error('proto/UPSTREAM_PIN.json must contain a 40-character commit SHA');
}

const base = `https://raw.githubusercontent.com/${pin.repo}/${commit}/${pin.sourcePath}`;

for (const relative of FILES) {
  const url = `${base}/${relative}`;
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Failed to fetch ${url}: ${response.status} ${response.statusText}`);
  }
  const body = await response.text();
  const dest = path.join(OUT_DIR, relative);
  await mkdir(path.dirname(dest), { recursive: true });
  await writeFile(dest, body, 'utf8');
  process.stderr.write(`synced ${relative}\n`);
}

pin.syncedAt = new Date().toISOString();
await writeFile(PIN_PATH, `${JSON.stringify(pin, null, 2)}\n`, 'utf8');
process.stderr.write(`synced ${FILES.length} proto files from ${pin.repo}@${commit}\n`);
