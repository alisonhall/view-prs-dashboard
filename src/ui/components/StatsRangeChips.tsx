/**
 * StatsRangeChips - the time range Review stats and the Authors view
 * share (useStatsRange): Last N days (`presets`) or All time. Other dates,
 * picked in Review stats' date fields, show as another, pressed chip.
 *
 * @module components/StatsRangeChips
 */

import { RECENT_STATS_DAYS } from '../helpers/stats-period.helpers.ts';
import type { StatsRange } from '../state/useStatsRange';
import { Chip, ChipGroup } from './ui/Chip';

export function StatsRangeChips({
  range,
  label = 'Time range',
  presets = [RECENT_STATS_DAYS],
}: {
  range: StatsRange;
  label?: string;
  // The "Last N days" choices offered.
  presets?: readonly number[];
}) {
  const custom = range.kind === 'custom' || (range.presetDays !== null && !presets.includes(range.presetDays));
  return (
    <ChipGroup label={label}>
      {presets.map((days) => (
        <Chip key={days} pressed={range.presetDays === days} onClick={() => range.pick(days)}>
          Last {days} days
        </Chip>
      ))}
      <Chip pressed={range.kind === 'all'} onClick={() => range.pick('all')}>
        All time
      </Chip>
      {custom && (
        <Chip pressed onClick={() => {}} title="The dates picked in Review stats, which both views share">
          {range.label}
        </Chip>
      )}
    </ChipGroup>
  );
}
