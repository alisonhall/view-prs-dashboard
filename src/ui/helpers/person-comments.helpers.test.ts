import { collectPersonComments } from './person-comments.helpers.ts';
import type { PrEntry } from '../types/pr-data.ts';

const lower = (value: unknown) => String(value || '').trim().toLowerCase();

const entry = (number: string, author: string, extra: Record<string, unknown> = {}): PrEntry => ({
  repo: 'acme/api',
  prNumber: number,
  data: { number, authorLogin: author, ...extra },
});

describe('collectPersonComments', () => {
  const pr = entry('1', 'bob', {
    commentEvents: [
      { sourceId: 'c1', threadId: 't1', actor: 'Alex', channel: 'thread', occurredAt: '2026-07-01T10:00:00Z', body: 'Helper?', url: 'u1' },
      { sourceId: 'c2', actor: 'alex', channel: 'top-level', occurredAt: '2026-07-03T10:00:00Z', body: 'Nice.', url: 'u2' },
      { sourceId: 'c3', actor: 'bob', channel: 'top-level', occurredAt: '2026-07-02T10:00:00Z', body: 'Thanks', url: 'u3' },
      { sourceId: 'r1', actor: 'alex', channel: 'review', occurredAt: '2026-07-02T10:00:00Z', body: 'LGTM' },
    ],
    reviewThreads: [
      { id: 't1', isResolved: true, comments: [{ id: 'c1', authorLogin: 'alex', path: 'src/a.ts', line: 3, body: 'Helper?' }] },
    ],
    activityEvents: [{ type: 'commit', actor: 'bob', occurredAt: '2026-07-02T00:00:00Z' }],
  });
  const own = entry('2', 'alex', {
    commentEvents: [{ sourceId: 'c9', actor: 'alex', channel: 'top-level', occurredAt: '2026-07-05T10:00:00Z', body: 'On my own PR' }],
  });

  test("a person's thread and top-level comments, newest first, with the thread, file, line and what followed", () => {
    const comments = collectPersonComments([pr, own], 'alex', lower);
    expect(comments.map((c) => c.body)).toEqual(['On my own PR', 'Nice.', 'Helper?']);
    const threadComment = comments[2]!;
    expect(threadComment).toMatchObject({ kind: 'thread', path: 'src/a.ts', line: 3, resolved: true, followedByAuthorCommit: true });
    expect(threadComment.thread?.id).toBe('t1');
    expect(comments[1]).toMatchObject({ kind: 'top-level', thread: null, followedByAuthorCommit: false });
  });

  test('narrowed to dates, kinds, and others’ PRs', () => {
    const options = { start: '2026-07-01T00:00:00Z', end: '2026-07-04T00:00:00Z', othersPrsOnly: true };
    expect(collectPersonComments([pr, own], 'alex', lower, options).map((c) => c.body)).toEqual(['Nice.', 'Helper?']);
    expect(collectPersonComments([pr, own], 'alex', lower, { ...options, kinds: ['thread'] }).map((c) => c.body)).toEqual(['Helper?']);
  });

  test('useful as Review stats counts it: resolved, or the commit after it changed its line', () => {
    const lineComment = (isOutdated: boolean) =>
      entry('3', 'bob', {
        commentEvents: [{ sourceId: 'c1', threadId: 't1', actor: 'alex', channel: 'thread', occurredAt: '2026-07-01T10:00:00Z' }],
        reviewThreads: [{ id: 't1', isResolved: false, isOutdated, comments: [{ id: 'c1', path: 'src/a.ts', line: 3 }] }],
        activityEvents: [{ type: 'commit', actor: 'bob', occurredAt: '2026-07-01T12:00:00Z' }],
      });
    expect(collectPersonComments([lineComment(true)], 'alex', lower)[0]).toMatchObject({ followedByAuthorCommit: true, useful: true });
    expect(collectPersonComments([lineComment(false)], 'alex', lower)[0]).toMatchObject({ followedByAuthorCommit: true, useful: false });
    // Resolved; and a top-level comment with no commit after it.
    const [topLevel, resolved] = collectPersonComments([pr], 'alex', lower);
    expect(resolved).toMatchObject({ resolved: true, useful: true });
    expect(topLevel).toMatchObject({ followedByAuthorCommit: false, useful: false });
  });

  test('no one: nothing', () => {
    expect(collectPersonComments([pr], '', lower)).toEqual([]);
  });
});
