import type { PrEntry } from "../types/pr-data.ts";

// Leaving trivial PRs out of the stats (Review stats and the Authors
// view): PRs under a number of lines changed (added plus deleted), and PRs
// with any of some labels (dependency bumps, say), so they don't skew the
// averages. A PR whose size isn't stored stays in.

export interface StatsSkip {
  skipUnderLines?: number;
  skipLabels?: string[];
  // Not a PR left out: waits counted without weekends. Kept with the rest.
  skipWeekends?: boolean;
  // Nor this: other logins to treat as bots (bot-actors.helpers.ts).
  extraBots?: string[];
}

const linesOf = (value: unknown): number | null => {
  if (value === undefined || value === null || String(value).trim() === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
};

const labelNames = (entry: PrEntry): string[] =>
  (Array.isArray(entry?.data?.labels) ? entry.data.labels : [])
    .map((label) => (typeof label === "object" && label ? String(label.name || "") : String(label || "")))
    .map((name) => name.trim())
    .filter(Boolean);

export const hasStatsSkip = ({ skipUnderLines = 0, skipLabels = [] }: StatsSkip): boolean => skipUnderLines > 0 || skipLabels.length > 0;

export const isLeftOutOfStats = (entry: PrEntry, { skipUnderLines = 0, skipLabels = [] }: StatsSkip): boolean => {
  if (skipUnderLines > 0) {
    const added = linesOf(entry?.data?.additions);
    const deleted = linesOf(entry?.data?.deletions);
    if (added !== null || deleted !== null) {
      if ((added ?? 0) + (deleted ?? 0) < skipUnderLines) return true;
    }
  }
  if (skipLabels.length > 0) {
    const wanted = new Set(skipLabels.map((label) => label.toLowerCase()));
    if (labelNames(entry).some((name) => wanted.has(name.toLowerCase()))) return true;
  }
  return false;
};

// Every label on the PRs, by how many PRs have it (most first).
export const statsLabelOptions = (entries: Iterable<PrEntry>): Array<{ label: string; count: number }> => {
  const counts = new Map<string, number>();
  for (const entry of entries) new Set(labelNames(entry)).forEach((name) => counts.set(name, (counts.get(name) ?? 0) + 1));
  return [...counts].map(([label, count]) => ({ label, count })).sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
};
