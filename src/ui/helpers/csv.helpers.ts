// CSV for the stats tables' Download CSV: RFC 4180 (comma separated, a
// field quoted when it holds a comma, quote or line break, quotes doubled,
// CRLF between rows), with a byte order mark so Excel reads it as UTF-8.
// A text field starting with =, +, - or @ gets a leading ' so a
// spreadsheet doesn't run it as a formula (a name like "=cmd|..." from
// GitHub data); numbers are written as they are.

export type CsvCell = string | number | null | undefined;

const FORMULA_START = /^[=+\-@\t\r]/;

export const csvField = (value: CsvCell): string => {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : '';
  const text = FORMULA_START.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

export const toCsv = (rows: ReadonlyArray<ReadonlyArray<CsvCell>>): string => rows.map((row) => row.map(csvField).join(',')).join('\r\n') + '\r\n';

// "review-stats-2026-12-06.csv", today in the viewer's time zone.
export const csvFileName = (stem: string, now: Date = new Date()): string => {
  const date = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  return `${stem}-${date}.csv`;
};

// Saves the CSV as a file through a temporary link. False where the
// browser can't (no Blob or object URLs). The link's URL is let go a
// moment later, not straight after the click: some browsers (Safari,
// older Firefox) start the download only after the click returns, and
// would find it gone.
export const downloadCsv = (fileName: string, csv: string): boolean => {
  if (typeof Blob === 'undefined' || typeof window === 'undefined' || !window.URL?.createObjectURL) return false;
  const url = window.URL.createObjectURL(new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8' }));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  try {
    anchor.click();
  } finally {
    anchor.remove();
    setTimeout(() => window.URL.revokeObjectURL(url), 1000);
  }
  return true;
};
