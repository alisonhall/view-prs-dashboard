/** @jest-environment jsdom */

import { csvField, csvFileName, downloadCsv, toCsv } from './csv.helpers.ts';

describe('csv', () => {
  test('quotes only what needs it, doubles quotes, and writes numbers as they are', () => {
    expect(csvField('frank')).toBe('frank');
    expect(csvField('Lima, Ana')).toBe('"Lima, Ana"');
    expect(csvField('say "hi"')).toBe('"say ""hi"""');
    expect(csvField('two\nlines')).toBe('"two\nlines"');
    expect(csvField(12.5)).toBe('12.5');
    expect(csvField(-3)).toBe('-3');
    expect(csvField(null)).toBe('');
    expect(csvField(Number.NaN)).toBe('');
  });

  test("text that a spreadsheet would run as a formula gets a leading '", () => {
    expect(csvField('=HYPERLINK("x")')).toBe(`"'=HYPERLINK(""x"")"`);
    expect(csvField('+1')).toBe("'+1");
    expect(csvField('@sum')).toBe("'@sum");
  });

  test('rows joined with CRLF, ending with one', () => {
    expect(toCsv([['Reviewer', 'Comments'], ['frank', 31]])).toBe('Reviewer,Comments\r\nfrank,31\r\n');
  });

  test("the file name has today's local date", () => {
    expect(csvFileName('review-stats', new Date(2026, 11, 6, 23, 30))).toBe('review-stats-2026-12-06.csv');
  });

  test('downloads through a temporary link, with a byte order mark for Excel', async () => {
    const blobs: Blob[] = [];
    const createObjectURL = jest.fn((blob: Blob) => {
      blobs.push(blob);
      return 'blob:x';
    });
    const revokeObjectURL = jest.fn();
    Object.assign(window.URL, { createObjectURL, revokeObjectURL });
    const click = jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    jest.useFakeTimers();
    expect(downloadCsv('a.csv', 'x\r\n')).toBe(true);
    expect(click).toHaveBeenCalledTimes(1);
    // Let go a moment later, once the browser has started the download.
    expect(revokeObjectURL).not.toHaveBeenCalled();
    jest.advanceTimersByTime(1000);
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:x');
    jest.useRealTimers();
    expect(document.querySelector('a[download]')).toBeNull();
    expect(blobs[0]!.type).toBe('text/csv;charset=utf-8');
    expect(blobs[0]!.size).toBe(3 + 3);
    click.mockRestore();
  });
});
