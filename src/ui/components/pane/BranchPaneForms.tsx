import { useId, useState } from 'react';
import type { PrTrackedBranch } from '../../types/pr-data.ts';
import { Button } from '../ui/Button';
import { useBranchStarts, previewWorktreeFolder } from '../NewBranchForm';
import { useLocalBranches } from '../../state/LocalBranchesContext';
import { postJson, sendJson } from '../../helpers/pr-http.helpers.ts';
import { baseChoices } from '../../helpers/tracked-branches.helpers.ts';

// The branch pane's two small forms: Check out (a tracked branch that
// isn't checked out anywhere) and Change base (what it's compared with).

// What POST /view-prs/tracked-branches/checkout answers.
export interface CheckOutBranchResult {
  ok?: boolean;
  error?: string;
  output?: string;
  branch?: string;
  worktreePath?: string;
  mode?: 'worktree' | 'switch';
  already?: boolean;
  warning?: string;
}

const folderName = (folder: string) => folder.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || folder;

// The error and the last lines git printed (unless the message says them).
const describeFailure = (result: { error?: string; output?: string }, status: number) => {
  const message = result.error || `HTTP ${status}`;
  const output = (result.output || '')
    .split('\n')
    .filter((line) => line.trim() && !message.includes(line.replace(/^(fatal|error):\s*/i, '').trim()))
    .slice(-4)
    .join('\n');
  return [message, output].filter(Boolean).join('\n');
};

// What a Check out did, for the pane's notice.
export const describeCheckOut = (result: CheckOutBranchResult) =>
  [
    result.already
      ? `${result.branch} is already checked out in ${folderName(result.worktreePath || '')}.`
      : result.mode === 'switch'
        ? `Switched ${folderName(result.worktreePath || '')} to ${result.branch}.`
        : `Checked out ${result.branch} in ${folderName(result.worktreePath || '')}.`,
    result.warning || '',
  ]
    .filter(Boolean)
    .join(' ');

/**
 * Check out a tracked branch that isn't checked out: in a new worktree
 * (the repo's folder pattern, then its after-command) or the clone's own
 * folder switched to it - the repo's last choice (shared with New branch)
 * first.
 */
export function CheckOutBranchForm({
  entry,
  onDone,
  onCancel,
}: {
  entry: PrTrackedBranch;
  onDone: (result: CheckOutBranchResult) => void;
  onCancel: () => void;
}) {
  const { repos, refresh } = useLocalBranches();
  const id = useId();
  const clone = repos[entry.repo];
  const clonePath = clone?.path || '';
  const [mode, setMode] = useState<'worktree' | 'switch'>(clone?.newBranch === 'switch' ? 'switch' : 'worktree');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const checkOut = async () => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const { response, result } = await postJson<CheckOutBranchResult>('/view-prs/tracked-branches/checkout', { repo: entry.repo, branch: entry.branch, mode });
      if (!response.ok || result.ok === false) {
        setError(describeFailure(result, response.status));
        return;
      }
      refresh();
      onDone(result);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form
      className="new-branch-form"
      aria-label={`Check out ${entry.branch}`}
      onSubmit={(event) => {
        event.preventDefault();
        void checkOut();
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.preventDefault();
          onCancel();
        }
      }}
    >
      <fieldset className="new-branch-mode">
        <legend>Check out {entry.branch}</legend>
        <label>
          <input type="radio" name={`${id}-mode`} checked={mode === 'worktree'} onChange={() => setMode('worktree')} />
          A new worktree: {previewWorktreeFolder(clone?.checkout?.folder, clonePath, entry.branch)}
        </label>
        <label>
          <input type="radio" name={`${id}-mode`} checked={mode === 'switch'} onChange={() => setMode('switch')} />
          Switch the clone{clonePath ? ` (${folderName(clonePath)})` : ''} to it - only with no uncommitted changes there
        </label>
      </fieldset>
      {error && (
        <p className="new-branch-error" role="alert">
          {error}
        </p>
      )}
      <div className="new-branch-actions">
        <Button type="submit" disabled={busy}>
          {busy ? 'Checking out…' : 'Check out'}
        </Button>
        <Button onClick={onCancel} disabled={busy}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

/**
 * Change base: what a tracked branch is compared with (ahead/behind, the
 * commits since it left it), from the clone's branches - or the repo's
 * default branch (PATCH /view-prs/tracked-branches).
 */
export function ChangeBaseForm({
  entry,
  current,
  defaultBranch,
  onDone,
  onCancel,
}: {
  entry: PrTrackedBranch;
  // What it's compared with now.
  current: string;
  // The repo's default branch, when known.
  defaultBranch: string;
  onDone: (base: string) => void;
  onCancel: () => void;
}) {
  const { refresh } = useLocalBranches();
  const id = useId();
  const { starts, error: listError } = useBranchStarts(entry.repo, true);
  const choices = baseChoices(starts, entry.branch).filter((name) => name !== defaultBranch);
  // "" is the default branch - also when the entry names it outright.
  const saved = String(entry.base || '').trim();
  const [chosen, setChosen] = useState(saved && saved === defaultBranch ? '' : saved);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const unchanged = chosen === saved || (!chosen && saved === defaultBranch);

  const save = async () => {
    if (busy || unchanged) return;
    setBusy(true);
    setError('');
    try {
      const { response, result } = await sendJson<{ ok?: boolean; error?: string }>('PATCH', '/view-prs/tracked-branches', {
        repo: entry.repo,
        branch: entry.branch,
        base: chosen,
      });
      if (!response.ok || result.ok === false) {
        setError(describeFailure(result, response.status));
        return;
      }
      refresh();
      onDone(chosen || defaultBranch);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form
      className="new-branch-form"
      aria-label={`Change ${entry.branch}'s base`}
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.preventDefault();
          onCancel();
        }
      }}
    >
      <div className="new-branch-fields">
        <label htmlFor={id}>Compare {entry.branch} with</label>
        <select id={id} value={chosen} autoFocus onChange={(event) => setChosen(event.target.value)}>
          <option value="">{defaultBranch ? `${defaultBranch} (the default branch)` : 'The default branch'}</option>
          {/* The base it has now, even if the clone no longer has it. */}
          {chosen && !choices.includes(chosen) && <option value={chosen}>{chosen}</option>}
          {choices.map((name) => (
            <option key={name} value={name}>
              {name}
            </option>
          ))}
        </select>
      </div>
      <p className="new-branch-hint">
        {listError
          ? `Couldn't list the clone's branches: ${listError}`
          : `Now compared with ${current || defaultBranch || 'the default branch'}. Ahead, behind and its commits are counted from the base as the clone last fetched it.`}
      </p>
      {error && (
        <p className="new-branch-error" role="alert">
          {error}
        </p>
      )}
      <div className="new-branch-actions">
        <Button type="submit" disabled={busy || unchanged}>
          {busy ? 'Saving…' : 'Save'}
        </Button>
        <Button onClick={onCancel} disabled={busy}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
