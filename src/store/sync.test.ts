// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { markSteps, EMPTY_RECORD } from '../lib/progress-record.js';
import { clearMemory, readJson } from '../lib/storage.js';
import { deriveKeys, recordName, seal, unseal } from '../lib/sync-crypto.js';
import { __resetProgressForTest, useProgress } from './progress.js';
import { disconnect, syncNow, turnOnSync, useSync } from './sync.js';

// The real server has its own tests (scripts/sync-api.test.ts); this is just
// enough of one to control what happens between a device's pull and its push.
let seq: number;
let stored: Map<string, { seq: number; data: string }>;
let beforePush: (() => Promise<void>) | undefined;

const write = (name: string, data: string): void => { stored.set(name, { seq, data }); };

beforeEach(() => {
  clearMemory();
  __resetProgressForTest();
  seq = 0;
  stored = new Map();
  beforePush = undefined;
  vi.stubGlobal('fetch', async (url: string, init: { method: string; body?: string }) => {
    if (init.method === 'GET') {
      const since = Number(url.split('since=')[1]);
      const records = [...stored].map(([name, r]) => ({ name, ...r })).filter((r) => r.seq > since);
      return Response.json({ seq, records });
    }
    if (init.method !== 'POST') return Response.json({});
    const interrupt = beforePush;
    beforePush = undefined;
    await interrupt?.();
    const { records } = JSON.parse(init.body ?? '') as {
      records: { name: string; base: number; data: string }[];
    };
    seq++;
    const saved = records.filter((r) => (stored.get(r.name)?.seq ?? 0) === r.base);
    for (const r of saved) write(r.name, r.data);
    return Response.json({ seq, saved: saved.map((r) => r.name) });
  });
});

afterEach(() => {
  disconnect();
  vi.unstubAllGlobals();
});

it('merges when another device saves the same reading first', async () => {
  useProgress.getState().open('noach');
  useProgress.getState().setDone(['mine'], true);
  const key = `${String(useProgress.getState().cycle)}:noach`;

  let name = '';
  beforePush = async () => {
    const keys = await deriveKeys(useSync.getState().code ?? '');
    name = await recordName(keys, key);
    const record = markSteps(EMPTY_RECORD, ['theirs'], true, 500);
    seq++;
    write(name, await seal(keys, name, { key, record, summary: null }));
  };
  expect(await turnOnSync()).toBe('ok');
  await syncNow();

  // On screen here, and in what other devices will receive.
  expect([...useProgress.getState().done].sort()).toEqual(['mine', 'theirs']);
  const keys = await deriveKeys(useSync.getState().code ?? '');
  const sent = (await unseal(keys, name, stored.get(name)?.data ?? '')) as {
    record: { steps: Record<string, number> };
  };
  expect(Object.keys(sent.record.steps).sort()).toEqual(['mine', 'theirs']);
  expect(useSync.getState().status).toBe('idle');
  expect(readJson<{ dirty: object } | null>('sm:sync:v1', null)?.dirty).toEqual({});
});

it('keeps changes and says so when the server cannot be reached', async () => {
  useProgress.getState().open('noach');
  useProgress.getState().setDone(['mine'], true);
  beforePush = () => Promise.reject(new TypeError('offline'));
  await turnOnSync();
  await syncNow().catch(() => undefined);
  // The first round failed; the second, asked for meanwhile, got through.
  expect(stored.size).toBe(1);

  vi.stubGlobal('fetch', () => Promise.reject(new TypeError('offline')));
  await syncNow();
  expect(useSync.getState().status).toBe('waiting');
  expect(useProgress.getState().done.has('mine')).toBe(true);
});
