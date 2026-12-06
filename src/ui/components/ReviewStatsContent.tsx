/**
 * ReviewStatsContent - React-owned summary cards, chart visuals, reviewer
 * table, and trend note for the "Review Stats" tab, replacing
 * pr-review-stats-summary.component.js's renderStatsSummaryAndTable().
 *
 * Track C (post-Phase-6 follow-up, see REACT_MIGRATION_PLAN.md): computes
 * its own `stats` from PrDataContext's `payload` instead of being pushed a
 * pre-built result via window.updateReviewStatsContent (deleted, along
 * with renderStatsView/renderStatsViewIfVisible in index.page.js/
 * pr-render-apply.helpers.js - nothing else needed them once this
 * component stopped needing to be pushed data).
 *
 * Phase 7, sub-phase 7.0 (see REACT_MIGRATION_PLAN.md): `buildReviewerStats`/
 * `applyStatsControls` now come from useReviewStats()
 * (state/ReviewStatsContext.tsx, components/ReviewStatsProvider.tsx),
 * which derives them from PrDataContext's `statsViewState` - now real
 * state (owned by ReviewStatsControls), not just an invalidation-trigger
 * snapshot, so the `stats` useMemo below can depend on it directly with no
 * exhaustive-deps suppression needed.
 *
 * The chart visuals (formerly createStatsVisuals in
 * pr-review-stats-visuals/chart.component.js - ~900 lines of hand-rolled
 * DOM chart building) are now real JSX (see StatsVisuals.tsx,
 * GraphCard.tsx, ReviewerActivityChart.tsx - Track A of the post-Phase-6
 * migration follow-up, REACT_MIGRATION_PLAN.md), rendered directly below
 * rather than wrapped via a ref+useEffect bridge into a vanilla builder.
 *
 * Phase H.16 (see REACT_MIGRATION_PLAN.md, "Remaining-effort audit",
 * cluster 2): the "View in table" buttons (cards' and the reviewer
 * table's own expandable sources) now go through useNavigateToPrInTable()
 * (state/) instead of window.navigateToPrInTableFromStats (deleted
 * outright, along with its sibling window.navigateToPrInTableFromAuthorInsights) -
 * same hook AuthorInsightsPrRow.tsx now uses, same "dispatch
 * pr-navigate-to-insights, let PrTableApp own the DOM lookup/scroll/focus"
 * behavior the old bridge's navigateToPrInTable already had. Each source
 * passes its PR's `repo`, and names it when PRs from several repos are
 * stored (StoredPrRepoNamesProvider), as two repos can each have a PR #N.
 *
 * @module components/ReviewStatsContent
 */

import React, { useMemo, useRef, useState, type ReactNode } from 'react';
import { StatsVisuals } from './StatsVisuals';
import { useStatsSkip } from '../state/useStatsSkip';
import { describeStatsChange, type PreviousStatsPeriod } from '../helpers/stats-period.helpers.ts';
import { usePrData } from '../state/PrDataContext';
import { useReviewStats, type ReviewStatsValue } from '../state/ReviewStatsContext';
import { useIsTabPanelVisible } from '../state/useIsTabPanelVisible';
import { useNavigateToPrInTable } from '../state/useNavigateToPrInTable';
import { useActorIdentity } from '../state/ActorIdentityContext';
import { useRowRepoName } from '../state/RowRepoNamesContext';
import { useReviewStatsColumns } from '../state/useReviewStatsColumns';
import { REVIEW_STATS_FILTER_MODES } from './ReviewStatsControls';
import { Avatar } from './ui/Avatar';
import { AuthorLink } from './AuthorLink';
import { Button } from './ui/Button';
import { MultiSelectDropdown } from './ui/MultiSelectDropdown';
import { Tooltip } from './ui/Tooltip';
import { ReviewerCellPanel, REVIEWER_CELL_KINDS } from './ReviewerCellPanel';
import { createPrFormattingHelpers } from '../helpers/pr-formatting.helpers.ts';
import { createPrUserInitialsHelpers } from '../helpers/pr-user-initials.helpers.ts';
import {
  isReviewStatsColumnShown,
  REVIEW_STATS_COLUMN_CATALOG,
  reviewStatsCsvRows,
  type ReviewStatsColumnChoices,
} from '../helpers/review-stats-columns.helpers.ts';
import {
  REVIEW_STATS_CARD_EXPLANATIONS,
  REVIEW_STATS_COLUMN_EXPLANATIONS,
} from '../helpers/review-stats-explanations.helpers.ts';
import type { ReviewerRow as ReviewerRowData, StatsSource } from '../helpers/pr-review-stats-aggregation.helpers.ts';
import { csvFileName, downloadCsv, toCsv } from '../helpers/csv.helpers.ts';

