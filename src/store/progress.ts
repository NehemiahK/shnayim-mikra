import { create } from 'zustand';
import { cycleResolver, type Region } from '../lib/calendar.js';
import {
  EMPTY_RECORD,
  doneSteps,
  markSteps,
  mergeRecords,
  resetRecord,
  sameRecord,
  type ProgressRecord,
} from '../lib/progress-record.js';
import { keysWithPrefix, readJson, removeRaw, writeJson } from '../lib/storage.js';
import { useSettings } from './settings.js';

/**
 * Progress is stored one key per reading per yearly cycle
 * (`sm:progress:v2:<cycle>:<slug>`) rather than as one blob, so marking a verse
 * only ever re-serializes the parsha in hand — not every step the reader has
 * ever completed.
 */
const readingKey = (cycle: number, slug: string): string => `${String(cycle)}:${slug}`;
const PROGRESS_PREFIX = 'sm:progress:v2:';
const SUMMARY_KEY = 'sm:summary:v2';

/** Before cycles and change times: a bare list of finished steps per parsha. */
const V1_PROGRESS_PREFIX = 'sm:progress:v1:';
const V1_SUMMARY_KEY = 'sm:summary:v1';

export interface ReadingSummary {
  done: number;
  total: number;
  /** Epoch ms, for "continue where you left off". */
  at: number;
}

export type SummaryMap = Record<string, ReadingSummary>;

interface ProgressStore {
  /** Route slug of the reading currently loaded, and the cycle it is read in. */
  slug: string | null;
  cycle: number;
  record: ProgressRecord;
  /** The finished steps of `record`. */
  done: ReadonlySet<string>;
  /** Every cycle's, keyed `<cycle>:<slug>`; see `currentSummaries`. */
  summaries: SummaryMap;

  open(slug: string): void;
  toggle(stepId: string): void;
  setDone(stepIds: readonly string[], value: boolean): void;
  /** Clears every reading, past cycles included. */
  resetAll(): void;
  /** Records done/total for the home screen without loading the text. */
  syncSummary(total: number): void;
}

const loadRecord = (key: string): ProgressRecord =>
  readJson<ProgressRecord>(PROGRESS_PREFIX + key, EMPTY_RECORD);

const saveRecord = (key: string, record: ProgressRecord): void => {
  writeJson(PROGRESS_PREFIX + key, record);
};

const savedListeners = new Set<(key: string) => void>();
/** Calls back with `<cycle>:<slug>` whenever the reader changes a reading here. */
export function onProgressSaved(listener: (key: string) => void): void {
  savedListeners.add(listener);
}
const announce = (key: string): void => {
  for (const listener of savedListeners) listener(key);
};

const currentRegion = (): Region => useSettings.getState().settings.region;

/**
 * Carries progress over from the v1 format and returns all summaries. It looks
 * for v1 keys every time, not once, and merges what it finds: a tab still
 * running the old version can write more of them after the first upgrade.
 */
export function loadSummaries(): SummaryMap {
  const summaries = readJson<SummaryMap>(SUMMARY_KEY, {});
  const oldKeys = keysWithPrefix(V1_PROGRESS_PREFIX);
  if (oldKeys.length === 0) return summaries;

  const oldSummaries = readJson<SummaryMap>(V1_SUMMARY_KEY, {});
  for (const oldKey of oldKeys) {
    const slug = oldKey.slice(V1_PROGRESS_PREFIX.length);
    const summary = oldSummaries[slug];
    // The summary's time is the only one v1 kept. With none, assume the marks
    // are current, but date them so early that any real change outranks them.
    const at = summary?.at ?? 1;
    const readOn = summary ? new Date(summary.at) : new Date();
    const key = readingKey(cycleResolver(readOn, currentRegion())(slug), slug);

    const old = markSteps(EMPTY_RECORD, readJson<string[]>(oldKey, []), true, at);
    saveRecord(key, mergeRecords(loadRecord(key), old));
    if (summary && summary.at > (summaries[key]?.at ?? 0)) summaries[key] = summary;
  }
  writeJson(SUMMARY_KEY, summaries);
  for (const oldKey of oldKeys) removeRaw(oldKey);
  removeRaw(V1_SUMMARY_KEY);
  return summaries;
}

