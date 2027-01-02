import { readFileSync } from 'node:fs';

export const SERVER_NAME = 'couchers-mcp';

function readVersion(): string {
  const raw = readFileSync(new URL('../package.json', import.meta.url), 'utf8');
  return (JSON.parse(raw) as { version: string }).version;
}

export const SERVER_VERSION = readVersion();
