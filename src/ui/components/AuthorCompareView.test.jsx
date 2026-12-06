/** @jest-environment jsdom */

const { render, screen, within, fireEvent } = require('@testing-library/react');
require('@testing-library/jest-dom');
const { AuthorCompareView, AUTHOR_COMPARE_STORAGE_KEY, authorCompareCsvRows } = require('./AuthorCompareView');
const { AuthorsViewMode, AUTHORS_MODE_STORAGE_KEY } = require('./AuthorsViewMode');
const { AUTHOR_STATS_RANGE_STORAGE_KEY } = require('./AuthorStatsSection');
const { PrDataProvider } = require('../state/PrDataProvider');
const { initialStatsRangeDates } = require('../state/useStatsRange');
const { AuthorInsightsProvider } = require('./AuthorInsightsProvider');
const { openAuthor } = require('../state/useOpenAuthor');

const pr = (key, data) => ({ repo: 'acme/web', prNumber: key, data: { number: key, createdAt: '2026-07-01T12:00:00Z', ...data } });
const ROWS = {
  'acme/web#1': pr('1', { authorLogin: 'ana', mergedAt: '2026-07-03T12:00:00Z', additions: '10', deletions: '5' }),
  'acme/web#2': pr('2', { authorLogin: 'ana', mergedAt: '2026-08-03T12:00:00Z', additions: '20', deletions: '5' }),
  'acme/web#3': pr('3', { authorLogin: 'bo', additions: '300', deletions: '100' }),
  'acme/web#4': pr('4', { authorLogin: 'cy', mergedAt: '2026-07-05T12:00:00Z', additions: '1', deletions: '1' }),
};

const renderView = (ui = <AuthorCompareView />) =>
  render(
    <PrDataProvider initialStatsViewState={initialStatsRangeDates()} initialPayload={{ actorsMap: { ana: 'Ana Lima', bo: 'Bo Chan', cy: 'Cy Diaz' }, byPrNumber: ROWS }}>
      <AuthorInsightsProvider>{ui}</AuthorInsightsProvider>
    </PrDataProvider>,
  );

const table = () => screen.getByRole('table', { name: 'Authors compared' });
const authorOrder = () => within(table()).getAllByRole('rowheader').map((cell) => cell.textContent);
const columnIndex = (label) => within(table()).getAllByRole('columnheader').findIndex((cell) => cell.textContent.startsWith(label));
const cellOf = (author, label) => within(table()).getByRole('rowheader', { name: new RegExp(author) }).closest('tr').children[columnIndex(label)];

