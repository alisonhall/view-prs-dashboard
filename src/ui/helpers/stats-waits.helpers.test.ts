import { waitMs } from './stats-waits.helpers';

const HOUR = 60 * 60 * 1000;
// Local times: Jul 3 2026 is a Friday.
const at = (day: number, hour: number) => new Date(2026, 6, day, hour).getTime();

describe('waitMs', () => {
  test('the whole time by default; 0 when unknown or back to front', () => {
    expect(waitMs(at(3, 17), at(6, 9))).toBe(64 * HOUR);
    expect(waitMs(Number.NEGATIVE_INFINITY, at(6, 9))).toBe(0);
    expect(waitMs(at(6, 9), at(3, 17))).toBe(0);
  });

  test('weekends left out: Friday evening to Monday morning is 7h + 9h', () => {
    expect(waitMs(at(3, 17), at(6, 9), { skipWeekends: true })).toBe(16 * HOUR);
  });

  test('a wait entirely within a weekend is 0, and a weekday wait is unchanged', () => {
    expect(waitMs(at(4, 10), at(5, 20), { skipWeekends: true })).toBe(0);
    expect(waitMs(at(7, 9), at(8, 15), { skipWeekends: true })).toBe(30 * HOUR);
  });

  test('over two weeks, both weekends come out', () => {
    expect(waitMs(at(6, 0), at(20, 0), { skipWeekends: true })).toBe(10 * 24 * HOUR);
  });
});
