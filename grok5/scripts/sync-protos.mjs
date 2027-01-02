#!/usr/bin/env node
// Vendors the minimal set of Couchers .proto files from a pinned upstream commit.
//
// Usage:
//   node scripts/sync-protos.mjs                     re-sync the pinned commit
//   node scripts/sync-protos.mjs --ref develop       move the pin to the tip of a branch
//   node scripts/sync-protos.mjs --ref <40-hex sha>  move the pin to a commit
//   node scripts/sync-protos.mjs --verify            check local files against recorded hashes
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pinPath = path.join(root, 'proto', 'UPSTREAM_PIN.json');
const apiDir = path.join(root, 'proto', 'api');

export const ROOT_PROTOS = [
  'account.proto',
  'api.proto',
  'blocking.proto',
  'communities.proto',
  'conversations.proto',
  'events.proto',
  'notifications.proto',
  'public_trips.proto',
  'references.proto',
  'requests.proto',
  'search.proto',
];

const REPO = 'Couchers-org/couchers';
const BRANCH = 'develop';
const INITIAL_COMMIT = '8d8c81cb6afc51ae8c065ed5193a022d5efa3f57';
const CERTS = ['x1', 'x2', 'ye', 'yr'].map(
  (n) => `app/client/src/couchers/certs/isrg-root-${n}.pem`,
);

const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');

export function assertSafeProtoPath(p) {
  if (!/^(?:[a-z0-9_]+\/)*[a-z0-9_]+\.proto$/.test(p)) {
    throw new Error(`Refusing unsafe proto path: ${JSON.stringify(p)}`);
  }
  return p;
}

export function importsOf(source) {
  const stripped = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  return [...stripped.matchAll(/^\s*import\s+(?:public\s+|weak\s+)?"([^"]+)"\s*;/gm)].map((m) =>
    assertSafeProtoPath(m[1]),
  );
}

async function fetchText(commit, file) {
  const url = `https://raw.githubusercontent.com/${REPO}/${commit}/${file}`;
  const res = await fetch(url, { signal: AbortSignal.timeout(30_000), redirect: 'error' });
  if (!res.ok) throw new Error(`GET ${url} failed with ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

function resolveRef(ref) {
  if (/^[0-9a-f]{40}$/.test(ref)) return ref;
  if (!/^[A-Za-z0-9._/-]+$/.test(ref)) throw new Error(`Invalid ref: ${ref}`);
  const out = execFileSync(
    'git',
    ['ls-remote', `https://github.com/${REPO}.git`, `refs/heads/${ref}`],
    {
      encoding: 'utf8',
    },
  );
  const sha = out.split(/\s+/)[0];
  if (!/^[0-9a-f]{40}$/.test(sha ?? '')) throw new Error(`Cannot resolve ref ${ref}`);
  return sha;
}

async function main() {
  const { values } = parseArgs({
    options: { ref: { type: 'string' }, verify: { type: 'boolean', default: false } },
  });
  const previous = existsSync(pinPath) ? JSON.parse(readFileSync(pinPath, 'utf8')) : undefined;

  if (values.verify) {
    if (!previous) throw new Error('No pin file found');
    for (const [file, hash] of Object.entries(previous.files)) {
      const actual = sha256(readFileSync(path.join(apiDir, assertSafeProtoPath(file))));
      if (actual !== hash) throw new Error(`Hash mismatch for ${file}`);
    }
    console.log(`Verified ${Object.keys(previous.files).length} proto files`);
    return;
  }

  const commit = resolveRef(values.ref ?? previous?.commit ?? INITIAL_COMMIT);
  const files = new Map();
  let frontier = [...ROOT_PROTOS];
  while (frontier.length > 0) {
    const batch = frontier.filter((f) => !files.has(f));
    const fetched = await Promise.all(
      batch.map(async (f) => [
        f,
        await fetchText(commit, `app/proto/api/${assertSafeProtoPath(f)}`),
      ]),
    );
    const next = new Set();
    for (const [f, body] of fetched) {
      files.set(f, body);
      for (const dep of importsOf(body.toString('utf8'))) {
        if (!dep.startsWith('google/protobuf/')) next.add(dep);
      }
    }
    frontier = [...next].filter((f) => !files.has(f));
  }

  const [license, ...certs] = await Promise.all(
    ['license.md', ...CERTS].map((f) => fetchText(commit, f)),
  );

  rmSync(apiDir, { recursive: true, force: true });
  const hashes = {};
  for (const f of [...files.keys()].sort()) {
    const target = path.join(apiDir, f);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, files.get(f));
    hashes[f] = sha256(files.get(f));
  }
  writeFileSync(path.join(root, 'proto', 'LICENSE-upstream.md'), license);
  const bundle = certs.map((c) => `${c.toString('utf8').trim()}\n`).join('');
  writeFileSync(path.join(root, 'proto', 'isrg-roots.pem'), bundle);

  const unchanged =
    previous?.commit === commit && JSON.stringify(previous.files) === JSON.stringify(hashes);
  const pin = {
    repository: REPO,
    branch: BRANCH,
    commit,
    syncedAt: unchanged ? previous.syncedAt : new Date().toISOString(),
    roots: ROOT_PROTOS,
    files: hashes,
  };
  writeFileSync(pinPath, `${JSON.stringify(pin, null, 2)}\n`);
  console.log(`Synced ${files.size} proto files from ${REPO}@${commit}`);
}

await main();
