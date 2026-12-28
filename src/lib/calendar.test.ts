import { describe, expect, it } from 'vitest';
import {
  COMBOS,
  PARSHIYOT,
  bookRows,
  cycleResolver,
  parshaMeta,
  readingForDate,
  readingOrder,
  resolveParsha,
  shabbatFor,
  toIsoDate,
  upcomingReadings,
} from './calendar.js';
import { BOOKS as BOOK_NAMES } from './types.js';

const d = (iso: string): Date => {
  const [y, m, day] = iso.split('-').map(Number);
  return new Date(y ?? 0, (m ?? 1) - 1, day ?? 1);
};

describe('shabbatFor', () => {
  it('returns the coming Saturday from a weekday', () => {
    expect(toIsoDate(shabbatFor(d('2026-08-26')))).toBe('2026-08-29'); // Wednesday
    expect(toIsoDate(shabbatFor(d('2026-08-30')))).toBe('2026-09-05'); // Sunday
  });

  it('returns the same day when it is already Shabbat', () => {
    expect(toIsoDate(shabbatFor(d('2026-08-29')))).toBe('2026-08-29');
  });

  it('always lands on a Saturday', () => {
    for (let i = 0; i < 40; i++) {
      const date = d('2026-01-01');
      date.setDate(date.getDate() + i * 9);
      expect(shabbatFor(date).getDay()).toBe(6);
    }
  });
});

describe('readingForDate', () => {
  // Cross-checked against Sefaria's live calendar API at build time.
  it('finds the parsha for a known week', () => {
    const reading = readingForDate(d('2026-08-26'), 'diaspora');
    expect(reading?.slug).toBe('ki-tavo');
    expect(toIsoDate(reading?.shabbat ?? new Date(0))).toBe('2026-08-29');
    expect(reading?.isUpcoming).toBe(false);
  });

  it('resolves a combined week to its combo slug', () => {
    expect(readingForDate(d('2026-09-05'), 'diaspora')?.slug).toBe('nitzavim-vayeilech');
  });

  it('restarts the cycle at Bereshit', () => {
    expect(readingForDate(d('2026-10-10'), 'diaspora')?.slug).toBe('bereshit');
  });

  it('skips ahead when a festival displaces the weekly reading', () => {
    // Pesach 2026 falls across the Shabbat of 2026-04-04.
    const reading = readingForDate(d('2026-04-04'), 'diaspora');
    expect(reading).toBeDefined();
    expect(reading?.isUpcoming).toBe(true);
    expect(reading?.shabbat.getTime()).toBeGreaterThan(d('2026-04-04').getTime());
  });

  it('returns a reading for every week across several years', () => {
    const date = d('2027-01-02');
    for (let i = 0; i < 200; i++) {
      expect(readingForDate(date, 'diaspora'), toIsoDate(date)).toBeDefined();
      expect(readingForDate(date, 'israel'), toIsoDate(date)).toBeDefined();
      date.setDate(date.getDate() + 7);
    }
  });

  it('is not limited to any precomputed range', () => {
    expect(readingForDate(d('2010-01-01'), 'diaspora')?.slug).toBeDefined();
    expect(readingForDate(d('2075-06-15'), 'israel')?.slug).toBeDefined();
    expect(readingForDate(d('2400-01-01'), 'diaspora')?.slug).toBeDefined();
  });

  it("defaults to V'Zot HaBerachah during the gap after Haazinu, not Bereshit", () => {
    // 2026: Haazinu falls 2026-09-19, Bereshit not until 2026-10-10 — the
    // Sukkot/Simchat Torah weeks in between are blank in the schedule.
    for (const iso of ['2026-09-21', '2026-09-26', '2026-10-01', '2026-10-03']) {
      const reading = readingForDate(d(iso), 'diaspora');
      expect(reading?.slug, iso).toBe('vzot-haberachah');
      expect(reading?.isUpcoming, iso).toBe(true);
    }
  });

  it('still resolves Haazinu itself and Bereshit correctly around the gap', () => {
    expect(readingForDate(d('2026-09-19'), 'diaspora')?.slug).toBe('haazinu');
    expect(readingForDate(d('2026-10-10'), 'diaspora')?.slug).toBe('bereshit');
  });
});

describe('resolveParsha', () => {
  it('resolves a single parsha to one part', () => {
    const r = resolveParsha('bereshit');
    expect(r).toMatchObject({ slug: 'bereshit', parts: ['bereshit'], isCombo: false });
    expect(r?.nameHe.length).toBeGreaterThan(0);
  });

  it('resolves a combo to both halves in order', () => {
    const r = resolveParsha('matot-masei');
    expect(r?.isCombo).toBe(true);
    expect(r?.parts).toEqual(['matot', 'masei']);
  });

  it('returns undefined for nonsense', () => {
    expect(resolveParsha('not-a-parsha')).toBeUndefined();
  });

  it('resolves every scheduled slug the calendar can produce', () => {
    for (const combo of COMBOS) expect(resolveParsha(combo.slug)).toBeDefined();
    for (const p of PARSHIYOT) expect(resolveParsha(p.slug)).toBeDefined();
  });
});

