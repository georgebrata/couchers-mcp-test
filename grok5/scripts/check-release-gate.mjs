#!/usr/bin/env node
// Blocks a release until maintainer approval and client compatibility are recorded.
// Usage: node scripts/check-release-gate.mjs [--tag grok5-v1.2.3] [--require-publishable]
import { createHash } from 'node:crypto';
import { readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

/** Every client group and check that must pass. Kept here so deleting entries cannot open the gate. */
export const REQUIRED_CHECKS = {
  chatgpt: ['discovery', 'oauth-sign-in', 'tools-list-scoped', 'ping', 'search'],
  'claude-web': ['cloud-connect', 'oauth-sign-in', 'tools-list', 'read-call', 'error-mapping'],
  'claude-desktop': ['clean-startup', 'keychain', 'scope-probe', 'read-call', 'oauth-sign-in'],
  grok: ['connector-registration', 'read-call', 'cli-doctor', 'cli-http'],
  'deepseek-harness': ['tools-list', 'read-call', 'bridge-documented'],
  kimi: ['cli-connect', 'oauth-sign-in', 'hosted-toolset'],
  cursor: ['toolset-filtering', 'error-display', 'pagination', 'oauth-sign-in'],
};

// Mirrors LIMIT_CEILINGS in src/config.ts.
export const IMPLEMENTED_LIMITS = { perToolPerMinute: 20, aggregatePerMinute: 60, concurrency: 3 };

const filled = (v) => typeof v === 'string' && v.trim().length > 0;
const isDate = (v) => filled(v) && /^\d{4}-\d{2}-\d{2}/.test(v) && !Number.isNaN(Date.parse(v));
const isHttps = (v) => filled(v) && URL.parse(v)?.protocol === 'https:';

/** Returns the list of unmet requirements. An empty list opens the gate. */
export function evaluateGate({ gate, results, pkg, manifest, tag, requirePublishable }) {
  const problems = [];
  const need = (condition, message) => {
    if (!condition) problems.push(message);
  };

  need(gate?.schemaVersion === 1, 'release-gate.json: unsupported schemaVersion');
  const approval = gate?.maintainerApproval ?? {};
  need(approval.approved === true, 'Maintainer approval is missing');
  need(filled(approval.approvedBy), 'maintainerApproval.approvedBy is required');
  need(isDate(approval.approvedAt), 'maintainerApproval.approvedAt must be an ISO date');
  need(
    isHttps(approval.evidenceUrl),
    'maintainerApproval.evidenceUrl must link to written approval',
  );
  need(
    ['self-service', 'admin-approved'].includes(approval.keyIssuance),
    'maintainerApproval.keyIssuance must be "self-service" or "admin-approved"',
  );

  const ident = gate?.clientIdentification ?? {};
  need(ident.agreed === true, 'Client identification headers are not agreed');
  need(
    ident.userAgent === 'couchers-mcp/<version>',
    'clientIdentification.userAgent must match the implemented "couchers-mcp/<version>"',
  );
  need(
    ident.clientPlatformHeader === null,
    'An agreed x-couchers-client-platform value must be implemented in src/grpc/channel.ts first',
  );

  const limits = gate?.rateLimits ?? {};
  need(limits.agreed === true, 'Rate limits are not agreed');
  for (const [key, implemented] of Object.entries(IMPLEMENTED_LIMITS)) {
    const agreed = limits[key];
    need(
      Number.isInteger(agreed) && agreed >= implemented,
      `rateLimits.${key} must be agreed and at least the implemented ceiling of ${implemented}`,
    );
  }

  const digest = createHash('sha256').update(manifest).digest('hex');
  need(
    gate?.allowedMethodsSha256 === digest,
    `allowedMethodsSha256 must equal the approved manifest digest (${digest})`,
  );

  const clients = Array.isArray(results?.clients) ? results.clients : [];
  for (const [id, checks] of Object.entries(REQUIRED_CHECKS)) {
    need(gate?.compatibility?.[id] === 'pass', `Compatibility with ${id} has not passed`);
    const client = clients.find((c) => c?.id === id);
    if (!client) {
      problems.push(`tests/compat/results.json has no entry for ${id}`);
      continue;
    }
    need(
      filled(client.testedBy) && isDate(client.testedAt) && filled(client.clientVersion),
      `${id}: testedBy, testedAt and clientVersion are required`,
    );
    const open = checks.filter((check) => client.checks?.[check] !== 'pass');
    need(open.length === 0, `${id}: checks not passed: ${open.join(', ')}`);
  }

  if (tag !== undefined) {
    need(
      tag === `grok5-v${pkg.version}`,
      `Tag ${tag} does not match package version ${pkg.version}`,
    );
  }
  if (requirePublishable) {
    need(pkg.private !== true, 'package.json is still marked "private": true');
  }
  return problems;
}

function main() {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const read = (f) => readFileSync(path.join(root, f));
  const json = (f) => JSON.parse(read(f).toString('utf8'));
  const { values } = parseArgs({
    options: {
      tag: { type: 'string' },
      'require-publishable': { type: 'boolean', default: false },
    },
  });
  const problems = evaluateGate({
    gate: json('release-gate.json'),
    results: json('tests/compat/results.json'),
    pkg: json('package.json'),
    manifest: read('proto/allowed-methods-v1.json'),
    tag: values.tag,
    requirePublishable: values['require-publishable'],
  });
  if (problems.length === 0) {
    console.log('Release gate is open.');
    return;
  }
  console.error(`Release gate is closed (${problems.length} unmet requirements):`);
  for (const p of problems) console.error(`  - ${p}`);
  process.exitCode = 1;
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) main();
