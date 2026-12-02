/**
 * ReviewResponseCard - Review stats' "Response time and queue": for each
 * reviewer, the PRs waiting on their review now (open the count for the
 * list), how long the longest has waited, and, in the dates, how long they
 * take to respond once asked and how many asks went unanswered
 * (buildReviewResponse). Each count opens its PRs below the row: waiting
 * (how long), answered (how fast, slowest first) or not answered. Honours
 * the picked reviewers. Response times need
 * when each review was asked for, which rows keep from their next refresh.
 *
 * @module components/ReviewResponseCard
 */

import { Fragment, useMemo, useState } from 'react';
import type { PrEntry } from '../types/pr-data.ts';
import type { ActorsMap } from '../helpers/pr-actor-identity.helpers.ts';
import { buildReviewResponse } from '../helpers/review-response.helpers.ts';
import { formatWait } from '../helpers/author-stats.helpers.ts';
import { useActorIdentity } from '../state/ActorIdentityContext';
import { useReviewStats } from '../state/ReviewStatsContext';
import { AuthorLink } from './AuthorLink';
import { AuthorPrLinkRow, authorPrRowKey } from './AuthorPrLinkRow';
import { Button } from './ui/Button';

export const REVIEW_RESPONSE_ROWS = 15;

// What a row's open list shows: the PRs waiting on them, their answered
// asks (slowest first) or the asks they didn't answer.
type Part = 'queue' | 'answered' | 'notAnswered';
const PART_WORDS: Record<Part, string> = { queue: 'Waiting on', answered: 'Answered by', notAnswered: 'Not answered by' };

// "Oct 3, 2026".
const formatAsked = (iso: string) => {
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? new Date(ms).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '';
};

export function ReviewResponseCard({ rows, actorsMap = {}, now = Date.now() }: { rows: PrEntry[]; actorsMap?: ActorsMap; now?: number }) {
  const { normalizeActorLogin, getPreferredActorKey, resolveActorDisplayName, loginOfActorKey } = useActorIdentity();
  const { getNormalizedStatsDateRange, statsViewState } = useReviewStats();
  const [openKey, setOpenKey] = useState('');
  const [showAll, setShowAll] = useState(false);
  const range = getNormalizedStatsDateRange();
  const picked = useMemo(() => new Set((statsViewState?.reviewers || []).map(String).filter(Boolean)), [statsViewState?.reviewers]);

  const summary = useMemo(
    () =>
      buildReviewResponse(rows, {
        normalizeActorLogin,
        getPreferredActorKey,
        start: range.start,
        end: range.end,
        isIncludedReviewer: (key) => picked.size === 0 || picked.has(key),
      }),
    [rows, normalizeActorLogin, getPreferredActorKey, range.start, range.end, picked],
  );

  if (summary.reviewers.length === 0) return null;

  const nameOf = (key: string) => resolveActorDisplayName(key, actorsMap) || loginOfActorKey(key);
  const waitOf = (since: string) => (since && Number.isFinite(Date.parse(since)) ? formatWait(Math.max(0, now - Date.parse(since))) : '');
  const shown = showAll ? summary.reviewers : summary.reviewers.slice(0, REVIEW_RESPONSE_ROWS);
  const waiting = summary.reviewers.reduce((sum, reviewer) => sum + reviewer.queue.length, 0);

  return (
    <section className="stats-graph-card stats-graph-card-fullwidth review-response" aria-label="Response time and queue">
      <h3 className="stats-graph-title">Response time and queue</h3>
      <p className="stats-graph-subtitle">
        {waiting === 1 ? '1 review request is' : `${waiting} review requests are`} waiting now, on open PRs. Time to respond: from
        when they were asked for a review to their first review or comment after it, for asks in the dates.
        {!summary.hasRequestTimes && (
          <>
            {' '}
            Response times show as PRs are refreshed (rows keep when each review was asked for from then). To fill them in now, start
            Tools › Backfill with &quot;Also fill in review request times&quot;.
          </>
        )}
      </p>
      <div className="review-matrix-scroll">
        <table className="review-response-table">
          <thead>
            <tr>
              <th scope="col">Reviewer</th>
              <th scope="col">Waiting on them</th>
              <th scope="col">Longest wait</th>
              <th scope="col">Median time to respond</th>
              <th scope="col">Answered</th>
              <th scope="col">Not answered</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((reviewer) => {
              const name = nameOf(reviewer.key);
              const openPart = openKey.startsWith(`${reviewer.key}\n`) ? (openKey.slice(reviewer.key.length + 1) as Part) : null;
              // A count that opens its PRs below the row (0: plain).
              const cell = (part: Part, count: number, words: string) =>
                count > 0 ? (
                  <button
                    type="button"
                    className="stats-cell-button"
                    aria-expanded={openPart === part}
                    aria-label={`${words} ${name}: ${count} PR${count === 1 ? '' : 's'}. ${openPart === part ? 'Hide' : 'Show'} them`}
                    onClick={() => setOpenKey(openPart === part ? '' : `${reviewer.key}\n${part}`)}
                  >
                    {count}
                  </button>
                ) : (
                  <span className="stats-cell-plain">0</span>
                );
              const list =
                openPart === 'queue'
                  ? reviewer.queue.map((item) => ({ entry: item.entry, detail: item.since ? `waiting ${waitOf(item.since)}` : '' }))
                  : openPart === 'answered'
                    ? reviewer.responses.map((item) => ({ entry: item.entry, detail: `responded in ${formatWait(item.ms ?? 0)}` }))
                    : openPart === 'notAnswered'
                      ? reviewer.unanswered.map((item) => ({ entry: item.entry, detail: `asked ${formatAsked(item.askedAt)}` }))
                      : [];
              return (
                <Fragment key={reviewer.key}>
                  <tr>
                    <th scope="row">
                      <AuthorLink login={reviewer.key} fallbackName={name} className="review-matrix-person">
                        {name}
                      </AuthorLink>
                    </th>
                    <td>{cell('queue', reviewer.queue.length, 'Waiting on')}</td>
                    <td>{reviewer.queue.length ? waitOf(reviewer.queue[0]?.since ?? '') : ''}</td>
                    <td>{reviewer.medianMs === null ? '' : formatWait(reviewer.medianMs)}</td>
                    <td>{reviewer.asked ? cell('answered', reviewer.answered, 'Answered by') : ''}</td>
                    <td>{reviewer.asked ? cell('notAnswered', reviewer.notAnswered, 'Not answered by') : ''}</td>
                  </tr>
                  {openPart && list.length > 0 && (
                    <tr className="review-response-queue">
                      <td colSpan={6}>
                        <ul className="author-stats-source-list" aria-label={`${PART_WORDS[openPart]} ${name}`}>
                          {list.map(({ entry, detail }, index) => (
                            <AuthorPrLinkRow key={`${authorPrRowKey(entry)}-${index}`} entry={entry} detail={detail} />
                          ))}
                        </ul>
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
      {summary.reviewers.length > REVIEW_RESPONSE_ROWS && (
        <Button onClick={() => setShowAll((value) => !value)}>{showAll ? 'Show fewer' : `Show all ${summary.reviewers.length}`}</Button>
      )}
    </section>
  );
}
