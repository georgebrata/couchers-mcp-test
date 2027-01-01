#!/usr/bin/env node
/**
 * Generate TypeScript for the allowlisted RPCs only, then write the manifest
 * and the 21-method (no message content) allowlist.
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ALLOWLIST_PATH = path.join(ROOT, 'proto', 'allowed-methods-v1.json');
const NO_MESSAGES_PATH = path.join(ROOT, 'proto', 'allowed-methods-v1-no-messages.json');
const GEN_DIR = path.join(ROOT, 'src', 'gen');
const MANIFEST_PATH = path.join(GEN_DIR, 'manifest.json');
const PROBE_METHOD = '/org.couchers.blocking.Blocking/GetBlockedUsers';
const MESSAGE_METHODS = new Set([
  '/org.couchers.api.requests.Requests/GetHostRequestMessages',
  '/org.couchers.api.conversations.Conversations/GetGroupChatMessages',
  '/org.couchers.api.conversations.Conversations/SearchMessages',
]);

const CHECK = process.argv.includes('--check');

const toBufType = (rpcPath) => rpcPath.replace(/^\//, '').replaceAll('/', '.');

const run = (command, args, options = {}) => {
  const result = spawnSync(command, args, {
    cwd: ROOT,
    encoding: 'utf8',
    env: {
      ...process.env,
      PATH: `${path.join(ROOT, 'node_modules', '.bin')}:${process.env.PATH ?? ''}`,
    },
    ...options,
  });
  if (result.status !== 0) {
    throw new Error(`${command} ${args.join(' ')} failed:\n${result.stderr || result.stdout}`);
  }
  return result.stdout;
};

const walk = async (dir, files = []) => {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      await walk(full, files);
    } else {
      files.push(full);
    }
  }
  return files;
};

const hashTree = async (dir) => {
  const files = (await walk(dir)).sort();
  const hash = createHash('sha256');
  for (const file of files) {
    hash.update(path.relative(dir, file));
    hash.update(await readFile(file));
  }
  return hash.digest('hex');
};

const parseAuthLevels = async () => {
  const levels = new Map();
  const files = (await walk(path.join(ROOT, 'proto', 'api'))).filter((file) =>
    file.endsWith('.proto'),
  );
  for (const file of files) {
    const text = await readFile(file, 'utf8');
    const pkg = text.match(/^\s*package\s+([\w.]+)\s*;/m)?.[1];
    if (!pkg) {
      continue;
    }
    const serviceRe = /service\s+(\w+)\s*\{([\s\S]*?)^\}/gm;
    for (const match of text.matchAll(serviceRe)) {
      const service = match[1];
      const body = match[2] ?? '';
      const auth =
        body.match(/option\s+\(auth_level\)\s*=\s*(AUTH_LEVEL_\w+)/)?.[1] ?? 'AUTH_LEVEL_UNKNOWN';
      const rpcRe = /rpc\s+(\w+)\s*\(([^)]*)\)\s*returns\s*\(([^)]*)\)/g;
      for (const rpc of body.matchAll(rpcRe)) {
        const method = rpc[1];
        const request = rpc[2]?.trim() ?? '';
        const response = rpc[3]?.trim() ?? '';
        levels.set(`/${pkg}.${service}/${method}`, {
          authLevel: auth,
          clientStreaming: request.startsWith('stream '),
          serverStreaming: response.startsWith('stream '),
          requestType: request.replace(/^stream\s+/, ''),
          responseType: response.replace(/^stream\s+/, ''),
        });
      }
    }
  }
  return levels;
};

const collectGeneratedMethods = async (dir) => {
  const methods = [];
  for (const file of await walk(dir)) {
    if (!file.endsWith('.ts')) {
      continue;
    }
    const text = await readFile(file, 'utf8');
    for (const match of text.matchAll(/path:\s*"(\/[^"]+)"\s+as const/g)) {
      methods.push(match[1]);
    }
  }
  return [...new Set(methods)].sort();
};

const generateInto = (outDir, types) => {
  const args = ['generate', '--template', 'buf.gen.yaml', '--output', outDir];
  for (const type of types) {
    args.push('--type', type);
  }
  run('buf', args);
};

const main = async () => {
  const allowlist = JSON.parse(await readFile(ALLOWLIST_PATH, 'utf8'));
  if (!Array.isArray(allowlist) || allowlist.length !== 24) {
    throw new Error('allowed-methods-v1.json must contain exactly 24 methods');
  }
  const noMessages = allowlist.filter((method) => !MESSAGE_METHODS.has(method));
  await writeFile(NO_MESSAGES_PATH, `${JSON.stringify(noMessages, null, 2)}\n`);

  const types = [...allowlist, PROBE_METHOD].map(toBufType);
  const auth = await parseAuthLevels();

  const target = CHECK ? await mkdtemp(path.join(os.tmpdir(), 'couchers-gen-')) : GEN_DIR;
  if (!CHECK) {
    await rm(GEN_DIR, { recursive: true, force: true });
    await mkdir(GEN_DIR, { recursive: true });
  }

  generateInto(target, types);

  const generated = await collectGeneratedMethods(target);
  const expected = [...allowlist, PROBE_METHOD].sort();
  if (generated.join('\n') !== expected.join('\n')) {
    throw new Error(
      `Generated RPC set does not match the allowlist.\nexpected:\n${expected.join('\n')}\ngot:\n${generated.join('\n')}`,
    );
  }

  const methods = {};
  for (const rpc of expected) {
    const info = auth.get(rpc);
    if (!info) {
      throw new Error(`No proto definition found for ${rpc}`);
    }
    if (info.clientStreaming || info.serverStreaming) {
      throw new Error(`${rpc} is streaming; only unary RPCs are allowed`);
    }
    if (info.authLevel !== 'AUTH_LEVEL_SECURE') {
      throw new Error(`${rpc} is ${info.authLevel}, expected AUTH_LEVEL_SECURE`);
    }
    methods[rpc] = info;
  }

  const manifest = {
    generatedAt: new Date().toISOString(),
    allowlist,
    probeMethod: PROBE_METHOD,
    methods,
  };

  if (CHECK) {
    const current = await hashTree(GEN_DIR);
    await writeFile(
      path.join(target, 'manifest.json'),
      `${JSON.stringify({ ...manifest, generatedAt: 'check' }, null, 2)}\n`,
    );
    // Compare generated TypeScript only; the manifest timestamp is not part of the check hash.
    const regeneratedFiles = (await walk(target)).filter((file) => file.endsWith('.ts')).sort();
    const committedFiles = (await walk(GEN_DIR)).filter((file) => file.endsWith('.ts')).sort();
    if (regeneratedFiles.length !== committedFiles.length) {
      throw new Error('Generated file count differs from src/gen. Run npm run proto:gen.');
    }
    for (let i = 0; i < regeneratedFiles.length; i += 1) {
      const left = await readFile(regeneratedFiles[i]);
      const right = await readFile(committedFiles[i]);
      if (!left.equals(right)) {
        throw new Error(
          `Generated output is stale (${path.relative(target, regeneratedFiles[i])}). Run npm run proto:gen.`,
        );
      }
    }
    void current;
    await rm(target, { recursive: true, force: true });
    process.stderr.write('Generated protos are up to date.\n');
    return;
  }

  await writeFile(MANIFEST_PATH, `${JSON.stringify(manifest, null, 2)}\n`);
  process.stderr.write(`Generated ${expected.length} RPCs into src/gen\n`);
};

await main();
