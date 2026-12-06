/** @jest-environment jsdom */

import {
  isReviewStatsColumnShown,
  normalizeReviewStatsColumnChoices,
  reviewStatsCsvRows,
  readStoredReviewStatsColumnChoices,
  REVIEW_STATS_COLUMN_CATALOG,
  REVIEW_STATS_COLUMNS_STORAGE_KEY,
  storeReviewStatsColumnChoices,
  withReviewStatsColumnShown,
} from './review-stats-columns.helpers';

describe('review-stats-columns.helpers', () => {
  test('the least used columns start hidden: Thread comments and Resolved thread comments', () => {
    expect(REVIEW_STATS_COLUMN_CATALOG.filter((entry) => !entry.defaultShown).map((entry) => entry.label)).toEqual([
      'Thread comments',
      'Resolved thread comments',
    ]);
    expect(isReviewStatsColumnShown({}, 'comments')).toBe(true);
    expect(isReviewStatsColumnShown({}, 'resolvedThreadComments')).toBe(false);
    expect(isReviewStatsColumnShown({ resolvedThreadComments: true, comments: false }, 'resolvedThreadComments')).toBe(true);
    expect(isReviewStatsColumnShown({ resolvedThreadComments: true, comments: false }, 'comments')).toBe(false);
  });

  test('normalizing keeps known columns, booleans only, and only what differs from the defaults', () => {
    expect(
      normalizeReviewStatsColumnChoices({ resolvedThreadComments: true, comments: true, prCount: false, reviewer: false, sources: true, reviews: 'no' }),
    ).toEqual({ resolvedThreadComments: true, prCount: false });
    for (const value of [null, undefined, 'x', 3, ['sources']]) {
      expect(normalizeReviewStatsColumnChoices(value)).toEqual({});
    }
  });

  test('a choice back to the default drops out', () => {
    const shown = withReviewStatsColumnShown({}, 'threadComments', true);
    expect(shown).toEqual({ threadComments: true });
    expect(withReviewStatsColumnShown(shown, 'threadComments', false)).toEqual({});
  });

  test('the browser copy round-trips; missing or malformed is no copy', () => {
    window.localStorage.clear();
    expect(readStoredReviewStatsColumnChoices()).toBeNull();
    storeReviewStatsColumnChoices({ threadComments: true });
    expect(readStoredReviewStatsColumnChoices()).toEqual({ threadComments: true });
    window.localStorage.setItem(REVIEW_STATS_COLUMNS_STORAGE_KEY, '{not json');
    expect(readStoredReviewStatsColumnChoices()).toBeNull();
  });
});

describe('reviewStatsCsvRows', () => {
  test('the reviewers in their order, with name and login, then the columns shown in the table order', () => {
    const rows = [
      { login: 'frank', name: 'Frank Ng', comments: 31, approvals: 17, prCount: 24 },
      { login: 'bob', name: '', comments: 0, approvals: undefined, prCount: 3 },
    ];
    expect(reviewStatsCsvRows(rows, ['prCount', 'comments', 'approvals'])).toEqual([
      ['Reviewer', 'Login', 'Comments', 'Approvals', 'PRs touched'],
      ['Frank Ng', 'frank', 31, 17, 24],
      ['bob', 'bob', 0, 0, 3],
    ]);
    // A person's id written as their login.
    expect(reviewStatsCsvRows([{ login: 'actor:frank', name: 'Frank' }], [], (key) => key.replace('actor:', ''))[1]).toEqual(['Frank', 'frank']);
    // No name: the login, not the id.
    expect(reviewStatsCsvRows([{ login: 'actor:frank', name: '' }], [], (key) => key.replace('actor:', ''))[1]).toEqual(['frank', 'frank']);
  });
});
