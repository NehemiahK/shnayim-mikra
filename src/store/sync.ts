import { create } from 'zustand';
import type { ProgressRecord } from '../lib/progress-record.js';
import { readJson, removeRaw, writeJson } from '../lib/storage.js';
import {
  deriveKeys,
  generateCode,
  parseCode,
  recordName,
  seal,
  unseal,
  type SyncKeys,
} from '../lib/sync-crypto.js';
import {
  applyRemote,
  onProgressSaved,
  readingForSync,
  storedReadingKeys,
  type ReadingSummary,
} from './progress.js';

/**
 * Optional sync between a reader's own devices. The copy on this device stays
 * the one the app reads and writes; this only exchanges encrypted readings with
 * the server in the background, and with sync off it makes no request at all.
 */
const KEY = 'sm:sync:v1';
const ENDPOINT = '/api/sync';
/** Wait for a pause in marking, rather than sending every verse on its own. */
const QUIET_MS = 10_000;
const RETRY_MS = 60_000;
const PUSH_CHUNK = 20;
/** Browsers refuse a `keepalive` request with a body over 64 KB. */
const KEEPALIVE_MAX = 60_000;

interface Stored {
  code: string;
  /** Everything up to this version has been received. */
  seq: number;
  /** The server version of each reading this device last saw. */
  versions: Record<string, number>;
  /** Readings changed here but not yet sent; the count tells one change from the next. */
  dirty: Record<string, number>;
}

interface Payload {
  key: string;
  record: ProgressRecord;
  summary: ReadingSummary | null;
}

export type SyncStatus = 'idle' | 'syncing' | 'waiting' | 'missing' | 'deleted';
export type ConnectResult = 'ok' | 'invalid' | 'notFound' | 'failed';

interface SyncStore {
  /** Null while sync is off. */
  code: string | null;
  status: SyncStatus;
  /** A code that arrived in a link, waiting for the reader to accept it. */
  offered: string | null;
}

const read = (): Stored | null => readJson<Stored | null>(KEY, null);

/** Changes the stored state, unless sync was turned off or moved to another code meanwhile. */
function update(code: string, change: (stored: Stored) => void): void {
  const stored = read();
  if (stored?.code !== code) return;
  change(stored);
  writeJson(KEY, stored);
}

export const useSync = create<SyncStore>(() => ({
  code: read()?.code ?? null,
  status: 'idle',
  offered: null,
}));

export const syncSupported = (): boolean =>
  typeof CompressionStream !== 'undefined' && globalThis.crypto?.subtle !== undefined;

class SyncError extends Error {
  readonly status: number;
  constructor(status: number) {
    super(`Sync failed: ${String(status)}`);
    this.status = status;
  }
}

async function request(keys: SyncKeys, method: string, query = '', body?: string): Promise<unknown> {
  const response = await fetch(ENDPOINT + query, {
    method,
    headers: { Authorization: `Bearer ${keys.id}` },
    // Lets the last push finish when the app is being closed.
    keepalive: (body?.length ?? 0) < KEEPALIVE_MAX,
    ...(body === undefined ? {} : { body }),
  });
  if (!response.ok) throw new SyncError(response.status);
  return response.json();
}

async function pull(code: string, keys: SyncKeys): Promise<void> {
  const since = read()?.seq ?? 0;
  const { seq, records } = (await request(keys, 'GET', `?since=${String(since)}`)) as {
    seq: number;
    records: { name: string; seq: number; data: string }[];
  };
  for (const { name, seq: version, data } of records) {
    const { key, record, summary } = (await unseal(keys, name, data)) as Payload;
    // Sync may have been turned off while this was in flight.
    if (read()?.code !== code) return;
    const hasMore = applyRemote(key, record, summary);
    update(code, (s) => {
      s.versions[key] = version;
      if (hasMore) s.dirty[key] = (s.dirty[key] ?? 0) + 1;
      else delete s.dirty[key];
    });
  }
  update(code, (s) => { s.seq = seq; });
}

/** Sends what changed here. False if another device got in first with some of it. */
async function push(code: string, keys: SyncKeys): Promise<boolean> {
  const stored = read();
  if (stored?.code !== code) return true;
  const dirty = Object.entries(stored.dirty);
  let complete = true;

  for (let i = 0; i < dirty.length; i += PUSH_CHUNK) {
    const chunk = await Promise.all(
      dirty.slice(i, i + PUSH_CHUNK).map(async ([key, change]) => {
        const name = await recordName(keys, key);
        const payload: Payload = { key, ...readingForSync(key) };
        return { key, change, name, base: stored.versions[key] ?? 0, data: await seal(keys, name, payload) };
      }),
    );
    const body = JSON.stringify({
      records: chunk.map(({ name, base, data }) => ({ name, base, data })),
    });
    const { seq, saved } = (await request(keys, 'POST', '', body)) as { seq: number; saved: string[] };
    const savedNames = new Set(saved);
    update(code, (s) => {
      for (const { key, change, name } of chunk) {
        if (!savedNames.has(name)) {
          complete = false;
          continue;
        }
        s.versions[key] = seq;
        // Marked again while this was being sent: leave it to go out next time.
        if (s.dirty[key] === change) delete s.dirty[key];
      }
      // Nobody else wrote in between, so there is no need to fetch this back.
      if (seq === s.seq + 1) s.seq = seq;
    });
  }
  return complete;
}

