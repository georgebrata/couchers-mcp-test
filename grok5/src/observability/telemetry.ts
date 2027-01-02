import { metrics, SpanStatusCode, trace, type Attributes } from '@opentelemetry/api';
import { SERVER_NAME, SERVER_VERSION } from '../version.js';

export interface Telemetry {
  span<T>(name: string, attributes: Attributes, fn: () => Promise<T>): Promise<T>;
  count(name: string, attributes?: Attributes): void;
}

/** Uses the OpenTelemetry API only, so it is a no-op until an operator registers an SDK. */
export function createTelemetry(): Telemetry {
  const tracer = trace.getTracer(SERVER_NAME, SERVER_VERSION);
  const meter = metrics.getMeter(SERVER_NAME, SERVER_VERSION);
  const counters = new Map<string, ReturnType<typeof meter.createCounter>>();
  return {
    span: (name, attributes, fn) =>
      tracer.startActiveSpan(name, { attributes }, async (span) => {
        try {
          return await fn();
        } catch (error) {
          span.setStatus({ code: SpanStatusCode.ERROR });
          throw error;
        } finally {
          span.end();
        }
      }),
    count: (name, attributes) => {
      let counter = counters.get(name);
      if (!counter) {
        counter = meter.createCounter(name);
        counters.set(name, counter);
      }
      counter.add(1, attributes);
    },
  };
}
