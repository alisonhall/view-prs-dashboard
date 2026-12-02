import { hasStatsSkip, isLeftOutOfStats, statsLabelOptions } from './stats-skip.helpers';

const pr = (data: Record<string, unknown>) => ({ repo: 'acme/web', prNumber: '1', data });

describe('isLeftOutOfStats', () => {
  test('PRs under the lines, and PRs with a label, case aside; a PR of unknown size stays in', () => {
    const skip = { skipUnderLines: 10, skipLabels: ['Dependencies'] };
    expect(isLeftOutOfStats(pr({ additions: '3', deletions: '2' }), skip)).toBe(true);
    expect(isLeftOutOfStats(pr({ additions: '8', deletions: '2' }), skip)).toBe(false);
    expect(isLeftOutOfStats(pr({}), skip)).toBe(false);
    expect(isLeftOutOfStats(pr({ additions: '80', labels: [{ name: 'dependencies' }] }), skip)).toBe(true);
    expect(isLeftOutOfStats(pr({ additions: '80', labels: ['enhancement'] }), skip)).toBe(false);
    expect(isLeftOutOfStats(pr({ additions: '1' }), {})).toBe(false);
  });

  test('whether anything is left out, and the labels to choose from, most used first', () => {
    expect(hasStatsSkip({})).toBe(false);
    expect(hasStatsSkip({ skipLabels: ['x'] })).toBe(true);
    expect(statsLabelOptions([pr({ labels: ['b', { name: 'a' }] }), pr({ labels: ['b', 'b'] })])).toEqual([
      { label: 'b', count: 2 },
      { label: 'a', count: 1 },
    ]);
  });
});
