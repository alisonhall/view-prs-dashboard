import {
  describePeriodLength,
  describeStatsChange,
  localDateOf,
  localDayEndIso,
  localDayStartIso,
  localMonthOf,
  partialStartMonth,
  previousStatsPeriod,
  recentStatsStartDate,
  statsRangeOfDates,
} from './stats-period.helpers';

// A local time as GitHub writes times: UTC, no milliseconds.
const localIso = (dateTime: string) => new Date(dateTime).toISOString().replace(/\.\d{3}Z$/, 'Z');

const range = (startDate: string, endDate = '') => ({ start: '', end: '', startDate, endDate });

describe('previousStatsPeriod', () => {
  test('the range of the same length just before the dates', () => {
    expect(previousStatsPeriod(range('2026-07-01', '2026-07-10'))).toEqual({
      days: 10,
      range: { start: localIso('2026-06-21T00:00:00'), end: localIso('2026-06-30T23:59:59'), startDate: '2026-06-21', endDate: '2026-06-30' },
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

describe('dates in the viewer\'s time zone', () => {
  test('a date starts at local midnight and ends at its last local second', () => {
    expect(localDayStartIso('2026-12-05')).toBe(localIso('2026-12-05T00:00:00'));
    expect(localDayEndIso('2026-12-05')).toBe(localIso('2026-12-05T23:59:59'));
    expect(localDayStartIso('')).toBe('');
    expect(localDayEndIso('2026-12-05')).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
  });

  test('a range from its dates, swapped when back to front', () => {
    expect(statsRangeOfDates('2026-07-10', '2026-07-01')).toEqual({
      start: localIso('2026-07-01T00:00:00'),
      end: localIso('2026-07-10T23:59:59'),
      startDate: '2026-07-01',
      endDate: '2026-07-10',
    });
    expect(statsRangeOfDates('', '')).toEqual({ start: '', end: '', startDate: '', endDate: '' });
  });

  test('today is the local date, so Last 90 days starts 89 local days back', () => {
    const lateEvening = new Date(2026, 11, 5, 23, 30).getTime();
    expect(localDateOf(lateEvening)).toBe('2026-12-05');
    expect(recentStatsStartDate(lateEvening, 1)).toBe('2026-12-05');
    expect(recentStatsStartDate(lateEvening, 90)).toBe('2026-09-07');
  });

  test('a range starting partway through a month says from which day; on the 1st, or with no start, nothing', () => {
    expect(partialStartMonth('2026-11-07')).toEqual({ month: '2026-11', from: 'Nov 7' });
    expect(partialStartMonth('2026-11-01')).toBeNull();
    expect(partialStartMonth('')).toBeNull();
  });

  test('the local month: still November until local midnight', () => {
    expect(localMonthOf(new Date(2026, 10, 30, 23, 59).getTime())).toBe('2026-11');
    expect(localMonthOf(new Date(2026, 11, 1, 0, 0).getTime())).toBe('2026-12');
  });
});
