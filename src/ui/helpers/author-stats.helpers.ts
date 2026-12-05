import type { PrEntry } from "../types/pr-data.ts";
import type { GetPreferredActorKey } from "./pr-actor-identity.helpers.ts";
import { prCreatedAt } from "./pr-section-sort.helpers.ts";
import { parseSortableTime } from "./pr-sortable-time.helpers.ts";
import { isBotActor } from "./bot-actors.helpers.ts";
import { waitMs, type StatsWaitOptions } from "./stats-waits.helpers.ts";

// The Authors view's stats for one author, from their stored PRs: how long
// their PRs wait for a first review and take to merge, how big they are,
// how often reviewers ask for changes, and who reviews them most - with
// the PRs behind each number, and the same medians across every author's
// PRs for comparison. Optionally only PRs opened since a time.

// How many of the author's reviewers the stats list.
export const AUTHOR_TOP_REVIEWERS = 3;

// The stats' time ranges: PRs opened in the last 90 days, or all of them.
export const AUTHOR_STATS_RANGES = ["90d", "all"] as const;
export type AuthorStatsRange = (typeof AUTHOR_STATS_RANGES)[number];
export const AUTHOR_STATS_RANGE_DAYS = 90;

export interface AuthorReviewerCount {
  // The reviewer's preferred key (as the picker's options are).
  login: string;
  // How many of the author's PRs they've reviewed.
  prs: number;
}

// A PR behind a number, with its value (a wait in ms, or lines).
export interface AuthorStatSource {
  entry: PrEntry;
  value: number;
}

// One PR's measures, each null when it can't be worked out.
export interface PrReviewMeasures {
  authorKey: string;
  // Opened by a bot (dependabot and the like): left out of the team's
  // figures, which are about people's PRs.
  botAuthor: boolean;
  createdAt: number;
  // From ready for review to the first response - a review or comment -
  // by a person other than its author (0 when they responded while it was
  // still a draft).
  firstReviewMs: number | null;
  // From ready for review to merged.
  mergeMs: number | null;
  // Open for review now (not a draft, merged or closed) with no response
  // yet: how long it has waited so far; else null.
  waitingMs: number | null;
  // Each other person's first review or comment (ms), by preferred key.
  firstResponseBy: Record<string, number>;
  lines: number | null;
  // Whether people other than its author reviewed it, and asked for changes.
  reviewed: boolean;
  changesRequested: boolean;
  reviewerKeys: string[];
  // When the PR was ready for review (ms; NaN without a known opening).
  readyAt: number;
  // Each reviewer's first review (ms) and whether they approved or asked
  // for changes, by their preferred key.
  byReviewer: Record<string, ReviewerOnPr>;
  // How many rounds of review it took: reviews by others, a new round
  // starting with each review after the author pushed commits since the
  // last one. null when no one else reviewed it.
  reviewRounds: number | null;
  // Comments by others (top-level and in review threads; bots left out).
  commentsReceived: number;
  // Review threads others started on it, and how many are resolved.
  threads: number;
  resolvedThreads: number;
}

export interface ReviewerOnPr {
  firstAt: number;
  approved: boolean;
  changesRequested: boolean;
}

export interface TeamMedians {
  firstReviewMs: number | null;
  mergeMs: number | null;
  size: number | null;
  reviewRounds: number | null;
  commentsReceived: number | null;
  // Share of review threads resolved, 0-1.
  resolvedShare: number | null;
  // Share of reviewed PRs with a change request, 0-1.
  changesRequestedShare: number | null;
}

