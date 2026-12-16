import { createHash, randomUUID } from 'node:crypto';
import pg from 'pg';

export const demoIdentity = { issuer: 'demo', subject: 'owner', email: 'owner@example.test', name: 'Demo owner' };
export const sameIdentity = (a, b) => a?.issuer === b.issuer && a?.subject === b.subject;
export const emailKey = email => typeof email === 'string' ? email.trim().toLowerCase() : '';
export const tokenHash = value => createHash('sha256').update(value).digest('hex');

export function fail(status, message) {
  throw Object.assign(new Error(message), { status });
}

export function membership(workspace, identity) {
  if (sameIdentity(workspace.owner, identity)) return { role: 'owner', status: 'active' };
  return workspace.document.users.find(user => user.status === 'active' && sameIdentity(user.identity, identity));
}

export function newWorkspace(owner, name, register = { banks: [], books: [], templates: [], leaves: [], sources: [] }) {
  return {
    id: randomUUID(), owner, booksOrgId: null, booksRegion: null, credentials: null,
    document: {
      profile: { name, businessEmail: '', phone: '', address: '', gstin: '' },
      profiles: {}, users: [], audit: [], register,
      generation: randomUUID(), integration: {},
    },
  };
}

export class MemoryStore {
  workspaces = new Map();
  temporary = new Map();
  locks = new Map();

  async init() {}

  async create(workspace) {
    this.workspaces.set(workspace.id, structuredClone(workspace));
    return workspace;
  }

  async discover(identity) {
    return [...this.workspaces.values()].filter(workspace =>
      sameIdentity(workspace.owner, identity) || workspace.document.users.some(user =>
        user.status === 'active' && (sameIdentity(user.identity, identity) ||
          (!user.identity && emailKey(user.email) === emailKey(identity.email)))
      )
    ).map(workspace => ({ id: workspace.id, name: workspace.document.profile.name }));
  }

  async withWorkspace(id, write, run) {
    const read = async () => {
      const previous = this.workspaces.get(id);
      if (!previous) fail(404, 'Organisation not found.');
      const row = structuredClone(previous);
      const value = await run(row);
      if (write) {
        if (previous.booksOrgId && (row.booksOrgId !== previous.booksOrgId || row.booksRegion !== previous.booksRegion)) {
          fail(409, 'This organisation is locked to its original Zoho Books organisation.');
        }
        this.workspaces.set(id, row);
      }
      return value;
    };
    if (!write) return read();
    const current = (this.locks.get(id) ?? Promise.resolve()).then(read);
    const settled = current.then(() => {}, () => {});
    this.locks.set(id, settled);
    try { return await current; }
    finally { if (this.locks.get(id) === settled) this.locks.delete(id); }
  }

  async putTemporary(key, value, expires) {
    this.temporary.set(key, { value: structuredClone(value), expires });
  }

  async getTemporary(key, consume = false) {
    const record = this.temporary.get(key);
    if (consume || (record && record.expires <= Date.now())) this.temporary.delete(key);
    if (record?.expires <= Date.now()) return undefined;
    return structuredClone(record?.value);
  }

  async deleteTemporary(key) { this.temporary.delete(key); }
}

const schema = `
  CREATE TABLE IF NOT EXISTS cheque_workspaces (
    id uuid PRIMARY KEY,
    owner jsonb NOT NULL,
    books_org_id text,
    books_region text,
    credentials text,
    document jsonb NOT NULL,
    CHECK ((books_org_id IS NULL) = (books_region IS NULL))
  );
  CREATE OR REPLACE FUNCTION cheque_keep_books_org() RETURNS trigger LANGUAGE plpgsql AS $$
  BEGIN
    IF OLD.books_org_id IS NOT NULL AND
       (NEW.books_org_id IS DISTINCT FROM OLD.books_org_id OR NEW.books_region IS DISTINCT FROM OLD.books_region) THEN
      RAISE EXCEPTION 'Zoho Books organisation is locked' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END;
  $$;
  CREATE OR REPLACE TRIGGER cheque_keep_books_org BEFORE UPDATE ON cheque_workspaces
    FOR EACH ROW EXECUTE FUNCTION cheque_keep_books_org();
  CREATE TABLE IF NOT EXISTS cheque_temporary (
    key text PRIMARY KEY,
    value jsonb NOT NULL,
    expires_at timestamptz NOT NULL
  );
  CREATE INDEX IF NOT EXISTS cheque_temporary_expiry ON cheque_temporary (expires_at);
`;

export class PostgresStore {
  constructor(connectionString) {
    this.pool = new pg.Pool({ connectionString, connectionTimeoutMillis: 5000 });
  }

  async init() {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('SELECT pg_advisory_xact_lock(790215)');
      await client.query(schema);
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally { client.release(); }
  }

  async create(row) {
    await this.pool.query('INSERT INTO cheque_workspaces (id, owner, document) VALUES ($1,$2,$3)', [row.id, row.owner, row.document]);
    return row;
  }

  async discover(identity) {
    const { rows } = await this.pool.query(`
      SELECT id, document->'profile'->>'name' AS name FROM cheque_workspaces
      WHERE (owner->>'issuer' = $1 AND owner->>'subject' = $2)
        OR EXISTS (SELECT 1 FROM jsonb_array_elements(document->'users') AS member
          WHERE member->>'status' = 'active' AND
            ((member->'identity'->>'issuer' = $1 AND member->'identity'->>'subject' = $2)
              OR (member->'identity' IS NULL AND lower(member->>'email') = $3)))
      ORDER BY name, id
    `, [identity.issuer, identity.subject, emailKey(identity.email)]);
    return rows;
  }

  async withWorkspace(id, write, run) {
    if (!/^[0-9a-f-]{36}$/i.test(id ?? '')) fail(404, 'Organisation not found.');
    const client = write ? await this.pool.connect() : this.pool;
    try {
      if (write) await client.query('BEGIN');
      const { rows } = await client.query(`
        SELECT id, owner, books_org_id AS "booksOrgId", books_region AS "booksRegion", credentials, document
        FROM cheque_workspaces WHERE id = $1 ${write ? 'FOR UPDATE' : ''}
      `, [id]);
      const row = rows[0] ?? fail(404, 'Organisation not found.');
      const value = await run(row);
      if (write) {
        await client.query(
          'UPDATE cheque_workspaces SET books_org_id=$2, books_region=$3, credentials=$4, document=$5 WHERE id=$1',
          [row.id, row.booksOrgId, row.booksRegion, row.credentials, row.document],
        );
        await client.query('COMMIT');
      }
      return value;
    } catch (error) {
      if (write) await client.query('ROLLBACK');
      throw error;
    } finally { if (write) client.release(); }
  }

  async putTemporary(key, value, expires) {
    await this.pool.query('DELETE FROM cheque_temporary WHERE expires_at <= now()');
    await this.pool.query(`
      INSERT INTO cheque_temporary(key,value,expires_at) VALUES ($1,$2,$3)
      ON CONFLICT(key) DO UPDATE SET value=excluded.value, expires_at=excluded.expires_at
    `, [key, value, new Date(expires)]);
  }

  async getTemporary(key, consume = false) {
    const { rows } = await this.pool.query(
      consume
        ? 'DELETE FROM cheque_temporary WHERE key=$1 AND expires_at>now() RETURNING value'
        : 'SELECT value FROM cheque_temporary WHERE key=$1 AND expires_at>now()',
      [key],
    );
    return rows[0]?.value;
  }

  async deleteTemporary(key) { await this.pool.query('DELETE FROM cheque_temporary WHERE key=$1', [key]); }
}
