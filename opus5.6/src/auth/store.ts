import { createHash } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { Adapter, AdapterPayload } from 'oidc-provider';

const HASHED_MODELS = new Set(['AccessToken', 'RefreshToken', 'AuthorizationCode']);

const hashId = (id: string): string => createHash('sha256').update(id).digest('hex');

export class OauthStore {
  readonly db: DatabaseSync;

  constructor(filePath: string) {
    mkdirSync(path.dirname(filePath), { recursive: true, mode: 0o700 });
    this.db = new DatabaseSync(filePath);
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS oidc (
        model TEXT NOT NULL,
        id TEXT NOT NULL,
        payload TEXT NOT NULL,
        expires_at INTEGER,
        grant_id TEXT,
        uid TEXT,
        user_code TEXT,
        created_at INTEGER NOT NULL,
        PRIMARY KEY (model, id)
      );
      CREATE TABLE IF NOT EXISTS meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
    `);
    try {
      this.db.exec(`PRAGMA chmod = 384`);
    } catch {
      // chmod via pragma is best-effort; the file is created under a 0700 directory.
    }
  }

  adapterFactory(): (name: string) => Adapter {
    return (name: string) => new SqliteAdapter(this.db, name);
  }

  getMeta(key: string): string | undefined {
    const row = this.db.prepare('SELECT value FROM meta WHERE key = ?').get(key) as
      { value: string } | undefined;
    return row?.value;
  }

  setMeta(key: string, value: string): void {
    this.db.prepare('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)').run(key, value);
  }

  purgeExpired(now = Date.now()): void {
    this.db.prepare('DELETE FROM oidc WHERE expires_at IS NOT NULL AND expires_at <= ?').run(now);
    const cutoff = now - 24 * 60 * 60 * 1000;
    this.db
      .prepare(
        "DELETE FROM oidc WHERE model = 'Client' AND created_at <= ? AND payload NOT LIKE '%\"static\":true%'",
      )
      .run(cutoff);
  }

  countClients(): number {
    const row = this.db.prepare("SELECT COUNT(*) AS n FROM oidc WHERE model = 'Client'").get() as {
      n: number;
    };
    return row.n;
  }

  close(): void {
    this.db.close();
  }
}

class SqliteAdapter implements Adapter {
  constructor(
    private readonly db: DatabaseSync,
    private readonly model: string,
  ) {}

  private storageId(id: string): string {
    return HASHED_MODELS.has(this.model) ? hashId(id) : id;
  }

  upsert(id: string, payload: AdapterPayload, expiresIn?: number): Promise<void> {
    const expiresAt = typeof expiresIn === 'number' ? Date.now() + expiresIn * 1000 : null;
    this.db
      .prepare(
        `INSERT OR REPLACE INTO oidc (model, id, payload, expires_at, grant_id, uid, user_code, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, COALESCE((SELECT created_at FROM oidc WHERE model = ? AND id = ?), ?))`,
      )
      .run(
        this.model,
        this.storageId(id),
        JSON.stringify(payload),
        expiresAt,
        payload.grantId ?? null,
        payload.uid ?? null,
        payload.userCode ?? null,
        this.model,
        this.storageId(id),
        Date.now(),
      );
    return Promise.resolve();
  }

  async find(id: string): Promise<AdapterPayload | undefined> {
    const row = this.db
      .prepare('SELECT payload, expires_at FROM oidc WHERE model = ? AND id = ?')
      .get(this.model, this.storageId(id)) as
      { payload: string; expires_at: number | null } | undefined;
    if (row === undefined) {
      return undefined;
    }
    if (row.expires_at !== null && row.expires_at <= Date.now()) {
      await this.destroy(id);
      return undefined;
    }
    return JSON.parse(row.payload) as AdapterPayload;
  }

  findByUid(uid: string): Promise<AdapterPayload | undefined> {
    const row = this.db
      .prepare('SELECT payload, expires_at FROM oidc WHERE model = ? AND uid = ?')
      .get(this.model, uid) as { payload: string; expires_at: number | null } | undefined;
    if (row === undefined || (row.expires_at !== null && row.expires_at <= Date.now())) {
      return Promise.resolve(undefined);
    }
    return Promise.resolve(JSON.parse(row.payload) as AdapterPayload);
  }

  findByUserCode(userCode: string): Promise<AdapterPayload | undefined> {
    const row = this.db
      .prepare('SELECT payload FROM oidc WHERE model = ? AND user_code = ?')
      .get(this.model, userCode) as { payload: string } | undefined;
    return Promise.resolve(
      row === undefined ? undefined : (JSON.parse(row.payload) as AdapterPayload),
    );
  }

  async consume(id: string): Promise<void> {
    const payload = await this.find(id);
    if (payload === undefined) {
      return;
    }
    payload.consumed = Math.floor(Date.now() / 1000);
    await this.upsert(id, payload);
  }

  destroy(id: string): Promise<void> {
    this.db
      .prepare('DELETE FROM oidc WHERE model = ? AND id = ?')
      .run(this.model, this.storageId(id));
    return Promise.resolve();
  }

  revokeByGrantId(grantId: string): Promise<void> {
    this.db.prepare('DELETE FROM oidc WHERE grant_id = ?').run(grantId);
    return Promise.resolve();
  }
}