export interface AuthorStats {
  prs: number;
  // Each median with the number of PRs it's worked out from; null with none.
  firstReviewMs: number | null;
  firstReviewPrs: number;
  // Their open PRs with no response yet (left out of the median), and the
  // longest any has waited so far; with the PRs, longest first.
  stillWaiting: { prs: number; longestMs: number | null; sources: AuthorStatSource[] };
  mergeMs: number | null;
  mergedPrs: number;
  // Lines added and deleted.
  size: number | null;
  sizedPrs: number;
  // PRs with at least one "changes requested" review, of those reviewed.
  changesRequestedPrs: number;
  reviewedPrs: number;
  topReviewers: AuthorReviewerCount[];
  // Median review rounds over their reviewed PRs, and how many took more
  // than one.
  reviewRounds: number | null;
  multiRoundPrs: number;
  // Comments others left on their PRs: in all, and the median per PR.
  commentsReceived: number;
  commentsPerPr: number | null;
  // Review threads others started on their PRs, and how many are resolved.
  threads: number;
  resolvedThreads: number;
  // 1 in 10 of their PRs waited (or were) longer than this; null with
  // fewer than AUTHOR_P90_MIN_VALUES.
  p90: { firstReviewMs: number | null; mergeMs: number | null; size: number | null };
  // The PRs behind each number, longest wait (or biggest) first.
  sources: {
    firstReview: AuthorStatSource[];
    merge: AuthorStatSource[];
    size: AuthorStatSource[];
    changesRequested: AuthorStatSource[];
    reviewRounds: AuthorStatSource[];
    comments: AuthorStatSource[];
    // Their PRs with review threads, most unresolved first (value: unresolved).
    threads: AuthorStatSource[];
  };
  // The same across every author's PRs in the range.
  team: TeamMedians;
  // Their reviews of other people's PRs in the range.
  given: ReviewsGiven;
  // Their PRs by the month they were opened, oldest first.
  months: AuthorMonth[];
  // Their PRs by size.
  bySize: AuthorSizeBucket[];
}

export interface ReviewsGiven {
  prs: number;
  approvedPrs: number;
  changesRequestedPrs: number;
  // From a PR being ready for review to their first review of or comment on it.
  firstResponseMs: number | null;
  firstResponsePrs: number;
  firstResponseP90: number | null;
  // The same over every reviewer's first review of every PR in the range.
  teamFirstResponseMs: number | null;
  // Whose PRs they reviewed most (preferred keys).
  topAuthors: AuthorReviewerCount[];
  // The PRs they reviewed, longest first response first.
  sources: AuthorStatSource[];
}

export interface AuthorMonth {
  // "2026-07", local time.
  month: string;
  prs: number;
  firstReviewMs: number | null;
  mergeMs: number | null;
}

export interface AuthorSizeBucket {
  label: string;
  // Lines, from (inclusive) and to (exclusive; null for no upper end).
  from: number;
  to: number | null;
  prs: number;
  firstReviewMs: number | null;
  mergeMs: number | null;
}

// The size buckets "By size" compares.
export const AUTHOR_SIZE_BUCKETS: Array<Pick<AuthorSizeBucket, "label" | "from" | "to">> = [
  { label: "Under 100 lines", from: 0, to: 100 },
  { label: "100 to 499 lines", from: 100, to: 500 },
  { label: "500+ lines", from: 500, to: null },
];

// How many months "Over time" shows at most.
export const AUTHOR_TREND_MONTHS = 12;

const monthKey = (ms: number) => {
  const date = new Date(ms);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
};

// Every month from the first to the last (inclusive), at most the last
// AUTHOR_TREND_MONTHS.
const monthsBetween = (first: number, last: number): string[] => {
  const months: string[] = [];
  const cursor = new Date(first);
  cursor.setDate(1);
  const end = monthKey(last);
  while (months.length < 1000) {
    const key = monthKey(cursor.getTime());
    months.push(key);
    if (key >= end) break;
    cursor.setMonth(cursor.getMonth() + 1);
  }
  return months.slice(-AUTHOR_TREND_MONTHS);
};

const topCounts = (counts: Map<string, number>): AuthorReviewerCount[] =>
  [...counts]
    .map(([login, count]) => ({ login, prs: count }))
    .sort((a, b) => b.prs - a.prs || a.login.localeCompare(b.login))
    .slice(0, AUTHOR_TOP_REVIEWERS);

// The middle value (the mean of the middle two for an even count); null
// for none.
export const median = (values: number[]): number | null => {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  const upper = sorted[middle] ?? 0;
  return sorted.length % 2 ? upper : ((sorted[middle - 1] ?? upper) + upper) / 2;
};

