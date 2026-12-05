/** @jest-environment jsdom */

const React = require('react');
const { render, screen, waitFor, within } = require('@testing-library/react');
const userEvent = require('@testing-library/user-event').default;
require('@testing-library/jest-dom');
const { ReviewStatsContent } = require('./ReviewStatsContent');
const { PrDataProvider } = require('../state/PrDataProvider');
const { createPrDataProbe } = require('../test-fixtures/pr-data-probe');
// Test-only bridge removal (see WINDOW_BRIDGE_ELIMINATION_PLAN.md): reads and
// writes PrDataProvider through this probe, not window.* bridges.
const prDataProbe = createPrDataProbe();
const { ReviewStatsContext, defaultReviewStats } = require('../state/ReviewStatsContext');
const { TabStateContext } = require('../state/TabStateContext');
const { ReviewStatsProvider } = require('./ReviewStatsProvider');
const { ReviewStatsControls } = require('./ReviewStatsControls');
const { REVIEW_STATS_COLUMNS_STORAGE_KEY } = require('../helpers/review-stats-columns.helpers');
const {
  REVIEW_STATS_CARD_EXPLANATIONS,
  REVIEW_STATS_COLUMN_EXPLANATIONS,
} = require('../helpers/review-stats-explanations.helpers');
const { ActorIdentityContext, defaultActorIdentity } = require('../state/ActorIdentityContext');
const { StoredPrRepoNamesProvider } = require('../state/RowRepoNamesContext');
const { OPEN_AUTHOR_EVENT } = require('../state/useOpenAuthor');

// A stand-in for /view-prs/user-defaults: GET returns `savedDefaults`, PUT
// replaces it.
let savedDefaults;
const defaultFetch = async (_input, init) => {
  if (init?.method === 'PUT') {
    savedDefaults = JSON.parse(String(init.body));
    return { ok: true, json: async () => ({}) };
  }
  return { ok: true, json: async () => ({ overrides: { ...savedDefaults } }) };
};
const fetchMock = jest.fn(defaultFetch);

beforeEach(() => {
  savedDefaults = {};
  fetchMock.mockReset();
  fetchMock.mockImplementation(defaultFetch);
  global.fetch = fetchMock;
  window.localStorage.clear();
});

const buildStats = (overrides = {}) => ({
  summary: {
    rows: 2,
    commentsOnOthersPrs: 4,
    approvals: 3,
    riskyApprovals: 1,
    highRiskApprovals: 0,
    usefulnessSignals: 2,
    commentsFollowedByAuthorCommit: 1,
    sources: {
      rows: [{ prNumber: 101, prTitle: 'Alpha', prAuthor: 'octocat' }],
      commentsOnOthersPrs: [{ reviewer: 'Alex', count: 2 }],
      approvals: [{ reviewer: 'Alex', approvedAt: '2026-07-01T10:00:00Z' }],
      usefulnessSignals: [{ reviewer: 'Alex', count: 1 }],
    },
  },
  reviewerRows: [
    {
      name: 'Alex',
      comments: 2,
      threadComments: 1,
      reviews: 3,
      approvals: 2,
      riskyApprovals: 1,
      highRiskApprovals: 0,
      usefulnessSignals: 1,
      commentsFollowedByAuthorCommit: 1,
      resolvedThreadComments: 1,
      prCount: 2,
      sources: {
        comments: [{ prNumber: '101', repo: 'acme/api', prTitle: 'Alpha', count: 2, threadCount: 1 }],
        reviews: [{ prNumber: '101', repo: 'acme/api', prTitle: 'Alpha', count: 3, approvals: 2 }],
        approvals: [],
        riskyApprovals: [{ prNumber: '101', repo: 'acme/api', prTitle: 'Alpha', approvedAt: '2026-07-01T10:00:00Z' }],
        highRiskApprovals: [],
        usefulnessSignals: [],
        commentsFollowedByAuthorCommit: [],
        resolvedThreadComments: [],
      },
    },
    {
      name: 'Jamie',
      comments: 0,
      threadComments: 0,
      reviews: 0,
      approvals: 0,
      riskyApprovals: 0,
      highRiskApprovals: 0,
      usefulnessSignals: 0,
      commentsFollowedByAuthorCommit: 0,
      resolvedThreadComments: 0,
      prCount: 0,
      sources: { comments: [], reviews: [], approvals: [], riskyApprovals: [], highRiskApprovals: [], usefulnessSignals: [], commentsFollowedByAuthorCommit: [], resolvedThreadComments: [] },
    },
  ],
  totalBeforeLimit: 2,
  ...overrides,
});

// ReviewStatsContent computes `stats` itself via useReviewStats()'s
// buildReviewerStats/applyStatsControls (Phase 7, sub-phase 7.0 - see
// REACT_MIGRATION_PLAN.md) - these mocks stand in for the real aggregation
// helpers via a static Context value, matching how the real
// ReviewStatsProvider DI's them with the live statsViewState (irrelevant
// here since these are stubbed directly).
const buildReviewStatsOverrides = (stats) => ({
  buildReviewerStats: () => ({ summary: stats?.summary, reviewerRows: stats?.reviewerRows }),
  applyStatsControls: ({ summary, reviewerRows }) => ({
    summary,
    reviewerRows,
    totalBeforeLimit: stats?.totalBeforeLimit,
  }),
  getNormalizedStatsDateRange: () => ({ startDate: '', endDate: '' }),
  renderActivityTrendNote: () => 'Total reviewer activity: 5 events across 3 days.',
});

