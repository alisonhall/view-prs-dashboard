/**
 * AuthorWrittenCommentsSection - every comment the selected author wrote
 * on stored PRs (top-level and in review threads), each with its thread
 * for context (PersonCommentList).
 *
 * - Collapsed at first: opening it fetches the text (the list's rows go
 *   without it), for the PRs with their newest comments first, a page of
 *   PRs at a time (Show more).
 * - `Whose PRs`: everyone's, others' or their own. `Where`: all, in
 *   review threads, or top-level. A search box narrows to comments whose
 *   text has the words.
 * - In the stats' range (Last 90 days or All time), by when written.
 *
 * Nothing without a selected author or when they've written no comments.
 *
 * @module components/AuthorWrittenCommentsSection
 */

import { useEffect, useMemo, useState } from 'react';
import { usePrData } from '../state/PrDataContext';
import { useActorIdentity } from '../state/ActorIdentityContext';
import { usePrDetails } from '../state/usePrDetails';
import { collectPersonComments, type PersonCommentKind } from '../helpers/person-comments.helpers.ts';
import { buildPrEntryKey } from '../helpers/pr-entry-keys.helpers.ts';
import { AUTHOR_STATS_RANGE_DAYS, authorStatsRangeStart, type AuthorStatsRange } from '../helpers/author-stats.helpers.ts';
import { readStoredRange } from './AuthorStatsSection';
import { PersonCommentList } from './PersonCommentList';
import { Button } from './ui/Button';
import { Chip, ChipGroup } from './ui/Chip';

// PRs whose comments load at a time.
export const AUTHOR_COMMENTS_PAGE = 25;

