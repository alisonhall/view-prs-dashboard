/** @jest-environment jsdom */

const { render, screen, fireEvent } = require('@testing-library/react');
const userEvent = require('@testing-library/user-event').default;
require('@testing-library/jest-dom');
const { ReviewerActivityChart, niceYTicks, runningTotals } = require('./ReviewerActivityChart');
const { ReviewStatsContext, defaultReviewStats } = require('../state/ReviewStatsContext');

const buildChartData = () => ({
  dates: ['2026-07-01', '2026-07-02'],
  series: [
    {
      login: 'alex',
      actor: 'Alex',
      points: [
        { label: 'Jul 1', value: 2 },
        { label: 'Jul 2', value: 4 },
      ],
    },
    {
      login: 'jamie',
      actor: 'Jamie',
      points: [
        { label: 'Jul 1', value: 1 },
        { label: 'Jul 2', value: 0 },
      ],
    },
  ],
});

// These tests exercise ReviewerActivityChart's own rendering/interaction
// behavior (legends, tooltips, hover states), not the real bucketing
// algorithm's day-grouping logic (covered separately, at the helper level)
// - so they use a simple one-bucket-per-date passthrough, the same shape
// ReviewerActivityChart itself used to fall back to before
// bucketTimelineChartData moved to useReviewStats() (Phase 7, sub-phase
// 7.0 - see REACT_MIGRATION_PLAN.md).
const passthroughBucketing = (chartData) => ({
  buckets: Array.isArray(chartData?.dates)
    ? chartData.dates.map((date) => ({
        key: String(date || ''),
        startDate: String(date || ''),
        endDate: String(date || ''),
        dates: [String(date || '')],
        dayCount: 1,
        heatmapTopLabel: '',
        heatmapBottomLabel: '',
        title: String(date || ''),
        axisLabel: String(date || ''),
        axisLabelWithTextMonth: String(date || ''),
        tickLabel: String(date || ''),
        year: String(date || '').slice(0, 4),
      }))
    : [],
  series: Array.isArray(chartData?.series) ? chartData.series : [],
});

const renderChart = (props, bucketTimelineChartData = passthroughBucketing) =>
  render(
    <ReviewStatsContext.Provider value={{ ...defaultReviewStats, bucketTimelineChartData }}>
      <ReviewerActivityChart {...props} />
    </ReviewStatsContext.Provider>,
  );

