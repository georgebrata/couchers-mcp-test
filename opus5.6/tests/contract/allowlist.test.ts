import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { METHOD_DEFINITIONS } from '../../src/grpc/methods.js';
import {
  ALLOWED_METHODS_V1,
  ALLOWED_METHODS_V1_NO_MESSAGES,
  MESSAGE_METHODS,
  PROBE_METHOD,
} from '../../src/security/allowlist.js';
import { ALL_TOOLS, selectTools } from '../../src/tools/index.js';

describe('allowlist parity', () => {
  it('covers exactly the 24 methods with the tool RPC union', () => {
    const used = new Set(ALL_TOOLS.flatMap((tool) => [...tool.rpcs]));
    expect([...used].sort()).toEqual([...ALLOWED_METHODS_V1].sort());
  });

  it('omits the three message methods from the no-messages list', () => {
    expect(ALLOWED_METHODS_V1_NO_MESSAGES).toHaveLength(21);
    for (const method of MESSAGE_METHODS) {
      expect(ALLOWED_METHODS_V1_NO_MESSAGES).not.toContain(method);
    }
  });

  it('generates exactly 25 unary methods', () => {
    expect(METHOD_DEFINITIONS.size).toBe(25);
    expect(METHOD_DEFINITIONS.has(PROBE_METHOD)).toBe(true);
    for (const method of METHOD_DEFINITIONS.values()) {
      expect(method.requestStream).toBe(false);
      expect(method.responseStream).toBe(false);
    }
  });

  it('hides message tools unless messages are enabled', () => {
    const hidden = selectTools({
      toolsets: ['profiles', 'inbox', 'events'],
      enableMessages: false,
    });
    expect(hidden).toHaveLength(19);
    const shown = selectTools({ toolsets: ['profiles', 'inbox', 'events'], enableMessages: true });
    expect(shown).toHaveLength(22);
  });

  it('does not ship write RPC stubs', () => {
    const genDir = path.resolve('src/gen');
    const files = readdirSync(genDir).filter((file) => file.endsWith('.ts'));
    const text = files.map((file) => readFileSync(path.join(genDir, file), 'utf8')).join('\n');
    expect(text).not.toMatch(/UpdateProfile|CreateHostRequest|SendDirectMessage|DeleteAccount/);
  });
});
