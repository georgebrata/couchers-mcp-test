#!/usr/bin/env node
// Packs the package, installs the tarball in a clean directory, and runs the CLI.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const run = (cmd, args, cwd, env = {}) =>
  execFileSync(cmd, args, {
    cwd,
    encoding: 'utf8',
    shell: process.platform === 'win32' && cmd === npm,
    env: { ...process.env, ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

const work = mkdtempSync(path.join(os.tmpdir(), 'couchers-pack-'));
try {
  run(npm, ['run', 'build'], root);
  const [info] = JSON.parse(run(npm, ['pack', '--json', '--pack-destination', work], root));
  const files = info.files.map((f) => f.path);
  for (const required of [
    'dist/index.js',
    'proto/allowed-methods-v1.json',
    'LICENSE',
    'README.md',
  ]) {
    if (!files.includes(required)) throw new Error(`Tarball is missing ${required}`);
  }
  const leaked = files.filter((f) => /^(tests|src|scripts)\//.test(f));
  if (leaked.length) throw new Error(`Tarball contains unexpected files: ${leaked.join(', ')}`);

  writeFileSync(path.join(work, 'package.json'), '{"private":true}');
  run(
    npm,
    ['install', '--ignore-scripts', '--no-audit', '--no-fund', path.join(work, info.filename)],
    work,
  );
  const cli = path.join(work, 'node_modules', info.name, 'dist', 'index.js');
  const version = run(process.execPath, [cli, '--version'], work).trim();
  if (version !== info.version) throw new Error(`Unexpected version ${version}`);
  const methods = JSON.parse(run(process.execPath, [cli, 'allowed-methods'], work));
  if (methods.length !== 24) throw new Error('Unexpected allowlist length');

  // Loading the HTTP stack proves every runtime dependency is declared.
  try {
    run(process.execPath, [cli, '--transport', 'http'], work, {
      COUCHERS_API_KEY: '',
      MCP_OPERATOR_PASSPHRASE_HASH: '',
    });
    throw new Error('HTTP mode started without configuration');
  } catch (error) {
    if (!String(error.stderr).includes('MCP_OPERATOR_PASSPHRASE_HASH')) throw error;
  }
  console.log(`Smoke test passed: ${info.filename} (${files.length} files, ${info.size} bytes)`);
} catch (error) {
  console.error(error.stderr || error.message);
  process.exitCode = 1;
} finally {
  rmSync(work, { recursive: true, force: true });
}