// The value 1 in 10 are above (nearest rank), with enough values for that
// to mean something; null otherwise.
export const AUTHOR_P90_MIN_VALUES = 5;
export const percentile90 = (values: number[]): number | null => {
  if (values.length < AUTHOR_P90_MIN_VALUES) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.ceil(0.9 * sorted.length) - 1] ?? null;
};

// Copilot, GitHub Apps ("app/…", "…[bot]") and the common bots GitHub's
// GraphQL API names without "[bot]" (bot-actors.helpers.ts).
export const isBotReviewer = isBotActor;

const toLines = (value: unknown): number | null => {
  if (value === undefined || value === null || String(value).trim() === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
};

// Open for review: not a draft, merged or closed.
const isOpenForReview = (entry: PrEntry): boolean => {
  const section = String(entry?.section || "").toLowerCase();
  const data = entry?.data || {};
  if (section) return section === "open";
  return !data.mergedAt && !data.closedAt && (data as { isDraft?: unknown }).isDraft !== true;
};

export interface MeasureOptions extends StatsWaitOptions {
  // Now, for how long an open PR has waited (ms).
  now?: number;
}

export const measurePrReview = (
  entry: PrEntry,
  getPreferredActorKey: GetPreferredActorKey,
  { skipWeekends = false, now = Date.now() }: MeasureOptions = {},
): PrReviewMeasures => {
  const data = entry?.data || {};
  const authorKey = String(getPreferredActorKey(data.authorLogin, data.author) || "");
  const createdAt = parseSortableTime(prCreatedAt(entry));
  const hasCreatedAt = Number.isFinite(createdAt);
  // A first review's wait starts once the PR was ready for review: a PR
  // opened as a draft waits from when it was marked ready, not created.
  const readyAt = Math.max(createdAt, parseSortableTime(data.readyForReviewAt));

  // Reviews by people other than the author (their replies to a review
  // are reviews too); a bot's, such as Copilot's automatic review, would
  // make every PR look reviewed within minutes.
  const reviews = (Array.isArray(data.reviews) ? data.reviews : []).filter((review) => {
    const key = getPreferredActorKey(review?.authorLogin, review?.authorName);
    return Boolean(key) && key !== authorKey && !isBotReviewer(review?.authorLogin, review?.authorName);
  });
  const mergedAt = parseSortableTime(data.mergedAt);
  const additions = toLines(data.additions);
  const isOther = (login: unknown, name: unknown = "") => {
    const key = getPreferredActorKey(login, name);
    return Boolean(key) && key !== authorKey && !isBotReviewer(login, name);
  };
  const authorCommitTimes = [
    ...(Array.isArray(data.activityEvents) ? data.activityEvents : [])
      .filter((event) => event?.type === "commit" && getPreferredActorKey(event?.actor) === authorKey)
      .map((event) => parseSortableTime(event?.occurredAt)),
    ...(Array.isArray(data.commits) ? data.commits : [])
      .filter((commit) => !commit?.authors?.length || commit.authors.some((person) => getPreferredActorKey(person?.login, person?.name) === authorKey))
      .map((commit) => parseSortableTime(commit?.committedAt)),
  ].filter(Number.isFinite);
  const reviewTimes = reviews.map((review) => parseSortableTime(review?.submittedAt)).filter(Number.isFinite).sort((a, b) => a - b);
  let reviewRounds: number | null = reviews.length ? 1 : null;
  for (let index = 1; index < reviewTimes.length; index += 1) {
    const previous = reviewTimes[index - 1] ?? 0;
    const current = reviewTimes[index] ?? 0;
    if (authorCommitTimes.some((time) => time > previous && time < current)) reviewRounds = (reviewRounds ?? 1) + 1;
  }
  const commentsReceived = (Array.isArray(data.commentEvents) ? data.commentEvents : []).filter(
    (event) => (event?.channel === "thread" || event?.channel === "top-level") && isOther(event?.actor),
  ).length;
  const othersThreads = (Array.isArray(data.reviewThreads) ? data.reviewThreads : []).filter((thread) => {
    const first = thread?.comments?.[0];
    return first ? isOther(first.authorLogin, first.authorName) : false;
  });
  const deletions = toLines(data.deletions);

  // A first response is anyone else's first review or comment (top-level
  // or in a review thread), as Review stats' time to respond counts it.
  const firstResponseBy: Record<string, number> = {};
  const responded = (key: string, at: number) => {
    if (!key || !Number.isFinite(at)) return;
    const earlier = firstResponseBy[key];
    if (earlier === undefined || at < earlier) firstResponseBy[key] = at;
  };
  reviews.forEach((review) => responded(String(getPreferredActorKey(review?.authorLogin, review?.authorName) || ""), parseSortableTime(review?.submittedAt)));
  (Array.isArray(data.commentEvents) ? data.commentEvents : []).forEach((event) => {
    if ((event?.channel !== "thread" && event?.channel !== "top-level") || !isOther(event?.actor)) return;
    responded(String(getPreferredActorKey(event?.actor) || ""), parseSortableTime(event?.occurredAt));
  });
  const firstResponseAt = Math.min(...Object.values(firstResponseBy));
  const wait = (from: number, to: number) => waitMs(from, to, { skipWeekends });

  return {
    authorKey,
    botAuthor: isBotActor(data.authorLogin, data.author),
    createdAt,
    // Someone who responded while it was still a draft: no wait once it
    // was ready.
    firstReviewMs: hasCreatedAt && Number.isFinite(firstResponseAt) && firstResponseAt >= createdAt ? wait(readyAt, firstResponseAt) : null,
    mergeMs: hasCreatedAt && Number.isFinite(mergedAt) && mergedAt >= createdAt ? wait(readyAt, mergedAt) : null,
    waitingMs: hasCreatedAt && !Number.isFinite(firstResponseAt) && isOpenForReview(entry) ? wait(readyAt, now) : null,
    firstResponseBy,
    lines: additions !== null || deletions !== null ? (additions ?? 0) + (deletions ?? 0) : null,
    reviewed: reviews.length > 0,
    changesRequested: reviews.some((review) => String(review?.state || "").toUpperCase() === "CHANGES_REQUESTED"),
    reviewerKeys: [...new Set(reviews.map((review) => getPreferredActorKey(review?.authorLogin, review?.authorName)))],
    readyAt,
    byReviewer: reviewsByReviewer(reviews, getPreferredActorKey),
    reviewRounds,
    commentsReceived,
    threads: othersThreads.length,
    resolvedThreads: othersThreads.filter((thread) => thread?.isResolved === true).length,
  };
};

function reviewsByReviewer(reviews: NonNullable<PrEntry["data"]>["reviews"], getPreferredActorKey: GetPreferredActorKey) {
  const byReviewer: Record<string, ReviewerOnPr> = {};
  (reviews || []).forEach((review) => {
    const key = String(getPreferredActorKey(review?.authorLogin, review?.authorName) || "");
    const at = parseSortableTime(review?.submittedAt);
    const state = String(review?.state || "").toUpperCase();
    const current = byReviewer[key] ?? { firstAt: Number.NaN, approved: false, changesRequested: false };
    byReviewer[key] = {
      firstAt: Number.isFinite(at) && !(current.firstAt <= at) ? at : current.firstAt,
      approved: current.approved || state === "APPROVED",
      changesRequested: current.changesRequested || state === "CHANGES_REQUESTED",
    };
  });
  return byReviewer;
}

// When a range starts (ms), or -Infinity for all time.
export const authorStatsRangeStart = (range: AuthorStatsRange, now: number): number =>
  range === "all" ? Number.NEGATIVE_INFINITY : now - AUTHOR_STATS_RANGE_DAYS * 24 * 60 * 60 * 1000;

const valuesOf = (measured: PrReviewMeasures[], pick: (m: PrReviewMeasures) => number | null) =>
  measured.map(pick).filter((value): value is number => value !== null);

const share = (part: number, whole: number) => (whole ? part / whole : null);

// Whether a PR opened at `createdAt` (ms, NaN when unknown) is in a range:
// opened from `since` to `until`; with either bound, a PR whose opening
// isn't known is left out.
export const isOpenedInRange = (createdAt: number, since = Number.NEGATIVE_INFINITY, until = Number.POSITIVE_INFINITY): boolean =>
  (!Number.isFinite(since) || createdAt >= since) && (!Number.isFinite(until) || createdAt <= until);

export const buildAuthorStats = (
  entries: Iterable<PrEntry>,
  authorKey: string,
  getPreferredActorKey: GetPreferredActorKey,
  {
    since = Number.NEGATIVE_INFINITY,
    until = Number.POSITIVE_INFINITY,
    skipWeekends = false,
    now = Date.now(),
  }: { since?: number; until?: number } & MeasureOptions = {},
): AuthorStats => {
  const wait = (from: number, to: number) => waitMs(from, to, { skipWeekends });
  // Every PR in the range (opened from `since` to `until`), measured once.
  const inRange: Array<{ entry: PrEntry; measures: PrReviewMeasures }> = [];
  for (const entry of entries) {
    const measures = measurePrReview(entry, getPreferredActorKey, { skipWeekends, now });
    if (!isOpenedInRange(measures.createdAt, since, until)) continue;
    inRange.push({ entry, measures });
  }
  // The team's figures: every person's PRs in the range (not bots').
  const all = inRange.map(({ measures }) => measures).filter((m) => !m.botAuthor);
  const theirs = inRange.filter(({ measures }) => measures.authorKey === authorKey);
  const mine = theirs.map(({ measures }) => measures);

  const sourcesOf = (pick: (m: PrReviewMeasures) => number | null): AuthorStatSource[] =>
    theirs
      .flatMap(({ entry, measures }) => {
        const value = pick(measures);
        return value === null ? [] : [{ entry, value }];
      })
      .sort((a, b) => b.value - a.value);

  const prsByReviewer = new Map<string, number>();
  mine.forEach((m) => m.reviewerKeys.forEach((key) => prsByReviewer.set(key, (prsByReviewer.get(key) ?? 0) + 1)));
  const topReviewers = topCounts(prsByReviewer);

  const firstReviewTimes = valuesOf(mine, (m) => m.firstReviewMs);
  const mergeTimes = valuesOf(mine, (m) => m.mergeMs);
  const sizes = valuesOf(mine, (m) => m.lines);
  const reviewed = mine.filter((m) => m.reviewed);
  const teamReviewed = all.filter((m) => m.reviewed);
  const rounds = valuesOf(mine, (m) => m.reviewRounds);
  const sum = (measured: PrReviewMeasures[], pick: (m: PrReviewMeasures) => number) => measured.reduce((total, m) => total + pick(m), 0);
  const teamThreads = sum(all, (m) => m.threads);

  // Their reviews of, and comments on, other people's PRs.
  const givenOn = inRange.filter(({ measures }) => measures.authorKey !== authorKey && measures.firstResponseBy[authorKey] !== undefined);
  const givenSources = givenOn
    .flatMap(({ entry, measures }) => {
      const firstAt = measures.firstResponseBy[authorKey] ?? Number.NaN;
      if (!Number.isFinite(firstAt) || !Number.isFinite(measures.createdAt) || firstAt < measures.createdAt) return [];
      return [{ entry, value: wait(measures.readyAt, firstAt) }];
    })
    .sort((a, b) => b.value - a.value);
  const responseTimes = givenSources.map((source) => source.value);
  const prsByAuthor = new Map<string, number>();
  givenOn.forEach(({ measures }) => prsByAuthor.set(measures.authorKey, (prsByAuthor.get(measures.authorKey) ?? 0) + 1));

  // Their PRs by month opened, with every month in between.
  const dated = mine.filter((m) => Number.isFinite(m.createdAt));
  const monthKeys = dated.length
    ? monthsBetween(Math.min(...dated.map((m) => m.createdAt)), Math.max(...dated.map((m) => m.createdAt)))
    : [];
  const months = monthKeys.map((month) => {
    const inMonth = dated.filter((m) => monthKey(m.createdAt) === month);
    return {
      month,
      prs: inMonth.length,
      firstReviewMs: median(valuesOf(inMonth, (m) => m.firstReviewMs)),
      mergeMs: median(valuesOf(inMonth, (m) => m.mergeMs)),
    };
  });

  const bySize = AUTHOR_SIZE_BUCKETS.map((bucket) => {
    const inBucket = mine.filter((m) => m.lines !== null && m.lines >= bucket.from && (bucket.to === null || m.lines < bucket.to));
    return {
      ...bucket,
      prs: inBucket.length,
      firstReviewMs: median(valuesOf(inBucket, (m) => m.firstReviewMs)),
      mergeMs: median(valuesOf(inBucket, (m) => m.mergeMs)),
    };
  });

  return {
    prs: mine.length,
    firstReviewMs: median(firstReviewTimes),
    firstReviewPrs: firstReviewTimes.length,
    stillWaiting: (() => {
      const waiting = sourcesOf((m) => m.waitingMs);
      return { prs: waiting.length, longestMs: waiting[0]?.value ?? null, sources: waiting };
    })(),
    mergeMs: median(mergeTimes),
    mergedPrs: mergeTimes.length,
    size: median(sizes),
    sizedPrs: sizes.length,
    changesRequestedPrs: reviewed.filter((m) => m.changesRequested).length,
    reviewedPrs: reviewed.length,
    topReviewers,
    reviewRounds: median(rounds),
    multiRoundPrs: rounds.filter((count) => count > 1).length,
    commentsReceived: sum(mine, (m) => m.commentsReceived),
    commentsPerPr: median(mine.map((m) => m.commentsReceived)),
    threads: sum(mine, (m) => m.threads),
    resolvedThreads: sum(mine, (m) => m.resolvedThreads),
    p90: { firstReviewMs: percentile90(firstReviewTimes), mergeMs: percentile90(mergeTimes), size: percentile90(sizes) },
    sources: {
      firstReview: sourcesOf((m) => m.firstReviewMs),
      merge: sourcesOf((m) => m.mergeMs),
      size: sourcesOf((m) => m.lines),
      changesRequested: sourcesOf((m) => (m.changesRequested ? 1 : null)),
      reviewRounds: sourcesOf((m) => m.reviewRounds),
      comments: sourcesOf((m) => (m.commentsReceived > 0 ? m.commentsReceived : null)),
      threads: sourcesOf((m) => (m.threads > 0 ? m.threads - m.resolvedThreads : null)),
    },
    team: {
      firstReviewMs: median(valuesOf(all, (m) => m.firstReviewMs)),
      mergeMs: median(valuesOf(all, (m) => m.mergeMs)),
      size: median(valuesOf(all, (m) => m.lines)),
      changesRequestedShare: share(teamReviewed.filter((m) => m.changesRequested).length, teamReviewed.length),
      reviewRounds: median(valuesOf(all, (m) => m.reviewRounds)),
      commentsReceived: median(all.map((m) => m.commentsReceived)),
      resolvedShare: share(sum(all, (m) => m.resolvedThreads), teamThreads),
    },
    given: {
      prs: givenOn.length,
      approvedPrs: givenOn.filter(({ measures }) => measures.byReviewer[authorKey]?.approved).length,
      changesRequestedPrs: givenOn.filter(({ measures }) => measures.byReviewer[authorKey]?.changesRequested).length,
      firstResponseMs: median(responseTimes),
      firstResponsePrs: responseTimes.length,
      firstResponseP90: percentile90(responseTimes),
      // Over every PR, bots' included, as their own reviews count them.
      teamFirstResponseMs: median(
        inRange.map(({ measures }) => measures).flatMap((m) =>
          Object.values(m.firstResponseBy)
            .filter((firstAt) => Number.isFinite(m.createdAt) && firstAt >= m.createdAt)
            .map((firstAt) => wait(m.readyAt, firstAt)),
        ),
      ),
      topAuthors: topCounts(prsByAuthor),
      sources: givenSources,
    },
    months,
    bySize,
  };
};

const HOUR_MS = 60 * 60 * 1000;

// A wait in the unit that reads best: "<1m", "25m", "5h", "3.5 days",
// "41 days" (whole days from 10 on).
export const formatWait = (ms: number): string => {
  if (ms < 60000) return "<1m";
  if (ms < HOUR_MS) return `${Math.round(ms / 60000)}m`;
  if (ms < 48 * HOUR_MS) return `${Math.round(ms / HOUR_MS)}h`;
  const days = ms / (24 * HOUR_MS);
  return `${days >= 10 ? Math.round(days) : Math.round(days * 10) / 10} days`;
};
