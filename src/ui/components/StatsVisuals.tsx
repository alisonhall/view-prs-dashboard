/**
 * StatsVisuals - React port of index.page.js's createStatsVisuals
 * (pr-review-stats-visuals.component.js), composing GraphCard and
 * ReviewerActivityChart for the Review Stats tab. See
 * REACT_MIGRATION_PLAN.md Track A.
 *
 * Rendered directly by ReviewStatsContent (no more ref+useEffect wrapper
 * around a vanilla DOM builder). Phase 7, sub-phase 7.0 (see
 * REACT_MIGRATION_PLAN.md): the reviewer-activity timeline
 * aggregation/date-range helpers, and the sort-by write path, now come
 * from useReviewStats() (state/ReviewStatsContext.tsx) instead of window.
 *
 * @module components/StatsVisuals
 */

import { GraphCard } from './GraphCard';
import { ReviewerActivityChart } from './ReviewerActivityChart';
import { ReviewMatrixCard } from './ReviewMatrixCard';
import { ReviewResponseCard } from './ReviewResponseCard';
import { createPrFormattingHelpers } from '../helpers/pr-formatting.helpers.ts';
import { useReviewStats } from '../state/ReviewStatsContext';
import { asArray } from '../helpers/pr-as-array.helpers.ts';
import type { ActorsMap } from '../helpers/pr-actor-identity.helpers.ts';
import type { ReviewerRow, ReviewerStats, StatsViewState } from '../helpers/pr-review-stats-aggregation.helpers.ts';
import type { PrEntry } from '../types/pr-data.ts';

const { toCount } = createPrFormattingHelpers();

// "62%" of a whole; "-" with none.
const formatShare = (part: number, whole: number) => (whole > 0 ? `${Math.round((part / whole) * 100)}%` : '-');

const sumReviewerMetric = (reviewerRows: ReviewerRow[], key: keyof ReviewerRow) =>
  reviewerRows.reduce((total, reviewer) => total + toCount(reviewer?.[key]), 0);

export interface StatsVisualsProps {
  stats?: Pick<ReviewerStats, 'reviewerRows'> | null;
  // The table rows the timelines are built from.
  rows?: PrEntry[];
  actorsMap?: ActorsMap;
}

