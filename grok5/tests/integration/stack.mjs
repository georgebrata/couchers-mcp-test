#!/usr/bin/env node
// Manages a local Couchers backend for the integration suite.
// Usage: node tests/integration/stack.mjs up|seed|down|logs
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', '..');
const pin = JSON.parse(readFileSync(path.join(root, 'proto', 'UPSTREAM_PIN.json'), 'utf8'));
const checkout = path.resolve(
  process.env.COUCHERS_UPSTREAM_DIR || path.join(root, '.couchers-upstream'),
);
const app = path.join(checkout, 'app');
const seedFile = path.join(here, '.seed.json');
const MARKER = 'COUCHERS_MCP_SEED=';

const compose = [
  'compose',
  '-p',
  'couchers-mcp-it',
  '-f',
  path.join(app, 'docker-compose.yml'),
  '-f',
  path.join(here, 'compose.override.yml'),
];

function run(cmd, args, options = {}) {
  return execFileSync(cmd, args, { stdio: 'inherit', encoding: 'utf8', ...options });
}
const capture = (cmd, args, options = {}) =>
  run(cmd, args, { stdio: ['pipe', 'pipe', 'inherit'], maxBuffer: 16 * 1024 * 1024, ...options });

function requireTool(cmd, args) {
  if (spawnSync(cmd, args, { stdio: 'ignore' }).status !== 0) {
    throw new Error(
      `"${[cmd, ...args].join(' ')}" failed. Install it and make sure it is running.`,
    );
  }
}

function fetchUpstream() {
  mkdirSync(checkout, { recursive: true });
  const git = (...args) => run('git', args, { cwd: checkout });
  if (!existsSync(path.join(checkout, '.git'))) {
    git('init', '--quiet');
    git('remote', 'add', 'origin', `https://github.com/${pin.repository}.git`);
  }
  const head = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: checkout, encoding: 'utf8' });
  if (head.stdout?.trim() === pin.commit) return;
  git('fetch', '--quiet', '--depth', '1', 'origin', pin.commit);
  git('checkout', '--quiet', '--detach', 'FETCH_HEAD');
}

async function waitForBackend(timeoutMs = 10 * 60_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const probe = spawnSync(
      'docker',
      [...compose, 'exec', '-T', 'backend', 'python', 'src/healthcheck.py'],
      { stdio: 'ignore' },
    );
    if (probe.status === 0) return;
    await new Promise((resolve) => setTimeout(resolve, 5_000));
  }
  throw new Error('The Couchers backend did not become ready in time');
}

function seed() {
  const methods = JSON.parse(
    readFileSync(path.join(root, 'proto', 'allowed-methods-v1.json'), 'utf8'),
  );
  const out = capture(
    'docker',
    [
      ...compose,
      'exec',
      '-T',
      '-e',
      'PROMETHEUS_MULTIPROC_DIR=/tmp',
      '-e',
      `SEED_ALLOWED_METHODS=${JSON.stringify(methods)}`,
      'backend',
      'python',
      '-',
    ],
    { input: readFileSync(path.join(here, 'seed.py'), 'utf8') },
  );
  const line = out.split('\n').find((l) => l.startsWith(MARKER));
  if (!line) throw new Error(`Seeder produced no result:\n${out}`);
  writeFileSync(seedFile, line.slice(MARKER.length), { mode: 0o600 });
  console.log(`Seeded local backend; details written to ${path.relative(root, seedFile)}`);
}

async function up() {
  requireTool('git', ['--version']);
  requireTool('make', ['--version']);
  requireTool('docker', ['compose', 'version']);
  fetchUpstream();
  run('make', ['protos'], { cwd: path.join(app, 'backend') });
  // Postgres and Valkey start as dependencies. The proxy and media services are not needed.
  run('docker', [...compose, 'up', '--build', '--detach', 'backend', 'maildev']);
  await waitForBackend();
  seed();
}

const commands = {
  up,
  seed,
  logs: () => run('docker', [...compose, 'logs', '--no-color', '--tail', '300', 'backend']),
  down: () => {
    rmSync(seedFile, { force: true });
    if (existsSync(app)) run('docker', [...compose, 'down', '--volumes', '--remove-orphans']);
  },
};

const command = commands[process.argv[2]];
if (!command) {
  console.error(`Usage: stack.mjs ${Object.keys(commands).join('|')}`);
  process.exit(2);
}
try {
  await command();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
