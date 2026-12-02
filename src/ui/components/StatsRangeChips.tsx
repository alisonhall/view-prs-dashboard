/**
 * StatsRangeChips - the Authors view's time range: Last 90 days or All
 * time, the range it shares with Review stats (useStatsRange). Other dates,
 * picked in Review stats, show as a third, pressed chip.
 *
 * @module components/StatsRangeChips
 */

import { RECENT_STATS_DAYS } from '../helpers/stats-period.helpers.ts';
import type { StatsRange } from '../state/useStatsRange';
import { Chip, ChipGroup } from './ui/Chip';

export function StatsRangeChips({ range, label = 'Time range' }: { range: StatsRange; label?: string }) {
  return (
    <ChipGroup label={label}>
      <Chip pressed={range.kind === 'recent'} onClick={() => range.pick('recent')}>
        Last {RECENT_STATS_DAYS} days
      </Chip>
      <Chip pressed={range.kind === 'all'} onClick={() => range.pick('all')}>
        All time
      </Chip>
      {range.kind === 'custom' && (
        <Chip pressed onClick={() => {}} title="The dates picked in Review stats, which both views share">
          {range.label}
        </Chip>
      )}
    </ChipGroup>
  );
}
