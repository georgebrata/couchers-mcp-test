#!/usr/bin/env node
/**
 * Fetch the proto files this connector needs from the pinned Couchers commit.
 * Only files reachable from the allowlisted services (plus Blocking) are kept.
 */
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PIN_PATH = path.join(ROOT, 'proto', 'UPSTREAM_PIN.json');
const API_DIR = path.join(ROOT, 'proto', 'api');

const ENTRY_FILES = [
  'api.proto',
  'account.proto',
  'blocking.proto',
  'requests.proto',
  'conversations.proto',
  'messages.proto',
  'search.proto',
  'events.proto',
  'references.proto',
  'public_trips.proto',
  'communities.proto',
  'notifications.proto',
  'annotations.proto',
];

const IMPORT_RE = /^\s*import\s+(?:public\s+|weak\s+)?"([^"]+)"\s*;/gm;

const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');

const fetchText = async (url) => {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Failed to fetch ${url}: ${response.status}`);
  }
  return Buffer.from(await response.arrayBuffer());
};

const resolveImports = async (commit, file, seen, files) => {
  if (seen.has(file)) {
    return;
  }
  seen.add(file);
  const url = `https://raw.githubusercontent.com/Couchers-org/couchers/${commit}/app/proto/api/${file}`;
  const body = await fetchText(url);
  files.set(file, body);
  const text = body.toString('utf8');
  for (const match of text.matchAll(IMPORT_RE)) {
    const imported = match[1];
    if (imported.startsWith('google/protobuf/')) {
      continue;
    }
    await resolveImports(commit, imported, seen, files);
  }
};

const main = async () => {
  const pin = JSON.parse(await readFile(PIN_PATH, 'utf8'));
  const files = new Map();
  const seen = new Set();
  for (const entry of ENTRY_FILES) {
    await resolveImports(pin.commit, entry, seen, files);
  }

  const hashes = {};
  for (const [file, body] of [...files.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const dest = path.join(API_DIR, file);
    await mkdir(path.dirname(dest), { recursive: true });
    await writeFile(dest, body);
    hashes[file] = sha256(body);
  }

  const nextPin = {
    repo: 'Couchers-org/couchers',
    branch: pin.branch ?? 'develop',
    commit: pin.commit,
    syncedAt: new Date().toISOString(),
    sourcePath: 'app/proto/api',
    files: hashes,
  };
  await writeFile(PIN_PATH, `${JSON.stringify(nextPin, null, 2)}\n`);
  process.stderr.write(`Synced ${files.size} proto files from ${pin.commit}\n`);
};

await main();
