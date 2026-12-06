/** @jest-environment jsdom */

const { render, screen, within, fireEvent } = require('@testing-library/react');
require('@testing-library/jest-dom');
const { AuthorStatsSection } = require('./AuthorStatsSection');
const { PrDataProvider } = require('../state/PrDataProvider');
const { initialStatsRangeDates } = require('../state/useStatsRange');
const { StoredPrRepoNamesProvider } = require('../state/RowRepoNamesContext');
const { OPEN_AUTHOR_EVENT } = require('../state/useOpenAuthor');
const { AUTHOR_STATS_RANGE_STORAGE_KEY } = require('./AuthorStatsSection');
const { TabStateContext } = require('../state/TabStateContext');
const { StatsSkipControls } = require('./StatsSkipControls');
const { STATS_SKIP_STORAGE_KEY } = require('../state/useStatsSkip');
const { createPrDataProbe } = require('../test-fixtures/pr-data-probe');
const prDataProbe = createPrDataProbe();

const review = (authorLogin, submittedAt, state = 'COMMENTED') => ({ authorLogin, submittedAt, state });
const ROWS = {
  'acme/web#1': {
    repo: 'acme/web',
    prNumber: '1',
    data: {
      title: 'Add login',
      authorLogin: 'octocat',
      createdAt: '2026-07-01T00:00:00Z',
      mergedAt: '2026-07-03T12:00:00Z',
      additions: '30',
      deletions: '10',
      reviews: [review('hubot', '2026-07-01T05:00:00Z', 'CHANGES_REQUESTED'), review('mona', '2026-07-02T00:00:00Z', 'APPROVED')],
    },
  },
  'acme/api#1': {
    repo: 'acme/api',
    prNumber: '1',
    data: { authorLogin: 'octocat', createdAt: '2026-07-05T00:00:00Z', reviews: [review('hubot', '2026-07-05T03:00:00Z')] },
  },
  'acme/web#2': { repo: 'acme/web', data: { authorLogin: 'hubot', reviews: [] } },
};

const renderSection = (selectedAuthorLogin, rows = ROWS, statsViewState = initialStatsRangeDates()) =>
  render(
    <PrDataProvider initialStatsViewState={statsViewState} initialPayload={{ actorsMap: { hubot: 'Hubot', mona: 'Mona Lisa' }, byPrNumber: rows }} initialSelectedAuthorLogin={selectedAuthorLogin}>
      <StoredPrRepoNamesProvider>
        <TabStateContext.Provider value={{ activeDataTab: 'author-insights', setActiveDataTab }}>
          <AuthorStatsSection />
          <prDataProbe.PrDataProbe />
        </TabStateContext.Provider>
      </StoredPrRepoNamesProvider>
    </PrDataProvider>,
  );
const setActiveDataTab = jest.fn();

const card = (name) => screen.getByRole('group', { name });

const DAY = 24 * 60 * 60 * 1000;
const daysAgo = (days) => new Date(Date.now() - days * DAY).toISOString();

