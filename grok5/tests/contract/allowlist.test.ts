import { createHash } from 'node:crypto';
import { X509Certificate } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  ISRG_ROOTS_PEM,
  PROTO_METHODS,
  PROTO_SERVICES,
  SENSITIVE_PROTO_FIELDS,
} from '../../src/gen/proto-meta.js';
import { METHODS } from '../../src/grpc/methods.js';
import {
  ALLOWED_METHODS,
  isAllowedMethod,
  isMessageMethod,
  MESSAGE_METHODS,
  PROBE_METHOD,
  runtimeAllowlist,
} from '../../src/security/allowlist.js';
import { ALL_TOOLS } from '../../src/tools/registry.js';
import { normalizeAccess, selectTools } from '../../src/tools/toolsets.js';

const read = (p: string) => readFileSync(new URL(`../../${p}`, import.meta.url));
const manifest = JSON.parse(read('proto/allowed-methods-v1.json').toString()) as string[];

describe('allowlist contract', () => {
  it('has exactly 24 distinct methods and matches the generated copy', () => {
    expect(manifest).toHaveLength(24);
    expect(new Set(manifest).size).toBe(24);
    expect([...ALLOWED_METHODS]).toEqual(manifest);
  });

  it('equals the union of methods declared by the 22 tools', () => {
    expect(ALL_TOOLS).toHaveLength(22);
    expect(new Set(ALL_TOOLS.map((t) => t.name)).size).toBe(22);
    const declared = new Set(ALL_TOOLS.flatMap((t) => t.methods));
    expect([...declared].sort()).toEqual([...manifest].sort());
  });

  it('binds every method to the matching generated definition', () => {
    expect(Object.keys(METHODS).sort()).toEqual([...manifest].sort());
    for (const [path, spec] of Object.entries(METHODS)) expect(spec.def.path).toBe(path);
  });

  it.each([...manifest, PROBE_METHOD])('%s is a unary AUTH_LEVEL_SECURE method', (m) => {
    const meta = PROTO_METHODS[m];
    expect(meta?.kind).toBe('unary');
    expect(meta?.authLevel).toBe('AUTH_LEVEL_SECURE');
    expect(PROTO_SERVICES[meta?.service ?? '']?.authLevel).toBe('AUTH_LEVEL_SECURE');
  });

  it('keeps the probe outside the allowlist', () => {
    expect(isAllowedMethod(PROBE_METHOD)).toBe(false);
    expect(isAllowedMethod(manifest[0] ?? '')).toBe(true);
  });

  it('derives the 21-method subset from the message tools', () => {
    const gated = ALL_TOOLS.filter((t) => t.requiresMessages).flatMap((t) => t.methods);
    expect([...gated].sort()).toEqual([...MESSAGE_METHODS].sort());
    const open = new Set(ALL_TOOLS.filter((t) => !t.requiresMessages).flatMap((t) => t.methods));
    expect(runtimeAllowlist(false)).toEqual(open);
    expect(open.size).toBe(21);
    expect(runtimeAllowlist(true).size).toBe(24);
    expect(MESSAGE_METHODS.every(isMessageMethod)).toBe(true);
  });

  it('contains no mutating verbs', () => {
    for (const m of manifest) {
      expect(m).not.toMatch(/\/(Create|Update|Delete|Send|Set|Mark|Respond|Remove|Block|Join)/);
    }
  });
});

describe('toolsets', () => {
  const count = (t: Parameters<typeof normalizeAccess>) =>
    selectTools(ALL_TOOLS, normalizeAccess(...t)).length;
  it('partitions tools as specified', () => {
    expect(count([['profiles'], false])).toBe(9);
    expect(count([['inbox'], false])).toBe(6);
    expect(count([['inbox'], true])).toBe(9);
    expect(count([['events'], true])).toBe(4);
    expect(count([['profiles', 'inbox', 'events'], false])).toBe(19);
    expect(count([['profiles', 'inbox', 'events'], true])).toBe(22);
  });
});

describe('vendored upstream', () => {
  it('matches recorded hashes', () => {
    const pin = JSON.parse(read('proto/UPSTREAM_PIN.json').toString()) as {
      commit: string;
      files: Record<string, string>;
    };
    expect(pin.commit).toMatch(/^[0-9a-f]{40}$/);
    for (const [file, hash] of Object.entries(pin.files)) {
      expect(
        createHash('sha256')
          .update(read(`proto/api/${file}`))
          .digest('hex'),
      ).toBe(hash);
    }
  });

  it('extracts sensitive fields and rate limits', () => {
    expect(SENSITIVE_PROTO_FIELDS).toContain('password');
    expect(PROTO_METHODS['/org.couchers.api.core.API/Ping']?.rateLimit?.perIp).toBe(300);
  });

  it('ships four ISRG roots', () => {
    const certs = ISRG_ROOTS_PEM.match(
      /-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g,
    );
    expect(certs).toHaveLength(4);
    for (const c of certs ?? [])
      expect(new X509Certificate(c).subject).toMatch(/ISRG|Internet Security/);
  });
});