export const useProgress = create<ProgressStore>((set, get) => ({
  slug: null,
  cycle: 0,
  record: EMPTY_RECORD,
  done: new Set<string>(),
  summaries: loadSummaries(),

  open: (slug) => {
    const cycle = cycleResolver(new Date(), currentRegion())(slug);
    if (get().slug === slug && get().cycle === cycle) return;
    const record = loadRecord(readingKey(cycle, slug));
    set({ slug, cycle, record, done: doneSteps(record) });
  },

  toggle: (stepId) => {
    get().setDone([stepId], !get().done.has(stepId));
  },

  setDone: (stepIds, value) =>
    set((state) => {
      if (!state.slug) return state;
      const key = readingKey(state.cycle, state.slug);
      // Another tab may have saved, or synced, more than this one has loaded.
      const latestRecord = mergeRecords(loadRecord(key), state.record);
      const record = markSteps(latestRecord, stepIds, value, Date.now());
      saveRecord(key, record);
      announce(key);
      return { record, done: doneSteps(record) };
    }),

  resetAll: () => {
    const now = Date.now();
    for (const key of storedReadingKeys()) {
      saveRecord(key, resetRecord(loadRecord(key), now));
      announce(key);
    }
    writeJson(SUMMARY_KEY, {});
    // Nothing stays open, so the next `open` reads the cleared record.
    set({ slug: null, record: EMPTY_RECORD, done: new Set<string>(), summaries: {} });
  },

  syncSummary: (total) =>
    set((state) => {
      if (!state.slug) return state;
      const key = readingKey(state.cycle, state.slug);
      const entry: ReadingSummary = { done: state.done.size, total, at: Date.now() };
      const existing = state.summaries[key];
      if (existing && existing.done === entry.done && existing.total === entry.total) return state;
      const summaries = { ...state.summaries, [key]: entry };
      writeJson(SUMMARY_KEY, summaries);
      return { summaries };
    }),
}));

/** Every reading with anything stored, as `<cycle>:<slug>`. */
export const storedReadingKeys = (): string[] =>
  keysWithPrefix(PROGRESS_PREFIX).map((key) => key.slice(PROGRESS_PREFIX.length));

/** What to send another device about one reading. */
export function readingForSync(key: string): {
  record: ProgressRecord;
  summary: ReadingSummary | null;
} {
  return { record: loadRecord(key), summary: useProgress.getState().summaries[key] ?? null };
}

/**
 * Merges in another device's copy of a reading, on screen too if it is open.
 * Returns whether this device knows something that copy did not.
 */
export function applyRemote(
  key: string,
  remote: ProgressRecord,
  remoteSummary: ReadingSummary | null,
): boolean {
  const record = mergeRecords(loadRecord(key), remote);
  saveRecord(key, record);
  const done = doneSteps(record);

  useProgress.setState((state) => {
    const summaries = { ...state.summaries };
    const local = summaries[key];
    const newer = remoteSummary && remoteSummary.at > (local?.at ?? 0) ? remoteSummary : local;
    if (newer && newer.at > record.resetAt) summaries[key] = { ...newer, done: done.size };
    else delete summaries[key];
    writeJson(SUMMARY_KEY, summaries);

    const isOpen = state.slug !== null && readingKey(state.cycle, state.slug) === key;
    return isOpen ? { summaries, record, done } : { summaries };
  });
  return !sameRecord(record, remote);
}

/** The summaries to show on `date`, keyed by slug: each parsha's current cycle only. */
export function currentSummaries(summaries: SummaryMap, date: Date, region: Region): SummaryMap {
  const cycleFor = cycleResolver(date, region);
  const out: SummaryMap = {};
  for (const [key, summary] of Object.entries(summaries)) {
    const slug = key.slice(key.indexOf(':') + 1);
    if (key === readingKey(cycleFor(slug), slug)) out[slug] = summary;
  }
  return out;
}

function latest(
  summaries: SummaryMap,
  keep: (s: ReadingSummary) => boolean,
): string | undefined {
  let best: { slug: string; at: number } | undefined;
  for (const [slug, s] of Object.entries(summaries)) {
    if (!keep(s)) continue;
    if (!best || s.at > best.at) best = { slug, at: s.at };
  }
  return best?.slug;
}

/** The most recently touched, unfinished reading — powers "continue reading". */
export function mostRecentUnfinished(summaries: SummaryMap): string | undefined {
  return latest(summaries, (s) => s.total > 0 && s.done < s.total);
}

/**
 * The most recently touched reading, finished or not — which parsha a reader
 * reporting a problem was most likely looking at. Unlike the one above, a
 * reading they have just completed is exactly the interesting case here.
 */
export function mostRecentReading(summaries: SummaryMap): string | undefined {
  return latest(summaries, () => true);
}

export function __resetProgressForTest(): void {
  useProgress.setState({
    slug: null,
    cycle: 0,
    record: EMPTY_RECORD,
    done: new Set<string>(),
    summaries: {},
  });
}