// Phase H.21 (see REACT_MIGRATION_PLAN.md, "Remaining-effort audit",
// cluster 3): useIsTabPanelVisible() (what ReviewStatsContent calls under
// the hood) now reads TabStateContext instead of a panel element's
// `hidden` DOM attribute - defaults to "review-stats is the active tab"
// here, matching the OLD default (no #tab-panel-review-stats element in
// the DOM at all -> that hook's own prior "no matching panel = default
// visible" fallback), so every test below this that isn't specifically
// about tab-visibility gating keeps seeing real content, not the empty
// "no filtered rows" fallback. The gating describe block further down
// supplies its own, more specific TabStateContext.Provider instead.
// Where "View in table" was clicked from, as useNavigateToPrInTable
// remembers it.
let rememberedReturnTarget;
const renderContent = (stats, { hasRows = true, reviewStatsOverrides, byPrNumber } = {}) =>
  render(
    <TabStateContext.Provider
      value={{
        activeDataTab: 'review-stats',
        setActiveDataTab: () => {},
        returnTarget: null,
        rememberReturnTarget: (target) => {
          rememberedReturnTarget = target;
        },
        forgetReturnTarget: () => {},
        returnToPreviousView: () => {},
      }}
    >
      <PrDataProvider initialPayload={{ byPrNumber: byPrNumber || (hasRows ? { 1: {} } : {}) }}>
        <prDataProbe.PrDataProbe />
        <ReviewStatsContext.Provider
          value={{ ...defaultReviewStats, ...buildReviewStatsOverrides(stats), ...reviewStatsOverrides }}
        >
          <ReviewStatsContent />
        </ReviewStatsContext.Provider>
      </PrDataProvider>
    </TabStateContext.Provider>,
  );

