import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useOptionalPrData } from './PrDataContext';

// A clone named in Settings › Local clones, as the server found it.
export interface LocalRepoStatus {
  path: string;
  ok: boolean;
  error?: string;
  branchCount?: number;
  worktreeCount?: number;
  // The repo's default branch, as the clone has it.
  defaultBranch?: string;
  // How Check out makes a PR's worktree; plain git without.
  checkout?: LocalRepoCheckout;
  // How New branch (Tracked Branches) last made one: "switch" the clone's
  // folder; a new worktree without.
  newBranch?: 'switch';
}

// The user's own checkout command instead of git (forks: for forks' PRs
// too), a command run in a worktree git made, the folder pattern for git's
// worktrees, and variables given to the commands. cleanupList and
// cleanupRemove: the repo's own commands for Clean up, else plain git.
export interface LocalRepoCheckout {
  command?: string;
  forks?: boolean;
  after?: string;
  folder?: string;
  env?: Record<string, string>;
  cleanupList?: string;
  cleanupRemove?: string;
}

// This computer's commands for the pane's Open in editor and Terminal;
// VS Code's code and the system's terminal without.
export interface OpenWithSettings {
  editor?: string;
  terminal?: string;
}

// What this computer has of a PR's branch (GET /view-prs/local-branches):
// ahead/behind compared with the PR's newest commit as last fetched -
// exact false when counted from the PR's commits (its newest isn't in the
// clone yet), diverged when neither can say.
export interface LocalBranchInfo {
  branch: string;
  oid: string;
  worktreePath?: string;
  // Its worktree is mid-rebase (stopped on a conflict, or at an edit).
  rebasing?: boolean;
  ahead?: number;
  behind?: number;
  exact?: boolean;
  diverged?: boolean;
  // Found by the PR's branch's name alone, tracking nothing: perhaps not
  // the PR's code.
  nameOnly?: boolean;
  // Its commits on neither the PR (as last fetched) nor the clone's copy of
  // the remote branch it tracks; absent when the clone can't tell, or for
  // a branch found by its name alone.
  unpushed?: number;
}

// A branch tracked without a PR, as this computer's clone has it (GET
// /view-prs/local-branches' branches, keyed repo:branch). found false: the
// clone has no local branch of that name. Absent: no readable clone of its
// repo here.
export interface TrackedBranchStatus {
  found: boolean;
  branch?: string;
  oid?: string;
  committedAt?: string;
  subject?: string;
  worktreePath?: string;
  rebasing?: boolean;
  // The remote branch it tracks, ahead/behind the clone's copy of it (as of
  // its last fetch); gone when the clone has no copy.
  upstream?: { remote: string; branch: string; ahead?: number; behind?: number; gone?: boolean };
  // Its newest commit is on one of the repo's remote branches; unpushed:
  // its commits on none of them.
  pushed?: boolean;
  unpushed?: number;
  // What it's compared with (its own base, else the default branch), and
  // how far ahead and behind; baseMissing when the clone hasn't got it.
  base?: string;
  baseAhead?: number;
  baseBehind?: number;
  baseMissing?: boolean;
  // A PR's branch now: its PR (done: merged or closed).
  pr?: { number: string; done: boolean; merged?: boolean };
}

// How Check out would make an open PR's worktree, as the server decides
// it: with the repo's checkout command or with git; fork: a fork's PR.
export interface CheckoutPlan {
  how: 'command' | 'git';
  fork: boolean;
}

export interface LocalBranchesValue {
  repos: Record<string, LocalRepoStatus>;
  prs: Record<string, LocalBranchInfo>;
  // The branches tracked without a PR, by repo:branch.
  branches: Record<string, TrackedBranchStatus>;
  plans: Record<string, CheckoutPlan>;
  // The server's platform (win32, darwin, linux), '' until known: Explorer
  // or Finder by it.
  platform: string;
  openWith: OpenWithSettings;
  // Whether the server has answered yet: until then no repo has a clone.
  loaded: boolean;
  // Asks again now (after a clone is saved or removed).
  refresh: () => void;
  // Settings' answers, until the next check.
  setRepos: (repos: Record<string, LocalRepoStatus>) => void;
  // What the last sync of tracked branches with their PRs changed, until
  // it's been shown (POST /view-prs/tracked-branches/sync): null when
  // nothing has.
  branchPrChanges: BranchPrChanges | null;
  clearBranchPrChanges: () => void;
}

// A tracked branch that became its PR, or was tracked again once its PR
// was closed without merging.
export interface BranchPrChange {
  repo: string;
  branch: string;
  number: string;
  note?: string;
}
export interface BranchPrChanges {
  // Each sync's own, so the same words aren't taken for nothing new.
  id: number;
  converted: BranchPrChange[];
  trackedAgain: BranchPrChange[];
}

export const EMPTY_LOCAL_BRANCHES: LocalBranchesValue = {
  repos: {},
  prs: {},
  branches: {},
  plans: {},
  platform: '',
  openWith: {},
  loaded: false,
  refresh: () => {},
  setRepos: () => {},
  branchPrChanges: null,
  clearBranchPrChanges: () => {},
};
const EMPTY = EMPTY_LOCAL_BRANCHES;
// Exported for tests, which give it a value of their own.
export const LocalBranchesContext = createContext<LocalBranchesValue>(EMPTY);

// How often it looks again while the page is open: branches change as
// you work, not with the PR data - not while the page is hidden. Also when
// the window is focused again (back from the editor), and when the PRs'
// data changes (a new commit).
const POLL_MS = 60 * 1000;

interface LocalBranchesResult {
  ok?: boolean;
  repos?: Record<string, LocalRepoStatus>;
  prs?: Record<string, LocalBranchInfo>;
  branches?: Record<string, TrackedBranchStatus>;
  plans?: Record<string, CheckoutPlan>;
  platform?: string;
  openWith?: OpenWithSettings;
}

