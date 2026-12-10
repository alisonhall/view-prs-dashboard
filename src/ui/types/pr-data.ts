// Shapes of the PR data the UI reads, following
// src/schema/check-open-pr-updates.data.schema.json ($defs.prData and the
// defs it references). Grown as helpers convert to TypeScript
// (AI_MODERNIZATION_PLAN.md Phase 12B), so it lists only the fields that
// converted code reads. Every field is optional because the helpers stay
// defensive about older or partial data and test fixtures.

// A top-level PR comment ($defs.topLevelComment).
export interface PrComment {
  id?: string;
  authorLogin?: string;
  authorName?: string;
  createdAt?: string;
  body?: string;
  url?: string;
}

// A comment in a review thread ($defs.reviewThreadComment).
export interface ReviewThreadComment extends PrComment {
  state?: string;
  // Where the comment is in the diff ($defs.reviewThreadComment).
  path?: string;
  line?: number | null;
  originalLine?: number | null;
  // The logins the comment @-mentions (lower case), in place of its body
  // in the list's slim rows (PrData.detailSlim).
  mentions?: string[];
}

export interface ReviewThread {
  id?: string;
  isResolved?: boolean;
  isOutdated?: boolean;
  comments?: ReviewThreadComment[];
  participants?: string[];
  latestCommentAt?: string;
  resolvedByLogin?: string;
}

// One entry of a PR's activity lists ($defs.activityEvent; commentEvents
// use the comment subset of the same fields).
export interface PrActivityEvent {
  sourceId?: string;
  threadId?: string;
  occurredAt?: string;
  // The event's day (YYYY-MM-DD).
  date?: string;
  actor?: string;
  type?: string;
  channel?: string;
  body?: string;
  url?: string;
  conversationResolved?: boolean;
  state?: string;
  commitOid?: string;
  messageHeadline?: string;
  messageBody?: string;
}

// A day/actor/type bucket of activityTimeline ($defs.activityTimelineBucket).
export interface PrActivityTimelineBucket {
  events?: PrActivityEvent[];
}

// The data file stores label names as strings; `{ name }` objects (raw
// `gh` output) are accepted too.
export type PrLabel = string | { name?: string };

// A person as the data file records them ($defs.approver, and the login/
// name pair on the per-actor metrics rows).
export interface PrActor {
  login?: string;
  name?: string;
}

export interface PrApprover extends PrActor {
  approvedAt?: string;
}

// A submitted review ($defs.review). `author` is the raw `gh` shape some
// older rows still carry.
export interface PrReview {
  id?: string;
  authorLogin?: string;
  authorName?: string;
  author?: { name?: string };
  state?: string;
  submittedAt?: string;
  body?: string;
  url?: string;
  commitOid?: string;
}

// A commit on the PR branch ($defs.commit).
export interface PrCommit {
  oid?: string;
  committedAt?: string;
  messageHeadline?: string;
  messageBody?: string;
  authors?: PrActor[];
}

// The user's own notes on a PR (user-state schema's `notes`).
export interface PrNotesComment {
  id?: string;
  author?: string;
  tone?: "Positive" | "Negative" | "Neutral" | "";
  note?: string;
  // ISO date-times the server sets when it saves a comment; a comment not
  // yet saved has neither.
  createdAt?: string;
  updatedAt?: string;
}

// One of a PR's stories: a name (e.g. "US12345") and/or its URL.
export interface PrStory {
  name?: string;
  url?: string;
}

export interface PrNotes {
  comments?: PrNotesComment[];
  otherNotes?: string;
  prDifficulty?: string;
  stories?: PrStory[];
  analysisOfPr?: string;
}

// One approval as the insights script assessed it ($defs.metricsApproval).
export interface PrMetricsApproval extends PrActor {
  approvedAt?: string;
  mergeLeadMinutes?: number | null;
  commentCountAfterApproval?: number;
  reviewCountAfterApproval?: number;
  changeRequestCountAfterApproval?: number;
  commitCountAfterApproval?: number;
  riskyApproval?: boolean;
  highRiskApproval?: boolean;
}

