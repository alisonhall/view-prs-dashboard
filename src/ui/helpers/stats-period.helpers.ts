import type { StatsDateRange } from "./pr-review-stats-date-bucketing.helpers.ts";

// The Review stats cards' change since the last period: the range of the
// same length just before the picked dates (a start date is needed; no end
// date means up to today), and how a number moved from it.

const DAY_MS = 24 * 60 * 60 * 1000;
const dayOf = (date: string) => Date.parse(`${date}T00:00:00Z`);
const dateOf = (ms: number) => new Date(ms).toISOString().slice(0, 10);

export interface PreviousStatsPeriod {
  range: StatsDateRange;
  days: number;
}

export const previousStatsPeriod = (range: StatsDateRange, now: number = Date.now()): PreviousStatsPeriod | null => {
  if (!range.startDate) return null;
  const start = dayOf(range.startDate);
  const end = range.endDate ? dayOf(range.endDate) : dayOf(dateOf(now));
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return null;
  const days = Math.round((end - start) / DAY_MS) + 1;
  const startDate = dateOf(start - days * DAY_MS);
  const endDate = dateOf(start - DAY_MS);
  return { range: { start: `${startDate}T00:00:00Z`, end: `${endDate}T23:59:59Z`, startDate, endDate }, days };
};

// "week", "2 weeks", "month", "3 months", "year", else "45 days".
export const describePeriodLength = (days: number): string => {
  if (days === 1) return "day";
  if (days >= 28 && days <= 31) return "month";
  if (days >= 89 && days <= 92) return "3 months";
  if (days >= 180 && days <= 184) return "6 months";
  if (days >= 365 && days <= 366) return "year";
  if (days % 7 === 0 && days <= 56) return days === 7 ? "week" : `${days / 7} weeks`;
  return `${days} days`;
};

export type StatsChangeDirection = "up" | "down" | "same";

// "up 8 from the previous 3 months", "down 3 ...", "same as the previous ...".
export const describeStatsChange = (now: number, before: number, days: number): { text: string; direction: StatsChangeDirection } => {
  const period = `the previous ${describePeriodLength(days)}`;
  if (now === before) return { text: `same as ${period}`, direction: "same" };
  const direction = now > before ? "up" : "down";
  return { text: `${direction} ${Math.abs(now - before)} from ${period}`, direction };
};

// The shared range's "Last 90 days" (or another number of days): from 89
// days before today (UTC), so with today it's 90 days.
export const RECENT_STATS_DAYS = 90;
export const recentStatsStartDate = (now: number = Date.now(), days: number = RECENT_STATS_DAYS): string =>
  dateOf(dayOf(dateOf(now)) - (days - 1) * DAY_MS);

// "Sep 2, 2026" from a date input's value.
export const formatStatsRangeDate = (value: string): string => {
  const ms = dayOf(value);
  if (!Number.isFinite(ms)) return value;
  return new Date(ms).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
};
