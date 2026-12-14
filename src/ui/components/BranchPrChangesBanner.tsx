/**
 * BranchPrChangesBanner - says which tracked branches just became their
 * PR (with Undo and Show PR), and which came back from a PR closed without
 * merging (LocalBranchesContext's branchPrChanges). Above the sections, so
 * it's seen whether Tracked Branches is open, closed or hidden. Stays
 * until closed, or for a few minutes.
 *
 * @module components/BranchPrChangesBanner
 */

import { useEffect, useState } from 'react';
import { Button, IconButton } from './ui/Button';
import { Icon } from './ui/Icon';
import { useLocalBranches, type BranchPrChange } from '../state/LocalBranchesContext';
import { useSnackbar } from '../state/SnackbarContext';
import { postJson } from '../helpers/pr-http.helpers.ts';
import { trackedBranchKey } from '../helpers/tracked-branches.helpers.ts';

// How long it stays without being closed.
export const BRANCH_PR_CHANGES_MS = 3 * 60 * 1000;

export interface BranchPrChangesBannerProps {
  // The branch shown in the pane (repo:branch): let go of once it's a PR.
  selectedBranchKey?: string;
  onClearBranchSelection?: () => void;
  // Opens a PR in the pane.
  onShowPr?: (number: string, repo: string) => void;
}

export function BranchPrChangesBanner({ selectedBranchKey = '', onClearBranchSelection, onShowPr }: BranchPrChangesBannerProps) {
  const { branchPrChanges, clearBranchPrChanges, refresh } = useLocalBranches();
  const { showError } = useSnackbar();
  // Undone here: their line goes.
  const [undoneKeys, setUndoneKeys] = useState<string[]>([]);
  const id = branchPrChanges?.id;
  useEffect(() => {
    if (!branchPrChanges) return undefined;
    setUndoneKeys([]);
    if (selectedBranchKey && branchPrChanges.converted.some((item) => trackedBranchKey(item.repo, item.branch) === selectedBranchKey)) {
      onClearBranchSelection?.();
    }
    const timer = window.setTimeout(clearBranchPrChanges, BRANCH_PR_CHANGES_MS);
    return () => window.clearTimeout(timer);
    // Only for a new sync's changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  if (!branchPrChanges) return null;
  const converted = branchPrChanges.converted.filter((item) => !undoneKeys.includes(trackedBranchKey(item.repo, item.branch)));
  const { trackedAgain } = branchPrChanges;
  if (converted.length === 0 && trackedAgain.length === 0) return null;

  const undo = async (item: BranchPrChange) => {
    const key = trackedBranchKey(item.repo, item.branch);
    setUndoneKeys((previous) => [...previous, key]);
    try {
      const { response, result } = await postJson<{ ok?: boolean; error?: string }>('/view-prs/tracked-branches/undo-conversion', {
        repo: item.repo,
        branch: item.branch,
      });
      if (!response.ok || result.ok === false) {
        setUndoneKeys((previous) => previous.filter((value) => value !== key));
        showError(`Couldn't track ${item.branch} again`, result.error || `HTTP ${response.status}`);
      } else refresh();
    } catch (error) {
      setUndoneKeys((previous) => previous.filter((value) => value !== key));
      showError(`Couldn't track ${item.branch} again`, error instanceof Error ? error.message : String(error));
    }
  };

  return (
    <div className="branch-pr-changes" role="status" aria-label="Tracked branches and their PRs">
      <Icon name="pr" size={16} className="branch-pr-changes-icon" />
      <ul>
        {converted.map((item) => (
          <li key={`converted-${item.repo}:${item.branch}`}>
            <span>
              Tracked branch {item.branch} is PR #{item.number} now
              {item.note ? ', its note in the PR’s Other notes' : ''}.
            </span>
            {onShowPr && <Button onClick={() => onShowPr(item.number, item.repo)}>Show PR</Button>}
            <Button onClick={() => void undo(item)}>Undo</Button>
          </li>
        ))}
        {trackedAgain.map((item) => (
          <li key={`again-${item.repo}:${item.branch}`}>
            <span>
              PR #{item.number} was closed without merging, so {item.branch} is a tracked branch again{item.note ? ', with its note' : ''}.
            </span>
          </li>
        ))}
      </ul>
      <IconButton icon="close" label="Close" onClick={clearBranchPrChanges} />
    </div>
  );
}
