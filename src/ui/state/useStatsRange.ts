import { useCallback, useMemo } from 'react';
import { usePrData } from './PrDataContext';
import { formatStatsRangeDate, localDayEndIso, localDayStartIso, recentStatsStartDate, RECENT_STATS_DAYS } from '../helpers/stats-period.helpers.ts';

// The one date range Review stats and the Authors view share: Review
// stats' Start and End dates (statsViewState). Both offer "Last 90 days"
// and "All time" (Review stats "Last 30 days" too), which set those dates;
// other dates, picked in Review stats, show in Authors as they are. The
// last of those choices is kept for the next visit (localStorage); other
// dates aren't.

const DAY_MS = 24 * 60 * 60 * 1000;

export const STATS_RANGE_STORAGE_KEY = 'view-prs.author-stats-range';

// The "Last N days" choices.
export const STATS_RANGE_PRESET_DAYS = [30, RECENT_STATS_DAYS] as const;

// 'recent' is the last 90 days; 'days' another preset (presetDays).
export type StatsRangeKind = 'recent' | 'days' | 'all' | 'custom';
export type StatsRangePick = 'recent' | 'all' | number;

// The kept choice: a number of days, or 0 for all time.
export const readStoredStatsRange = (): number => {
  try {
    const stored = window.localStorage.getItem(STATS_RANGE_STORAGE_KEY);
    if (stored === 'all') return 0;
    const days = Number.parseInt(String(stored || ''), 10);
    return (STATS_RANGE_PRESET_DAYS as readonly number[]).includes(days) ? days : RECENT_STATS_DAYS;
  } catch {
    return RECENT_STATS_DAYS;
  }
};

const storeStatsRange = (days: number) => {
  try {
    window.localStorage.setItem(STATS_RANGE_STORAGE_KEY, days ? `${days}d` : 'all');
  } catch {
    // Not kept (storage blocked): the choice still applies until a reload.
  }
};

const daysOf = (pick: StatsRangePick) => (pick === 'all' ? 0 : pick === 'recent' ? RECENT_STATS_DAYS : pick);

// The dates the app starts with: the last choice.
export const initialStatsRangeDates = (now: number = Date.now()) => {
  const days = readStoredStatsRange();
  return { startDate: days ? recentStatsStartDate(now, days) : '', endDate: '' };
};

export interface StatsRange {
  kind: StatsRangeKind;
  // The preset's days for 'recent' and 'days'; null otherwise.
  presetDays: number | null;
  // ms bounds: -Infinity / Infinity when open.
  since: number;
  until: number;
  startDate: string;
  endDate: string;
  // For a sentence: "in the last 90 days", "at any time", "between Sep 2,
  // 2026 and Oct 1, 2026", "since Sep 2, 2026", "up to Oct 1, 2026".
  words: string;
  // The range on its own: "Last 30 days", "Sep 2, 2026 to Oct 1, 2026",
  // "Since ...".
  label: string;
  pick: (pick: StatsRangePick) => void;
}

export function useStatsRange(): StatsRange {
  const { statsViewState, setStatsViewState } = usePrData();
  let startDate = String(statsViewState?.startDate || '').trim();
  let endDate = String(statsViewState?.endDate || '').trim();
  if (startDate && endDate && startDate > endDate) [startDate, endDate] = [endDate, startDate];
  const today = recentStatsStartDate(Date.now(), 1);
  const pick = useCallback(
    (choice: StatsRangePick) => {
      const days = daysOf(choice);
      setStatsViewState({ startDate: days ? recentStatsStartDate(Date.now(), days) : '', endDate: '' });
      storeStatsRange(days);
    },
    [setStatsViewState],
  );
  return useMemo(() => {
    // A day either way still counts as the preset: the app's dates were set
    // when it loaded, and an open page passes midnight.
    const startMs = Date.parse(`${startDate}T00:00:00Z`);
    const presetDays =
      startDate && !endDate
        ? (STATS_RANGE_PRESET_DAYS.find(
            (days) => Math.abs(startMs - Date.parse(`${recentStatsStartDate(Date.parse(`${today}T12:00:00Z`), days)}T00:00:00Z`)) <= DAY_MS,
          ) ?? null)
        : null;
    const kind: StatsRangeKind =
      !startDate && !endDate ? 'all' : presetDays === RECENT_STATS_DAYS ? 'recent' : presetDays ? 'days' : 'custom';
    const from = formatStatsRangeDate(startDate);
    const to = formatStatsRangeDate(endDate);
    const words =
      kind === 'all'
        ? 'at any time'
        : presetDays
          ? `in the last ${presetDays} days`
          : startDate && endDate
            ? `between ${from} and ${to}`
            : startDate
              ? `since ${from}`
              : `up to ${to}`;
    const label = presetDays
      ? `Last ${presetDays} days`
      : startDate && endDate
        ? `${from} to ${to}`
        : startDate
          ? `Since ${from}`
          : endDate
            ? `Up to ${to}`
            : 'All time';
    return {
      kind,
      presetDays,
      // The viewer's local midnights, as Review stats counts them.
      since: startDate ? Date.parse(localDayStartIso(startDate)) : Number.NEGATIVE_INFINITY,
      until: endDate ? Date.parse(localDayEndIso(endDate)) + 999 : Number.POSITIVE_INFINITY,
      startDate,
      endDate,
      words,
      label,
      pick,
    };
  }, [startDate, endDate, today, pick]);
}
