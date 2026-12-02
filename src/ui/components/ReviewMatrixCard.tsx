/**
 * ReviewMatrixCard - Review stats' "Who reviews whom": a grid of
 * reviewers (rows) by PR authors (columns), each cell how many of the
 * author's PRs the reviewer reviewed or commented on (or their reviews, or
 * their comments: `Count`), shaded by how many. Uneven review load shows
 * as dark rows or columns; a pair that never reviews each other as an
 * empty cell. The busiest 15 of each, with each row's and column's totals.
 * Honours the dates and the picked reviewers, like the rest of the view.
 *
 * @module components/ReviewMatrixCard
 */

import { useMemo, useState } from 'react';
import type { PrEntry } from '../types/pr-data.ts';
import type { ActorsMap } from '../helpers/pr-actor-identity.helpers.ts';
import { buildReviewMatrix, reviewMatrixKey, type ReviewMatrixMeasure } from '../helpers/review-matrix.helpers.ts';
import { useActorIdentity } from '../state/ActorIdentityContext';
import { useReviewStats } from '../state/ReviewStatsContext';
import { Chip, ChipGroup } from './ui/Chip';
import { AuthorLink } from './AuthorLink';
import { AuthorPrLinkRow, authorPrRowKey } from './AuthorPrLinkRow';
import { Button } from './ui/Button';

const plural = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;
// "2 reviews, 1 comment".
const describeWork = (reviews: number, comments: number) =>
  [reviews ? plural(reviews, 'review') : '', comments ? plural(comments, 'comment') : ''].filter(Boolean).join(', ');

const MEASURES: Array<[ReviewMatrixMeasure, string, string]> = [
  ['prs', 'PRs', 'PRs they reviewed or commented on'],
  ['reviews', 'Reviews', 'reviews they submitted'],
  ['comments', 'Comments', 'comments they left'],
];

