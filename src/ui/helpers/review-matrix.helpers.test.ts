import { buildReviewMatrix, reviewMatrixKey } from './review-matrix.helpers';

const key = (login: unknown) => String(login || '').trim().toLowerCase();
const deps = { normalizeActorLogin: key, getPreferredActorKey: key };
const pr = (number: number, authorLogin: string, data: Record<string, unknown>) => ({
  repo: 'acme/web',
  prNumber: String(number),
  data: { number: String(number), authorLogin, ...data },
});
const rows = [
  pr(1, 'ana', {
    reviews: [
      { authorLogin: 'bo', submittedAt: '2026-07-01T10:00:00Z', state: 'COMMENTED' },
      { authorLogin: 'bo', submittedAt: '2026-07-02T10:00:00Z', state: 'APPROVED' },
      { authorLogin: 'ana', submittedAt: '2026-07-02T11:00:00Z', state: 'COMMENTED' },
      { authorLogin: 'copilot-pull-request-reviewer', submittedAt: '2026-07-01T09:00:00Z', state: 'COMMENTED' },
    ],
    commentEvents: [
      { actor: 'bo', channel: 'thread', occurredAt: '2026-07-01T10:00:00Z' },
      { actor: 'cy', channel: 'top-level', occurredAt: '2026-08-01T10:00:00Z' },
      { actor: 'cy', channel: 'review', occurredAt: '2026-08-01T10:00:00Z' },
    ],
  }),
  pr(2, 'ana', { reviews: [{ authorLogin: 'bo', submittedAt: '2026-07-05T10:00:00Z', state: 'APPROVED' }] }),
  pr(3, 'bo', { reviews: [{ authorLogin: 'ana', submittedAt: '2026-07-05T10:00:00Z', state: 'APPROVED' }] }),
];

describe('buildReviewMatrix', () => {
  test("each reviewer's PRs, reviews and comments on each author's PRs; their own and bots' left out", () => {
    const matrix = buildReviewMatrix(rows, deps);
    expect(matrix.cells.get(reviewMatrixKey('bo', 'ana'))).toEqual({ prs: 2, reviews: 3, comments: 1 });
    expect(matrix.cells.get(reviewMatrixKey('cy', 'ana'))).toEqual({ prs: 1, reviews: 0, comments: 1 });
    expect(matrix.cells.get(reviewMatrixKey('ana', 'bo'))).toEqual({ prs: 1, reviews: 1, comments: 0 });
    expect(matrix.cells.has(reviewMatrixKey('ana', 'ana'))).toBe(false);
    expect(matrix.reviewers).toEqual(['bo', 'ana', 'cy']);
    expect(matrix.authors).toEqual(['ana', 'bo']);
    expect(matrix.authorTotals.get('ana')).toEqual({ prs: 3, reviews: 3, comments: 2 });
    expect(matrix.cellPrs.get(reviewMatrixKey('bo', 'ana'))?.map(({ entry, reviews, comments }) => [entry.prNumber, reviews, comments])).toEqual([
      ['1', 2, 1],
      ['2', 1, 0],
    ]);
  });

  test('only what falls in the dates, and only the picked reviewers', () => {
    const inJuly = buildReviewMatrix(rows, { ...deps, start: '2026-07-01T00:00:00Z', end: '2026-07-31T23:59:59Z' });
    expect(inJuly.reviewers).toEqual(['bo', 'ana']);
    const picked = buildReviewMatrix(rows, { ...deps, isIncludedReviewer: (reviewer) => reviewer === 'cy' });
    expect(picked.reviewers).toEqual(['cy']);
    expect(picked.authors).toEqual(['ana']);
  });

  test('at most the limit of each', () => {
    expect(buildReviewMatrix(rows, { ...deps, limit: 1 }).reviewers).toEqual(['bo']);
  });
});