const { formatIsoDatetime } = createPrFormattingHelpers();
const { getUserInitials } = createPrUserInitialsHelpers();

// The extra text after a card's PR, from its sources on that PR (one per
// reviewer): e.g. "5 comments: frank 3, bob 2".
type SourceFormatter = (items: StatsSource[]) => string;
// activeReviewerCount: reviewers with any activity in the date range,
// before Show and Minimum comments.
type ControlledStats = ReturnType<ReviewStatsValue['applyStatsControls']> & {
  activeReviewerCount: number;
  // The same summary for the range of the same length just before the dates.
  previous: { summary: ReturnType<ReviewStatsValue['buildReviewerStats']>['summary']; period: PreviousStatsPeriod } | null;
};

function SourceItemRow({ item, detailText }: { item: StatsSource; detailText: string }) {
  const navigateToPrInTable = useNavigateToPrInTable();
  const prNumber = String(item?.prNumber || '').trim();
  const repo = String(item?.repo || '').trim();
  // With PRs from several repos stored, the number alone doesn't say which.
  const repoName = useRowRepoName(repo);
  const prTitle = String(item?.prTitle || '').trim();
  const prRef = repoName ? `${repoName}#${prNumber}` : `#${prNumber}`;
  const label = prNumber && prTitle ? `PR ${prRef}: ${prTitle}` : prNumber ? `PR ${prRef}` : prTitle || 'Unknown source';
  const prUrl = String(item?.prUrl || '').trim();
  const author = String(item?.prAuthor || item?.author || item?.authorLogin || '').trim();
  const detailParts: string[] = [];
  if (author) {
    detailParts.push(`PR author: ${author}`);
  }
  if (detailText) {
    detailParts.push(detailText);
  }

  return (
    <div className="stats-source-item">
      <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
        {prUrl ? (
          <a href={prUrl} target="_blank" rel="noreferrer noopener" className="pr-link">
            {label}
          </a>
        ) : (
          <span>{label}</span>
        )}
        {prNumber && (
          <button
            type="button"
            className="ui-link-button"
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              navigateToPrInTable(prNumber, { repo, from: e.currentTarget });
            }}
          >
            View in table
          </button>
        )}
      </div>
      {detailParts.length > 0 && <span className="stats-source-detail"> | {detailParts.join(' | ')}</span>}
    </div>
  );
}

// A card's sources, one line per PR (a source is a PR and reviewer), the
// PRs with the most first.
const groupSourcesByPr = (items: StatsSource[]) => {
  const groups = new Map<string, StatsSource[]>();
  items.forEach((item) => {
    const key = `${String(item?.repo || '')}#${String(item?.prNumber || '')}`;
    groups.set(key, [...(groups.get(key) ?? []), item]);
  });
  const total = (group: StatsSource[]) => group.reduce((sum, item) => sum + (Number(item?.count) || 1), 0);
  return [...groups.entries()].sort((a, b) => total(b[1]) - total(a[1]));
};

function SourcesDetails({ items, formatter }: { items: StatsSource[] | undefined; formatter: SourceFormatter }) {
  if (!Array.isArray(items) || items.length === 0) {
    return null;
  }
  const groups = groupSourcesByPr(items);
  return (
    <details className="stats-sources">
      <summary>{groups.length === 1 ? 'Show the PR' : `Show the ${groups.length} PRs`}</summary>
      <div className="stats-sources-list">
        {groups.map(([key, group]) => (
          <SourceItemRow key={key} item={group[0] as StatsSource} detailText={formatter(group)} />
        ))}
      </div>
    </details>
  );
}

// "5 comments: frank 3, bob 2" (or "1 comment: frank" for one).
const describeByReviewer = (items: StatsSource[], singular: string, plural: string) => {
  const total = items.reduce((sum, item) => sum + (Number(item?.count) || 0), 0);
  const people = [...items]
    .sort((a, b) => (Number(b?.count) || 0) - (Number(a?.count) || 0))
    .map((item) => (items.length === 1 ? String(item.reviewer || '') : `${String(item.reviewer || '')} ${Number(item?.count) || 0}`));
  return `${total} ${total === 1 ? singular : plural}: ${people.join(', ')}`;
};

