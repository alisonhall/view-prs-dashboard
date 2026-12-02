/**
 * StatsSkipControls - "Leave out" for Review stats and the Authors view:
 * PRs under a number of lines changed, and PRs with chosen labels (dependency
 * bumps, say), so trivial PRs don't skew the stats (useStatsSkip). Shared
 * by both views, kept in this browser. Says how many PRs it leaves out.
 *
 * @module components/StatsSkipControls
 */

import { useEffect, useMemo, useState } from 'react';
import { usePrData } from '../state/PrDataContext';
import { useStatsSkip } from '../state/useStatsSkip';
import { isLeftOutOfStats, statsLabelOptions } from '../helpers/stats-skip.helpers.ts';
import { NON_CREDENTIAL_INPUT_PROPS } from '../helpers/form-parsing.helpers.ts';
import { MultiSelectDropdown } from './ui/MultiSelectDropdown';

export function StatsSkipControls({ idPrefix }: { idPrefix: string }) {
  const { payload } = usePrData();
  const skip = useStatsSkip();
  const entries = useMemo(() => Object.values(payload?.byPrNumber || {}), [payload]);
  const labels = useMemo(() => statsLabelOptions(entries), [entries]);
  const [lines, setLines] = useState(String(skip.skipUnderLines || ''));
  useEffect(() => setLines(String(skip.skipUnderLines || '')), [skip.skipUnderLines]);
  const leftOut = useMemo(
    () => (skip.active ? entries.filter((entry) => isLeftOutOfStats(entry, skip)).length : 0),
    [entries, skip],
  );
  const options = [
    ...labels.map(({ label, count }) => ({ value: label, label: `${label} (${count})` })),
    ...skip.skipLabels.filter((label) => !labels.some((option) => option.label === label)).map((label) => ({ value: label, label })),
  ];
  const toggle = (label: string) =>
    skip.set({ skipLabels: skip.skipLabels.includes(label) ? skip.skipLabels.filter((picked) => picked !== label) : [...skip.skipLabels, label] });
  const commitLines = () => skip.set({ skipUnderLines: Math.max(0, Number.parseInt(lines, 10) || 0) });

  return (
    <div className="stats-skip" role="group" aria-label="Leave out trivial PRs">
      <label className="ui-field stats-skip-lines">
        Leave out PRs under (lines)
        <input
          type="number"
          min="0"
          placeholder="0"
          {...NON_CREDENTIAL_INPUT_PROPS}
          value={lines}
          onChange={(event) => setLines(event.target.value)}
          onBlur={commitLines}
          onKeyDown={(event) => {
            if (event.key === 'Enter') commitLines();
          }}
        />
      </label>
      <div className="stats-skip-labels">
        <span className="stats-reviewers-caption" aria-hidden="true">
          Leave out labels
        </span>
        <MultiSelectDropdown
          listId={`${idPrefix}-skip-labels`}
          label="Leave out labels"
          idPrefix={`${idPrefix}-skip-label`}
          options={options}
          checked={new Set(skip.skipLabels)}
          onToggle={toggle}
          description="PRs with any of these labels don't count in Review stats or the Authors view's stats."
          summary={skip.skipLabels.length ? skip.skipLabels.join(', ') : 'None'}
        />
      </div>
      {skip.active && (
        <span className="stats-skip-count" role="status">
          {leftOut === 1 ? '1 PR left out' : `${leftOut} PRs left out`}
        </span>
      )}
    </div>
  );
}
