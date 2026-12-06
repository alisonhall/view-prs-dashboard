/**
 * AuthorStatsSection - the Authors view's stats for the selected author,
 * from their stored PRs (buildAuthorStats): the median wait for a first
 * review and to merge, the median size, how often reviewers asked for
 * changes, and who reviewed them most (each opens on Authors).
 *
 * - Each card's label says how it's worked out on hover and focus.
 * - Under each number, the same across every author's PRs ("Team: 6h"),
 *   so it says whether that's fast or slow.
 * - "Show PRs" lists the PRs behind the number, longest wait (or biggest)
 *   first, each with its value and View in table.
 * - Under a median, the slowest 1 in 10 once there are 5 or more PRs.
 * - Review rounds (a new round after each push that follows a review),
 *   comments received (median per PR) and the share of review threads
 *   resolved, each with the team's and the PRs behind it.
 * - "Their reviews of others": how many PRs they reviewed, how soon they
 *   first responded, how those reviews ended, and whose PRs they review most.
 * - "Over time": their PRs by the month opened; "By size": how long small,
 *   medium and large ones waited. Each as a table with bars.
 * - "Last 90 days" or "All time": PRs opened in the range, for the author
 *   and the team alike. The choice is kept in this browser.
 *
 * Nothing without a selected author, or when they have neither PRs nor
 * reviews stored; with none in the range, it says so beside the range switch.
 *
 * @module components/AuthorStatsSection
 */

import { useMemo } from 'react';
import { usePrData } from '../state/PrDataContext';
import { useActorIdentity } from '../state/ActorIdentityContext';
import {
  buildAuthorStats,
  formatWait,
  type AuthorReviewerCount,
  type AuthorStatSource,
} from '../helpers/author-stats.helpers.ts';
import { AuthorPrLinkRow, authorPrRowKey } from './AuthorPrLinkRow';
import { createPrUserInitialsHelpers } from '../helpers/pr-user-initials.helpers.ts';
import { AuthorLink } from './AuthorLink';
import { Avatar } from './ui/Avatar';
import { localMonthOf, partialStartMonth } from '../helpers/stats-period.helpers.ts';
import { useStatsRange } from '../state/useStatsRange';
import { useStatsSkip } from '../state/useStatsSkip';
import { useTabState } from '../state/TabStateContext';
import { StatsRangeChips } from './StatsRangeChips';
import { Tooltip } from './ui/Tooltip';

const { getUserInitials } = createPrUserInitialsHelpers();

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const formatLines = (lines: number) => `${Math.round(lines).toLocaleString()} lines`;
const formatShare = (part: number) => `${Math.round(part * 100)}%`;
// "median, over 13 PRs; 2 still waiting, longest 5 days".
const describeFirstResponse = (prs: number, waiting: { prs: number; longestMs: number | null }) => {
  const median = prs ? `median, over ${plural(prs, 'PR')}` : 'No responses yet';
  if (!waiting.prs) return median;
  return `${median}; ${waiting.prs} still waiting${waiting.longestMs === null ? '' : `, longest ${formatWait(waiting.longestMs)}`}`;
};

// "2", "1.5": medians of counts.
const formatCount = (value: number) => String(Math.round(value * 10) / 10);

// The range Review stats and the Authors view share (useStatsRange).
export { STATS_RANGE_STORAGE_KEY as AUTHOR_STATS_RANGE_STORAGE_KEY } from '../state/useStatsRange';

