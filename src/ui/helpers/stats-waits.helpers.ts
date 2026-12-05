// How long a wait was, for the stats' waits (first response, time to merge,
// time to respond): the whole time, or with weekends left out - Saturdays
// and Sundays in the viewer's time zone - so a PR opened on Friday and
// reviewed on Monday doesn't read as three days.

export interface StatsWaitOptions {
  skipWeekends?: boolean;
}

const isWeekend = (date: Date) => date.getDay() === 0 || date.getDay() === 6;

// The time from `from` to `to` (ms), 0 when either is unknown or `to` is
// earlier.
export const waitMs = (from: number, to: number, { skipWeekends = false }: StatsWaitOptions = {}): number => {
  if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from) return 0;
  if (!skipWeekends) return to - from;
  let total = 0;
  let cursor = from;
  // One step per local day: up to its next midnight (or `to`).
  while (cursor < to) {
    const day = new Date(cursor);
    const nextMidnight = new Date(day.getFullYear(), day.getMonth(), day.getDate() + 1).getTime();
    const stepEnd = Math.min(nextMidnight, to);
    if (!isWeekend(day)) total += stepEnd - cursor;
    cursor = stepEnd;
  }
  return total;
};