// A card's label or a column heading, with how it's counted on hover and
// focus (review-stats-explanations.helpers.ts).
function Explained({ explanation, className, children }: { explanation: string; className?: string; children: ReactNode }) {
  return (
    <Tooltip content={explanation} focusTarget>
      <span className={['stats-explained', className].filter(Boolean).join(' ')}>{children}</span>
    </Tooltip>
  );
}

interface StatCardProps {
  label: string;
  explanation: string;
  value: string;
  detail?: string;
  sources?: StatsSource[];
  formatter: SourceFormatter;
  // The same number for the range of the same length just before the dates.
  before?: { value: number; period: PreviousStatsPeriod } | null;
}

function StatCard({ label, explanation, value, detail, sources, formatter, before }: StatCardProps) {
  const change = before ? describeStatsChange(Number(value) || 0, before.value, before.period.days) : null;
  return (
    <div className="stat-card" role="group" aria-label={label}>
      <Explained explanation={explanation} className="stat-card-label">
        {label}
      </Explained>
      <span className="stat-card-value">{value}</span>
      {change && before && (
        <span
          className="stat-card-change"
          data-direction={change.direction}
          title={`${before.value} between ${formatStatsDate(before.period.range.startDate || '')} and ${formatStatsDate(before.period.range.endDate || '')}`}
        >
          {change.text}
        </span>
      )}
      {detail && <span className="stat-card-detail">{detail}</span>}
      <SourcesDetails items={sources} formatter={formatter} />
    </div>
  );
}

// The columns after Reviewer that show (the Columns menu's choices).
const shownColumnKeys = (choices: ReviewStatsColumnChoices) =>
  REVIEW_STATS_COLUMN_CATALOG.filter(({ key }) => isReviewStatsColumnShown(choices, key)).map(({ key }) => key);

// "62% of 328 comments were acted on or resolved".
const describeUsefulShare = (useful: number, comments: number) =>
  comments > 0 ? `${Math.round((useful / comments) * 100)}% of ${comments} comments were acted on or resolved` : 'No comments in the dates';

// What the PRs card counts, as its explanation says.
const describePrsCard = (hasDates: boolean, hasReviewers: boolean) => {
  if (hasReviewers) return hasDates ? "With the picked reviewers' activity in the dates" : "With the picked reviewers' activity";
  return hasDates ? 'With review activity in the dates' : 'Every stored PR';
};

// "Aug 6, 2026" from an <input type="date"> value.
const formatStatsDate = (value: string) => {
  const date = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
};

// "since Aug 6, 2026", "between ... and ...", "up to ...", or '' with no dates.
const describeStatsDateRange = ({ startDate, endDate }: { startDate?: string; endDate?: string }) => {
  if (startDate && endDate) return `between ${formatStatsDate(startDate)} and ${formatStatsDate(endDate)}`;
  if (startDate) return `since ${formatStatsDate(startDate)}`;
  if (endDate) return `up to ${formatStatsDate(endDate)}`;
  return '';
};

