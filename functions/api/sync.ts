/**
 * Storage for optional sync between devices (a Cloudflare Pages Function on D1).
 *
 * It holds encrypted records it cannot read. A reader's sync code never reaches
 * it; what does is an id derived from the code, sent as a bearer token, and only
 * a hash of that is stored. All merging happens on the devices. The one rule
 * enforced here is that a write must name the version it was based on, so no
 * device can overwrite a change it has not seen.
 *
 *   PUT     create a bucket
 *   GET     ?since=N → { seq, records: [{ name, seq, data }] }
 *   POST    { records: [{ name, base, data }] } → { seq, saved: [name] }
 *   DELETE  remove the data, leaving a marker that it was deleted
 *
 * 404 means no such bucket, 410 that it was deleted.
 */

interface Statement {
  bind(...values: (string | number)[]): Statement;
  all<T>(): Promise<{ results: T[] }>;
}

/** The part of Cloudflare's D1 API used here. */
export interface Database {
  prepare(sql: string): Statement;
  /** Runs the statements in one transaction. */
  batch<T>(statements: Statement[]): Promise<{ results: T[] }[]>;
}

interface Context {
  request: Request;
  env: { DB: Database };
}

const MAX_BODY = 1_000_000;
const MAX_RECORD = 40_000;
const MAX_RECORDS_PER_PUSH = 25;
const MAX_RECORDS_PER_BUCKET = 1000;
export const MAX_CREATIONS_PER_DAY = 30;

const json = (body: unknown, status = 200): Response =>
  Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
const fail = (status: number, error: string): Response => json({ error }, status);

async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

interface PushedRecord {
  name: string;
  base: number;
  data: string;
}

function parseRecords(text: string): PushedRecord[] | undefined {
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return undefined;
  }
  const records = (body as { records?: unknown } | null)?.records;
  if (!Array.isArray(records) || records.length === 0 || records.length > MAX_RECORDS_PER_PUSH) {
    return undefined;
  }
  const valid = (records as Partial<PushedRecord>[]).every(
    (r) =>
      typeof r?.name === 'string' &&
      /^[0-9a-f]{64}$/u.test(r.name) &&
      Number.isSafeInteger(r.base) &&
      typeof r.data === 'string' &&
      r.data.length <= MAX_RECORD,
  );
  return valid ? (records as PushedRecord[]) : undefined;
}

async function create(db: Database, id: string, request: Request): Promise<Response> {
  const now = Date.now();
  const day = new Date(now).toISOString().slice(0, 10);
  // Hashed with the day, so the address itself is not kept.
  const ip = await sha256(`${day}:${request.headers.get('CF-Connecting-IP') ?? ''}`);
  const [, counted] = await db.batch<{ n: number }>([
    db.prepare('DELETE FROM sync_creations WHERE day <> ?').bind(day),
    db
      .prepare(
        `INSERT INTO sync_creations (day, ip, n) VALUES (?, ?, 1)
         ON CONFLICT (day, ip) DO UPDATE SET n = n + 1 RETURNING n`,
      )
      .bind(day, ip),
  ]);
  if ((counted?.results[0]?.n ?? 0) > MAX_CREATIONS_PER_DAY) return fail(429, 'too many');
  await db
    .prepare('INSERT INTO sync_buckets (id, updated_at) VALUES (?, ?) ON CONFLICT (id) DO NOTHING')
    .bind(id, now)
    .all();
  return json({ seq: 0 }, 201);
}

async function pull(db: Database, id: string, request: Request): Promise<Response> {
  const since = Number(new URL(request.url).searchParams.get('since') ?? '0');
  if (!Number.isSafeInteger(since)) return fail(400, 'bad since');
  // One transaction, so `seq` and the records describe the same moment.
  const [bucket, records] = await db.batch<{ seq: number }>([
    db.prepare('SELECT seq FROM sync_buckets WHERE id = ?').bind(id),
    db
      .prepare('SELECT name, seq, data FROM sync_records WHERE bucket = ? AND seq > ?')
      .bind(id, since),
  ]);
  return json({ seq: bucket?.results[0]?.seq ?? 0, records: records?.results ?? [] });
}

async function push(db: Database, id: string, request: Request): Promise<Response> {
  if (Number(request.headers.get('Content-Length') ?? '0') > MAX_BODY) return fail(413, 'too big');
  const records = parseRecords(await request.text());
  if (!records) return fail(400, 'bad records');

  const count = await db
    .prepare('SELECT count(*) AS n FROM sync_records WHERE bucket = ?')
    .bind(id)
    .all<{ n: number }>();
  if ((count.results[0]?.n ?? 0) + records.length > MAX_RECORDS_PER_BUCKET) {
    return fail(413, 'bucket full');
  }

  const [bumped, saved] = await db.batch<{ seq: number; name: string }>([
    db
      .prepare(
        'UPDATE sync_buckets SET seq = seq + 1, updated_at = ? WHERE id = ? AND deleted = 0 RETURNING seq',
      )
      .bind(Date.now(), id),
    // Saves only the records whose stored version is still the one the device
    // started from. The rest are left out of `saved`: pull, merge, try again.
    db
      .prepare(
        `INSERT INTO sync_records (bucket, name, seq, data)
         SELECT b.id, json_extract(j.value, '$.name'), b.seq, json_extract(j.value, '$.data')
         FROM json_each(?) AS j
         JOIN sync_buckets AS b ON b.id = ? AND b.deleted = 0
         LEFT JOIN sync_records AS r
           ON r.bucket = b.id AND r.name = json_extract(j.value, '$.name')
         WHERE COALESCE(r.seq, 0) = json_extract(j.value, '$.base')
         ON CONFLICT (bucket, name) DO UPDATE SET seq = excluded.seq, data = excluded.data
         RETURNING name`,
      )
      .bind(JSON.stringify(records), id),
  ]);
  return json({
    seq: bumped?.results[0]?.seq ?? 0,
    saved: (saved?.results ?? []).map((r) => r.name),
  });
}

async function remove(db: Database, id: string): Promise<Response> {
  await db.batch([
    db.prepare('UPDATE sync_buckets SET deleted = 1, updated_at = ? WHERE id = ?').bind(Date.now(), id),
    db.prepare('DELETE FROM sync_records WHERE bucket = ?').bind(id),
  ]);
  return json({});
}

export async function onRequest({ request, env }: Context): Promise<Response> {
  const token = /^Bearer ([0-9a-f]{64})$/u.exec(request.headers.get('Authorization') ?? '')?.[1];
  if (token === undefined) return fail(401, 'unauthorized');
  const id = await sha256(token);
  const db = env.DB;

  const found = await db
    .prepare('SELECT deleted FROM sync_buckets WHERE id = ?')
    .bind(id)
    .all<{ deleted: number }>();
  const bucket = found.results[0];
  if (bucket?.deleted) return fail(410, 'deleted');
  if (request.method === 'PUT') return bucket ? json({}) : create(db, id, request);
  if (!bucket) return fail(404, 'not found');

  switch (request.method) {
    case 'GET':
      return pull(db, id, request);
    case 'POST':
      return push(db, id, request);
    case 'DELETE':
      return remove(db, id);
    default:
      return fail(405, 'method not allowed');
  }
}
