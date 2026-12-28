import { describe, expect, it } from 'vitest';
import {
  EMPTY_RECORD,
  doneSteps,
  markSteps,
  mergeRecords,
  resetRecord,
  type ProgressRecord,
} from './progress-record.js';

const done = (r: ProgressRecord) => [...doneSteps(r)].sort();
const both = markSteps(EMPTY_RECORD, ['a', 'b'], true, 100);

describe('mergeRecords', () => {
  it('combines marks made on different devices', () => {
    const phone = markSteps(both, ['c'], true, 200);
    const laptop = markSteps(both, ['d'], true, 150);
    expect(done(mergeRecords(phone, laptop))).toEqual(['a', 'b', 'c', 'd']);
  });

  it('does not bring back a step unmarked on one device', () => {
    const phone = markSteps(both, ['a'], false, 200);
    expect(done(mergeRecords(phone, both))).toEqual(['b']);
    expect(done(mergeRecords(both, phone))).toEqual(['b']);
  });

  it('lets a later mark beat an earlier unmark', () => {
    const phone = markSteps(both, ['a'], false, 200);
    const laptop = markSteps(phone, ['a'], true, 300);
    expect(done(mergeRecords(phone, laptop))).toEqual(['a', 'b']);
  });

  it('applies a reset to marks the resetting device never saw', () => {
    const laptop = markSteps(both, ['c'], true, 150);
    const phone = markSteps(resetRecord(both, 200), ['b'], true, 250);
    expect(done(mergeRecords(laptop, phone))).toEqual(['b']);
  });

  it('gives the same result whatever the order or repetition', () => {
    const x = markSteps(both, ['a'], false, 200);
    const y = resetRecord(both, 150);
    // Same instant as x, opposite direction.
    const z: ProgressRecord = { steps: { a: 200, c: 140 }, resetAt: 0 };
    const expected = mergeRecords(mergeRecords(x, y), z);
    expect(mergeRecords(z, mergeRecords(y, x))).toEqual(expected);
    expect(mergeRecords(mergeRecords(x, z), y)).toEqual(expected);
    expect(mergeRecords(expected, x)).toEqual(expected);
    expect(done(expected)).toEqual(['a']);
  });
});

describe('a device whose clock is behind', () => {
  it('can still change what it has already seen', () => {
    const unmarked = markSteps(both, ['a'], false, 10);
    expect(done(mergeRecords(both, unmarked))).toEqual(['b']);

    const reset = resetRecord(both, 10);
    expect(done(mergeRecords(both, reset))).toEqual([]);

    const again = markSteps(reset, ['a'], true, 10);
    expect(done(mergeRecords(reset, again))).toEqual(['a']);
  });
});

describe('markSteps', () => {
  it('leaves the time alone when nothing changes', () => {
    expect(markSteps(both, ['a'], true, 999)).toEqual(both);
    expect(markSteps(both, ['never-marked'], false, 999)).toEqual(both);
  });
});
