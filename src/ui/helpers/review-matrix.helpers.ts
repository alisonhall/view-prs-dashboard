import type { PrEntry } from "../types/pr-data.ts";
import type { GetPreferredActorKey, NormalizeActorLogin } from "./pr-actor-identity.helpers.ts";
import { isBotReviewer } from "./author-stats.helpers.ts";

// Review stats' "Who reviews whom": for each reviewer and each PR author,
// how many of the author's PRs the reviewer reviewed or commented on, how
// many reviews they submitted on them, and how many comments they left.
// Someone's activity on their own PRs and bots' are left out. Only what
// falls in the dates counts, and only the picked reviewers'.

export type ReviewMatrixMeasure = "prs" | "reviews" | "comments";

export interface ReviewMatrixCell {
  prs: number;
  reviews: number;
  comments: number;
}

export interface ReviewMatrix {
  // Most active first; at most `limit` each.
  reviewers: string[];
  authors: string[];
  // `${reviewer}\n${author}` -> counts.
  cells: Map<string, ReviewMatrixCell>;
  // The PRs behind each cell, with what the reviewer did on each.
  cellPrs: Map<string, Array<{ entry: PrEntry } & Omit<ReviewMatrixCell, "prs">>>;
  // Each reviewer's and author's totals over everyone (not just those shown).
  reviewerTotals: Map<string, ReviewMatrixCell>;
  authorTotals: Map<string, ReviewMatrixCell>;
}

export const REVIEW_MATRIX_LIMIT = 15;

export const reviewMatrixKey = (reviewer: string, author: string) => `${reviewer}\n${author}`;

const empty = (): ReviewMatrixCell => ({ prs: 0, reviews: 0, comments: 0 });

const add = (map: Map<string, ReviewMatrixCell>, key: string, part: Partial<ReviewMatrixCell>) => {
  const cell = map.get(key) ?? empty();
  cell.prs += part.prs ?? 0;
  cell.reviews += part.reviews ?? 0;
  cell.comments += part.comments ?? 0;
  map.set(key, cell);
};

export const buildReviewMatrix = (
  entries: Iterable<PrEntry>,
  {
    normalizeActorLogin,
    getPreferredActorKey,
    start = "",
    end = "",
    isIncludedReviewer = () => true,
    limit = REVIEW_MATRIX_LIMIT,
  }: {
    normalizeActorLogin: NormalizeActorLogin;
    getPreferredActorKey: GetPreferredActorKey;
    start?: string;
    end?: string;
    isIncludedReviewer?: (key: string) => boolean;
    limit?: number;
  },
): ReviewMatrix => {
  const inDates = (iso: string) => (!start || iso >= start) && (!end || iso <= end);
  const cells = new Map<string, ReviewMatrixCell>();
  const cellPrs: ReviewMatrix["cellPrs"] = new Map();
  const reviewerTotals = new Map<string, ReviewMatrixCell>();
  const authorTotals = new Map<string, ReviewMatrixCell>();

  for (const entry of entries) {
    const data = entry?.data || {};
    const author = String(getPreferredActorKey(data.authorLogin, data.author) || "");
    if (!author) continue;
    const counts = new Map<string, ReviewMatrixCell>();
    const counted = (reviewer: string, login: unknown, name: unknown = "") =>
      Boolean(reviewer) && reviewer !== author && !isBotReviewer(login, name) && isIncludedReviewer(reviewer);

    (Array.isArray(data.reviews) ? data.reviews : []).forEach((review) => {
      const reviewer = normalizeActorLogin(review?.authorLogin);
      if (!counted(reviewer, review?.authorLogin, review?.authorName)) return;
      if (!inDates(String(review?.submittedAt || ""))) return;
      add(counts, reviewer, { reviews: 1 });
    });
    (Array.isArray(data.commentEvents) ? data.commentEvents : []).forEach((event) => {
      if (event?.channel !== "thread" && event?.channel !== "top-level") return;
      const reviewer = normalizeActorLogin(event?.actor);
      if (!counted(reviewer, event?.actor)) return;
      const at = String(event?.occurredAt || "").trim() || (event?.date ? `${event.date}T12:00:00Z` : "");
      if (!inDates(at)) return;
      add(counts, reviewer, { comments: 1 });
    });

    counts.forEach((cell, reviewer) => {
      const part = { ...cell, prs: 1 };
      add(cells, reviewMatrixKey(reviewer, author), part);
      const key = reviewMatrixKey(reviewer, author);
      cellPrs.set(key, [...(cellPrs.get(key) ?? []), { entry, reviews: cell.reviews, comments: cell.comments }]);
      add(reviewerTotals, reviewer, part);
      add(authorTotals, author, part);
    });
  }

  const busiest = (totals: Map<string, ReviewMatrixCell>) =>
    [...totals]
      .sort((a, b) => b[1].prs - a[1].prs || b[1].reviews + b[1].comments - (a[1].reviews + a[1].comments) || a[0].localeCompare(b[0]))
      .slice(0, limit)
      .map(([key]) => key);

  return { reviewers: busiest(reviewerTotals), authors: busiest(authorTotals), cells, cellPrs, reviewerTotals, authorTotals };
};
