import { findCommentThread, isUsefulComment } from './useful-comments.helpers.ts';

describe('isUsefulComment', () => {
  const outdated = { id: 't1', isOutdated: true };
  const current = { id: 't2', isOutdated: false };

  test('a resolved thread is useful, whatever followed', () => {
    expect(isUsefulComment({ resolved: true, followedByAuthorCommit: false, thread: current })).toBe(true);
  });

  test('a commit after a line comment counts only when it changed the line', () => {
    expect(isUsefulComment({ resolved: false, followedByAuthorCommit: true, thread: outdated })).toBe(true);
    expect(isUsefulComment({ resolved: false, followedByAuthorCommit: true, thread: current })).toBe(false);
    expect(isUsefulComment({ resolved: false, followedByAuthorCommit: false, thread: outdated })).toBe(false);
  });

  test('with no line to check (top-level, or the thread not stored), the commit after it counts', () => {
    expect(isUsefulComment({ resolved: false, followedByAuthorCommit: true, thread: null })).toBe(true);
    expect(isUsefulComment({ resolved: false, followedByAuthorCommit: false, thread: null })).toBe(false);
  });
});

describe('findCommentThread', () => {
  const threads = [
    { id: 't1', comments: [{ id: 'c1' }] },
    { id: 't2', comments: [{ id: 'c2' }] },
  ];
  test("by the event's thread id, else by the comment's id, else none", () => {
    expect(findCommentThread(threads, { threadId: 't2' })?.id).toBe('t2');
    expect(findCommentThread(threads, { sourceId: 'c1' })?.id).toBe('t1');
    expect(findCommentThread(threads, { threadId: 'review-1', sourceId: 'x' })).toBeNull();
  });
});
