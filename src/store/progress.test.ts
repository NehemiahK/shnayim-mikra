import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  __resetProgressForTest,
  currentSummaries,
  loadSummaries,
  mostRecentReading,
  mostRecentUnfinished,
  useProgress,
  type SummaryMap,
} from './progress.js';
import { clearMemory } from '../lib/storage.js';

const store = () => useProgress.getState();

beforeEach(() => {
  clearMemory();
  globalThis.localStorage.clear();
  __resetProgressForTest();
});

describe('progress store', () => {
  it('ignores marks until a reading is open', () => {
    store().toggle('a:1:1:mikra1');
    expect(store().done.size).toBe(0);
  });

  it('toggles a step on and off', () => {
    store().open('bereshit');
    store().toggle('bereshit:1:1:mikra1');
    expect(store().done.has('bereshit:1:1:mikra1')).toBe(true);
    store().toggle('bereshit:1:1:mikra1');
    expect(store().done.has('bereshit:1:1:mikra1')).toBe(false);
  });

  it('marks and clears many steps at once', () => {
    store().open('bereshit');
    const ids = ['a', 'b', 'c'];
    store().setDone(ids, true);
    expect(store().done.size).toBe(3);
    store().setDone(['a', 'b'], false);
    expect([...store().done]).toEqual(['c']);
  });

  it('persists across a reload of the same reading', () => {
    store().open('bereshit');
    store().setDone(['bereshit:1:1:mikra1'], true);

    __resetProgressForTest();
    store().open('bereshit');
    expect(store().done.has('bereshit:1:1:mikra1')).toBe(true);
  });

  it('keeps readings independent', () => {
    store().open('bereshit');
    store().setDone(['bereshit:1:1:mikra1'], true);
    store().open('noach');
    expect(store().done.size).toBe(0);

    store().setDone(['noach:6:9:mikra1'], true);
    store().open('bereshit');
    expect([...store().done]).toEqual(['bereshit:1:1:mikra1']);
  });

  it('records a summary for the home screen', () => {
    store().open('bereshit');
    store().setDone(['x', 'y'], true);
    store().syncSummary(10);
    expect(currentSummaries(store().summaries, new Date(), 'diaspora')['bereshit']).toMatchObject({ done: 2, total: 10 });
  });

  it('clears readings and summaries on reset', () => {
    store().open('bereshit');
    store().setDone(['x'], true);
    store().syncSummary(10);
    store().resetAll();

    expect(store().done.size).toBe(0);
    expect(store().summaries).toEqual({});

    __resetProgressForTest();
    store().open('bereshit');
    expect(store().done.size).toBe(0);
  });

  it('survives localStorage being unavailable', () => {
    const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      get() {
        throw new Error('denied');
      },
    });
    try {
      store().open('bereshit');
      store().toggle('bereshit:1:1:mikra1');
      expect(store().done.has('bereshit:1:1:mikra1')).toBe(true);
    } finally {
      if (original) Object.defineProperty(globalThis, 'localStorage', original);
    }
  });
});

describe('mostRecentUnfinished', () => {
  it('picks the latest reading that is still in progress', () => {
    const summaries: SummaryMap = {
      bereshit: { done: 10, total: 10, at: 3 },
      noach: { done: 2, total: 10, at: 2 },
      'lech-lecha': { done: 5, total: 10, at: 5 },
    };
    expect(mostRecentUnfinished(summaries)).toBe('lech-lecha');
  });

  it('returns undefined when everything is finished', () => {
    expect(mostRecentUnfinished({ bereshit: { done: 3, total: 3, at: 1 } })).toBeUndefined();
    expect(mostRecentUnfinished({})).toBeUndefined();
  });
});

describe('mostRecentReading', () => {
  it('picks the latest reading touched, finished or not', () => {
    const summaries: SummaryMap = {
      bereshit: { done: 10, total: 10, at: 7 },
      noach: { done: 2, total: 10, at: 2 },
    };
    // The one `mostRecentUnfinished` passes over, because here a parsha just
    // finished is the likeliest thing a report is about.
    expect(mostRecentReading(summaries)).toBe('bereshit');
    expect(mostRecentUnfinished(summaries)).toBe('noach');
  });

  it('returns undefined before anything has been opened', () => {
    expect(mostRecentReading({})).toBeUndefined();
  });
});

describe('yearly cycles', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('starts a parsha afresh next year and keeps the old marks', () => {
    vi.setSystemTime(new Date(2026, 9, 7)); // the week of Bereshit 5787
    store().open('bereshit');
    store().setDone(['x'], true);
    store().syncSummary(10);

    vi.setSystemTime(new Date(2027, 9, 27)); // the week of Bereshit 5788
    store().open('bereshit');
    expect(store().done.size).toBe(0);
    expect(currentSummaries(store().summaries, new Date(), 'diaspora')).toEqual({});
    expect(store().summaries['5787:bereshit']).toMatchObject({ done: 1 });
    expect(localStorage.getItem('sm:progress:v2:5787:bereshit')).toContain('"x"');
  });
});

describe('upgrading from v1', () => {
  const read = new Date(2026, 9, 7).getTime();

  it('files old marks under the cycle they were made in', () => {
    localStorage.setItem('sm:progress:v1:bereshit', '["x","y"]');
    localStorage.setItem(
      'sm:summary:v1',
      JSON.stringify({ bereshit: { done: 2, total: 9, at: read } }),
    );

    expect(loadSummaries()).toEqual({ '5787:bereshit': { done: 2, total: 9, at: read } });
    expect(JSON.parse(localStorage.getItem('sm:progress:v2:5787:bereshit') ?? '')).toEqual({
      steps: { x: read, y: read },
      resetAt: 0,
    });
    expect(localStorage.getItem('sm:progress:v1:bereshit')).toBeNull();
    expect(localStorage.getItem('sm:summary:v1')).toBeNull();
    // Running again changes nothing.
    expect(Object.keys(loadSummaries())).toEqual(['5787:bereshit']);
  });

  it('keeps marks that have no summary to date them', () => {
    localStorage.setItem('sm:progress:v1:noach', '["x"]');
    loadSummaries();
    store().open('noach');
    expect([...store().done]).toEqual(['x']);
  });

  it('does not let a leftover v1 write undo a later change', () => {
    localStorage.setItem(
      'sm:progress:v2:5787:bereshit',
      JSON.stringify({ steps: { x: -(read + 5) }, resetAt: 0 }),
    );
    localStorage.setItem('sm:progress:v1:bereshit', '["x","y"]');
    localStorage.setItem(
      'sm:summary:v1',
      JSON.stringify({ bereshit: { done: 2, total: 9, at: read } }),
    );
    loadSummaries();
    expect(JSON.parse(localStorage.getItem('sm:progress:v2:5787:bereshit') ?? '')).toEqual({
      steps: { x: -(read + 5), y: read },
      resetAt: 0,
    });
  });
});