describe('AuthorStatsSection', () => {
  // The fixture's PRs are from July 2026: all time unless a test picks.
  beforeEach(() => window.localStorage.setItem(AUTHOR_STATS_RANGE_STORAGE_KEY, 'all'));
  afterEach(() => window.localStorage.clear());

  test("the selected author's medians, changes requested and top reviewers, from their PRs alone", () => {
    renderSection('octocat');

    expect(screen.getByRole('heading', { name: 'Across their 2 PRs stored' })).toBeInTheDocument();
    // First reviews after 5h and 3h.
    expect(card('First response')).toHaveTextContent('4hmedian, over 2 PRs');
    expect(card('Time to merge')).toHaveTextContent('2.5 daysmedian, over 1 merged PR');
    expect(card('Size')).toHaveTextContent('40 linesmedian, over 1 PR');
    expect(card('Changes requested')).toHaveTextContent('50%1 of 2 reviewed PRs');
    const reviewers = within(card('Reviewed most by')).getAllByRole('listitem').map((item) => item.textContent);
    expect(reviewers).toEqual(['HUHubot2 PRs', 'MLMona Lisa1 PR']);
  });

  test('review rounds, comments received and threads resolved, each with the team figure', () => {
    const rows = {
      ...ROWS,
      'acme/web#1': {
        ...ROWS['acme/web#1'],
        data: {
          ...ROWS['acme/web#1'].data,
          activityEvents: [{ type: 'commit', actor: 'octocat', occurredAt: '2026-07-01T12:00:00Z' }],
          commentEvents: [
            { actor: 'hubot', channel: 'thread', occurredAt: '2026-07-01T05:00:00Z' },
            { actor: 'mona', channel: 'top-level', occurredAt: '2026-07-02T00:00:00Z' },
            { actor: 'octocat', channel: 'thread', occurredAt: '2026-07-01T06:00:00Z' },
          ],
          reviewThreads: [
            { isResolved: true, comments: [{ authorLogin: 'hubot' }] },
            { isResolved: false, comments: [{ authorLogin: 'mona' }] },
          ],
        },
      },
    };
    renderSection('octocat', rows);

    // 2 rounds (hubot, a push, mona) and 1 round.
    expect(card('Review rounds')).toHaveTextContent('1.5median, over 2 reviewed PRs; 1 took more than one');
    expect(card('Comments received')).toHaveTextContent('1 per PRmedian; 2 comments in all');
    expect(card('Threads resolved')).toHaveTextContent('50%1 of 2 threads');
    expect(card('Threads resolved')).toHaveTextContent('Team: 50%');
  });

  test('a top reviewer opens on Authors', () => {
    const opened = [];
    const handler = (event) => opened.push(event.detail);
    window.addEventListener(OPEN_AUTHOR_EVENT, handler);
    renderSection('octocat');
    fireEvent.click(within(card('Reviewed most by')).getByRole('button', { name: /Hubot/ }));
    window.removeEventListener(OPEN_AUTHOR_EVENT, handler);
    expect(opened).toEqual([expect.objectContaining({ login: 'hubot', fallbackName: 'Hubot' })]);
  });

  test('says what is missing rather than showing 0', () => {
    renderSection('hubot');
    expect(card('First response')).toHaveTextContent('-No responses yet');
    expect(card('Time to merge')).toHaveTextContent('-No merged PRs yet');
    expect(card('Size')).toHaveTextContent('-No sizes known yet');
    expect(card('Reviewed most by')).toHaveTextContent('No reviews yet');
  });

  test('nothing for someone with neither PRs nor reviews stored', () => {
    const { container } = renderSection('nobody');
    expect(container).toBeEmptyDOMElement();
  });

  test("each card shows the team's figure, over every author's PRs", () => {
    const rows = {
      ...ROWS,
      'acme/web#3': {
        repo: 'acme/web',
        data: {
          authorLogin: 'mona',
          createdAt: '2026-07-10T00:00:00Z',
          mergedAt: '2026-07-10T06:00:00Z',
          additions: '100',
          deletions: '0',
          reviews: [review('octocat', '2026-07-10T01:00:00Z')],
        },
      },
    };
    renderSection('octocat', rows);
    // First reviews 5h, 3h and 1h; merges 60h and 6h; sizes 40 and 100.
    expect(card('First response')).toHaveTextContent('Team: 3h');
    expect(card('Time to merge')).toHaveTextContent('Team: 33h');
    expect(card('Size')).toHaveTextContent('Team: 70 lines');
    expect(card('Changes requested')).toHaveTextContent('Team: 33%');
  });

  test('Show PRs lists the PRs behind a number, longest wait first', () => {
    renderSection('octocat');
    const firstReview = card('First response');
    expect(within(firstReview).getByText('Show PRs (2)')).toBeInTheDocument();
    const items = within(firstReview).getAllByRole('listitem');
    expect(items.map((item) => within(item).getByRole('link').textContent)).toEqual(['web#1 Add login', 'api#1']);
    expect(items[0]).toHaveTextContent('5h');
    expect(within(items[0]).getByRole('link')).toHaveAttribute('href', 'https://github.com/acme/web/pull/1');
    expect(within(items[0]).getByRole('button', { name: 'View in table' })).toBeInTheDocument();
    expect(within(card('Changes requested')).getByText('Show PRs (1)')).toBeInTheDocument();
  });

  test('defaults to the last 90 days, and All time is kept in this browser', () => {
    window.localStorage.clear();
    const rows = {
      ...ROWS,
      'acme/web#4': { repo: 'acme/web', data: { authorLogin: 'octocat', createdAt: daysAgo(10), reviews: [] } },
    };
    renderSection('octocat', rows);
    expect(screen.getByRole('heading', { name: 'Across their 1 PR opened in the last 90 days' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Last 90 days' })).toHaveAttribute('aria-pressed', 'true');

    fireEvent.click(screen.getByRole('button', { name: 'All time' }));
    expect(screen.getByRole('heading', { name: 'Across their 3 PRs stored' })).toBeInTheDocument();
    expect(window.localStorage.getItem(AUTHOR_STATS_RANGE_STORAGE_KEY)).toBe('all');
  });

  test('Last 30 days counts only the PRs opened in the last 30 days, and is kept in this browser', () => {
    window.localStorage.clear();
    const rows = {
      ...ROWS,
      'acme/web#4': { repo: 'acme/web', data: { authorLogin: 'octocat', createdAt: daysAgo(10), reviews: [] } },
      'acme/web#5': { repo: 'acme/web', data: { authorLogin: 'octocat', createdAt: daysAgo(45), reviews: [] } },
    };
    renderSection('octocat', rows);
    expect(screen.getByRole('heading', { name: 'Across their 2 PRs opened in the last 90 days' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Last 30 days' }));
    expect(screen.getByRole('heading', { name: 'Across their 1 PR opened in the last 30 days' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Last 30 days' })).toHaveAttribute('aria-pressed', 'true');
    expect(window.localStorage.getItem(AUTHOR_STATS_RANGE_STORAGE_KEY)).toBe('30d');
  });

  test("shares Review stats' dates: other dates show as they are, and the PRs opened between them count", () => {
    renderSection('octocat', ROWS, { startDate: '2026-07-04', endDate: '2026-07-31' });
    expect(screen.getByRole('heading', { name: 'Across their 1 PR opened between Jul 4, 2026 and Jul 31, 2026' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Jul 4, 2026 to Jul 31, 2026' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'All time' }));
    expect(prDataProbe.readStatsViewState()).toMatchObject({ startDate: '', endDate: '' });
  });

  test('leaves out trivial PRs: under the lines (a PR of unknown size stays), and says how many', () => {
    window.localStorage.clear();
    render(
      <PrDataProvider initialStatsViewState={{}} initialPayload={{ byPrNumber: ROWS }} initialSelectedAuthorLogin="octocat">
        <StoredPrRepoNamesProvider>
          <StatsSkipControls idPrefix="test" />
          <AuthorStatsSection />
        </StoredPrRepoNamesProvider>
      </PrDataProvider>,
    );
    expect(screen.getByRole('heading', { name: 'Across their 2 PRs stored' })).toBeInTheDocument();
    const lines = screen.getByLabelText('Leave out PRs under (lines)');
    fireEvent.change(lines, { target: { value: '41' } });
    fireEvent.blur(lines);
    expect(screen.getByRole('heading', { name: 'Across their 1 PR stored' })).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('1 PR left out');
    expect(JSON.parse(window.localStorage.getItem(STATS_SKIP_STORAGE_KEY))).toEqual({ skipUnderLines: 41, skipLabels: [], skipWeekends: false, extraBots: [] });
  });

  test('a page left open past midnight still reads as the last 90 days', () => {
    const yesterday = new Date(Date.now() - DAY - 89 * DAY).toISOString().slice(0, 10);
    renderSection('octocat', ROWS, { startDate: yesterday, endDate: '' });
    expect(screen.getByRole('button', { name: 'Last 90 days' })).toHaveAttribute('aria-pressed', 'true');
  });

  test('links to their reviewing in Review stats: only them picked, there', () => {
    renderSection('octocat', ROWS, {});
    fireEvent.click(screen.getByRole('button', { name: 'Their reviewing in Review stats' }));
    expect(prDataProbe.readStatsViewState().reviewers).toEqual(['octocat']);
    expect(setActiveDataTab).toHaveBeenCalledWith('review-stats');
  });

  test('with no PRs in the range, says so beside the range switch', () => {
    window.localStorage.clear();
    renderSection('octocat');
    expect(screen.getByRole('heading', { name: 'No PRs opened in the last 90 days' })).toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'Their response time' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'All time' })).toBeInTheDocument();
  });

  test("their reviews of others: how many, how soon, how they ended, and whose", () => {
    renderSection('hubot');
    expect(screen.getByRole('heading', { name: 'Their reviews of others' })).toBeInTheDocument();
    expect(card('PRs responded to')).toHaveTextContent('2approved 0, asked for changes on 1');
    // First responses after 5h and 3h.
    expect(card('Their response time')).toHaveTextContent('4hmedian, over 2 PRs');
    expect(within(card('Their response time')).getByText('Show PRs (2)')).toBeInTheDocument();
    expect(within(card('Reviews most for')).getAllByRole('listitem').map((item) => item.textContent)).toEqual(['OCoctocat2 PRs']);
  });

  test('Over time says so when none of their PRs has an opening date', () => {
    renderSection('hubot');
    expect(card('Over time')).toHaveTextContent('No opening dates known');
    expect(within(card('Over time')).queryByRole('table')).not.toBeInTheDocument();
  });

  test('someone who only reviews still gets their reviews of others', () => {
    renderSection('mona');
    expect(screen.getByRole('heading', { name: 'No PRs stored' })).toBeInTheDocument();
    expect(card('PRs responded to')).toHaveTextContent('1approved 1');
  });

  test('someone who only commented on others\' PRs still gets their response time', () => {
    renderSection('lurker', {
      'acme/web#90': {
        repo: 'acme/web',
        prNumber: '90',
        data: { authorLogin: 'octocat', createdAt: '2026-07-01T00:00:00Z', commentEvents: [{ actor: 'lurker', channel: 'thread', occurredAt: '2026-07-01T03:00:00Z' }] },
      },
    }, {});
    expect(card('PRs responded to')).toHaveTextContent('1approved 0');
    expect(card('Their response time')).toHaveTextContent('3h');
  });

  test('Over time and By size tables, with a bar per wait', () => {
    renderSection('octocat');
    const months = within(card('Over time')).getAllByRole('row').map((row) => row.textContent);
    expect(months[0]).toBe('MonthPRsFirst responseTime to merge');
    expect(months.slice(1)).toEqual([expect.stringMatching(/^Jul 2026\s*24h2\.5 days$/)]);
    const sizes = within(card('By size')).getAllByRole('row').map((row) => row.textContent);
    expect(sizes.slice(1)).toEqual(['Under 100 lines15h2.5 days', '100 to 499 lines0--', '500+ lines0--']);
  });

  test("Over time marks this month as so far, since it isn't over", () => {
    const now = new Date();
    const thisMonthLabel = new Intl.DateTimeFormat(undefined, { month: 'short', year: 'numeric' }).format(new Date(now.getFullYear(), now.getMonth(), 1));
    renderSection('octocat', {
      'acme/web#70': { repo: 'acme/web', prNumber: '70', data: { authorLogin: 'octocat', createdAt: new Date(now.getFullYear(), now.getMonth(), 1, 9).toISOString() } },
    }, {});
    const months = within(card('Over time')).getAllByRole('row').map((row) => row.textContent);
    expect(months[months.length - 1].startsWith(`${thisMonthLabel} (so far)`)).toBe(true);
  });

  test('Over time says from which day for a month the dates start partway through', () => {
    renderSection('octocat', ROWS, { startDate: '2026-07-01', endDate: '' });
    expect(within(card('Over time')).getAllByRole('row')[1].textContent).toMatch(/^Jul 2026\d/);
    renderSection('mona', {
      'acme/web#71': { repo: 'acme/web', prNumber: '71', data: { authorLogin: 'mona', createdAt: '2026-07-20T12:00:00Z' } },
    }, { startDate: '2026-07-04', endDate: '2026-07-31' });
    expect(within(screen.getAllByRole('group', { name: 'Over time' })[1]).getAllByRole('row')[1].textContent.startsWith('Jul 2026 (from Jul 4)')).toBe(true);
  });

  test('the slowest 1 in 10 shows under a median once there are 5 PRs', () => {
    const rows = {};
    [1, 2, 3, 4, 20].forEach((hours, index) => {
      rows[`acme/web#${index + 1}`] = {
        repo: 'acme/web',
        prNumber: String(index + 1),
        data: { authorLogin: 'octocat', createdAt: '2026-07-01T00:00:00Z', reviews: [review('hubot', `2026-07-01T${String(hours).padStart(2, '0')}:00:00Z`)] },
      };
    });
    renderSection('octocat', rows);
    expect(card('First response')).toHaveTextContent('1 in 10 over 20h');
    expect(card('Time to merge')).not.toHaveTextContent('1 in 10');
  });
});
