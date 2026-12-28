/**
 * What is remembered about one reading in one yearly cycle, in a form two
 * devices can combine. A plain list of finished steps cannot be: with one, "never
 * marked here" and "unmarked here" look the same, so combining two lists would
 * bring back everything a reader had cleared.
 */
export interface ProgressRecord {
  /**
   * When each step last changed, in epoch ms: positive if it was marked,
   * negative if it was unmarked. Packed into one number because there are
   * hundreds of these per parsha.
   */
  steps: Record<string, number>;
  /** When the reading was last reset; no change from then or before counts. */
  resetAt: number;
}

export const EMPTY_RECORD: ProgressRecord = { steps: {}, resetAt: 0 };

export function doneSteps(record: ProgressRecord): Set<string> {
  return new Set(Object.keys(record.steps).filter((id) => (record.steps[id] ?? 0) > 0));
}

/** `now`, or just past `seen` if this device's clock is behind a change it already holds. */
const after = (seen: number, now: number): number => Math.max(now, seen + 1);

export function markSteps(
  record: ProgressRecord,
  ids: readonly string[],
  value: boolean,
  now: number,
): ProgressRecord {
  const steps = { ...record.steps };
  for (const id of ids) {
    const previous = steps[id] ?? 0;
    // Marking what is already marked is not a change, so it keeps its time.
    if (previous > 0 === value) continue;
    const at = after(Math.max(Math.abs(previous), record.resetAt), now);
    steps[id] = value ? at : -at;
  }
  return { ...record, steps };
}

export function resetRecord(record: ProgressRecord, now: number): ProgressRecord {
  let seen = record.resetAt;
  for (const at of Object.values(record.steps)) seen = Math.max(seen, Math.abs(at));
  return { steps: {}, resetAt: after(seen, now) };
}

export function sameRecord(a: ProgressRecord, b: ProgressRecord): boolean {
  const ids = Object.keys(a.steps);
  return (
    a.resetAt === b.resetAt &&
    ids.length === Object.keys(b.steps).length &&
    ids.every((id) => a.steps[id] === b.steps[id])
  );
}

/**
 * Combines two copies of the same reading; for each step the later change
 * wins. The order of merging, and merging twice, make no difference, so
 * devices end up agreeing however their updates arrive.
 */
export function mergeRecords(a: ProgressRecord, b: ProgressRecord): ProgressRecord {
  const resetAt = Math.max(a.resetAt, b.resetAt);
  const steps: Record<string, number> = {};
  for (const source of [a.steps, b.steps]) {
    for (const [id, at] of Object.entries(source)) {
      if (Math.abs(at) <= resetAt) continue;
      const other = steps[id] ?? 0;
      // On an exact tie, keep the mark: better than losing a verse that was read.
      if (Math.abs(at) > Math.abs(other) || (at === -other && at > 0)) steps[id] = at;
    }
  }
  return { steps, resetAt };
}
