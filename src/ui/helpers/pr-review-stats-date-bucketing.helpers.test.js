/** @jest-environment jsdom */

const {
  createPrReviewStatsDateBucketingHelpers,
} = require("./pr-review-stats-date-bucketing.helpers.ts");

describe("review stats date bucketing helpers", () => {
  const createHelpers = (overrides = {}) =>
    createPrReviewStatsDateBucketingHelpers({
      formatDateInputValue: (date) => {
        const year = date.getUTCFullYear();
        const month = String(date.getUTCMonth() + 1).padStart(2, "0");
        const day = String(date.getUTCDate()).padStart(2, "0");
        return `${year}-${month}-${day}`;
      },
      asArray: (value) => (Array.isArray(value) ? value : []),
      toCount: (value) => Number(value) || 0,
      getNormalizedStatsDateRange: () => ({
        start: "",
        end: "",
        startDate: "",
        endDate: "",
      }),
      ...overrides,
    });

  test("given valid date input, when parsing date value, then utc date object is returned", () => {
    const { parseDateInputValue } = createHelpers();
    const date = parseDateInputValue("2026-07-15");
    expect(date).toBeInstanceOf(Date);
    expect(date.toISOString()).toBe("2026-07-15T00:00:00.000Z");
  });

  test("given invalid date input, when parsing date value, then null is returned", () => {
    const { parseDateInputValue } = createHelpers();
    expect(parseDateInputValue("07/15/2026")).toBeNull();
  });

  test("given start and end dates, when building date range values, then inclusive date list is returned", () => {
    const { buildDateRangeValues } = createHelpers();
    expect(buildDateRangeValues("2026-07-01", "2026-07-03")).toEqual([
      "2026-07-01",
      "2026-07-02",
      "2026-07-03",
    ]);
  });

  test("given no explicit range, when getting timeline keys, then every day from the first with data to the last is returned", () => {
    const { getTimelineDateKeys } = createHelpers();
    // Data on a few days across two months, out of order.
    const keys = getTimelineDateKeys(["2026-08-10", "2026-07-01", "2026-07-03"], {
      start: "",
      end: "",
      startDate: "",
      endDate: "",
    });

    expect(keys).toHaveLength(41);
    expect(keys[0]).toBe("2026-07-01");
    expect(keys[1]).toBe("2026-07-02");
    expect(keys[keys.length - 1]).toBe("2026-08-10");
  });

  test("given only a start date, when getting timeline keys, then days run from it to the last day with data", () => {
    const { getTimelineDateKeys } = createHelpers();
    const keys = getTimelineDateKeys(["2026-07-05"], {
      start: "2026-07-01T00:00:00Z",
      end: "",
      startDate: "2026-07-01",
      endDate: "",
    });
    expect(keys).toEqual(["2026-07-01", "2026-07-02", "2026-07-03", "2026-07-04", "2026-07-05"]);
  });

  test("given a year of days, when bucketing, then at most 31 buckets cover the whole range with each first day's label and year", () => {
    const { buildDateRangeValues, bucketTimelineChartData } = createHelpers();
    const dates = buildDateRangeValues("2025-10-01", "2026-12-02");
    const { buckets } = bucketTimelineChartData({ dates, series: [] });
    expect(buckets.length).toBeLessThanOrEqual(31);
    expect(buckets[0].startDate).toBe("2025-10-01");
    expect(buckets[0].tickLabel).toBe("Oct 1");
    expect(buckets[0].year).toBe("2025");
    expect(buckets[buckets.length - 1].endDate).toBe("2026-12-02");
  });

  test("given timeline data, when bucketing chart data, then bucket metadata and aggregated values are returned", () => {
    const { bucketTimelineChartData } = createHelpers();

    const result = bucketTimelineChartData(
      {
        dates: ["2026-07-01", "2026-07-02", "2026-07-03", "2026-07-04"],
        series: [
          {
            login: "alex",
            points: [
              { date: "2026-07-01", value: 1 },
              { date: "2026-07-02", value: 2 },
              { date: "2026-07-03", value: 3 },
              { date: "2026-07-04", value: 4 },
            ],
          },
        ],
      },
      2,
    );

    expect(result.buckets).toHaveLength(2);
    expect(result.buckets[0].title).toBe("2026-07-01 to 2026-07-02");
    expect(result.series[0].points[0].value).toBe(3);
    expect(result.series[0].points[1].value).toBe(7);
  });
});