describe('ReviewStatsContent', () => {
  test('given no local rows, when rendering, then the empty message is shown instead of cards/table', () => {
    renderContent(null, { hasRows: false });

    expect(screen.getByText('No filtered rows available for review statistics.')).toBeInTheDocument();
    expect(document.querySelectorAll('.stat-card')).toHaveLength(0);
  });

  test('given reviewer stats, when rendering, then four cards and one table row per reviewer render', () => {
    renderContent(buildStats());

    expect(document.querySelectorAll('.stat-card')).toHaveLength(4);
    expect(document.querySelectorAll('.stats-table tbody tr')).toHaveLength(2);
    expect(screen.getByText(/Showing 2 of 2 reviewers/)).toBeInTheDocument();
    expect(screen.getByText(/Total reviewer activity: 5 events/)).toBeInTheDocument();
  });

  // Accessibility naming: each stat card is a group named by its label.
  test('given reviewer stats, when rendering, then each of the four cards is a group named by its label', () => {
    renderContent(buildStats());

    for (const name of ['PRs', "Comments on others' PRs", 'Approvals', 'Useful comments']) {
      expect(screen.getByRole('group', { name })).toBeInTheDocument();
    }
  });

  test('given a date range, when rendering, then the summary note includes it', () => {
    renderContent(buildStats(), {
      reviewStatsOverrides: {
        getNormalizedStatsDateRange: () => ({ startDate: '2026-07-01', endDate: '2026-07-10' }),
      },
    });

    expect(screen.getByText(/Date range: 2026-07-01 to 2026-07-10/)).toBeInTheDocument();
  });

  test('given the stats for the period before the dates, when rendering, then each card says how its number changed since', () => {
    const stats = buildStats();
    const period = {
      days: 10,
      range: { start: '2026-06-21T00:00:00Z', end: '2026-06-30T23:59:59Z', startDate: '2026-06-21', endDate: '2026-06-30' },
    };
    renderContent(stats, {
      reviewStatsOverrides: {
        getNormalizedStatsDateRange: () => ({ startDate: '2026-07-01', endDate: '2026-07-10' }),
        buildPreviousPeriodStats: () => ({
          stats: { summary: { ...stats.summary, approvals: stats.summary.approvals - 2, rows: stats.summary.rows + 1 }, reviewerRows: [] },
          period,
        }),
      },
    });
    expect(screen.getByRole('group', { name: 'Approvals' })).toHaveTextContent('up 2 from the previous 10 days');
    expect(screen.getByRole('group', { name: 'PRs' })).toHaveTextContent('down 1 from the previous 10 days');
    expect(screen.getByRole('group', { name: 'Useful comments' })).toHaveTextContent('same as the previous 10 days');
  });

  test('given no earlier period (no start date), when rendering, then the cards show no change', () => {
    renderContent(buildStats());
    expect(document.querySelectorAll('.stat-card-change')).toHaveLength(0);
  });

  describe("a cell's number opens what it's made of, below its row", () => {
    const alexRow = () => screen.getByRole('rowheader', { name: /Alex/ }).closest('tr');

    test('each number above 0 is a button; a 0 is plain text', () => {
      renderContent(buildStats());
      expect(within(alexRow()).getByRole('button', { name: /^Reviews: 3\./ })).toHaveAttribute('aria-expanded', 'false');
      const jamieRow = screen.getByRole('rowheader', { name: /Jamie/ }).closest('tr');
      expect(within(jamieRow).queryAllByRole('button', { name: /^(Comments|Reviews|Approvals):/ })).toHaveLength(0);
      expect(within(alexRow()).queryByRole('button', { name: /^High-risk approvals/ })).not.toBeInTheDocument();
    });

    test('a reviews cell lists the PRs behind it, with their share and View in table; clicking it again closes it', async () => {
      const user = userEvent.setup();
      renderContent(buildStats());
      const cell = within(alexRow()).getByRole('button', { name: /^Reviews: 3\./ });
      await user.click(cell);

      expect(cell).toHaveAttribute('aria-expanded', 'true');
      const panel = screen.getByRole('region', { name: 'Reviews: Alex' });
      expect(panel).toHaveTextContent('3 reviews on 1 PR');
      expect(within(panel).getByRole('link', { name: /#101 Alpha/ })).toBeInTheDocument();
      expect(panel).toHaveTextContent('3 reviews');
      expect(within(panel).getByRole('button', { name: 'View in table' })).toBeInTheDocument();

      await user.click(cell);
      expect(screen.queryByRole('region', { name: 'Reviews: Alex' })).not.toBeInTheDocument();
    });

    test('a risky approvals cell lists when each was approved; opening another cell closes the first', async () => {
      const user = userEvent.setup();
      renderContent(buildStats());
      await user.click(within(alexRow()).getByRole('button', { name: /^Reviews: 3\./ }));
      await user.click(within(alexRow()).getByRole('button', { name: /^Risky approvals: 1\./ }));
      expect(screen.queryByRole('region', { name: 'Reviews: Alex' })).not.toBeInTheDocument();
      expect(screen.getByRole('region', { name: 'Risky approvals: Alex' })).toHaveTextContent(/approved /);
    });

    test("a comments cell fetches the PRs' detail and shows the comments, a thread comment with its thread", async () => {
      const user = userEvent.setup();
      const stats = buildStats();
      stats.reviewerRows[0] = { ...stats.reviewerRows[0], login: 'alex' };
      const byPrNumber = {
        'acme/api#101': {
          repo: 'acme/api',
          prNumber: '101',
          data: { number: '101', title: 'Alpha', authorLogin: 'octocat', detailSlim: true, detailVersion: 'v1', commentEvents: [], reviewThreads: [] },
        },
      };
      const detail = {
        commentEvents: [
          { sourceId: 'c1', threadId: 't1', actor: 'alex', channel: 'thread', occurredAt: '2026-07-01T10:00:00Z', body: 'Could this be a helper?', url: 'u1' },
          { sourceId: 'c2', actor: 'alex', channel: 'top-level', occurredAt: '2026-07-02T10:00:00Z', body: 'Nice work overall.', url: 'u2' },
          { sourceId: 'c3', threadId: 't1', actor: 'octocat', channel: 'thread', occurredAt: '2026-07-01T11:00:00Z', body: 'Done.', url: 'u3' },
        ],
        reviewThreads: [
          {
            id: 't1',
            isResolved: true,
            comments: [
              { id: 'c1', authorLogin: 'alex', body: 'Could this be a helper?', url: 'u1', path: 'src/a.ts', line: 12, createdAt: '2026-07-01T10:00:00Z' },
              { id: 'c3', authorLogin: 'octocat', body: 'Done.', url: 'u3', createdAt: '2026-07-01T11:00:00Z' },
            ],
          },
        ],
      };
      fetchMock.mockImplementation(async (input, init) => {
        if (String(input).includes('/view-prs/pr-details')) {
          return { ok: true, json: async () => ({ ok: true, byPrKey: { 'acme/api#101': { detail } } }) };
        }
        return defaultFetch(input, init);
      });
      renderContent(stats, { byPrNumber });

      await user.click(within(alexRow()).getByRole('button', { name: /^Comments: 2\./ }));
      const panel = screen.getByRole('region', { name: 'Comments: Alex' });
      expect(await within(panel).findByText('Could this be a helper?')).toBeInTheDocument();
      expect(within(panel).getByText('Nice work overall.')).toBeInTheDocument();
      // Their own comments only.
      expect(within(panel).queryByText('Done.')).not.toBeInTheDocument();
      expect(panel).toHaveTextContent('src/a.ts, line 12');
      expect(panel).toHaveTextContent('Resolved');
      expect(panel).toHaveTextContent('Top-level comment');

      await user.click(within(panel).getByRole('button', { name: 'Show thread (2 comments)' }));
      const thread = within(panel).getByRole('list', { name: 'Thread' });
      expect(within(thread).getByText('Done.')).toBeInTheDocument();
      expect(thread).toHaveTextContent('This comment');
    });
  });

  // Phase H.16 (see REACT_MIGRATION_PLAN.md, "Remaining-effort audit",
  // cluster 2): window.navigateToPrInTableFromStats is deleted -
  // SourceItemRow now calls useNavigateToPrInTable() directly, which
  // dispatches 'pr-navigate-to-insights' instead of a window.* bridge.
  test('given a card with sources, when opening its "Show sources" details, then clicking "View in table" dispatches pr-navigate-to-insights', async () => {
    const user = userEvent.setup();
    const events = [];
    const handler = (event) => events.push(event.detail);
    window.addEventListener('pr-navigate-to-insights', handler);
    renderContent(buildStats());

    const filteredRowsCard = screen.getByRole('group', { name: 'PRs' });
    await user.click(filteredRowsCard.querySelector('summary'));
    const viewInTable = within(filteredRowsCard).getAllByRole('button', { name: 'View in table' })[0];
    expect(viewInTable).toHaveClass('ui-link-button');
    await user.click(viewInTable);

    expect(events).toEqual([{ prNumber: '101', repo: '', focusUnsaved: false }]);
    // For the table's Back to Review stats.
    expect(rememberedReturnTarget).toEqual(expect.objectContaining({ tab: 'review-stats', prNumber: '101', focusTarget: viewInTable }));
    window.removeEventListener('pr-navigate-to-insights', handler);
  });

  test('given comments by two reviewers on one PR, when opening the comments card\'s PRs, then the PR is listed once with who made up its count', async () => {
    const user = userEvent.setup();
    const stats = buildStats();
    stats.summary.commentsOnOthersPrs = 7;
    stats.summary.sources.commentsOnOthersPrs = [
      { prNumber: '101', repo: '', prTitle: 'Alpha', reviewer: 'Bob', count: 2 },
      { prNumber: '101', repo: '', prTitle: 'Alpha', reviewer: 'Frank', count: 3 },
      { prNumber: '102', repo: '', prTitle: 'Beta', reviewer: 'Frank', count: 2 },
    ];
    renderContent(stats);

    const card = screen.getByRole('group', { name: "Comments on others' PRs" });
    const summary = card.querySelector('summary');
    expect(summary).toHaveTextContent('Show the 2 PRs');
    await user.click(summary);
    const items = Array.from(card.querySelectorAll('.stats-source-item')).map((item) => item.textContent);
    expect(items).toHaveLength(2);
    expect(items[0]).toContain('Alpha');
    expect(items[0]).toContain('5 comments: Frank 3, Bob 2');
    expect(items[1]).toContain('2 comments: Frank');
  });

  test('given useful comments, when rendering, then the card says what share of comments they are', () => {
    renderContent(buildStats());
    expect(screen.getByRole('group', { name: 'Useful comments' })).toHaveTextContent('50% of 4 comments were acted on or resolved');
  });

  test('given a source from one of several repos, when clicking its "View in table", then it names the repo and passes it along', async () => {
    const user = userEvent.setup();
    const events = [];
    const handler = (event) => events.push(event.detail);
    window.addEventListener('pr-navigate-to-insights', handler);
    const stats = buildStats();
    stats.summary.sources.rows = [{ prNumber: 12, repo: 'acme/api', prTitle: 'Alpha', prAuthor: 'octocat' }];
    render(
      <TabStateContext.Provider
        value={{ activeDataTab: 'review-stats', setActiveDataTab: () => {}, returnTarget: null, rememberReturnTarget: () => {}, forgetReturnTarget: () => {}, returnToPreviousView: () => {} }}
      >
        <PrDataProvider initialPayload={{ byPrNumber: { 'acme/web#12': { repo: 'acme/web' }, 'acme/api#12': { repo: 'acme/api' } } }}>
          <StoredPrRepoNamesProvider>
            <ReviewStatsContext.Provider value={{ ...defaultReviewStats, ...buildReviewStatsOverrides(stats) }}>
              <ReviewStatsContent />
            </ReviewStatsContext.Provider>
          </StoredPrRepoNamesProvider>
        </PrDataProvider>
      </TabStateContext.Provider>,
    );

    const filteredRowsCard = screen.getByRole('group', { name: 'PRs' });
    await user.click(filteredRowsCard.querySelector('summary'));
    expect(within(filteredRowsCard).getByText('PR api#12: Alpha')).toBeInTheDocument();
    await user.click(within(filteredRowsCard).getByRole('button', { name: 'View in table' }));

    expect(events).toEqual([{ prNumber: '12', repo: 'acme/api', focusUnsaved: false }]);
    window.removeEventListener('pr-navigate-to-insights', handler);
  });

  test('given reviewer stats with comments/approvals, when rendering, then the chart visuals (StatsVisuals) actually render', () => {
    renderContent(buildStats());

    // Alex has comments/approvals/usefulness signals; Jamie has none - so
    // the "top reviewers by ..." cards render (real integration through to
    // StatsVisuals/GraphCard, not a stubbed bridge).
    expect(screen.getByText('Top reviewers by comments')).toBeInTheDocument();
    expect(screen.getByText('Top reviewers by approvals')).toBeInTheDocument();
  });

  describe('tab-visibility gating (deferred-items follow-up, item 3 - see REACT_MIGRATION_PLAN.md)', () => {
    // Phase H.21 (see REACT_MIGRATION_PLAN.md, "Remaining-effort audit",
    // cluster 3): useIsTabPanelVisible() (what ReviewStatsContent calls
    // under the hood) now reads TabStateContext's activeDataTab instead of
    // a panel element's `hidden` DOM attribute - seed/change that Context
    // value directly instead of creating a #tab-panel-review-stats element
    // and flipping its `hidden` property.
    const renderWithActiveDataTab = (activeDataTab, children) =>
      render(
        <TabStateContext.Provider value={{ activeDataTab }}>
          {children}
        </TabStateContext.Provider>,
      );

    test('given a hidden review-stats panel, when the payload changes, then the expensive stats recompute is skipped', () => {
      const stats = buildStats();
      const buildReviewerStatsSpy = jest.fn(() => ({ summary: stats.summary, reviewerRows: stats.reviewerRows }));

      renderWithActiveDataTab(
        'pr-data',
        <PrDataProvider initialPayload={{ byPrNumber: { 1: {} } }}>
          <prDataProbe.PrDataProbe />
          <ReviewStatsContext.Provider
            value={{
              ...defaultReviewStats,
              buildReviewerStats: buildReviewerStatsSpy,
              applyStatsControls: ({ summary, reviewerRows }) => ({ summary, reviewerRows, totalBeforeLimit: stats.totalBeforeLimit }),
            }}
          >
            <ReviewStatsContent />
          </ReviewStatsContext.Provider>
        </PrDataProvider>,
      );

      // Never visible, so never computed even once - the empty message
      // shows rather than stale/real data.
      expect(screen.getByText('No filtered rows available for review statistics.')).toBeInTheDocument();
      expect(buildReviewerStatsSpy).not.toHaveBeenCalled();

      const nextPayload = { byPrNumber: { 1: {}, 2: {} } };
      React.act(() => {
        prDataProbe.applyFreshTablePayload(nextPayload);
      });

      // Guard against a vacuous pass: the update really landed.
      expect(prDataProbe.readPayload()).toBe(nextPayload);
      expect(buildReviewerStatsSpy).not.toHaveBeenCalled();
      expect(screen.getByText('No filtered rows available for review statistics.')).toBeInTheDocument();
    });

    test('given a review-stats panel that becomes visible, when the active data tab changes, then the stats recompute immediately from the latest payload', async () => {
      const stats = buildStats();
      const buildReviewerStatsSpy = jest.fn(() => ({ summary: stats.summary, reviewerRows: stats.reviewerRows }));

      const tree = (
        <PrDataProvider initialPayload={{ byPrNumber: { 1: {} } }}>
          <prDataProbe.PrDataProbe />
          <ReviewStatsContext.Provider
            value={{
              ...defaultReviewStats,
              buildReviewerStats: buildReviewerStatsSpy,
              applyStatsControls: ({ summary, reviewerRows }) => ({ summary, reviewerRows, totalBeforeLimit: stats.totalBeforeLimit }),
            }}
          >
            <ReviewStatsContent />
          </ReviewStatsContext.Provider>
        </PrDataProvider>
      );
      const { rerender } = renderWithActiveDataTab('pr-data', tree);
      expect(buildReviewerStatsSpy).not.toHaveBeenCalled();

      // Simulate clicking the "Review Stats" data tab button - setActiveDataTab
      // (TabStateProvider.tsx) - by changing the Context value that drives
      // it, instead of flipping the panel's own `hidden` attribute directly.
      await React.act(async () => {
        rerender(
          <TabStateContext.Provider value={{ activeDataTab: 'review-stats' }}>
            {tree}
          </TabStateContext.Provider>,
        );
        await Promise.resolve();
      });

      expect(buildReviewerStatsSpy).toHaveBeenCalledTimes(1);
      expect(screen.getByText(/Showing 2 of 2 reviewers/)).toBeInTheDocument();
    });
  });

  describe('when the table lists no one, its one row says why and offers a way out', () => {
    const emptyStats = (activeReviewers = []) => ({
      ...buildReviewStatsOverrides(buildStats({ reviewerRows: activeReviewers })),
      applyStatsControls: ({ summary }) => ({ summary, reviewerRows: [], totalBeforeLimit: 0 }),
    });
    const emptyRow = () => document.querySelector('.stats-table tbody tr.stats-table-empty');

    test('with a start date: no activity since then, and Clear dates clears both dates', async () => {
      const user = userEvent.setup();
      const setStatsViewState = jest.fn();
      renderContent(null, {
        reviewStatsOverrides: {
          ...emptyStats(),
          getNormalizedStatsDateRange: () => ({ startDate: '2026-08-06', endDate: '' }),
          setStatsViewState,
        },
      });

      expect(document.querySelectorAll('.stats-table tbody tr')).toHaveLength(1);
      expect(emptyRow()).toHaveTextContent('No reviewer activity since Aug 6, 2026.');
      // Reviewer and the 8 columns shown to start.
      expect(emptyRow().querySelector('td')).toHaveAttribute('colspan', '9');
      // The headings stay; the "Showing 0 of 0" note goes.
      expect(screen.getByRole('columnheader', { name: 'Reviewer' })).toBeInTheDocument();
      expect(screen.queryByText(/Showing 0 of 0/)).not.toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: 'Clear dates' }));
      expect(setStatsViewState).toHaveBeenCalledWith({ startDate: '', endDate: '' });
      // The button goes once the dates clear; focus lands on the table, not nowhere.
      expect(screen.getByRole('table', { name: 'Reviewers' })).toHaveFocus();
    });

    test('with both dates, or only an end date, it names the range', () => {
      const { unmount } = renderContent(null, {
        reviewStatsOverrides: {
          ...emptyStats(),
          getNormalizedStatsDateRange: () => ({ startDate: '2026-07-01', endDate: '2026-07-10' }),
        },
      });
      expect(emptyRow()).toHaveTextContent('No reviewer activity between Jul 1, 2026 and Jul 10, 2026.');
      unmount();

      renderContent(null, {
        reviewStatsOverrides: { ...emptyStats(), getNormalizedStatsDateRange: () => ({ startDate: '', endDate: '2026-07-10' }) },
      });
      expect(emptyRow()).toHaveTextContent('No reviewer activity up to Jul 10, 2026.');
    });

    test('with no dates, it says no one has reviewed yet, with no button', () => {
      renderContent(null, { reviewStatsOverrides: emptyStats() });

      expect(emptyRow()).toHaveTextContent("No reviewer activity yet: no one has commented on or reviewed someone else's PR.");
      expect(within(emptyRow()).queryByRole('button')).not.toBeInTheDocument();
    });

    test('when the reviewers picked have no activity: says so, and Show everyone unpicks them', async () => {
      const user = userEvent.setup();
      const setStatsViewState = jest.fn();
      renderContent(null, {
        reviewStatsOverrides: {
          ...emptyStats(),
          statsViewState: { reviewers: ['carol', 'dave'] },
          getNormalizedStatsDateRange: () => ({ startDate: '2026-08-06', endDate: '' }),
          setStatsViewState,
        },
      });

      expect(emptyRow()).toHaveTextContent('No activity from the 2 reviewers picked since Aug 6, 2026.');
      await user.click(within(emptyRow()).getByRole('button', { name: 'Show everyone' }));
      expect(setStatsViewState).toHaveBeenCalledWith({ reviewers: [] });
    });

    test('when Show or Minimum comments hide active reviewers: says how many, and Show all reviewers resets both', async () => {
      const user = userEvent.setup();
      const setStatsViewState = jest.fn();
      const active = buildStats().reviewerRows;
      renderContent(null, {
        reviewStatsOverrides: {
          ...emptyStats(active),
          statsViewState: { filterMode: 'risky-only', minComments: 3 },
          getNormalizedStatsDateRange: () => ({ startDate: '2026-08-06', endDate: '' }),
          setStatsViewState,
        },
      });

      expect(emptyRow()).toHaveTextContent('No reviewers with risky approvals and at least 3 comments. 2 reviewers have activity since Aug 6, 2026.');
      expect(within(emptyRow()).queryByRole('button', { name: 'Clear dates' })).not.toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'Show all reviewers' }));
      expect(setStatsViewState).toHaveBeenCalledWith({ filterMode: 'all', minComments: 0 });
      expect(screen.getByRole('table', { name: 'Reviewers' })).toHaveFocus();
    });

    test('names only the control that hides them', () => {
      renderContent(null, {
        reviewStatsOverrides: { ...emptyStats(buildStats().reviewerRows.slice(0, 1)), statsViewState: { filterMode: 'all', minComments: 5 } },
      });
      expect(emptyRow()).toHaveTextContent('No reviewers with at least 5 comments. 1 reviewer has activity.');
    });

    test('with one comment the minimum, it says "comment"', () => {
      renderContent(null, {
        reviewStatsOverrides: { ...emptyStats(buildStats().reviewerRows), statsViewState: { filterMode: 'all', minComments: 1 } },
      });
      expect(emptyRow()).toHaveTextContent('No reviewers with at least 1 comment. 2 reviewers have activity.');
    });

    test('with the real Provider: Clear dates empties the Start date control and brings the reviewer back', async () => {
      const user = userEvent.setup();
      const payload = {
        byPrNumber: {
          7: {
            prNumber: '7',
            data: {
              number: '7',
              title: 'Old PR',
              authorLogin: 'author',
              reviews: [{ authorLogin: 'reviewer', state: 'APPROVED', submittedAt: '2020-01-02T00:00:00Z' }],
            },
          },
        },
      };
      render(
        <TabStateContext.Provider value={{ activeDataTab: 'review-stats', setActiveDataTab: () => {} }}>
          <PrDataProvider
            initialPayload={payload}
            initialStatsViewState={{ sortBy: 'reviews', filterMode: 'all', topN: 12, minComments: 0, startDate: '2026-08-06', endDate: '' }}
          >
            <ReviewStatsProvider>
              <ReviewStatsControls />
              <ReviewStatsContent />
            </ReviewStatsProvider>
          </PrDataProvider>
        </TabStateContext.Provider>,
      );

      expect(emptyRow()).toHaveTextContent('No reviewer activity since Aug 6, 2026.');
      await user.click(screen.getByRole('button', { name: 'Clear dates' }));

      expect(screen.getByLabelText('Start date')).toHaveValue('');
      expect(emptyRow()).toBeNull();
      expect(screen.getByText(/Showing 1 of 1 reviewers/)).toBeInTheDocument();
    });
  });

  test('with the real Provider: the cards compare the dates with the same number of days just before', () => {
    const approval = (number, at) => ({
      prNumber: String(number),
      data: { number: String(number), title: `PR ${number}`, authorLogin: 'author', reviews: [{ authorLogin: 'reviewer', state: 'APPROVED', submittedAt: at }] },
    });
    const payload = {
      byPrNumber: {
        1: approval(1, '2026-07-05T00:00:00Z'),
        2: approval(2, '2026-07-06T00:00:00Z'),
        3: approval(3, '2026-07-07T00:00:00Z'),
        4: approval(4, '2026-06-25T00:00:00Z'),
        5: approval(5, '2026-06-01T00:00:00Z'),
      },
    };
    render(
      <TabStateContext.Provider value={{ activeDataTab: 'review-stats', setActiveDataTab: () => {} }}>
        <PrDataProvider
          initialPayload={payload}
          initialStatsViewState={{ sortBy: 'reviews', filterMode: 'all', topN: 12, minComments: 0, startDate: '2026-07-01', endDate: '2026-07-10' }}
        >
          <ReviewStatsProvider>
            <ReviewStatsContent />
          </ReviewStatsProvider>
        </PrDataProvider>
      </TabStateContext.Provider>,
    );
    const card = screen.getByRole('group', { name: 'PRs' });
    expect(card).toHaveTextContent('up 2 from the previous 10 days');
    expect(card.querySelector('.stat-card-change')).toHaveAttribute('title', '1 between Jun 21, 2026 and Jun 30, 2026');
  });

  test('with the real Provider: PRs with a left-out label count nowhere in the stats', () => {
    const approval = (number, labels) => ({
      prNumber: String(number),
      data: { number: String(number), title: `PR ${number}`, authorLogin: 'author', labels, reviews: [{ authorLogin: 'reviewer', state: 'APPROVED', submittedAt: '2026-07-05T00:00:00Z' }] },
    });
    render(
      <TabStateContext.Provider value={{ activeDataTab: 'review-stats', setActiveDataTab: () => {} }}>
        <PrDataProvider
          initialPayload={{ byPrNumber: { 1: approval(1, []), 2: approval(2, ['dependencies']) } }}
          initialStatsViewState={{ sortBy: 'reviews', filterMode: 'all', topN: 12, minComments: 0, skipLabels: ['dependencies'] }}
        >
          <ReviewStatsProvider>
            <ReviewStatsContent />
          </ReviewStatsProvider>
        </PrDataProvider>
      </TabStateContext.Provider>,
    );
    expect(screen.getByRole('group', { name: 'PRs' }).querySelector('.stat-card-value')).toHaveTextContent(/^1$/);
  });

  describe('how each number is counted, on hover and focus', () => {
    test('each card label is focusable and described by how it is counted', () => {
      renderContent(buildStats());

      for (const [name, key] of [
        ['PRs', 'prs'],
        ["Comments on others' PRs", 'commentsOnOthersPrs'],
        ['Approvals', 'approvals'],
        ['Useful comments', 'usefulness'],
      ]) {
        const label = within(screen.getByRole('group', { name })).getByText(name).closest('.ui-tooltip-target');
        expect(label).toHaveAttribute('tabindex', '0');
        expect(label).toHaveAttribute('data-tip', REVIEW_STATS_CARD_EXPLANATIONS[key]);
        expect(label).toHaveAccessibleDescription(REVIEW_STATS_CARD_EXPLANATIONS[key]);
      }
    });

    test('each column heading shown, Reviewer included, is described by how it is counted', () => {
      window.localStorage.setItem(REVIEW_STATS_COLUMNS_STORAGE_KEY, JSON.stringify({ threadComments: true, resolvedThreadComments: true }));
      savedDefaults = { reviewStatsColumns: { threadComments: true, resolvedThreadComments: true } };
      renderContent(buildStats());

      const headers = screen.getAllByRole('columnheader');
      expect(headers).toHaveLength(11);
      headers.forEach((header) => {
        const target = header.querySelector('.ui-tooltip-target');
        const description = target.getAttribute('data-tip');
        expect(description).toBeTruthy();
        expect(target).toHaveAccessibleDescription(description);
        // Its name is still just the heading.
        expect(header).toHaveAccessibleName(header.querySelector('.stats-explained').textContent);
      });
      expect(headers[0].querySelector('.ui-tooltip-target')).toHaveAttribute('data-tip', REVIEW_STATS_COLUMN_EXPLANATIONS.reviewer);
    });

    test('the PRs card says which PRs it counts: every stored PR, or those with activity in the dates', () => {
      const { unmount } = renderContent(buildStats());
      expect(screen.getByRole('group', { name: 'PRs' })).toHaveTextContent('Every stored PR');
      unmount();

      renderContent(buildStats(), {
        reviewStatsOverrides: { getNormalizedStatsDateRange: () => ({ startDate: '2026-07-01', endDate: '' }) },
      });
      expect(screen.getByRole('group', { name: 'PRs' })).toHaveTextContent('With review activity in the dates');
    });
  });

  describe('the table: its columns, the Columns menu and the reviewer cell', () => {
    // The heading's own text, not its tooltip's hidden description.
    const headings = () => screen.getAllByRole('columnheader').map((cell) => cell.querySelector('.stats-explained').textContent);
    const columnsBox = (name) => screen.getByRole('checkbox', { name });

    test('starts without Thread comments and Resolved thread comments; Reviewer always shows', () => {
      renderContent(buildStats());

      expect(headings()).toEqual([
        'Reviewer',
        'Comments',
        'Reviews',
        'Approvals',
        'Risky approvals',
        'High-risk approvals',
        'Useful comments',
        'Comments → author commit',
        'PRs touched',
      ]);
      const menu = screen.getByRole('group', { name: 'Columns' });
      expect(within(menu).queryByRole('checkbox', { name: 'Reviewer' })).not.toBeInTheDocument();
      expect(columnsBox('Thread comments')).not.toBeChecked();
      expect(columnsBox('Comments')).toBeChecked();
      // Each row's cells line up with the headings.
      const alexRow = screen.getByRole('rowheader', { name: /Alex/ }).closest('tr');
      expect(alexRow.children).toHaveLength(9);
    });

    test('a column ticked in the menu shows, in its place, and the choice is saved in user-defaults.json and the browser copy', async () => {
      const user = userEvent.setup();
      savedDefaults = { repo: 'owner/repo' };
      renderContent(buildStats());
      await waitFor(() => expect(fetchMock).toHaveBeenCalled());

      await user.click(columnsBox('Thread comments'));
      await user.click(columnsBox('PRs touched'));

      expect(headings().slice(0, 3)).toEqual(['Reviewer', 'Comments', 'Thread comments']);
      expect(headings()).not.toContain('PRs touched');
      await waitFor(() => expect(savedDefaults.reviewStatsColumns).toEqual({ threadComments: true, prCount: false }));
      expect(savedDefaults.repo).toBe('owner/repo');
      expect(JSON.parse(window.localStorage.getItem(REVIEW_STATS_COLUMNS_STORAGE_KEY))).toEqual({ threadComments: true, prCount: false });

      // Back to the defaults: nothing left to save.
      await user.click(columnsBox('Thread comments'));
      await user.click(columnsBox('PRs touched'));
      await waitFor(() => expect(savedDefaults).not.toHaveProperty('reviewStatsColumns'));
    });

    test('the choices saved in user-defaults.json apply once read, over the browser copy', async () => {
      window.localStorage.setItem(REVIEW_STATS_COLUMNS_STORAGE_KEY, JSON.stringify({ threadComments: true }));
      savedDefaults = { reviewStatsColumns: { resolvedThreadComments: true, comments: false, unknown: true } };
      renderContent(buildStats());

      // The browser copy draws first...
      expect(headings()).toContain('Thread comments');
      // ...then the saved choices take over.
      await waitFor(() => expect(headings()).toContain('Resolved thread comments'));
      expect(headings()).not.toContain('Thread comments');
      expect(headings()).not.toContain('Comments');
    });

    test('each reviewer is a row header with an avatar, the display name, and the login on hover, opening them on Authors', () => {
      const stats = buildStats();
      stats.reviewerRows[0] = { ...stats.reviewerRows[0], login: 'alex-k', name: 'Alex Kim' };
      renderContent(stats);

      const header = screen.getByRole('rowheader', { name: 'Alex Kim' });
      expect(header.querySelector('.ui-avatar')).toHaveTextContent('AK');
      const reviewer = within(header).getByRole('button', { name: 'Alex Kim' });
      expect(reviewer).toHaveAttribute('title', 'alex-k - open on Authors');

      const opened = [];
      const handler = (event) => opened.push(event.detail);
      window.addEventListener(OPEN_AUTHOR_EVENT, handler);
      reviewer.click();
      window.removeEventListener(OPEN_AUTHOR_EVENT, handler);
      expect(opened).toEqual([{ login: 'alex-k', fallbackName: 'Alex Kim', from: reviewer }]);
    });

    test('the viewer is marked "(you)" with the avatar ring', () => {
      const stats = buildStats();
      stats.reviewerRows[0] = { ...stats.reviewerRows[0], login: 'me', name: 'Me Myself' };
      render(
        <TabStateContext.Provider value={{ activeDataTab: 'review-stats', setActiveDataTab: () => {} }}>
          <PrDataProvider initialPayload={{ byPrNumber: { 1: {} } }}>
            {/* Inside PrDataProvider, which provides its own. */}
            <ActorIdentityContext.Provider value={{ ...defaultActorIdentity, getEffectiveViewerLogin: () => 'me', getEffectiveViewerKey: () => 'me' }}>
              <ReviewStatsContext.Provider value={{ ...defaultReviewStats, ...buildReviewStatsOverrides(stats) }}>
                <ReviewStatsContent />
              </ReviewStatsContext.Provider>
            </ActorIdentityContext.Provider>
          </PrDataProvider>
        </TabStateContext.Provider>,
      );

      const header = screen.getByRole('rowheader', { name: /Me Myself/ });
      expect(header).toHaveTextContent('Me Myself (you)');
      expect(header.querySelector('.ui-avatar')).toHaveAttribute('data-viewer', 'true');
    });

    test('the table sits in a box that scrolls sideways', () => {
      renderContent(buildStats());
      expect(screen.getByRole('table', { name: 'Reviewers' }).parentElement).toHaveClass('stats-table-scroll');
    });
  });
});
