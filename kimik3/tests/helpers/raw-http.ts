import net from 'node:net';

export interface RawResponse {
  status: number;
  headers: Record<string, string>;
  body: string;
}

/**
 * Sends a raw HTTP/1.1 request over a socket. Needed for DNS-rebinding tests
 * because fetch() refuses to send a forged Host header.
 */
export function rawHttpRequest(
  port: number,
  options: { method?: string; path: string; headers?: Record<string, string>; body?: string },
): Promise<RawResponse> {
  const method = options.method ?? 'POST';
  const body = options.body ?? '';
  const headers = {
    'content-type': 'application/json',
    accept: 'application/json, text/event-stream',
    'content-length': String(Buffer.byteLength(body)),
    connection: 'close',
    ...options.headers,
  };
  const request =
    `${method} ${options.path} HTTP/1.1\r\n` +
    Object.entries(headers)
      .map(([k, v]) => `${k}: ${v}`)
      .join('\r\n') +
    '\r\n\r\n' +
    body;

  return new Promise((resolve, reject) => {
    const socket = net.connect(port, '127.0.0.1');
    let raw = '';
    socket.on('data', (chunk) => {
      raw += chunk.toString('utf8');
    });
    socket.on('error', reject);
    socket.on('end', () => {
      const [head, ...rest] = raw.split('\r\n\r\n');
      const statusLine = head?.split('\r\n')[0] ?? '';
      const status = Number(statusLine.split(' ')[1] ?? 0);
      const headersOut: Record<string, string> = {};
      for (const line of head?.split('\r\n').slice(1) ?? []) {
        const idx = line.indexOf(':');
        if (idx > 0)
          headersOut[line.slice(0, idx).trim().toLowerCase()] = line.slice(idx + 1).trim();
      }
      resolve({ status, headers: headersOut, body: rest.join('\r\n\r\n') });
    });
    socket.write(request);
  });
}
