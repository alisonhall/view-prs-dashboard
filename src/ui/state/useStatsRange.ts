import { useCallback, useMemo } from 'react';
import { usePrData } from './PrDataContext';
import { formatStatsRangeDate, recentStatsStartDate, RECENT_STATS_DAYS } from '../helpers/stats-period.helpers.ts';

// The one date range Review stats and the Authors view share: Review
// stats' Start and End dates (statsViewState). The Authors view offers
// "Last 90 days" and "All time", which set those dates; other dates, picked
// in Review stats, show there as they are. "Last 90 days" or "All time" is
// kept for the next visit (localStorage); other dates aren't.

const DAY_MS = 24 * 60 * 60 * 1000;

export const STATS_RANGE_STORAGE_KEY = 'view-prs.author-stats-range';

export type StatsRangeKind = 'recent' | 'all' | 'custom';

export const readStoredStatsRange = (): 'recent' | 'all' => {
  try {
    return window.localStorage.getItem(STATS_RANGE_STORAGE_KEY) === 'all' ? 'all' : 'recent';
  } catch {
    return 'recent';
  }
};

const storeStatsRange = (kind: 'recent' | 'all') => {
  try {
    window.localStorage.setItem(STATS_RANGE_STORAGE_KEY, kind === 'all' ? 'all' : '90d');
  } catch {
    // Not kept (storage blocked): the choice still applies until a reload.
  }
};

// The dates the app starts with: the last choice of Last 90 days or All time.
export const initialStatsRangeDates = (now: number = Date.now()) => ({
  startDate: readStoredStatsRange() === 'all' ? '' : recentStatsStartDate(now),
  endDate: '',
});

export interface StatsRange {
  kind: StatsRangeKind;
  // ms bounds: -Infinity / Infinity when open.
  since: number;
  until: number;
  startDate: string;
  endDate: string;
  // For a sentence: "in the last 90 days", "at any time", "between Sep 2,
  // 2026 and Oct 1, 2026", "since Sep 2, 2026", "up to Oct 1, 2026".
  words: string;
  // The dates on their own: "Sep 2, 2026 to Oct 1, 2026", "Since ...".
  label: string;
  pick: (kind: 'recent' | 'all') => void;
}

export function useStatsRange(): StatsRange {
  const { statsViewState, setStatsViewState } = usePrData();
  let startDate = String(statsViewState?.startDate || '').trim();
  let endDate = String(statsViewState?.endDate || '').trim();
  if (startDate && endDate && startDate > endDate) [startDate, endDate] = [endDate, startDate];
  const recentStart = recentStatsStartDate();
  const pick = useCallback(
    (kind: 'recent' | 'all') => {
      setStatsViewState({ startDate: kind === 'all' ? '' : recentStatsStartDate(), endDate: '' });
      storeStatsRange(kind);
    },
    [setStatsViewState],
  );
  return useMemo(() => {
    // A day either way is still "Last 90 days": the app's dates were set
    // when it loaded, and an open page passes midnight (UTC).
    const isRecent = !endDate && Math.abs(Date.parse(`${startDate}T00:00:00Z`) - Date.parse(`${recentStart}T00:00:00Z`)) <= DAY_MS;
    const kind: StatsRangeKind = !startDate && !endDate ? 'all' : isRecent ? 'recent' : 'custom';
    const from = formatStatsRangeDate(startDate);
    const to = formatStatsRangeDate(endDate);
    const words =
      kind === 'all'
        ? 'at any time'
        : kind === 'recent'
          ? `in the last ${RECENT_STATS_DAYS} days`
          : startDate && endDate
            ? `between ${from} and ${to}`
            : startDate
              ? `since ${from}`
              : `up to ${to}`;
    const label = startDate && endDate ? `${from} to ${to}` : startDate ? `Since ${from}` : endDate ? `Up to ${to}` : 'All time';
    return {
      kind,
      since: startDate ? Date.parse(`${startDate}T00:00:00Z`) : Number.NEGATIVE_INFINITY,
      until: endDate ? Date.parse(`${endDate}T23:59:59.999Z`) : Number.POSITIVE_INFINITY,
      startDate,
      endDate,
      words,
      label,
      pick,
    };
  }, [startDate, endDate, recentStart, pick]);
}
