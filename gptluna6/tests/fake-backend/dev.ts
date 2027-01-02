import { createServer } from '../../src/server.js';
import { serve, redirectConsoleToStderr } from '../../src/transports/stdio.js';
import { fakeGateway } from './gateway.js';

redirectConsoleToStderr();
const server = () =>
  createServer(fakeGateway, { toolsets: ['profiles', 'inbox', 'events'], enableMessages: false });
serve(server, () => undefined);
