import { createServer } from 'node:http';
import { createMcpHandler } from '@modelcontextprotocol/server';
import { toNodeHandler } from '@modelcontextprotocol/node';
import express from 'express';
import { CouchersGateway } from '../../src/grpc/gateway.js';
import { createLogger } from '../../src/logger.js';
import { createCouchersServer } from '../../src/server.js';
import { FAKE_KEYS, startFakeCouchers } from './fake-couchers.js';

const fake = await startFakeCouchers();
const gateway = new CouchersGateway({
  target: fake.target,
  insecureLocalhost: true,
  tlsRoots: 'system',
  apiKey: FAKE_KEYS.scoped24,
  keyCheck: 'first-call',
  logger: createLogger(),
});

const app = express();
app.use(express.json({ limit: '256kb' }));
const handler = createMcpHandler(
  () =>
    createCouchersServer({
      gateway,
      toolsets: ['profiles', 'inbox', 'events'],
      enableMessages: false,
    }),
  { legacy: 'stateless' },
);
const nodeHandler = toNodeHandler(handler);
app.all('/mcp', (req, res) => {
  void nodeHandler(req, res, req.body);
});

const port = Number(process.env['PORT'] ?? '3740');
createServer(app).listen(port, '127.0.0.1', () => {
  process.stderr.write(`conformance server on ${port}\n`);
});