let keysFor: { code: string; keys: Promise<SyncKeys> } | undefined;
function keysOf(code: string): Promise<SyncKeys> {
  if (keysFor?.code !== code) keysFor = { code, keys: deriveKeys(code) };
  return keysFor.keys;
}

let timer: ReturnType<typeof setTimeout> | undefined;
function schedule(ms: number): void {
  clearTimeout(timer);
  timer = setTimeout(() => { void syncNow(); }, ms);
}

function forget(status: SyncStatus): void {
  clearTimeout(timer);
  removeRaw(KEY);
  useSync.setState({ code: null, status });
}

async function syncOnce(): Promise<void> {
  const code = read()?.code;
  if (code === undefined) {
    // Turned off, perhaps in another tab.
    if (useSync.getState().code !== null) useSync.setState({ code: null, status: 'idle' });
    return;
  }
  useSync.setState({ code, status: 'syncing' });
  try {
    const keys = await keysOf(code);
    let complete = false;
    for (let attempt = 0; attempt < 5 && !complete; attempt++) {
      await pull(code, keys);
      complete = await push(code, keys);
    }
    if (read()?.code !== code) return;
    useSync.setState({ status: complete ? 'idle' : 'waiting' });
    if (!complete) schedule(RETRY_MS);
  } catch (error) {
    if (read()?.code !== code) return;
    if (error instanceof SyncError && error.status === 410) {
      forget('deleted');
    } else if (error instanceof SyncError && error.status === 404) {
      useSync.setState({ status: 'missing' });
    } else {
      useSync.setState({ status: 'waiting' });
      schedule(RETRY_MS);
    }
  }
}

let running: Promise<void> | undefined;
let again = false;

/** Exchanges changes both ways. A call during a sync makes it go round once more. */
export function syncNow(): Promise<void> {
  if (running) {
    again = true;
    return running;
  }
  clearTimeout(timer);
  running = (async () => {
    do {
      again = false;
      // One tab at a time, where the browser can arrange it. The server's
      // version check keeps it correct regardless; this only saves requests.
      if ('locks' in navigator) await navigator.locks.request('sm:sync', syncOnce);
      else await syncOnce();
    } while (again);
  })().finally(() => { running = undefined; });
  return running;
}

/** Turns sync on here, with everything already read on this device waiting to be sent. */
function begin(code: string): void {
  const dirty = Object.fromEntries(storedReadingKeys().map((key) => [key, 1]));
  writeJson(KEY, { code, seq: 0, versions: {}, dirty } satisfies Stored);
  useSync.setState({ code, status: 'syncing', offered: null });
  void syncNow();
}

export async function turnOnSync(): Promise<ConnectResult> {
  const code = generateCode();
  try {
    await request(await keysOf(code), 'PUT');
  } catch {
    return 'failed';
  }
  begin(code);
  return 'ok';
}

export async function connectWithCode(input: string): Promise<ConnectResult> {
  const code = parseCode(input);
  if (code === undefined) return 'invalid';
  try {
    // Asks for nothing new, only whether the code leads anywhere.
    await request(await keysOf(code), 'GET', `?since=${String(Number.MAX_SAFE_INTEGER)}`);
  } catch (error) {
    const gone = error instanceof SyncError && (error.status === 404 || error.status === 410);
    return gone ? 'notFound' : 'failed';
  }
  begin(code);
  return 'ok';
}

/** Stops syncing this device. Its progress, and the synced copy, both stay. */
export function disconnect(): void {
  forget('idle');
}

/** Deletes the synced copy and turns sync off everywhere. False if it could not be reached. */
export async function deleteSyncedData(): Promise<boolean> {
  const code = read()?.code;
  if (code === undefined) return true;
  try {
    await request(await keysOf(code), 'DELETE');
  } catch (error) {
    const gone = error instanceof SyncError && (error.status === 404 || error.status === 410);
    if (!gone) return false;
  }
  forget('idle');
  return true;
}

const LINK_PREFIX = '#sync=';
/** The code goes after the `#`, which browsers never send to a server. */
export const syncLink = (code: string): string =>
  `${window.location.origin}/settings${LINK_PREFIX}${code}`;

/** Call once, at startup and before rendering. */
export function startSync(): void {
  const { hash } = window.location;
  if (hash.startsWith(LINK_PREFIX)) {
    // Out of the address bar and history before anything else, the analytics
    // beacon included, can see it. Connecting waits for the reader to agree:
    // a link from someone else would otherwise send them this reader's progress.
    window.history.replaceState(
      window.history.state,
      '',
      window.location.pathname + window.location.search,
    );
    const code = parseCode(hash.slice(LINK_PREFIX.length));
    if (code !== undefined && useSync.getState().code === null) useSync.setState({ offered: code });
  }

  onProgressSaved((key) => {
    const code = read()?.code;
    if (code === undefined) return;
    update(code, (s) => { s.dirty[key] = (s.dirty[key] ?? 0) + 1; });
    schedule(QUIET_MS);
  });
  // On the way in, to fetch what other devices did; on the way out, to send
  // what was done here.
  document.addEventListener('visibilitychange', () => { if (read()) void syncNow(); });
  window.addEventListener('online', () => { if (read()) void syncNow(); });
  if (read()) void syncNow();
}
