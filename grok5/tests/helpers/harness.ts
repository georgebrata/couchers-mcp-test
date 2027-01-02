import type { RpcTransport } from '../../src/grpc/channel.js';
import { GrpcStatus, RpcError, type ToolErrorBody } from '../../src/grpc/errors.js';
import { createGateway } from '../../src/grpc/gateway.js';
import { RateLimiter } from '../../src/grpc/rate-limiter.js';
import { createLogger } from '../../src/observability/logger.js';
import { createTelemetry } from '../../src/observability/telemetry.js';
import { runtimeAllowlist } from '../../src/security/allowlist.js';
import { CursorCodec } from '../../src/security/cursor.js';
import type { Envelope } from '../../src/security/envelope.js';
import { Redactor, Secret } from '../../src/security/redaction.js';
import type { ToolRuntime } from '../../src/tools/define-tool.js';
import { ALL_TOOLS } from '../../src/tools/registry.js';
import {
  defaultHandlers,
  dispatch,
  FakeRpcError,
  type Handlers,
} from '../fake-backend/handlers.js';

export const FAST_RETRY = { baseDelayMs: 1, sleep: () => Promise.resolve() };
export const WIDE_LIMITS = { perToolPerMinute: 1e6, aggregatePerMinute: 1e6, concurrency: 10 };

export interface MemoryTransport extends RpcTransport {
  handlers: Handlers;
  calls: { method: string; request: Record<string, unknown> }[];
  probeStatus: number;
  closed: boolean;
}

/** In-process transport that still serializes through protobuf. */
export function memoryTransport(): MemoryTransport {
  const t: MemoryTransport = {
    handlers: defaultHandlers(),
    calls: [],
    probeStatus: GrpcStatus.PERMISSION_DENIED,
    closed: false,
    async unary(path, serialize, deserialize, request) {
      t.calls.push({ method: path, request: request as Record<string, unknown> });
      serialize(request);
      try {
        return (await dispatch(t.handlers, path, request)) as ReturnType<typeof deserialize>;
      } catch (err) {
        if (err instanceof FakeRpcError) throw new RpcError(err.code, path, err.details);
        throw err;
      }
    },
    probe: () => Promise.resolve(t.probeStatus),
    close: () => {
      t.closed = true;
    },
  };
  return t;
}

export function captureLogger(redactor = new Redactor()) {
  const lines: string[] = [];
  const logger = createLogger({
    level: 'trace',
    redactor,
    destination: {
      write: (line: string) => {
        lines.push(line);
      },
    },
  });
  return { logger, lines, text: () => lines.join('') };
}

export function findTool(name: string) {
  const tool = ALL_TOOLS.find((t) => t.name === name);
  if (!tool) throw new Error(`unknown tool ${name}`);
  return tool;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Loose = any;

export function harness(options: { messages?: boolean } = {}) {
  const messages = options.messages ?? false;
  const transport = memoryTransport();
  const logs = captureLogger();
  const limiter = new RateLimiter(WIDE_LIMITS);
  const telemetry = createTelemetry();
  const runtime: ToolRuntime = {
    gateway: createGateway({
      transport,
      allowed: runtimeAllowlist(messages),
      limiter,
      logger: logs.logger,
      telemetry,
      retry: FAST_RETRY,
    }),
    limiter,
    cursors: CursorCodec.fromSecret(new Secret('test-secret')),
    logger: logs.logger,
    telemetry,
  };
  const run = (name: string, args: unknown = {}) =>
    findTool(name).execute(runtime, args, { messagesEnabled: messages });
  const ok = async (name: string, args: unknown = {}): Promise<Envelope<Loose>> => {
    const r = await run(name, args);
    if (!r.ok) throw new Error(`${name} failed: ${JSON.stringify(r.body)} ${logs.text()}`);
    return r.envelope;
  };
  const fail = async (name: string, args: unknown = {}): Promise<ToolErrorBody['error']> => {
    const r = await run(name, args);
    if (r.ok) throw new Error(`${name} unexpectedly succeeded`);
    return r.body.error;
  };
  const last = () => transport.calls.at(-1)?.request as Loose;
  return { transport, runtime, logs, run, ok, fail, last };
}