describe('AuthorCompareView', () => {
  beforeEach(() => window.localStorage.setItem(AUTHOR_STATS_RANGE_STORAGE_KEY, 'all'));
  afterEach(() => window.localStorage.clear());

  test('starts with the authors with the most PRs, a row each sorted by PRs merged, and the team row', () => {
    renderView();
    expect(authorOrder()).toEqual(['ALAna Lima', 'CDCy Diaz', 'BCBo Chan', 'Team']);
    expect(cellOf('Ana', 'PRs opened')).toHaveTextContent('2');
    expect(cellOf('Ana', 'PRs merged')).toHaveTextContent('2');
    expect(cellOf('Ana', 'Lines changed')).toHaveTextContent('40+30 −10');
    expect(cellOf('Bo', 'Time to merge')).toHaveTextContent('-');
    expect(screen.getByRole('group', { name: 'PRs merged by month: highlight a person' })).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'PRs merged by month' })).toBeInTheDocument();
  });

  test('a heading sorts by it, and again the other way', () => {
    renderView();
    const heading = within(table()).getByRole('button', { name: 'Lines changed' });
    fireEvent.click(heading);
    expect(authorOrder().slice(0, 3)).toEqual(['BCBo Chan', 'ALAna Lima', 'CDCy Diaz']);
    fireEvent.click(heading);
    expect(authorOrder().slice(0, 3)).toEqual(['CDCy Diaz', 'ALAna Lima', 'BCBo Chan']);
    expect(heading.closest('th')).toHaveAttribute('aria-sort', 'ascending');
  });

  test('removing an author keeps the pick in this browser', () => {
    renderView();
    fireEvent.click(screen.getByRole('button', { name: 'Remove Cy Diaz' }));
    expect(authorOrder()).toEqual(['ALAna Lima', 'BCBo Chan', 'Team']);
    expect(JSON.parse(window.localStorage.getItem(AUTHOR_COMPARE_STORAGE_KEY))).toEqual(['ana', 'bo']);
  });

  test('the team row gives the counts as an average per author, and the better way of a column is marked', () => {
    renderView();
    // 4 PRs, 3 merged, over 3 authors.
    expect(cellOf('Team', 'PRs opened')).toHaveTextContent('1.3 per author');
    expect(cellOf('Team', 'PRs merged')).toHaveTextContent('1 per author');
    expect(cellOf('Team', 'Lines changed')).toHaveTextContent('147 per author');
    // Smaller PRs are better: Cy's 2 lines.
    expect(within(table()).getByRole('columnheader', { name: /Median size/ })).toHaveTextContent('lower is better');
    expect(cellOf('Cy', 'Median size')).toHaveClass('author-compare-best');
    expect(cellOf('Cy', 'Median size')).toHaveTextContent('best');
    expect(cellOf('Ana', 'Median size')).not.toHaveClass('author-compare-best');
    // No better way for PRs opened.
    expect(within(table()).getByRole('columnheader', { name: /PRs opened/ })).not.toHaveTextContent('better');
  });

  test('Download CSV saves the table in its order: waits in hours, shares in percent, and the team row', async () => {
    const blobs = [];
    Object.assign(window.URL, { createObjectURL: jest.fn((blob) => blobs.push(blob) && 'blob:x'), revokeObjectURL: jest.fn() });
    const click = jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    renderView();
    fireEvent.click(screen.getByRole('button', { name: 'Download CSV' }));
    expect(click).toHaveBeenCalledTimes(1);
    expect(click.mock.contexts[0].download).toMatch(/^authors-compared-\d{4}-\d{2}-\d{2}\.csv$/);
    // jsdom's Blob has no text().
    const text = await new Promise((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.readAsText(blobs[0]);
    });
    const lines = text.replace(/^\uFEFF/, '').trim().split('\r\n');
    expect(lines[0]).toBe(
      'Author,Login,PRs opened,PRs merged,Lines changed,Median size (lines),First response (hours),Time to merge (hours),Changes requested (%),Review rounds,Comments per PR,Threads resolved (%),PRs responded to,Their response time (hours)',
    );
    expect(lines.map((line) => line.split(',').slice(0, 5).join(','))).toEqual([
      'Author,Login,PRs opened,PRs merged,Lines changed',
      'Ana Lima,ana,2,2,40',
      'Cy Diaz,cy,1,1,2',
      'Bo Chan,bo,1,0,400',
      'Team,,1.3,1,147.3',
    ]);
    click.mockRestore();
  });

  test('the CSV leaves a cell empty where there is no number', () => {
    const team = { size: null, firstReviewMs: 2 * 60 * 60 * 1000, mergeMs: null, changesRequestedShare: 0.5, reviewRounds: null, commentsReceived: null, resolvedShare: null };
    const row = { key: 'ana', merged: 0, linesAdded: 0, linesDeleted: 0, stats: { prs: 1, size: null, firstReviewMs: null, mergeMs: null, changesRequestedPrs: 0, reviewedPrs: 0, reviewRounds: null, commentsPerPr: null, resolvedThreads: 0, threads: 0, given: { prs: 0, firstResponseMs: 90 * 60 * 1000 } } };
    const rows = authorCompareCsvRows([row], () => 'Ana', team, { authors: 1, prs: 1, merged: 0, lines: 0 });
    expect(rows[1]).toEqual(['Ana', 'ana', 1, 0, 0, null, null, null, null, null, null, null, 0, 1.5]);
    expect(rows[2]).toEqual(['Team', '', 1, 0, 0, null, 2, null, 50, null, null, null, null, null]);
  });

  test('with no one picked, it says to pick authors', () => {
    window.localStorage.setItem(AUTHOR_COMPARE_STORAGE_KEY, '[]');
    renderView();
    expect(screen.getByText('Pick authors to compare.')).toBeInTheDocument();
  });
});

describe('AuthorsViewMode', () => {
  afterEach(() => window.localStorage.clear());

  test('switches between one author and the comparison, kept in this browser; opening a person goes back to one', () => {
    render(
      <PrDataProvider initialPayload={{ byPrNumber: ROWS }}>
        <AuthorsViewMode one={<p>One</p>} compare={<p>Many</p>} />
      </PrDataProvider>,
    );
    expect(screen.getByText('One')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Compare authors' }));
    expect(screen.getByText('Many')).toBeInTheDocument();
    expect(window.localStorage.getItem(AUTHORS_MODE_STORAGE_KEY)).toBe('compare');
    fireEvent.click(screen.getByRole('button', { name: 'Compare authors' }));
    const { act } = require('@testing-library/react');
    act(() => {
      openAuthor('ana', 'Ana');
    });
    expect(screen.getByText('One')).toBeInTheDocument();
  });
});
