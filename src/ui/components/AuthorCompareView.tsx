/**
 * AuthorCompareView - the Authors view's Compare: several authors' stats
 * side by side.
 *
 * - `Authors` picks who (up to AUTHOR_COMPARE_MAX); it starts with the
 *   five with the most PRs in the range, and the pick is kept in this
 *   browser. Each picked author is a chip that removes them.
 * - The range is the stats' own (Last 90 days or All time), shared with
 *   one author's stats.
 * - A table, an author a row and a stat a column, each number with a bar
 *   as long as its share of the column's largest; the team's figures in
 *   the last row. A column heading sorts by it (again: the other way).
 *   An author's name opens them on their own.
 * - Charts: PRs merged, and lines changed (added and deleted), as bars;
 *   and By month, a line per author of PRs merged or lines changed.
 *
 * @module components/AuthorCompareView
 */

import { useMemo, useState } from 'react';
import { usePrData } from '../state/PrDataContext';
import { useActorIdentity } from '../state/ActorIdentityContext';
import { useAuthorPickerOptions } from '../state/useAuthorPickerOptions';
import {
  AUTHOR_COMPARE_MAX,
  buildAuthorComparison,
  topAuthorsByPrs,
  type AuthorCompareRow,
} from '../helpers/author-compare.helpers.ts';
import { AUTHOR_STATS_RANGE_DAYS, authorStatsRangeStart, formatWait, type AuthorStatsRange, type TeamMedians } from '../helpers/author-stats.helpers.ts';
import { createPrUserInitialsHelpers } from '../helpers/pr-user-initials.helpers.ts';
import { readStoredRange, storeRange } from './AuthorStatsSection';
import { AuthorLink } from './AuthorLink';
import { Avatar } from './ui/Avatar';
import { Chip, ChipGroup } from './ui/Chip';
import { Icon } from './ui/Icon';
import { MultiSelectDropdown } from './ui/MultiSelectDropdown';
import { Tooltip } from './ui/Tooltip';
import { GraphCard } from './GraphCard';
import { CompareTrendChart } from './CompareTrendChart';

const { getUserInitials } = createPrUserInitialsHelpers();

export const AUTHOR_COMPARE_STORAGE_KEY = 'view-prs.author-compare';

const readStoredPick = (): string[] | null => {
  try {
    const value = JSON.parse(window.localStorage.getItem(AUTHOR_COMPARE_STORAGE_KEY) || 'null');
    return Array.isArray(value) ? value.map(String).filter(Boolean).slice(0, AUTHOR_COMPARE_MAX) : null;
  } catch {
    return null;
  }
};

const storePick = (keys: string[]) => {
  try {
    window.localStorage.setItem(AUTHOR_COMPARE_STORAGE_KEY, JSON.stringify(keys));
  } catch {
    // Not kept (storage blocked): the pick still applies until a reload.
  }
};

const formatLines = (lines: number) => `${Math.round(lines).toLocaleString()}`;
const formatShare = (part: number) => `${Math.round(part * 100)}%`;
const formatCount = (value: number) => String(Math.round(value * 10) / 10);
const shareOf = (part: number, whole: number) => (whole ? part / whole : null);

interface CompareMetric {
  key: string;
  label: string;
  explanation: string;
  value: (row: AuthorCompareRow) => number | null;
  format: (value: number) => string;
  team?: (team: TeamMedians) => number | null;
  detail?: (row: AuthorCompareRow) => string;
}

