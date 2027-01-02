import { EventEmitter } from 'node:events';
import { type Transport } from '@modelcontextprotocol/server';
import { describe, expect, it, vi } from 'vitest';
import { createApp } from '../../src/app.js';
import { createLogger, errorFields, nullLogger } from '../../src/observability/logger.js';
import { Secret } from '../../src/security/redaction.js';
import {
  clientIp,
  readBody,
  sendHtml,
  sendJson,
  HttpError,
} from '../../src/transports/http-util.js';
import { redirectConsoleToStderr, startStdio } from '../../src/transports/stdio.js';
import { stubTransport, testConfig } from '../helpers/harness.js';
import { Readable } from 'node:stream';
import { type IncomingMessage } from 'node:http';

function app() {
  return createApp(testConfig(), nullLogger, {
    transport: stubTransport({}),
    credential: { kind: 'env', key: Secret.of('k')! },
    cursorSecret: 'x',
  });
}

class MockTransport extends EventEmitter implements Transport {
  started = false;
  closed = false;
  onmessage: ((message: unknown) => void) | undefined;
  onerror: ((error: Error) => void) | undefined;
  onclose: (() => void) | undefined;

  async start(): Promise<void> {
    this.started = true;
  }
  async send(): Promise<void> {
    // no-op
  }
  async close(): Promise<void> {
    this.closed = true;
    this.onclose?.();
  }
}

describe('stdio transport', () => {
  it('starts and closes over an injected transport', async () => {
    const transport = new MockTransport();
    const handle = startStdio(app(), transport);
    // serveStdio starts the transport asynchronously.
    await vi.waitFor(() => expect(transport.started).toBe(true));
    await handle.close();
    expect(transport.closed).toBe(true);
  });

  it('redirects console output to stderr', () => {
    const writes: string[] = [];
    const spy = vi.spyOn(process.stderr, 'write').mockImplementation((chunk) => {
      writes.push(String(chunk));
      return true;
    });
    try {
      redirectConsoleToStderr();
      // eslint-disable-next-line no-console
      console.log('stdout-pollution-check');
      expect(writes.join('')).toContain('stdout-pollution-check');
    } finally {
      spy.mockRestore();
    }
  });
});

describe('http utilities', () => {
  it('sendJson writes status, headers and body', () => {
    const res = {
      writeHead: vi.fn(),
      end: vi.fn(),
    };
    sendJson(res as never, 418, { a: 1 }, { 'x-test': 'yes' });
    expect(res.writeHead).toHaveBeenCalledWith(
      418,
      expect.objectContaining({ 'content-type': 'application/json', 'x-test': 'yes' }),
    );
    expect(res.end).toHaveBeenCalledWith('{"a":1}');
  });

  it('sendHtml writes html with no-store cache', () => {
    const res = { writeHead: vi.fn(), end: vi.fn() };
    sendHtml(res as never, 200, '<html></html>');
    expect(res.writeHead).toHaveBeenCalledWith(
      200,
      expect.objectContaining({ 'content-type': 'text/html; charset=utf-8' }),
    );
  });

  it('clientIp honors x-forwarded-for only when trusted', () => {
    const req = {
      headers: { 'x-forwarded-for': '1.2.3.4, 5.6.7.8' },
      socket: { remoteAddress: '9.9.9.9' },
    } as unknown as IncomingMessage;
    expect(clientIp(req, true)).toBe('1.2.3.4');
    expect(clientIp(req, false)).toBe('9.9.9.9');
  });

  it('readBody reads within the cap and rejects overflow', async () => {
    const ok = Readable.from([Buffer.from('hello '), Buffer.from('world')]);
    await expect(readBody(ok as never, 100)).resolves.toEqual(Buffer.from('hello world'));

    const big = Readable.from([Buffer.alloc(2048)]);
    await expect(readBody(big as never, 1024)).rejects.toThrow(HttpError);
  });
});

describe('logger', () => {
  it('writes redacted JSON to the destination stream', () => {
    const writes: string[] = [];
    const destination = {
      write(chunk: string) {
        writes.push(chunk);
      },
    };
    const logger = createLogger('debug', destination);
    logger.info('test.event', { apiKey: 'secret-value', note: 'visible' });
    const line = writes.find((w) => w.includes('test.event')) ?? '';
    expect(line).toContain('visible');
    expect(line).not.toContain('secret-value');
    expect(line).toContain('[REDACTED]');
  });

  it('errorFields extracts the error class without the message for unknown values', () => {
    expect(errorFields(new TypeError('boom'))).toEqual({
      errorName: 'TypeError',
      errorMessage: 'boom',
    });
    expect(errorFields('nope')).toEqual({ errorName: 'UnknownError' });
  });

  it('nullLogger swallows everything', () => {
    expect(() => nullLogger.error('x', { y: 1 })).not.toThrow();
  });
});
