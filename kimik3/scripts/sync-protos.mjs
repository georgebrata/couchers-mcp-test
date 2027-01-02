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
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pinPath = path.join(root, 'proto', 'UPSTREAM_PIN.json');
const apiDir = path.join(root, 'proto', 'api');
const certsPath = path.join(root, 'proto', 'isrg-roots.pem');

/** The v1 read-only tool surface only needs these service protos; imports are followed. */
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
const PROTO_PREFIX = 'app/proto/api/';
// ISRG roots vendored by upstream for its own clients; used only for opt-in TLS pinning.
const CERT_FILES = ['x1', 'x2'].map((n) => `app/client/src/couchers/certs/isrg-root-${n}.pem`);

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

async function fetchBuffer(commit, file) {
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
    console.log(`Verified ${Object.keys(previous.files).length} proto files against pin`);
    return;
  }

  const commit = resolveRef(values.ref ?? previous?.commit ?? INITIAL_COMMIT);
  console.log(`Syncing protos from ${REPO}@${commit}`);

  // Breadth-first fetch following `import` statements from the root protos.
  const files = new Map();
  let frontier = [...ROOT_PROTOS];
  while (frontier.length > 0) {
    const batch = frontier.filter((f) => !files.has(f));
    if (batch.length === 0) break;
    const fetched = await Promise.all(
      batch.map(async (file) => ({
        file,
        body: await fetchBuffer(commit, `${PROTO_PREFIX}${file}`),
      })),
    );
    const next = [];
    for (const { file, body } of fetched) {
      files.set(file, body);
      for (const dep of importsOf(body.toString('utf8'))) {
        // google/protobuf/*.proto are well-known types provided by the compiler.
        if (!files.has(dep) && !dep.startsWith('google/protobuf/')) next.push(dep);
      }
    }
    frontier = next;
  }

  // google/protobuf/*.proto ship with the compiler; everything else is vendored.
  const vendored = [...files.keys()].filter((f) => !f.startsWith('google/protobuf/')).sort();
  for (const file of vendored) {
    const target = path.join(apiDir, file);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, files.get(file));
  }

  // Concatenate the ISRG roots for the opt-in TLS pinning path.
  const roots = await Promise.all(CERT_FILES.map((f) => fetchBuffer(commit, f)));
  writeFileSync(certsPath, roots.map((b) => b.toString('utf8').trim()).join('\n') + '\n');

  const pin = {
    repository: REPO,
    branch: BRANCH,
    commit,
    syncedAt: new Date().toISOString(),
    roots: ROOT_PROTOS,
    files: Object.fromEntries(vendored.map((f) => [f, sha256(files.get(f))])),
  };
  writeFileSync(pinPath, `${JSON.stringify(pin, null, 2)}\n`);
  console.log(`Vendored ${vendored.length} proto files + ISRG roots; pin updated`);
}

await main();