export function ReviewMatrixCard({ rows, actorsMap = {} }: { rows: PrEntry[]; actorsMap?: ActorsMap }) {
  const { normalizeActorLogin, getPreferredActorKey, resolveActorDisplayName, loginOfActorKey } = useActorIdentity();
  const { getNormalizedStatsDateRange, statsViewState } = useReviewStats();
  const [measure, setMeasure] = useState<ReviewMatrixMeasure>('prs');
  // The cell whose PRs show below the grid.
  const [openKey, setOpenKey] = useState('');
  const range = getNormalizedStatsDateRange();
  const picked = useMemo(() => new Set((statsViewState?.reviewers || []).map(String).filter(Boolean)), [statsViewState?.reviewers]);

  const matrix = useMemo(
    () =>
      buildReviewMatrix(rows, {
        normalizeActorLogin,
        getPreferredActorKey,
        start: range.start,
        end: range.end,
        isIncludedReviewer: (key) => picked.size === 0 || picked.has(key),
      }),
    [rows, normalizeActorLogin, getPreferredActorKey, range.start, range.end, picked],
  );

  if (matrix.reviewers.length === 0 || matrix.authors.length === 0) return null;

  const nameOf = (key: string) => resolveActorDisplayName(key, actorsMap) || loginOfActorKey(key);
  const words = MEASURES.find(([value]) => value === measure)?.[2] ?? '';
  const valueOf = (reviewer: string, author: string) => matrix.cells.get(reviewMatrixKey(reviewer, author))?.[measure] ?? 0;
  const openPrs = matrix.cellPrs.get(openKey) ?? [];
  const openPair = openKey ? (openKey.split('\n') as [string, string]) : null;
  const most = Math.max(1, ...matrix.reviewers.flatMap((reviewer) => matrix.authors.map((author) => valueOf(reviewer, author))));

  return (
    <section className="stats-graph-card stats-graph-card-fullwidth review-matrix" aria-label="Who reviews whom">
      <div className="review-matrix-heading">
        <h3 className="stats-graph-title">Who reviews whom</h3>
        <ChipGroup label="Count">
          {MEASURES.map(([value, label]) => (
            <Chip key={value} pressed={measure === value} onClick={() => setMeasure(value)}>
              {label}
            </Chip>
          ))}
        </ChipGroup>
      </div>
      <p className="stats-graph-subtitle">
        Each cell: what the reviewer (row) did on the PR author&apos;s (column) PRs, as {words}; darker for more. An empty
        cell is a reviewer who hasn&apos;t reviewed that author in the dates.
      </p>
      <div className="review-matrix-scroll">
        <table className="review-matrix-table" aria-label={`Who reviews whom: ${words}`}>
          <thead>
            <tr>
              <th scope="col" className="review-matrix-corner">
                <span>Reviewer</span>
                <span>PR author →</span>
              </th>
              {matrix.authors.map((author) => (
                <th key={author} scope="col" className="review-matrix-author">
                  <span title={nameOf(author)}>{nameOf(author)}</span>
                </th>
              ))}
              <th scope="col" className="review-matrix-total">Total</th>
            </tr>
          </thead>
          <tbody>
            {matrix.reviewers.map((reviewer) => (
              <tr key={reviewer}>
                <th scope="row">
                  <AuthorLink login={reviewer} fallbackName={nameOf(reviewer)} className="review-matrix-person">
                    {nameOf(reviewer)}
                  </AuthorLink>
                </th>
                {matrix.authors.map((author) => {
                  const value = valueOf(reviewer, author);
                  const self = reviewer === author;
                  const share = value / most;
                  return (
                    <td
                      key={author}
                      className="review-matrix-cell"
                      data-self={self ? 'true' : undefined}
                      data-empty={!self && value === 0 ? 'true' : undefined}
                      title={self ? `${nameOf(reviewer)}: their own PRs` : `${nameOf(reviewer)} on ${nameOf(author)}'s PRs: ${value} ${words}`}
                      style={
                        value > 0
                          ? {
                              backgroundColor: `color-mix(in srgb, var(--color-accent) ${Math.round(15 + share * 70)}%, transparent)`,
                              color: share > 0.6 ? 'var(--color-text-on-strong)' : undefined,
                            }
                          : undefined
                      }
                    >
                      {!self && value > 0 && (
                        <button
                          type="button"
                          className="review-matrix-cell-button"
                          aria-expanded={openKey === reviewMatrixKey(reviewer, author)}
                          aria-label={`${nameOf(reviewer)} on ${nameOf(author)}'s PRs: ${value}. Show the PRs`}
                          onClick={() => setOpenKey(openKey === reviewMatrixKey(reviewer, author) ? '' : reviewMatrixKey(reviewer, author))}
                        >
                          {value}
                        </button>
                      )}
                    </td>
                  );
                })}
                <td className="review-matrix-total">{matrix.reviewerTotals.get(reviewer)?.[measure] ?? 0}</td>
              </tr>
            ))}
            <tr className="review-matrix-totals">
              <th scope="row">Total</th>
              {matrix.authors.map((author) => (
                <td key={author} className="review-matrix-total">
                  {matrix.authorTotals.get(author)?.[measure] ?? 0}
                </td>
              ))}
              <td />
            </tr>
          </tbody>
        </table>
      </div>
      {openPrs.length > 0 && openPair && (
        <div className="review-matrix-panel" role="region" aria-label={`${nameOf(openPair[0])} on ${nameOf(openPair[1])}'s PRs`}>
          <div className="review-matrix-panel-heading">
            <h4>
              {nameOf(openPair[0])} on {nameOf(openPair[1])}&apos;s PRs
            </h4>
            <Button icon="close" onClick={() => setOpenKey('')}>
              Close
            </Button>
          </div>
          <ul className="author-stats-source-list">
            {openPrs.map(({ entry, reviews, comments }) => (
              <AuthorPrLinkRow key={authorPrRowKey(entry)} entry={entry} detail={describeWork(reviews, comments)} />
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