// The per-PR `metrics` object (insights script output). Only the fields
// converted code reads are listed.
export interface PrMetrics {
  approvals?: PrMetricsApproval[];
  commentsByActor?: PrActor[];
  reviewsByActor?: PrActor[];
  counts?: {
    totalComments?: number;
    reviews?: number;
    approvals?: number;
  };
  conversationSummary?: {
    estimatedOpenConversations?: number;
    openThreads?: number;
    estimatedTotalConversations?: number;
    totalThreads?: number;
  };
  approvalSummary?: {
    riskyApprovals?: number;
    totalApprovals?: number;
    highRiskApprovals?: number;
  };
  commentUsefulnessSummary?: {
    usefulnessSignals?: number;
    commentsFollowedByAuthorCommit?: number;
    resolvedThreadCommentsOnOthersPrs?: number;
  };
}

export interface PrData {
  // "true"/"false" as stored (see isInReviewEnabled in useVisiblePrNumbers.tsx).
  inReview?: string | boolean;
  // Digits-only string in the data file; some callers pass a number.
  number?: string | number;
  title?: string;
  // The title with "[CHK:...]"/"[MRG:...]" markers appended.
  titleDisplay?: string;
  // The same two states as fields: checks PASS / FAIL / RUN / SKIP / NA,
  // and GitHub's `mergeable` as YES / NO / UNK (or its own value). Older
  // data only has the markers.
  checkState?: string;
  mergeState?: string;
  // Lines added / deleted: digits-only strings in the data file.
  additions?: string | number;
  deletions?: string | number;
  // Set by the server (app.js) on a PR whose change was detected but whose
  // full details are still queued to refresh; not in the data file.
  updatePending?: boolean;
  // Set by the server on an open/draft row its repo's live summary listed
  // (or, complete, no longer lists); not in the data file (DATA_SCHEMA.md,
  // live summary).
  live?: PrLiveState;
  sourceBranch?: string;
  targetBranch?: string;
  // A fork's PR: its branch isn't on the repo's remote (only when true).
  crossRepository?: boolean;
  // "YES" / "NO", and the approvals count as a digits-only string.
  approved?: string;
  approvalCount?: string | number;
  // The script's change status: "CHANGED", "NO_CHANGE" or "NO_ACTIVITY"
  // (older data wrote "CHANGED(<reasons>)"), and the change reasons as
  // "|"-separated tokens such as "commit|review" ("-" when none).
  status?: string;
  reason?: string;
  // The viewer's own last activity on the PR (README: "Your last
  // activity"); "" or "-" when there is none.
  baseline?: string;
  // The commits new since the baseline though dated before it (a commit's
  // date is when it was made, not pushed): pushed after it, by the branch's
  // push history; else after the commit the PR was at when a run first saw
  // the baseline, or after the one the viewer's latest review was on.
  commitsAfterReview?: string[];
  // The commit the PR was at when a run first saw the baseline (`at`), for
  // the commits pushed after it on a PR without push history.
  viewerSeenHead?: { at: string; oid: string };
  // How many commits the PR has, only when that's more than `commits`
  // holds: GitHub returns the newest 250 at most.
  commitTotalCount?: number;
  url?: string;
  author?: string;
  authorLogin?: string;
  approvers?: PrApprover[];
  assignees?: PrActor[];
  requestedReviewers?: PrActor[];
  // Teams asked for a review (rows fetched since it was kept).
  requestedTeams?: Array<{ slug?: string; name?: string }>;
  comments?: PrComment[];
  reviews?: PrReview[];
  commits?: PrCommit[];
  // ISO timestamps, or "" while the PR is open.
  closedAt?: string;
  mergedAt?: string;
  // When the PR last changed on GitHub (ISO, or "").
  sourceUpdatedAt?: string;
  // When the PR was created (ISO); missing on rows saved before 2026-11-13
  // (prCreatedAt falls back to the "opened" activity event).
  createdAt?: string;
  // When a PR opened as a draft was last marked ready for review (ISO).
  readyForReviewAt?: string;
  // When each reviewer was asked for a review, oldest first.
  reviewRequestTimes?: Array<{ login: string; requestedAt: string }>;
  metrics?: PrMetrics;
  // Older data kept notes on the row itself; current data has them on the
  // entry (PrEntry.notes).
  notes?: PrNotes;
  labels?: PrLabel[];
  viewerLogin?: string;
  reviewThreads?: ReviewThread[];
  commentEvents?: PrActivityEvent[];
  activityEvents?: PrActivityEvent[];
  activityTimeline?: PrActivityTimelineBucket[];
  // The list's rows carry the four fields above without their text (no
  // comment bodies, commit messages or links; the timeline empty):
  // usePrDetail fetches the rest where one PR is shown in full. The
  // version moves when the detail does, the text included.
  detailSlim?: boolean;
  detailVersion?: string;
  // A text summary of the timeline, shown when it has no buckets.
  activityTimelineSummary?: string;
  // Digits-only string in the data file.
  openConversationCount?: string | number;
  viewedFilesSummary?: string;
  // Digits-only strings in the data file ($defs.numericString); numbers are
  // accepted too, since every reader coerces.
  viewedFilesCount?: string | number;
  changedFilesCount?: string | number;
}

