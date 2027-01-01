import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { hashPassword } from '../../src/auth/operator.js';
import { createHttpApp } from '../../src/transports/http.js';
import { FAKE_KEYS, startFakeCouchers, type FakeCouchers } from './fake-couchers.js';

export interface HttpHarness {
  readonly baseUrl: string;
  readonly password: string;
  readonly fake: FakeCouchers;
  close(): Promise<void>;
}

export const pkcePair = (): { verifier: string; challenge: string } => {
  const verifier = randomBytes(32).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  return { verifier, challenge };
};

export const makeCert = (): { key: Buffer; cert: Buffer; certPath: string } => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'couchers-tls-'));
  const keyPath = path.join(dir, 'key.pem');
  const certPath = path.join(dir, 'cert.pem');
  const configPath = path.join(dir, 'openssl.cnf');
  execFileSync('bash', [
    '-lc',
    `cat > '${configPath}' <<'EOF'
[req]
distinguished_name=req_distinguished_name
x509_extensions=v3_req
prompt=no
[req_distinguished_name]
CN=localhost
[v3_req]
subjectAltName=DNS:localhost,IP:127.0.0.1
EOF`,
  ]);
  execFileSync('openssl', [
    'req',
    '-x509',
    '-newkey',
    'rsa:2048',
    '-keyout',
    keyPath,
    '-out',
    certPath,
    '-days',
    '1',
    '-nodes',
    '-config',
    configPath,
  ]);
  return { key: readFileSync(keyPath), cert: readFileSync(certPath), certPath };
};

export const startHttpHarness = async (dbPath: string): Promise<HttpHarness> => {
  const tls = makeCert();
  const fake = await startFakeCouchers({ key: tls.key, cert: tls.cert });
  const password = 'operator-password';
  const probe = createServer();
  const port = await new Promise<number>((resolve, reject) => {
    probe.listen(0, '127.0.0.1', () => {
      const address = probe.address();
      if (address === null || typeof address === 'string') {
        reject(new Error('no port'));
        return;
      }
      probe.close(() => resolve(address.port));
    });
  });
  const baseUrl = `http://127.0.0.1:${port}`;
  process.env['NODE_EXTRA_CA_CERTS'] = tls.certPath;
  process.env['COUCHERS_API_KEY'] = FAKE_KEYS.scoped24;
  process.env['COUCHERS_GRPC_TARGET'] = fake.target;
  process.env['COUCHERS_INSECURE_LOCALHOST'] = 'false';
  process.env['COUCHERS_PUBLIC_URL'] = baseUrl;
  process.env['COUCHERS_OPERATOR_PASSWORD_HASH'] = await hashPassword(password);
  process.env['COUCHERS_OAUTH_DB'] = dbPath;
  process.env['COUCHERS_HTTP_HOST'] = '127.0.0.1';
  process.env['COUCHERS_KEY_CHECK'] = 'startup';

  const created = await createHttpApp();
  const server: Server = createServer(created.app);
  await new Promise<void>((resolve) => {
    server.listen(port, '127.0.0.1', () => resolve());
  });

  return {
    baseUrl,
    password,
    fake,
    close: async () => {
      await new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      });
      created.close();
      await fake.close();
    },
  };
};