/**
 * Each PR's local branch, for the rows' "Local" chip and the pane. Fetched
 * on load, every minute, on focus and when the data changes; nothing kept
 * when nothing changed, so the rows don't re-render.
 */
export function LocalBranchesProvider({ children, pollMs = POLL_MS }: { children: ReactNode; pollMs?: number }) {
  const dataVersion = useOptionalPrData()?.payload?.dataMeta?.dataVersion || '';
  const [state, setState] = useState<{
    repos: Record<string, LocalRepoStatus>;
    prs: Record<string, LocalBranchInfo>;
    branches: Record<string, TrackedBranchStatus>;
    plans: Record<string, CheckoutPlan>;
    platform: string;
    openWith: OpenWithSettings;
    loaded: boolean;
  }>({
    repos: {},
    prs: {},
    branches: {},
    plans: {},
    platform: '',
    openWith: {},
    loaded: false,
  });
  const lastText = useRef('');
  const inFlight = useRef(false);
  // Asked for while a check was running (a clone just saved): once more after it.
  const again = useRef(false);

  const [branchPrChanges, setBranchPrChanges] = useState<BranchPrChanges | null>(null);
  const syncing = useRef(false);
  const syncId = useRef(0);
  // Tracked branches whose PR has opened become it, and converted ones
  // whose PR was closed without merging come back - after each look at the
  // clones (the server asks GitHub what the rows can't tell, a few minutes
  // apart). A change moves the data's version, which loads it again.
  const sync = useCallback(async (): Promise<void> => {
    if (syncing.current) return;
    syncing.current = true;
    try {
      const response = await fetch('/view-prs/tracked-branches/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      });
      if (!response.ok) return;
      const result = (await response.json()) as { converted?: BranchPrChange[]; trackedAgain?: BranchPrChange[] };
      const converted = result.converted || [];
      const trackedAgain = result.trackedAgain || [];
      if (converted.length === 0 && trackedAgain.length === 0) return;
      syncId.current += 1;
      setBranchPrChanges({ id: syncId.current, converted, trackedAgain });
    } catch (_error) {
      // Next time.
    } finally {
      syncing.current = false;
    }
  }, []);

  const load = useCallback(async (): Promise<void> => {
    if (inFlight.current) {
      again.current = true;
      return;
    }
    inFlight.current = true;
    try {
      const response = await fetch('/view-prs/local-branches', { cache: 'no-store' });
      if (!response.ok) return;
      const result = (await response.json()) as LocalBranchesResult;
      const next = {
        repos: result.repos || {},
        prs: result.prs || {},
        branches: result.branches || {},
        plans: result.plans || {},
        platform: result.platform || '',
        openWith: result.openWith || {},
        loaded: true,
      };
      if (Object.keys(next.repos).length > 0) void sync();
      const text = JSON.stringify(next);
      if (text === lastText.current) return;
      lastText.current = text;
      setState(next);
    } catch (_error) {
      // Next time.
    } finally {
      inFlight.current = false;
      if (again.current) {
        again.current = false;
        void load();
      }
    }
  }, [sync]);

  useEffect(() => {
    void load();
  }, [load, dataVersion]);

  useEffect(() => {
    // Not while the page is hidden (another tab): coming back checks.
    const timer = window.setInterval(() => {
      if (document.visibilityState !== 'hidden') void load();
    }, pollMs);
    const onFocus = () => void load();
    window.addEventListener('focus', onFocus);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', onFocus);
    };
  }, [load, pollMs]);

  const setRepos = useCallback((repos: Record<string, LocalRepoStatus>) => {
    setState((previous) => ({ ...previous, repos }));
    lastText.current = '';
  }, []);

  const value = useMemo<LocalBranchesValue>(
    () => ({ ...state, refresh: () => void load(), setRepos, branchPrChanges, clearBranchPrChanges: () => setBranchPrChanges(null) }),
    [state, load, setRepos, branchPrChanges],
  );
  return <LocalBranchesContext.Provider value={value}>{children}</LocalBranchesContext.Provider>;
}

export const useLocalBranches = () => useContext(LocalBranchesContext);

export const useLocalBranch = (repo: string, prNumber: string | number | undefined): LocalBranchInfo | null =>
  useContext(LocalBranchesContext).prs[`${repo}#${prNumber}`] || null;

export const useCheckoutPlan = (repo: string, prNumber: string | number | undefined): CheckoutPlan | null =>
  useContext(LocalBranchesContext).plans[`${repo}#${prNumber}`] || null;

// Your own PR's local commits GitHub doesn't have (as far as the clone can
// tell): the count, else 0.
export const unpushedOf = (info: LocalBranchInfo, mine: boolean): number => (mine ? info.unpushed || 0 : 0);

// "Up to date", "2 behind", "1 ahead, 3 behind", "Differs from GitHub" -
// for your own PR, what isn't pushed in place of ahead: "2 not pushed, 1
// behind", "Differs from GitHub, 2 not pushed".
export const describeLocalBranch = (info: LocalBranchInfo, { mine = false }: { mine?: boolean } = {}): string => {
  const unpushed = unpushedOf(info, mine);
  const notPushed = unpushed ? `${unpushed} not pushed` : '';
  if (info.diverged) return ['Differs from GitHub', notPushed].filter(Boolean).join(', ');
  const ahead = info.ahead || 0;
  const behind = info.behind || 0;
  if (!ahead && !behind) return 'Up to date';
  const parts = [notPushed || (ahead ? `${ahead} ahead` : ''), behind ? `${behind}${info.exact === false ? '+' : ''} behind` : ''].filter(Boolean);
  return parts.join(', ');
};
