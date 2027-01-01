import type { CallToolResult } from '@modelcontextprotocol/server';
import { AllowlistError } from '../security/allowlist.js';
import { wrapTrusted, wrapUntrusted } from '../security/envelope.js';
import { mapGrpcError } from '../grpc/errors.js';
import { RateLimitExceededError } from '../grpc/rate-limiter.js';

export const READ_ONLY_ANNOTATIONS = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: true,
} as const;

export function successResult(data: unknown, untrusted: boolean): CallToolResult {
  const payload = untrusted ? wrapUntrusted(data) : wrapTrusted(data);
  return {
    content: [{ type: 'text', text: JSON.stringify(payload) }],
    structuredContent: payload as Record<string, unknown>,
  };
}

export function errorResult(error: unknown): CallToolResult {
  if (error instanceof RateLimitExceededError) {
    return toolError('rate_limited', 'Client-side rate limit reached. Wait before retrying.');
  }
  if (error instanceof AllowlistError) {
    return toolError('scope_error', error.message);
  }
  if (error instanceof Error && error.name === 'ZodError') {
    return toolError('validation_error', error.message);
  }
  if (error instanceof Error && /must be a decimal|must include|required|exactly one/i.test(error.message)) {
    return toolError('validation_error', error.message);
  }
  const mapped = mapGrpcError(error);
  return toolError(mapped.category, mapped.hint);
}

function toolError(category: string, hint: string): CallToolResult {
  const payload = { category, hint };
  return {
    isError: true,
    content: [{ type: 'text', text: JSON.stringify(payload) }],
    structuredContent: payload,
  };
}