// An open/draft row's place in its repo's latest live summary (the
// server's GraphQL listing with each quick check).
export interface PrLiveState {
  // GitHub's updatedAt for the PR when listed.
  updatedAt?: string;
  // GitHub has activity the row's full refresh hasn't fetched yet.
  detailsBehind?: boolean;
  // false: a complete listing after the row's refresh didn't have it
  // (merged or closed since).
  stillOpen?: boolean;
}

// One entry of the data file's top-level `byPrNumber` map ($defs.byPrEntry):
// the PR's data plus where it came from.
export interface PrEntry {
  prNumber?: string;
  repo?: string;
  section?: "open" | "draft" | "closed" | "merged";
  updatedAt?: string;
  rowOrder?: number | string;
  // When the script last fetched the row's details, and its CI and
  // mergeability (a run reusing an unchanged open row fetches only those);
  // missing on older rows.
  fetchedAt?: string;
  ciFetchedAt?: string;
  data?: PrData;
  // Copied from the user state onto the entry by the server when it builds
  // the /view-prs/data payload (app.js); not stored in the data file.
  notes?: PrNotes;
  // A merged or closed PR past the archive cutoff, from the archive file
  // (GET /view-prs/archive): the page has it only when it asked for it
  // (PrArchiveContext).
  archived?: boolean;
}

// The archived PRs (merged and closed ones past the cutoff, which /data
// goes without): how many by section, the newest time any of their events
// can be at (the later of each one's merge or close and its last fetch),
// and a version that moves when they change.
export interface ArchiveSummary {
  version?: string;
  merged?: number;
  closed?: number;
  newestEventAt?: string;
  // Each repo's archived authors and labels, once each (the table's Author
  // and Label lists offer those only archived PRs have).
  authors?: Array<{ repo?: string; login?: string; name?: string }>;
  labels?: Array<{ repo?: string; name?: string }>;
}

// The data file's top-level `lastRun` (the last script run of any kind)
// and `lastFullRun` (the last run of a whole repo) records.
export interface LastRun {
  repo?: string;
  updatedAt?: string;
}

// repo -> PR number -> value (PrDataPayload's ackByRepo/reverifyByRepo/
// flaggedByRepo/inReviewByRepo).
export type PrFlagsByRepo = Record<string, Record<string, string | boolean | undefined> | undefined>;

// A person (data/actors.json): an id that's never a login ("actor:alice"),
// the name to show (empty for none), and every login that's them - the
// first their main one.
export interface PrPerson {
  id: string;
  name: string;
  logins: string[];
}

// The /view-prs/data response: the data file plus the server's additions.
// Only the fields converted code reads are listed.
export interface PrDataPayload {
  ok?: boolean;
  error?: string;
  byPrNumber?: Record<string, PrEntry>;
  lastRun?: LastRun | null;
  // Which rows "Last run rows" shows: those with its updatedAt. A run of
  // chosen PRs (a fast-follow, the refresh after an Ack) moves lastRun but
  // not this.
  lastFullRun?: LastRun | null;
  // Each repo's: the global ones above are only the latest repo's.
  lastRunByRepo?: Record<string, LastRun | undefined>;
  lastFullRunByRepo?: Record<string, LastRun | undefined>;
  dataMeta?: PrDataMeta | null;
  scheduler?: unknown;
  // Each person's id -> their name, or the id itself when they have none
  // (ActorsMap).
  actorsMap?: Record<string, string | undefined>;
  // The people (Settings › People): each one's id and logins.
  actors?: PrPerson[];
  // A person removed while another kept one of their logins (merged in
  // Settings › People): their old id -> the other's, so picks under it
  // still mean them.
  actorIdMoves?: Record<string, string>;
  // The configured viewer login (see deriveViewerContext).
  viewerLogin?: string;
  // Per-PR row versions, for polling deltas (see PrManifest).
  dataManifest?: PrManifest;
  // The archived PRs, which the rows go without (ArchiveSummary).
  archiveSummary?: ArchiveSummary;
  // The user state's per-repo maps, repo -> PR number -> value: ack
  // values are strings, flagged/in review are booleans.
  ackByRepo?: PrFlagsByRepo;
  reverifyByRepo?: PrFlagsByRepo;
  flaggedByRepo?: PrFlagsByRepo;
  inReviewByRepo?: PrFlagsByRepo;
  // Every Ack of a PR, oldest first: repo -> PR number -> times. The
  // current Ack (ackByRepo) is the last; Clear Ack takes it back out, new
  // activity clearing it keeps it.
  ackHistoryByRepo?: Record<string, Record<string, string[] | undefined> | undefined>;
  // Threads you confirmed were handled after someone else resolved them:
  // repo -> PR number -> thread id -> the thread's signature then
  // (threadCheckSignature).
  threadChecksByRepo?: ThreadChecksByRepo;
  // The custom sections each PR was added to, by id: repo -> PR number -> ids.
  customSectionsByRepo?: Record<string, Record<string, string[]>>;
}