describe('ReviewerActivityChart', () => {
  test('given no series, when rendering, then nothing is rendered', () => {
    const { container } = renderChart({ chartData: { series: [] } });
    expect(container).toBeEmptyDOMElement();
  });

  test('given chart data, when rendering, then one bucket per date is shown', () => {
    renderChart({ chartData: buildChartData(), titleOverride: 'Custom title', subtitleOverride: 'Custom subtitle' });

    expect(screen.getByText('Custom title')).toBeInTheDocument();
    expect(screen.getByText('Custom subtitle')).toBeInTheDocument();
    expect(screen.getByText('Reviewer')).toBeInTheDocument();
    expect(screen.getByText('Total')).toBeInTheDocument();
    expect(document.querySelector('[title="Alex: 6 total events"]')).toBeInTheDocument();
    expect(document.querySelector('[title="Jamie: 1 total events"]')).toBeInTheDocument();
  });

  test('given default titles, when rendering, then default title/subtitle text is used', () => {
    renderChart({ chartData: buildChartData() });
    expect(screen.getByText('Activity over time per reviewer')).toBeInTheDocument();
    expect(screen.getByText("The 2 busiest reviewers' comments and reviews on other people's PRs, by day, in the dates.")).toBeInTheDocument();
    expect(screen.getByText(/Bots are left out/)).toBeInTheDocument();
  });

  test('given a legend button, when clicked, then it toggles selected (active) styling', async () => {
    const user = userEvent.setup();
    renderChart({ chartData: buildChartData() });

    const legendButton = screen.getByRole('button', { name: 'Alex (6)' });
    expect(legendButton).toHaveStyle({ opacity: '1' });

    await user.click(legendButton);
    expect(legendButton).toHaveStyle({ opacity: '1' });

    const jamieButton = screen.getByRole('button', { name: 'Jamie (1)' });
    expect(jamieButton).toHaveStyle({ opacity: '0.35' });

    await user.click(legendButton);
    expect(jamieButton).toHaveStyle({ opacity: '1' });
  });

  // The line chart's dots: round, unlike the heatmap's cells.
  const dotTitled = (title) =>
    Array.from(document.querySelectorAll(`[title="${title}"]`)).find((el) => el.getAttribute('style')?.includes('border-radius: 50%'));

  test('given a dot, when hovered, then the tooltip shows its running total and hides on mouse leave', () => {
    renderChart({ chartData: buildChartData() });

    // Running total by default: Alex's 2 then 4 reads 2 then 6.
    expect(dotTitled('Alex by Jul 1: 2 in all (2 that day)')).toBeTruthy();
    const dot = dotTitled('Alex by Jul 2: 6 in all (4 that day)');
    expect(dot).toBeTruthy();

    fireEvent.mouseEnter(dot);
    const tooltip = screen.getByText('Alex by Jul 2: 6 in all (4 that day)', { selector: 'div:not([title])' });
    expect(tooltip).toBeVisible();

    fireEvent.mouseLeave(dot);
    expect(tooltip).toHaveStyle({ display: 'none' });
  });

  test('given Per day, then the line shows each day on its own', () => {
    renderChart({ chartData: buildChartData() });
    expect(screen.getByRole('button', { name: 'Running total' })).toHaveAttribute('aria-pressed', 'true');

    fireEvent.click(screen.getByRole('button', { name: 'Per day' }));

    expect(screen.getByRole('button', { name: 'Per day' })).toHaveAttribute('aria-pressed', 'true');
    expect(dotTitled('Alex on Jul 2: 4 events')).toBeTruthy();
    expect(dotTitled('Alex by Jul 2: 6 in all (4 that day)')).toBeFalsy();
  });

  test('runningTotals adds up each value with those before it', () => {
    expect(runningTotals([2, 0, 3, 1])).toEqual([2, 2, 5, 6]);
    expect(runningTotals([])).toEqual([]);
  });

  test('given a custom bucketTimelineChartData, when rendering, then it is used for buckets', () => {
    renderChart({ chartData: buildChartData() }, () => ({
      buckets: [
        { key: 'b1', title: 'Bucket 1', dayCount: 3, heatmapTopLabel: 'B1', heatmapBottomLabel: '', axisLabel: 'X1', axisLabelWithTextMonth: 'X1' },
      ],
      series: buildChartData().series.map((series) => ({ ...series, points: [series.points[0]] })),
    }));

    expect(screen.getByText('B1')).toBeInTheDocument();
    expect(screen.getByText('Note: Cells represent multiple days: 3 days')).toBeInTheDocument();
  });

  test('given a range across years, when rendering, then the year shows where it changes, with the whole span below', () => {
    const dates = ['2025-12-30', '2025-12-31', '2026-01-01', '2026-01-02'];
    renderChart({
      chartData: { dates, series: [{ login: 'alex', actor: 'Alex', points: dates.map((date) => ({ date, value: 1 })) }] },
    });
    expect(screen.getByText('2025-12-30, 2025')).toBeInTheDocument();
    expect(screen.getByText('2025-12-31')).toBeInTheDocument();
    expect(screen.getByText('2026-01-01, 2026')).toBeInTheDocument();
    expect(screen.getByText('2026-01-02')).toBeInTheDocument();
    expect(screen.getByText(/From Dec 30, 2025 to Jan 2, 2026\./)).toBeInTheDocument();
  });
});

describe('niceYTicks', () => {
  test('whole numbers in steps of 1, 2 or 5, reaching the largest value, with no repeats', () => {
    expect(niceYTicks(1)).toEqual([0, 1]);
    expect(niceYTicks(4)).toEqual([0, 1, 2, 3, 4]);
    expect(niceYTicks(9)).toEqual([0, 2, 4, 6, 8, 10]);
    expect(niceYTicks(26)).toEqual([0, 10, 20, 30]);
    expect(niceYTicks(0)).toEqual([0, 1]);
  });
});