// The table's only row when it lists no one: why, and the way out - the
// reviewers picked, the date range (it starts three months back), or Show
// and Minimum comments.
// The button goes once pressed, so onCleared moves focus to the table
// rather than leaving it nowhere.
function StatsTableEmpty({
  activeReviewerCount,
  columnCount,
  onCleared,
}: {
  activeReviewerCount: number;
  columnCount: number;
  onCleared: () => void;
}) {
  const { statsViewState, getNormalizedStatsDateRange, setStatsViewState } = useReviewStats();
  const range = describeStatsDateRange(getNormalizedStatsDateRange());
  const clear = (patch: Parameters<typeof setStatsViewState>[0]) => {
    setStatsViewState(patch);
    onCleared();
  };
  let message: string;
  let action: ReactNode = null;
  const pickedCount = Array.isArray(statsViewState?.reviewers) ? statsViewState.reviewers.length : 0;
  if (activeReviewerCount === 0 && pickedCount > 0) {
    message = `No activity from ${pickedCount === 1 ? 'the reviewer' : `the ${pickedCount} reviewers`} picked${range ? ` ${range}` : ''}.`;
    action = <Button onClick={() => clear({ reviewers: [] })}>Show everyone</Button>;
  } else if (activeReviewerCount > 0) {
    const who = activeReviewerCount === 1 ? '1 reviewer has' : `${activeReviewerCount} reviewers have`;
    // Says only what's set: "No reviewers with risky approvals and at
    // least 3 comments."
    const minComments = Number(statsViewState?.minComments) || 0;
    const wanted = [
      REVIEW_STATS_FILTER_MODES.find(([value]) => value !== 'all' && value === statsViewState?.filterMode)?.[1],
      minComments > 0 && `at least ${minComments} ${minComments === 1 ? 'comment' : 'comments'}`,
    ].filter(Boolean);
    message = `No reviewers with ${wanted.length ? wanted.join(' and ') : 'those settings'}. ${who} activity${range ? ` ${range}` : ''}.`;
    action = (
      <Button onClick={() => clear({ filterMode: 'all', minComments: 0 })}>
        Show all reviewers
      </Button>
    );
  } else if (range) {
    message = `No reviewer activity ${range}.`;
    action = (
      <Button onClick={() => clear({ startDate: '', endDate: '' })}>
        Clear dates
      </Button>
    );
  } else {
    message = "No reviewer activity yet: no one has commented on or reviewed someone else's PR.";
  }
  return (
    <tr className="stats-table-empty">
      <td colSpan={columnCount}>
        <div className="stats-table-empty-content">
          <span>{message}</span>
          {action}
        </div>
      </td>
    </tr>
  );
}

// The reviewer's avatar and name, as the PR table's Who column, the
// login on hover when the name differs; a button that opens them on
// Authors.
function ReviewerIdentity({ reviewer }: { reviewer: ReviewerRowData }) {
  const { getEffectiveViewerKey, normalizeActorLogin, loginOfActorKey } = useActorIdentity();
  // A reviewer's `login` is their person's key; their main login is shown.
  const key = String(reviewer.login || '');
  const login = loginOfActorKey(key);
  const name = String(reviewer.name || login);
  const viewerKey = getEffectiveViewerKey({});
  const isViewer = Boolean(viewerKey) && normalizeActorLogin(key).toLowerCase() === viewerKey;
  return (
    <AuthorLink
      login={key}
      fallbackName={name}
      className="stats-reviewer"
      title={name !== login ? `${login} - open on Authors` : undefined}
    >
      <Avatar initials={getUserInitials(name, login)} login={login} isViewer={isViewer} size="sm" />
      <span>
        {name}
        {isViewer && <span className="stats-reviewer-you"> (you)</span>}
      </span>
    </AuthorLink>
  );
}

// The cell open below its row: whose, and which column.
interface OpenCell {
  login: string;
  key: string;
}

function ReviewerRow({
  reviewer,
  columnKeys,
  openKey,
  onToggleCell,
}: {
  reviewer: ReviewerRowData;
  columnKeys: string[];
  // The column whose cell is open in this row ('' for none).
  openKey: string;
  onToggleCell: (key: string) => void;
}) {
  const name = String(reviewer.name || reviewer.login);
  const open = Boolean(openKey) && columnKeys.includes(openKey);
  return (
    <>
      <tr data-open={open ? 'true' : undefined}>
        <th scope="row">
          <ReviewerIdentity reviewer={reviewer} />
        </th>
        {columnKeys.map((key) => {
          const value = Number(reviewer[key as keyof ReviewerRowData] ?? 0) || 0;
          const label = REVIEW_STATS_COLUMN_CATALOG.find((column) => column.key === key)?.label ?? key;
          const isOpen = open && openKey === key;
          return (
            <td key={key} className={isOpen ? 'stats-cell-open' : undefined}>
              {value > 0 && REVIEWER_CELL_KINDS[key] ? (
                <button
                  type="button"
                  className="stats-cell-button"
                  aria-expanded={isOpen ? 'true' : 'false'}
                  aria-label={`${label}: ${value}. ${isOpen ? 'Hide' : 'Show'} what ${name}'s count is made of`}
                  onClick={() => onToggleCell(key)}
                >
                  {value}
                </button>
              ) : (
                <span className="stats-cell-plain">{String(value)}</span>
              )}
            </td>
          );
        })}
      </tr>
      {open && (
        <tr className="stats-cell-row">
          <td colSpan={columnKeys.length + 1} className="stats-cell-row-cell">
            <ReviewerCellPanel reviewer={reviewer} cellKey={openKey} onClose={() => onToggleCell(openKey)} />
          </td>
        </tr>
      )}
    </>
  );
}

