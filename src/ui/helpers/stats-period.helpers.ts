import type { StatsDateRange } from "./pr-review-stats-date-bucketing.helpers.ts";

// The Review stats cards' change since the last period: the range of the
// same length just before the picked dates (a start date is needed; no end
// date means up to today), and how a number moved from it.

// Dates ("2026-09-02", as the date inputs hold them) are counted in whole
// days with UTC arithmetic, which has no daylight-saving jumps; the
// instants a range starts and ends at are the viewer's local midnights.
const DAY_MS = 24 * 60 * 60 * 1000;
const dayOf = (date: string) => Date.parse(`${date}T00:00:00Z`);
const dateOf = (ms: number) => new Date(ms).toISOString().slice(0, 10);

// The viewer's local date at a time: "2026-12-05" until their midnight.
export const localDateOf = (ms: number): string => {
  const date = new Date(ms);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
};

// A date's first and last second in the viewer's time zone, as ISO times
// in UTC without milliseconds - how GitHub writes its times, so the two
// compare as strings. "" for no date.
const toIsoSeconds = (date: Date) => (Number.isFinite(date.getTime()) ? date.toISOString().replace(/\.\d{3}Z$/, "Z") : "");
// "2026-12", the local month of an instant (now by default): a month
// chart's last point is unfinished when it's this month.
export const localMonthOf = (ms: number = Date.now()): string => localDateOf(ms).slice(0, 7);

// When a range starts partway through a month (Last 30 days from Nov 7),
// that month and "from Nov 7" for its label in a month table or chart,
// whose first month would otherwise read as a whole, smaller month. Null
// with no start date or one on the 1st.
const SHORT_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export const partialStartMonth = (startDate: string): { month: string; from: string } | null => {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(startDate || ""));
  if (!match || match[3] === "01") return null;
  return { month: `${match[1]}-${match[2]}`, from: `${SHORT_MONTHS[Number(match[2]) - 1] ?? match[2]} ${Number(match[3])}` };
};

export const localDayStartIso = (date: string): string => (date ? toIsoSeconds(new Date(`${date}T00:00:00`)) : "");
export const localDayEndIso = (date: string): string => (date ? toIsoSeconds(new Date(`${date}T23:59:59`)) : "");

// A range's start and end from its dates (swapped when back to front).
export const statsRangeOfDates = (rawStart: string, rawEnd: string): StatsDateRange => {
  const [startDate, endDate] = rawStart && rawEnd && rawStart > rawEnd ? [rawEnd, rawStart] : [rawStart, rawEnd];
  return { start: localDayStartIso(startDate), end: localDayEndIso(endDate), startDate, endDate };
};

export interface PreviousStatsPeriod {
  range: StatsDateRange;
  days: number;
}

export const previousStatsPeriod = (range: StatsDateRange, now: number = Date.now()): PreviousStatsPeriod | null => {
  if (!range.startDate) return null;
  const start = dayOf(range.startDate);
  const end = range.endDate ? dayOf(range.endDate) : dayOf(localDateOf(now));
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return null;
  const days = Math.round((end - start) / DAY_MS) + 1;
  const startDate = dateOf(start - days * DAY_MS);
  const endDate = dateOf(start - DAY_MS);
  return { range: statsRangeOfDates(startDate, endDate), days };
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
// days before today (the viewer's), so with today it's 90 days.
export const RECENT_STATS_DAYS = 90;
export const recentStatsStartDate = (now: number = Date.now(), days: number = RECENT_STATS_DAYS): string =>
  dateOf(dayOf(localDateOf(now)) - (days - 1) * DAY_MS);

// "Sep 2, 2026" from a date input's value.
export const formatStatsRangeDate = (value: string): string => {
  const ms = dayOf(value);
  if (!Number.isFinite(ms)) return value;
  return new Date(ms).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
};
