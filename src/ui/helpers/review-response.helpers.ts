import type { PrEntry } from "../types/pr-data.ts";
import type { GetPreferredActorKey, NormalizeActorLogin } from "./pr-actor-identity.helpers.ts";
import { isBotReviewer, median } from "./author-stats.helpers.ts";

// Review stats' "Response time and queue": for each reviewer, how long they
// take to respond once asked for a review, and the PRs waiting on them now.
//
// - A response is the reviewer's first review or comment on the PR after
//   they were asked (rows keep when each request was made:
//   reviewRequestTimes, only on rows fetched since it was added). Asked
//   again before responding counts once, from the first ask. Only asks in
//   the dates count, and only the picked reviewers'.
// - Not answered: asked on a PR that closed, or whose request was taken
//   back, with no review or comment from them after it.
// - The queue is now, whatever the dates: open (not draft) PRs that still
//   request them, waiting since they were last asked (else since the PR
//   was ready for review, else opened).
// Someone's own PRs and bots are left out.

export interface ReviewQueueItem {
  entry: PrEntry;
  since: string;
}

export interface ReviewResponseItem {
  entry: PrEntry;
  askedAt: string;
  // How long they took (ms); null when not answered.
  ms: number | null;
}

export interface ReviewerResponse {
  key: string;
  asked: number;
  answered: number;
  notAnswered: number;
  // The asks behind those: answered (slowest first) and not answered.
  responses: ReviewResponseItem[];
  unanswered: ReviewResponseItem[];
  // Each answered ask's time to respond (ms), and their middle value.
  responseMs: number[];
  medianMs: number | null;
  // Waiting on them now, longest waiting first.
  queue: ReviewQueueItem[];
}

export interface ReviewResponseSummary {
  reviewers: ReviewerResponse[];
  // Whether any row has request times at all (else only the queue shows).
  hasRequestTimes: boolean;
}

const isOpenForReview = (entry: PrEntry) => {
  const section = String(entry?.section || "").toLowerCase();
  if (section) return section === "open";
  const data = entry?.data || {};
  return !data.closedAt && !data.mergedAt;
};

export const buildReviewResponse = (
  entries: Iterable<PrEntry>,
  {
    normalizeActorLogin,
    getPreferredActorKey,
    start = "",
    end = "",
    isIncludedReviewer = () => true,
  }: {
    normalizeActorLogin: NormalizeActorLogin;
    getPreferredActorKey: GetPreferredActorKey;
    start?: string;
    end?: string;
    isIncludedReviewer?: (key: string) => boolean;
  },
): ReviewResponseSummary => {
  const inDates = (iso: string) => (!start || iso >= start) && (!end || iso <= end);
  const byReviewer = new Map<string, ReviewerResponse>();
  const reviewerOf = (key: string) => {
    let found = byReviewer.get(key);
    if (!found) {
      found = { key, asked: 0, answered: 0, notAnswered: 0, responses: [], unanswered: [], responseMs: [], medianMs: null, queue: [] };
      byReviewer.set(key, found);
    }
    return found;
  };
  let hasRequestTimes = false;

  for (const entry of entries) {
    const data = entry?.data || {};
    const author = String(getPreferredActorKey(data.authorLogin, data.author) || "");
    const counted = (key: string, login: unknown, name: unknown = "") =>
      Boolean(key) && key !== author && !isBotReviewer(login, name) && isIncludedReviewer(key);
    const open = isOpenForReview(entry);
    const stillRequested = new Set(
      (Array.isArray(data.requestedReviewers) ? data.requestedReviewers : []).map((person) => normalizeActorLogin(person?.login)).filter(Boolean),
    );

    // When each person was asked, and when they reviewed or commented.
    const asks = new Map<string, string[]>();
    const requestTimes = Array.isArray(data.reviewRequestTimes) ? data.reviewRequestTimes : [];
    if (requestTimes.length) hasRequestTimes = true;
    requestTimes.forEach((request) => {
      const key = normalizeActorLogin(request?.login);
      if (!counted(key, request?.login) || !request?.requestedAt) return;
      asks.set(key, [...(asks.get(key) ?? []), String(request.requestedAt)]);
    });
    const activity = new Map<string, string[]>();
    const addActivity = (key: string, at: string) => {
      if (key && at) activity.set(key, [...(activity.get(key) ?? []), at]);
    };
    (Array.isArray(data.reviews) ? data.reviews : []).forEach((review) =>
      addActivity(normalizeActorLogin(review?.authorLogin), String(review?.submittedAt || "")),
    );
    (Array.isArray(data.commentEvents) ? data.commentEvents : []).forEach((event) => {
      if (event?.channel !== "thread" && event?.channel !== "top-level") return;
      addActivity(normalizeActorLogin(event?.actor), String(event?.occurredAt || ""));
    });

    asks.forEach((times, key) => {
      const done = [...(activity.get(key) ?? [])].sort();
      const reviewer = reviewerOf(key);
      let answeredUpTo = "";
      [...times].sort().forEach((askedAt) => {
        // Asked again before responding: the first ask stands.
        if (answeredUpTo === "pending" || (answeredUpTo && askedAt < answeredUpTo)) return;
        const response = done.find((at) => at > askedAt);
        answeredUpTo = response ?? "pending";
        if (!inDates(askedAt)) return;
        reviewer.asked += 1;
        if (response) {
          const ms = Date.parse(response) - Date.parse(askedAt);
          reviewer.answered += 1;
          reviewer.responseMs.push(ms);
          reviewer.responses.push({ entry, askedAt, ms });
        } else if (!(open && stillRequested.has(key))) {
          reviewer.notAnswered += 1;
          reviewer.unanswered.push({ entry, askedAt, ms: null });
        }
      });
    });

    if (open) {
      stillRequested.forEach((key) => {
        const person = (data.requestedReviewers || []).find((candidate) => normalizeActorLogin(candidate?.login) === key);
        if (!counted(key, person?.login, person?.name)) return;
        const since = [...(asks.get(key) ?? [])].sort().pop() || data.readyForReviewAt || data.createdAt || "";
        reviewerOf(key).queue.push({ entry, since: String(since) });
      });
    }
  }

  const reviewers = [...byReviewer.values()]
    .map((reviewer) => ({
      ...reviewer,
      medianMs: median(reviewer.responseMs),
      queue: [...reviewer.queue].sort((a, b) => (a.since || "~").localeCompare(b.since || "~")),
      responses: [...reviewer.responses].sort((a, b) => (b.ms ?? 0) - (a.ms ?? 0)),
      unanswered: [...reviewer.unanswered].sort((a, b) => b.askedAt.localeCompare(a.askedAt)),
    }))
    .filter((reviewer) => reviewer.asked > 0 || reviewer.queue.length > 0)
    .sort((a, b) => b.queue.length - a.queue.length || b.asked - a.asked || a.key.localeCompare(b.key));
  return { reviewers, hasRequestTimes };
};
