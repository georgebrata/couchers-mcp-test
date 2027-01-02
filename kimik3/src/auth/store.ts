import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { type Adapter } from 'oidc-provider';

/**
 * oidc-provider storage adapter. In-memory by default; when COUCHERS_AUTH_STATE_DIR
 * and COUCHERS_AUTH_STATE_KEY are set, snapshots are persisted encrypted at rest
 * (AES-256-GCM) so grants survive restarts without a database (PDF §6.1: zero
 * member-data persistence — this store holds only OAuth artifacts).
 */

interface StoredRecord {
  payload: Record<string, unknown>;
  expiresAt?: number;
}

interface PersistenceOptions {
  dir: string;
  key: string;
}

const GRANT_TYPES = [
  'AccessToken',
  'AuthorizationCode',
  'RefreshToken',
  'DeviceCode',
  'ClientCredentials',
  'Client',
  'InitialAccessToken',
  'RegistrationAccessToken',
  'Interaction',
  'ReplayDetection',
  'PushedAuthorizationRequest',
  'Grant',
  'BackchannelAuthenticationRequest',
] as const;

type ModelName = (typeof GRANT_TYPES)[number];

class Collection {
  readonly records = new Map<string, StoredRecord>();
}

export class AuthStore {
  readonly adapter: new (name: string) => Adapter;
  readonly #collections = new Map<string, Collection>();
  readonly #persistence: PersistenceOptions | undefined;
  readonly #file: string | undefined;
  #flushTimer: NodeJS.Timeout | undefined;

  constructor(options: { persistence?: PersistenceOptions } = {}) {
    this.#persistence = options.persistence;
    if (this.#persistence) {
      mkdirSync(this.#persistence.dir, { recursive: true });
      this.#file = path.join(this.#persistence.dir, 'auth-state.json.enc');
      this.#load();
    }

    // eslint-disable-next-line @typescript-eslint/no-this-alias -- adapter closures capture the store
    const self = this;
    this.adapter = class implements Adapter {
      readonly #name: string;

      constructor(name: string) {
        this.#name = name;
      }

      #collection(): Collection {
        let col = self.#collections.get(this.#name);
        if (!col) {
          col = new Collection();
          self.#collections.set(this.#name, col);
        }
        return col;
      }

      async upsert(id: string, payload: Record<string, unknown>, expiresIn = 0): Promise<void> {
        const record: StoredRecord = { payload };
        if (expiresIn > 0) record.expiresAt = Date.now() + expiresIn * 1000;
        this.#collection().records.set(id, record);
        self.#scheduleFlush();
      }

      async find(id: string): Promise<Record<string, unknown> | undefined> {
        const record = this.#collection().records.get(id);
        if (!record) return undefined;
        if (record.expiresAt !== undefined && record.expiresAt <= Date.now()) {
          this.#collection().records.delete(id);
          return undefined;
        }
        return record.payload;
      }

      async findByUserCode(userCode: string): Promise<Record<string, unknown> | undefined> {
        for (const record of this.#collection().records.values()) {
          if (record.payload['userCode'] === userCode) return record.payload;
        }
        return undefined;
      }

      async findByUid(uid: string): Promise<Record<string, unknown> | undefined> {
        for (const record of this.#collection().records.values()) {
          if (record.payload['uid'] === uid) return record.payload;
        }
        return undefined;
      }

      async consume(id: string): Promise<void> {
        const record = this.#collection().records.get(id);
        if (record) {
          record.payload['consumed'] = Math.floor(Date.now() / 1000);
          self.#scheduleFlush();
        }
      }

      async destroy(id: string): Promise<void> {
        this.#collection().records.delete(id);
        self.#scheduleFlush();
      }

      async revokeByGrantId(grantId: string): Promise<void> {
        for (const name of GRANT_TYPES) {
          const col = self.#collections.get(name);
          if (!col) continue;
          for (const [id, record] of col.records) {
            if (record.payload['grantId'] === grantId) col.records.delete(id);
          }
        }
        self.#scheduleFlush();
      }
    };
  }

  #encryptionKey(): Buffer {
    return createHash('sha256')
      .update(this.#persistence?.key ?? '')
      .digest();
  }

  #load(): void {
    if (!this.#file) return;
    let raw: Buffer;
    try {
      raw = readFileSync(this.#file);
    } catch {
      return; // first boot
    }
    try {
      const iv = raw.subarray(0, 12);
      const tag = raw.subarray(12, 28);
      const ciphertext = raw.subarray(28);
      const decipher = createDecipheriv('aes-256-gcm', this.#encryptionKey(), iv);
      decipher.setAuthTag(tag);
      const plain = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
      const data = JSON.parse(plain.toString('utf8')) as Record<
        string,
        Record<string, StoredRecord>
      >;
      for (const [name, records] of Object.entries(data)) {
        const col = new Collection();
        for (const [id, record] of Object.entries(records)) col.records.set(id, record);
        this.#collections.set(name, col);
      }
    } catch {
      // Corrupt or wrong key: start clean rather than crash.
    }
  }

  #scheduleFlush(): void {
    if (!this.#file || this.#flushTimer) return;
    this.#flushTimer = setTimeout(() => {
      this.#flushTimer = undefined;
      this.flush();
    }, 1_000);
    this.#flushTimer.unref();
  }

  flush(): void {
    if (!this.#file) return;
    const data: Record<string, Record<string, StoredRecord>> = {};
    for (const [name, col] of this.#collections) {
      if (col.records.size === 0) continue;
      data[name] = Object.fromEntries(col.records);
    }
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.#encryptionKey(), iv);
    const plain = Buffer.from(JSON.stringify(data), 'utf8');
    const encrypted = Buffer.concat([cipher.update(plain), cipher.final()]);
    writeFileSync(this.#file, Buffer.concat([iv, cipher.getAuthTag(), encrypted]), {
      mode: 0o600,
    });
  }
}

export type { ModelName };
