import { useCallback, useMemo } from 'react';
import { usePrData } from './PrDataContext';
import type { PrEntry } from '../types/pr-data.ts';
import { hasStatsSkip, isLeftOutOfStats, type StatsSkip } from '../helpers/stats-skip.helpers.ts';
import { parseBotLogins, setExtraBotLogins } from '../helpers/bot-actors.helpers.ts';

// The trivial PRs left out of Review stats and the Authors view's stats,
// and whether waits leave weekends out - shared by both (statsViewState)
// and kept in this browser.

export const STATS_SKIP_STORAGE_KEY = 'view-prs.stats-skip';

const clean = (skip: StatsSkip): Required<StatsSkip> => ({
  skipUnderLines: Math.max(0, Math.floor(Number(skip.skipUnderLines) || 0)),
  skipLabels: Array.isArray(skip.skipLabels) ? [...new Set(skip.skipLabels.map(String).filter(Boolean))] : [],
  skipWeekends: skip.skipWeekends === true,
  extraBots: parseBotLogins((Array.isArray(skip.extraBots) ? skip.extraBots : []).join(' ')),
});

// What the app starts with: the last choice (its other bots taking effect).
export const initialStatsSkip = (): Required<StatsSkip> => {
  let initial = clean({});
  try {
    initial = clean(JSON.parse(window.localStorage.getItem(STATS_SKIP_STORAGE_KEY) || '{}') || {});
  } catch {
    // The defaults.
  }
  setExtraBotLogins(initial.extraBots);
  return initial;
};

export interface StatsSkipState extends Required<StatsSkip> {
  active: boolean;
  // The entries the stats count.
  keep: <T extends PrEntry>(entries: T[]) => T[];
  set: (patch: StatsSkip) => void;
}

export function useStatsSkip(): StatsSkipState {
  const { statsViewState, setStatsViewState } = usePrData();
  const current = clean({
    skipUnderLines: statsViewState?.skipUnderLines,
    skipLabels: statsViewState?.skipLabels,
    skipWeekends: statsViewState?.skipWeekends,
    extraBots: statsViewState?.extraBots,
  });
  const botsKey = current.extraBots.join(' ');
  const labelsKey = current.skipLabels.join('\n');
  const set = useCallback(
    (patch: StatsSkip) => {
      const next = clean({
        skipUnderLines: statsViewState?.skipUnderLines,
        skipLabels: statsViewState?.skipLabels,
        skipWeekends: statsViewState?.skipWeekends,
        extraBots: statsViewState?.extraBots,
        ...patch,
      });
      // At once, so whatever counts before the next render already has them.
      setExtraBotLogins(next.extraBots);
      setStatsViewState(next);
      try {
        window.localStorage.setItem(STATS_SKIP_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // Not kept: the choice applies until a reload.
      }
    },
    [statsViewState?.skipUnderLines, statsViewState?.skipLabels, statsViewState?.skipWeekends, statsViewState?.extraBots, setStatsViewState],
  );
  return useMemo(() => {
    // Before anything counts with them: the stats' memos follow `keep`,
    // which changes with them.
    const extraBots = botsKey ? botsKey.split(' ') : [];
    setExtraBotLogins(extraBots);
    const skip = { skipUnderLines: current.skipUnderLines, skipLabels: labelsKey ? labelsKey.split('\n') : [] };
    const active = hasStatsSkip(skip);
    return {
      ...skip,
      skipWeekends: current.skipWeekends,
      extraBots,
      active,
      keep: <T extends PrEntry>(entries: T[]) => (active ? entries.filter((entry) => !isLeftOutOfStats(entry, skip)) : entries),
      set,
    };
  }, [current.skipUnderLines, labelsKey, current.skipWeekends, botsKey, set]);
}
