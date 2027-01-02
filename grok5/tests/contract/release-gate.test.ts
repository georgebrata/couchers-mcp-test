import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { LIMIT_CEILINGS } from '../../src/config.js';
import type { Loose } from '../helpers/harness.js';

interface GateModule {
  REQUIRED_CHECKS: Record<string, string[]>;
  IMPLEMENTED_LIMITS: Record<string, number>;
  evaluateGate: (input: Record<string, unknown>) => string[];
}

const moduleUrl = new URL('../../scripts/check-release-gate.mjs', import.meta.url).href;
const { REQUIRED_CHECKS, IMPLEMENTED_LIMITS, evaluateGate } = (await import(
  moduleUrl
)) as GateModule;

const read = (p: string) => readFileSync(new URL(`../../${p}`, import.meta.url));
const json = (p: string): Loose => JSON.parse(read(p).toString());
const manifest = read('proto/allowed-methods-v1.json');

function approved() {
  const gate = json('release-gate.json');
  gate.maintainerApproval = {
    approved: true,
    approvedBy: 'maintainer',
    approvedAt: '2027-02-01',
    evidenceUrl: 'https://github.com/Couchers-org/couchers/discussions/1',
    keyIssuance: 'admin-approved',
  };
  gate.clientIdentification = {
    agreed: true,
    userAgent: 'couchers-mcp/<version>',
    clientPlatformHeader: null,
  };
  gate.rateLimits = { agreed: true, ...LIMIT_CEILINGS };
  gate.allowedMethodsSha256 = createHash('sha256').update(manifest).digest('hex');
  for (const id of Object.keys(REQUIRED_CHECKS)) gate.compatibility[id] = 'pass';
  const results = json('tests/compat/results.json');
  for (const c of results.clients) {
    Object.assign(c, { testedBy: 'qa', testedAt: '2027-02-02', clientVersion: '1.0' });
    for (const k of Object.keys(c.checks)) c.checks[k] = 'pass';
  }
  return { gate, results, pkg: { version: '1.0.0' }, manifest, tag: 'grok5-v1.0.0' };
}

describe('release gate', () => {
  it('covers the same seven client groups everywhere', () => {
    const ids = Object.keys(REQUIRED_CHECKS).sort();
    expect(ids).toHaveLength(7);
    expect(Object.keys(json('release-gate.json').compatibility).sort()).toEqual(ids);
    const clients = json('tests/compat/results.json').clients as Loose[];
    expect(clients.map((c) => c.id).sort()).toEqual(ids);
    const checklist = read('tests/compat/checklist.md').toString();
    for (const c of clients) {
      expect(Object.keys(c.checks)).toEqual(REQUIRED_CHECKS[c.id]);
      expect(checklist).toContain(`\`${c.id}\``);
      for (const check of Object.keys(c.checks)) expect(checklist).toContain(`\`${check}\``);
    }
    expect(IMPLEMENTED_LIMITS).toEqual(LIMIT_CEILINGS);
  });

  it('keeps the package private while the gate is closed', () => {
    const pkg = json('package.json');
    const problems = evaluateGate({
      gate: json('release-gate.json'),
      results: json('tests/compat/results.json'),
      pkg,
      manifest,
    });
    if (problems.length > 0) expect(pkg.private).toBe(true);
  });

  it('opens only when every requirement is met', () => {
    expect(evaluateGate({ ...approved(), requirePublishable: true })).toEqual([]);
  });

  it.each<[string, (input: ReturnType<typeof approved>) => void]>([
    ['approval', (i) => (i.gate.maintainerApproval.approved = false)],
    ['evidence', (i) => (i.gate.maintainerApproval.evidenceUrl = 'http://example.com')],
    ['headers', (i) => (i.gate.clientIdentification.agreed = false)],
    ['limits', (i) => (i.gate.rateLimits.aggregatePerMinute = 10)],
    ['manifest', (i) => (i.manifest = Buffer.from('[]'))],
    ['matrix', (i) => delete i.gate.compatibility.kimi],
    ['results', (i) => i.results.clients.pop()],
    ['check', (i) => (i.results.clients[0].checks.ping = 'fail')],
    ['tag', (i) => (i.tag = 'grok5-v9.9.9')],
  ])('stays closed with a bad %s', (_name, mutate) => {
    const input = approved();
    mutate(input);
    expect(evaluateGate(input).length).toBeGreaterThan(0);
  });
});