type Whose = 'all' | 'others' | 'own';
type Where = 'all' | PersonCommentKind;

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function AuthorWrittenCommentsSection() {
  const { payload, selectedAuthorLogin } = usePrData();
  const { normalizeActorLogin, getPreferredActorKey } = useActorIdentity();
  const [open, setOpen] = useState(false);
  const [range, setRange] = useState<AuthorStatsRange>(readStoredRange);
  const [whose, setWhose] = useState<Whose>('all');
  const [where, setWhere] = useState<Where>('all');
  const [search, setSearch] = useState('');
  const [pages, setPages] = useState(1);
  // Back to the first page for another author or filter.
  useEffect(() => setPages(1), [selectedAuthorLogin, whose, where, range]);
  const start = Number.isFinite(authorStatsRangeStart(range, Date.now())) ? new Date(authorStatsRangeStart(range, Date.now())).toISOString() : '';

  // From the list's rows (no text yet): the PRs they commented on, newest
  // comment first, with how many comments each.
  const prs = useMemo(() => {
    const person = String(selectedAuthorLogin || '');
    if (!person) return [];
    const found: Array<{ key: string; latest: string; count: number }> = [];
    Object.values(payload?.byPrNumber || {}).forEach((entry) => {
      const data = entry?.data || {};
      const own = String(getPreferredActorKey(data.authorLogin, data.author) || '') === person;
      if ((whose === 'own' && !own) || (whose === 'others' && own)) return;
      const times = (Array.isArray(data.commentEvents) ? data.commentEvents : [])
        .filter((event) => {
          if (normalizeActorLogin(event?.actor) !== person) return false;
          if (event?.channel !== 'thread' && event?.channel !== 'top-level') return false;
          if (where !== 'all' && event.channel !== where) return false;
          return !start || String(event?.occurredAt || '') >= start;
        })
        .map((event) => String(event?.occurredAt || ''));
      if (!times.length) return;
      found.push({ key: buildPrEntryKey(entry?.repo, entry?.prNumber || data.number), latest: [...times].sort().pop() ?? '', count: times.length });
    });
    return found.sort((a, b) => b.latest.localeCompare(a.latest));
  }, [payload, selectedAuthorLogin, whose, where, start, normalizeActorLogin, getPreferredActorKey]);

  const totalComments = prs.reduce((sum, pr) => sum + pr.count, 0);
  const shownPrs = prs.slice(0, pages * AUTHOR_COMMENTS_PAGE);
  const keys = useMemo(() => shownPrs.map((pr) => pr.key), [shownPrs]);
  const details = usePrDetails(keys, open);

  const comments = useMemo(() => {
    if (!open) return [];
    const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return collectPersonComments(details.loaded, String(selectedAuthorLogin || ''), normalizeActorLogin, {
      start,
      kinds: where === 'all' ? undefined : [where],
      getPreferredActorKey,
    }).filter((comment) => words.every((word) => comment.body.toLowerCase().includes(word)));
  }, [open, details.loaded, selectedAuthorLogin, normalizeActorLogin, getPreferredActorKey, start, where, search]);

  // Anything at all, whatever the filters: else the section isn't shown.
  const hasAny = useMemo(() => {
    const person = String(selectedAuthorLogin || '');
    return Boolean(person) &&
      Object.values(payload?.byPrNumber || {}).some((entry) =>
        (entry?.data?.commentEvents || []).some(
          (event) => normalizeActorLogin(event?.actor) === person && (event?.channel === 'thread' || event?.channel === 'top-level'),
        ),
      );
  }, [payload, selectedAuthorLogin, normalizeActorLogin]);

  if (!hasAny) return null;

  const rangeWords = range === 'all' ? 'all time' : `the last ${AUTHOR_STATS_RANGE_DAYS} days`;
  const filtering = search.trim() !== '';

  return (
    <section className="author-insights-section author-written-comments" aria-label="Their comments">
      <details open={open} onToggle={(event) => setOpen((event.currentTarget as HTMLDetailsElement).open)}>
        <summary className="author-written-comments-summary">
          <h3>Their comments on PRs</h3>
          <span className="author-written-comments-count">
            {plural(totalComments, 'comment')} on {plural(prs.length, 'PR')}, {rangeWords}
          </span>
        </summary>
        <div className="author-written-comments-controls">
          <ChipGroup label="Whose PRs">
            <Chip pressed={whose === 'all'} onClick={() => setWhose('all')}>
              Any PR
            </Chip>
            <Chip pressed={whose === 'others'} onClick={() => setWhose('others')}>
              Others&apos; PRs
            </Chip>
            <Chip pressed={whose === 'own'} onClick={() => setWhose('own')}>
              Their own PRs
            </Chip>
          </ChipGroup>
          <ChipGroup label="Where">
            <Chip pressed={where === 'all'} onClick={() => setWhere('all')}>
              All comments
            </Chip>
            <Chip pressed={where === 'thread'} onClick={() => setWhere('thread')}>
              On code
            </Chip>
            <Chip pressed={where === 'top-level'} onClick={() => setWhere('top-level')}>
              Top-level
            </Chip>
          </ChipGroup>
          <ChipGroup label="Written in">
            <Chip pressed={range === '90d'} onClick={() => setRange('90d')}>
              Last {AUTHOR_STATS_RANGE_DAYS} days
            </Chip>
            <Chip pressed={range === 'all'} onClick={() => setRange('all')}>
              All time
            </Chip>
          </ChipGroup>
          <label className="ui-field author-written-comments-search">
            Search their comments
            <input type="search" value={search} onChange={(event) => setSearch(event.target.value)} />
          </label>
        </div>
        {prs.length === 0 ? (
          <p className="stat-card-detail">No comments like that in {rangeWords}.</p>
        ) : details.failed ? (
          <p className="stat-card-detail">
            Couldn&apos;t load the comments.{' '}
            <button type="button" className="ui-link-button" onClick={details.retry}>
              Try again
            </button>
          </p>
        ) : (
          <>
            {comments.length > 0 && <PersonCommentList comments={comments} label="Their comments" />}
            {details.loading && (
              <p className="stat-card-detail" role="status">
                Loading the comments...
              </p>
            )}
            {!details.loading && comments.length === 0 && (
              <p className="stat-card-detail">{filtering ? 'No loaded comment has those words.' : 'No comment text stored for these PRs.'}</p>
            )}
            {!details.loading && shownPrs.length < prs.length && (
              <div className="author-written-comments-more">
                <span className="stat-card-detail">
                  Showing comments on {shownPrs.length} of {plural(prs.length, 'PR')}
                  {filtering ? ' (search covers those)' : ''}.
                </span>
                <Button onClick={() => setPages((count) => count + 1)}>Show more</Button>
              </div>
            )}
          </>
        )}
      </details>
    </section>
  );
}
