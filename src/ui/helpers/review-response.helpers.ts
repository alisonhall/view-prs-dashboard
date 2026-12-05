import type { PrEntry } from "../types/pr-data.ts";
import type { GetPreferredActorKey, NormalizeActorLogin } from "./pr-actor-identity.helpers.ts";
import { isBotReviewer, median } from "./author-stats.helpers.ts";
import { waitMs } from "./stats-waits.helpers.ts";

export const STALE_REVIEW_REQUEST_DAYS = 30;
const STALE_MS = STALE_REVIEW_REQUEST_DAYS * 24 * 60 * 60 * 1000;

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
// - Stale: waiting more than STALE_REVIEW_REQUEST_DAYS - likely forgotten,
//   worth asking again or taking back. The longest wait leaves them out.
// - Teams asked for a review get a row of their own, queue only (rows keep
//   their team requests from their next refresh).
// - With skipWeekends, waits and times to respond leave out Saturdays and
//   Sundays.
// Someone's own PRs and bots are left out.

export interface ReviewQueueItem {
  entry: PrEntry;
  since: string;
  // How long it has waited (ms; weekends left out with skipWeekends).
  waitedMs: number;
  // Waiting more than STALE_REVIEW_REQUEST_DAYS.
  stale: boolean;
}

export interface ReviewResponseItem {
  entry: PrEntry;
  askedAt: string;
  // How long they took (ms); null when not answered.
  ms: number | null;
}

export interface ReviewerResponse {
  key: string;
  // A team's row: its slug as the key, its name, and only a queue.
  team?: { name: string };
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
  // Of those, how many are stale, and the longest wait of the rest (ms).
  staleCount: number;
  longestFreshMs: number | null;
}

export interface ReviewResponseSummary {
  reviewers: ReviewerResponse[];
  // Teams with review requests waiting (none while reviewers are picked).
  teams: ReviewerResponse[];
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
    skipWeekends = false,
    now = Date.now(),
    // Off while reviewers are picked: a team is no one's activity.
    includeTeams = true,
  }: {
    normalizeActorLogin: NormalizeActorLogin;
    getPreferredActorKey: GetPreferredActorKey;
    start?: string;
    end?: string;
    isIncludedReviewer?: (key: string) => boolean;
    skipWeekends?: boolean;
    now?: number;
    includeTeams?: boolean;
  },
): ReviewResponseSummary => {
  const inDates = (iso: string) => (!start || iso >= start) && (!end || iso <= end);
  const byReviewer = new Map<string, ReviewerResponse>();
  const blank = (key: string): ReviewerResponse => ({
    key,
    asked: 0,
    answered: 0,
    notAnswered: 0,
    responses: [],
    unanswered: [],
    responseMs: [],
    medianMs: null,
    queue: [],
    staleCount: 0,
    longestFreshMs: null,
  });
  const reviewerOf = (key: string) => {
    let found = byReviewer.get(key);
    if (!found) {
      found = blank(key);
      byReviewer.set(key, found);
    }
    return found;
  };
  const byTeam = new Map<string, ReviewerResponse>();
  const queueItem = (entry: PrEntry, since: string): ReviewQueueItem => {
    const sinceMs = Date.parse(since);
    // Unknown since when: not stale, and no wait to show.
    if (!Number.isFinite(sinceMs)) return { entry, since: "", waitedMs: 0, stale: false };
    return { entry, since, waitedMs: waitMs(sinceMs, now, { skipWeekends }), stale: sinceMs < now - STALE_MS };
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
          const ms = waitMs(Date.parse(askedAt), Date.parse(response), { skipWeekends });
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
        reviewerOf(key).queue.push(queueItem(entry, String(since)));
      });
      // Teams asked: from when the PR was ready (when each team was asked
      // isn't kept).
      if (includeTeams) {
        (Array.isArray(data.requestedTeams) ? data.requestedTeams : []).forEach((team) => {
          const slug = String(team?.slug || team?.name || "").trim();
          if (!slug) return;
          let row = byTeam.get(slug);
          if (!row) {
            row = { ...blank(`team:${slug}`), team: { name: String(team?.name || slug) } };
            byTeam.set(slug, row);
          }
          row.queue.push(queueItem(entry, String(data.readyForReviewAt || data.createdAt || "")));
        });
      }
    }
  }

  const finish = (reviewer: ReviewerResponse): ReviewerResponse => {
    const queue = [...reviewer.queue].sort((a, b) => (a.since || "~").localeCompare(b.since || "~"));
    const fresh = queue.filter((item) => !item.stale);
    // The longest wait of those known.
    const knownFresh = fresh.filter((item) => item.since);
    return {
      ...reviewer,
      queue,
      staleCount: queue.length - fresh.length,
      longestFreshMs: knownFresh.length ? Math.max(...knownFresh.map((item) => item.waitedMs)) : null,
    };
  };
  const reviewers = [...byReviewer.values()]
    .map((reviewer) => ({
      ...finish(reviewer),
      medianMs: median(reviewer.responseMs),
      responses: [...reviewer.responses].sort((a, b) => (b.ms ?? 0) - (a.ms ?? 0)),
      unanswered: [...reviewer.unanswered].sort((a, b) => b.askedAt.localeCompare(a.askedAt)),
    }))
    .filter((reviewer) => reviewer.asked > 0 || reviewer.queue.length > 0)
    // Most waiting on them that isn't stale first.
    .sort(
      (a, b) =>
        b.queue.length - b.staleCount - (a.queue.length - a.staleCount) ||
        b.queue.length - a.queue.length ||
        b.asked - a.asked ||
        a.key.localeCompare(b.key),
    );
  const teams = [...byTeam.values()].map(finish).sort((a, b) => b.queue.length - a.queue.length || a.key.localeCompare(b.key));
  return { reviewers, teams, hasRequestTimes };
};
