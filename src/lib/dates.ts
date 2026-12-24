const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const DATE = /^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?$/;

function validDate(s: string): boolean {
  const m = DATE.exec(s);
  if (!m) return false;
  const [, y, mo, d] = m;
  if (mo && (Number(mo) < 1 || Number(mo) > 12)) return false;
  // Day 0 of the next month is the last day of this one.
  return !d || (Number(d) >= 1 && Number(d) <= new Date(Date.UTC(Number(y), Number(mo), 0)).getUTCDate());
}

/**
 * Item dates: YYYY, YYYY-MM or YYYY-MM-DD, a range of two of those ("1914/1918"),
 * and a trailing "~" for approximate. Null when the text is none of these.
 */
export function parseDate(date: string): { start: string; end: string; year: number; yearEnd: number; approx: boolean } | null {
  const approx = date.endsWith("~");
  const parts = (approx ? date.slice(0, -1) : date).split("/");
  if (parts.length > 2 || !parts.every(validDate)) return null;
  const start = parts[0], end = parts.at(-1)!;
  const year = Number(start.slice(0, 4)), yearEnd = Number(end.slice(0, 4));
  // Compared at the shorter one's precision, so "1914-05/1914" is fine.
  const n = Math.min(start.length, end.length);
  return end.slice(0, n) < start.slice(0, n) ? null : { start, end, year, yearEnd, approx };
}

function formatOne(iso: string): string {
  const [y, m, d] = iso.split("-");
  if (!m) return y;
  return d ? `${MONTHS[Number(m) - 1]} ${Number(d)}, ${y}` : `${MONTHS[Number(m) - 1]} ${y}`;
}

/** "1969-11-13" → "Nov 13, 1969"; "1944-10" → "Oct 1944"; "1914/1918~" → "c. 1914–1918". */
export function formatDate(date: string | null): string {
  const d = date ? parseDate(date) : null;
  if (!d) return "";
  return (d.approx ? "c. " : "") + (d.start === d.end ? formatOne(d.start) : `${formatOne(d.start)}–${formatOne(d.end)}`);
}
