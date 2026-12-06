/**
 * CompareTrendChart - a line per person over months (the Authors
 * comparison's "By month"): an SVG as wide as its box, whole-number
 * gridlines, a month label about every 90px (the first and last always,
 * the year where it changes), a dot per month with its value on hover,
 * and a legend whose buttons highlight one line. When the last month is
 * still going (`unfinishedLast`), its segment is dashed, its dot hollow and
 * its label says "so far", so a dip there doesn't read as a real drop.
 *
 * @module components/CompareTrendChart
 */

import { useEffect, useRef, useState } from 'react';
import { niceYTicks } from './ReviewerActivityChart';

export interface CompareTrendSeries {
  key: string;
  label: string;
  values: number[];
}

const HEIGHT = 220;
const PAD = { left: 44, right: 12, top: 10, bottom: 30 };
const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export const seriesColor = (index: number) => `var(--color-series-${index % 16})`;

const monthLabel = (month: string, withYear: boolean) => {
  const [year, number] = month.split('-');
  const name = MONTH_NAMES[(Number(number) || 1) - 1] ?? month;
  return withYear ? `${name} ${year}` : name;
};

export function CompareTrendChart({
  months,
  series,
  unit,
  label,
  unfinishedLast = false,
  firstFrom = '',
}: {
  months: string[];
  series: CompareTrendSeries[];
  // What a value counts ("PRs merged"), for the hover text.
  unit: string;
  label: string;
  // The last month isn't over yet.
  unfinishedLast?: boolean;
  // The first month only counts from this day ("Nov 7"): the range starts
  // partway through it.
  firstFrom?: string;
}) {
  const boxRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(640);
  const [highlighted, setHighlighted] = useState('');

  useEffect(() => {
    const box = boxRef.current;
    if (!box) return undefined;
    const measure = (value: number) => {
      if (value > 0) setWidth((previous) => (Math.abs(previous - value) < 2 ? previous : Math.max(280, Math.round(value))));
    };
    measure(box.clientWidth);
    if (typeof ResizeObserver !== 'function') return undefined;
    const observer = new ResizeObserver((entries) => measure(entries?.[0]?.contentRect?.width || 0));
    observer.observe(box);
    return () => observer.disconnect();
  }, []);

  const max = Math.max(1, ...series.flatMap((item) => item.values));
  const ticks = niceYTicks(max);
  const top = ticks[ticks.length - 1] ?? 1;
  const plotWidth = width - PAD.left - PAD.right;
  const plotHeight = HEIGHT - PAD.top - PAD.bottom;
  const x = (index: number) => PAD.left + (months.length <= 1 ? plotWidth / 2 : (index / (months.length - 1)) * plotWidth);
  const y = (value: number) => PAD.top + (1 - value / top) * plotHeight;

  const labelEvery = Math.max(1, Math.ceil(months.length / Math.max(2, Math.floor(plotWidth / 90))));
  const labelIndexes = months.map((_, index) => index).filter((index) => index % labelEvery === 0 || index === months.length - 1);
  // Drop a label crowding the last one.
  const shownLabels = labelIndexes.filter((index, position) => position === labelIndexes.length - 1 || months.length - 1 - index >= labelEvery / 2 || index === 0);
  const lastIndex = months.length - 1;
  const isUnfinished = (index: number) => unfinishedLast && index === lastIndex;
  const soFar = (index: number) =>
    [index === 0 && firstFrom ? `from ${firstFrom}` : '', isUnfinished(index) ? 'so far' : ''].filter(Boolean).map((words) => ` (${words})`).join('');

  return (
    <div className="compare-trend" ref={boxRef}>
      <svg width={width} height={HEIGHT} role="img" aria-label={label} className="compare-trend-svg">
        {ticks.map((value) => (
          <g key={value}>
            <line x1={PAD.left} x2={width - PAD.right} y1={y(value)} y2={y(value)} className="compare-trend-grid" />
            <text x={PAD.left - 6} y={y(value) + 3} textAnchor="end" className="compare-trend-axis">
              {value}
            </text>
          </g>
        ))}
        {shownLabels.map((index, position) => {
          const month = months[index] ?? '';
          const previous = position > 0 ? months[shownLabels[position - 1] ?? 0] : '';
          const withYear = position === 0 || (previous ?? '').slice(0, 4) !== month.slice(0, 4);
          const anchor = months.length > 1 && index === 0 ? 'start' : months.length > 1 && index === months.length - 1 ? 'end' : 'middle';
          return (
            <text key={month} x={x(index)} y={HEIGHT - 10} textAnchor={anchor} className="compare-trend-axis">
              {monthLabel(month, withYear)}
              {soFar(index)}
            </text>
          );
        })}
        {series.map((item, seriesIndex) => {
          const dim = Boolean(highlighted) && highlighted !== item.key;
          const color = seriesColor(seriesIndex);
          const strokeWidth = highlighted === item.key ? 3 : 2;
          // The finished months as one line; the unfinished last month's
          // segment dashed on its own.
          const finished = unfinishedLast && item.values.length > 1 ? item.values.slice(0, -1) : item.values;
          const points = finished.map((value, index) => `${x(index)},${y(value)}`).join(' ');
          const lastValue = item.values[item.values.length - 1] ?? 0;
          const beforeLast = item.values[item.values.length - 2] ?? 0;
          return (
            <g key={item.key} opacity={dim ? 0.15 : 1}>
              <polyline points={points} fill="none" stroke={color} strokeWidth={strokeWidth} />
              {unfinishedLast && item.values.length > 1 && (
                <line
                  className="compare-trend-unfinished"
                  x1={x(item.values.length - 2)}
                  y1={y(beforeLast)}
                  x2={x(item.values.length - 1)}
                  y2={y(lastValue)}
                  stroke={color}
                  strokeWidth={strokeWidth}
                  strokeDasharray="4 4"
                />
              )}
              {item.values.map((value, index) => (
                <circle
                  key={index}
                  cx={x(index)}
                  cy={y(value)}
                  r={3}
                  fill={isUnfinished(index) ? 'var(--color-surface)' : color}
                  stroke={color}
                  strokeWidth={isUnfinished(index) ? 1.5 : 0}
                >
                  <title>{`${item.label}, ${monthLabel(months[index] ?? '', true)}${soFar(index)}: ${value} ${unit}`}</title>
                </circle>
              ))}
            </g>
          );
        })}
      </svg>
      <div className="compare-legend" role="group" aria-label={`${label}: highlight a person`}>
        {series.map((item, seriesIndex) => (
          <button
            key={item.key}
            type="button"
            className="compare-legend-item"
            aria-pressed={highlighted === item.key}
            onClick={() => setHighlighted((previous) => (previous === item.key ? '' : item.key))}
          >
            <span className="compare-legend-swatch" style={{ backgroundColor: seriesColor(seriesIndex) }} aria-hidden="true" />
            {item.label}
          </button>
        ))}
      </div>
      {unfinishedLast && <p className="compare-trend-note">{`${monthLabel(months[lastIndex] ?? '', true)} isn't over yet, so its point (dashed) counts only the days so far.`}</p>}
    </div>
  );
}
