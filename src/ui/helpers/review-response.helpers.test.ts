import { buildReviewResponse, STALE_REVIEW_REQUEST_DAYS } from './review-response.helpers';
import type { PrEntry } from '../types/pr-data.ts';

const key = (login: unknown) => String(login || '').trim().toLowerCase();
const deps = { normalizeActorLogin: key, getPreferredActorKey: key };
const pr = (number: number, section: PrEntry['section'], data: Record<string, unknown>): PrEntry => ({
  repo: 'acme/web',
  prNumber: String(number),
  section,
  data: { number: String(number), authorLogin: 'ana', createdAt: '2026-07-01T00:00:00Z', ...data },
});
const HOUR = 60 * 60 * 1000;

const rows = [
  // Bo answers in 2h with a review; asked again later, answers in 1h with a comment.
  pr(1, 'merged', {
    reviewRequestTimes: [
      { login: 'bo', requestedAt: '2026-07-01T08:00:00Z' },
      { login: 'bo', requestedAt: '2026-07-01T09:00:00Z' },
      { login: 'bo', requestedAt: '2026-07-03T08:00:00Z' },
      { login: 'cy', requestedAt: '2026-07-01T08:00:00Z' },
      { login: 'ana', requestedAt: '2026-07-01T08:00:00Z' },
      { login: 'copilot', requestedAt: '2026-07-01T08:00:00Z' },
    ],
    reviews: [{ authorLogin: 'bo', submittedAt: '2026-07-01T10:00:00Z', state: 'COMMENTED' }],
    commentEvents: [{ actor: 'bo', channel: 'thread', occurredAt: '2026-07-03T09:00:00Z' }],
  }),
  // Open and still requests Cy (asked) and Dee (never asked in the kept times).
  pr(2, 'open', {
    readyForReviewAt: '2026-07-04T00:00:00Z',
    requestedReviewers: [{ login: 'cy' }, { login: 'dee' }, { login: 'ana' }],
    reviewRequestTimes: [{ login: 'cy', requestedAt: '2026-07-05T00:00:00Z' }],
  }),
  // A draft's requests aren't waiting on anyone.
  pr(3, 'draft', { requestedReviewers: [{ login: 'cy' }] }),
];

