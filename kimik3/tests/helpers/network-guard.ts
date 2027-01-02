import dns from 'node:dns';
import net from 'node:net';

/**
 * Test safeguard (PDF §7.2): default tests must never hit api.couchers.org or
 * any live host. Any non-loopback TCP connection attempt fails immediately.
 */
export function installNetworkGuard(): void {
  const originalConnect = net.connect.bind(net);
  const originalLookup = dns.lookup.bind(dns);

  const guard = (...args: Parameters<typeof net.connect>) => {
    const options = args[0] as { host?: string };
    const host = options?.host ?? 'localhost';
    if (isLoopback(host)) {
      return originalConnect(...args);
    }
    throw new Error(`network-guard: blocked outbound connection to ${host}`);
  };

  // @ts-expect-error -- assigning an overloaded-compatible wrapper
  net.connect = guard;
  // @ts-expect-error -- assigning an overloaded-compatible wrapper
  net.createConnection = guard;

  dns.lookup = ((hostname: string, ...rest: unknown[]) => {
    if (isLoopback(hostname)) {
      // @ts-expect-error -- variadic passthrough
      return originalLookup(hostname, ...rest);
    }
    const callback = rest.find((a) => typeof a === 'function') as
      ((err: Error) => void) | undefined;
    const error = new Error(`network-guard: blocked DNS lookup for ${hostname}`);
    if (callback) {
      process.nextTick(() => callback(error));
      return;
    }
    throw error;
  }) as typeof dns.lookup;
}

function isLoopback(host: string): boolean {
  return (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '::1' ||
    host === '[::1]' ||
    host.endsWith('.localhost') ||
    host === 'test.local'
  );
}
