/**
 * ReviewerCellPanel - what one cell of the Review stats table is made of,
 * opened by clicking the cell (in place of the old Sources column's long
 * list): the PRs behind the number, each with its share of it and View in
 * table. A comment cell also shows the comments themselves (fetched with
 * the PRs' detail), each with its thread for context; a reviews or
 * approvals cell shows each review with its state and text.
 *
 * @module components/ReviewerCellPanel
 */

import { useMemo } from 'react';
import type { PrEntry, PrReview } from '../types/pr-data.ts';
import type { ReviewerRow, StatsSource } from '../helpers/pr-review-stats-aggregation.helpers.ts';
import { collectPersonComments, type PersonComment, type PersonCommentKind } from '../helpers/person-comments.helpers.ts';
import { buildPrEntryKey } from '../helpers/pr-entry-keys.helpers.ts';
import { createPrFormattingHelpers } from '../helpers/pr-formatting.helpers.ts';
import { REVIEW_STATS_COLUMN_CATALOG } from '../helpers/review-stats-columns.helpers.ts';
import { AuthorPrLinkRow, authorPrRowKey } from './AuthorPrLinkRow';
import { PersonCommentList } from './PersonCommentList';
import { Button } from './ui/Button';
import { usePrData } from '../state/PrDataContext';
import { useReviewStats } from '../state/ReviewStatsContext';
import { useActorIdentity } from '../state/ActorIdentityContext';
import { usePrDetails } from '../state/usePrDetails';
import { usePrInsightsDisplay } from '../state/PrInsightsDisplayContext';

const { formatIsoDatetime } = createPrFormattingHelpers();

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const countOf = (item: StatsSource, field = 'count') => Number(item?.[field] ?? 0) || 0;

interface CellKind {
  // The PRs behind the number, each with its part of it.
  sources: (reviewer: ReviewerRow) => Array<{ item: StatsSource; count: number }>;
  unit: string;
  // Which of their comments make up the number (for a comment cell).
  comments?: { kinds?: PersonCommentKind[]; keep?: (comment: PersonComment) => boolean };
  // Which of their reviews make up the number (for a reviews cell).
  reviews?: (review: PrReview) => boolean;
  // The approvals' times (for a risk cell).
  approvedAt?: boolean;
}

const each = (items: StatsSource[] | undefined, field = 'count') =>
  (items || []).map((item) => ({ item, count: countOf(item, field) })).filter(({ count }) => count > 0);
const once = (items: StatsSource[] | undefined) => (items || []).map((item) => ({ item, count: 1 }));

// Every PR they commented on or reviewed, once each.
const prsTouched = (reviewer: ReviewerRow) => {
  const seen = new Map<string, StatsSource>();
  [...reviewer.sources.comments, ...reviewer.sources.reviews, ...reviewer.sources.approvals].forEach((item) => {
    const key = buildPrEntryKey(item.repo, item.prNumber);
    if (!seen.has(key)) seen.set(key, item);
  });
  return [...seen.values()].map((item) => ({ item, count: 1 }));
};

const isApproval = (review: PrReview) => String(review?.state || '').toUpperCase() === 'APPROVED';

export const REVIEWER_CELL_KINDS: Record<string, CellKind> = {
  comments: { sources: (r) => each(r.sources.comments), unit: 'comment', comments: {} },
  threadComments: { sources: (r) => each(r.sources.comments, 'threadCount'), unit: 'thread comment', comments: { kinds: ['thread'] } },
  resolvedThreadComments: {
    sources: (r) => each(r.sources.resolvedThreadComments),
    unit: 'resolved thread comment',
    comments: { kinds: ['thread'], keep: (comment) => comment.resolved },
  },
  commentsFollowedByAuthorCommit: {
    sources: (r) => each(r.sources.commentsFollowedByAuthorCommit),
    unit: 'comment followed by an author commit',
    comments: { keep: (comment) => comment.followedByAuthorCommit },
  },
  usefulnessSignals: {
    sources: (r) => each(r.sources.usefulnessSignals),
    unit: 'useful comment',
    comments: { keep: (comment) => comment.resolved || comment.followedByAuthorCommit },
  },
  reviews: { sources: (r) => each(r.sources.reviews), unit: 'review', reviews: () => true },
  approvals: { sources: (r) => each(r.sources.reviews, 'approvals'), unit: 'approval', reviews: isApproval },
  riskyApprovals: { sources: (r) => once(r.sources.riskyApprovals), unit: 'risky approval', approvedAt: true },
  highRiskApprovals: { sources: (r) => once(r.sources.highRiskApprovals), unit: 'high-risk approval', approvedAt: true },
  prCount: { sources: prsTouched, unit: 'PR' },
};

const REVIEW_STATE_LABEL: Record<string, string> = {
  APPROVED: 'Approved',
  CHANGES_REQUESTED: 'Changes requested',
  COMMENTED: 'Commented',
  DISMISSED: 'Dismissed',
};

