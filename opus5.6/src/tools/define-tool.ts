import type { CallToolResult } from '@modelcontextprotocol/server';
import * as z from 'zod/v4';
import { CouchersCallError, type ToolFailure } from '../grpc/errors.js';
import type { CouchersGateway } from '../grpc/gateway.js';
import { envelopeSchema, wrapEnvelope, type ToolPage } from '../security/envelope.js';
import type { Toolset } from './toolsets.js';

export interface ToolContext {
  readonly gateway: CouchersGateway;
  readonly enableMessages: boolean;
  readonly signal?: AbortSignal;
}

export interface ToolSpec<In extends z.ZodObject, Out extends z.ZodObject> {
  readonly name: `couchers_${string}`;
  readonly title: string;
  readonly description: string;
  readonly toolset: Toolset;
  readonly needsMessages?: true;
  readonly rpcs: readonly string[];
  readonly input: In;
  readonly output: Out;
  readonly run: (input: z.output<In>, ctx: ToolContext) => Promise<ToolPage<unknown>>;
}

export const READ_ONLY_ANNOTATIONS = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: true,
} as const;

export const failureResult = (failure: ToolFailure): CallToolResult => ({
  isError: true,
  content: [{ type: 'text', text: JSON.stringify(failure) }],
});

export const successResult = (payload: unknown): CallToolResult => ({
  content: [{ type: 'text', text: JSON.stringify(payload) }],
  structuredContent: payload,
});

export const executeTool = async <In extends z.ZodObject, Out extends z.ZodObject>(
  spec: ToolSpec<In, Out>,
  rawInput: unknown,
  ctx: ToolContext,
): Promise<CallToolResult> => {
  try {
    const input = spec.input.parse(rawInput ?? {});
    const page = await spec.run(input, ctx);
    const data = spec.output.parse(page.data);
    const payload = wrapEnvelope({ ...page, data });
    envelopeSchema(spec.output).parse(payload);
    return successResult(payload);
  } catch (error) {
    if (error instanceof CouchersCallError) {
      return failureResult(error.failure);
    }
    if (error instanceof z.ZodError) {
      return failureResult({
        category: 'validation_error',
        message: error.issues
          .map((issue) => issue.message)
          .join('; ')
          .slice(0, 300),
        retryable: false,
      });
    }
    return failureResult({
      category: 'upstream_error',
      message: 'The tool failed unexpectedly.',
      retryable: false,
    });
  }
};

export const pageSizeSchema = (fallback: number, max: number) =>
  z.number().int().min(1).max(max).default(fallback);

export const pageTokenSchema = z.string().default('');
export const idSchema = z.string().regex(/^[0-9]+$/, 'IDs are decimal strings');
