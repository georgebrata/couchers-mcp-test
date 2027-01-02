import net from 'node:net';

const LOOPBACK = new Set(['127.0.0.1', '::1', 'localhost', '::ffff:127.0.0.1']);

export function assertLoopback(host: string | undefined): void {
  if (host !== undefined && !LOOPBACK.has(host)) {
    throw new Error(`Network guard: outbound connection to ${host} is blocked in tests`);
  }
}

type ConnectArgs = [unknown, ...unknown[]];

function hostOf(args: ConnectArgs): string | undefined {
  // net.connect passes a pre-normalized [options, cb] array.
  const first = (Array.isArray(args[0]) ? (args[0] as unknown[])[0] : args[0]) as
    { host?: string; path?: string } | number | string;
  if (typeof first === 'object') return first.path ? undefined : (first.host ?? 'localhost');
  if (typeof first === 'number') return typeof args[1] === 'string' ? args[1] : 'localhost';
  return undefined;
}

const proto = net.Socket.prototype as unknown as {
  connect: (...args: ConnectArgs) => net.Socket;
  guarded?: boolean;
};
if (!proto.guarded) {
  const original = proto.connect;
  proto.connect = function (this: net.Socket, ...args: ConnectArgs) {
    assertLoopback(hostOf(args));
    return original.apply(this, args);
  };
  proto.guarded = true;
}
