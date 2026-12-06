// How each Review stats number is counted: the tooltips on the cards and
// the table's column headings (ReviewStatsContent), and the README's
// "How Review stats counts" list, which repeats them word for word (its
// test checks). Worked out by buildReviewerStats
// (pr-review-stats-aggregation.helpers.ts) from each PR's comments,
// reviews and approvals, the approvals' risk coming from the script
// (compute-pr-row.js). Everything counts only what falls between the
// Start and End dates (midnight to midnight in your time zone), and with
// Reviewers picked, only their activity. Bots (bot-actors.helpers.ts)
// are left out everywhere.

export const REVIEW_STATS_CARD_EXPLANATIONS = {
  prs: 'Stored PRs the numbers come from: with dates set, those with a comment, review, approval or open review thread in them; with no dates, every stored PR. With Reviewers picked, only the PRs they commented on, reviewed or approved, or have an open review thread they commented in.',
  commentsOnOthersPrs: "Comments on PRs by anyone but the PR's author, top-level and in review threads. Bots' comments are left out.",
  approvals:
    'Approvals of PRs. Risky: the PR got a comment, review, change request or commit after the approval. High-risk: a change request after it, or 3 or more of those.',
  usefulness:
    "Comments on others' PRs that were acted on: the comment's review thread was resolved, or the PR's author committed within 2 days after it, and for a comment on a line of code, that commit changed the line (GitHub marks the thread outdated). Each comment counts once.",
} as const;

// Reviewer, then each column of REVIEW_STATS_COLUMN_CATALOG
// (review-stats-columns.helpers.ts), which takes its explanation from here.
export const REVIEW_STATS_COLUMN_EXPLANATIONS = {
  reviewer: "Anyone who commented on, reviewed or approved someone else's PR. Bots are left out.",
  comments: "Their comments on others' PRs, top-level and in review threads.",
  threadComments: 'Of those, the ones in review threads (on lines of code).',
  reviews: "Reviews they submitted on others' PRs, whatever the outcome: approved, commented, changes requested or dismissed.",
  approvals: 'Their reviews that approved.',
  riskyApprovals: 'Their approvals after which the PR got a comment, review, change request or commit.',
  highRiskApprovals: 'Their approvals followed by a change request, or by 3 or more comments, reviews, change requests and commits.',
  usefulnessSignals:
    "Their comments that were acted on: the review thread was resolved, or the PR's author committed within 2 days after it, and for a comment on a line of code, that commit changed the line. Each comment counts once.",
  commentsFollowedByAuthorCommit: "Their comments the PR's author committed within 2 days after.",
  resolvedThreadComments: 'Their comments in review threads that are now resolved.',
  prCount: "Others' PRs they commented on, reviewed or approved.",
} as const;