export const AUTHOR_STATS_EXPLANATIONS = {
  firstReview:
    "The median time from a PR being ready for review (opened, or marked ready if it was a draft) to the first response from someone else - a review, or a comment top-level or in a review thread; bots left out - over their PRs that have one. Their open PRs with no response yet are counted beside it, as still waiting. With 'Leave weekends out of waits', Saturdays and Sundays don't count.",
  merge: "The median time from a PR being ready for review to it being merged, over their merged PRs. With 'Leave weekends out of waits', Saturdays and Sundays don't count.",
  size: 'The median lines added plus lines deleted, over their PRs whose size is known.',
  changesRequested: 'How many of their reviewed PRs had at least one "changes requested" review from a person.',
  reviewRounds:
    'How many rounds of review their reviewed PRs took (median): a new round starts with a review after they pushed commits since the last one. Reviews by bots are left out.',
  commentsReceived:
    'Comments other people left on their PRs (top-level and in review threads; bots left out): the median per PR, and in all.',
  threadsResolved: 'Of the review threads other people started on their PRs, how many are resolved now.',
  reviewers: 'Who reviewed the most of their PRs (any review counts, once per PR; bots left out).',
  team: 'The same, worked out over every author\'s PRs in the range.',
  teamFirstResponse: "The same over every reviewer's first review or comment on every PR in the range.",
  slowest: '1 in 10 of these PRs took longer than this (shown with 5 or more PRs), so a few stuck PRs don\'t hide behind a good median.',
  given: "Other people's PRs they reviewed or commented on (once per PR), opened in the range.",
  firstResponse:
    "The median time from a PR being ready for review to their first review of it or comment on it, over the other people's PRs they responded to. From when they were asked: Response time and queue, in Review stats. With 'Leave weekends out of waits', Saturdays and Sundays don't count.",
  reviewsMostFor: 'Whose PRs they reviewed the most (once per PR).',
  months:
    "Their PRs by the month they were opened: how many, and the median wait for a first response and to merge. This month isn't over yet, so it says so far: its count is still growing, and its slow PRs may not have merged yet. A month the dates start partway through says from which day.",
  bySize: 'Their PRs by lines added plus deleted: the median wait for a first response and to merge for each size.',
};

interface StatCardProps {
  label: string;
  explanation: string;
  value: string;
  detail: string;
  team?: string;
  teamExplanation?: string;
  // The slowest 1 in 10, formatted.
  slowest?: string;
  sources: AuthorStatSource[];
  formatSource: (value: number) => string;
}

