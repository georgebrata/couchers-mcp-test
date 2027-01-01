#!/usr/bin/env node
/**
 * Minimal comparison framework for couchers-mcp implementations.
 *
 * Usage:
 *   node compare/run.mjs
 *   node compare/run.mjs --run
 *
 * Discovers implementation folders at the repo root, scores each one, and
 * writes compare/out/report.json plus compare/out/REPORT.md.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT_DIR = path.join(ROOT, 'compare', 'out');
const RUN_CHECKS = process.argv.includes('--run');

const SKIP_DIRS = new Set([
  '.git',
  'compare',
  'node_modules',
  'coverage',
  'dist',
  '.github',
]);

const SOURCE_EXTENSIONS = new Set([
  '.ts',
  '.tsx',
  '.js',
  '.mjs',
  '.cjs',
  '.py',
  '.go',
  '.rs',
  '.java',
  '.kt',
]);

const GENERATED_MARKERS = ['/src/gen/', '/gen/', '/generated/', '.pb.', '_pb2.'];

const EXPECTED_TOOLS = [
  'couchers_ping',
  'couchers_get_account_info',
  'couchers_get_user',
  'couchers_get_lite_users',
  'couchers_list_friends',
  'couchers_list_friend_requests',
  'couchers_search_users',
  'couchers_list_references',
  'couchers_list_pending_references',
  'couchers_list_host_requests',
  'couchers_get_host_request',
  'couchers_list_stays',
  'couchers_get_response_rate',
  'couchers_list_message_threads',
  'couchers_list_notifications',
  'couchers_get_host_request_messages',
  'couchers_get_chat_messages',
  'couchers_search_messages',
  'couchers_search_events',
  'couchers_get_event',
  'couchers_list_public_trips',
  'couchers_list_communities',
];

function isImplementationDir(dir) {
  const markers = ['package.json', 'pyproject.toml', 'go.mod', 'Cargo.toml', 'src', 'README.md'];
  return markers.some((marker) => existsSync(path.join(dir, marker)));
}

function discoverImplementations() {
  return readdirSync(ROOT)
    .filter((name) => !name.startsWith('.') && !SKIP_DIRS.has(name))
    .map((name) => path.join(ROOT, name))
    .filter((dir) => statSync(dir).isDirectory() && isImplementationDir(dir))
    .sort();
}

function walkFiles(dir, files = []) {
  if (!existsSync(dir)) {
    return files;
  }
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name === 'coverage' || entry.name === '.git') {
      continue;
    }
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkFiles(full, files);
    } else {
      files.push(full);
    }
  }
  return files;
}

function isGenerated(file) {
  const normalized = file.replaceAll('\\', '/');
  return GENERATED_MARKERS.some((marker) => normalized.includes(marker));
}

function countLines(file) {
  const text = readFileSync(file, 'utf8');
  if (text.length === 0) {
    return { total: 0, code: 0, blank: 0, comment: 0 };
  }
  const lines = text.split(/\r?\n/);
  let blank = 0;
  let comment = 0;
  let code = 0;
  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed === '') {
      blank += 1;
    } else if (trimmed.startsWith('//') || trimmed.startsWith('#') || trimmed.startsWith('*') || trimmed.startsWith('/*')) {
      comment += 1;
    } else {
      code += 1;
    }
  }
  return { total: lines.length, code, blank, comment };
}

function readJson(file) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return undefined;
  }
}

function detectLanguage(dir) {
  if (existsSync(path.join(dir, 'package.json'))) return 'typescript/javascript';
  if (existsSync(path.join(dir, 'pyproject.toml')) || existsSync(path.join(dir, 'requirements.txt'))) return 'python';
  if (existsSync(path.join(dir, 'go.mod'))) return 'go';
  if (existsSync(path.join(dir, 'Cargo.toml'))) return 'rust';
  return 'unknown';
}

function collectText(files) {
  return files
    .filter((file) => SOURCE_EXTENSIONS.has(path.extname(file)) || file.endsWith('.md') || file.endsWith('.json'))
    .map((file) => {
      try {
        return readFileSync(file, 'utf8');
      } catch {
        return '';
      }
    })
    .join('\n');
}

function detectFunctionalities(dir, files, corpus) {
  const tools = EXPECTED_TOOLS.filter((tool) => corpus.includes(tool));
  return {
    mcpToolsFound: tools,
    mcpToolCount: tools.length,
    expectedToolCount: EXPECTED_TOOLS.length,
    toolCoverageRatio: Number((tools.length / EXPECTED_TOOLS.length).toFixed(3)),
    transports: {
      stdio: /serveStdio|stdio|StdioServerTransport|--transport stdio/.test(corpus),
      streamableHttp: /createMcpHandler|streamable-http|Streamable HTTP|\/mcp/.test(corpus),
    },
    oauth21: /OAuth 2\.1|oauth-protected-resource|PKCE|code_challenge/.test(corpus),
    grpc: /@grpc\/grpc-js|grpcio|google\.golang\.org\/grpc/.test(corpus),
    readOnlyAllowlist: existsSync(path.join(dir, 'proto', 'allowed-methods-v1.json')) || /allowed-methods-v1/.test(corpus),
    messageOptIn: /COUCHERS_ENABLE_MESSAGES/.test(corpus),
    writesDisabledByDefault: /COUCHERS_ENABLE_WRITES/.test(corpus),
    startupScopeProbe: /GetBlockedUsers|scope-probe|unrestricted/.test(corpus),
    rateLimiting: /rate-limiter|RateLimiter|token bucket|COUCHERS_RATE_/.test(corpus),
    piiRedaction: /redact|REDACTED/.test(corpus),
    untrustedEnvelope: /untrusted_third_party_member_data/.test(corpus),
    docker: existsSync(path.join(dir, 'Dockerfile')),
    ci: existsSync(path.join(dir, '.github', 'workflows')) || existsSync(path.join(ROOT, '.github', 'workflows')),
  };
}

function parseCoverage(dir) {
  const summary = readJson(path.join(dir, 'coverage', 'coverage-summary.json'));
  if (summary?.total) {
    return {
      source: 'coverage-summary.json',
      lines: summary.total.lines?.pct ?? null,
      statements: summary.total.statements?.pct ?? null,
      functions: summary.total.functions?.pct ?? null,
      branches: summary.total.branches?.pct ?? null,
    };
  }
  const lcov = path.join(dir, 'coverage', 'lcov.info');
  if (existsSync(lcov)) {
    const text = readFileSync(lcov, 'utf8');
    const linesFound = [...text.matchAll(/^LF:(\d+)/gm)].reduce((sum, match) => sum + Number(match[1]), 0);
    const linesHit = [...text.matchAll(/^LH:(\d+)/gm)].reduce((sum, match) => sum + Number(match[1]), 0);
    return {
      source: 'lcov.info',
      lines: linesFound === 0 ? null : Number(((linesHit / linesFound) * 100).toFixed(2)),
      statements: null,
      functions: null,
      branches: null,
    };
  }
  return {
    source: null,
    lines: null,
    statements: null,
    functions: null,
    branches: null,
  };
}

function runCommand(cwd, command, args) {
  const result = spawnSync(command, args, {
    cwd,
    encoding: 'utf8',
    env: process.env,
    timeout: 180_000,
  });
  return {
    command: [command, ...args].join(' '),
    ok: result.status === 0,
    status: result.status,
    stdout: result.stdout ?? '',
    stderr: result.stderr ?? '',
  };
}

function detectTestCommand(dir, pkg) {
  if (pkg?.scripts?.['test:unit']) return ['npm', ['run', 'test:unit']];
  if (pkg?.scripts?.test) return ['npm', ['test']];
  if (existsSync(path.join(dir, 'pyproject.toml')) || existsSync(path.join(dir, 'pytest.ini'))) {
    return ['python3', ['-m', 'pytest']];
  }
  if (existsSync(path.join(dir, 'go.mod'))) return ['go', ['test', './...']];
  return undefined;
}

function scoreReliability(analysis) {
  const checks = {
    tests_exist: analysis.tests.fileCount > 0,
    tests_pass_or_coverage:
      analysis.tests.run?.ok === true || (typeof analysis.coverage.lines === 'number' && analysis.coverage.lines >= 80),
    static_quality: Boolean(analysis.quality.typecheck || analysis.quality.lint || analysis.quality.compiler),
    security_controls:
      analysis.functionalities.readOnlyAllowlist &&
      analysis.functionalities.piiRedaction &&
      analysis.functionalities.startupScopeProbe,
    operability: analysis.docs.readme && analysis.docs.security && (analysis.functionalities.ci || analysis.functionalities.docker),
  };
  const score = Object.values(checks).filter(Boolean).length;
  return { score, max: 5, checks };
}

function analyzeImplementation(dir) {
  const name = path.basename(dir);
  const files = walkFiles(dir);
  const sourceFiles = files.filter((file) => SOURCE_EXTENSIONS.has(path.extname(file)));
  const testFiles = files.filter((file) =>
    /\.(test|spec)\.(ts|js|mjs)$/.test(file) || /(?:^|\/)test_.*\.py$/.test(file) || /_test\.go$/.test(file),
  );
  const generated = sourceFiles.filter((file) => isGenerated(file));
  const handwritten = sourceFiles.filter((file) => !isGenerated(file) && !testFiles.includes(file));
  const pkg = readJson(path.join(dir, 'package.json'));
  const corpus = collectText(files);

  const loc = {
    handwritten: handwritten.reduce(
      (acc, file) => {
        const counts = countLines(file);
        acc.total += counts.total;
        acc.code += counts.code;
        return acc;
      },
      { total: 0, code: 0 },
    ),
    generated: generated.reduce(
      (acc, file) => {
        const counts = countLines(file);
        acc.total += counts.total;
        acc.code += counts.code;
        return acc;
      },
      { total: 0, code: 0 },
    ),
    tests: testFiles.reduce(
      (acc, file) => {
        const counts = countLines(file);
        acc.total += counts.total;
        acc.code += counts.code;
        return acc;
      },
      { total: 0, code: 0 },
    ),
  };

  const analysis = {
    name,
    path: path.relative(ROOT, dir),
    language: detectLanguage(dir),
    packageName: pkg?.name ?? null,
    version: pkg?.version ?? null,
    files: {
      total: files.length,
      source: sourceFiles.length,
      handwritten: handwritten.length,
      generated: generated.length,
      tests: testFiles.length,
    },
    loc,
    dependencies: {
      runtime: pkg?.dependencies ? Object.keys(pkg.dependencies).length : 0,
      development: pkg?.devDependencies ? Object.keys(pkg.devDependencies).length : 0,
    },
    docs: {
      readme: existsSync(path.join(dir, 'README.md')),
      security: existsSync(path.join(dir, 'SECURITY.md')),
      license: existsSync(path.join(dir, 'LICENSE')),
    },
    quality: {
      typecheck: Boolean(pkg?.scripts?.typecheck),
      lint: Boolean(pkg?.scripts?.lint),
      compiler: existsSync(path.join(dir, 'tsconfig.json')) || existsSync(path.join(dir, 'pyproject.toml')),
    },
    functionalities: detectFunctionalities(dir, files, corpus),
    tests: {
      fileCount: testFiles.length,
      run: null,
    },
    coverage: parseCoverage(dir),
    checks: {},
  };

  if (RUN_CHECKS) {
    if (pkg?.scripts?.typecheck) {
      analysis.checks.typecheck = runCommand(dir, 'npm', ['run', 'typecheck']);
    }
    if (pkg?.scripts?.lint) {
      analysis.checks.lint = runCommand(dir, 'npm', ['run', 'lint']);
    }
    const testCommand = detectTestCommand(dir, pkg);
    if (testCommand) {
      const [command, args] = testCommand;
      analysis.tests.run = runCommand(dir, command, args);
      analysis.coverage = parseCoverage(dir);
    }
  }

  analysis.reliability = scoreReliability(analysis);
  return analysis;
}

function markdownReport(results) {
  const lines = [
    '# Implementation comparison',
    '',
    `Generated: ${new Date().toISOString()}`,
    `Checks executed: ${RUN_CHECKS ? 'yes' : 'no'}`,
    '',
    '| Implementation | Language | Handwritten LOC | Tests | Tool coverage | Line coverage | Reliability |',
    '| --- | --- | ---: | ---: | ---: | ---: | ---: |',
  ];
  for (const item of results) {
    const coverage = item.coverage.lines == null ? 'n/a' : `${item.coverage.lines}%`;
    lines.push(
      `| ${item.name} | ${item.language} | ${item.loc.handwritten.code} | ${item.tests.fileCount} | ${item.functionalities.mcpToolCount}/${item.functionalities.expectedToolCount} | ${coverage} | ${item.reliability.score}/${item.reliability.max} |`,
    );
  }
  lines.push('', '## Per-implementation details', '');
  for (const item of results) {
    lines.push(`### ${item.name}`, '');
    lines.push(`- Path: \`${item.path}\``);
    lines.push(`- Language: ${item.language}`);
    lines.push(`- Handwritten source LOC: ${item.loc.handwritten.code} (${item.files.handwritten} files)`);
    lines.push(`- Generated source LOC: ${item.loc.generated.code}`);
    lines.push(`- Test LOC: ${item.loc.tests.code} across ${item.tests.fileCount} files`);
    lines.push(`- Runtime / dev dependencies: ${item.dependencies.runtime} / ${item.dependencies.development}`);
    lines.push(`- MCP tools detected: ${item.functionalities.mcpToolsFound.join(', ') || 'none'}`);
    lines.push(`- Transports: stdio=${item.functionalities.transports.stdio}, http=${item.functionalities.transports.streamableHttp}`);
    lines.push(`- OAuth 2.1: ${item.functionalities.oauth21}`);
    lines.push(`- gRPC: ${item.functionalities.grpc}`);
    lines.push(`- Allowlist: ${item.functionalities.readOnlyAllowlist}`);
    lines.push(`- Scope probe: ${item.functionalities.startupScopeProbe}`);
    lines.push(`- Coverage source: ${item.coverage.source ?? 'none'}`);
    lines.push(`- Reliability checks: ${JSON.stringify(item.reliability.checks)}`);
    if (item.tests.run) {
      lines.push(`- Test run: ${item.tests.run.ok ? 'passed' : 'failed'} (\`${item.tests.run.command}\`)`);
    }
    lines.push('');
  }
  lines.push('## Reliability rubric', '');
  const rubric = readJson(path.join(ROOT, 'compare', 'rubric.json'));
  for (const criterion of rubric.criteria) {
    lines.push(`- ${criterion.points} point: ${criterion.description}`);
  }
  lines.push('');
  return `${lines.join('\n')}\n`;
}

const implementations = discoverImplementations();
if (implementations.length === 0) {
  console.error('No implementation folders found at the repository root.');
  process.exit(1);
}

const results = implementations.map(analyzeImplementation);
mkdirSync(OUT_DIR, { recursive: true });
writeFileSync(path.join(OUT_DIR, 'report.json'), `${JSON.stringify({ generatedAt: new Date().toISOString(), runChecks: RUN_CHECKS, results }, null, 2)}\n`);
writeFileSync(path.join(OUT_DIR, 'REPORT.md'), markdownReport(results));
process.stdout.write(markdownReport(results));
