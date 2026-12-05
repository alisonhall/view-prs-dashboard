/** @jest-environment jsdom */

const { render, screen, fireEvent } = require('@testing-library/react');
require('@testing-library/jest-dom');
const { StatsVisuals } = require('./StatsVisuals');
const { ReviewStatsContext, defaultReviewStats } = require('../state/ReviewStatsContext');

const buildReviewerRows = () => [
  {
    name: 'Alex',
    login: 'alex',
    comments: 2,
    threadComments: 1,
    reviews: 3,
    approvals: 2,
    riskyApprovals: 1,
    highRiskApprovals: 0,
    usefulnessSignals: 1,
    resolvedThreadComments: 1,
    commentsFollowedByAuthorCommit: 1,
    prCount: 2,
  },
];

const renderVisuals = (props, reviewStatsOverrides = {}) =>
  render(
    <ReviewStatsContext.Provider value={{ ...defaultReviewStats, ...reviewStatsOverrides }}>
      <StatsVisuals {...props} />
    </ReviewStatsContext.Provider>,
  );

describe('StatsVisuals', () => {
  test('given no reviewer rows, when rendering, then nothing is rendered', () => {
    const { container } = renderVisuals({ stats: { reviewerRows: [] } });
    expect(container).toBeEmptyDOMElement();
  });

  test('given reviewer rows, when rendering, then the top-reviewer graph cards render folded away, without the totals card', () => {
    renderVisuals({ stats: { reviewerRows: buildReviewerRows() }, rows: [], actorsMap: {} });

    expect(screen.queryByText('Visible metric totals')).not.toBeInTheDocument();
    expect(screen.getByText('Top reviewers by comments')).toBeInTheDocument();
    expect(screen.getByText('Top reviewers by approvals')).toBeInTheDocument();
    expect(screen.getByText('Top reviewers by useful comments')).toBeInTheDocument();
    expect(document.querySelectorAll('.stats-graph-card')).toHaveLength(3);
    // The table has the same numbers, so they start folded.
    const folded = document.querySelector('details.stats-visuals-top');
    expect(folded).not.toHaveAttribute('open');
    expect(folded.querySelectorAll('.stats-graph-card')).toHaveLength(3);
  });

  test('given aggregateReviewerCommentsTimeline returns series, when rendering, then the activity chart renders', () => {
    renderVisuals(
      { stats: { reviewerRows: buildReviewerRows() }, rows: [], actorsMap: {} },
      {
        aggregateReviewerCommentsTimeline: () => ({
          dates: ['2026-07-01'],
          series: [{ login: 'alex', actor: 'Alex', points: [{ label: 'Jul 1', value: 3 }] }],
        }),
      },
    );

    expect(screen.getByText('Comments and reviews over time per reviewer')).toBeInTheDocument();
  });

  test('given reviewers in the table\'s order, when rendering, then each top list is ordered by its own number, and approvals split by risk add up', () => {
    const base = buildReviewerRows()[0];
    const reviewerRows = [
      { ...base, name: 'Few comments', login: 'few', comments: 1, threadComments: 1, approvals: 9, riskyApprovals: 3, highRiskApprovals: 1, usefulnessSignals: 1 },
      { ...base, name: 'Many comments', login: 'many', comments: 20, threadComments: 5, approvals: 1, riskyApprovals: 0, highRiskApprovals: 0, usefulnessSignals: 12 },
    ];
    renderVisuals({ stats: { reviewerRows }, rows: [], actorsMap: {} });

    const card = (title) => screen.getByText(title).closest('.stats-graph-card');
    const names = (title) => Array.from(card(title).querySelectorAll('.stats-graph-label')).map((node) => node.textContent);
    expect(names('Top reviewers by comments')[0]).toContain('Many comments');
    expect(names('Top reviewers by approvals')[0]).toContain('Few comments');
    expect(names('Top reviewers by useful comments')[0]).toContain('Many comments');
    // Comments: 20 (5 in threads, 15 top-level), not comments + reviews + approvals.
    expect(card('Top reviewers by comments')).toHaveTextContent('20');
    expect(card('Top reviewers by comments')).toHaveTextContent('5 in review threads');
    // Approvals: 9, of which 3 risky (1 high-risk) - not 9 + 3 + 1.
    expect(card('Top reviewers by approvals')).toHaveTextContent('9');
    expect(card('Top reviewers by approvals')).not.toHaveTextContent('13');
    expect(card('Top reviewers by useful comments')).toHaveTextContent('60% of their 20 comments');
  });

  test('given a graph card header click, when clicked, then setStatsViewState fires with the matching sortBy', () => {
    const setStatsViewState = jest.fn();

    renderVisuals(
      { stats: { reviewerRows: buildReviewerRows() }, rows: [], actorsMap: {} },
      { setStatsViewState },
    );

    screen.getByText('Top reviewers by approvals').click();
    expect(setStatsViewState).toHaveBeenCalledWith({ sortBy: 'approvals' });
  });

  test('given PRs with reviews by others, when rendering, then Who reviews whom shows a cell per reviewer and author', () => {
    const rows = [
      { repo: 'acme/web', prNumber: '1', data: { authorLogin: 'ana', reviews: [{ authorLogin: 'alex', submittedAt: '2026-07-01T10:00:00Z', state: 'APPROVED' }] } },
    ];
    renderVisuals({ stats: { reviewerRows: buildReviewerRows() }, rows });
    const grid = screen.getByRole('table', { name: 'Who reviews whom: PRs they reviewed or commented on' });
    expect(grid).toHaveTextContent('alex');
    expect(screen.getByTitle("alex on ana's PRs: 1 PRs they reviewed or commented on")).toHaveTextContent('1');
  });

  test('given open PRs that request reviews, when opening a count, then Response time and queue lists the PRs waiting on that reviewer', () => {
    const rows = [
      {
        repo: 'acme/web',
        prNumber: '7',
        section: 'open',
        data: {
          number: '7',
          title: 'Add search',
          authorLogin: 'ana',
          requestedReviewers: [{ login: 'alex' }],
          reviewRequestTimes: [{ login: 'alex', requestedAt: '2026-07-01T00:00:00Z' }],
        },
      },
    ];
    renderVisuals({ stats: { reviewerRows: buildReviewerRows() }, rows });
    const card = screen.getByRole('region', { name: 'Response time and queue' });
    expect(card).toHaveTextContent('1 review request is waiting now');
    fireEvent.click(screen.getByRole('button', { name: 'Waiting on alex: 1 PR. Show them' }));
    expect(screen.getByRole('list', { name: 'Waiting on alex' })).toHaveTextContent('Add search');
  });

  test('given a Who reviews whom cell, when clicking it, then the PRs behind it show with what the reviewer did', () => {
    const rows = [
      {
        repo: 'acme/web',
        prNumber: '3',
        data: { number: '3', title: 'Fix nav', authorLogin: 'ana', reviews: [{ authorLogin: 'alex', submittedAt: '2026-07-01T10:00:00Z', state: 'APPROVED' }] },
      },
    ];
    renderVisuals({ stats: { reviewerRows: buildReviewerRows() }, rows });
    fireEvent.click(screen.getByRole('button', { name: "alex on ana's PRs: 1. Show the PRs" }));
    expect(screen.getByRole('region', { name: "alex on ana's PRs" })).toHaveTextContent('Fix nav');
    expect(screen.getByRole('region', { name: "alex on ana's PRs" })).toHaveTextContent('1 review');
  });

  test('given answered review requests, when opening Answered, then each PR shows how fast they responded', () => {
    const rows = [
      {
        repo: 'acme/web',
        prNumber: '8',
        section: 'merged',
        data: {
          number: '8',
          title: 'Add cache',
          authorLogin: 'ana',
          reviewRequestTimes: [{ login: 'alex', requestedAt: '2026-07-01T08:00:00Z' }],
          reviews: [{ authorLogin: 'alex', submittedAt: '2026-07-01T13:00:00Z', state: 'APPROVED' }],
        },
      },
    ];
    renderVisuals({ stats: { reviewerRows: buildReviewerRows() }, rows });
    fireEvent.click(screen.getByRole('button', { name: 'Answered by alex: 1 PR. Show them' }));
    expect(screen.getByRole('list', { name: 'Answered by alex' })).toHaveTextContent('responded in 5h');
  });
});
