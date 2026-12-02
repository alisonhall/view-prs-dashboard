import { useCallback, useEffect, useMemo, useState } from 'react';
import { fetchPrDetailsInto } from './usePrDetail';
import { usePrData } from './PrDataContext';
import type { PrEntry } from '../types/pr-data.ts';

// Several PRs' rows with their full detail (comment text, threads), for a
// list of comments across PRs: Review stats' comment cells and the Authors
// view's comments. Fetched in one request (/view-prs/pr-details), and kept
// per PR and detail version, so opening the same list again is instant.

const cache = new Map<string, PrEntry>();
// Enough for a few people's comments; the oldest go first.
export const PR_DETAILS_CACHE_LIMIT = 600;

const cacheKey = (key: string, entry: PrEntry | undefined) => `${key}@${entry?.data?.detailVersion || ''}`;

const remember = (key: string, entry: PrEntry) => {
  cache.delete(key);
  cache.set(key, entry);
  while (cache.size > PR_DETAILS_CACHE_LIMIT) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.delete(oldest);
  }
};

// For tests.
export const clearPrDetailsCache = () => cache.clear();

export interface PrDetailsState {
  // The rows asked for, each with its detail once fetched (rows that were
  // never slim as they are); in the order asked.
  entries: PrEntry[];
  // Of those, the ones with their detail (text) - what a list of comments
  // reads, so it doesn't show them blank while the rest load.
  loaded: PrEntry[];
  loading: boolean;
  failed: boolean;
  retry: () => void;
}

// keys: "owner/repo#123"; none (or enabled false) fetches nothing.
export function usePrDetails(keys: readonly string[], enabled = true): PrDetailsState {
  const { payload } = usePrData();
  const byPrNumber = payload?.byPrNumber;
  const keysText = keys.join('\n');
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<{ forKeys: string; loading: boolean; failed: boolean; version: number }>({
    forKeys: '',
    loading: false,
    failed: false,
    version: 0,
  });

  const missing = useMemo(
    () =>
      keys.filter((key) => {
        const entry = byPrNumber?.[key];
        return entry?.data?.detailSlim === true && !cache.has(cacheKey(key, entry));
      }),
    // keysText stands for keys.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [keysText, byPrNumber, state.version],
  );

  useEffect(() => {
    if (!enabled || missing.length === 0) return undefined;
    let cancelled = false;
    setState((previous) => ({ ...previous, forKeys: keysText, loading: true, failed: false }));
    fetchPrDetailsInto(payload, missing)
      .then((withDetail) => {
        missing.forEach((key) => {
          const entry = withDetail.byPrNumber?.[key];
          if (entry && entry.data?.detailSlim !== true) remember(cacheKey(key, byPrNumber?.[key]), entry);
        });
        if (!cancelled) setState((previous) => ({ forKeys: keysText, loading: false, failed: false, version: previous.version + 1 }));
      })
      .catch(() => {
        if (!cancelled) setState((previous) => ({ ...previous, forKeys: keysText, loading: false, failed: true }));
      });
    return () => {
      cancelled = true;
    };
    // missing is derived from keysText and the payload.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, missing, attempt]);

  const entries = useMemo(
    () =>
      keys
        .map((key) => {
          const entry = byPrNumber?.[key];
          if (!entry) return null;
          return entry.data?.detailSlim === true ? cache.get(cacheKey(key, entry)) ?? entry : entry;
        })
        .filter((entry): entry is PrEntry => Boolean(entry)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [keysText, byPrNumber, state.version],
  );

  const loaded = useMemo(() => entries.filter((entry) => entry.data?.detailSlim !== true), [entries]);
  const retry = useCallback(() => setAttempt((count) => count + 1), []);
  const isCurrent = state.forKeys === keysText;
  return {
    entries,
    loaded,
    loading: enabled && missing.length > 0 && !(isCurrent && state.failed),
    failed: enabled && isCurrent && state.failed && missing.length > 0,
    retry,
  };
}