export const AUTHOR_COMPARE_METRICS: CompareMetric[] = [
  { key: 'prs', label: 'PRs opened', explanation: 'Their PRs opened in the range.', value: (row) => row.stats.prs, format: String },
  { key: 'merged', label: 'PRs merged', explanation: 'Of those, how many are merged.', value: (row) => row.merged, format: String },
  {
    key: 'lines',
    label: 'Lines changed',
    explanation: 'Lines added plus lines deleted, over all their PRs in the range.',
    value: (row) => row.linesAdded + row.linesDeleted,
    format: formatLines,
    detail: (row) => `+${formatLines(row.linesAdded)} −${formatLines(row.linesDeleted)}`,
  },
  {
    key: 'size',
    label: 'Median size',
    explanation: 'The median lines added plus deleted per PR.',
    value: (row) => row.stats.size,
    format: (value) => `${formatLines(value)} lines`,
    team: (team) => team.size,
  },
  {
    key: 'firstReview',
    label: 'First review',
    explanation: 'The median time from a PR being ready for review to its first review by someone else.',
    value: (row) => row.stats.firstReviewMs,
    format: formatWait,
    team: (team) => team.firstReviewMs,
  },
  {
    key: 'merge',
    label: 'Time to merge',
    explanation: 'The median time from a PR being opened to it being merged.',
    value: (row) => row.stats.mergeMs,
    format: formatWait,
    team: (team) => team.mergeMs,
  },
  {
    key: 'changes',
    label: 'Changes requested',
    explanation: 'Share of their reviewed PRs with at least one "changes requested" review.',
    value: (row) => shareOf(row.stats.changesRequestedPrs, row.stats.reviewedPrs),
    format: formatShare,
    team: (team) => team.changesRequestedShare,
  },
  {
    key: 'rounds',
    label: 'Review rounds',
    explanation: 'The median rounds of review per reviewed PR: a new round after each push that follows a review.',
    value: (row) => row.stats.reviewRounds,
    format: formatCount,
    team: (team) => team.reviewRounds,
  },
  {
    key: 'comments',
    label: 'Comments per PR',
    explanation: 'The median comments other people left per PR.',
    value: (row) => row.stats.commentsPerPr,
    format: formatCount,
    team: (team) => team.commentsReceived,
  },
  {
    key: 'resolved',
    label: 'Threads resolved',
    explanation: 'Share of the review threads others started on their PRs that are resolved.',
    value: (row) => shareOf(row.stats.resolvedThreads, row.stats.threads),
    format: formatShare,
    team: (team) => team.resolvedShare,
  },
  {
    key: 'reviewed',
    label: 'PRs reviewed',
    explanation: "Other people's PRs they reviewed, opened in the range.",
    value: (row) => row.stats.given.prs,
    format: String,
  },
  {
    key: 'firstResponse',
    label: 'First response',
    explanation: "The median time from someone else's PR being ready for review to their first review of it.",
    value: (row) => row.stats.given.firstResponseMs,
    format: formatWait,
  },
];

type TrendKind = 'merged' | 'lines';

function AuthorName({ authorKey }: { authorKey: string }) {
  const { payload } = usePrData();
  const { resolveActorDisplayName, loginOfActorKey, getEffectiveViewerKey, normalizeActorLogin } = useActorIdentity();
  const login = loginOfActorKey(authorKey);
  const name = resolveActorDisplayName(authorKey, payload?.actorsMap || {}) || login;
  const viewerKey = getEffectiveViewerKey({});
  const isViewer = Boolean(viewerKey) && normalizeActorLogin(authorKey).toLowerCase() === viewerKey;
  return (
    <AuthorLink login={authorKey} fallbackName={name} className="author-compare-name" title={`${name} - open on their own`}>
      <Avatar initials={getUserInitials(name, login)} login={login} isViewer={isViewer} size="sm" />
      <span>{name}</span>
    </AuthorLink>
  );
}