export function ReviewStatsContent() {
  const { payload } = usePrData();
  const {
    statsViewState,
    buildReviewerStats,
    applyStatsControls,
    getNormalizedStatsDateRange,
    renderActivityTrendNote,
    buildPreviousPeriodStats,
  } = useReviewStats();
  const hasPickedReviewers = Array.isArray(statsViewState?.reviewers) && statsViewState.reviewers.length > 0;
  // Without the trivial PRs left out (useStatsSkip).
  const { keep, active: leavingOut } = useStatsSkip();
  const rows = useMemo(() => keep(Object.values(payload?.byPrNumber || {})), [payload, keep]);
  const actorsMap = payload?.actorsMap || {};
  const isVisible = useIsTabPanelVisible('tab-panel-review-stats');
  const lastStatsRef = useRef<ControlledStats | null>(null);
  const tableRef = useRef<HTMLTableElement>(null);
  const { choices: columnChoices, setColumnShown } = useReviewStatsColumns();
  const [openCell, setOpenCell] = useState<OpenCell | null>(null);
  const columnKeys = shownColumnKeys(columnChoices);
  const { loginOfActorKey } = useActorIdentity();

  // Memoized on [payload, buildReviewerStats, applyStatsControls, isVisible]
  // specifically, not [rows, actorsMap] (which would be new references on
  // every render) - both rows/actorsMap are themselves fully determined by
  // payload, so this still only recomputes when the underlying data or
  // Review Stats settings actually change (buildReviewerStats/
  // applyStatsControls get a new reference from useReviewStats() whenever
  // statsViewState does - see ReviewStatsProvider.tsx). While hidden, skips
  // straight to the last computed value instead of re-running them -
  // isVisible flipping back to true re-triggers this useMemo, so the very
  // next payload/settings change while visible again catches up
  // immediately (see useIsTabPanelVisible above).
  const stats = useMemo(() => {
    if (!isVisible) {
      return lastStatsRef.current;
    }
    const currentRows = keep(Object.values(payload?.byPrNumber || {}));
    if (!currentRows.length) {
      lastStatsRef.current = null;
      return null;
    }
    const currentActorsMap = payload?.actorsMap || {};
    const { summary, reviewerRows } = buildReviewerStats(currentRows, currentActorsMap);
    const previous = buildPreviousPeriodStats(currentRows, currentActorsMap);
    const computed = {
      ...applyStatsControls({ summary, reviewerRows }),
      activeReviewerCount: reviewerRows.length,
      previous: previous ? { summary: previous.stats.summary, period: previous.period } : null,
    };
    lastStatsRef.current = computed;
    return computed;
  }, [payload, keep, buildReviewerStats, applyStatsControls, buildPreviousPeriodStats, isVisible]);

  if (!stats) {
    return <p className="stats-empty">No filtered rows available for review statistics.</p>;
  }

  const dateRange = getNormalizedStatsDateRange();
  const dateText =
    dateRange.startDate || dateRange.endDate
      ? ` Date range: ${dateRange.startDate || 'start'} to ${dateRange.endDate || 'end'}.`
      : '';
  const trendNoteText = renderActivityTrendNote(rows, actorsMap) || '';

  return (
    <>
      <div className="stats-grid">
        <StatCard
          label="PRs"
          before={stats.previous && { value: stats.previous.summary.rows, period: stats.previous.period }}
          explanation={REVIEW_STATS_CARD_EXPLANATIONS.prs}
          value={String(stats.summary.rows)}
          detail={`${describePrsCard(Boolean(dateRange.startDate || dateRange.endDate), hasPickedReviewers)}${leavingOut ? ', trivial PRs left out' : ''}`}
          sources={stats.summary.sources.rows}
          formatter={() => ''}
        />
        <StatCard
          label="Comments on others' PRs"
          before={stats.previous && { value: stats.previous.summary.commentsOnOthersPrs, period: stats.previous.period }}
          explanation={REVIEW_STATS_CARD_EXPLANATIONS.commentsOnOthersPrs}
          value={String(stats.summary.commentsOnOthersPrs)}
          detail="Top-level and thread comments combined"
          sources={stats.summary.sources.commentsOnOthersPrs}
          formatter={(items) => describeByReviewer(items, 'comment', 'comments')}
        />
        <StatCard
          label="Approvals"
          before={stats.previous && { value: stats.previous.summary.approvals, period: stats.previous.period }}
          explanation={REVIEW_STATS_CARD_EXPLANATIONS.approvals}
          value={String(stats.summary.approvals)}
          detail={`${stats.summary.riskyApprovals} risky | ${stats.summary.highRiskApprovals} high-risk`}
          sources={stats.summary.sources.approvals}
          formatter={(items) =>
            `approved by ${items.map((item) => `${String(item.reviewer || '')} (${formatIsoDatetime(String(item.approvedAt || '-'))})`).join(', ')}`
          }
        />
        <StatCard
          label="Useful comments"
          before={stats.previous && { value: stats.previous.summary.usefulnessSignals, period: stats.previous.period }}
          explanation={REVIEW_STATS_CARD_EXPLANATIONS.usefulness}
          value={String(stats.summary.usefulnessSignals)}
          detail={describeUsefulShare(stats.summary.usefulnessSignals, stats.summary.commentsOnOthersPrs)}
          sources={stats.summary.sources.usefulnessSignals}
          formatter={(items) => describeByReviewer(items, 'useful comment', 'useful comments')}
        />
      </div>

      <div className="stats-table-bar">
        {stats.reviewerRows.length > 0 && (
          <Button
            className="stats-download"
            hint="The table as shown (its reviewers and columns), as a spreadsheet file"
            onClick={() => downloadCsv(csvFileName('review-stats'), toCsv(reviewStatsCsvRows(stats.reviewerRows, columnKeys, loginOfActorKey)))}
          >
            Download CSV
          </Button>
        )}
        <MultiSelectDropdown
          listId="review-stats-columns"
          label="Columns"
          idPrefix="review-stats-column"
          className="stats-columns"
          options={REVIEW_STATS_COLUMN_CATALOG.map(({ key, label }) => ({ value: key, label }))}
          checked={new Set(columnKeys)}
          onToggle={(key) => setColumnShown(key, !columnKeys.includes(key))}
        />
      </div>

      {/* Scrolls sideways when the columns don't fit, Reviewer staying put. */}
      <div className="stats-table-scroll">
        <table ref={tableRef} className="stats-table" aria-label="Reviewers" tabIndex={-1}>
          <thead>
            <tr>
              <th scope="col">
                <Explained explanation={REVIEW_STATS_COLUMN_EXPLANATIONS.reviewer}>Reviewer</Explained>
              </th>
              {REVIEW_STATS_COLUMN_CATALOG.filter(({ key }) => columnKeys.includes(key)).map(({ key, label, explanation }) => (
                <th key={key} scope="col">
                  <Explained explanation={explanation}>{label}</Explained>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {stats.reviewerRows.length === 0 ? (
              <StatsTableEmpty
                activeReviewerCount={stats.activeReviewerCount}
                columnCount={columnKeys.length + 1}
                onCleared={() => tableRef.current?.focus()}
              />
            ) : (
              stats.reviewerRows.map((reviewer) => (
                <ReviewerRow
                  key={reviewer.login || reviewer.name}
                  reviewer={reviewer}
                  columnKeys={columnKeys}
                  openKey={openCell && openCell.login === (reviewer.login || reviewer.name) ? openCell.key : ''}
                  onToggleCell={(key) => {
                    const id = String(reviewer.login || reviewer.name);
                    setOpenCell((previous) => (previous?.login === id && previous.key === key ? null : { login: id, key }));
                  }}
                />
              ))
            )}
          </tbody>
        </table>
      </div>

      {stats.reviewerRows.length > 0 && (
        <p className="stats-note">
          {`Showing ${stats.reviewerRows.length} of ${stats.totalBeforeLimit} reviewers (Show, Minimum comments and Reviewers to list decide who). Counted from every stored PR; bots are left out.${dateText}`}
        </p>
      )}

      <p className="stats-note">{trendNoteText}</p>

      {/* The table first: the charts below it add who waits on whom and
          activity over time. */}
      <StatsVisuals stats={stats} rows={rows} actorsMap={actorsMap} />
    </>
  );
}