describe('index metadata', () => {
  it('exposes all 54 parshiyot with unique slugs and orders', () => {
    expect(PARSHIYOT).toHaveLength(54);
    expect(new Set(PARSHIYOT.map((p) => p.slug)).size).toBe(54);
    expect([...PARSHIYOT].map((p) => p.order).sort((a, b) => a - b)).toEqual(
      Array.from({ length: 54 }, (_, i) => i + 1),
    );
  });

  it('sorts combos with their first half', () => {
    const matot = parshaMeta('matot')?.order ?? 0;
    expect(readingOrder('matot-masei')).toBe(matot);
    expect(readingOrder('nonsense')).toBe(Number.MAX_SAFE_INTEGER);
  });
});

describe('upcomingReadings', () => {
  it('lists consecutive future readings without repeating', () => {
    const list = upcomingReadings(d('2026-08-26'), 'diaspora', 5);
    expect(list).toHaveLength(5);
    expect(list[0]?.slug).toBe('ki-tavo');
    expect(new Set(list.map((r) => r.slug)).size).toBe(5);
  });

  it("inserts V'Zot HaBerachah once between Haazinu and Bereshit", () => {
    const list = upcomingReadings(d('2026-09-19'), 'diaspora', 4);
    expect(list.map((r) => r.slug)).toEqual(['haazinu', 'vzot-haberachah', 'bereshit', 'noach']);
  });

  it("still inserts V'Zot HaBerachah when starting mid-gap", () => {
    const list = upcomingReadings(d('2026-09-27'), 'diaspora', 2);
    expect(list.map((r) => r.slug)).toEqual(['vzot-haberachah', 'bereshit']);
  });
});

describe('bookRows', () => {
  it('lists every parsha in a book, in reading order', () => {
    const rows = bookRows('Genesis');
    expect(rows.filter((r) => !r.isCombo)).toHaveLength(12);
    expect(rows[0]?.slug).toBe('bereshit');
    expect(rows.every((r) => r.isCombo || parshaMeta(r.slug)?.book === 'Genesis')).toBe(true);
  });

  it('inserts a combined week right after its second half', () => {
    const rows = bookRows('Numbers');
    const slugs = rows.map((r) => r.slug);
    const masei = slugs.indexOf('masei');
    const matotMasei = slugs.indexOf('matot-masei');
    expect(masei).toBeGreaterThanOrEqual(0);
    expect(matotMasei).toBe(masei + 1);
  });

  it('gives a combined row a subtitle naming both halves', () => {
    const combo = bookRows('Numbers').find((r) => r.slug === 'matot-masei');
    expect(combo?.subtitle).toBe('Matot + Masei');
    expect(combo?.isCombo).toBe(true);
  });

  it('never inserts a combo into an unrelated book', () => {
    const genesisSlugs = bookRows('Genesis').map((r) => r.slug);
    expect(genesisSlugs).not.toContain('matot-masei');
  });

  it('covers every combo across all books exactly once', () => {
    const allCombos = BOOK_NAMES.flatMap((b) => bookRows(b)).filter((r) => r.isCombo);
    expect(allCombos.map((r) => r.slug).sort()).toEqual(COMBOS.map((c) => c.slug).sort());
  });
});

describe('cycleResolver', () => {
  // Simchat Torah 5786 was Wednesday 15 October 2025 in the diaspora, a day
  // earlier in Israel.
  it("keeps the old year's V'Zot HaBerachah until Simchat Torah is over", () => {
    // By the Monday the home screen has already moved on to Bereshit.
    expect(cycleResolver(d('2025-10-13'), 'diaspora')('vzot-haberachah')).toBe(5785);
    expect(cycleResolver(d('2025-10-15'), 'diaspora')('vzot-haberachah')).toBe(5785);
    expect(cycleResolver(d('2025-10-16'), 'diaspora')('vzot-haberachah')).toBe(5786);
    expect(cycleResolver(d('2025-10-15'), 'israel')('vzot-haberachah')).toBe(5786);
  });

  it('counts reading ahead on Bereshit towards the new year', () => {
    const cycle = cycleResolver(d('2025-10-01'), 'diaspora');
    expect(cycle('bereshit')).toBe(5786);
    expect(cycle('haazinu')).toBe(5785);
    expect(cycle('shemot')).toBe(5785);
  });

  it('holds steady through the rest of the year, Rosh Hashana included', () => {
    for (const day of ['2025-10-20', '2026-03-01', '2026-09-14']) {
      expect(cycleResolver(d(day), 'diaspora')('ki-tavo')).toBe(5786);
    }
  });
});
