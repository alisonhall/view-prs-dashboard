/** @jest-environment jsdom */

import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { EMPTY_LOCAL_BRANCHES, LocalBranchesContext, type LocalBranchesValue } from '../state/LocalBranchesContext';
import { SnackbarContext, type SnackbarValue } from '../state/SnackbarContext';
import { BranchPrChangesBanner } from './BranchPrChangesBanner';

const posted: Array<{ url: string; body: unknown }> = [];
beforeEach(() => {
  posted.length = 0;
  (global as unknown as { fetch: unknown }).fetch = jest.fn(async (url: string, init?: RequestInit) => {
    posted.push({ url, body: JSON.parse(String(init?.body || '{}')) });
    return { ok: true, status: 200, json: async () => ({ ok: true }) };
  });
});

const CHANGES = {
  id: 1,
  converted: [{ repo: 'acme/app', branch: 'feature/login', number: '12', note: 'Ask Sam' }],
  trackedAgain: [{ repo: 'acme/app', branch: 'spike/cache', number: '9', note: 'Try Redis' }],
};

const renderWith = (value: Partial<LocalBranchesValue>, props: Parameters<typeof BranchPrChangesBanner>[0] = {}) =>
  render(
    <SnackbarContext.Provider value={{ showError: jest.fn(), showWarning: jest.fn() } as unknown as SnackbarValue}>
      <LocalBranchesContext.Provider value={{ ...EMPTY_LOCAL_BRANCHES, ...value }}>
        <BranchPrChangesBanner {...props} />
      </LocalBranchesContext.Provider>
    </SnackbarContext.Provider>,
  );

describe('BranchPrChangesBanner', () => {
  test('says which branches became their PR, with Show PR and Undo, and which came back; the pane lets go of one converted', async () => {
    const user = userEvent.setup();
    const refresh = jest.fn();
    const onClearBranchSelection = jest.fn();
    const onShowPr = jest.fn();
    renderWith({ branchPrChanges: CHANGES, refresh }, { selectedBranchKey: 'acme/app:feature/login', onClearBranchSelection, onShowPr });
    expect(screen.getByText('Tracked branch feature/login is PR #12 now, its note in the PR’s Other notes.')).toBeInTheDocument();
    expect(screen.getByText('PR #9 was closed without merging, so spike/cache is a tracked branch again, with its note.')).toBeInTheDocument();
    expect(onClearBranchSelection).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole('button', { name: 'Show PR' }));
    expect(onShowPr).toHaveBeenCalledWith('12', 'acme/app');
    await user.click(screen.getByRole('button', { name: 'Undo' }));
    expect(posted).toEqual([{ url: '/view-prs/tracked-branches/undo-conversion', body: { repo: 'acme/app', branch: 'feature/login' } }]);
    expect(screen.queryByText(/is PR #12 now/)).not.toBeInTheDocument();
    expect(refresh).toHaveBeenCalled();
  });

  test('closes, and shows nothing without changes', async () => {
    const user = userEvent.setup();
    const clearBranchPrChanges = jest.fn();
    const { unmount } = renderWith({ branchPrChanges: CHANGES, clearBranchPrChanges });
    await user.click(screen.getByRole('button', { name: 'Close' }));
    expect(clearBranchPrChanges).toHaveBeenCalled();
    unmount();
    const { container } = renderWith({ branchPrChanges: null });
    expect(container).toBeEmptyDOMElement();
  });
});
