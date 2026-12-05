import { AUTHOR_COMPARE_MONTHS, buildAuthorComparison, topAuthorsByPrs } from './author-compare.helpers';

const key = (login: unknown) => String(login || '').trim().toLowerCase();
const pr = (number: number, data: Record<string, unknown>) => ({
  prNumber: String(number),
  repo: 'acme/web',
  data: { number: String(number), createdAt: '2026-07-01T12:00:00Z', ...data },
});

const rows = [
  pr(1, { authorLogin: 'ana', mergedAt: '2026-07-03T12:00:00Z', additions: '10', deletions: '5' }),
  pr(2, { authorLogin: 'ana', mergedAt: '2026-08-15T12:00:00Z', additions: 100, deletions: 0 }),
  pr(3, { authorLogin: 'ana', additions: '1' }),
  pr(4, { authorLogin: 'bo', createdAt: '2026-06-10T12:00:00Z', mergedAt: '2026-06-12T12:00:00Z', additions: '7', deletions: '3' }),
  pr(5, { authorLogin: 'cy', createdAt: '2026-08-01T12:00:00Z' }),
];

describe('topAuthorsByPrs', () => {
  test('most PRs opened first, ties by key, at most the limit, in the range', () => {
    expect(topAuthorsByPrs(rows, key)).toEqual(['ana', 'bo', 'cy']);
    expect(topAuthorsByPrs(rows, key, { limit: 2 })).toEqual(['ana', 'bo']);
    expect(topAuthorsByPrs(rows, key, { since: Date.parse('2026-06-30T00:00:00Z') })).toEqual(['ana', 'cy']);
  });
});

describe('buildAuthorComparison', () => {
  test("each author's stats, PRs merged and lines changed, in the order picked", () => {
    const { rows: compared } = buildAuthorComparison(rows, ['bo', 'ana'], key);
    expect(compared.map((row) => [row.key, row.stats.prs, row.merged, row.linesAdded, row.linesDeleted])).toEqual([
      ['bo', 1, 1, 7, 3],
      ['ana', 3, 2, 111, 5],
    ]);
    // The same numbers as each author's own stats.
    expect(compared[1]!.stats.size).toBe(15);
  });

  test('by month: every month from the first PR to the last, PRs merged and lines changed in each', () => {
    const comparison = buildAuthorComparison(rows, ['ana', 'bo'], key);
    expect(comparison.months).toEqual(['2026-06', '2026-07', '2026-08']);
    expect(comparison.mergedByMonth).toEqual({ ana: [0, 1, 1], bo: [1, 0, 0] });
    expect(comparison.linesByMonth).toEqual({ ana: [0, 15, 100], bo: [10, 0, 0] });
  });

  test('with a start, only PRs opened since then; at most the last 24 months', () => {
    const since = Date.parse('2026-06-30T00:00:00Z');
    const comparison = buildAuthorComparison(rows, ['ana', 'bo'], key, { since });
    expect(comparison.rows.map((row) => row.merged)).toEqual([2, 0]);
    expect(comparison.months).toEqual(['2026-07', '2026-08']);

    const long = [pr(1, { authorLogin: 'ana', createdAt: '2020-01-01T12:00:00Z', mergedAt: '2026-08-01T12:00:00Z' })];
    expect(buildAuthorComparison(long, ['ana'], key).months).toHaveLength(AUTHOR_COMPARE_MONTHS);
  });

  test('no one picked: nothing', () => {
    expect(buildAuthorComparison(rows, [], key)).toMatchObject({ rows: [], months: [], mergedByMonth: {}, linesByMonth: {} });
  });

  test("the team's PRs opened, merged and lines changed per author: everyone's, not only those picked, bots left out", () => {
    const withBot = [...rows, pr(6, { authorLogin: 'dependabot[bot]', mergedAt: '2026-07-02T12:00:00Z', additions: 500 })];
    // 5 PRs (3 merged, 126 lines) over ana, bo and cy.
    expect(buildAuthorComparison(withBot, ['ana'], key).teamPerAuthor).toEqual({ authors: 3, prs: 5 / 3, merged: 1, lines: 42 });
    // In a range: ana's 3 and cy's 1.
    expect(buildAuthorComparison(rows, ['ana'], key, { since: Date.parse('2026-06-30T00:00:00Z') }).teamPerAuthor).toEqual({
      authors: 2,
      prs: 2,
      merged: 1,
      lines: 58,
    });
  });
});
