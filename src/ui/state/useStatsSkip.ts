import { useCallback, useMemo } from 'react';
import { usePrData } from './PrDataContext';
import type { PrEntry } from '../types/pr-data.ts';
import { hasStatsSkip, isLeftOutOfStats, type StatsSkip } from '../helpers/stats-skip.helpers.ts';

// The trivial PRs left out of Review stats and the Authors view's stats,
// shared by both (statsViewState) and kept in this browser.

export const STATS_SKIP_STORAGE_KEY = 'view-prs.stats-skip';

const clean = (skip: StatsSkip): Required<StatsSkip> => ({
  skipUnderLines: Math.max(0, Math.floor(Number(skip.skipUnderLines) || 0)),
  skipLabels: Array.isArray(skip.skipLabels) ? [...new Set(skip.skipLabels.map(String).filter(Boolean))] : [],
});

// What the app starts with: the last choice.
export const initialStatsSkip = (): Required<StatsSkip> => {
  try {
    return clean(JSON.parse(window.localStorage.getItem(STATS_SKIP_STORAGE_KEY) || '{}') || {});
  } catch {
    return clean({});
  }
};

export interface StatsSkipState extends Required<StatsSkip> {
  active: boolean;
  // The entries the stats count.
  keep: <T extends PrEntry>(entries: T[]) => T[];
  set: (patch: StatsSkip) => void;
}

export function useStatsSkip(): StatsSkipState {
  const { statsViewState, setStatsViewState } = usePrData();
  const current = clean({ skipUnderLines: statsViewState?.skipUnderLines, skipLabels: statsViewState?.skipLabels });
  const labelsKey = current.skipLabels.join('\n');
  const set = useCallback(
    (patch: StatsSkip) => {
      const next = clean({ skipUnderLines: statsViewState?.skipUnderLines, skipLabels: statsViewState?.skipLabels, ...patch });
      setStatsViewState(next);
      try {
        window.localStorage.setItem(STATS_SKIP_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // Not kept: the choice applies until a reload.
      }
    },
    [statsViewState?.skipUnderLines, statsViewState?.skipLabels, setStatsViewState],
  );
  return useMemo(() => {
    const skip = { skipUnderLines: current.skipUnderLines, skipLabels: labelsKey ? labelsKey.split('\n') : [] };
    const active = hasStatsSkip(skip);
    return {
      ...skip,
      active,
      keep: <T extends PrEntry>(entries: T[]) => (active ? entries.filter((entry) => !isLeftOutOfStats(entry, skip)) : entries),
      set,
    };
  }, [current.skipUnderLines, labelsKey, set]);
}
