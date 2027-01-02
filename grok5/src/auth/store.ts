import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Adapter, AdapterFactory, AdapterPayload } from 'oidc-provider';
import type { Secret } from '../security/redaction.js';

interface Entry {
  payload: AdapterPayload;
  expiresAt: number | null;
}

/** Models worth keeping across restarts. Short-lived browser state is not persisted. */
const PERSISTED = new Set(['Client', 'Grant', 'AccessToken', 'RefreshToken']);
const GRANTABLE = new Set(['AccessToken', 'AuthorizationCode', 'RefreshToken']);

export interface StoreOptions {
  now?: () => number;
  maxPerModel?: number;
  maxClients?: number;
  persistence?: { dir: string; key: Secret };
}

const settled = <T>(fn: () => T): Promise<T> =>
  new Promise((resolve) => {
    resolve(fn());
  });

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

/** Bounded oidc-provider storage with optional AES-256-GCM encrypted persistence. */
export class AuthStore {
  readonly #models = new Map<string, Map<string, Entry>>();
  readonly #now: () => number;
  readonly #file: string | undefined;
  readonly #key: Buffer | undefined;
  #dirty = false;
  #timer: NodeJS.Timeout | undefined;

  constructor(private readonly options: StoreOptions = {}) {
    this.#now = options.now ?? Date.now;
    if (options.persistence) {
      mkdirSync(options.persistence.dir, { recursive: true, mode: 0o700 });
      this.#file = path.join(options.persistence.dir, 'auth-state.enc');
      this.#key = Buffer.from(
        hkdfSync('sha256', options.persistence.key.reveal(), 'couchers-mcp', 'auth-state-v1', 32),
      );
      this.#load();
    }
  }

  #table(model: string): Map<string, Entry> {
    let t = this.#models.get(model);
    if (!t) {
      t = new Map();
      this.#models.set(model, t);
    }
    return t;
  }

  #live(e: Entry | undefined): e is Entry {
    return e !== undefined && (e.expiresAt === null || e.expiresAt > this.#now());
  }

  #changed(model: string): void {
    if (!this.#file || !PERSISTED.has(model)) return;
    this.#dirty = true;
    this.#timer ??= setTimeout(() => {
      this.flush();
    }, 250).unref();
  }

  #hasGrant(clientId: string): boolean {
    for (const e of this.#table('Grant').values()) {
      if (this.#live(e) && e.payload.clientId === clientId) return true;
    }
    return false;
  }

  #evict(model: string, table: Map<string, Entry>): void {
    const max =
      model === 'Client' ? (this.options.maxClients ?? 100) : (this.options.maxPerModel ?? 2_000);
    if (table.size <= max) return;
    for (const [k, e] of table) if (!this.#live(e)) table.delete(k);
    // Prefer evicting registrations nobody authorized, so a flood cannot log out real clients.
    if (model === 'Client') {
      for (const k of table.keys()) {
        if (table.size <= max) return;
        if (!this.#hasGrant(k)) table.delete(k);
      }
    }
    for (const k of table.keys()) {
      if (table.size <= max) return;
      table.delete(k);
    }
  }

  size(model: string): number {
    return [...this.#table(model).values()].filter((e) => this.#live(e)).length;
  }

  readonly adapter: AdapterFactory = (model): Adapter => {
    const table = this.#table(model);
    const find = (pred: (p: AdapterPayload) => boolean) => {
      for (const e of table.values()) if (this.#live(e) && pred(e.payload)) return clone(e.payload);
      return undefined;
    };
    return {
      upsert: (id, payload, expiresIn) =>
        settled(() => {
          const expiresAt = expiresIn === undefined ? null : this.#now() + expiresIn * 1000;
          table.delete(id);
          table.set(id, { payload: clone(payload), expiresAt });
          this.#evict(model, table);
          this.#changed(model);
        }),
      find: (id) =>
        settled(() => {
          const e = table.get(id);
          if (this.#live(e)) return clone(e.payload);
          table.delete(id);
          return undefined;
        }),
      findByUid: (uid) => settled(() => find((p) => p.uid === uid)),
      findByUserCode: (code) => settled(() => find((p) => p.userCode === code)),
      consume: (id) =>
        settled(() => {
          const e = table.get(id);
          if (e) e.payload.consumed = Math.floor(this.#now() / 1000);
          this.#changed(model);
        }),
      destroy: (id) =>
        settled(() => {
          if (table.delete(id)) this.#changed(model);
        }),
      revokeByGrantId: (grantId) =>
        settled(() => {
          for (const m of GRANTABLE) {
            const t = this.#table(m);
            for (const [k, e] of t) if (e.payload.grantId === grantId) t.delete(k);
            this.#changed(m);
          }
        }),
    };
  };

  #load(): void {
    if (!this.#file || !this.#key) return;
    let raw: Buffer;
    try {
      raw = readFileSync(this.#file);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
      throw error;
    }
    let data: Record<string, [string, Entry][]>;
    try {
      const decipher = createDecipheriv('aes-256-gcm', this.#key, raw.subarray(0, 12));
      decipher.setAuthTag(raw.subarray(12, 28));
      const plain = Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]);
      data = JSON.parse(plain.toString('utf8')) as typeof data;
    } catch {
      throw new Error(
        'Cannot decrypt the OAuth state in MCP_AUTH_STATE_DIR. Check MCP_AUTH_STATE_KEY or delete auth-state.enc.',
      );
    }
    for (const [model, entries] of Object.entries(data)) {
      if (PERSISTED.has(model)) {
        this.#models.set(model, new Map(entries.filter(([, e]) => this.#live(e))));
      }
    }
  }

  flush(): void {
    clearTimeout(this.#timer);
    this.#timer = undefined;
    if (!this.#dirty || !this.#file || !this.#key) return;
    const data: Record<string, [string, Entry][]> = {};
    for (const model of PERSISTED) {
      data[model] = [...this.#table(model)].filter(([, e]) => this.#live(e));
    }
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.#key, iv);
    const body = Buffer.concat([cipher.update(JSON.stringify(data)), cipher.final()]);
    const tmp = `${this.#file}.${process.pid}.tmp`;
    writeFileSync(tmp, Buffer.concat([iv, cipher.getAuthTag(), body]), { mode: 0o600 });
    renameSync(tmp, this.#file);
    this.#dirty = false;
  }
}
