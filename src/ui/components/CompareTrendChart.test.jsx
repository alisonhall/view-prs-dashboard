/** @jest-environment jsdom */

const { render, screen } = require('@testing-library/react');
require('@testing-library/jest-dom');
const { CompareTrendChart } = require('./CompareTrendChart');

const series = [{ key: 'ana', label: 'Ana', values: [3, 5, 1] }];
const renderChart = (props = {}) =>
  render(<CompareTrendChart months={['2026-10', '2026-11', '2026-12']} series={series} unit="PRs merged" label="PRs merged by month" {...props} />);

describe('CompareTrendChart', () => {
  test('a finished last month is drawn like the others', () => {
    const { container } = renderChart();
    expect(container.querySelector('.compare-trend-unfinished')).toBeNull();
    expect(screen.queryByText(/so far/)).not.toBeInTheDocument();
    expect(container.querySelector('polyline').getAttribute('points').split(' ')).toHaveLength(3);
  });

  test('an unfinished last month: a dashed segment, a hollow dot, and "so far" on its label, hover and note', () => {
    const { container } = renderChart({ unfinishedLast: true });
    expect(container.querySelector('polyline').getAttribute('points').split(' ')).toHaveLength(2);
    expect(container.querySelector('.compare-trend-unfinished')).toHaveAttribute('stroke-dasharray', '4 4');
    expect(screen.getByText('Ana, Dec 2026 (so far): 1 PRs merged', { selector: 'title' })).toBeInTheDocument();
    expect(container.querySelectorAll('circle')[2]).toHaveAttribute('fill', 'var(--color-surface)');
    expect(screen.getByText('Dec (so far)', { selector: 'text' })).toBeInTheDocument();
    expect(screen.getByText(/Dec 2026 isn't over yet/)).toBeInTheDocument();
  });

  test('a first month the range starts partway through says from which day', () => {
    renderChart({ firstFrom: 'Oct 7' });
    expect(screen.getByText('Oct 2026 (from Oct 7)', { selector: 'text' })).toBeInTheDocument();
    expect(screen.getByText('Ana, Oct 2026 (from Oct 7): 3 PRs merged', { selector: 'title' })).toBeInTheDocument();
  });
});
