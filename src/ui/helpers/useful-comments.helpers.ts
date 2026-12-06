import type { PrActivityEvent, ReviewThread } from "../types/pr-data.ts";

// When a comment on someone else's PR counts as useful (acted on), the
// one rule Review stats' Useful comments and a reviewer's comment list
// both use:
// - its review thread was resolved; or
// - the PR's author committed within USEFUL_COMMENT_COMMIT_WINDOW_MS after
//   it, and, for a comment on a line of code, that line changed since:
//   GitHub marks the thread outdated when a later commit changes the lines
//   it's on. A commit elsewhere in the PR doesn't count. A top-level
//   comment (no line), or a thread comment whose thread isn't stored, has
//   only the commit's timing to go on.

// A comment counts as acted on when the PR's author committed within this
// long after it: a commit weeks later isn't a sign it was about the comment.
export const USEFUL_COMMENT_COMMIT_WINDOW_MS = 2 * 24 * 60 * 60 * 1000;

// The review thread a thread comment event is in: by the event's thread
// id, else by the comment's own id among the threads' comments.
export const findCommentThread = (threads: readonly ReviewThread[], event: PrActivityEvent): ReviewThread | null => {
  const sourceId = String(event?.sourceId || "");
  const threadId = String(event?.threadId || "");
  return (
    threads.find((thread) => threadId && thread?.id === threadId) ||
    threads.find((thread) => sourceId && (thread?.comments || []).some((comment) => comment?.id === sourceId)) ||
    null
  );
};

export interface UsefulCommentFacts {
  // Its thread is resolved.
  resolved: boolean;
  // The PR's author committed within the window after it.
  followedByAuthorCommit: boolean;
  // Its review thread, when it's a thread comment and the thread is stored.
  thread: ReviewThread | null;
}

// Whether the commit after it changed what it commented on: the thread is
// outdated, or there's no line to check.
export const commitChangedCommentedCode = ({ thread }: Pick<UsefulCommentFacts, "thread">): boolean =>
  !thread || thread.isOutdated === true;

export const isUsefulComment = (facts: UsefulCommentFacts): boolean =>
  facts.resolved || (facts.followedByAuthorCommit && commitChangedCommentedCode(facts));
