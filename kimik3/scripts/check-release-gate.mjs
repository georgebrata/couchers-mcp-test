#!/usr/bin/env node
// Phase 0 Go/No-Go release gate (PDF §8): a public release may only ship once
// Couchers.org maintainers have confirmed an approved API-key issuance path in
// writing. The sign-off is recorded in release-gate.json; this script fails
// until every required field is affirmative.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const gate = JSON.parse(readFileSync(path.join(root, 'release-gate.json'), 'utf8'));

const failures = [];
if (gate.maintainerApproval?.confirmed !== true) {
  failures.push(
    'maintainerApproval.confirmed is not true — written Couchers.org maintainer ' +
      'confirmation of an approved API-key issuance path is required (PDF §8 Phase 0).',
  );
}
if (
  gate.maintainerApproval?.keyIssuancePath !== 'self-service' &&
  gate.maintainerApproval?.keyIssuancePath !== 'admin-approved'
) {
  failures.push('maintainerApproval.keyIssuancePath must be "self-service" or "admin-approved".');
}
if (gate.compatibilityMatrix?.allPassed !== true) {
  failures.push('compatibilityMatrix.allPassed is not true (PDF §7.2 release criterion).');
}
if (gate.disclosures?.lastActiveNotice !== true || gate.disclosures?.privacyNotice !== true) {
  failures.push('README disclosures (last_active, privacy) must be confirmed present.');
}

if (failures.length > 0) {
  console.error('Release gate: NO-GO\n' + failures.map((f) => `  - ${f}`).join('\n'));
  process.exit(1);
}
console.log(
  `Release gate: GO (approved via ${gate.maintainerApproval.keyIssuancePath}, ${gate.maintainerApproval.reference ?? 'no reference'})`,
);
