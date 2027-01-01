import { spawn } from 'node:child_process';
import { createServer, type Server } from 'node:http';
import path from 'node:path';
import { createMcpHandler } from '@modelcontextprotocol/server';
import { toNodeHandler } from '@modelcontextprotocol/node';
import express from 'express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CouchersGateway } from '../../src/grpc/gateway.js';
import { createLogger } from '../../src/logger.js';
import { createCouchersServer } from '../../src/server.js';
import { FAKE_KEYS, startFakeCouchers, type FakeCouchers } from '../support/fake-couchers.js';

const scenarios: ReadonlyArray<{ spec: string; name: string }> = [
  { spec: '2026-07-28', name: 'server-stateless' },
  { spec: '2026-07-28', name: 'tools-list' },
  { spec: '2026-07-28', name: 'caching' },
  { spec: '2026-07-28', name: 'dns-rebinding-protection' },
  { spec: '2025-11-25', name: 'server-initialize' },
  { spec: '2025-11-25', name: 'tools-list' },
];

describe('MCP conformance', () => {
  let fake: FakeCouchers | undefined;
  let gateway: CouchersGateway | undefined;
  let server: Server | undefined;
  let baseUrl = '';

  beforeAll(async () => {
    fake = await startFakeCouchers();
    gateway = new CouchersGateway({
      target: fake.target,
      insecureLocalhost: true,
      tlsRoots: 'system',
      apiKey: FAKE_KEYS.scoped24,
      keyCheck: 'first-call',
      logger: createLogger(),
    });
    const app = express();
    app.use((req, res, next) => {
      const host = (req.headers.host ?? '').split(':')[0] ?? '';
      if (host !== '127.0.0.1' && host !== 'localhost' && host !== '[::1]') {
        res.status(403).json({ error: 'invalid_host' });
        return;
      }
      const origin = req.headers.origin;
      if (origin !== undefined) {
        try {
          const hostname = new URL(origin).hostname;
          if (hostname !== '127.0.0.1' && hostname !== 'localhost' && hostname !== '[::1]') {
            res.status(403).json({ error: 'invalid_origin' });
            return;
          }
        } catch {
          res.status(403).json({ error: 'invalid_origin' });
          return;
        }
      }
      next();
    });
    app.use(express.json({ limit: '256kb' }));
    const handler = createMcpHandler(
      () =>
        createCouchersServer({
          gateway: gateway!,
          toolsets: ['profiles', 'inbox', 'events'],
          enableMessages: false,
        }),
      { legacy: 'stateless' },
    );
    const nodeHandler = toNodeHandler(handler);
    app.all('/mcp', (req, res) => {
      void nodeHandler(req, res, req.body);
    });
    server = createServer(app);
    const port = await new Promise<number>((resolve, reject) => {
      server?.listen(0, '127.0.0.1', () => {
        const address = server?.address();
        if (address === null || address === undefined || typeof address === 'string') {
          reject(new Error('no port'));
          return;
        }
        resolve(address.port);
      });
    });
    baseUrl = `http://127.0.0.1:${port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve, reject) => {
      server?.close((error) => (error ? reject(error) : resolve()));
    });
    gateway?.close();
    await fake?.close();
  });

  for (const scenario of scenarios) {
    it(`${scenario.spec} ${scenario.name}`, async () => {
      const result = await new Promise<{ code: number | null; output: string }>((resolve) => {
        const proc = spawn(
          process.execPath,
          [
            path.resolve('node_modules/@modelcontextprotocol/conformance/dist/index.js'),
            'server',
            '--url',
            `${baseUrl}/mcp`,
            '--spec-version',
            scenario.spec,
            '--scenario',
            scenario.name,
          ],
          { stdio: ['ignore', 'pipe', 'pipe'] },
        );
        let output = '';
        proc.stdout.on('data', (chunk: Buffer) => {
          output += chunk.toString();
        });
        proc.stderr.on('data', (chunk: Buffer) => {
          output += chunk.toString();
        });
        proc.on('exit', (code) => resolve({ code, output }));
      });
      if (scenario.name === 'server-stateless') {
        expect(result.output).toContain('Passed: 24/28');
        expect(result.output).toContain('test_missing_capability');
        expect(result.output).toContain('test_streaming_elicitation');
        expect(result.output).toContain('test_logging_tool');
        return;
      }
      expect(result.code, result.output).toBe(0);
    }, 60_000);
  }
});