export type ThreadChecksByRepo = Record<string, Record<string, Record<string, string | undefined> | undefined> | undefined>;

// A repo's live summary state (dataMeta.liveSummary): when its open PRs
// were last listed, the last failure, and how often it's listed (null when
// it isn't checked in the background).
export interface RepoLiveSummaryMeta {
  checkedAt?: string | null;
  complete?: boolean;
  lastError?: string | null;
  lastErrorAt?: string | null;
  quickCheckIntervalMs?: number | null;
}

// A repo checked in the background: its quick check's interval, and until
// when its background updates are paused (its circuit breaker is open
// after repeated failures; null when not).
export interface RepoBackgroundUpdatesMeta {
  quickCheckIntervalMs?: number | null;
  pausedUntil?: string | null;
}

export interface PrDataMeta {
  dataVersion?: string;
  liveSummary?: Record<string, RepoLiveSummaryMeta | undefined>;
  // Every repo checked in the background (listed or not); a repo missing
  // from it isn't. Absent from older servers.
  backgroundUpdates?: Record<string, RepoBackgroundUpdatesMeta | undefined>;
  // Which repos and PRs are in view (the server's sources file); null
  // before it's seeded, absent from older servers.
  sources?: PrSources | null;
}

// A repo followed as a whole: its recent PRs, or only the numbers listed.
export interface PrSubscription {
  repo: string;
  mode: 'recent' | 'numbers';
  numbers?: string[];
  host?: string;
}

// A PR added on its own, by URL.
export interface PrTrackedPr {
  repo: string;
  number: string;
  url?: string;
  host?: string;
  addedAt?: string;
}

// A branch tracked without a PR (picked from a clone's local branches):
// base overrides the repo's default branch as what it's compared with.
export interface PrTrackedBranch {
  repo: string;
  branch: string;
  base?: string;
  note?: string;
  addedAt?: string;
  // An open PR it was taken back from (the conversion's Undo): that PR
  // doesn't turn it into a PR again.
  prDismissed?: string;
}

// A tracked branch that became its PR, kept so it can be tracked again if
// the PR is closed without merging.
export interface PrConvertedBranch extends PrTrackedBranch {
  number: string;
  convertedAt: string;
  addedTo?: 'trackedPrs' | 'numbers';
}

export interface PrSources {
  subscriptions: PrSubscription[];
  trackedPrs: PrTrackedPr[];
  trackedBranches?: PrTrackedBranch[];
  convertedBranches?: PrConvertedBranch[];
  // PRs fetched on their own that their last run couldn't fetch:
  // "repo#number" => since when.
  unreachable?: Record<string, string>;
  // Repos VIEW_PRS_AUTO_REPOS fetches in full whatever the file says.
  envRepos?: string[];
  // When it started empty because the file was lost, and where an
  // unreadable one was kept: until the next change.
  lost?: { at: string; asidePath?: string };
}

// What polling compares to find changed PRs: per PR, a version string of
// its whole entry plus where it lives.
export interface PrManifestEntry {
  rowVersion: string;
  repo: string;
  section: string;
  updatedAt: string;
}

export type PrManifest = Record<string, PrManifestEntry>;
