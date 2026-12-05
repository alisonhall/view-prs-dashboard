import type { PrEntry } from "../types/pr-data.ts";
import type { GetPreferredActorKey } from "./pr-actor-identity.helpers.ts";
import { buildAuthorStats, isOpenedInRange, measurePrReview, type AuthorStats } from "./author-stats.helpers.ts";
import { parseSortableTime } from "./pr-sortable-time.helpers.ts";

// The Authors view's comparison: several authors' stats side by side
// (each from buildAuthorStats, so the numbers match each author's own
// stats), with what only a comparison needs - how many of their PRs
// merged, the lines they changed - and month by month series for the
// charts. Optionally only PRs opened in a range, like the stats.

// How many authors a comparison shows at most, and starts with.
export const AUTHOR_COMPARE_MAX = 8;
export const AUTHOR_COMPARE_DEFAULT = 5;
// How many months the charts show at most.
export const AUTHOR_COMPARE_MONTHS = 24;

export interface AuthorCompareRow {
  key: string;
  stats: AuthorStats;
  merged: number;
  // Lines added and deleted over their PRs whose size is known.
  linesAdded: number;
  linesDeleted: number;
}

export interface AuthorComparison {
  rows: AuthorCompareRow[];
  // "2026-07" (local time), oldest first: every month from the first PR
  // opened or merged to the last, at most AUTHOR_COMPARE_MONTHS.
  months: string[];
  // By author key, one value per month: PRs merged that month, and lines
  // changed (added plus deleted) in the PRs merged that month.
  mergedByMonth: Record<string, number[]>;
  linesByMonth: Record<string, number[]>;
  // The whole team's (every author's but bots', not only those picked)
  // PRs in the range, averaged per author who opened any: what the Team
  // row shows for the counting columns.
  teamPerAuthor: TeamPerAuthor;
}

export interface TeamPerAuthor {
  // Authors with a PR opened in the range.
  authors: number;
  prs: number | null;
  merged: number | null;
  lines: number | null;
}

const monthKey = (ms: number) => {
  const date = new Date(ms);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
};

const monthsBetween = (first: number, last: number, limit: number): string[] => {
  const months: string[] = [];
  const cursor = new Date(first);
  cursor.setDate(1);
  const end = monthKey(last);
  while (months.length < 1200) {
    const key = monthKey(cursor.getTime());
    months.push(key);
    if (key >= end) break;
    cursor.setMonth(cursor.getMonth() + 1);
  }
  return months.slice(-limit);
};

const toLines = (value: unknown): number => {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
};

// The authors with the most PRs opened in the range, most first (ties by
// key): who a comparison starts with.
export const topAuthorsByPrs = (
  entries: Iterable<PrEntry>,
  getPreferredActorKey: GetPreferredActorKey,
  { since = Number.NEGATIVE_INFINITY, until = Number.POSITIVE_INFINITY, limit = AUTHOR_COMPARE_DEFAULT }: { since?: number; until?: number; limit?: number } = {},
): string[] => {
  const counts = new Map<string, number>();
  for (const entry of entries) {
    const measures = measurePrReview(entry, getPreferredActorKey);
    if (!measures.authorKey || measures.botAuthor) continue;
    if (!isOpenedInRange(measures.createdAt, since, until)) continue;
    counts.set(measures.authorKey, (counts.get(measures.authorKey) ?? 0) + 1);
  }
  return [...counts]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, limit)
    .map(([key]) => key);
};

export const buildAuthorComparison = (
  entries: Iterable<PrEntry>,
  authorKeys: readonly string[],
  getPreferredActorKey: GetPreferredActorKey,
  {
    since = Number.NEGATIVE_INFINITY,
    until = Number.POSITIVE_INFINITY,
    skipWeekends = false,
  }: { since?: number; until?: number; skipWeekends?: boolean } = {},
): AuthorComparison => {
  const list = [...entries];
  const keys = [...new Set(authorKeys.filter(Boolean))];
  const wanted = new Set(keys);

  // Every non-bot author's PRs in the range, for the team's averages.
  const teamCounts = new Map<string, { prs: number; merged: number; lines: number }>();
  // Each wanted author's PRs in the range, measured once.
  const theirs: Array<{ entry: PrEntry; authorKey: string; createdAt: number; mergedAt: number; lines: number }> = [];
  list.forEach((entry) => {
    const measures = measurePrReview(entry, getPreferredActorKey);
    if (!measures.authorKey || !isOpenedInRange(measures.createdAt, since, until)) return;
    const data = entry?.data || {};
    if (!measures.botAuthor) {
      const counts = teamCounts.get(measures.authorKey) ?? { prs: 0, merged: 0, lines: 0 };
      counts.prs += 1;
      if (Number.isFinite(parseSortableTime(data.mergedAt))) counts.merged += 1;
      counts.lines += toLines(data.additions) + toLines(data.deletions);
      teamCounts.set(measures.authorKey, counts);
    }
    if (!wanted.has(measures.authorKey)) return;
    theirs.push({
      entry,
      authorKey: measures.authorKey,
      createdAt: measures.createdAt,
      mergedAt: parseSortableTime(data.mergedAt),
      lines: toLines(data.additions) + toLines(data.deletions),
    });
  });

  const rows = keys.map((key) => {
    const mine = theirs.filter((pr) => pr.authorKey === key);
    return {
      key,
      stats: buildAuthorStats(list, key, getPreferredActorKey, { since, until, skipWeekends }),
      merged: mine.filter((pr) => Number.isFinite(pr.mergedAt)).length,
      linesAdded: mine.reduce((sum, pr) => sum + toLines(pr.entry.data?.additions), 0),
      linesDeleted: mine.reduce((sum, pr) => sum + toLines(pr.entry.data?.deletions), 0),
    };
  });

  const times = theirs.flatMap((pr) => [pr.createdAt, pr.mergedAt]).filter(Number.isFinite);
  const months = times.length ? monthsBetween(Math.min(...times), Math.max(...times), AUTHOR_COMPARE_MONTHS) : [];
  const mergedByMonth: Record<string, number[]> = {};
  const linesByMonth: Record<string, number[]> = {};
  keys.forEach((key) => {
    mergedByMonth[key] = months.map(() => 0);
    linesByMonth[key] = months.map(() => 0);
  });
  theirs.forEach((pr) => {
    if (!Number.isFinite(pr.mergedAt)) return;
    const index = months.indexOf(monthKey(pr.mergedAt));
    if (index < 0) return;
    const merged = mergedByMonth[pr.authorKey];
    const lines = linesByMonth[pr.authorKey];
    if (merged) merged[index] = (merged[index] ?? 0) + 1;
    if (lines) lines[index] = (lines[index] ?? 0) + pr.lines;
  });

  const teamAuthors = teamCounts.size;
  const perAuthor = (pick: (counts: { prs: number; merged: number; lines: number }) => number) =>
    teamAuthors ? [...teamCounts.values()].reduce((sum, counts) => sum + pick(counts), 0) / teamAuthors : null;
  const teamPerAuthor: TeamPerAuthor = {
    authors: teamAuthors,
    prs: perAuthor((counts) => counts.prs),
    merged: perAuthor((counts) => counts.merged),
    lines: perAuthor((counts) => counts.lines),
  };

  return { rows, months, mergedByMonth, linesByMonth, teamPerAuthor };
};
