/**
 * ReviewerActivityChart - React port of index.page.js's
 * createReviewerActivityChart (pr-review-stats-chart.component.js), the
 * heatmap + hand-rolled div-based line chart used by StatsVisuals on the
 * Review Stats tab. See REACT_MIGRATION_PLAN.md Track A.
 *
 * Ported behavior 1:1 rather than rewritten against <svg> or a charting
 * library - same heatmap grid, same absolutely-positioned-div line/dot/
 * legend/tooltip approach, same ResizeObserver-driven responsive width -
 * only the imperative DOM mutation (closure variables, .style/.textContent
 * writes, manual event handlers) is replaced with React state.
 *
 * Phase 7, sub-phase 7.0 (see REACT_MIGRATION_PLAN.md): bucketTimelineChartData
 * comes from useReviewStats() (state/ReviewStatsContext.tsx) instead of
 * window - its default (unwrapped) context value already provides a real
 * bucketing function, so this no longer needs its own crude fallback.
 *
 * @module components/ReviewerActivityChart
 */

import React, { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { useReviewStats } from '../state/ReviewStatsContext';
import { Chip, ChipGroup } from './ui/Chip';
import type {
  BucketedPoint,
  BucketedSeries,
  TimelineBucket,
  TimelineChartData,
} from '../helpers/pr-review-stats-date-bucketing.helpers.ts';

// Each reviewer's line colour: tokens.css's 16 series colours, which have
// lighter dark-theme versions where the light ones would vanish.
const REVIEWER_COLORS = Array.from({ length: 16 }, (_, index) => `var(--color-series-${index})`);

const LINE_HEIGHT = 236;
const PAD_LEFT = 46;
const PAD_RIGHT = 8;
const PAD_TOP = 10;
const PAD_BOTTOM = 34;
const MIN_LINE_WIDTH = 320;
// The heatmap: its day columns' least width and the gap between columns;
// the name and total columns, gaps and padding around the day columns.
const HEATMAP_COLUMN_MIN = 22;
const HEATMAP_GAP = 4;
const HEATMAP_FIXED_WIDTH = 120 + 52 + 3 * HEATMAP_GAP + 2 * 8 + 2;
// "Oct 1, 2025" from "2025-10-01".
const formatDay = (value: string) => {
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isNaN(date.getTime())
    ? value
    : date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
};

// A date label's width on the time axis.
const X_LABEL_WIDTH = 96;

// Whole-number gridlines from 0 to at least maxValue, about 4 to 8 of
// them, in steps of 1, 2 or 5 (times a power of ten).
export const niceYTicks = (maxValue: number): number[] => {
  const top = Math.max(1, Math.ceil(maxValue));
  const rough = top / 5;
  const magnitude = 10 ** Math.floor(Math.log10(Math.max(1, rough)));
  const step = [1, 2, 5, 10].map((factor) => factor * magnitude).find((candidate) => candidate >= rough) ?? 10 * magnitude;
  const ticks: number[] = [];
  for (let value = 0; value < top + step; value += step) {
    ticks.push(value);
    if (value >= top) break;
  }
  return ticks;
};

export interface ReviewerActivityChartProps {
  chartData?: TimelineChartData | null;
  titleOverride?: string;
  subtitleOverride?: string;
  // What it counts, under the subtitle.
  countedText?: string;
}

// A point of the line chart, where it's drawn.
interface Coord {
  x: number;
  y: number;
  point: BucketedPoint;
  // What the line shows at this point: the period's count, or the
  // running total up to and including it.
  shown: number;
}

// The line chart shows each reviewer's running total (calm lines that
// only climb, so who did most by when reads at a glance) or each
// period's count (spiky, but shows the busy days).
export type LineMode = 'total' | 'period';

// Each point's running total, from the start of the dates.
export const runningTotals = (values: readonly number[]): number[] => {
  let sum = 0;
  return values.map((value) => (sum += value));
};

export function ReviewerActivityChart({ chartData, titleOverride = '', subtitleOverride = '', countedText = '' }: ReviewerActivityChartProps) {
  const { bucketTimelineChartData } = useReviewStats();
  const seriesCount = chartData?.series?.length ?? 0;
  const hasData = seriesCount > 0;

  const [selectedSeriesKey, setSelectedSeriesKey] = useState('');
  const [lineMode, setLineMode] = useState<LineMode>('total');
  const [tooltip, setTooltip] = useState({ visible: false, left: 0, top: 0, text: '' });
  const lineContainerRef = useRef<HTMLDivElement>(null);
  const [lineWidth, setLineWidth] = useState(0);

  const targetGraphWidth = useMemo(() => {
    const viewportWidth = typeof window !== 'undefined' ? Math.max(360, window.innerWidth) : 1200;
    return Math.max(MIN_LINE_WIDTH, Math.min(1200, viewportWidth - 140));
  }, []);

  // As many heatmap columns as fit the card (each at least
  // HEATMAP_COLUMN_MIN wide, beside the name and total columns), at most
  // 31: a narrow card groups more days into each, so the whole range
  // still shows without scrolling sideways.
  const cardWidth = lineWidth || targetGraphWidth;
  const maxBuckets = Math.max(4, Math.min(31, Math.floor((cardWidth - HEATMAP_FIXED_WIDTH) / (HEATMAP_COLUMN_MIN + HEATMAP_GAP))));
  const displayTimeline = useMemo<{ buckets: TimelineBucket[]; series: BucketedSeries[] }>(
    () => (hasData ? bucketTimelineChartData(chartData, maxBuckets) : { buckets: [], series: [] }),
    [chartData, hasData, bucketTimelineChartData, maxBuckets],
  );
  const displayBuckets = displayTimeline.buckets;
  const displaySeries = displayTimeline.series;
  const maxValue = Math.max(1, ...displaySeries.flatMap((series) => series.points.map((point) => point.value)));
  // Each series' values as the line shows them.
  const lineValues = displaySeries.map((series) => {
    const values = series.points.map((point) => point.value);
    return lineMode === 'total' ? runningTotals(values) : values;
  });
  const lineMax = Math.max(1, ...lineValues.flat());

  // The heatmap's day columns share the card's width (at least 22px each,
  // scrolling sideways below that).
  const columnTemplate = `120px repeat(${displayBuckets.length}, minmax(${HEATMAP_COLUMN_MIN}px, 1fr)) 52px`;

  useEffect(() => {
    const container = lineContainerRef.current;
    if (!container) return undefined;

    // The chart fits the card's width: every bucket of the range shows
    // without scrolling (there are at most 31).
    const measure = (suggestedWidth: number) => {
      const measured = Math.round(suggestedWidth || container.clientWidth || 0);
      return Math.max(MIN_LINE_WIDTH, measured > 0 ? measured - 2 : targetGraphWidth);
    };

    setLineWidth((previous) => {
      const next = measure(0);
      return Math.abs(next - previous) < 2 ? previous : next;
    });

    if (typeof ResizeObserver !== 'function') return undefined;
    const observer = new ResizeObserver((entries) => {
      const width = Math.round(entries?.[0]?.contentRect?.width || 0);
      if (!width) return;
      const next = measure(width);
      setLineWidth((previous) => (Math.abs(next - previous) < 2 ? previous : next));
    });
    observer.observe(container);
    return () => observer.disconnect();
  }, [displayBuckets.length, targetGraphWidth]);

  if (!hasData) {
    return null;
  }

  const maxMultiDayCount = Math.max(...displayBuckets.map((bucket) => bucket.dayCount), 1);
  const lineWidthEffective = lineWidth || targetGraphWidth;
  const plotWidth = lineWidthEffective - PAD_LEFT - PAD_RIGHT;
  const plotHeight = LINE_HEIGHT - PAD_TOP - PAD_BOTTOM;
  const yTicks = niceYTicks(lineMax);
  const yTop = yTicks[yTicks.length - 1] ?? 1;

  const seriesCoords = displaySeries.map((series, seriesIndex): Coord[] => {
    const points = series.points;
    const values = lineValues[seriesIndex] ?? [];
    return points.map((point, index) => {
      const shown = values[index] ?? point.value;
      return {
        x: PAD_LEFT + (points.length <= 1 ? 0 : (index / (points.length - 1)) * plotWidth),
        y: PAD_TOP + (1 - shown / yTop) * plotHeight,
        point,
        shown,
      };
    });
  });
  const describePoint = (actor: string | undefined, coord: Coord) =>
    lineMode === 'total'
      ? `${actor} by ${coord.point.label}: ${coord.shown} in all (${coord.point.value} that ${maxMultiDayCount > 1 ? 'period' : 'day'})`
      : `${actor} on ${coord.point.label}: ${coord.point.value} event${coord.point.value === 1 ? '' : 's'}`;

  const tooltipEnabledForSeries = (seriesKey: string) => !selectedSeriesKey || selectedSeriesKey === seriesKey;

  const showTooltip = (seriesKey: string, coord: Coord, actor: string | undefined) => {
    if (!tooltipEnabledForSeries(seriesKey)) return;
    setTooltip({ visible: true, left: tooltip.left, top: tooltip.top, text: describePoint(actor, coord) });
  };
  const moveTooltip = (seriesKey: string, coord: Coord) => {
    if (!tooltipEnabledForSeries(seriesKey)) return;
    const left = Math.min(lineWidthEffective - 180, Math.max(8, coord.x + 10));
    const top = Math.max(8, coord.y - 30);
    setTooltip((previous) => ({ ...previous, left, top }));
  };
  const hideTooltip = () => setTooltip((previous) => ({ ...previous, visible: false }));

  const multiDayBuckets = displayBuckets.filter((bucket) => bucket.dayCount > 1);
  const heatmapDisclaimer =
    multiDayBuckets.length > 0
      ? `Note: Cells represent multiple days: ${Math.max(...multiDayBuckets.map((bucket) => bucket.dayCount))} days`
      : 'Note: Each cell represents a single day.';
  const firstDay = displayBuckets[0]?.startDate ?? '';
  const lastDay = displayBuckets[displayBuckets.length - 1]?.endDate ?? '';
  const spanText = firstDay && lastDay && firstDay !== lastDay ? ` From ${formatDay(firstDay)} to ${formatDay(lastDay)}.` : '';
  const lineDisclaimer =
    (maxMultiDayCount > 1
      ? `Note: Each point is up to ${maxMultiDayCount} days, labelled with its first day.`
      : 'Note: Each point represents a single day.') + spanText;

  let focusSummaryText = 'Click a reviewer in the legend to highlight that line and row data.';
  if (selectedSeriesKey) {
    const series = displaySeries.find((candidate) => String(candidate.login || candidate.actor || '') === selectedSeriesKey);
    if (series) {
      const total = series.points.reduce((sum, point) => sum + point.value, 0);
      const peak = series.points.reduce((max, point) => Math.max(max, point.value), 0);
      focusSummaryText = `${String(series.actor || selectedSeriesKey)}: ${total} total events, peak ${peak} in a displayed bucket.`;
    }
  }

  // About one date label per 110px, at most 8, always the first and last
  // buckets.
  const xTickCount = Math.max(1, Math.min(8, displayBuckets.length - 1, Math.floor(plotWidth / 110)));
  const xTickIndexes =
    displayBuckets.length <= 1
      ? [0]
      : [...new Set(Array.from({ length: xTickCount + 1 }, (_, tick) => Math.round((tick / xTickCount) * (displayBuckets.length - 1))))];
  const spansYears = new Set(displayBuckets.map((bucket) => bucket.year)).size > 1;

  return (
    <section className="stats-graph-card stats-graph-card-fullwidth">
      <h3 className="stats-graph-title">{titleOverride || 'Activity over time per reviewer'}</h3>
      <p className="stats-graph-subtitle">
        {subtitleOverride || `The ${seriesCount} busiest reviewers' comments and reviews on other people's PRs, by day, in the dates.`}
      </p>
      <p className="stats-graph-detail" style={{ margin: '4px 0 0' }}>
        {countedText || "Counts comments (in review threads and top-level) and reviews on other people's PRs. Bots are left out."}
      </p>

      <div style={{ marginTop: '12px', overflowX: 'auto' }}>
        <div
          style={{
            display: 'grid',
            gap: '4px',
            width: '100%',
            minWidth: 'fit-content',
            boxSizing: 'border-box',
            padding: '8px',
            border: '1px solid var(--color-border-strong)',
            borderRadius: '8px',
            backgroundColor: 'var(--color-surface)',
          }}
        >
          <div style={{ display: 'grid', gridTemplateColumns: columnTemplate, gap: `${HEATMAP_GAP}px`, alignItems: 'end', position: 'sticky', top: 0, backgroundColor: 'var(--color-surface)' }}>
            <div style={{ fontWeight: 600, fontSize: '11px', color: 'var(--color-text-muted)' }}>Reviewer</div>
            {displayBuckets.map((bucket) => (
              <div
                key={bucket.key}
                title={bucket.title}
                style={{
                  textAlign: 'center',
                  fontWeight: 500,
                  color: 'var(--color-text-muted)',
                  width: '100%',
                  height: '36px',
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  justifyContent: 'center',
                  lineHeight: 1,
                  whiteSpace: 'nowrap',
                }}
              >
                <span style={{ fontSize: '10px', fontWeight: 500 }}>{bucket.heatmapTopLabel}</span>
                <span style={{ fontSize: '10px', fontWeight: 500, marginTop: '2px' }}>{bucket.heatmapBottomLabel}</span>
              </div>
            ))}
            <div style={{ fontWeight: 600, fontSize: '11px', color: 'var(--color-text-muted)', textAlign: 'right' }}>Total</div>
          </div>

          {displaySeries.map((series) => {
            const seriesKey = String(series.login || series.actor || '');
            const active = !selectedSeriesKey || selectedSeriesKey === seriesKey;
            const totalCount = series.points.reduce((sum, point) => sum + point.value, 0);
            return (
              <div
                key={seriesKey}
                style={{
                  display: 'grid',
                  gridTemplateColumns: columnTemplate,
                  gap: `${HEATMAP_GAP}px`,
                  alignItems: 'center',
                  opacity: active ? 1 : 0.35,
                  backgroundColor: active ? 'var(--color-accent-subtle)' : 'transparent',
                }}
              >
                <div
                  title={`${series.actor}: ${totalCount} total events`}
                  style={{ minWidth: '120px', fontWeight: 500, fontSize: '11px', color: 'var(--color-text)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                >
                  {String(series.actor || 'unknown')}
                </div>
                {series.points.map((point, pointIndex) => {
                  const cellStyle: CSSProperties = { width: '100%', height: '16px', borderRadius: '3px', border: '1px solid var(--color-border-strong)' };
                  if (point.value === 0) {
                    cellStyle.backgroundColor = 'var(--color-surface-inset)';
                  } else {
                    const intensity = point.value / maxValue;
                    const alpha = 0.18 + intensity * 0.72;
                    cellStyle.backgroundColor = `color-mix(in srgb, var(--color-accent) ${(alpha * 100).toFixed(1)}%, transparent)`;
                  }
                  return (
                    <div
                      key={pointIndex}
                      style={cellStyle}
                      title={`${series.actor} on ${point.label}: ${point.value} event${point.value === 1 ? '' : 's'}`}
                    />
                  );
                })}
                <div style={{ fontSize: '11px', fontWeight: 600, color: 'var(--color-text-muted)', textAlign: 'right' }}>{totalCount}</div>
              </div>
            );
          })}
        </div>
        <div style={{ fontSize: '10px', color: 'var(--color-text-muted)', marginTop: '6px', fontStyle: 'italic' }}>{heatmapDisclaimer}</div>
      </div>

      <div className="stats-line-heading">
        <p className="stats-graph-subtitle">
          {lineMode === 'total'
            ? 'Running total: each line climbs by what the reviewer did in each period, so the highest line did the most by then.'
            : `Per ${maxMultiDayCount > 1 ? 'period' : 'day'}: what each reviewer did in it.`}
        </p>
        <ChipGroup label="The line chart shows">
          <Chip pressed={lineMode === 'total'} onClick={() => setLineMode('total')}>
            Running total
          </Chip>
          <Chip pressed={lineMode === 'period'} onClick={() => setLineMode('period')}>
            {maxMultiDayCount > 1 ? 'Per period' : 'Per day'}
          </Chip>
        </ChipGroup>
      </div>
      <p className="stats-graph-detail" style={{ margin: '4px 0 0' }}>
        {focusSummaryText}
      </p>

      <div ref={lineContainerRef} style={{ marginTop: '8px', overflowX: 'auto', width: '100%' }}>
        <div
          style={{
            position: 'relative',
            width: `${lineWidthEffective}px`,
            height: `${LINE_HEIGHT}px`,
            border: '1px solid var(--color-border-strong)',
            borderRadius: '8px',
            background: 'linear-gradient(180deg, var(--color-surface) 0%, var(--color-surface-inset) 100%)',
            overflow: 'hidden',
          }}
        >
          {yTicks.map((value, tick) => {
            const y = PAD_TOP + plotHeight * (1 - value / yTop);
            return (
              <React.Fragment key={`ytick-${value}`}>
                <div
                  style={{
                    position: 'absolute',
                    left: `${PAD_LEFT}px`,
                    top: `${y}px`,
                    width: `${plotWidth}px`,
                    height: '1px',
                    backgroundColor: tick % 2 === 0 ? 'var(--color-border-strong)' : 'var(--color-border)',
                  }}
                />
                <div
                  style={{
                    position: 'absolute',
                    right: `${lineWidthEffective - PAD_LEFT - 34}px`,
                    top: `${y - 7}px`,
                    fontSize: '10px',
                    color: 'var(--color-text-muted)',
                    width: '30px',
                    textAlign: 'right',
                  }}
                >
                  {value}
                </div>
              </React.Fragment>
            );
          })}

          <div style={{ position: 'absolute', left: `${PAD_LEFT}px`, top: `${PAD_TOP + plotHeight}px`, width: `${plotWidth}px`, height: '1px', backgroundColor: 'var(--color-border-emphasis)' }} />
          <div style={{ position: 'absolute', left: `${PAD_LEFT}px`, top: `${PAD_TOP}px`, width: '1px', height: `${plotHeight}px`, backgroundColor: 'var(--color-border-emphasis)' }} />
          <div
            style={{
              position: 'absolute',
              left: '4px',
              top: `${PAD_TOP + plotHeight / 2}px`,
              transform: 'translateY(-50%) rotate(-90deg)',
              transformOrigin: 'left top',
              fontSize: '10px',
              fontWeight: 600,
              color: 'var(--color-text-muted)',
              whiteSpace: 'nowrap',
            }}
          >
            {lineMode === 'total' ? 'Events so far' : 'Events'}
          </div>

          {xTickIndexes.map((idx, tick) => {
            const x = PAD_LEFT + (displayBuckets.length <= 1 ? 0 : (idx / (displayBuckets.length - 1)) * plotWidth);
            const bucket = displayBuckets[idx];
            const previousBucket = tick > 0 ? displayBuckets[xTickIndexes[tick - 1] ?? 0] : undefined;
            // The year on the first date and wherever it changes.
            const withYear = spansYears && (!previousBucket || previousBucket.year !== bucket?.year);
            const label = bucket ? `${bucket.tickLabel}${withYear ? `, ${bucket.year}` : ''}` : '';
            // The first and last labels sit inside the chart, not centred
            // on their point, so neither end of the range is cut off.
            const isFirst = tick === 0;
            const isLast = tick === xTickIndexes.length - 1 && tick > 0;
            const labelLeft = isFirst ? Math.max(2, x - 8) : isLast ? Math.min(lineWidthEffective - 2, x + 8) - X_LABEL_WIDTH : x - X_LABEL_WIDTH / 2;
            return (
              <React.Fragment key={`xtick-${tick}`}>
                <div style={{ position: 'absolute', left: `${x}px`, top: `${PAD_TOP}px`, width: '1px', height: `${plotHeight}px`, backgroundColor: 'var(--color-border-subtle)' }} />
                <div
                  title={String(bucket?.title || '')}
                  style={{
                    position: 'absolute',
                    left: `${labelLeft}px`,
                    top: `${PAD_TOP + plotHeight + 4}px`,
                    width: `${X_LABEL_WIDTH}px`,
                    textAlign: isFirst ? 'left' : isLast ? 'right' : 'center',
                    fontSize: '10px',
                    color: 'var(--color-text-muted)',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {label}
                </div>
              </React.Fragment>
            );
          })}

          <div
            style={{
              position: 'absolute',
              left: `${PAD_LEFT}px`,
              top: `${LINE_HEIGHT - 14}px`,
              width: `${plotWidth}px`,
              textAlign: 'center',
              fontSize: '10px',
              fontWeight: 600,
              color: 'var(--color-text-muted)',
            }}
          >
            Date
          </div>

          {displaySeries.map((series, seriesIndex) => {
            const color = REVIEWER_COLORS[seriesIndex % REVIEWER_COLORS.length];
            const seriesKey = String(series.login || series.actor || '');
            const coords = seriesCoords[seriesIndex] ?? [];
            const active = !selectedSeriesKey || selectedSeriesKey === seriesKey;

            return (
              <React.Fragment key={seriesKey}>
                {coords.map((coord, index) => {
                  const prev = coords[index - 1];
                  if (!prev) return null;
                  const dx = coord.x - prev.x;
                  const dy = coord.y - prev.y;
                  const len = Math.sqrt(dx * dx + dy * dy);
                  const angle = (Math.atan2(dy, dx) * 180) / Math.PI;
                  return (
                    <div
                      key={`segment-${index}`}
                      style={{
                        position: 'absolute',
                        left: `${prev.x}px`,
                        top: `${prev.y}px`,
                        width: `${len}px`,
                        height: active ? '3px' : '2px',
                        backgroundColor: color,
                        transformOrigin: '0 0',
                        transform: `rotate(${angle}deg)`,
                        opacity: active ? 0.95 : 0.12,
                      }}
                    />
                  );
                })}
                {coords.map((coord, index) => (
                  <div
                    key={`dot-${index}`}
                    title={describePoint(series.actor, coord)}
                    onMouseEnter={() => showTooltip(seriesKey, coord, series.actor)}
                    onMouseMove={() => moveTooltip(seriesKey, coord)}
                    onMouseLeave={hideTooltip}
                    style={{
                      position: 'absolute',
                      left: `${coord.x - 2.5}px`,
                      top: `${coord.y - 2.5}px`,
                      width: '5px',
                      height: '5px',
                      borderRadius: '50%',
                      backgroundColor: color,
                      opacity: active ? 1 : 0.2,
                      transform: active ? 'scale(1.4)' : 'scale(1)',
                      zIndex: active ? 2 : 1,
                    }}
                  />
                ))}
              </React.Fragment>
            );
          })}

          <div
            style={{
              position: 'absolute',
              display: tooltip.visible ? 'block' : 'none',
              left: `${tooltip.left}px`,
              top: `${tooltip.top}px`,
              pointerEvents: 'none',
              padding: '6px 8px',
              borderRadius: '6px',
              border: '1px solid var(--color-border-strong)',
              backgroundColor: 'var(--color-surface)',
              color: 'var(--color-text)',
              fontSize: '11px',
              boxShadow: 'var(--shadow-popover)',
              zIndex: 2,
            }}
          >
            {tooltip.text}
          </div>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: '6px 10px', marginTop: '8px' }}>
          {displaySeries.map((series, seriesIndex) => {
            const seriesKey = String(series.login || series.actor || '');
            const color = REVIEWER_COLORS[seriesIndex % REVIEWER_COLORS.length];
            const active = !selectedSeriesKey || selectedSeriesKey === seriesKey;
            const total = series.points.reduce((sum, point) => sum + point.value, 0);
            return (
              <button
                key={seriesKey}
                type="button"
                title={`Highlight ${series.actor}`}
                onClick={() => setSelectedSeriesKey((previous) => (previous === seriesKey ? '' : seriesKey))}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '6px',
                  padding: '2px 6px',
                  border: '1px solid',
                  borderColor: active ? 'var(--color-border-selected)' : 'transparent',
                  borderRadius: '6px',
                  background: active ? 'var(--color-accent-subtle)' : 'transparent',
                  cursor: 'pointer',
                  opacity: active ? 1 : 0.35,
                  fontWeight: active ? 600 : 400,
                }}
              >
                <span style={{ display: 'inline-block', width: '10px', height: '10px', borderRadius: '50%', backgroundColor: color }} />
                <span style={{ fontSize: '11px', color: 'var(--color-text-muted)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  {series.actor} ({total})
                </span>
              </button>
            );
          })}
        </div>
      </div>

      <div style={{ fontSize: '10px', color: 'var(--color-text-muted)', marginTop: '8px', fontStyle: 'italic' }}>{lineDisclaimer}</div>
    </section>
  );
}
