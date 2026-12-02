/** @jest-environment jsdom */

const { render, screen, within, fireEvent, waitFor } = require('@testing-library/react');
require('@testing-library/jest-dom');
const { AuthorWrittenCommentsSection } = require('./AuthorWrittenCommentsSection');
const { AUTHOR_STATS_RANGE_STORAGE_KEY } = require('./AuthorStatsSection');
const { PrDataProvider } = require('../state/PrDataProvider');
const { initialStatsRangeDates } = require('../state/useStatsRange');
const { StoredPrRepoNamesProvider } = require('../state/RowRepoNamesContext');
const { clearPrDetailsCache } = require('../state/usePrDetails');

const event = (sourceId, actor, channel, occurredAt, extra = {}) => ({ sourceId, actor, channel, occurredAt, ...extra });
const slimRow = (number, authorLogin, commentEvents) => ({
  repo: 'acme/web',
  prNumber: number,
  data: { number, title: `PR ${number}`, authorLogin, detailSlim: true, detailVersion: 'v1', commentEvents, reviewThreads: [] },
});
const ROWS = {
  'acme/web#1': slimRow('1', 'bo', [event('c1', 'ana', 'thread', '2026-07-01T10:00:00Z', { threadId: 't1' }), event('c2', 'bo', 'thread', '2026-07-01T11:00:00Z', { threadId: 't1' })]),
  'acme/web#2': slimRow('2', 'ana', [event('c3', 'ana', 'top-level', '2026-07-05T10:00:00Z')]),
  'acme/web#3': slimRow('3', 'bo', [event('c4', 'bo', 'top-level', '2026-07-05T10:00:00Z')]),
};
const DETAIL = {
  'acme/web#1': {
    detail: {
      commentEvents: [
        event('c1', 'ana', 'thread', '2026-07-01T10:00:00Z', { threadId: 't1', body: 'Could this be shorter?', url: 'u1' }),
        event('c2', 'bo', 'thread', '2026-07-01T11:00:00Z', { threadId: 't1', body: 'Shortened.', url: 'u2' }),
      ],
      reviewThreads: [
        {
          id: 't1',
          isResolved: false,
          comments: [
            { id: 'c1', authorLogin: 'ana', body: 'Could this be shorter?', url: 'u1', path: 'src/x.ts', line: 4 },
            { id: 'c2', authorLogin: 'bo', body: 'Shortened.', url: 'u2' },
          ],
        },
      ],
    },
  },
  'acme/web#2': { detail: { commentEvents: [event('c3', 'ana', 'top-level', '2026-07-05T10:00:00Z', { body: 'Ready for review.' })], reviewThreads: [] } },
};

let requested;
beforeEach(() => {
  window.localStorage.setItem(AUTHOR_STATS_RANGE_STORAGE_KEY, 'all');
  clearPrDetailsCache();
  requested = [];
  global.fetch = jest.fn(async (input, init) => {
    if (String(input).includes('/view-prs/pr-details')) {
      const { prs } = JSON.parse(init.body);
      requested.push(prs.map((pr) => pr.prNumber));
      return { ok: true, json: async () => ({ ok: true, byPrKey: DETAIL }) };
    }
    return { ok: true, json: async () => ({}) };
  });
});
afterEach(() => window.localStorage.clear());

const renderSection = (author = 'ana') =>
  render(
    <PrDataProvider initialStatsViewState={initialStatsRangeDates()} initialPayload={{ byPrNumber: ROWS }} initialSelectedAuthorLogin={author}>
      <StoredPrRepoNamesProvider>
        <AuthorWrittenCommentsSection />
      </StoredPrRepoNamesProvider>
    </PrDataProvider>,
  );

describe('AuthorWrittenCommentsSection', () => {
  test('collapsed with a count; opening it fetches the text of the PRs they commented on, and shows their comments with threads', async () => {
    renderSection();
    expect(screen.getByRole('region', { name: 'Their comments' })).toHaveTextContent('2 comments on 2 PRs, at any time');
    expect(global.fetch).not.toHaveBeenCalledWith(expect.stringContaining('pr-details'), expect.anything());

    fireEvent.click(screen.getByText('Their comments on PRs'));
    expect(await screen.findByText('Ready for review.')).toBeInTheDocument();
    const list = screen.getByRole('list', { name: 'Their comments' });
    expect(requested).toEqual([['2', '1']]);
    expect(within(list).getByText('Could this be shorter?')).toBeInTheDocument();
    expect(within(list).queryByText('Shortened.')).not.toBeInTheDocument();
    fireEvent.click(within(list).getByRole('button', { name: 'Show thread (2 comments)' }));
    expect(within(list).getByText('Shortened.')).toBeInTheDocument();
  });

  test("whose PRs, where, and search narrow the comments", async () => {
    renderSection();
    fireEvent.click(screen.getByText('Their comments on PRs'));
    await screen.findByText('Ready for review.');

    fireEvent.click(screen.getByRole('button', { name: "Others' PRs" }));
    await waitFor(() => expect(screen.queryByText('Ready for review.')).not.toBeInTheDocument());
    expect(screen.getByText('Could this be shorter?')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Any PR' }));
    fireEvent.click(screen.getByRole('button', { name: 'Top-level' }));
    await screen.findByText('Ready for review.');
    expect(screen.queryByText('Could this be shorter?')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'All comments' }));
    fireEvent.change(screen.getByLabelText('Search their comments'), { target: { value: 'shorter' } });
    await screen.findByText('Could this be shorter?');
    expect(screen.queryByText('Ready for review.')).not.toBeInTheDocument();
  });

  test('nothing for someone who has written no comments', () => {
    const { container } = renderSection('cy');
    expect(container).toBeEmptyDOMElement();
  });
});