export function StatsVisuals({ stats, rows = [], actorsMap = {} }: StatsVisualsProps) {
  const { getNormalizedStatsDateRange, aggregateReviewerCommentsTimeline, aggregateReviewerApprovalsTimeline, setStatsViewState } =
    useReviewStats();
  const setSortBy = (sortBy: StatsViewState['sortBy']) => setStatsViewState({ sortBy });
  const reviewerRows = asArray(stats?.reviewerRows);
  if (!reviewerRows.length) {
    return null;
  }

  const visibleTotals = [
    { label: 'Comments', value: sumReviewerMetric(reviewerRows, 'comments'), tone: 'comments' },
    { label: 'Reviews', value: sumReviewerMetric(reviewerRows, 'reviews'), tone: 'reviews' },
    { label: 'Approvals', value: sumReviewerMetric(reviewerRows, 'approvals'), tone: 'approvals' },
    { label: 'Useful comments', value: sumReviewerMetric(reviewerRows, 'usefulnessSignals'), tone: 'usefulness' },
    { label: 'Risky approvals', value: sumReviewerMetric(reviewerRows, 'riskyApprovals'), tone: 'risk' },
  ].filter((item) => item.value > 0);

  // Each "Top reviewers by…" list: the visible table rows, busiest first
  // by its own number (not the table's sort), at most 8.
  const topBy = (pick: (reviewer: ReviewerRow) => number) =>
    [...reviewerRows]
      .filter((reviewer) => pick(reviewer) > 0)
      .sort((a, b) => pick(b) - pick(a) || String(a.name || a.login).localeCompare(String(b.name || b.login)))
      .slice(0, 8);

  const topComments = topBy((reviewer) => toCount(reviewer?.comments)).map((reviewer) => {
    const threadComments = Math.min(toCount(reviewer.threadComments), toCount(reviewer.comments));
    return {
      label: reviewer.name,
      segments: [
        { label: 'In review threads', value: threadComments, tone: 'comments' },
        { label: 'Top-level', value: toCount(reviewer.comments) - threadComments, tone: 'reviews' },
      ],
      login: reviewer.login,
      detail: `${threadComments} in review threads | ${reviewer.prCount} PRs`,
    };
  });

  // Approvals split by risk, adding up to their approvals (high-risk ones
  // are also risky).
  const topApprovals = topBy((reviewer) => toCount(reviewer?.approvals)).map((reviewer) => {
    const approvals = toCount(reviewer.approvals);
    const highRisk = Math.min(toCount(reviewer.highRiskApprovals), approvals);
    const risky = Math.min(Math.max(toCount(reviewer.riskyApprovals), highRisk), approvals);
    return {
      label: reviewer.name,
      segments: [
        { label: 'Not risky', value: approvals - risky, tone: 'approvals' },
        { label: 'Risky', value: risky - highRisk, tone: 'risk' },
        { label: 'High-risk', value: highRisk, tone: 'risk' },
      ],
      login: reviewer.login,
      detail: `${risky} risky | ${highRisk} high-risk`,
    };
  });

  const topUsefulness = topBy((reviewer) => toCount(reviewer?.usefulnessSignals)).map((reviewer) => ({
    label: reviewer.name,
    value: toCount(reviewer.usefulnessSignals),
    tone: 'usefulness',
    login: reviewer.login,
    detail: `${formatShare(toCount(reviewer.usefulnessSignals), toCount(reviewer.comments))} of their ${toCount(reviewer.comments)} comments`,
  }));

  const range = getNormalizedStatsDateRange();
  const reviewerCommentsData = aggregateReviewerCommentsTimeline(rows, actorsMap, range);
  const reviewerCommentsDataSorted = {
    ...reviewerCommentsData,
    series: [...asArray(reviewerCommentsData?.series)].sort((a, b) => {
      const totalA = asArray(a?.points).reduce((sum, point) => sum + toCount(point?.value), 0);
      const totalB = asArray(b?.points).reduce((sum, point) => sum + toCount(point?.value), 0);
      if (totalB !== totalA) return totalB - totalA;
      return String(a?.actor || '').localeCompare(String(b?.actor || ''));
    }),
  };
  const reviewerApprovalsData = aggregateReviewerApprovalsTimeline(rows, actorsMap, range);

  const hasAnyContent =
    visibleTotals.length > 0 ||
    topComments.length > 0 ||
    topApprovals.length > 0 ||
    topUsefulness.length > 0 ||
    reviewerCommentsDataSorted.series.length > 0 ||
    reviewerApprovalsData.series.length > 0;
  if (!hasAnyContent) {
    return null;
  }

  return (
    <div className="stats-visuals">
      <GraphCard title="Visible metric totals" subtitle="Based on the reviewers currently shown in the table" items={visibleTotals} onHeaderClick={() => setSortBy('comments')} />
      <GraphCard title="Top reviewers by comments" subtitle="Comments on others' PRs, of the reviewers in the table" items={topComments} onHeaderClick={() => setSortBy('comments')} />
      <GraphCard title="Top reviewers by approvals" subtitle="Approvals, split by how risky they were" items={topApprovals} onHeaderClick={() => setSortBy('approvals')} />
      <GraphCard
        title="Top reviewers by useful comments"
        subtitle="Comments whose thread was resolved, or that the author committed within 2 days of"
        items={topUsefulness}
        onHeaderClick={() => setSortBy('usefulnessSignals')}
      />
      <ReviewResponseCard rows={rows} actorsMap={actorsMap} />
      <ReviewMatrixCard rows={rows} actorsMap={actorsMap} />
      <ReviewerActivityChart
        chartData={reviewerCommentsDataSorted}
        titleOverride="Comments and reviews over time per reviewer"
        subtitleOverride={`The ${reviewerCommentsDataSorted.series.length} busiest reviewers, by day, in the dates.`}
        countedText="Counts comments (in review threads and top-level) and reviews that aren't approvals, on other people's PRs. Bots are left out."
      />
      <ReviewerActivityChart
        chartData={reviewerApprovalsData}
        titleOverride="Approvals over time per reviewer"
        subtitleOverride={`The ${reviewerApprovalsData.series.length} reviewers with the most approvals, by day, in the dates.`}
        countedText="Counts approvals of other people's PRs. Bots are left out."
      />
    </div>
  );
}