function ReviewList({ reviews }: { reviews: PrReview[] }) {
  const { renderMarkdownAsHtml } = usePrInsightsDisplay();
  return (
    <ul className="person-comment-items">
      {reviews.map((review, index) => (
        <li key={review.id || index} className="person-comment">
          <p className="person-comment-meta">
            <span className="person-comment-badge" data-tone={isApproval(review) ? 'resolved' : undefined}>
              {REVIEW_STATE_LABEL[String(review.state || '').toUpperCase()] ?? String(review.state || 'Review')}
            </span>
            {review.submittedAt && <span> {formatIsoDatetime(review.submittedAt)}</span>}
            {review.url && (
              <a href={review.url} target="_blank" rel="noopener noreferrer" className="person-comment-link">
                On GitHub
              </a>
            )}
          </p>
          {String(review.body || '').trim() && (
            <div className="person-comment-body pr-markdown" dangerouslySetInnerHTML={{ __html: renderMarkdownAsHtml(String(review.body)) }} />
          )}
        </li>
      ))}
    </ul>
  );
}

export function ReviewerCellPanel({ reviewer, cellKey, onClose }: { reviewer: ReviewerRow; cellKey: string; onClose: () => void }) {
  const { payload } = usePrData();
  const { getNormalizedStatsDateRange } = useReviewStats();
  const { normalizeActorLogin, getPreferredActorKey } = useActorIdentity();
  const kind = REVIEWER_CELL_KINDS[cellKey];
  const label = REVIEW_STATS_COLUMN_CATALOG.find((column) => column.key === cellKey)?.label ?? cellKey;
  const name = String(reviewer.name || reviewer.login);
  const value = Number(reviewer[cellKey as keyof ReviewerRow] ?? 0) || 0;

  const sources = useMemo(() => (kind ? kind.sources(reviewer) : []), [kind, reviewer]);
  const keys = useMemo(() => sources.map(({ item }) => buildPrEntryKey(item.repo, item.prNumber)), [sources]);
  const details = usePrDetails(keys, Boolean(kind?.comments));
  const range = getNormalizedStatsDateRange();

  const comments = useMemo(() => {
    if (!kind?.comments) return [];
    const { kinds, keep } = kind.comments;
    return collectPersonComments(details.loaded, reviewer.login, normalizeActorLogin, {
      start: range.start,
      end: range.end,
      othersPrsOnly: true,
      kinds,
      getPreferredActorKey,
    }).filter((comment) => !keep || keep(comment));
  }, [kind, details.loaded, reviewer.login, normalizeActorLogin, getPreferredActorKey, range.start, range.end]);

  if (!kind) return null;

  const entryOf = (item: StatsSource): PrEntry =>
    (payload?.byPrNumber?.[buildPrEntryKey(item.repo, item.prNumber)] as PrEntry | undefined) ?? {
      repo: item.repo,
      prNumber: item.prNumber,
      data: { number: item.prNumber, title: item.prTitle, url: item.prUrl },
    };
  const reviewsOn = (entry: PrEntry) =>
    (entry.data?.reviews || []).filter((review) => {
      if (normalizeActorLogin(review?.authorLogin) !== reviewer.login) return false;
      const at = String(review?.submittedAt || '');
      if (range.start && !(at >= range.start)) return false;
      if (range.end && !(at <= range.end)) return false;
      return kind.reviews ? kind.reviews(review) : true;
    });

  const heading = `${label}: ${name}`;
  const summary = `${plural(value, kind.unit)}${kind.unit === 'PR' ? '' : ` on ${plural(sources.length, 'PR')}`}`;

  return (
    <section className="stats-cell-panel" aria-label={heading}>
      <div className="stats-cell-panel-heading">
        <h3>{heading}</h3>
        <span className="stats-cell-panel-summary">{summary}</span>
        <Button icon="close" onClick={onClose}>
          Close
        </Button>
      </div>
      {kind.comments ? (
        details.failed ? (
          <p className="stats-cell-panel-note">
            Couldn&apos;t load the comments.{' '}
            <button type="button" className="ui-link-button" onClick={details.retry}>
              Try again
            </button>
          </p>
        ) : details.loading ? (
          <p className="stats-cell-panel-note" role="status">
            Loading the comments...
          </p>
        ) : comments.length === 0 ? (
          <p className="stats-cell-panel-note">No comment text stored for these PRs.</p>
        ) : (
          <PersonCommentList comments={comments} label={`${name}'s comments`} />
        )
      ) : (
        <ul className="person-comment-groups" aria-label={`PRs behind ${label}`}>
          {sources.map(({ item, count }) => {
            const entry = entryOf(item);
            const reviews = kind.reviews ? reviewsOn(entry) : [];
            const approvedAt = kind.approvedAt && item.approvedAt ? `approved ${formatIsoDatetime(String(item.approvedAt))}` : '';
            return (
              <li key={`${authorPrRowKey(entry)}:${String(item.approvedAt || '')}`} className="person-comment-group">
                <ul className="author-stats-source-list person-comment-pr">
                  <AuthorPrLinkRow entry={entry} detail={approvedAt || (kind.unit === 'PR' ? '' : plural(count, kind.unit))} />
                </ul>
                {reviews.length > 0 && <ReviewList reviews={reviews} />}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
