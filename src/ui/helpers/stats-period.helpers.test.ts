import { describePeriodLength, describeStatsChange, previousStatsPeriod } from './stats-period.helpers';

const range = (startDate: string, endDate = '') => ({ start: '', end: '', startDate, endDate });

describe('previousStatsPeriod', () => {
  test('the range of the same length just before the dates', () => {
    expect(previousStatsPeriod(range('2026-07-01', '2026-07-10'))).toEqual({
      days: 10,
      range: { start: '2026-06-21T00:00:00Z', end: '2026-06-30T23:59:59Z', startDate: '2026-06-21', endDate: '2026-06-30' },
    });
  });

  test('no end date: up to today', () => {
    expect(previousStatsPeriod(range('2026-09-01'), Date.parse('2026-09-30T15:00:00Z'))?.range.startDate).toBe('2026-08-02');
  });

  test('none without a start date', () => {
    expect(previousStatsPeriod(range('', '2026-07-10'))).toBeNull();
  });
});

describe('describeStatsChange', () => {
  test('up, down or the same, from a period named by its length', () => {
    expect(describeStatsChange(42, 34, 91)).toEqual({ text: 'up 8 from the previous 3 months', direction: 'up' });
    expect(describeStatsChange(3, 5, 14)).toEqual({ text: 'down 2 from the previous 2 weeks', direction: 'down' });
    expect(describeStatsChange(5, 5, 30).text).toBe('same as the previous month');
    expect(describePeriodLength(45)).toBe('45 days');
    expect(describePeriodLength(365)).toBe('year');
  });
});
