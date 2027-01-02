import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const generated = path.join(root, 'src', 'gen');
const protoDir = path.join(root, 'proto', 'api');
const buf = path.join(path.dirname(require.resolve('@bufbuild/buf/package.json')), 'bin', 'buf');
const plugin = path.join(
  path.dirname(require.resolve('ts-proto/package.json')),
  'build',
  'src',
  'plugin.js',
);
const options = [
  'outputServices=grpc-js',
  'esModuleInterop=true',
  'useOptionals=messages',
  'forceLong=string',
  'importSuffix=.js',
  'oneof=unions',
  'env=node',
  'outputJsonMethods=false',
];

function files(dir, base = dir) {
  return readdirSync(dir, { withFileTypes: true })
    .flatMap((entry) => {
      const full = path.join(dir, entry.name);
      return entry.isDirectory()
        ? files(full, base)
        : [path.relative(base, full).split(path.sep).join('/')];
    })
    .sort();
}
function run(args) {
  const result = spawnSync(process.execPath, [buf, ...args], {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    env: {
      ...process.env,
      BUF_CACHE_DIR: process.env.BUF_CACHE_DIR ?? path.join(os.tmpdir(), 'gptluna6-buf-cache'),
    },
  });
  if (result.status !== 0)
    throw new Error(result.stderr || result.stdout || `buf ${args[0]} failed`);
}
const work = mkdtempSync(path.join(os.tmpdir(), 'gptluna6-protos-'));
try {
  const out = path.join(work, 'gen');
  mkdirSync(out, { recursive: true });
  const template = {
    version: 'v2',
    plugins: [{ local: [process.execPath, plugin], out, opt: options, include_imports: true }],
  };
  run(['generate', protoDir, '--template', JSON.stringify(template)]);
  for (const file of files(out)) {
    const target = path.join(out, file);
    const source = readFileSync(target, 'utf8');
    writeFileSync(
      target,
      source.startsWith('// @ts-nocheck') ? source : `// @ts-nocheck\n${source}`,
    );
  }
  const generatedFiles = files(out);
  const check = process.argv.includes('--check');
  if (check) {
    const existing = files(generated);
    const stale = [...new Set([...generatedFiles, ...existing])].filter(
      (file) =>
        !generatedFiles.includes(file) ||
        !existing.includes(file) ||
        readFileSync(path.join(out, file), 'utf8') !==
          readFileSync(path.join(generated, file), 'utf8').replace(/\r\n/g, '\n'),
    );
    if (stale.length)
      throw new Error(
        `Generated protobuf code drifted. Run npm run proto:gen.\n${stale.join('\n')}`,
      );
    process.stdout.write(
      `Generated protobufs match the pinned sources (${generatedFiles.length} files).\n`,
    );
  } else {
    rmSync(generated, { recursive: true, force: true });
    for (const file of generatedFiles) {
      const target = path.join(generated, file);
      mkdirSync(path.dirname(target), { recursive: true });
      writeFileSync(target, readFileSync(path.join(out, file)));
    }
    process.stdout.write(`Generated ${generatedFiles.length} protobuf files.\n`);
  }
} finally {
  rmSync(work, { recursive: true, force: true });
}