function StatCard({ label, explanation, value, detail, team, teamExplanation, slowest, sources, formatSource }: StatCardProps) {
  return (
    <div className="stat-card" role="group" aria-label={label}>
      <Tooltip content={explanation} focusTarget>
        <span className="stats-explained stat-card-label">{label}</span>
      </Tooltip>
      <span className="stat-card-value">{value}</span>
      <span className="stat-card-detail">{detail}</span>
      {team && (
        <Tooltip content={teamExplanation ?? AUTHOR_STATS_EXPLANATIONS.team} focusTarget>
          <span className="stat-card-detail author-stats-team">Team: {team}</span>
        </Tooltip>
      )}
      {slowest && (
        <Tooltip content={AUTHOR_STATS_EXPLANATIONS.slowest} focusTarget>
          <span className="stat-card-detail author-stats-slowest">1 in 10 over {slowest}</span>
        </Tooltip>
      )}
      {sources.length > 0 && (
        <details className="stats-sources author-stats-sources">
          <summary>Show PRs ({sources.length})</summary>
          <ul className="author-stats-source-list">
            {sources.map((source) => (
              <AuthorPrLinkRow key={authorPrRowKey(source.entry)} entry={source.entry} detail={formatSource(source.value)} />
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

// People with a count each (top reviewers, whose PRs they review), each
// opening on Authors.
function PeopleCard({ label, explanation, people, empty }: { label: string; explanation: string; people: AuthorReviewerCount[]; empty: string }) {
  const { payload } = usePrData();
  const { resolveActorDisplayName, loginOfActorKey, getEffectiveViewerKey, normalizeActorLogin } = useActorIdentity();
  const actorsMap = payload?.actorsMap || {};
  const viewerKey = getEffectiveViewerKey({});
  return (
    <div className="stat-card" role="group" aria-label={label}>
      <Tooltip content={explanation} focusTarget>
        <span className="stats-explained stat-card-label">{label}</span>
      </Tooltip>
      {people.length === 0 ? (
        <span className="stat-card-detail">{empty}</span>
      ) : (
        <ul className="author-stats-reviewers">
          {people.map(({ login: key, prs }) => {
            const login = loginOfActorKey(key);
            const name = resolveActorDisplayName(key, actorsMap) || login;
            const isViewer = Boolean(viewerKey) && normalizeActorLogin(key).toLowerCase() === viewerKey;
            return (
              <li key={key}>
                <AuthorLink login={key} fallbackName={name} className="author-stats-reviewer">
                  <Avatar initials={getUserInitials(name, login)} login={login} isViewer={isViewer} size="sm" />
                  <span>{name}</span>
                </AuthorLink>
                <span className="author-stats-reviewer-count">{plural(prs, 'PR')}</span>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

interface BarRow {
  label: string;
  prs: number;
  firstReviewMs: number | null;
  mergeMs: number | null;
}

// A wait with a bar as long as its share of the column's longest.
function WaitBar({ value, longest }: { value: number | null; longest: number }) {
  if (value === null) return <span className="author-stats-bar-empty">-</span>;
  const width = longest > 0 ? Math.max(2, (value / longest) * 100) : 0;
  return (
    <span className="author-stats-bar-cell">
      <span className="author-stats-bar" aria-hidden="true">
        <span className="author-stats-bar-fill" style={{ width: `${width}%` }} />
      </span>
      <span className="author-stats-bar-value">{formatWait(value)}</span>
    </span>
  );
}

function BarsTable({
  title,
  explanation,
  firstColumn,
  rows,
  empty,
}: {
  title: string;
  explanation: string;
  firstColumn: string;
  rows: BarRow[];
  empty: string;
}) {
  const longest = (pick: (row: BarRow) => number | null) => Math.max(0, ...rows.map(pick).filter((value): value is number => value !== null));
  const longestFirstReview = longest((row) => row.firstReviewMs);
  const longestMerge = longest((row) => row.mergeMs);
  return (
    <div className="stat-card author-stats-table-card" role="group" aria-label={title}>
      <Tooltip content={explanation} focusTarget>
        <span className="stats-explained stat-card-label">{title}</span>
      </Tooltip>
      {rows.length === 0 ? (
        <span className="stat-card-detail">{empty}</span>
      ) : (
      <table className="author-stats-table">
        <thead>
          <tr>
            <th scope="col">{firstColumn}</th>
            <th scope="col">PRs</th>
            <th scope="col">First response</th>
            <th scope="col">Time to merge</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.label}>
              <th scope="row">{row.label}</th>
              <td>{row.prs}</td>
              <td>
                <WaitBar value={row.firstReviewMs} longest={longestFirstReview} />
              </td>
              <td>
                <WaitBar value={row.mergeMs} longest={longestMerge} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      )}
    </div>
  );
}

const MONTH_FORMAT = new Intl.DateTimeFormat(undefined, { month: 'short', year: 'numeric' });
const formatMonth = (month: string) => {
  const [year, monthNumber] = month.split('-').map(Number);
  return MONTH_FORMAT.format(new Date(year ?? 1970, (monthNumber ?? 1) - 1, 1));
};

export function AuthorStatsSection() {
  const { payload, selectedAuthorLogin, setStatsViewState } = usePrData();
  const { setActiveDataTab } = useTabState();
  const { getPreferredActorKey } = useActorIdentity();
  const range = useStatsRange();
  const { keep, skipWeekends } = useStatsSkip();
  const rows = useMemo(() => keep(Object.values(payload?.byPrNumber || {})), [payload, keep]);
  // Any of their PRs, or a review of someone else's, stored at all.
  const hasAnything = useMemo(
    () =>
      rows.some((entry) => {
        const data = entry?.data || {};
        if (getPreferredActorKey(data.authorLogin, data.author) === selectedAuthorLogin) return true;
        // Or a review of, or comment on, someone else's (their response
        // counts either).
        return (
          (Array.isArray(data.reviews) ? data.reviews : []).some(
            (review) => getPreferredActorKey(review?.authorLogin, review?.authorName) === selectedAuthorLogin,
          ) || (Array.isArray(data.commentEvents) ? data.commentEvents : []).some((event) => getPreferredActorKey(event?.actor) === selectedAuthorLogin)
        );
      }),
    [rows, selectedAuthorLogin, getPreferredActorKey],
  );
  const stats = useMemo(
    () => buildAuthorStats(rows, selectedAuthorLogin, getPreferredActorKey, { since: range.since, until: range.until, skipWeekends }),
    [rows, selectedAuthorLogin, getPreferredActorKey, range.since, range.until, skipWeekends],
  );

  if (!selectedAuthorLogin || !hasAnything) {
    return null;
  }

  const { team, p90, given } = stats;
  // Review stats with only them picked, in the same dates.
  const showTheirReviewing = () => {
    setStatsViewState({ reviewers: [selectedAuthorLogin] });
    setActiveDataTab('review-stats');
  };
  const changesShare = stats.reviewedPrs ? stats.changesRequestedPrs / stats.reviewedPrs : null;
  const rangeWords = range.kind === 'all' ? 'stored' : `opened ${range.words}`;
  const thisMonth = localMonthOf();
  const partialStart = partialStartMonth(range.startDate);
  // A month cut short: by the range's start, or by today.
  const monthNote = (month: string) =>
    [partialStart?.month === month ? `from ${partialStart.from}` : '', month === thisMonth ? 'so far' : '']
      .filter(Boolean)
      .map((words) => ` (${words})`)
      .join('');

  return (
    <section className="author-insights-section author-stats" aria-label="Stats">
      <div className="author-stats-heading">
        <h3>{stats.prs ? `Across their ${plural(stats.prs, 'PR')} ${rangeWords}` : `No PRs ${rangeWords}`}</h3>
        <StatsRangeChips range={range} />
        <button type="button" className="ui-link-button author-stats-to-review" onClick={showTheirReviewing}>
          Their reviewing in Review stats
        </button>
      </div>
      {stats.prs > 0 && (
        <div className="stats-grid author-stats-grid">
          <StatCard
            label="First response"
            explanation={AUTHOR_STATS_EXPLANATIONS.firstReview}
            value={stats.firstReviewMs === null ? '-' : formatWait(stats.firstReviewMs)}
            detail={describeFirstResponse(stats.firstReviewPrs, stats.stillWaiting)}
            team={team.firstReviewMs === null ? undefined : formatWait(team.firstReviewMs)}
            slowest={p90.firstReviewMs === null ? undefined : formatWait(p90.firstReviewMs)}
            sources={stats.sources.firstReview}
            formatSource={formatWait}
          />
          <StatCard
            label="Time to merge"
            explanation={AUTHOR_STATS_EXPLANATIONS.merge}
            value={stats.mergeMs === null ? '-' : formatWait(stats.mergeMs)}
            detail={stats.mergedPrs ? `median, over ${plural(stats.mergedPrs, 'merged PR')}` : 'No merged PRs yet'}
            team={team.mergeMs === null ? undefined : formatWait(team.mergeMs)}
            slowest={p90.mergeMs === null ? undefined : formatWait(p90.mergeMs)}
            sources={stats.sources.merge}
            formatSource={formatWait}
          />
          <StatCard
            label="Size"
            explanation={AUTHOR_STATS_EXPLANATIONS.size}
            value={stats.size === null ? '-' : formatLines(stats.size)}
            detail={stats.sizedPrs ? `median, over ${plural(stats.sizedPrs, 'PR')}` : 'No sizes known yet'}
            team={team.size === null ? undefined : formatLines(team.size)}
            slowest={p90.size === null ? undefined : formatLines(p90.size)}
            sources={stats.sources.size}
            formatSource={formatLines}
          />
          <StatCard
            label="Changes requested"
            explanation={AUTHOR_STATS_EXPLANATIONS.changesRequested}
            value={changesShare === null ? '-' : formatShare(changesShare)}
            detail={stats.reviewedPrs ? `${stats.changesRequestedPrs} of ${plural(stats.reviewedPrs, 'reviewed PR')}` : 'No reviewed PRs yet'}
            team={team.changesRequestedShare === null ? undefined : formatShare(team.changesRequestedShare)}
            sources={stats.sources.changesRequested}
            formatSource={() => ''}
          />
          <StatCard
            label="Review rounds"
            explanation={AUTHOR_STATS_EXPLANATIONS.reviewRounds}
            value={stats.reviewRounds === null ? '-' : formatCount(stats.reviewRounds)}
            detail={
              stats.reviewedPrs
                ? `median, over ${plural(stats.reviewedPrs, 'reviewed PR')}; ${stats.multiRoundPrs} took more than one`
                : 'No reviewed PRs yet'
            }
            team={team.reviewRounds === null ? undefined : formatCount(team.reviewRounds)}
            sources={stats.sources.reviewRounds}
            formatSource={(value) => plural(value, 'round')}
          />
          <StatCard
            label="Comments received"
            explanation={AUTHOR_STATS_EXPLANATIONS.commentsReceived}
            value={stats.commentsPerPr === null ? '-' : `${formatCount(stats.commentsPerPr)} per PR`}
            detail={`median; ${plural(stats.commentsReceived, 'comment')} in all`}
            team={team.commentsReceived === null ? undefined : `${formatCount(team.commentsReceived)} per PR`}
            sources={stats.sources.comments}
            formatSource={(value) => plural(value, 'comment')}
          />
          <StatCard
            label="Threads resolved"
            explanation={AUTHOR_STATS_EXPLANATIONS.threadsResolved}
            value={stats.threads ? formatShare(stats.resolvedThreads / stats.threads) : '-'}
            detail={stats.threads ? `${stats.resolvedThreads} of ${plural(stats.threads, 'thread')}` : 'No review threads yet'}
            team={team.resolvedShare === null ? undefined : formatShare(team.resolvedShare)}
            sources={stats.sources.threads}
            formatSource={(value) => (value ? `${value} unresolved` : 'all resolved')}
          />
          <PeopleCard
            label="Reviewed most by"
            explanation={AUTHOR_STATS_EXPLANATIONS.reviewers}
            people={stats.topReviewers}
            empty="No reviews yet"
          />
        </div>
      )}
      {stats.prs > 0 && (
        <div className="author-stats-tables">
          <BarsTable
            title="Over time"
            explanation={AUTHOR_STATS_EXPLANATIONS.months}
            firstColumn="Month"
            rows={stats.months.map((month) => ({ ...month, label: `${formatMonth(month.month)}${monthNote(month.month)}` }))}
            empty="No opening dates known"
          />
          <BarsTable title="By size" explanation={AUTHOR_STATS_EXPLANATIONS.bySize} firstColumn="Size" rows={stats.bySize} empty="" />
        </div>
      )}
      {given.prs > 0 && (
        <>
          <h4 className="author-stats-subheading">Their reviews of others</h4>
          <div className="stats-grid author-stats-grid">
            <div className="stat-card" role="group" aria-label="PRs responded to">
              <Tooltip content={AUTHOR_STATS_EXPLANATIONS.given} focusTarget>
                <span className="stats-explained stat-card-label">PRs responded to</span>
              </Tooltip>
              <span className="stat-card-value">{given.prs}</span>
              <span className="stat-card-detail">
                approved {given.approvedPrs}, asked for changes on {given.changesRequestedPrs}
              </span>
            </div>
            <StatCard
              label="Their response time"
              explanation={AUTHOR_STATS_EXPLANATIONS.firstResponse}
              value={given.firstResponseMs === null ? '-' : formatWait(given.firstResponseMs)}
              detail={given.firstResponsePrs ? `median, over ${plural(given.firstResponsePrs, 'PR')}` : 'No times known'}
              team={given.teamFirstResponseMs === null ? undefined : formatWait(given.teamFirstResponseMs)}
              teamExplanation={AUTHOR_STATS_EXPLANATIONS.teamFirstResponse}
              slowest={given.firstResponseP90 === null ? undefined : formatWait(given.firstResponseP90)}
              sources={given.sources}
              formatSource={formatWait}
            />
            <PeopleCard
              label="Reviews most for"
              explanation={AUTHOR_STATS_EXPLANATIONS.reviewsMostFor}
              people={given.topAuthors}
              empty="No one yet"
            />
          </div>
        </>
      )}
    </section>
  );
}