describe('buildReviewResponse', () => {
  test('time to respond from the first ask, the asks never answered, and the queue now', () => {
    const { reviewers, hasRequestTimes } = buildReviewResponse(rows, deps);
    expect(hasRequestTimes).toBe(true);
    expect(reviewers.map((reviewer) => reviewer.key)).toEqual(['cy', 'dee', 'bo']);
    const bo = reviewers.find((reviewer) => reviewer.key === 'bo');
    expect(bo).toMatchObject({ asked: 2, answered: 2, notAnswered: 0, responseMs: [2 * HOUR, HOUR], medianMs: 1.5 * HOUR, queue: [] });
    const cy = reviewers.find((reviewer) => reviewer.key === 'cy');
    // Asked on #1 (merged, never answered) and on #2 (still waiting).
    expect(cy).toMatchObject({ asked: 2, answered: 0, notAnswered: 1, medianMs: null });
    expect(cy?.unanswered.map((item) => [item.entry.prNumber, item.askedAt])).toEqual([['1', '2026-07-01T08:00:00Z']]);
    // Slowest first.
    expect(bo?.responses.map((item) => item.ms)).toEqual([2 * HOUR, HOUR]);
    expect(cy?.queue.map((item) => [item.entry.prNumber, item.since])).toEqual([['2', '2026-07-05T00:00:00Z']]);
    const dee = reviewers.find((reviewer) => reviewer.key === 'dee');
    expect(dee?.queue.map((item) => item.since)).toEqual(['2026-07-04T00:00:00Z']);
  });

  test('only asks in the dates and the picked reviewers; the queue whatever the dates', () => {
    const later = buildReviewResponse(rows, { ...deps, start: '2026-07-02T00:00:00Z' });
    expect(later.reviewers.find((reviewer) => reviewer.key === 'bo')).toMatchObject({ asked: 1, responseMs: [HOUR] });
    expect(later.reviewers.find((reviewer) => reviewer.key === 'dee')?.queue).toHaveLength(1);
    const picked = buildReviewResponse(rows, { ...deps, isIncludedReviewer: (reviewer) => reviewer === 'bo' });
    expect(picked.reviewers.map((reviewer) => reviewer.key)).toEqual(['bo']);
  });

  test('rows without request times still give the queue', () => {
    const { reviewers, hasRequestTimes } = buildReviewResponse([pr(4, 'open', { requestedReviewers: [{ login: 'bo' }] })], deps);
    expect(hasRequestTimes).toBe(false);
    expect(reviewers).toEqual([expect.objectContaining({ key: 'bo', asked: 0, queue: [expect.objectContaining({ since: '2026-07-01T00:00:00Z' })] })]);
  });

  test('requests waiting over 30 days are stale: counted apart, and left out of the longest wait', () => {
    const now = Date.parse('2026-12-05T12:00:00Z');
    const day = 24 * HOUR;
    const { reviewers } = buildReviewResponse(
      [
        pr(5, 'open', { requestedReviewers: [{ login: 'bo' }], readyForReviewAt: new Date(now - 3 * day).toISOString() }),
        pr(6, 'open', { requestedReviewers: [{ login: 'bo' }], readyForReviewAt: new Date(now - (STALE_REVIEW_REQUEST_DAYS + 5) * day).toISOString() }),
      ],
      { ...deps, now },
    );
    const bo = reviewers[0];
    expect(bo).toMatchObject({ key: 'bo', staleCount: 1, longestFreshMs: 3 * day });
    expect(bo?.queue.map((item) => [item.entry.prNumber, item.stale])).toEqual([
      ['6', true],
      ['5', false],
    ]);
  });

  test('teams asked for a review get a queue row; not while reviewers are picked', () => {
    const now = Date.parse('2026-07-10T00:00:00Z');
    const teamRows = [pr(7, 'open', { requestedTeams: [{ slug: 'core', name: 'Core' }], readyForReviewAt: '2026-07-09T00:00:00Z' })];
    const { teams } = buildReviewResponse(teamRows, { ...deps, now });
    expect(teams).toEqual([expect.objectContaining({ key: 'team:core', team: { name: 'Core' }, staleCount: 0, longestFreshMs: 24 * HOUR })]);
    expect(buildReviewResponse(teamRows, { ...deps, now, includeTeams: false }).teams).toEqual([]);
  });

  test('with weekends left out, a request on Friday answered on Monday took the weekdays only', () => {
    // Fri Jul 3 2026 17:00 to Mon Jul 6 09:00, local time.
    const asked = new Date(2026, 6, 3, 17).toISOString();
    const answered = new Date(2026, 6, 6, 9).toISOString();
    const row = pr(8, 'merged', {
      reviewRequestTimes: [{ login: 'bo', requestedAt: asked }],
      reviews: [{ authorLogin: 'bo', submittedAt: answered, state: 'APPROVED' }],
    });
    expect(buildReviewResponse([row], deps).reviewers[0]?.responseMs).toEqual([64 * HOUR]);
    expect(buildReviewResponse([row], { ...deps, skipWeekends: true }).reviewers[0]?.responseMs).toEqual([16 * HOUR]);
  });

  test('a request waiting since an unknown time is neither stale nor the longest wait', () => {
    const now = Date.parse('2026-12-05T12:00:00Z');
    const { reviewers } = buildReviewResponse([pr(9, 'open', { createdAt: '', requestedReviewers: [{ login: 'bo' }] })], { ...deps, now });
    expect(reviewers[0]).toMatchObject({ staleCount: 0, longestFreshMs: null });
    expect(reviewers[0]?.queue).toEqual([expect.objectContaining({ since: '', stale: false })]);
  });
});