export function AuthorCompareView() {
  const { payload } = usePrData();
  const { getPreferredActorKey, resolveActorDisplayName, loginOfActorKey } = useActorIdentity();
  const { options } = useAuthorPickerOptions();
  const [range, setRange] = useState<AuthorStatsRange>(readStoredRange);
  const [picked, setPicked] = useState<string[] | null>(readStoredPick);
  const [sort, setSort] = useState<{ key: string; descending: boolean }>({ key: 'merged', descending: true });
  const [trend, setTrend] = useState<TrendKind>('merged');
  const rows = useMemo(() => Object.values(payload?.byPrNumber || {}), [payload]);
  const since = authorStatsRangeStart(range, Date.now());
  const actorsMap = payload?.actorsMap || {};
  const nameOf = (key: string) => resolveActorDisplayName(key, actorsMap) || loginOfActorKey(key);

  const defaultPick = useMemo(() => topAuthorsByPrs(rows, getPreferredActorKey, { since }), [rows, getPreferredActorKey, since]);
  const keys = picked ?? defaultPick;
  const comparison = useMemo(
    () => buildAuthorComparison(rows, keys, getPreferredActorKey, { since }),
    [rows, keys, getPreferredActorKey, since],
  );

  const pick = (next: string[]) => {
    setPicked(next);
    storePick(next);
  };
  const toggle = (key: string) => {
    if (keys.includes(key)) pick(keys.filter((candidate) => candidate !== key));
    else if (keys.length < AUTHOR_COMPARE_MAX) pick([...keys, key]);
  };
  const pickRange = (next: AuthorStatsRange) => {
    setRange(next);
    storeRange(next);
  };

  const metric = AUTHOR_COMPARE_METRICS.find((candidate) => candidate.key === sort.key) ?? AUTHOR_COMPARE_METRICS[1]!;
  const sortedRows = [...comparison.rows].sort((a, b) => {
    const av = metric.value(a);
    const bv = metric.value(b);
    // No value sorts last either way.
    if (av === null || bv === null) return av === null ? (bv === null ? 0 : 1) : -1;
    return sort.descending ? bv - av : av - bv;
  });
  const largest = (item: CompareMetric) => Math.max(0, ...comparison.rows.map((row) => item.value(row) ?? 0));
  const team = comparison.rows[0]?.stats.team;
  const rangeWords = range === 'all' ? 'All their stored PRs' : `PRs opened in the last ${AUTHOR_STATS_RANGE_DAYS} days`;

  return (
    <section className="author-compare" aria-label="Compare authors">
      <div className="author-compare-toolbar">
        <MultiSelectDropdown
          listId="author-compare-authors"
          label="Authors"
          idPrefix="author-compare-author"
          className="author-compare-picker"
          description={`Up to ${AUTHOR_COMPARE_MAX} authors.`}
          options={options.map(({ login, name }) => ({ value: login, label: name || loginOfActorKey(login) }))}
          checked={new Set(keys)}
          onToggle={toggle}
          summary={`${keys.length} picked`}
        />
        <ChipGroup label="Time range">
          <Chip pressed={range === '90d'} onClick={() => pickRange('90d')}>
            Last {AUTHOR_STATS_RANGE_DAYS} days
          </Chip>
          <Chip pressed={range === 'all'} onClick={() => pickRange('all')}>
            All time
          </Chip>
        </ChipGroup>
      </div>
      {keys.length > 0 && (
        <ul className="author-compare-picked" aria-label="Picked authors">
          {keys.map((key) => (
            <li key={key}>
              <button type="button" className="ui-chip author-compare-remove" onClick={() => toggle(key)} aria-label={`Remove ${nameOf(key)}`}>
                {nameOf(key)}
                <Icon name="close" size={12} />
              </button>
            </li>
          ))}
        </ul>
      )}

      {keys.length === 0 ? (
        <p className="stats-empty">Pick authors to compare.</p>
      ) : (
        <>
          <p className="author-compare-note">{rangeWords}, for each author. Click a heading to sort by it.</p>
          <div className="stats-table-scroll author-compare-scroll">
            <table className="stats-table author-compare-table" aria-label="Authors compared">
              <thead>
                <tr>
                  <th scope="col">Author</th>
                  {AUTHOR_COMPARE_METRICS.map((item) => {
                    const sorted = sort.key === item.key;
                    return (
                      <th key={item.key} scope="col" aria-sort={sorted ? (sort.descending ? 'descending' : 'ascending') : undefined}>
                        <Tooltip content={item.explanation} focusTarget={false}>
                          <button
                            type="button"
                            className="author-compare-sort"
                            onClick={() => setSort((previous) => ({ key: item.key, descending: previous.key === item.key ? !previous.descending : true }))}
                          >
                            {item.label}
                            {sorted && <span aria-hidden="true">{sort.descending ? ' ▼' : ' ▲'}</span>}
                          </button>
                        </Tooltip>
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody>
                {sortedRows.map((row) => (
                  <tr key={row.key}>
                    <th scope="row">
                      <AuthorName authorKey={row.key} />
                    </th>
                    {AUTHOR_COMPARE_METRICS.map((item) => {
                      const value = item.value(row);
                      const most = largest(item);
                      return (
                        <td key={item.key}>
                          {value === null ? (
                            <span className="author-stats-bar-empty">-</span>
                          ) : (
                            <span className="author-compare-cell">
                              <span className="author-compare-value">{item.format(value)}</span>
                              <span className="author-stats-bar" aria-hidden="true">
                                <span className="author-stats-bar-fill" style={{ width: `${most > 0 ? Math.max(2, (value / most) * 100) : 0}%` }} />
                              </span>
                              {item.detail && <span className="author-compare-detail">{item.detail(row)}</span>}
                            </span>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
                {team && (
                  <tr className="author-compare-team">
                    <th scope="row">Team</th>
                    {AUTHOR_COMPARE_METRICS.map((item) => {
                      const value = item.team ? item.team(team) : null;
                      return <td key={item.key}>{value === null ? '' : item.format(value)}</td>;
                    })}
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          <div className="author-compare-charts">
            <GraphCard
              title="PRs merged"
              subtitle={rangeWords}
              items={[...comparison.rows].sort((a, b) => b.merged - a.merged).map((row) => ({ label: nameOf(row.key), value: row.merged, tone: 'approvals', detail: `of ${row.stats.prs} opened` }))}
            />
            <GraphCard
              title="Lines changed"
              subtitle="Added and deleted"
              items={[...comparison.rows]
                .sort((a, b) => b.linesAdded + b.linesDeleted - (a.linesAdded + a.linesDeleted))
                .map((row) => ({
                label: nameOf(row.key),
                segments: [
                  { label: 'Added', value: row.linesAdded, tone: 'approvals' },
                  { label: 'Deleted', value: row.linesDeleted, tone: 'risk' },
                ],
                detail: `+${formatLines(row.linesAdded)} −${formatLines(row.linesDeleted)}`,
              }))}
            />
            <section className="stats-graph-card author-compare-trend">
              <div className="author-compare-trend-heading">
                <h3 className="stats-graph-title">By month</h3>
                <ChipGroup label="By month shows">
                  <Chip pressed={trend === 'merged'} onClick={() => setTrend('merged')}>
                    PRs merged
                  </Chip>
                  <Chip pressed={trend === 'lines'} onClick={() => setTrend('lines')}>
                    Lines changed
                  </Chip>
                </ChipGroup>
              </div>
              <p className="stats-graph-subtitle">
                {trend === 'merged' ? 'PRs merged each month.' : 'Lines added plus deleted in the PRs merged each month.'}
              </p>
              {comparison.months.length === 0 ? (
                <p className="stat-card-detail">No dates known.</p>
              ) : (
                <CompareTrendChart
                  months={comparison.months}
                  unit={trend === 'merged' ? 'PRs merged' : 'lines changed'}
                  label={trend === 'merged' ? 'PRs merged by month' : 'Lines changed by month'}
                  series={comparison.rows.map((row) => ({
                    key: row.key,
                    label: nameOf(row.key),
                    values: (trend === 'merged' ? comparison.mergedByMonth : comparison.linesByMonth)[row.key] ?? [],
                  }))}
                />
              )}
            </section>
          </div>
        </>
      )}
    </section>
  );
}
