// @vitest-environment node
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { beforeEach, describe, expect, it } from 'vitest';
import { MAX_CREATIONS_PER_DAY, onRequest, type Database } from '../functions/api/sync.js';

/** D1 is SQLite, so the real migration and queries can run against Node's copy. */
function openDatabase(): Database {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(readFileSync('migrations/0001_sync.sql', 'utf8'));
  const prepare = (sql: string, values: (string | number)[] = []): ReturnType<Database['prepare']> => ({
    bind: (...bound) => prepare(sql, bound),
    all: <T,>() => Promise.resolve({ results: sqlite.prepare(sql).all(...values) as T[] }),
  });
  return {
    prepare: (sql) => prepare(sql),
    batch: async <T,>(statements: ReturnType<Database['prepare']>[]) => {
      const out: { results: T[] }[] = [];
      for (const statement of statements) out.push(await statement.all<T>());
      return out;
    },
  };
}

const TOKEN = 'a'.repeat(64);
const X = '1'.repeat(64);
const Y = '2'.repeat(64);
let db: Database;

async function call(method: string, body?: unknown, { token = TOKEN, query = '' } = {}) {
  const response = await onRequest({
    request: new Request(`https://test/api/sync${query}`, {
      method,
      headers: { Authorization: `Bearer ${token}` },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }),
    env: { DB: db },
  });
  return { status: response.status, body: (await response.json()) as Record<string, unknown> };
}
const push = (...records: { name: string; base: number; data: string }[]) => call('POST', { records });

beforeEach(() => { db = openDatabase(); });

describe('sync api', () => {
  it('refuses a missing or malformed token, and an unknown bucket', async () => {
    expect((await call('GET', undefined, { token: 'nope' })).status).toBe(401);
    expect((await call('GET')).status).toBe(404);
    expect((await push({ name: X, base: 0, data: 'a' })).status).toBe(404);
  });

  it('returns what was pushed, and only what is new', async () => {
    expect((await call('PUT')).status).toBe(201);
    expect((await push({ name: X, base: 0, data: 'x1' }, { name: Y, base: 0, data: 'y1' })).body)
      .toEqual({ seq: 1, saved: [X, Y] });
    expect((await push({ name: X, base: 1, data: 'x2' })).body).toEqual({ seq: 2, saved: [X] });

    expect((await call('GET')).body['records']).toHaveLength(2);
    expect((await call('GET', undefined, { query: '?since=1' })).body).toEqual({
      seq: 2,
      records: [{ name: X, seq: 2, data: 'x2' }],
    });
  });

  it('will not overwrite a version the device has not seen', async () => {
    await call('PUT');
    await push({ name: X, base: 0, data: 'phone' });
    const late = await push({ name: X, base: 0, data: 'laptop' }, { name: Y, base: 0, data: 'y' });
    expect(late.body['saved']).toEqual([Y]);
    const { records } = (await call('GET')).body as { records: { name: string; data: string }[] };
    expect(records.find((r) => r.name === X)?.data).toBe('phone');
  });

  it('keeps buckets apart', async () => {
    await call('PUT');
    await push({ name: X, base: 0, data: 'mine' });
    const other = { token: 'b'.repeat(64) };
    await call('PUT', undefined, other);
    expect((await call('GET', undefined, other)).body['records']).toEqual([]);
  });

  it('stays deleted once deleted', async () => {
    await call('PUT');
    await push({ name: X, base: 0, data: 'a' });
    expect((await call('DELETE')).status).toBe(200);
    for (const method of ['GET', 'PUT', 'DELETE']) expect((await call(method)).status).toBe(410);
    expect((await push({ name: X, base: 0, data: 'a' })).status).toBe(410);
    expect((await db.prepare('SELECT * FROM sync_records').all()).results).toEqual([]);
  });

  it('rejects malformed and oversized records', async () => {
    await call('PUT');
    expect((await push()).status).toBe(400);
    expect((await push({ name: 'short', base: 0, data: 'a' })).status).toBe(400);
    expect((await push({ name: X, base: 0, data: 'a'.repeat(50_000) })).status).toBe(400);
  });

  it('limits how many buckets one address can create', async () => {
    const tokenFor = (i: number) => ({ token: i.toString(16).padStart(64, '0') });
    for (let i = 0; i < MAX_CREATIONS_PER_DAY; i++) {
      expect((await call('PUT', undefined, tokenFor(i))).status).toBe(201);
    }
    expect((await call('PUT', undefined, tokenFor(999))).status).toBe(429);
    // Existing buckets keep working.
    expect((await call('GET', undefined, tokenFor(0))).status).toBe(200);
  });
});
