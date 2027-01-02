import { randomUUID } from 'node:crypto';
import type { z } from 'zod';
import type { Toolset } from '../config.js';
import { toToolError, validationError, type ToolErrorBody } from '../grpc/errors.js';
import { scopeGateway, type RpcGateway, type ScopedRpc } from '../grpc/gateway.js';
import type { RateLimiter } from '../grpc/rate-limiter.js';
import type { Logger } from '../observability/logger.js';
import type { Telemetry } from '../observability/telemetry.js';
import type { AllowedMethod } from '../security/allowlist.js';
import type { CursorCodec, CursorScope, CursorState } from '../security/cursor.js';
import {
  envelopeSchema,
  TextBudget,
  wrap,
  type Envelope,
  type Page,
} from '../security/envelope.js';

export const READ_ONLY_ANNOTATIONS = Object.freeze({
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: true,
});

export interface ToolRuntime {
  readonly gateway: RpcGateway;
  readonly limiter: Pick<RateLimiter, 'admitTool'>;
  readonly cursors: CursorCodec;
  readonly logger: Logger;
  readonly telemetry: Telemetry;
}

export interface Pager {
  /** Upstream token for the requested page, or '' for the first page. */
  readonly token: string;
  /** Builds the page block from the upstream continuation token. */
  next(token: string | undefined, options?: { total?: number; hasMore?: boolean }): Page;
}

export interface ToolContext<M extends AllowedMethod> {
  readonly rpc: ScopedRpc<M>;
  readonly text: TextBudget;
  /** Whether private message content may appear in this response. */
  readonly messagesEnabled: boolean;
  readonly pager: Pager;
}

export interface ToolOutput<T> {
  data: T;
  page?: Page;
  count?: number;
}

export interface ToolSpec<M extends AllowedMethod, I extends z.ZodObject, O extends z.ZodObject> {
  readonly name: `couchers_${string}`;
  readonly title: string;
  readonly description: string;
  readonly toolset: Toolset;
  readonly methods: readonly M[];
  readonly requiresMessages?: boolean;
  readonly paged?: boolean;
  readonly maxPages?: number;
  readonly input: I;
  readonly output: O;
  handler(input: z.output<I>, ctx: ToolContext<M>): Promise<ToolOutput<z.input<O>>>;
}

export type ToolResult =
  { ok: true; envelope: Envelope<Record<string, unknown>> } | { ok: false; body: ToolErrorBody };

export interface CallOptions {
  readonly signal?: AbortSignal | undefined;
  readonly messagesEnabled: boolean;
}

export interface ToolDefinition {
  readonly name: string;
  readonly title: string;
  readonly description: string;
  readonly toolset: Toolset;
  readonly methods: readonly AllowedMethod[];
  readonly requiresMessages: boolean;
  readonly paged: boolean;
  readonly input: z.ZodObject;
  readonly outputSchema: z.ZodObject;
  execute(runtime: ToolRuntime, args: unknown, options: CallOptions): Promise<ToolResult>;
}

function createPager(codec: CursorCodec, scope: CursorScope, cursor: string | undefined): Pager {
  const state: CursorState = codec.decode(scope, cursor);
  return {
    token: state.token,
    next: (token, options = {}) => {
      const hasMore = (options.hasMore ?? true) && Boolean(token);
      const depth = state.depth + 1;
      const limited = hasMore && scope.maxPages !== undefined && depth >= scope.maxPages;
      return {
        next_cursor: hasMore && !limited && token ? codec.encode(scope, { token, depth }) : null,
        has_more: hasMore && !limited,
        ...(options.total === undefined ? {} : { total_items: options.total }),
        ...(limited ? { limit_reached: true } : {}),
      };
    },
  };
}

function describeIssues(error: z.ZodError): string {
  return error.issues
    .slice(0, 5)
    .map((i) => (i.path.length ? `${i.path.join('.')}: ${i.message}` : i.message))
    .join('; ');
}

/** Removes undefined members so the structured and text forms are identical. */
const toJson = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

export function defineTool<
  const M extends AllowedMethod,
  I extends z.ZodObject,
  O extends z.ZodObject,
>(spec: ToolSpec<M, I, O>): ToolDefinition {
  const paged = spec.paged ?? false;
  const outputSchema = envelopeSchema(spec.output, paged) as z.ZodObject;

  return Object.freeze({
    name: spec.name,
    title: spec.title,
    description: spec.description,
    toolset: spec.toolset,
    methods: Object.freeze([...spec.methods]),
    requiresMessages: spec.requiresMessages ?? false,
    paged,
    input: spec.input,
    outputSchema,
    async execute(runtime, args, options) {
      const requestId = randomUUID();
      const started = Date.now();
      try {
        const parsed = spec.input.safeParse(args ?? {});
        if (!parsed.success) throw validationError(describeIssues(parsed.error));
        const input = parsed.data;
        const { cursor, ...filters } = input as Record<string, unknown>;
        const pager = createPager(
          runtime.cursors,
          { tool: spec.name, filters, maxPages: spec.maxPages },
          typeof cursor === 'string' ? cursor : undefined,
        );
        runtime.limiter.admitTool(spec.name);

        const text = new TextBudget();
        const out = await runtime.telemetry.span('couchers.tool', { 'mcp.tool': spec.name }, () =>
          spec.handler(input, {
            rpc: scopeGateway(runtime.gateway, spec.methods, {
              signal: options.signal,
              requestId,
            }),
            text,
            messagesEnabled: options.messagesEnabled,
            pager,
          }),
        );
        const envelope = toJson(wrap(out.data, text, out.page));
        // Validate here so a projection bug becomes a structured error and never leaks fields.
        const checked = outputSchema.safeParse(envelope);
        if (!checked.success) {
          runtime.logger.error('tool.output_invalid', {
            requestId,
            tool: spec.name,
            reason: checked.error.issues
              .slice(0, 5)
              .map((i) => `${i.path.join('.')}:${i.code}`)
              .join(','),
          });
          throw new Error('output validation failed');
        }
        runtime.logger.info('tool.completed', {
          requestId,
          tool: spec.name,
          status: 'ok',
          durationMs: Date.now() - started,
          ...(out.count === undefined ? {} : { resultCount: out.count }),
        });
        runtime.telemetry.count('couchers.tool.calls', { 'mcp.tool': spec.name, status: 'ok' });
        return { ok: true, envelope: envelope };
      } catch (error) {
        const toolError = toToolError(error);
        runtime.logger.warn('tool.failed', {
          requestId,
          tool: spec.name,
          status: 'error',
          category: toolError.category,
          durationMs: Date.now() - started,
          // Only the error class: messages from unexpected errors may embed data.
          errorName: error instanceof Error ? error.name : 'UnknownError',
        });
        runtime.telemetry.count('couchers.tool.calls', {
          'mcp.tool': spec.name,
          status: toolError.category,
        });
        return { ok: false, body: toolError.toBody(requestId) };
      }
    },
  } satisfies ToolDefinition);
}
