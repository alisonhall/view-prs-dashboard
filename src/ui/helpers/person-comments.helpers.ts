import type { PrActivityEvent, PrEntry, ReviewThread, ReviewThreadComment } from "../types/pr-data.ts";
import type { GetPreferredActorKey, NormalizeActorLogin } from "./pr-actor-identity.helpers.ts";
import { USEFUL_COMMENT_COMMIT_WINDOW_MS } from "./pr-review-stats-aggregation.helpers.ts";

// The comments one person wrote on stored PRs (top-level and in review
// threads, from each PR's commentEvents), each with the PR it's on and,
// for a thread comment, its whole thread for context. The text is in a
// PR's full detail (PrData.detailSlim rows have none): callers pass rows
// with their detail fetched.

export type PersonCommentKind = "thread" | "top-level";

export interface PersonComment {
  // Unique among the list: the PR's key and the comment's id (or time).
  key: string;
  entry: PrEntry;
  kind: PersonCommentKind;
  body: string;
  createdAt: string;
  url: string;
  // A thread comment's file and line, and the thread (all its comments).
  path: string;
  line: number | null;
  thread: ReviewThread | null;
  // A thread comment whose thread is resolved.
  resolved: boolean;
  // Whether the PR's author pushed a commit within 2 days after it (as
  // Review stats counts a comment acted on).
  followedByAuthorCommit: boolean;
}

export interface CollectPersonCommentsOptions {
  // Only comments at or after start / at or before end (ISO); "" for no bound.
  start?: string;
  end?: string;
  // Leave out comments on the person's own PRs (as Review stats does).
  othersPrsOnly?: boolean;
  // Only these kinds.
  kinds?: PersonCommentKind[];
  // The PR author's key, as Review stats works it out; normalizeActorLogin
  // of their login by default.
  getPreferredActorKey?: GetPreferredActorKey;
}

const findThread = (threads: ReviewThread[], event: PrActivityEvent): ReviewThread | null => {
  const sourceId = String(event?.sourceId || "");
  const threadId = String(event?.threadId || "");
  return (
    threads.find((thread) => threadId && thread?.id === threadId) ||
    threads.find((thread) => sourceId && (thread?.comments || []).some((comment) => comment?.id === sourceId)) ||
    null
  );
};

const findThreadComment = (thread: ReviewThread | null, event: PrActivityEvent): ReviewThreadComment | null => {
  if (!thread) return null;
  const sourceId = String(event?.sourceId || "");
  const comments = thread.comments || [];
  return comments.find((comment) => sourceId && comment?.id === sourceId) || null;
};

export const collectPersonComments = (
  entries: Iterable<PrEntry>,
  personKey: string,
  normalizeActorLogin: NormalizeActorLogin,
  { start = "", end = "", othersPrsOnly = false, kinds, getPreferredActorKey }: CollectPersonCommentsOptions = {},
): PersonComment[] => {
  const person = String(personKey || "").trim();
  if (!person) return [];
  const comments: PersonComment[] = [];
  for (const entry of entries) {
    const data = entry?.data || {};
    const prAuthor = getPreferredActorKey
      ? String(getPreferredActorKey(data.authorLogin, data.author) || "")
      : normalizeActorLogin(data.authorLogin || data.author);
    if (othersPrsOnly && prAuthor === person) continue;
    const threads = Array.isArray(data.reviewThreads) ? data.reviewThreads : [];
    const authorCommitTimes = (Array.isArray(data.activityEvents) ? data.activityEvents : [])
      .filter((event) => event?.type === "commit" && normalizeActorLogin(event?.actor) === prAuthor)
      .map((event) => String(event?.occurredAt || ""));
    const prKey = `${entry?.repo || ""}#${entry?.prNumber || data.number || ""}`;
    (Array.isArray(data.commentEvents) ? data.commentEvents : []).forEach((event, index) => {
      if (normalizeActorLogin(event?.actor) !== person) return;
      const kind: PersonCommentKind | null =
        event?.channel === "thread" ? "thread" : event?.channel === "top-level" ? "top-level" : null;
      if (!kind || (kinds && !kinds.includes(kind))) return;
      const createdAt = String(event?.occurredAt || "").trim() || (event?.date ? `${event.date}T12:00:00Z` : "");
      if (start && !(createdAt >= start)) return;
      if (end && !(createdAt <= end)) return;
      const thread = kind === "thread" ? findThread(threads, event) : null;
      const threadComment = findThreadComment(thread, event);
      comments.push({
        key: `${prKey}:${event?.sourceId || createdAt || index}`,
        entry,
        kind,
        body: String(event?.body ?? threadComment?.body ?? ""),
        createdAt,
        url: String(event?.url || threadComment?.url || ""),
        path: String(threadComment?.path || ""),
        line: threadComment?.line ?? threadComment?.originalLine ?? null,
        thread,
        resolved: event?.conversationResolved === true || thread?.isResolved === true,
        followedByAuthorCommit: authorCommitTimes.some((time) => {
          const delay = Date.parse(time) - Date.parse(String(event?.occurredAt || ""));
          return delay > 0 && delay <= USEFUL_COMMENT_COMMIT_WINDOW_MS;
        }),
      });
    });
  }
  // Newest first.
  return comments.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
};
